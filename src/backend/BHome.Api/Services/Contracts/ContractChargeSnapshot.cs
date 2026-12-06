using System.Text.Json;
using BHome.Application.PropertyManagement;
using BHome.Domain.PropertyManagement;
using BHome.Domain.TenantContracts;

namespace BHome.Application.Contracts;

// The existing Compact24 agreed-price JSON is the durable source of agreed charges.
// Never reconstruct a missing contract snapshot from mutable property policies.
public static class ContractChargeSnapshot
{
    public sealed record LifecycleEvidence(int SchemaVersion, DateTimeOffset? BothPartiesSignedAt,
        DateTimeOffset? PaymentDeadlineAt, DateTimeOffset? FullPaymentConfirmedAt, DateTimeOffset? HoldingExpiryAt,
        DateTimeOffset? TimelyFullPaymentVerifiedAt, string? PaymentReviewReason);

    internal static LifecycleEvidence ReadLifecycle(Contract c)
    {
        if (string.IsNullOrWhiteSpace(c.HoldingLifecycleSnapshot)) return new(1, null, null, null, null, null, null);
        try { return JsonSerializer.Deserialize<LifecycleEvidence>(c.HoldingLifecycleSnapshot) ?? new(1, null, null, null, null, null, null); }
        catch (JsonException) { throw ContractException.Conflict("contract_holding_lifecycle_invalid"); }
    }

    internal static void StoreLifecycle(Contract c, LifecycleEvidence evidence)
    {
        if (evidence.SchemaVersion != 2) throw ContractException.Conflict("contract_holding_lifecycle_invalid");
        var p = Read(c);
        if (p.HoldingPolicy is not { PolicySchemaVersion: 2 }) throw ContractException.Conflict("dynamic_holding_policy_required");
        if (evidence.BothPartiesSignedAt is { } signed && evidence.PaymentDeadlineAt != signed.AddHours(p.HoldingPolicy.PaymentDeadlineHours))
            throw ContractException.Conflict("contract_holding_lifecycle_invalid");
        if (evidence.FullPaymentConfirmedAt is { } paid && evidence.HoldingExpiryAt != paid.AddDays(p.HoldingPolicy.HoldingDays))
            throw ContractException.Conflict("contract_holding_lifecycle_invalid");
        c.HoldingLifecycleSnapshot = JsonSerializer.Serialize(evidence);
    }

    internal static bool Dynamic(Contract c) => c.Kind == ContractKind.Holding &&
        !string.IsNullOrWhiteSpace(c.AgreedPriceSnapshot) && c.AgreedPriceSnapshot != "{}" &&
        Read(c).HoldingPolicy is { PolicySchemaVersion: 2 };

    internal static Task RecordBothSignedAsync(Contract c, IContractRepository repository, TimeProvider clock, CancellationToken t)
    {
        if (!Dynamic(c)) return Task.CompletedTask;
        var policy = Read(c).HoldingPolicy!;
        var both = c.SigningMode == ContractSigningModes.Internal
            ? (AnonymousContractSigningService.Complete(c) ? TryInternalSignedAt(c) : null)
            : new[] { c.OwnerSignerId, c.TenantUserId }.All(id => id is not null && c.Signatures.Any(s => s.SignerUserId == id &&
                s.SignedAt is not null && s.SnapshotHash == c.SnapshotHashOrEmpty && !string.IsNullOrWhiteSpace(s.SignedHash) &&
                !string.IsNullOrWhiteSpace(s.ProviderReference)))
                ? c.Signatures.Where(s => s.SignerUserId == c.OwnerSignerId || s.SignerUserId == c.TenantUserId).Max(s => s.SignedAt!.Value)
                : null;
        if (both is null) return Task.CompletedTask;
        var lifecycle = ReadLifecycle(c);
        if (lifecycle.BothPartiesSignedAt is not null) return Task.CompletedTask;
        var signedAt = both.Value.ToUniversalTime();
        StoreLifecycle(c, lifecycle with
        {
            SchemaVersion = 2,
            BothPartiesSignedAt = signedAt,
            PaymentDeadlineAt = signedAt.AddHours(policy.PaymentDeadlineHours)
        });
        repository.Audit(c.OwnerSignerId, "DynamicHoldingBothPartiesSigned", c.Id, clock.GetUtcNow());
        return Task.CompletedTask;
    }

