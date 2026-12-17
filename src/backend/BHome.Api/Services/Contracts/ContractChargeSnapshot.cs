using System.Text.Json;
using BHome.Application.PaymentsDebt;
using BHome.Application.PropertyManagement;
using BHome.Domain.PropertyManagement;
using BHome.Domain.TenantContracts;

namespace BHome.Application.Contracts;

// The existing Compact24 agreed-price JSON is the durable source of agreed charges.
// Never reconstruct a missing contract snapshot from mutable property policies.
public static class ContractChargeSnapshot
{
    internal static MainContractFinancialClauseSnapshot? DocumentFinancial(Contract c) =>
        string.IsNullOrWhiteSpace(c.AgreedPriceSnapshot) || c.AgreedPriceSnapshot == "{}" ? null : Read(c).FinancialClause;
    internal static void StoreFinancial(Contract c, MainContractFinancialClauseSnapshot snapshot)
    {
        if (c.Kind == ContractKind.Holding || c.Status != ContractStatus.Draft || c.Signatures.Count != 0)
            throw ContractException.Conflict("financial_clause_immutable");
        c.AgreedPriceSnapshot = JsonSerializer.Serialize(Read(c) with { FinancialClause = snapshot });
    }
    public static HoldingPriceSnapshot Read(Contract contract)
    {
        if (string.IsNullOrWhiteSpace(contract.AgreedPriceSnapshot) || contract.AgreedPriceSnapshot == "{}")
            throw ContractException.Conflict("contract_price_snapshot_missing");
        HoldingPriceSnapshot? snapshot;
        try { snapshot = JsonSerializer.Deserialize<HoldingPriceSnapshot>(contract.AgreedPriceSnapshot); }
        catch (JsonException) { throw ContractException.Conflict("contract_price_snapshot_invalid"); }
        if (snapshot is null || snapshot.SnapshotVersion is < 0 or > 1 || snapshot.Charges is null ||
            snapshot.Charges.Any(c => c is null || string.IsNullOrWhiteSpace(c.ChargeCode) || c.Rate < 0 ||
                !Enum.IsDefined((ChargeCategory)c.Category) || !Enum.IsDefined((ChargingMethod)c.Method) ||
                c.UseActualResidents && (c.Category != (int)ChargeCategory.ServiceFee || c.Method != (int)ChargingMethod.FixedPerPersonPerMonth) ||
                c.MinimumChargeAge is not null && (!c.UseActualResidents || c.MinimumChargeAge is < 1 or > 150)) ||
            snapshot.Charges.Select(c => c.ChargeCode).Distinct(StringComparer.Ordinal).Count() != snapshot.Charges.Count ||
            snapshot.AgreedRent != contract.RentAmount ||
            snapshot.Charges.SingleOrDefault(c => c.ChargeCode == "RENT") is not { } rent ||
            rent.Rate != contract.RentAmount || rent.Category != (int)ChargeCategory.Rent ||
            rent.Method != (int)ChargingMethod.FixedPerRoomPerMonth)
            throw ContractException.Conflict("contract_price_snapshot_invalid");
        if (snapshot.HoldingPolicy is { } policy)
        {
            if (contract.Kind != ContractKind.Holding || policy.Policy is null || !policy.Policy.Valid() || policy.HoldingDays < 1 ||
                policy.HoldingDays > policy.Policy.MaxHoldingDays ||
                (contract.ActivatedAt is { } activated
                    ? contract.HoldingExpiryAt != activated.AddDays(policy.HoldingDays)
                    : policy.ExpiresAt != contract.HoldingExpiryAt) ||
                snapshot.HoldingDeposit != contract.RequiredDeposit || policy.ExpectedSecurityDeposit != contract.RentAmount)
                throw ContractException.Conflict("contract_price_snapshot_invalid");
            var amounts = policy.Policy.Calculate(contract.RentAmount, policy.HoldingDays);
            if (amounts.Minimum != policy.MinimumDeposit || amounts.Daily != policy.DepositByDays ||
                amounts.Deposit != contract.RequiredDeposit || amounts.Deposit > policy.ExpectedSecurityDeposit)
                throw ContractException.Conflict("contract_price_snapshot_invalid");
        }
        if (snapshot.ConversionTerms is { } terms &&
            (contract.Kind != ContractKind.Main || contract.HoldingContractId is null ||
             snapshot.Trigger != HoldingConversionRules.RentalPeriodTrigger ||
             terms.SettingsVersion < 1 || string.IsNullOrWhiteSpace(terms.PaymentTerms) || terms.AdditionalTerms is null))
            throw ContractException.Conflict("contract_price_snapshot_invalid");
        if (snapshot.RentPeriodVersion is { } version &&
            (version != AdvanceRentPlan.ContractMonthVersion || contract.Kind is not (ContractKind.Main or ContractKind.Renewal) ||
             snapshot.RentCycleAnchor is not { } anchor || anchor == default || anchor > snapshot.TenancyFrom ||
             snapshot.RentCycleId is not { } cycleId || cycleId == Guid.Empty ||
             contract.Status != ContractStatus.Draft && (snapshot.TenancyFrom != contract.StartDate || snapshot.TenancyTo != contract.EndDate)) ||
            snapshot.RentPeriodVersion is null && (snapshot.RentCycleAnchor is not null || snapshot.RentCycleId is not null))
            throw ContractException.Conflict("contract_rent_period_snapshot_invalid");
        return snapshot;
    }

