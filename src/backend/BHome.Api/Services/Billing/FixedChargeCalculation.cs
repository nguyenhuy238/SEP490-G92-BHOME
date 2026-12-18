using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Serialization;
using BHome.Domain.Billing;
using BHome.Domain.PropertyManagement;
using BHome.Application.PropertyManagement;

namespace BHome.Application.Billing;

[JsonNumberHandling(JsonNumberHandling.AllowReadingFromString | JsonNumberHandling.WriteAsString)]
public sealed record FixedChargeSource(DateOnly BillingPeriod, string ChargeCode, string Category, Guid? PolicyId, int? PolicyVersion,
    decimal Rate, string PolicyReference, PartialMonthRule PartialMonth, VndRounding Rounding,
    int OccupiedDays, int PeriodDays, decimal CumulativePricedAmount, decimal AlreadyPricedAmount,
    decimal? PolicyCalculatedAmount = null, decimal ApprovedReduction = 0, Guid[]? ApprovedAdjustmentIds = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] int? ResidentCount = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] int? PersonDays = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] int? RoomCapacity = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] Guid? RentCycleId = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] int? ExemptResidentCount = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] int? MinimumChargeAge = null);
public sealed record FixedChargeCoverage(Guid SourceId, FixedChargeSource Source, decimal ApprovedReduction = 0, Guid[]? AdjustmentIds = null);
public sealed record FixedChargeResult(decimal? Amount, FixedChargeSource Source, IReadOnlyList<string> MissingInputs);
public interface IFixedChargeCoverage
{
    Task<IReadOnlyList<FixedChargeCoverage>> ReadAsync(Guid roomId, DateOnly period, string chargeCode, CancellationToken token);
    // Keep existing implementations and test doubles compatible. V2 still
    // returns all charges at the actual period: a foreign cycle must be
    // detected as conflicting evidence, not hidden from reconciliation.
    Task<IReadOnlyList<FixedChargeCoverage>> ReadAsync(Guid roomId, DateOnly period, string chargeCode,
        CancellationToken token, Guid? rentCycleId) => ReadAsync(roomId, period, chargeCode, token);
}

public static class FixedChargeCalculation
{
    public static string PolicyReference(PolicyDto policy, BillingSchedule schedule, string signedContractHash) =>
        PolicyReference(policy, schedule, signedContractHash, schedule.PartialMonth);

