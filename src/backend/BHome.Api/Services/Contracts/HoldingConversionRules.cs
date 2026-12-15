using System.Globalization;
using BHome.Application.PaymentsDebt;
using BHome.Domain.TenantContracts;

namespace BHome.Application.Contracts;

internal static class HoldingConversionRules
{
    internal const string RentalPeriodTrigger = "HoldingConvertedWithRentalPeriod";

    internal static void ValidatePeriod(DateOnly start, DateOnly end)
    {
        if (start == default || end <= start)
            throw ContractException.Invalid("invalid_contract_period_or_residents");
    }

    internal static bool StartsBeforeExpiry(DateOnly start, DateTimeOffset expiry) =>
        start != default && new DateTimeOffset(start.ToDateTime(TimeOnly.MinValue), TimeSpan.FromHours(7)) < expiry;

    private static bool ValidPeriod(Contract main, Contract holding)
    {
        try
        {
            var snapshot = ContractChargeSnapshot.Read(main);
            if (snapshot.Trigger != RentalPeriodTrigger)
                return holding.StartDate == main.StartDate && holding.EndDate == main.EndDate;
            return main.StartDate != default && main.EndDate > main.StartDate &&
                holding.HoldingExpiryAt is { } expiry && StartsBeforeExpiry(main.StartDate, expiry) &&
                snapshot.TenancyFrom == main.StartDate && snapshot.TenancyTo == main.EndDate &&
                ContractChargeSnapshot.IsIntact(main);
        }
        catch (ContractException) { return false; }
    }

    internal static bool ValidSource(Contract main, Contract? holding, DateTimeOffset now) =>
        holding is
        {
            Kind: ContractKind.Holding, Status: ContractStatus.Active, PriceLockedAt: not null,
            HoldingExpiryAt: { } expiry, ConvertedMainContractId: null
        } &&
        expiry > now && holding.Id == main.HoldingContractId && holding.RoomId == main.RoomId &&
        holding.OwnerSignerId == main.OwnerSignerId && holding.TenantUserId == main.TenantUserId &&
        holding.RepresentativeResidentId == main.RepresentativeResidentId &&
        ValidPeriod(main, holding) &&
        holding.RentAmount == main.RentAmount && SameTerms(main, holding) &&
        main.RequiredDeposit == Math.Max(holding.RentAmount, holding.RequiredDeposit) &&
        main.AppliedHoldingDeposit == holding.RequiredDeposit &&
        ContractPaymentModes.Of(holding) == ContractPaymentModes.Of(main) &&
        ContractChargeSnapshot.SameChargeTerms(holding, main) && ConfiguredTermsIntact(holding, main);

    // Historical contracts retain their existing hash representation. New
    // configured Holdings must reproduce the sealed document on both sides,
    // including the one-period conversion where no extra rent clause exists.
    internal static bool ConfiguredTermsIntact(Contract holding, Contract? main = null)
    {
        try
        {
            return ContractChargeSnapshot.Read(holding).HoldingPolicy is null ||
                ContractChargeSnapshot.IsIntact(holding) && (main is null || ContractChargeSnapshot.IsIntact(main));
        }
        catch (ContractException) { return false; }
    }

    internal static string BaseTerms(Contract holding, ConversionTermsSnapshot? configured) =>
        configured is null ? holding.Terms : string.Join("\n", new[] { holding.Terms, configured.PaymentTerms, configured.AdditionalTerms }
            .Where(term => !string.IsNullOrWhiteSpace(term)));

    // Conversion copies the Holding terms verbatim plus the captured Main policy, then RegisterAsync may
    // append the server-generated advance-rent clause before sealing Main.
    // Reconstruct the entire clause from the sealed dates and financial values;
    // a matching prefix alone must never authorize arbitrary additional terms.
    internal static bool SameTerms(Contract main, Contract holding)
    {
        ConversionTermsSnapshot? configured;
        try { configured = ContractChargeSnapshot.Read(main).ConversionTerms; }
        catch (ContractException) { return false; }
        if (configured is not null && !ContractChargeSnapshot.IsIntact(main)) return false;
        var baseTerms = BaseTerms(holding, configured);
        var cycle = ContractChargeSnapshot.RentCycleOf(main);
        if (main.Terms == baseTerms) return cycle.Version == AdvanceRentPlan.CalendarVersion;
        var prefix = baseTerms + "\nThanh toán tiền thuê ";
        if (!main.InitialPaymentRequired || !main.Terms.StartsWith(prefix, StringComparison.Ordinal) ||
            !ContractChargeSnapshot.IsIntact(main)) return false;
        var suffix = main.Terms.AsSpan(prefix.Length);
        var separator = suffix.IndexOf(' ');
        if (separator <= 0 || !int.TryParse(suffix[..separator], NumberStyles.None, CultureInfo.InvariantCulture, out var count) ||
            count < (cycle.Version == AdvanceRentPlan.ContractMonthVersion ? 1 : 2) ||
            count > AdvanceRentPlan.MaximumForCycle(main.StartDate, main.EndDate, cycle)) return false;
        try
        {
            var periods = AdvanceRentPlan.CreateForCycle(main.StartDate, main.EndDate, main.RentAmount, count, cycle);
            var mandatory = main.RentAmount + Math.Max(0, main.RequiredDeposit - main.AppliedHoldingDeposit);
            var optional = periods.Skip(1).Sum(p => p.Amount);
            var plan = new AdvanceRentSummary(count, 0, true, count, mandatory, optional, mandatory + optional,
                0, 0, "REGISTERED", periods)
            { RentPeriodVersion = cycle.Version == AdvanceRentPlan.ContractMonthVersion ? cycle.Version : null };
            return main.Terms == string.Join("\n", baseTerms, AdvanceRentPlan.Terms(plan));
        }
        catch (ContractException) { return false; }
        catch (OverflowException) { return false; }
    }

    internal static async Task RequireSourceAsync(IContractRepository repository, Contract main,
        DateTimeOffset now, CancellationToken token)
    {
        if (main.HoldingContractId is { } source && main.Status != ContractStatus.Active &&
            !ValidSource(main, await repository.FindAsync(source, token), now))
            throw ContractException.Conflict("source_holding_not_convertible");
    }
}
