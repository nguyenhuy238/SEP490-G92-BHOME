using System.Text.Json;
using BHome.Application.Contracts;
using BHome.Application.PaymentsDebt;
using BHome.Application.PropertyManagement;
using BHome.Domain.Billing;
using BHome.Domain.PropertyManagement;

namespace BHome.Application.Billing;

// Builds the monthly charge lines inside the room transaction owned by InvoiceService.
// Pure formulas remain in InvoiceMath and FixedChargeCalculation.
internal static class InvoiceCalculator
{
    internal static async Task CalculateAsync(IInvoiceRepository repository, IFixedChargeCoverage? fixedCoverage, TimeProvider clock,
        Invoice invoice, BillingSchedule schedule, CancellationToken t, Guid? correctionsFor = null)
    {
        if (schedule.ContractPeriod is not null)
        {
            try { await CalculateContractPeriodAsync(repository, fixedCoverage, clock, invoice, schedule, t, correctionsFor); }
            catch (Exception error) when (error is OverflowException or ArgumentOutOfRangeException)
            { throw new InvoiceException(400, "invoice_amount_out_of_range"); }
            return;
        }
        var start = invoice.BillingPeriod; var end = start.AddMonths(1).AddDays(-1);
        var occupants = await repository.OccupanciesAsync(invoice.RoomId, start, end, t);
        var representative = BillingReferenceContract.Select(occupants, start)
            ?? throw new InvoiceException(409, "no_reference_contract_for_period");
        invoice.RepresentativeContractId = representative.Contract.Id;
        schedule.PartialMonth = PartialMonthRule.FullMonth;
        invoice.RepresentativeTenantUserId = representative.Contract.TenantUserId ?? throw new InvalidOperationException("Active contract requires a Tenant account.");
        var audience = occupants.SelectMany(o => o.TenantIds).Distinct().ToArray();
        foreach (var tenantId in audience.Where(tenantId => invoice.Recipients.All(r => r.TenantUserId != tenantId)))
            invoice.Recipients.Add(new InvoiceRecipient { InvoiceId = invoice.Id, TenantUserId = tenantId });
        var occupiedDays = end.Day;
        var room = await repository.RoomAsync(invoice.RoomId, t) ?? throw new InvoiceException(404, "room_not_found");
        var capacityPeople = PersonMonthOccupancy.ForRoomCapacity(room.Capacity, occupiedDays);
        var missing = new List<string>();
        if (occupants.Any(o => !o.ContactsComplete)) missing.Add("occupant_account_email_required");
        var charges = ContractBillingPrices.Read(representative.Contract, invoice.LocationId, missing);
        // ContractBillingPrices has already collected any malformed snapshot
        // as a review input. Avoid changing the legacy error path in that case.
        var rentCycle = charges.Any(p => p.Category == ChargeCategory.Rent)
            ? ContractChargeSnapshot.RentCycleOf(representative.Contract) : RentCycle.Legacy(start);
        var v2Rent = rentCycle.Version == AdvanceRentPlan.ContractMonthVersion;
        var rentMode = v2Rent ? ContractPaymentModes.Of(representative.Contract) : null;
        if (v2Rent && (rentCycle.Id is not { } cycleId || cycleId == Guid.Empty ||
            occupants.Any(o => o.Contract.StartDate <= (representative.Contract.ActualEndDate ?? representative.Contract.EndDate) &&
                (o.Contract.ActualEndDate ?? o.Contract.EndDate) >= representative.Contract.StartDate &&
                (ContractChargeSnapshot.RentCycleOf(o.Contract) != rentCycle ||
                ContractPaymentModes.Of(o.Contract) != rentMode))))
            missing.Add("room_rent_cycle_conflict");
        foreach (var occupancy in occupants.Where(o => o.Contract.Id != representative.Contract.Id))
        {
            var other = ContractBillingPrices.Read(occupancy.Contract, invoice.LocationId, missing);
            // Rent V2 is sourced from the actual anniversary occupant, not
            // from contracts that occupied some other part of calendar N.
            // Utilities/services retain their ordinary calendar comparison.
            if (v2Rent
                ? !ContractBillingPrices.Equivalent(charges.Where(p => p.Category != ChargeCategory.Rent).ToArray(),
                    other.Where(p => p.Category != ChargeCategory.Rent).ToArray())
                : !ContractBillingPrices.Equivalent(charges, other))
                missing.Add("room_contract_price_conflict");
        }
        foreach (var configuredPolicy in charges)
        {
            var policy = configuredPolicy;
            var chargePeriod = policy.Category == ChargeCategory.Rent ? start.AddMonths(1) : start;
            AdvanceRentPeriod? rentPeriod = null;
            var rentOccupiedDays = 0;
            IReadOnlyList<FixedChargeCoverage>? rentCoverage = null;
            if (v2Rent && policy.Category == ChargeCategory.Rent)
            {
                // An activated renewal can arrive after more than one calendar
                // invoice was finalized. Start at the first anniversary after
                // the room checkout period, so an older unissued RENT cannot
                // disappear merely because the calendar moved on.
                var earlierUnissued = 0;
                foreach (var candidate in V2RentCandidates(start, rentCycle, policy.Rate))
                {
                    // Once the oldest eligible charge was found, only earlier
                    // calendar months still need checking for multiple arrears.
                    if (rentPeriod is not null && candidate.StartDate >= start) break;
                    var rentOccupants = await repository.OccupanciesAsync(invoice.RoomId,
                        candidate.StartDate, candidate.EndDate, t);
                    var starting = V2StartOccupancies(rentOccupants, candidate.StartDate);
                    // A period without a signed, activated occupant at its
                    // actual start cannot be charged in an invoice.
                    if (starting.Length == 0) continue;
                    var source = starting[0].Contract;
                    var sourceCharges = ContractBillingPrices.Read(source, invoice.LocationId, missing);
                    var sourceRent = sourceCharges.SingleOrDefault(p => p.Category == ChargeCategory.Rent);
                    if (sourceRent is null)
                    {
                        missing.Add("rate_Rent");
                        break;
                    }
                    // Compare all tenancies present during the actual period,
                    // including one that starts after the anniversary: no
                    // cross-cycle rent or conflicting room price may be billed.
                    foreach (var occupancy in rentOccupants)
                    {
                        if (ContractPaymentModes.Of(occupancy.Contract) != rentMode ||
                            ContractChargeSnapshot.RentCycleOf(occupancy.Contract) != rentCycle)
                            missing.Add("room_rent_cycle_conflict");
                        var other = ContractBillingPrices.Read(occupancy.Contract, invoice.LocationId, missing);
                        if (other.FirstOrDefault(p => p.Category == ChargeCategory.Rent)?.Rate != sourceRent.Rate)
                            missing.Add("room_contract_price_conflict");
                        if (!occupancy.ContactsComplete) missing.Add("occupant_account_email_required");
                    }
                    var coverage = fixedCoverage is null ? [] :
                        await fixedCoverage.ReadAsync(invoice.RoomId, candidate.StartDate, sourceRent.ChargeCode, t, rentCycle.Id);
                    var days = Enumerable.Range(0, candidate.EndDate.DayNumber - candidate.StartDate.DayNumber + 1)
                        .Count(day => rentOccupants.Any(o => o.Contract.StartDate <= candidate.StartDate.AddDays(day) &&
                            (o.Contract.ActualEndDate ?? o.Contract.EndDate) >= candidate.StartDate.AddDays(day)));
                    FixedChargeResult? check = null;
                    if (fixedCoverage is not null)
                        try
                        {
                            check = FixedChargeCalculation.CalculateForRentCycle(candidate.StartDate, candidate.EndDate,
                                rentCycle.Id!.Value, sourceRent, schedule, days, coverage);
                        }
                        catch (Exception error) when (error is OverflowException or ArgumentOutOfRangeException)
                        { throw new InvoiceException(400, "invoice_amount_out_of_range"); }
                    // A partial or conflicting existing source must remain
                    // reviewable. No later period may replace the oldest one.
                    if (V2RentFullyCovered(check))
                        continue;
                    if (candidate.StartDate < start && ++earlierUnissued > 1)
                    {
                        missing.Add("room_rent_multiple_arrears_requires_review");
                        break;
                    }
                    if (rentPeriod is null)
                    {
                        rentPeriod = candidate;
                        policy = sourceRent;
                        rentCoverage = coverage;
                        rentOccupiedDays = days;
                        chargePeriod = candidate.StartDate;
                    }
                }
                if (rentPeriod is null) continue;
            }
            BillingReading? reading = null;
            var metered = policy.Method == ChargingMethod.Metered;
            if (metered)
            {
                reading = await repository.ReadingAsync(invoice.RoomId, policy.Category == ChargeCategory.Electricity ? UtilityType.Electricity : UtilityType.Water, start, t);
                if (reading?.MissingInputs is { Count: > 0 }) { missing.AddRange(reading.MissingInputs); continue; }
                if (reading is null || (reading.BillableConsumption ?? reading.Reading.Consumption) is null) { missing.Add("confirmed_reading_" + policy.Category); continue; }
                // Do not charge another tenancy's usage or silently skip an intermediate month.
                if ((reading.BillablePrevious ?? reading.Reading.PreviousValue) is null) { missing.Add("baseline_" + policy.Category); continue; }
            }
            var perPerson = policy.Method == ChargingMethod.FixedPerPersonPerMonth;
            var people = PersonMonthOccupancy.ForPolicy(start, occupants, policy, capacityPeople);
            var quantity = metered ? (reading!.BillableConsumption ?? reading.Reading.Consumption)!.Value : perPerson ? people.ResidentCount : 1m;
            decimal amount;
            try { amount = perPerson ? 0 : InvoiceMath.Amount(policy.Rate, quantity, occupiedDays, end.Day, schedule.PartialMonth, schedule.Rounding, metered); }
            catch (Exception error) when (error is OverflowException or ArgumentOutOfRangeException) { throw new InvoiceException(400, "invoice_amount_out_of_range"); }
            UtilityCalculation? utility = null;
            if (metered && reading!.FullyCovered)
            {
                amount = 0;
                utility = new(0, JsonSerializer.Serialize(new { kind = "CoveredBySettlement/v1", coverage = reading.CoverageSnapshot }), []);
            }
            else if (metered)
            {
                if (reading!.AlreadyBilledQuantity > 0 && !UtilityIncrementCalculation.FlatPolicyMatches(reading.PreviousPricingSnapshot, policy.Id, policy.Version, policy.Rate, schedule.Rounding))
                    missing.Add("utility_increment_policy_changed");
                utility = new(amount, ContractBillingPrices.FlatSnapshot(policy, schedule, quantity, amount), []);
            }
            else if (!metered && (fixedCoverage is not null || perPerson || rentPeriod is not null))
            {
                if ((perPerson || rentPeriod is not null) && fixedCoverage is null)
                    missing.Add("fixed_charge_coverage_unavailable");
                var prior = fixedCoverage is null ? [] : rentPeriod is not null
                    ? rentCoverage!
                    : await fixedCoverage.ReadAsync(invoice.RoomId, chargePeriod, policy.ChargeCode, t);
                if (prior.Count > 0 || perPerson || policy.Category == ChargeCategory.Rent)
                {
                    FixedChargeResult fixedResult;
                    try
                    {
                        fixedResult = rentPeriod is not null
                            ? FixedChargeCalculation.CalculateForRentCycle(rentPeriod.StartDate, rentPeriod.EndDate,
                                rentCycle.Id!.Value, policy, schedule, rentOccupiedDays, prior)
                            : FixedChargeCalculation.Calculate(chargePeriod, policy, schedule, representative.Contract.SnapshotHashOrEmpty,
                                DateTime.DaysInMonth(chargePeriod.Year, chargePeriod.Month), prior, people);
                    }
                    catch (Exception error) when (error is OverflowException or ArgumentOutOfRangeException) { throw new InvoiceException(400, "invoice_amount_out_of_range"); }
                    missing.AddRange(fixedResult.MissingInputs);
                    amount = fixedResult.Amount ?? 0;
                    utility = new(amount, JsonSerializer.Serialize(new { kind = "FixedChargeCoverage/v1", source = fixedResult.Source }), fixedResult.MissingInputs);
                }
            }
            invoice.Lines.Add(new InvoiceItem
            {
                InvoiceId = invoice.Id,
                Category = policy.Category,
                ChargeCode = policy.ChargeCode,
                Name = rentPeriod is not null ? $"Tiền thuê kỳ {rentPeriod.StartDate:dd/MM/yyyy}–{rentPeriod.EndDate:dd/MM/yyyy}" :
                    policy.Category == ChargeCategory.Rent ? $"Tiền thuê tháng {chargePeriod:MM/yyyy}" : policy.Name,
                PolicyId = policy.Id == Guid.Empty ? null : policy.Id,
                PolicyVersion = policy.Id == Guid.Empty ? null : policy.Version,
                RateDate = policy.EffectiveFrom,
                Rate = policy.Rate,
                Quantity = quantity,
                OccupiedDays = rentPeriod is null ? DateTime.DaysInMonth(chargePeriod.Year, chargePeriod.Month) : rentOccupiedDays,
                PeriodDays = rentPeriod is null ? DateTime.DaysInMonth(chargePeriod.Year, chargePeriod.Month) :
                    rentPeriod.EndDate.DayNumber - rentPeriod.StartDate.DayNumber + 1,
                Amount = amount,
                UtilityCalculationSnapshot = utility?.Snapshot,
                MeterReadingId = reading?.FullyCovered == true ? null : reading?.Reading.Id,
                PreviousReading = reading?.FullyCovered == true ? null : reading?.BillablePrevious ?? reading?.Reading.PreviousValue,
                ConfirmedReading = reading?.FullyCovered == true ? null : reading?.Reading.ConfirmedValue
            });
        }
        foreach (var correction in (await repository.DraftCorrectionsAsync(correctionsFor ?? invoice.Id, t)).GroupBy(d => d.ChargeCode).Select(g => g.OrderByDescending(d => d.Sequence).First()))
        {
            var line = invoice.Lines.SingleOrDefault(l => l.ChargeCode == correction.ChargeCode);
            if (line is null || AdjustmentRules.SourceFingerprint(line) != correction.SourceFingerprint)
            { missing.Add("draft_correction_source_changed"); continue; }
            line.CalculatedAmount = line.Amount; line.Amount = correction.CorrectedAmount!.Value; line.CorrectionRequestId = correction.RequestId;
        }
        invoice.MissingInputs = missing.Distinct().ToArray();
        invoice.Total = invoice.Lines.Sum(l => l.Amount);
        if (invoice.Total >= 1_000_000_000_000_000_000m) throw new InvoiceException(400, "invoice_amount_out_of_range");
        await repository.RecordPolicyUsageAsync(charges.Where(c => c.Id != Guid.Empty).Select(c => c.Id).Distinct().ToArray(), clock.GetUtcNow(), t);
    }