    private static string PolicyReference(PolicyDto policy, BillingSchedule schedule, string signedContractHash, PartialMonthRule partialMonth) =>
        VersionedPolicyReference(policy, Convert.ToHexString(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(new
        {
            policy.Id,
            policy.Version,
            policy.Category,
            policy.ChargeCode,
            policy.Method,
            // Signed rent is stored as whole VND on the contract but as numeric(18,4)
            // on invoice items. Keep its original whole-VND fingerprint when reading
            // legacy finalized invoices; decimal scale is not a price change.
            Rate = policy.Id == Guid.Empty && policy.Category == ChargeCategory.Rent && decimal.Truncate(policy.Rate) == policy.Rate
                ? decimal.Truncate(policy.Rate) : policy.Rate,
            PartialMonth = partialMonth,
            schedule.Rounding,
            SignedContract = policy.Id == Guid.Empty ? signedContractHash : ""
        }))));

    private static string VersionedPolicyReference(PolicyDto policy, string legacyReference) => policy.UseActualResidents != true
        ? legacyReference : Convert.ToHexString(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(new
        { LegacyReference = legacyReference, policy.UseActualResidents, policy.MinimumChargeAge })));

    public static FixedChargeResult Calculate(DateOnly period, PolicyDto policy, BillingSchedule schedule, string signedContractHash,
        int occupiedDays, IReadOnlyList<FixedChargeCoverage> coverage, PersonMonthOccupancy? people = null)
        => CalculateCore(period, DateTime.DaysInMonth(period.Year, period.Month), policy, schedule,
            signedContractHash, occupiedDays, coverage, people, null);

    // Shared by the V2 calendar invoice and the final fixed-charge settlement.
    // The stable room-cycle ID replaces the changing representative contract
    // hash in the policy fingerprint. The date is the actual anniversary start.
    public static FixedChargeResult CalculateForRentCycle(DateOnly periodStart, DateOnly periodEnd,
        Guid rentCycleId, PolicyDto policy, BillingSchedule schedule, int occupiedDays,
        IReadOnlyList<FixedChargeCoverage> coverage)
    {
        if (rentCycleId == Guid.Empty || periodEnd < periodStart ||
            policy.Category != ChargeCategory.Rent || policy.ChargeCode != "RENT" ||
            occupiedDays < 0 || occupiedDays > periodEnd.DayNumber - periodStart.DayNumber + 1)
            throw new ArgumentOutOfRangeException(nameof(periodStart), "Invalid signed rent cycle coverage.");
        return CalculateCore(periodStart, periodEnd.DayNumber - periodStart.DayNumber + 1,
            policy, schedule, $"rent-cycle:{rentCycleId:N}", occupiedDays, coverage, null, rentCycleId);
    }

    public static FixedChargeResult CalculateContractRent(DateOnly start, DateOnly end, Guid cycleId,
        PolicyDto policy, BillingSchedule schedule, IReadOnlyList<FixedChargeCoverage> coverage,
        int? occupiedDays = null) =>
        CalculateForRentCycle(start, end, cycleId, policy, schedule,
            occupiedDays ?? end.DayNumber - start.DayNumber + 1, coverage);

    public static FixedChargeResult CalculateContractService(DateOnly start, DateOnly end, PolicyDto policy,
        BillingSchedule schedule, string signedContractHash, IReadOnlyList<FixedChargeCoverage> coverage, PersonMonthOccupancy people, int? occupiedDays = null)
        => CalculateCore(start, end.DayNumber - start.DayNumber + 1, policy, schedule, signedContractHash,
            occupiedDays ?? end.DayNumber - start.DayNumber + 1, coverage, people, null);

    private static FixedChargeResult CalculateCore(DateOnly period, int days, PolicyDto policy, BillingSchedule schedule,
        string signedContractHash, int occupiedDays, IReadOnlyList<FixedChargeCoverage> coverage,
        PersonMonthOccupancy? people, Guid? rentCycleId)
    {
        var partialMonth = rentCycleId is null ? schedule.PartialMonth : PartialMonthRule.FullMonth;
        var reference = PolicyReference(policy, schedule, signedContractHash, partialMonth);
        var perPerson = policy.Method == ChargingMethod.FixedPerPersonPerMonth;
        var missing = new List<string>();
        if (rentCycleId is not null && occupiedDays == 0)
            missing.Add("fixed_charge_occupancy_required");
        decimal cumulative;
        if (perPerson)
        {
            if (people is not { IsComplete: true, ResidentCount: >= 0, PersonDays: >= 0 } ||
                (policy.UseActualResidents != true && (people.ResidentCount == 0 || people.PersonDays == 0)) ||
                people.PersonDays < people.ResidentCount || people.PersonDays > (long)people.ResidentCount * occupiedDays)
            {
                missing.Add("fixed_charge_resident_occupancy_required");
                cumulative = 0;
            }
            else if (people.ResidentCount == 0) cumulative = 0;
            else
            {
                // Use exact person-days and round once at the VND amount boundary.
                cumulative = schedule.PartialMonth == PartialMonthRule.FullMonth
                    ? InvoiceMath.Amount(policy.Rate, people.ResidentCount, occupiedDays, days, schedule.PartialMonth, schedule.Rounding, false)
                    : InvoiceMath.Amount(policy.Rate, people.PersonDays, 1, days, schedule.PartialMonth, schedule.Rounding, false);
            }
        }
        else
            cumulative = InvoiceMath.Amount(policy.Rate, 1, occupiedDays, days, partialMonth, schedule.Rounding, false);
        var previous = coverage.Count == 0 ? 0 : coverage.Max(c => c.Source.CumulativePricedAmount);
        var reduction = coverage.Sum(c => c.ApprovedReduction);
        foreach (var prior in coverage)
        {
            if (prior.Source.BillingPeriod != period || prior.Source.ChargeCode != policy.ChargeCode || prior.Source.PolicyReference != reference)
                missing.Add("fixed_charge_policy_changed");
            if (rentCycleId is not null && prior.Source.RentCycleId != rentCycleId)
                missing.Add("fixed_charge_rent_cycle_conflict");
            if (perPerson && (prior.Source.ResidentCount is null || prior.Source.PersonDays is null ||
                prior.Source.ResidentCount < 0 || prior.Source.PersonDays < 0 ||
                (policy.UseActualResidents != true && (prior.Source.ResidentCount == 0 || prior.Source.PersonDays == 0))))
                missing.Add("fixed_charge_coverage_invalid");
            if (perPerson && prior.Source.RoomCapacity != people?.RoomCapacity)
                missing.Add("fixed_charge_policy_changed");
            if (prior.Source.CumulativePricedAmount > cumulative && prior.Source.CumulativePricedAmount - cumulative > reduction)
                missing.Add("fixed_charge_occupancy_changed");
            if (prior.ApprovedReduction < 0 || prior.Source.AlreadyPricedAmount < 0 || prior.Source.CumulativePricedAmount < prior.Source.AlreadyPricedAmount)
                missing.Add("fixed_charge_coverage_invalid");
        }
        var source = new FixedChargeSource(period, policy.ChargeCode, policy.Category.ToString(), policy.Id == Guid.Empty ? null : policy.Id,
            policy.Id == Guid.Empty ? null : policy.Version, policy.Rate, reference, partialMonth, schedule.Rounding,
            occupiedDays, days, Math.Max(cumulative, previous), previous, cumulative, reduction,
            coverage.SelectMany(c => c.AdjustmentIds ?? []).Distinct().Order().ToArray(),
            perPerson ? people?.ResidentCount : null, perPerson ? people?.PersonDays : null,
            perPerson ? people?.RoomCapacity : null, rentCycleId,
            perPerson && policy.UseActualResidents == true ? people?.ExemptResidentCount : null,
            perPerson && policy.UseActualResidents == true ? policy.MinimumChargeAge : null);
        return new(missing.Count == 0 ? Math.Max(0, cumulative - previous) : null, source, missing.Distinct().ToArray());
    }
}
