using System.ComponentModel.DataAnnotations;
using System.Text.Json.Serialization;

namespace BHome.Application.StaffOperations;

// One immutable Location baseline. AssignmentId identifies the current responsible Staff;
// item observations and their provenance survive responsibility changes on the same task.
public sealed record LocationAssetInventoryItem(Guid Id, Guid? RoomId, string? RoomNumber,
    Guid? AssetId, string Name, int Quantity, string? CommonArea,
    bool Checked = false, bool Inherited = false, Guid? SourceHandoverContractId = null,
    string? Note = null, Guid? IncidentId = null)
{
    // Condition is a Staff observation, not an Owner asset-status mutation. The default keeps
    // snapshots created before this field existed readable without inventing an observation.
    public string Condition { get; init; } = "Unassessed";
    // Actual quantity observed by Staff; null denotes no recorded count (including legacy rows).
    public int? VerifiedQuantity { get; init; }
    // Unit comes from the Owner-confirmed room/common-area configuration. Old snapshots
    // without a unit remain readable and render as an explicit dash in the PDF.
    public string? Unit { get; init; }
    // Distinguishes an intentionally empty unit from a pre-unit legacy snapshot so
    // an existing Staff checklist can be safely enriched once from Owner data.
    public bool UnitCaptured { get; init; }
    // Audit provenance when a successor continues matching checks from a superseded task.
    // This does not make a prior Staff's signature the successor's signature.
    public Guid? PriorStaffTaskId { get; init; }
    public Guid? PriorStaffUserId { get; init; }
    // An Owner rework decision can challenge an otherwise valid Tenant baseline.
    // Keep the exact challenged source so automatic refresh cannot silently re-inherit it.
    public Guid? RecheckOfHandoverContractId { get; init; }
    // Owner explicitly challenged this row. A direct observation is required even
    // if the prior row was not inherited from a Tenant handover.
    public bool RequiresDirectRecheck { get; init; }
    // A resolved incident is not proof of physical adequacy. Keep the observation
    // until a Staff member explicitly checks it again.
    public bool IncidentRecheckRequired { get; init; }
    public Guid? RecheckedIncidentId { get; init; }
    public string? IncidentStatus { get; init; }
    public Guid[]? RecheckEvidenceIds { get; init; }
}

public sealed record LocationAssetScopeRemoval(LocationAssetInventoryItem PreviousItem,
    Guid? ConfirmedBy = null, DateTimeOffset? ConfirmedAt = null, bool OwnerApproved = false);

public sealed record LocationAssetInventorySnapshot(Guid AssignmentId, DateOnly EffectiveFrom,
    LocationAssetInventoryItem[] Items)
{
    // Not checklist entries: Owner has not yet attested the remaining rooms/common
    // configuration. Never represent these as Staff-checked or empty rooms.
    public string[] PendingOwnerRooms { get; init; } = [];
    public bool PendingOwnerCommonAssets { get; init; }
    // Server-only proof from the current physical ledger; never accepted from clients or persisted.
    [JsonIgnore]
    public Guid[] RetiredAssetIds { get; init; } = [];
    [JsonIgnore]
    public TaskIncidentTarget[] ResolvedScopeIncidents { get; init; } = [];
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public LocationAssetInventoryItem[]? PreviousScopeQuantities { get; init; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public LocationAssetScopeRemoval[]? ScopeRemovals { get; init; }
}

public sealed record LocationAssetInventoryView(Guid TaskId, Guid LocationId, Guid AssignmentId,
    string Status, int Version, int TotalCount, int CheckedCount, IReadOnlyList<LocationAssetInventoryItem> Items,
    IReadOnlyList<string>? PendingOwnerRooms = null, bool PendingOwnerCommonAssets = false)
{
    // Ordinary Staff observations may change until the current revision is approved.
    // Explicit resolved-incident recheck remains a separate workflow.
    public bool CanUpdateObservations { get; init; }
    public IReadOnlyList<LocationAssetScopeRemoval>? ScopeRemovals { get; init; }
    public IReadOnlyList<LocationAssetInventoryItem>? PreviousScopeQuantities { get; init; }
}

public sealed record LocationAssetInventoryReconcilePreview(Guid TaskId, int Version,
    int CurrentCount, int OwnerConfirmedCount, int RemovedCount, int AddedCount,
    int PreservedChecks, bool CanApply, string? BlockedReason);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record LocationAssetInventoryReconcileCommand(int Version, [property: JsonRequired] bool Confirmed);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record LocationAssetInventoryItemWrite(int Version, [property: JsonRequired] bool Checked,
    [StringLength(2000)] string? Note = null, Guid? IncidentId = null)
{
    // Older Mobile clients did not send Condition. Preserve their checked=true semantics as an
    // intact observation; checked=false is normalized to Unassessed by the service.
    public string Condition { get; init; } = "Intact";
    public int? VerifiedQuantity { get; init; }
    public Guid[]? RecheckEvidenceIds { get; init; }
    public bool ConfirmRemoval { get; init; }
}

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record LocationAssetInventoryRecheckStart([Range(1, int.MaxValue)] int Version);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record LocationAssetInventoryQuickConfirm([Range(1, int.MaxValue)] int Version,
    [property: JsonRequired] bool Confirmed, Guid? RoomId = null);
