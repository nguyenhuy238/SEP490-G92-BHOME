using System.Text.Json;
using BHome.Domain.Billing;
using BHome.Domain.IdentityAccess;
using BHome.Domain.StaffOperations;

namespace BHome.Application.StaffOperations;

public sealed partial class OperationalTaskService
{
    private static LocationAssetInventorySnapshot LocationInventory(OperationalTask task)
    {
        if (task.Kind != OperationalTaskKind.LocationAssetHandover || string.IsNullOrWhiteSpace(task.LocationAssetInventoryJson))
            throw OperationalTaskException.Missing();
        try
        {
            var snapshot = JsonSerializer.Deserialize<LocationAssetInventorySnapshot>(task.LocationAssetInventoryJson);
            if (snapshot?.Items is null || snapshot.AssignmentId != task.AssignmentId ||
                snapshot.Items.Select(item => item.Id).Distinct().Count() != snapshot.Items.Length)
                throw OperationalTaskException.Conflict("location_asset_inventory_invalid_snapshot");
            return snapshot;
        }
        catch (JsonException)
        {
            throw OperationalTaskException.Conflict("location_asset_inventory_invalid_snapshot");
        }
    }

    private static LocationAssetInventoryView LocationInventoryView(OperationalTask task, LocationAssetInventorySnapshot snapshot) =>
        new LocationAssetInventoryView(task.Id, task.RequiredLocationId, snapshot.AssignmentId, task.MeterStatus.ToString(), task.Version,
            snapshot.Items.Length, snapshot.Items.Count(item => item.Checked && !item.IncidentRecheckRequired), snapshot.Items,
            snapshot.PendingOwnerRooms, snapshot.PendingOwnerCommonAssets)
        {
            CanUpdateObservations = task.MeterStatus is MeterTaskStatus.InProgress or MeterTaskStatus.PendingVerification,
            ScopeRemovals = snapshot.ScopeRemovals,
            PreviousScopeQuantities = snapshot.PreviousScopeQuantities
        };

    public async Task<LocationAssetInventoryView> LocationAssetInventoryAsync(Guid taskId, CancellationToken t)
    {
        Permit(Permissions.OperationalTasks.View);
        var task = await repository.FindAsync(taskId, t) ?? throw OperationalTaskException.Missing();
        await AccessAsync(task, t);
        var snapshot = LocationInventory(task);
        snapshot = await ProtectLegacyReworkAsync(task, snapshot, t);
        // Project the verified Owner scope even for submitted tasks. A verified
        // withdrawal is historical, not another Staff inspection requirement.
        if (task.MeterStatus is MeterTaskStatus.InProgress or MeterTaskStatus.PendingVerification)
        {
            var confirmed = await repository.OwnerConfirmedInventoryAsync(task, t);
            if (confirmed is not null && LocationAssetInventorySync.TryMerge(snapshot, confirmed, out var merged) &&
                (LocationAssetInventorySync.Changed(snapshot, merged) &&
                    ((merged.ScopeRemovals?.Length ?? 0) > 0 || (merged.PreviousScopeQuantities?.Length ?? 0) > 0)))
                snapshot = merged;
        }
        var view = LocationInventoryView(task, await ProjectIncidentRechecksAsync(task, snapshot, t));
        return view.CanUpdateObservations && !LocationAssetInventorySync.HasPendingRemovals(snapshot) &&
            !snapshot.Items.Any(i => i.RequiresDirectRecheck && !i.Checked) &&
            await repository.HasLocationHandoverApprovalAsync(task.Id, task.Version, t)
            ? view with { CanUpdateObservations = false } : view;
    }

    private async Task<LocationAssetInventorySnapshot> ProjectIncidentRechecksAsync(OperationalTask task,
        LocationAssetInventorySnapshot snapshot, CancellationToken t)
    {
        if (task.MeterStatus is not (MeterTaskStatus.InProgress or MeterTaskStatus.PendingVerification)) return snapshot;
        var ids = snapshot.Items.Where(i => i.IncidentId.HasValue).Select(i => i.IncidentId!.Value).Distinct().ToArray();
        if (ids.Length == 0) return snapshot;
        return LocationAssetInventorySync.ProjectIncidentRechecks(snapshot, task.RequiredLocationId,
            await repository.IncidentTargetsAsync(ids, t));
    }

