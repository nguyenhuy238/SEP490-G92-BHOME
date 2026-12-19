using System.Text.Json;
using BHome.Domain.Billing;

namespace BHome.Application.StaffOperations;

public static class LocationAssetInventorySync
{
    public const string Result = "Đã hoàn tất kiểm kê tài sản; hệ thống tự chuyển sang chờ Owner duyệt biên bản.";

    public static bool SameOwnerItem(LocationAssetInventoryItem left, LocationAssetInventoryItem right) =>
        left.Id == right.Id && left.RoomId == right.RoomId && left.RoomNumber == right.RoomNumber &&
        left.AssetId == right.AssetId && left.Name == right.Name && left.Quantity == right.Quantity &&
        left.CommonArea == right.CommonArea &&
        (!left.UnitCaptured || !right.UnitCaptured ||
         string.Equals(left.Unit?.Trim() ?? "", right.Unit?.Trim() ?? "", StringComparison.OrdinalIgnoreCase)) &&
        ((left.Inherited == right.Inherited && left.SourceHandoverContractId == right.SourceHandoverContractId) ||
         (!left.Inherited && left.SourceHandoverContractId is null && right.Inherited &&
          left.RecheckOfHandoverContractId is { } challenged && challenged == right.SourceHandoverContractId));

    public static bool HasStaffWork(LocationAssetInventoryItem item) =>
        item.Checked || item.Inherited || item.IncidentId.HasValue || item.RecheckOfHandoverContractId.HasValue ||
        item.RequiresDirectRecheck || item.IncidentRecheckRequired || item.RecheckedIncidentId.HasValue ||
        item.VerifiedQuantity.HasValue || !string.IsNullOrWhiteSpace(item.Note);

    public static LocationAssetInventorySnapshot ProjectIncidentRechecks(LocationAssetInventorySnapshot snapshot,
        Guid locationId, IReadOnlyList<TaskIncidentTarget> reports)
    {
        var targets = reports.ToDictionary(x => x.Id);
        return snapshot with
        {
            Items = snapshot.Items.Select(i =>
            {
                if (i.IncidentId is not { } id || !targets.TryGetValue(id, out var report) ||
                    report.LocationId != locationId || report.RoomId != i.RoomId || report.AssetId != i.AssetId)
                    return i;
                var pending = !i.Inherited && i.Checked && i.Condition is "Missing" or "Damaged" &&
                    report.IsResolved && i.RecheckedIncidentId != id;
                return i with
                {
                    IncidentRecheckRequired = pending,
                    IncidentStatus = report.IsResolved ? "Resolved" : report.IsValidReport ? "Open" : "Unavailable"
                };
            }).ToArray()
        };
    }