    public static int RentPeriodVersion(Contract contract) => DocumentRentPeriodVersion(contract) ?? AdvanceRentPlan.CalendarVersion;

    internal static int? DocumentRentPeriodVersion(Contract contract) =>
        string.IsNullOrWhiteSpace(contract.AgreedPriceSnapshot) || contract.AgreedPriceSnapshot == "{}" ? null : Read(contract).RentPeriodVersion;

    public static RentCycle RentCycleOf(Contract contract)
    {
        if (string.IsNullOrWhiteSpace(contract.AgreedPriceSnapshot) || contract.AgreedPriceSnapshot == "{}") return RentCycle.Legacy(contract.StartDate);
        var snapshot = Read(contract);
        return snapshot.RentPeriodVersion is { } version
            ? new(version, snapshot.RentCycleAnchor!.Value, snapshot.RentCycleId)
            : RentCycle.Legacy(contract.StartDate);
    }

    internal static IReadOnlyList<HoldingPriceCharge>? DocumentCharges(Contract contract)
    {
        if (string.IsNullOrWhiteSpace(contract.AgreedPriceSnapshot) || contract.AgreedPriceSnapshot == "{}") return null;
        var snapshot = Read(contract);
        return snapshot.SnapshotVersion == 1 ? snapshot.Charges : null;
    }

    public static bool IsIntact(Contract contract)
    {
        try { return contract.SnapshotHashOrEmpty == ContractDocumentSnapshot.Hash(ContractService.Document(contract)); }
        catch (ContractException) { return false; }
    }

    internal static IReadOnlyList<HoldingPriceCharge>? ViewCharges(Contract contract)
    {
        try { return Read(contract).Charges; }
        catch (ContractException) { return null; }
    }

    internal static bool SameChargeTerms(Contract left, Contract right)
    {
        try
        {
            return Read(left).Charges.OrderBy(c => c.ChargeCode, StringComparer.Ordinal)
                .Select(c => (c.ChargeCode, c.Category, c.Method, c.Rate, c.UseActualResidents, c.MinimumChargeAge))
                .SequenceEqual(Read(right).Charges.OrderBy(c => c.ChargeCode, StringComparer.Ordinal)
                    .Select(c => (c.ChargeCode, c.Category, c.Method, c.Rate, c.UseActualResidents, c.MinimumChargeAge)));
        }
        catch (ContractException) { return false; }
    }

