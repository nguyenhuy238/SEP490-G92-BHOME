using System.Text.Json;
using BHome.Application.Contracts;
using BHome.Application.Billing;
using BHome.Application.PaymentsDebt;
using BHome.Domain.Billing;
using BHome.Domain.PropertyManagement;
using BHome.Domain.TenantContracts;
using BHome.Infrastructure.Billing;
using Microsoft.EntityFrameworkCore;

namespace BHome.Infrastructure.Contracts;

internal sealed partial class SettlementReceivablesRepository
{
    public Task<decimal> PrepaidRentAsync(Guid contractId, DateOnly period, CancellationToken token) =>
        db.Database.SqlQuery<decimal>($"""
            SELECT COALESCE(sum(p.amount-(SELECT COALESCE(sum(u.amount),0) FROM advance_rent_usages u WHERE u.period_id=p.id)),0) AS "Value"
            FROM advance_rent_periods p JOIN advance_rent_batches b ON b.id=p.batch_id
            JOIN advance_rent_tenancy_contracts m ON m.tenancy_id=b.tenancy_id AND m.contract_id={contractId}
            WHERE p.period_start={period} AND p.state='AVAILABLE' AND b.status='FUNDED'
              AND b.payment_mode=bhome24_contract_payment_mode({contractId})
              AND CASE WHEN bhome24_advance_rent_period_version({contractId})=2 THEN
                bhome24_advance_rent_period_version(b.source_contract_id)=2 AND
                bhome24_advance_rent_signed_price(b.source_contract_id)->>'RentCycleId'=
                  bhome24_advance_rent_signed_price({contractId})->>'RentCycleId'
                ELSE bhome24_advance_rent_period_version(b.source_contract_id)=1 END
            """).SingleAsync(token);