    private static async Task CalculateContractPeriodAsync(IInvoiceRepository repository, IFixedChargeCoverage? coverage,
        TimeProvider clock, Invoice invoice, BillingSchedule schedule, CancellationToken t, Guid? correctionsFor)
    {
        var period = schedule.ContractPeriod!;
        var occupants = await repository.OccupanciesAsync(invoice.RoomId, period.UsageStart, period.RentEnd, t);
        var reference = BillingReferenceContract.SelectContractPeriod(occupants, invoice.BillingPeriod)
            ?? throw new InvoiceException(409, "no_reference_contract_for_period");
        if (BillingReferenceContract.ContractPeriod(reference.Contract, invoice.BillingPeriod) != period)
            throw new InvoiceException(409, "draft_refresh_and_review_required");
        invoice.RepresentativeContractId = reference.Contract.Id;
        invoice.RepresentativeTenantUserId = reference.Contract.TenantUserId ?? throw new InvoiceException(409, "active_tenant_account_required");
        foreach (var tenant in occupants.SelectMany(o => o.TenantIds).Distinct().Where(id => invoice.Recipients.All(r => r.TenantUserId != id)))
            invoice.Recipients.Add(new InvoiceRecipient { InvoiceId = invoice.Id, TenantUserId = tenant });
        var missing = new List<string>();
        if (occupants.Any(o => !o.ContactsComplete)) missing.Add("occupant_account_email_required");
        var usageOccupants = occupants.Where(o => o.Contract.StartDate <= period.UsageEnd &&
            (o.Contract.ActualEndDate ?? o.Contract.EndDate) >= period.UsageStart).ToArray();
        var usageSource = usageOccupants.OrderBy(o => o.Contract.CreatedAt).ThenBy(o => o.Contract.Id).FirstOrDefault()
            ?? throw new InvoiceException(409, "no_reference_contract_for_period");
        var rentCharges = ContractBillingPrices.Read(reference.Contract, invoice.LocationId, missing);
        var fees = ContractBillingPrices.Read(usageSource.Contract, invoice.LocationId, missing).Where(p => p.Category != ChargeCategory.Rent).ToArray();
        foreach (var occupant in usageOccupants)
            if (!ContractBillingPrices.Equivalent(fees, ContractBillingPrices.Read(occupant.Contract, invoice.LocationId, missing).Where(p => p.Category != ChargeCategory.Rent).ToArray()))
                missing.Add("room_contract_price_conflict");
        var rentOccupants = occupants.Where(o => o.Contract.StartDate <= period.RentEnd &&
            (o.Contract.ActualEndDate ?? o.Contract.EndDate) >= period.RentStart).ToArray();
        foreach (var occupant in rentOccupants)
        {
            var other = ContractBillingPrices.Read(occupant.Contract, invoice.LocationId, missing);
            if (!ContractBillingPrices.Equivalent(rentCharges.Where(p => p.Category == ChargeCategory.Rent).ToArray(), other.Where(p => p.Category == ChargeCategory.Rent).ToArray()))
                missing.Add("room_contract_price_conflict");
            var cycle = ContractChargeSnapshot.RentCycleOf(occupant.Contract);
            if (cycle.Version == AdvanceRentPlan.ContractMonthVersion && (cycle.Anchor != period.Anchor || cycle.Id != period.CycleId))
                missing.Add("room_rent_cycle_conflict");
        }
        var room = await repository.RoomAsync(invoice.RoomId, t) ?? throw new InvoiceException(404, "room_not_found");
        var usageDays = period.UsageEnd.DayNumber - period.UsageStart.DayNumber + 1;
        var capacity = PersonMonthOccupancy.ForRoomCapacity(room.Capacity, usageDays);
        var charges = rentCharges.Where(p => p.Category == ChargeCategory.Rent).Concat(fees).ToArray();
        foreach (var policy in charges)
        {
            var rent = policy.Category == ChargeCategory.Rent;
            var from = rent ? period.RentStart : period.UsageStart;
            var to = rent ? period.RentEnd : period.UsageEnd;
            var days = to.DayNumber - from.DayNumber + 1;
            var metered = policy.Method == ChargingMethod.Metered;
            var people = PersonMonthOccupancy.ForPolicy(from, to, usageOccupants, policy, capacity);
            BillingReading? reading = null;
            decimal amount, quantity;
            string? snapshot;
            if (metered)
            {
                reading = await repository.ReadingAsync(invoice.RoomId,
                    policy.Category == ChargeCategory.Electricity ? UtilityType.Electricity : UtilityType.Water, invoice.BillingPeriod, t);
                if (reading?.MissingInputs is { Count: > 0 }) { missing.AddRange(reading.MissingInputs); continue; }
                if (reading is null || (reading.BillableConsumption ?? reading.Reading.Consumption) is null)
                { missing.Add("confirmed_reading_" + policy.Category); continue; }
                if ((reading.BillablePrevious ?? reading.Reading.PreviousValue) is null)
                { missing.Add("baseline_" + policy.Category); continue; }
                quantity = (reading.BillableConsumption ?? reading.Reading.Consumption)!.Value;
                amount = reading.FullyCovered ? 0 : InvoiceMath.Amount(policy.Rate, quantity, days, days, PartialMonthRule.FullMonth, schedule.Rounding, true);
                if (!reading.FullyCovered && reading.AlreadyBilledQuantity > 0 && !UtilityIncrementCalculation.FlatPolicyMatches(reading.PreviousPricingSnapshot, policy.Id, policy.Version, policy.Rate, schedule.Rounding))
                    missing.Add("utility_increment_policy_changed");
                snapshot = reading.FullyCovered
                    ? JsonSerializer.Serialize(new { kind = "CoveredBySettlement/v1", coverage = reading.CoverageSnapshot })
                    : ContractBillingPrices.FlatSnapshot(policy, schedule, quantity, amount);
            }
            else
            {
                if (coverage is null) missing.Add("fixed_charge_coverage_unavailable");
                var prior = coverage is null ? [] : await coverage.ReadAsync(invoice.RoomId, from, policy.ChargeCode, t, rent ? period.CycleId : null);
                var result = rent
                    ? FixedChargeCalculation.CalculateContractRent(from, to, period.CycleId, policy, schedule, prior)
                    : FixedChargeCalculation.CalculateContractService(from, to, policy, schedule, usageSource.Contract.SnapshotHashOrEmpty, prior, people);
                missing.AddRange(result.MissingInputs);
                amount = result.Amount ?? 0;
                quantity = policy.Method == ChargingMethod.FixedPerPersonPerMonth ? people.ResidentCount : 1;
                snapshot = JsonSerializer.Serialize(new { kind = "FixedChargeCoverage/v1", source = result.Source });
            }
            invoice.Lines.Add(new InvoiceItem
            {
                InvoiceId = invoice.Id,
                Category = policy.Category,
                ChargeCode = policy.ChargeCode,
                Name = $"{policy.Name} ({from:dd/MM/yyyy}–{to:dd/MM/yyyy})",
                PolicyId = policy.Id == Guid.Empty ? null : policy.Id,
                PolicyVersion = policy.Id == Guid.Empty ? null : policy.Version,
                RateDate = policy.EffectiveFrom,
                Rate = policy.Rate,
                Quantity = quantity,
                OccupiedDays = days,
                PeriodDays = days,
                Amount = amount,
                UtilityCalculationSnapshot = snapshot,
                MeterReadingId = reading?.FullyCovered == true ? null : reading?.Reading.Id,
                PreviousReading = reading?.FullyCovered == true ? null : reading?.BillablePrevious ?? reading?.Reading.PreviousValue,
                ConfirmedReading = reading?.FullyCovered == true ? null : reading?.Reading.ConfirmedValue
            });
        }
        foreach (var correction in (await repository.DraftCorrectionsAsync(correctionsFor ?? invoice.Id, t)).GroupBy(d => d.ChargeCode).Select(g => g.OrderByDescending(d => d.Sequence).First()))
        {
            var line = invoice.Lines.SingleOrDefault(l => l.ChargeCode == correction.ChargeCode);
            if (line is null || AdjustmentRules.SourceFingerprint(line) != correction.SourceFingerprint)
            { missing.Add("draft_correction_source_changed"); continue; }
            line.CalculatedAmount = line.Amount; line.Amount = correction.CorrectedAmount!.Value; line.CorrectionRequestId = correction.RequestId;
        }
        invoice.MissingInputs = missing.Distinct().ToArray();
        invoice.Total = invoice.Lines.Sum(l => l.Amount);
        if (invoice.Total >= 1_000_000_000_000_000_000m) throw new InvoiceException(400, "invoice_amount_out_of_range");
        await repository.RecordPolicyUsageAsync(charges.Where(p => p.Id != Guid.Empty).Select(p => p.Id).Distinct().ToArray(), clock.GetUtcNow(), t);
    }