    // Older direct rework snapshots reset Checked/Condition/Note without storing a
    // marker. Recover the Owner's selected IDs from the persisted append-only history.
    // If the old history cannot be interpreted, require individual checks for all
    // remaining rows. This projection never rewrites an approved/signed snapshot.
    private async Task<LocationAssetInventorySnapshot> ProtectLegacyReworkAsync(OperationalTask task,
        LocationAssetInventorySnapshot snapshot, CancellationToken t)
    {
        if (task.MeterStatus != MeterTaskStatus.InProgress ||
            !snapshot.Items.Any(i => !i.Checked && !i.RequiresDirectRecheck)) return snapshot;
        var ids = new HashSet<Guid>();
        var ambiguous = false;
        var currentIds = snapshot.Items.Select(i => i.Id).ToHashSet();
        const int size = 100;
        for (var page = 1; ; page++)
        {
            var history = await repository.HistoryAsync(task.Id, page, size, t);
            foreach (var entry in history.Items.Where(h => h.Action == "location_asset_handover_rework_requested"))
            {
                try
                {
                    using var doc = JsonDocument.Parse(entry.ChangesJson);
                    var selected = doc.RootElement.EnumerateObject().FirstOrDefault(p =>
                        p.Name.Equals("itemIds", StringComparison.OrdinalIgnoreCase)).Value;
                    if (selected.ValueKind != JsonValueKind.Array || selected.GetArrayLength() == 0)
                    { ambiguous = true; break; }
                    foreach (var element in selected.EnumerateArray())
                    {
                        if (element.ValueKind != JsonValueKind.String || !element.TryGetGuid(out var id) || !currentIds.Contains(id))
                        { ambiguous = true; break; }
                        ids.Add(id);
                    }
                }
                catch (JsonException) { ambiguous = true; }
                catch (InvalidOperationException) { ambiguous = true; }
                if (ambiguous) break;
            }
            if (ambiguous || page * (long)size >= history.TotalCount || history.Items.Count == 0) break;
        }
        return snapshot with
        {
            Items = snapshot.Items.Select(i => !i.Checked && (ambiguous || ids.Contains(i.Id))
            ? i with { RequiresDirectRecheck = true } : i).ToArray()
        };
    }

    private static LocationAssetInventoryReconcilePreview PreviewReconciliation(OperationalTask task,
        LocationAssetInventorySnapshot current, LocationAssetInventorySnapshot confirmed)
    {
        if (confirmed.AssignmentId != task.AssignmentId ||
            confirmed.Items.Select(i => i.Id).Distinct().Count() != confirmed.Items.Length)
            throw OperationalTaskException.Conflict("location_asset_inventory_invalid_owner_source");
        var currentIds = current.Items.Select(item => item.Id).ToHashSet();
        var confirmedIds = confirmed.Items.Select(item => item.Id).ToHashSet();
        var removed = current.Items.Where(item => !confirmedIds.Contains(item.Id)).ToArray();
        var conflict = !LocationAssetInventorySync.TryMerge(current, confirmed, out _);
        var canReopen = task.MeterStatus == MeterTaskStatus.PendingVerification &&
            LocationAssetInventorySync.TryMerge(current, confirmed, out var merged) &&
            (LocationAssetInventorySync.HasPendingRemovals(merged) ||
                merged.Items.Any(i => !i.Checked && i.RequiresDirectRecheck &&
                    (merged.PreviousScopeQuantities ?? []).Any(p => p.Id == i.Id)));
        var reason = task.MeterStatus is not (MeterTaskStatus.Assigned or MeterTaskStatus.InProgress) && !canReopen
            ? "location_asset_inventory_reconciliation_locked"
            : confirmed.Items.Length == 0 ? "location_asset_inventory_owner_confirmation_required"
            : conflict ? "location_asset_inventory_staff_work_conflict" : null;
        return new(task.Id, task.Version, current.Items.Length, confirmed.Items.Length,
            removed.Length, confirmed.Items.Count(item => !currentIds.Contains(item.Id)),
            current.Items.Count(item => item.Checked || item.IncidentId.HasValue || !string.IsNullOrWhiteSpace(item.Note)),
            reason is null, reason);
    }

    private static bool ValidCondition(string? condition) => condition is
        "Unassessed" or "Intact" or "Missing" or "Damaged" or "NotAccessible";