    internal static IReadOnlyList<HoldingPriceCharge> FromPolicies(Contract contract, IReadOnlyList<PolicyDto> policies)
    {
        var existingHolding = contract.Kind == ContractKind.Holding && !string.IsNullOrWhiteSpace(contract.AgreedPriceSnapshot) &&
            contract.AgreedPriceSnapshot != "{}" ? Read(contract).Charges : null;
        var charges = policies.Select(p =>
        {
            var actual = p.Method == ChargingMethod.FixedPerPersonPerMonth &&
                (p.UseActualResidents ?? (existingHolding is null || existingHolding.Any(old => old.ChargeCode == p.ChargeCode && old.UseActualResidents)));
            return new HoldingPriceCharge(p.Id, p.ChargeCode, (int)p.Category, (int)p.Method,
                p.ChargeCode == "RENT" ? contract.RentAmount : p.Rate, p.EffectiveFrom, p.EffectiveTo, p.Version)
            {
                Name = p.Name,
                PolicyLocationId = p.LocationId,
                PolicyRoomId = p.RoomId,
                PolicyRoomTypeId = p.RoomTypeId,
                MinimumChargeAge = actual ? p.MinimumChargeAge : null,
                UseActualResidents = actual
            };
        }).ToList();
        // The direct contract/renewal API already accepts an agreed rent explicitly.
        // It may have no RENT policy; the contract itself is then the rate source.
        if (!charges.Any(p => p.ChargeCode == "RENT"))
            charges.Add(new(Guid.Empty, "RENT", (int)ChargeCategory.Rent, (int)ChargingMethod.FixedPerRoomPerMonth,
                contract.RentAmount, contract.StartDate, null, 0)
            { Name = "Tiền thuê phòng" });
        return charges.OrderBy(p => p.ChargeCode, StringComparer.Ordinal).ToArray();
    }

    // Older drafts have no scope metadata; keep checking the original immutable
    // policy identity, version, dates, name and all economic fields.
    internal static bool SameDraftChargeReferences(IReadOnlyList<HoldingPriceCharge> existing, IReadOnlyList<HoldingPriceCharge> current) =>
        existing.Count == current.Count && existing.Zip(current).All(pair =>
            pair.First.PolicyLocationId is null
                ? pair.First == (pair.Second with { PolicyLocationId = null, PolicyRoomId = null, PolicyRoomTypeId = null })
                : pair.First == pair.Second);

    internal static void Store(Contract contract, IReadOnlyList<HoldingPriceCharge> charges, string trigger, DateTimeOffset at,
        int? holdingSettingsVersion = null, HoldingPolicySnapshot? holdingPolicy = null, ConversionTermsSnapshot? conversionTerms = null,
        RentCycle? rentCycle = null)
    {
        if (contract.Kind == ContractKind.Holding && !string.IsNullOrWhiteSpace(contract.AgreedPriceSnapshot) && contract.AgreedPriceSnapshot != "{}")
        {
            var existingPolicy = Read(contract).HoldingPolicy;
            if (existingPolicy is not null && holdingPolicy is not null && existingPolicy != holdingPolicy)
                throw ContractException.Conflict("contract_holding_policy_snapshot_immutable");
            holdingPolicy ??= existingPolicy;
        }
        if (contract.Kind == ContractKind.Holding && holdingSettingsVersion is null && !string.IsNullOrWhiteSpace(contract.AgreedPriceSnapshot) &&
            contract.AgreedPriceSnapshot != "{}")
        {
            var existing = Read(contract);
            holdingSettingsVersion = existing.HoldingSettingsVersion;
            holdingPolicy ??= existing.HoldingPolicy;
        }
        MainContractFinancialClauseSnapshot? financial = null;
        if (!string.IsNullOrWhiteSpace(contract.AgreedPriceSnapshot) && contract.AgreedPriceSnapshot != "{}")
        {
            var prior = Read(contract);
            financial = prior.FinancialClause;
            if (prior.RentPeriodVersion is { } version)
                rentCycle ??= new(version, prior.RentCycleAnchor!.Value, prior.RentCycleId);
            if (prior.ConversionTerms is not null && conversionTerms is not null && prior.ConversionTerms != conversionTerms)
                throw ContractException.Conflict("contract_conversion_terms_immutable");
            conversionTerms ??= prior.ConversionTerms;
        }
        contract.AgreedPriceSnapshot = JsonSerializer.Serialize(new HoldingPriceSnapshot(contract.RentAmount,
            contract.RequiredDeposit, contract.StartDate, contract.EndDate, contract.HoldingExpiryAt ?? default,
            trigger, at.ToUniversalTime(), charges)
        {
            SnapshotVersion = 1,
            HoldingSettingsVersion = holdingSettingsVersion,
            HoldingPolicy = holdingPolicy,
            FinancialClause = financial,
            ConversionTerms = conversionTerms,
            RentPeriodVersion = rentCycle?.Version == AdvanceRentPlan.ContractMonthVersion ? rentCycle.Version : null,
            RentCycleAnchor = rentCycle?.Version == AdvanceRentPlan.ContractMonthVersion ? rentCycle.Anchor : null,
            RentCycleId = rentCycle?.Version == AdvanceRentPlan.ContractMonthVersion ? rentCycle.Id ?? contract.Id : null
        });
        _ = Read(contract);
    }

