using System.Text.Json;
using System.Text.Json.Serialization;
using BHome.Domain.Billing;
using BHome.Domain.PropertyManagement;
using BHome.Domain.TenantContracts;

namespace BHome.Application.PropertyManagement;

// Versioned documents use existing Compact24 JSON containers; physical assets and money remain native records.
public sealed record SetupDocument(Guid Id, Guid LocationId, string Kind, string Status, int Version,
    [property: JsonConverter(typeof(ExactSetupDataConverter))] JsonElement Data, DateTimeOffset? RecordedAt = null, Guid? RecordedBy = null);
public interface ISetupWorkspaceStore
{
    Task<SetupPage> PageAsync(Guid? locationId, string kind, Guid? assetId, int page, int pageSize, CancellationToken t);
    Task AuditAsync(Guid locationId, Guid targetId, Guid actor, string action, CancellationToken t);
    Task<T> TransactionAsync<T>(Guid locationId, Func<Task<T>> work, CancellationToken t);
    Task<SetupDocument?> GetAsync(Guid id, string kind, CancellationToken t);
    Task<IReadOnlyList<SetupDocument>> HistoryAsync(Guid id, string kind, CancellationToken t);
    Task<IReadOnlyList<SetupDocument>> ListAsync(Guid locationId, string kind, CancellationToken t);
    Task<SetupDocument> SaveAsync(Guid id, Guid locationId, string kind, string status, object data, int expectedVersion, Guid actor, CancellationToken t);
    Task<Guid?> RoomLocationAsync(Guid roomId, CancellationToken t);
    Task<IReadOnlyList<Guid>> RoomsAsync(Guid locationId, CancellationToken t);
    Task<IReadOnlyList<Room>> ReviewRoomsAsync(Guid locationId, CancellationToken t);
    Task<IReadOnlyList<RoomInventoryPhysicalAsset>> ReviewRoomAssetsAsync(Guid locationId, CancellationToken t);
    Task<IReadOnlyList<RoomInventoryPhysicalAsset>> ReviewCommonAssetsAsync(Guid locationId, CancellationToken t);
    Task<IReadOnlyList<SetupDocument>> ReviewDocumentsAsync(Guid locationId, Guid[] activeAssetIds, CancellationToken t);
    Task<IReadOnlyList<SetupDocument>> EvidenceDocumentsAsync(Guid locationId, Guid[] evidenceIds, CancellationToken t);
    Task<IReadOnlyList<SetupDocument>> SaveBatchAsync(Guid locationId, IReadOnlyList<SetupDocumentWrite> documents, Guid actor, CancellationToken t);
    Task RefreshLocationInventoryAsync(Guid locationId, Guid actor, CancellationToken t) => Task.CompletedTask;
    Task SaveInventoryAssetsAsync(Guid locationId, IReadOnlyList<AssetInventoryCreation> assets, Guid actor, CancellationToken t);
    Task<bool> EligibleRoomAsync(Guid roomId, CancellationToken t);
    Task<string?> RoomConfigurationLockReasonAsync(Guid roomId, CancellationToken t);
    Task<Asset?> AssetAsync(Guid id, CancellationToken t);
    Task<bool> HasOpenAssetWorkAsync(Guid id, CancellationToken t);
    Task<IReadOnlySet<Guid>> AssetsWithOpenWorkflowsAsync(Guid locationId, Guid[] assetIds, CancellationToken t);
    // Only the room configuration withdrawal command may ignore a matching resolved location checklist.
    Task<IReadOnlySet<Guid>> AssetsBlockingScopeWithdrawalAsync(Guid locationId, Guid[] assetIds, CancellationToken t) =>
        AssetsWithOpenWorkflowsAsync(locationId, assetIds, t);
    Task SaveAssetAsync(Asset asset, Guid actor, string reason, CancellationToken t);
    Task<IReadOnlyList<Asset>> AssetsAsync(Guid roomId, CancellationToken t);
    Task SaveAssetMetadataAsync(Guid assetId, AssetMetadata metadata, CancellationToken t);
    Task<IReadOnlyDictionary<Guid, AssetMetadata>> AssetMetadataAsync(Guid[] assetIds, CancellationToken t);
    Task<IReadOnlyList<AssetHistoryEntry>> AssetHistoryAsync(Guid assetId, CancellationToken t);
    Task<Contract?> ContractAsync(Guid id, CancellationToken t);
    Task SaveContractAsync(Contract contract, Guid actor, string action, CancellationToken t);
    Task NotifyPolicyPublicationAsync(Guid locationId, Guid policyId, CancellationToken t);
    Task<string?> EvidenceHashAsync(string objectKey, CancellationToken t);
    Task<Guid?> EvidenceIdAsync(Guid locationId, string objectKey, CancellationToken t);
    Task<SetupEvidenceUpload> UploadEvidenceAsync(Guid locationId, byte[] bytes, string contentType, Guid actor, CancellationToken t);
    Task<IReadOnlyList<UtilityRoomUsage>> UtilityUsageAsync(Guid locationId, UtilityType type, DateOnly period, CancellationToken t);
    Task<(Guid LocationId, UtilityType Type)?> MeterScopeAsync(Guid meterId, CancellationToken t);
}
public sealed record RoomInventoryPhysicalAsset(Asset Asset, AssetMetadata Metadata);
public sealed record AssetInventoryCreation(Asset Asset, AssetMetadata Metadata, string Reason);
public sealed record SetupDocumentWrite(Guid Id, string Kind, string Status, object Data, int ExpectedVersion);
public sealed record SetupEvidenceUpload(Guid EvidenceId, string ObjectKey);
public sealed record AssetTemplateItem(Guid Id, string Name, string Category, string TrackingMode, int Quantity, string? Unit = null,
    [property: JsonNumberHandling(JsonNumberHandling.AllowReadingFromString)] decimal? ReferencePrice = null);