    private static int? VerifiedQuantity(LocationAssetInventoryItem item, LocationAssetInventoryItemWrite input)
    {
        if (!input.Checked || input.Condition == "NotAccessible")
        {
            if (input.VerifiedQuantity.HasValue) throw OperationalTaskException.Invalid("invalid_location_asset_inventory_quantity");
            return null;
        }
        // A link-only or note-only update by an older client must not overwrite
        // an existing physical count (including an unknown historical count).
        if (!input.VerifiedQuantity.HasValue && item.Checked && item.Condition == input.Condition &&
            input.Condition is "Missing" or "Damaged") return item.VerifiedQuantity;
        var quantity = input.VerifiedQuantity ?? (input.Condition == "Missing" ? 0 : item.Quantity);
        if (quantity < 0 || quantity > item.Quantity ||
            input.Condition == "Intact" && quantity != item.Quantity ||
            input.Condition == "Missing" && quantity >= item.Quantity ||
            input.Condition == "Damaged" && quantity == 0)
            throw OperationalTaskException.Invalid("invalid_location_asset_inventory_quantity");
        return quantity;
    }

    public async Task<LocationAssetInventoryView> QuickConfirmLocationAssetInventoryAsync(Guid taskId,
        LocationAssetInventoryQuickConfirm input, Guid key, CancellationToken t)
    {
        Permit(Permissions.OperationalTasks.Execute);
        Validate(input);
        if (!input.Confirmed || input.RoomId == Guid.Empty)
            throw OperationalTaskException.Invalid("location_asset_inventory_explicit_confirmation_required");
        var initial = await repository.FindAsync(taskId, t) ?? throw OperationalTaskException.Missing();
        await AccessAsync(initial, t, true);
        if (initial.Kind != OperationalTaskKind.LocationAssetHandover) throw OperationalTaskException.Missing();
        return await CommandAsync(initial.RequiredLocationId, key, $"location-asset-inventory-quick-confirm:{taskId}",
            new { taskId, input }, async () =>
            {
                var task = await repository.FindAsync(taskId, t) ?? throw OperationalTaskException.Missing();
                await AccessAsync(task, t, true);
                if (task.Version != input.Version) throw OperationalTaskException.Conflict("stale_version");
                if (task.MeterStatus != MeterTaskStatus.InProgress)
                    throw OperationalTaskException.Conflict("location_asset_inventory_not_in_progress");
                var current = LocationInventory(task);
                var confirmed = await repository.OwnerConfirmedInventoryAsync(task, t);
                if (!LocationAssetInventorySync.TryMerge(current, confirmed, out var snapshot))
                    throw OperationalTaskException.Conflict("location_asset_inventory_staff_work_conflict");
                // Staff must see and acknowledge the exact scope before a bulk observation.
                // A late Owner change must never be silently confirmed by this request.
                if (LocationAssetInventorySync.Changed(current, snapshot))
                    throw OperationalTaskException.Conflict("location_asset_inventory_owner_source_changed");
                if (input.RoomId.HasValue && !snapshot.Items.Any(i => i.RoomId == input.RoomId))
                    throw OperationalTaskException.Missing();
                snapshot = await ProtectLegacyReworkAsync(task, snapshot, t);
                snapshot = await ProjectIncidentRechecksAsync(task, snapshot, t);
                var changedItems = new List<Guid>();
                for (var i = 0; i < snapshot.Items.Length; i++)
                {
                    var item = snapshot.Items[i];
                    if (input.RoomId.HasValue && item.RoomId != input.RoomId ||
                        LocationAssetInventorySync.HasStaffWork(item) || item.Condition != "Unassessed" ||
                        item.PriorStaffTaskId.HasValue || item.PriorStaffUserId.HasValue ||
                        (item.RoomId.HasValue && (snapshot.PendingOwnerRooms ?? []).Contains(item.RoomNumber)) ||
                        (!item.RoomId.HasValue && snapshot.PendingOwnerCommonAssets)) continue;
                    snapshot.Items[i] = item with { Checked = true, Condition = "Intact", VerifiedQuantity = item.Quantity };
                    changedItems.Add(item.Id);
                }
                if (changedItems.Count == 0) return LocationInventoryView(task, snapshot);
                repository.Track(task);
                task.LocationAssetInventoryJson = JsonSerializer.Serialize(snapshot);
                await RecordAsync(task, "location_asset_inventory_quick_confirmed", "Xác nhận nhanh tài sản đủ và nguyên vẹn",
                    new { input.RoomId, ItemIds = changedItems }, [], t);
                await AutoSubmitLocationInventoryAsync(task, snapshot, t);
                task.Version++;
                return LocationInventoryView(task, snapshot);
            }, view => view.TaskId, t);
    }