    private static DateTimeOffset? TryInternalSignedAt(Contract c)
    {
        var e = AnonymousContractSigningService.AcceptedEvidence(c);
        if (e?.OwnerAcceptedAt is not { } owner || e.OwnerId != c.OwnerSignerId || e.SnapshotHash != c.SnapshotHashOrEmpty) return null;
        return owner > e.AcceptedAt ? owner : e.AcceptedAt;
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
                !Enum.IsDefined((ChargeCategory)c.Category) || !Enum.IsDefined((ChargingMethod)c.Method)) ||
            snapshot.Charges.Select(c => c.ChargeCode).Distinct(StringComparer.Ordinal).Count() != snapshot.Charges.Count ||
            snapshot.AgreedRent != contract.RentAmount ||
            snapshot.Charges.SingleOrDefault(c => c.ChargeCode == "RENT") is not { } rent ||
            rent.Rate != contract.RentAmount || rent.Category != (int)ChargeCategory.Rent ||
            rent.Method != (int)ChargingMethod.FixedPerRoomPerMonth)
            throw ContractException.Conflict("contract_price_snapshot_invalid");
        if (snapshot.HoldingPolicy is { } policy)
        {
            var quoted = HoldingPolicyRules.Quote(new(Guid.Empty, 0, 0, contract.Terms, policy.PolicyVersion,
                default, Guid.Empty, policy.PolicySchemaVersion, policy.MaxHoldingDays, policy.MinimumDepositPercentage, policy.PaymentDeadlineHours),
                policy.MonthlyRent, policy.HoldingDays);
            if (policy != quoted || policy.MonthlyRent != snapshot.AgreedRent || policy.RequiredHoldingDeposit != snapshot.HoldingDeposit ||
                snapshot.HoldingSettingsVersion is { } version && version != policy.PolicyVersion)
                throw ContractException.Conflict("contract_price_snapshot_invalid");
        }
        return snapshot;
    }

    internal static HoldingPolicySnapshot? DocumentHoldingPolicy(Contract contract) =>
        contract.Kind == ContractKind.Holding && !string.IsNullOrWhiteSpace(contract.AgreedPriceSnapshot) && contract.AgreedPriceSnapshot != "{}"
            ? Read(contract).HoldingPolicy : null;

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
                .Select(c => (c.ChargeCode, c.Category, c.Method, c.Rate))
                .SequenceEqual(Read(right).Charges.OrderBy(c => c.ChargeCode, StringComparer.Ordinal)
                    .Select(c => (c.ChargeCode, c.Category, c.Method, c.Rate)));
        }
        catch (ContractException) { return false; }
    }

    internal static IReadOnlyList<HoldingPriceCharge> FromPolicies(Contract contract, IReadOnlyList<PolicyDto> policies)
    {
        var charges = policies.Select(p => new HoldingPriceCharge(p.Id, p.ChargeCode, (int)p.Category, (int)p.Method,
            p.ChargeCode == "RENT" ? contract.RentAmount : p.Rate, p.EffectiveFrom, p.EffectiveTo, p.Version)
        { Name = p.Name, PolicyLocationId = p.LocationId, PolicyRoomId = p.RoomId, PolicyRoomTypeId = p.RoomTypeId }).ToList();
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
        int? holdingSettingsVersion = null, HoldingPolicySnapshot? holdingPolicy = null)
    {
        if (contract.Kind == ContractKind.Holding && !string.IsNullOrWhiteSpace(contract.AgreedPriceSnapshot) && contract.AgreedPriceSnapshot != "{}")
        {
            var existingPolicy = Read(contract).HoldingPolicy;
            if (existingPolicy is not null && holdingPolicy is not null && existingPolicy != holdingPolicy)
                throw ContractException.Conflict("contract_holding_policy_snapshot_immutable");
            holdingPolicy ??= existingPolicy;
        }
        if (holdingPolicy is not null && (holdingPolicy.MonthlyRent != contract.RentAmount || holdingPolicy.RequiredHoldingDeposit != contract.RequiredDeposit))
            throw ContractException.Conflict("contract_price_snapshot_invalid");
        if (contract.Kind == ContractKind.Holding && holdingSettingsVersion is null && !string.IsNullOrWhiteSpace(contract.AgreedPriceSnapshot) &&
            contract.AgreedPriceSnapshot != "{}")
            holdingSettingsVersion = Read(contract).HoldingSettingsVersion;
        contract.AgreedPriceSnapshot = JsonSerializer.Serialize(new HoldingPriceSnapshot(contract.RentAmount,
            contract.RequiredDeposit, contract.StartDate, contract.EndDate, contract.HoldingExpiryAt ?? default,
            trigger, at.ToUniversalTime(), charges)
        { SnapshotVersion = 1, HoldingSettingsVersion = holdingSettingsVersion, HoldingPolicy = holdingPolicy });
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
    }

    internal static void MarkMainBound(Contract contract, DateTimeOffset at)
    {
        if (contract.Kind is ContractKind.Holding or ContractKind.Addendum) return;
        _ = Read(contract);
        contract.PriceLockedAt ??= at.ToUniversalTime();
        contract.PriceLockTrigger ??= "ContractTermsBound";
    }
}