public sealed record AssetTemplateWrite(Guid LocationId, string Name, AssetTemplateItem[] Items, int ExpectedVersion = 0,
    bool Scoped = false, Guid? ScopeRoomId = null);
public sealed record TemplatePublish(int ExpectedVersion);
public sealed record AssetTemplateAssignment(Guid? TemplateId, int ExpectedVersion = 0, string Reason = "");
public sealed record DesiredAssets(Guid TemplateId, int TemplateVersion, Guid RoomId, AssetTemplateItem[] Items, string Status);
public sealed record AssetSyncRoom(Guid RoomId, string Status);
public sealed record AssetSyncRun(Guid TemplateId, int TemplateVersion, IReadOnlyList<AssetSyncRoom> Rooms, Guid? RunId = null);
public sealed record AssetHistoryEntry(Guid Id, string Action, string Reason, DateTimeOffset OccurredAt, Guid ActorId, string Snapshot);
public sealed record AssetVerification(Guid TemplateId, Guid ItemId, string Code, int Quantity, string Condition, string EvidenceObjectKey, int ExpectedVersion, Guid? ExistingAssetId = null);
public sealed record AssetMetadata(string TrackingMode, int Quantity,
    [property: JsonNumberHandling(JsonNumberHandling.WriteAsString | JsonNumberHandling.AllowReadingFromString)] decimal? PurchaseCost,
    DateOnly? PurchaseDate, int? UsefulLifeMonths, string? Unit = null);
public sealed record AssetMetadataWrite(AssetMetadata Metadata, int ExpectedVersion, string Reason);
public sealed record AssetReplacement(string Code, string Condition, string Reason, int ExpectedVersion);
public sealed record AssetRestore(int ExpectedVersion, string Reason);
public sealed record AssetDiscrepancy(Guid AssetId, string Action);
public sealed record AssetRequirementProgress(Guid ItemId, int VerifiedQuantity);
public sealed record AssetInventory(IReadOnlyList<Asset> Physical, IReadOnlyList<SetupDocument> Desired, IReadOnlyDictionary<Guid, AssetMetadata>? Metadata = null,
    Guid? CurrentDesiredId = null, IReadOnlyList<AssetDiscrepancy>? Discrepancies = null, int AssignmentVersion = 0, Guid? AssignedTemplateId = null,
    IReadOnlyList<AssetRequirementProgress>? Progress = null);

public sealed record UtilityTier(decimal? Through, decimal Rate);
public sealed record UtilityTariffWrite(Guid LocationId, [property: JsonRequired] UtilityType UtilityType, DateOnly EffectiveFrom, DateOnly? EffectiveTo,
    string Supplier, string Classification, string SourceReference, UtilityTier[] Tiers, [property: JsonRequired] VndRounding Rounding, bool Verified,
    Guid? ReplacesId = null);
public sealed record UtilityMeterLink(Guid MeterId, Guid? ParentMeterId, string Scope, DateOnly EffectiveFrom, DateOnly? EffectiveTo);
public sealed record UtilitySourceMeter(Guid LocationId, UtilityType UtilityType, string Scope, string Code, Guid? ParentMeterId);
public sealed record UtilitySourceReading(Guid MeterId, DateOnly Period, [property: JsonRequired] decimal Opening, [property: JsonRequired] decimal Closing, string EvidenceObjectKey, bool HumanConfirmed);
public sealed record UtilityRoomUsage(Guid RoomId, Guid MeterId, Guid ReadingId, decimal Consumption);
public sealed record UtilityQuotaWrite(Guid LocationId, Guid RoomId, [property: JsonRequired] UtilityType UtilityType, DateOnly Period,
    [property: JsonRequired] decimal FreeQuantity, string SourceReference, bool Verified, int ExpectedVersion = 0);