    private async Task<bool> SynchronizeLocationInventoryAsync(OperationalTask task, CancellationToken t)
    {
        if (task.MeterStatus is not (MeterTaskStatus.Assigned or MeterTaskStatus.InProgress)) return false;
        var current = LocationInventory(task);
        var confirmed = await repository.OwnerConfirmedInventoryAsync(task, t);
        if (!LocationAssetInventorySync.TryMerge(current, confirmed, out var merged)) return false;
        merged = await ProjectIncidentRechecksAsync(task, merged, t);
        var changed = LocationAssetInventorySync.Changed(current, merged);
        var ready = LocationAssetInventorySync.Ready(task, merged);
        if (!changed && !ready) return false;
        repository.Track(task);
        if (changed)
        {
            task.LocationAssetInventoryJson = JsonSerializer.Serialize(merged);
            await RecordLocationInventorySyncAsync(task, current, merged, t);
        }
        await AutoSubmitLocationInventoryAsync(task, merged, t);
        return true;
    }

    private Task RecordLocationInventorySyncAsync(OperationalTask task, LocationAssetInventorySnapshot current,
        LocationAssetInventorySnapshot merged, CancellationToken t) =>
        RecordAsync(task, "location_asset_inventory_owner_reconciled", "Đồng bộ phạm vi Owner đã xác nhận",
            new
            {
                previousCount = current.Items.Length,
                ownerConfirmedCount = merged.Items.Length,
                Automatic = true,
                removals = merged.ScopeRemovals,
                previousQuantities = merged.PreviousScopeQuantities
            },
            task.AssignedStaffUserId is { } staff ? [staff] : [], t);

    private async Task AutoSubmitLocationInventoryAsync(OperationalTask task, LocationAssetInventorySnapshot snapshot,
        CancellationToken t)
    {
        if (!LocationAssetInventorySync.Ready(task, snapshot)) return;
        task.Result = LocationAssetInventorySync.Result;
        task.ApplyAction("submit", Now, Actor);
        await RecordAsync(task, "submit", task.Result, new { Status = task.MeterStatus, Automatic = true },
            await repository.OwnersAsync(t), t);
    }

    // Owner-facing read-only diff; never changes an in-progress or signed document by itself.
    public async Task<LocationAssetInventoryReconcilePreview> PreviewLocationAssetInventoryReconciliationAsync(
        Guid taskId, CancellationToken t)
    {
        Permit(Permissions.OperationalTasks.Manage);
        if (!Owner) throw new OperationalTaskException(403, "owner_required");
        var task = await repository.FindAsync(taskId, t) ?? throw OperationalTaskException.Missing();
        await AccessAsync(task, t);
        var current = LocationInventory(task);
        var confirmed = await repository.OwnerConfirmedInventoryAsync(task, t);
        return PreviewReconciliation(task, current, confirmed);
    }