    internal static async Task RejectUtilityProfileAsync(IContractRepository repository, Contract contract, CancellationToken t)
    {
        if (await repository.HasUtilityProfileAsync(contract.RoomId, contract.StartDate, contract.EndDate, t))
            throw ContractException.Conflict("contract_utility_profile_requires_review");
    }

    internal static void RequireComplete(Contract contract)
    {
        var charges = Read(contract).Charges;
        foreach (var (code, category) in new[] { ("ELECTRICITY", ChargeCategory.Electricity), ("WATER", ChargeCategory.Water) })
            if (charges.SingleOrDefault(c => c.ChargeCode == code) is not { } charge ||
                charge.Category != (int)category || charge.Method != (int)ChargingMethod.Metered)
                throw ContractException.Conflict("missing_policy_" + code.ToLowerInvariant());
        if (charges.Any(c => !PropertyRules.ValidCharge((ChargeCategory)c.Category, (ChargingMethod)c.Method, c.ChargeCode)))
            throw ContractException.Conflict("unsupported_contract_charge_unit");
    }

    internal static async Task ValidateBindingAsync(IContractRepository repository, Contract contract, CancellationToken t, bool checkProfile = true)
    {
        RequireComplete(contract);
        if (checkProfile) await RejectUtilityProfileAsync(repository, contract, t);
        var overlapping = await repository.BindingContractsAsync(contract.RoomId, contract.Id, contract.StartDate, contract.EndDate, t);
        if (overlapping.Any(other => other.Id != contract.HoldingContractId &&
            (!IsIntact(other) || !SameChargeTerms(contract, other))))
            throw ContractException.Conflict("room_contract_price_conflict");
        if (contract.Kind is ContractKind.Main or ContractKind.Renewal)
        {
            var cycle = RentCycleOf(contract);
            if (overlapping.Any(other => other.Id != contract.HoldingContractId &&
                other.Kind is ContractKind.Main or ContractKind.Renewal &&
                (cycle.Version != RentPeriodVersion(other) ||
                 cycle.Version == AdvanceRentPlan.ContractMonthVersion && cycle != RentCycleOf(other))))
                throw ContractException.Conflict("room_rent_cycle_conflict");
        }
    }

    internal static void MarkMainBound(Contract contract, DateTimeOffset at)
    {
        if (contract.Kind is ContractKind.Holding or ContractKind.Addendum) return;
        _ = Read(contract);
        contract.PriceLockedAt ??= at.ToUniversalTime();
        contract.PriceLockTrigger ??= "ContractTermsBound";
    }
}