    // Never silently discard a Staff observation or change the identity of an inherited item.
    public static bool TryMerge(LocationAssetInventorySnapshot current, LocationAssetInventorySnapshot confirmed,
        out LocationAssetInventorySnapshot merged)
    {
        merged = current;
        if (current.AssignmentId != confirmed.AssignmentId ||
            current.Items.Select(i => i.Id).Distinct().Count() != current.Items.Length ||
            confirmed.Items.Select(i => i.Id).Distinct().Count() != confirmed.Items.Length) return false;
        var next = confirmed.Items.ToDictionary(i => i.Id);
        var removals = (current.ScopeRemovals ?? []).ToList();
        var quantities = (current.PreviousScopeQuantities ?? []).ToList();
        bool ScopeConfirmed(LocationAssetInventoryItem item) => item.RoomId.HasValue
            ? !(confirmed.PendingOwnerRooms ?? []).Contains(item.RoomNumber)
            : !confirmed.PendingOwnerCommonAssets;
        bool Resolved(LocationAssetInventoryItem item) => item.IncidentId is { } incidentId &&
            confirmed.ResolvedScopeIncidents.Any(x => x.Id == incidentId && x.RoomId == item.RoomId &&
                x.AssetId == item.AssetId && x.IsResolved);
        bool Unencumbered(LocationAssetInventoryItem item) => !item.Inherited &&
            item.SourceHandoverContractId is null && item.RecheckOfHandoverContractId is null;
        bool CanReduce(LocationAssetInventoryItem item, LocationAssetInventoryItem replacement) =>
            Unencumbered(item) && !replacement.Inherited && item.AssetId.HasValue &&
            item.Condition is "Missing" or "Damaged" && Resolved(item) && ScopeConfirmed(item) &&
            replacement.Quantity > 0 && replacement.Quantity < item.Quantity &&
            SameOwnerItem(item with { Quantity = replacement.Quantity }, replacement);
        // A retired physical Asset alone is not enough: the Owner must have
        // confirmed the new room/common-area scope without the retired Asset.
        bool CanRemove(LocationAssetInventoryItem item) =>
            Unencumbered(item) && item.AssetId is { } assetId && confirmed.RetiredAssetIds.Contains(assetId) &&
            !confirmed.Items.Any(x => x.AssetId == assetId) && ScopeConfirmed(item) &&
            (!item.IncidentId.HasValue || Resolved(item));
        // Do not carry a stale withdrawal into a scope where the Asset is active again.
        if (removals.Any(r => !r.OwnerApproved && !CanRemove(r.PreviousItem))) return false;
        // A previously pending withdrawal is now finalized by the verified Owner scope itself.
        removals = removals.Select(r => CanRemove(r.PreviousItem) ? r with { OwnerApproved = true } : r).ToList();
        foreach (var item in current.Items)
        {
            if (next.TryGetValue(item.Id, out var replacement) && SameOwnerItem(item, replacement)) continue;
            if (replacement is not null && CanReduce(item, replacement))
            {
                quantities.Add(item);
                continue;
            }
            if (CanRemove(item))
            {
                if (!removals.Any(r => r.PreviousItem.AssetId == item.AssetId))
                    removals.Add(new(item, OwnerApproved: true));
                continue;
            }
            if (HasStaffWork(item)) return false;
        }
        var old = current.Items.ToDictionary(i => i.Id);
        merged = confirmed with
        {
            EffectiveFrom = current.EffectiveFrom,
            ScopeRemovals = removals.Count == 0 ? null : removals.ToArray(),
            PreviousScopeQuantities = quantities.Count == 0 ? null : quantities.ToArray(),
            Items = confirmed.Items.Select(i => old.TryGetValue(i.Id, out var previous) && SameOwnerItem(previous, i)
                ? i with
                {
                    Checked = previous.RecheckOfHandoverContractId.HasValue ? previous.Checked : i.Checked || previous.Checked,
                    Inherited = previous.RecheckOfHandoverContractId.HasValue ? false : i.Inherited,
                    SourceHandoverContractId = previous.RecheckOfHandoverContractId.HasValue ? null : i.SourceHandoverContractId,
                    Condition = previous.Condition,
                    VerifiedQuantity = previous.VerifiedQuantity,
                    Note = previous.Note,
                    IncidentId = previous.IncidentId,
                    Unit = previous.UnitCaptured && !i.UnitCaptured ? previous.Unit : i.Unit,
                    UnitCaptured = previous.UnitCaptured || i.UnitCaptured,
                    PriorStaffTaskId = previous.PriorStaffTaskId,
                    PriorStaffUserId = previous.PriorStaffUserId,
                    RecheckOfHandoverContractId = previous.RecheckOfHandoverContractId,
                    RequiresDirectRecheck = previous.RequiresDirectRecheck,
                    IncidentRecheckRequired = previous.IncidentRecheckRequired,
                    RecheckedIncidentId = previous.RecheckedIncidentId,
                    IncidentStatus = previous.IncidentStatus,
                    RecheckEvidenceIds = previous.RecheckEvidenceIds
                } : previous is not null && CanReduce(previous, i)
                    ? i with
                    {
                        Checked = previous.Checked && previous.VerifiedQuantity == i.Quantity,
                        Condition = previous.Checked && previous.VerifiedQuantity == i.Quantity ? "Unassessed" : i.Condition,
                        VerifiedQuantity = previous.VerifiedQuantity == i.Quantity ? i.Quantity : null,
                        RequiresDirectRecheck = previous.VerifiedQuantity != i.Quantity
                    }
                    : i.AssetId is null && i.Quantity == 0 && removals.Any(r => r.OwnerApproved && r.PreviousItem.RoomId == i.RoomId)
                        ? i with { Checked = true, VerifiedQuantity = 0 }
                        : i).ToArray()
        };
        return true;
    }

    public static bool Changed(LocationAssetInventorySnapshot current, LocationAssetInventorySnapshot merged) =>
        JsonSerializer.Serialize(current) != JsonSerializer.Serialize(merged);

    public static bool HasPendingRemovals(LocationAssetInventorySnapshot snapshot) =>
        (snapshot.ScopeRemovals ?? []).Any(r => !r.OwnerApproved && (r.ConfirmedBy is null || r.ConfirmedAt is null));

    public static bool Ready(OperationalTask task, LocationAssetInventorySnapshot snapshot) =>
        task.MeterStatus == MeterTaskStatus.InProgress && !task.EvidenceRequired &&
        snapshot.Items.Length > 0 && (snapshot.PendingOwnerRooms?.Length ?? 0) == 0 &&
        !snapshot.PendingOwnerCommonAssets && !HasPendingRemovals(snapshot) && snapshot.Items.All(item => item.Checked && !item.IncidentRecheckRequired &&
            (item.Condition is "Unassessed" or "Intact" or "Missing" or "Damaged" or "NotAccessible") &&
            (item.Condition is not ("Missing" or "Damaged") ||
                (!string.IsNullOrWhiteSpace(item.Note) && item.IncidentId.HasValue)) &&
            (item.Condition != "NotAccessible" || !string.IsNullOrWhiteSpace(item.Note)));
}