    // Explicit Owner action only, serialized with Staff item updates via the Location lock.
    public async Task<LocationAssetInventoryView> ReconcileLocationAssetInventoryAsync(Guid taskId,
        LocationAssetInventoryReconcileCommand input, Guid key, CancellationToken t)
    {
        Permit(Permissions.OperationalTasks.Manage);
        if (!Owner) throw new OperationalTaskException(403, "owner_required");
        Validate(input);
        if (!input.Confirmed || input.Version < 1) throw OperationalTaskException.Invalid("owner_confirmation_required");
        var initial = await repository.FindAsync(taskId, t) ?? throw OperationalTaskException.Missing();
        await AccessAsync(initial, t);
        _ = LocationInventory(initial);
        return await CommandAsync(initial.RequiredLocationId, key, $"location-asset-inventory-reconcile:{taskId}",
            new { taskId, input }, async () =>
            {
                var task = await repository.FindAsync(taskId, t) ?? throw OperationalTaskException.Missing();
                await AccessAsync(task, t);
                if (task.Version != input.Version) throw OperationalTaskException.Conflict("stale_version");
                var current = LocationInventory(task);
                var confirmed = await repository.OwnerConfirmedInventoryAsync(task, t);
                var preview = PreviewReconciliation(task, current, confirmed);
                if (!preview.CanApply) throw OperationalTaskException.Conflict(preview.BlockedReason!);
                if (!LocationAssetInventorySync.TryMerge(current, confirmed, out var merged))
                    throw OperationalTaskException.Conflict("location_asset_inventory_staff_work_conflict");
                merged = await ProjectIncidentRechecksAsync(task, merged, t);
                // No-op refresh is idempotent and does not create a redundant history version.
                var ready = LocationAssetInventorySync.Ready(task, merged) &&
                    !merged.Items.Any(i => i.PriorStaffUserId is { } prior && prior != task.AssignedStaffUserId);
                if (!LocationAssetInventorySync.Changed(current, merged) && !ready)
                    return LocationInventoryView(task, current);
                repository.Track(task);
                if (task.MeterStatus == MeterTaskStatus.PendingVerification &&
                    (LocationAssetInventorySync.HasPendingRemovals(merged) ||
                        merged.Items.Any(i => !i.Checked && i.RequiresDirectRecheck &&
                            (merged.PreviousScopeQuantities ?? []).Any(p => p.Id == i.Id))))
                {
                    task.MeterStatus = MeterTaskStatus.InProgress;
                    task.Result = null;
                }
                task.LocationAssetInventoryJson = JsonSerializer.Serialize(merged);
                await RecordAsync(task, "location_asset_inventory_owner_reconciled", "Owner xác nhận lại phạm vi kiểm kê",
                    new
                    {
                        previousCount = preview.CurrentCount,
                        ownerConfirmedCount = preview.OwnerConfirmedCount,
                        removedCount = preview.RemovedCount,
                        addedCount = preview.AddedCount,
                        preservedChecks = preview.PreservedChecks,
                        source = "OwnerConfirmedInventory"
                    },
                    task.AssignedStaffUserId is { } staff ? [staff] : [], t);
                if (ready) await AutoSubmitLocationInventoryAsync(task, merged, t);
                task.Version++;
                return LocationInventoryView(task, LocationInventory(task));
            }, view => view.TaskId, t);
    }

    public async Task<LocationAssetInventoryView> BeginLocationAssetInventoryRecheckAsync(Guid taskId, Guid itemId,
        LocationAssetInventoryRecheckStart input, Guid key, CancellationToken t)
    {
        Permit(Permissions.OperationalTasks.Execute);
        Validate(input);
        var initial = await repository.FindAsync(taskId, t) ?? throw OperationalTaskException.Missing();
        await AccessAsync(initial, t, true);
        return await CommandAsync(initial.RequiredLocationId, key, $"location-asset-inventory-recheck:{taskId}:{itemId}",
            new { taskId, itemId, input }, async () =>
            {
                var task = await repository.FindAsync(taskId, t) ?? throw OperationalTaskException.Missing();
                await AccessAsync(task, t, true);
                if (task.Version != input.Version) throw OperationalTaskException.Conflict("stale_version");
                if (task.MeterStatus is not (MeterTaskStatus.InProgress or MeterTaskStatus.PendingVerification))
                    throw OperationalTaskException.Conflict("location_asset_inventory_not_in_progress");
                var current = LocationInventory(task);
                var confirmed = await repository.OwnerConfirmedInventoryAsync(task, t);
                if (!LocationAssetInventorySync.TryMerge(current, confirmed, out var merged))
                    throw OperationalTaskException.Conflict("location_asset_inventory_staff_work_conflict");
                var snapshot = await ProjectIncidentRechecksAsync(task, merged, t);
                var item = snapshot.Items.SingleOrDefault(i => i.Id == itemId) ?? throw OperationalTaskException.Missing();
                if (!item.IncidentRecheckRequired) throw OperationalTaskException.Conflict("location_asset_inventory_recheck_not_required");
                if (task.MeterStatus == MeterTaskStatus.InProgress && !LocationAssetInventorySync.Changed(current, snapshot))
                    return LocationInventoryView(task, snapshot);
                repository.Track(task);
                task.MeterStatus = MeterTaskStatus.InProgress;
                task.Result = null;
                task.LocationAssetInventoryJson = JsonSerializer.Serialize(snapshot);
                await RecordAsync(task, "location_asset_inventory_incident_recheck_started", "Kiểm kê lại sau khi xử lý sự cố",
                    new { ItemId = item.Id, item.AssetId, item.IncidentId, item.Condition, item.VerifiedQuantity }, [], t);
                task.Version++;
                return LocationInventoryView(task, snapshot);
            }, view => view.TaskId, t);
    }