    internal static AdvanceRentPeriod? V2RentStartingInCalendarMonth(DateOnly calendarMonth, RentCycle cycle, decimal rent)
    {
        if (cycle.Version != AdvanceRentPlan.ContractMonthVersion || cycle.Id is null || cycle.Id == Guid.Empty)
            return null;
        var period = AdvanceRentPlan.ContractMonthStartingIn(cycle.Anchor, DateOnly.MaxValue, rent, calendarMonth);
        return period is { } candidate && candidate.StartDate != cycle.Anchor &&
            candidate.StartDate >= calendarMonth && candidate.StartDate < calendarMonth.AddMonths(1)
            ? candidate : null;
    }

    internal static AdvanceRentPeriod? V2RentStartingNextCalendarMonth(DateOnly invoiceMonth, RentCycle cycle, decimal rent) =>
        V2RentStartingInCalendarMonth(invoiceMonth.AddMonths(1), cycle, rent);

    // This is an execution guard, not a restriction on the legal term. A room
    // with an older unresolved billing history needs review instead of a
    // guessed charge or an unbounded series of repository queries.
    internal const int MaxV2RentHistoryPeriods = 120;

    internal static IReadOnlyList<AdvanceRentPeriod> V2RentCandidates(DateOnly invoiceMonth, RentCycle cycle, decimal rent)
    {
        if (cycle.Version != AdvanceRentPlan.ContractMonthVersion || cycle.Id is null || cycle.Id == Guid.Empty)
            return [];
        var followingMonth = invoiceMonth.AddMonths(1);
        var periods = (followingMonth.Year - cycle.Anchor.Year) * 12 + followingMonth.Month - cycle.Anchor.Month;
        if (periods < 1) return [];
        if (periods > MaxV2RentHistoryPeriods)
            throw new InvoiceException(409, "room_rent_history_review_required");
        var anchorMonth = new DateOnly(cycle.Anchor.Year, cycle.Anchor.Month, 1);
        return Enumerable.Range(1, periods)
            .Select(index => V2RentStartingInCalendarMonth(anchorMonth.AddMonths(index), cycle, rent))
            .OfType<AdvanceRentPeriod>().ToArray();
    }

    internal static BillingOccupancy[] V2StartOccupancies(IEnumerable<BillingOccupancy> periodOccupancies, DateOnly periodStart) =>
        periodOccupancies.Where(o => o.Contract.StartDate <= periodStart &&
                (o.Contract.ActualEndDate ?? o.Contract.EndDate) >= periodStart)
            .OrderBy(o => o.Contract.CreatedAt).ThenBy(o => o.Contract.Id).ToArray();

    internal static bool V2RentFullyCovered(FixedChargeResult? calculation) =>
        calculation is { Amount: 0, MissingInputs.Count: 0 };
}