public sealed record UtilityProfileWrite(Guid LocationId, Guid RoomId, [property: JsonRequired] UtilityType UtilityType, Guid TariffId,
    DateOnly EffectiveFrom, DateOnly? EffectiveTo, [property: JsonRequired] bool RequireQuota, [property: JsonRequired] bool RequireReconciliation, int ExpectedVersion = 0, Guid? ReplacesId = null);
public sealed record UtilitySourceBill(Guid LocationId, Guid MeterId, [property: JsonRequired] UtilityType UtilityType, DateOnly Period,
    [property: JsonRequired] decimal Consumption, [property: JsonRequired] decimal Amount, string Reference, string EvidenceObjectKey);
public sealed record UtilityReconcileInput(Guid LocationId, Guid SourceBillId, [property: JsonRequired] decimal Tolerance, string Reason, int ExpectedVersion = 0);
public sealed record UtilityReconciliation(Guid SourceBillId, decimal SourceConsumption, decimal RoomConsumption, decimal CommonConsumption,
    decimal Variance, decimal Tolerance, string Status, string Reason, string InputsHash);
public sealed record UtilityReconciliationView(Guid SourceBillId, string SourceConsumption, string RoomConsumption, string CommonConsumption,
    string Variance, string Tolerance, string Status, string Reason, string InputsHash)
{
    public static UtilityReconciliationView From(UtilityReconciliation value) => new(value.SourceBillId,
        Exact(value.SourceConsumption), Exact(value.RoomConsumption), Exact(value.CommonConsumption), Exact(value.Variance), Exact(value.Tolerance),
        value.Status, value.Reason, value.InputsHash);
    private static string Exact(decimal value) => value.ToString(System.Globalization.CultureInfo.InvariantCulture);
}
public sealed record UtilityCalculation(decimal Amount, string Snapshot, IReadOnlyList<string> MissingInputs);
public sealed record UtilityPeriodSegment(DateOnly From, DateOnly To, Guid TariffId, decimal Consumption, decimal FreeQuantity, string EvidenceObjectKey);
public sealed record UtilityPeriodBreakdown(Guid LocationId, Guid RoomId, UtilityType UtilityType, DateOnly Period, UtilityPeriodSegment[] Segments, bool HumanConfirmed, int ExpectedVersion = 0);
public sealed record UtilityVarianceReview(bool AcceptVariance, string Reason, int ExpectedVersion);
public interface IUtilityBilling
{
    Task<UtilityCalculation?> CalculateAsync(Guid roomId, UtilityType type, DateOnly period, decimal quantity, CancellationToken t);
}
public sealed record OperatingPolicyWrite(Guid LocationId, string Title, string Content, DateOnly EffectiveFrom = default, int ExpectedVersion = 0);
public sealed record OperatingPolicyBinding(Guid PolicyId, int Version, string ContentHash, string Title, string Content);
public sealed record AgreedOperatingPolicy(Guid ContractId, string Status, OperatingPolicyBinding? Policy, Guid? AmendmentId);
public sealed record PolicyAmendmentInput(Guid PolicyId, DateOnly EffectiveFrom, string Reason);
public sealed record PolicyAmendmentCancellation(string Reason);
public interface IOperatingPolicyWorkflow
{
    Task BindDraftAsync(Contract contract, CancellationToken t);
    Task<AgreedOperatingPolicy> AgreedAsync(Guid contractId, CancellationToken t);
    Task<Guid> AmendAsync(Guid contractId, PolicyAmendmentInput input, Guid key, CancellationToken t);
    Task ApplyAmendmentAsync(Contract contract, CancellationToken t);
}

public static class UtilityTariffMath
{
    public static decimal Calculate(decimal quantity, IReadOnlyList<UtilityTier> tiers, VndRounding rounding)
    {
        if (quantity < 0 || quantity > 1_000_000_000m || !Enum.IsDefined(rounding) || tiers.Count is < 1 or > 50)
            throw new PropertyException(400, "invalid_utility_tariff");
        decimal previous = 0, amount = 0;
        for (var i = 0; i < tiers.Count; i++)
        {
            var tier = tiers[i];
            if (tier is null) throw new PropertyException(400, "invalid_utility_tiers");
            if (tier.Rate < 0 || tier.Rate > 1_000_000_000m ||
                (i == tiers.Count - 1 ? tier.Through is not null : tier.Through is null || tier.Through <= previous))
                throw new PropertyException(400, "invalid_utility_tiers");
            var units = Math.Max(0, Math.Min(quantity, tier.Through ?? quantity) - previous);
            amount += units * tier.Rate;
            previous = tier.Through ?? quantity;
        }
        return decimal.Round(amount, 0, rounding == VndRounding.AwayFromZero ? MidpointRounding.AwayFromZero : MidpointRounding.ToEven);
    }
}