    public async Task<LocationAssetInventoryView> UpdateLocationAssetInventoryItemAsync(Guid taskId, Guid itemId,
        LocationAssetInventoryItemWrite input, Guid key, CancellationToken t)
    {
        Permit(Permissions.OperationalTasks.Execute);
        Validate(input);
        if (itemId == Guid.Empty || input.IncidentId == Guid.Empty || input.Note?.Length > 2000 ||
            !ValidCondition(input.Condition))
            throw OperationalTaskException.Invalid("invalid_location_asset_inventory_item");
        var initial = await repository.FindAsync(taskId, t) ?? throw OperationalTaskException.Missing();
        await AccessAsync(initial, t, true);
        if (initial.Kind != OperationalTaskKind.LocationAssetHandover) throw OperationalTaskException.Missing();
        return await CommandAsync(initial.RequiredLocationId, key, $"location-asset-inventory-item:{taskId}:{itemId}",
            new { taskId, itemId, input }, async () =>
            {
                var task = await repository.FindAsync(taskId, t) ?? throw OperationalTaskException.Missing();
                await AccessAsync(task, t, true);
                if (task.Kind != OperationalTaskKind.LocationAssetHandover) throw OperationalTaskException.Missing();
                if (task.Version != input.Version) throw OperationalTaskException.Conflict("stale_version");
                if (task.MeterStatus is not (MeterTaskStatus.InProgress or MeterTaskStatus.PendingVerification))
                    throw OperationalTaskException.Conflict("location_asset_inventory_not_in_progress");
                var current = LocationInventory(task);
                var confirmed = await repository.OwnerConfirmedInventoryAsync(task, t);
                if (!LocationAssetInventorySync.TryMerge(current, confirmed, out var snapshot))
                    throw OperationalTaskException.Conflict("location_asset_inventory_staff_work_conflict");
                snapshot = await ProjectIncidentRechecksAsync(task, snapshot, t);
                if (input.ConfirmRemoval)
                {
                    var entries = snapshot.ScopeRemovals ?? [];
                    var removalIndex = Array.FindIndex(entries, r => r.PreviousItem.Id == itemId && !r.OwnerApproved && r.ConfirmedBy is null);
                    if (removalIndex < 0 || !input.Checked || input.VerifiedQuantity != 0 ||
                        input.Condition != "Missing" || input.RecheckEvidenceIds is { Length: > 0 } ||
                        input.IncidentId != entries[removalIndex].PreviousItem.IncidentId)
                        throw OperationalTaskException.Conflict("location_asset_inventory_removal_not_pending");
                    repository.Track(task);
                    task.MeterStatus = MeterTaskStatus.InProgress;
                    task.Result = null;
                    entries = entries.ToArray();
                    entries[removalIndex] = entries[removalIndex] with { ConfirmedBy = Actor, ConfirmedAt = Now };
                    snapshot = snapshot with { ScopeRemovals = entries };
                    task.LocationAssetInventoryJson = JsonSerializer.Serialize(snapshot);
                    await RecordAsync(task, "location_asset_inventory_removal_confirmed",
                        "Staff confirmed withdrawal from current inventory", entries[removalIndex], [], t);
                    await AutoSubmitLocationInventoryAsync(task, snapshot, t);
                    task.Version++;
                    return LocationInventoryView(task, snapshot);
                }
                var index = Array.FindIndex(snapshot.Items, item => item.Id == itemId);
                if (index < 0) throw OperationalTaskException.Missing();
                var previous = snapshot.Items[index];
                var incidentRecheck = previous.IncidentRecheckRequired;
                if (!incidentRecheck && !(previous.RequiresDirectRecheck && !previous.Checked &&
                    (snapshot.PreviousScopeQuantities ?? []).Any(i => i.Id == previous.Id)) &&
                    await repository.HasLocationHandoverApprovalAsync(task.Id, task.Version, t))
                    throw OperationalTaskException.Conflict("location_handover_already_approved");
                var replacesIncident = previous.IncidentId.HasValue && input.IncidentId != previous.IncidentId;
                if (replacesIncident && (previous.Inherited || previous.IncidentStatus != "Resolved"))
                    throw OperationalTaskException.Conflict("invalid_location_asset_inventory_incident");
                if (!previous.Inherited && input.Checked && input.Condition is "Missing" or "Damaged" &&
                    previous.IncidentStatus == "Resolved" && input.IncidentId == previous.IncidentId)
                    throw OperationalTaskException.Conflict("location_asset_inventory_new_incident_required");
                if (incidentRecheck && (!input.Checked || input.Condition == "Unassessed" ||
                    input.Condition != "NotAccessible" && !input.VerifiedQuantity.HasValue))
                    throw OperationalTaskException.Invalid("invalid_location_asset_inventory_item");
                if (incidentRecheck && input.Condition is "Missing" or "Damaged" &&
                    (input.IncidentId is null || input.IncidentId == previous.IncidentId))
                    throw OperationalTaskException.Conflict("location_asset_inventory_new_incident_required");
                if (incidentRecheck && input.Condition is "Intact" or "NotAccessible" && input.IncidentId != previous.IncidentId)
                    throw OperationalTaskException.Invalid("invalid_location_asset_inventory_incident");
                var photoIds = input.RecheckEvidenceIds ?? [];
                if (photoIds.Length > 5 || photoIds.Distinct().Count() != photoIds.Length ||
                    photoIds.Length > 0 && !incidentRecheck)
                    throw OperationalTaskException.Invalid("invalid_task_evidence");
                var photos = photoIds.Length == 0 ? [] : (await repository.EvidenceAsync(taskId, t))
                    .Where(e => photoIds.Contains(e.Id) && e.UploadedByUserId == Actor && e.SubmissionId is null).ToArray();
                if (photos.Length != photoIds.Length) throw OperationalTaskException.Invalid("invalid_task_evidence");
                foreach (var photo in photos) await files.EnsureExistsAsync(photo.ObjectKey, t);
                var verifiedQuantity = previous.Inherited ? previous.VerifiedQuantity : VerifiedQuantity(previous, input);
                if (!previous.Inherited && input.Checked && input.Condition == "Unassessed")
                    throw OperationalTaskException.Invalid("invalid_location_asset_inventory_item");
                if (!previous.Inherited && input.Checked && input.Condition is "Missing" or "Damaged" or "NotAccessible" &&
                    string.IsNullOrWhiteSpace(input.Note))
                    throw OperationalTaskException.Invalid("invalid_location_asset_inventory_item");
                // A Tenant-inherited row is an immutable Owner-confirmed baseline.
                // Staff may attach a report about a later discrepancy, but may not
                // rewrite its checked state, observation, note, or physical identity.
                if (previous.Inherited &&
                    (input.Checked != previous.Checked ||
                     !string.Equals(input.Condition, previous.Condition, StringComparison.Ordinal) ||
                     !string.Equals(input.Note?.Trim(), previous.Note?.Trim(), StringComparison.Ordinal) ||
                     input.VerifiedQuantity.HasValue && input.VerifiedQuantity != previous.VerifiedQuantity ||
                     input.IncidentId is null ||
                     previous.IncidentId is { } linkedIncident && linkedIncident != input.IncidentId))
                    throw OperationalTaskException.Conflict("location_asset_inventory_inherited_item_immutable");
                if (input.IncidentId is { } incidentId)
                {
                    var report = (await repository.IncidentTargetsAsync([incidentId], t)).SingleOrDefault();
                    if (report is null || report.LocationId != task.RequiredLocationId || report.RoomId != previous.RoomId ||
                        report.AssetId != previous.AssetId || !report.IsValidReport ||
                        (previous.IncidentId != incidentId && (report.ReporterId != Actor || report.IsResolved && (incidentRecheck || replacesIncident || previous.Checked && previous.Condition == "Intact"))))
                        throw OperationalTaskException.Invalid("invalid_location_asset_inventory_incident");
                }
                if (!previous.Inherited && input.IncidentId.HasValue && string.IsNullOrWhiteSpace(input.Note))
                    throw OperationalTaskException.Invalid("location_asset_inventory_issue_note_required");
                repository.Track(task);
                foreach (var photo in photos) photo.SubmissionId = key;
                if (task.MeterStatus == MeterTaskStatus.PendingVerification)
                {
                    task.MeterStatus = MeterTaskStatus.InProgress;
                    task.Result = null;
                }
                if (LocationAssetInventorySync.Changed(current, snapshot))
                    await RecordLocationInventorySyncAsync(task, current, snapshot, t);
                snapshot.Items[index] = previous with
                {
                    Checked = previous.Inherited ? previous.Checked : input.Checked,
                    Condition = previous.Inherited ? previous.Condition : input.Checked ? input.Condition : "Unassessed",
                    VerifiedQuantity = verifiedQuantity,
                    Note = previous.Inherited ? previous.Note : input.Note?.Trim(),
                    IncidentId = input.IncidentId,
                    IncidentRecheckRequired = false,
                    RecheckedIncidentId = incidentRecheck || replacesIncident ? previous.IncidentId : previous.RecheckedIncidentId,
                    IncidentStatus = input.IncidentId == previous.IncidentId ? previous.IncidentStatus : input.IncidentId.HasValue ? "Open" : null,
                    RecheckEvidenceIds = incidentRecheck ? (photoIds.Length == 0 ? null : photoIds) : previous.RecheckEvidenceIds,
                    // A direct successor check supersedes previously inherited progress.
                    PriorStaffTaskId = previous.Inherited ? previous.PriorStaffTaskId : null,
                    PriorStaffUserId = previous.Inherited ? previous.PriorStaffUserId : null
                };
                task.LocationAssetInventoryJson = JsonSerializer.Serialize(snapshot);
                var action = previous.Inherited
                    ? "location_asset_inventory_inherited_incident_linked"
                    : incidentRecheck ? "location_asset_inventory_incident_rechecked" : "location_asset_inventory_item_checked";
                await RecordAsync(task, action, input.Note?.Trim() ?? "",
                    new
                    {
                        ItemId = itemId,
                        AssetId = previous.AssetId,
                        Quantity = previous.Quantity,
                        Before = new
                        {
                            previous.Checked,
                            previous.Condition,
                            previous.VerifiedQuantity,
                            previous.Note,
                            previous.IncidentId,
                            previous.IncidentRecheckRequired,
                            previous.RecheckedIncidentId,
                            previous.RecheckEvidenceIds
                        },
                        After = new
                        {
                            snapshot.Items[index].Checked,
                            snapshot.Items[index].Condition,
                            snapshot.Items[index].VerifiedQuantity,
                            snapshot.Items[index].Note,
                            snapshot.Items[index].IncidentId,
                            snapshot.Items[index].RecheckedIncidentId,
                            snapshot.Items[index].RecheckEvidenceIds
                        }
                    }, [], t);
                // The authoritative source was read under the same Location lock
                // above. Reuse it rather than performing a second Location-wide scan.
                await AutoSubmitLocationInventoryAsync(task, snapshot, t);
                task.Version++;
                return LocationInventoryView(task, LocationInventory(task));
            }, view => view.TaskId, t);
    }