    public async Task<FinalFixedChargeContext> FinalFixedAsync(Guid id, CancellationToken token,
        SettlementChargeContext? context = null)
    {
        context ??= await ContextAsync(id, token); var missing = new List<string>();
        var contract = await NativeSettlementReads.ContractAsync(db, id, token) ?? throw ContractException.Missing();
        var inspection = await NativeSettlementReads.InspectionAsync(db, id, token);
        var snapshot = inspection is null ? null : JsonSerializer.Deserialize<HandoverSnapshot>(inspection.ObservedSnapshot);
        var end = snapshot?.Date ?? contract.ActualEndDate ?? contract.EndDate;
        var cycle = ContractChargeSnapshot.RentCycleOf(contract);
        var anchor = cycle.Version == AdvanceRentPlan.ContractMonthVersion ? cycle.Anchor : contract.StartDate;
        var servicePeriod = AdvanceRentPlan.ContractMonthContaining(anchor, DateOnly.MaxValue, contract.RentAmount, end)
            ?? throw ContractException.Conflict("contract_rent_period_review_required");
        var period = new DateOnly(end.Year, end.Month, 1);
        var invoice = await NativeSettlementReads.PeriodicInvoiceAsync(db, contract.RoomId, period, token);
        // A pre-existing V1 contract may now have new contract-period invoices. Follow their
        // frozen room cycle at settlement without rewriting the signed V1 contract snapshot.
        var priorInvoice = invoice ?? await NativeSettlementReads.PeriodicInvoiceAsync(db, contract.RoomId, period.AddMonths(-1), token);
        ContractBillingPeriod? invoicedPeriod = null;
        if (!string.IsNullOrWhiteSpace(priorInvoice?.ScheduleSnapshot))
            try { invoicedPeriod = JsonSerializer.Deserialize<BillingSchedule>(priorInvoice.ScheduleSnapshot)?.ContractPeriod; }
            catch (JsonException) { missing.Add("billing_schedule_snapshot_invalid"); }
        if (cycle.Version == AdvanceRentPlan.CalendarVersion && invoicedPeriod is not null &&
            (invoicedPeriod.Anchor == anchor || priorInvoice!.Status == InvoiceStatus.Final &&
                invoicedPeriod.RentStart <= end && end <= invoicedPeriod.RentEnd &&
                priorInvoice.Recipients.Any(r => r.TenantUserId == contract.TenantUserId)))
        {
            // The issued room invoice fixes the cycle for legacy co-occupants,
            // even when an individual joined after the representative tenant.
            cycle = RentCycle.New(invoicedPeriod.Anchor, invoicedPeriod.CycleId);
            servicePeriod = AdvanceRentPlan.ContractMonthContaining(cycle.Anchor, DateOnly.MaxValue, contract.RentAmount, end)
                ?? throw ContractException.Conflict("contract_rent_period_review_required");
        }
        BillingSchedule? schedule = null;
        if (!string.IsNullOrWhiteSpace(invoice?.ScheduleSnapshot))
            try { schedule = JsonSerializer.Deserialize<BillingSchedule>(invoice.ScheduleSnapshot); } catch (JsonException) { missing.Add("billing_schedule_snapshot_invalid"); }
        else schedule = await new InvoiceRepository(db).ScheduleForPeriodAsync(contract.Room.LocationId, period, token);
        if (schedule is not null && (schedule.LocationId != contract.Room.LocationId || schedule.Version < 1 ||
            !Enum.IsDefined(schedule.RentSource) || !Enum.IsDefined(schedule.RateDate) || !Enum.IsDefined(schedule.PartialMonth) || !Enum.IsDefined(schedule.Rounding)))
        { schedule = null; missing.Add("billing_schedule_snapshot_invalid"); }
        var pricingContract = invoice?.RepresentativeContractId is { } representative ?
            (await NativeSettlementReads.ContractAsync(db, representative, token) ?? throw new InvalidOperationException("Missing invoice representative contract.")) : contract;
        if (string.IsNullOrWhiteSpace(pricingContract.SnapshotHashOrEmpty)) missing.Add("signed_contract_snapshot_required");
        var invoices = new InvoiceRepository(db, identityProtection);
        var occupancies = await invoices.OccupanciesAsync(contract.RoomId, servicePeriod.StartDate, servicePeriod.EndDate, token);
        foreach (var occupancy in occupancies.Where(o => o.Contract.Id == id)) occupancy.Contract.ActualEndDate = end;
        // Do not invent a personal share of the Room rent while other tenancies
        // continue. Its ordinary Room invoice remains the source of that debt.
        if (occupancies.Any(o => o.Contract.Id != id && (o.Contract.ActualEndDate ?? o.Contract.EndDate) > end))
            missing.Add("room_billing_period_still_open");
        if (occupancies.Count == 0 || occupancies.Any(o => !o.ContactsComplete)) missing.Add("occupant_account_email_required");
        var occupiedDays = Enumerable.Range(0, servicePeriod.EndDate.DayNumber - servicePeriod.StartDate.DayNumber + 1)
            .Count(day => occupancies.Any(o => o.Contract.StartDate <= servicePeriod.StartDate.AddDays(day) &&
            (o.Contract.ActualEndDate ?? o.Contract.EndDate) >= servicePeriod.StartDate.AddDays(day)));
        if (occupiedDays == 0) missing.Add("fixed_charge_occupancy_required");
        var recipients = occupancies.SelectMany(o => o.TenantIds).Distinct().Order().ToArray();
        var v2Rent = cycle.Version == AdvanceRentPlan.ContractMonthVersion;
        var charges = ContractBillingPrices.Read(pricingContract, contract.Room.LocationId, missing);
        foreach (var occupancy in occupancies.Where(o => o.Contract.Id != pricingContract.Id))
        {
            var other = ContractBillingPrices.Read(occupancy.Contract, contract.Room.LocationId, missing);
            if (v2Rent
                ? !ContractBillingPrices.Equivalent(charges.Where(p => p.Category != ChargeCategory.Rent).ToArray(),
                    other.Where(p => p.Category != ChargeCategory.Rent).ToArray())
                : !ContractBillingPrices.Equivalent(charges, other))
                missing.Add("room_contract_price_conflict");
        }
        var monthlyRent = pricingContract.RentAmount;
        AdvanceRentPeriod? rentPeriod = null;
        if (v2Rent)
        {
            var mode = ContractPaymentModes.Of(contract);
            bool SameCycle(Contract candidate)
            {
                var signed = ContractChargeSnapshot.RentCycleOf(candidate);
                return (signed == cycle || invoicedPeriod is not null && signed.Version == AdvanceRentPlan.CalendarVersion &&
                    (signed.Anchor == cycle.Anchor || priorInvoice!.Status == InvoiceStatus.Final &&
                        invoicedPeriod.RentStart <= end && end <= invoicedPeriod.RentEnd &&
                        priorInvoice.Recipients.Any(r => r.TenantUserId == candidate.TenantUserId))) &&
                    ContractPaymentModes.Of(candidate) == mode;
            }
            if (!SameCycle(pricingContract) || occupancies.Any(o => !SameCycle(o.Contract)))
                missing.Add("room_rent_cycle_conflict");
            rentPeriod = AdvanceRentPlan.ContractMonthContaining(cycle.Anchor, DateOnly.MaxValue, contract.RentAmount, end);
            if (rentPeriod is null || rentPeriod.StartDate > contract.EndDate)
                missing.Add("contract_rent_period_review_required");
            else
            {
                // Rent belongs to the actual anniversary interval, independent
                // of the representative used for calendar utilities and fees.
                var rentOccupants = await invoices.OccupanciesAsync(contract.RoomId, rentPeriod.StartDate, rentPeriod.EndDate, token);
                foreach (var occupancy in rentOccupants.Where(o => o.Contract.Id == id))
                    occupancy.Contract.ActualEndDate = end;
                var starting = InvoiceCalculator.V2StartOccupancies(rentOccupants, rentPeriod.StartDate);
                var first = rentPeriod.StartDate == cycle.Anchor;
                // Checkout rent is already an initial-payment obligation.
                // Always prove the original signed anchor amount, even if a
                // subsequent renewal has changed the monthly price.
                var rentSource = first ? starting.FirstOrDefault(o => o.Contract.Id == cycle.Id)?.Contract
                    : starting.FirstOrDefault()?.Contract;
                if (rentSource is null)
                    missing.Add("contract_rent_period_review_required");
                else
                {
                    var sourceRent = ContractBillingPrices.Read(rentSource, contract.Room.LocationId, missing)
                        .SingleOrDefault(p => p.Category == ChargeCategory.Rent);
                    if (sourceRent is null) missing.Add("rate_Rent");
                    else
                    {
                        monthlyRent = sourceRent.Rate;
                        charges = charges.Where(p => p.Category != ChargeCategory.Rent).Append(sourceRent)
                            .OrderBy(p => p.ChargeCode, StringComparer.Ordinal).ToArray();
                    }
                    foreach (var occupancy in rentOccupants)
                    {
                        if (!SameCycle(occupancy.Contract)) missing.Add("room_rent_cycle_conflict");
                        if (!occupancy.ContactsComplete) missing.Add("occupant_account_email_required");
                        var other = ContractBillingPrices.Read(occupancy.Contract, contract.Room.LocationId, missing);
                        if (!first && other.FirstOrDefault(p => p.Category == ChargeCategory.Rent)?.Rate != sourceRent?.Rate)
                            missing.Add("room_contract_price_conflict");
                    }
                }
            }
        }
        return new(context, contract.Room.LocationId, period, end, schedule, monthlyRent, pricingContract.SnapshotHashOrEmpty,
            occupiedDays, recipients, missing.Distinct().ToArray(), charges,
            PersonMonthOccupancy.ForRoomCapacity(contract.Room.Capacity, occupiedDays),
            cycle.Id, rentPeriod?.StartDate, rentPeriod?.EndDate, cycle.Id is null ? null : cycle.Anchor, occupancies,
            servicePeriod.StartDate, servicePeriod.EndDate);
    }
}