    // Staff submits via the ordinary task action. Owner approval/signatures own the final completion.
    private async Task ValidateLocationAssetInventorySubmissionAsync(OperationalTask task, CancellationToken t)
    {
        var snapshot = await ProjectIncidentRechecksAsync(task, LocationInventory(task), t);
        if (snapshot.Items.Length == 0)
            throw OperationalTaskException.Conflict("location_asset_inventory_owner_confirmation_required");
        if (LocationAssetInventorySync.HasPendingRemovals(snapshot) || snapshot.Items.Any(item => !item.Checked || item.IncidentRecheckRequired))
            throw OperationalTaskException.Conflict("location_asset_inventory_incomplete");
        if (snapshot.Items.Any(item => item.Condition is "Missing" or "Damaged" &&
                (string.IsNullOrWhiteSpace(item.Note) || item.IncidentId is null)))
            throw OperationalTaskException.Conflict("location_asset_inventory_issue_requires_incident");
        if (snapshot.Items.Any(item => item.Condition == "NotAccessible" &&
                string.IsNullOrWhiteSpace(item.Note)))
            throw OperationalTaskException.Conflict("location_asset_inventory_exception_note_required");
        // A late Owner change (or a never-verified legacy task) must not reach signing.
        var verified = await repository.OwnerConfirmedInventoryAsync(task, t);
        if (snapshot.Items.Length != verified.Items.Length ||
            !snapshot.Items.OrderBy(i => i.Id).Zip(verified.Items.OrderBy(i => i.Id))
                .All(pair => LocationAssetInventorySync.SameOwnerItem(pair.First, pair.Second)) ||
            !(snapshot.PendingOwnerRooms ?? []).Order().SequenceEqual((verified.PendingOwnerRooms ?? []).Order()) ||
            snapshot.PendingOwnerCommonAssets != verified.PendingOwnerCommonAssets)
            throw OperationalTaskException.Conflict("location_asset_inventory_owner_source_changed");
        if ((snapshot.PendingOwnerRooms?.Length ?? 0) > 0 || snapshot.PendingOwnerCommonAssets)
            throw OperationalTaskException.Conflict("location_asset_inventory_pending_owner_confirmation");
    }
}
