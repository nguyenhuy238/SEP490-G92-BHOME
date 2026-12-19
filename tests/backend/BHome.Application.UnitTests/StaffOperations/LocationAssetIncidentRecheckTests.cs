using BHome.Application.StaffOperations;
using BHome.Domain.Billing;
using BHome.Domain.StaffOperations;

namespace BHome.Application.UnitTests.StaffOperations;

public sealed class LocationAssetIncidentRecheckTests
{
    [Fact]
    public void ResolvedIncidentReopensOnlyMatchingObservationAndDoesNotRewriteQuantity()
    {
        var location = Guid.NewGuid();
        var room = Guid.NewGuid();
        var asset = Guid.NewGuid();
        var incident = Guid.NewGuid();
        var item = new LocationAssetInventoryItem(Guid.NewGuid(), room, "P.102", asset,
            "Tủ", 1, null, true, Note: "Thiếu", IncidentId: incident)
        { Condition = "Missing", VerifiedQuantity = 0 };
        var other = item with
        {
            Id = Guid.NewGuid(),
            AssetId = Guid.NewGuid(),
            IncidentId = null,
            Condition = "Intact",
            VerifiedQuantity = 1
        };
        var snapshot = new LocationAssetInventorySnapshot(Guid.NewGuid(), new DateOnly(2026, 11, 29), [item, other]);
        var report = new TaskIncidentTarget(incident, location, room, asset, Guid.NewGuid(), true, true);
        var projected = LocationAssetInventorySync.ProjectIncidentRechecks(snapshot, location, [report]);
        Assert.True(projected.Items[0].IncidentRecheckRequired);
        Assert.Equal(0, projected.Items[0].VerifiedQuantity);
        Assert.Equal("Missing", projected.Items[0].Condition);
        Assert.False(projected.Items[1].IncidentRecheckRequired);
        Assert.False(snapshot.Items[0].IncidentRecheckRequired);
        var task = new OperationalTask { MeterStatus = MeterTaskStatus.InProgress };
        Assert.False(LocationAssetInventorySync.Ready(task, projected));
        Assert.True(LocationAssetInventorySync.TryMerge(projected, snapshot, out var merged));
        Assert.True(merged.Items[0].IncidentRecheckRequired);
        var checkedAgain = projected with
        {
            Items = [projected.Items[0] with
            { Condition = "Intact", VerifiedQuantity = 1, IncidentRecheckRequired = false, RecheckedIncidentId = incident }, other]
        };
        var next = LocationAssetInventorySync.ProjectIncidentRechecks(checkedAgain, location, [report]);
        Assert.False(next.Items[0].IncidentRecheckRequired);
        Assert.True(LocationAssetInventorySync.Ready(task, next));
    }

    [Fact]
    public void OwnerConfirmedWithdrawalPreservesObservationWithoutStaffConfirmation()
    {
        var asset = Guid.NewGuid();
        var room = Guid.NewGuid();
        var item = new LocationAssetInventoryItem(Guid.NewGuid(), room, "P.101", asset,
            "Wardrobe", 1, null, true, Note: "Missing", IncidentId: Guid.NewGuid())
        { Condition = "Missing", VerifiedQuantity = 0 };
        var remaining = item with
        {
            Id = Guid.NewGuid(),
            AssetId = Guid.NewGuid(),
            IncidentId = null,
            Condition = "Intact",
            VerifiedQuantity = 1
        };
        var current = new LocationAssetInventorySnapshot(Guid.NewGuid(), new DateOnly(2026, 11, 29), [item, remaining]);
        var confirmed = current with
        {
            Items = [remaining],
            RetiredAssetIds = [asset],
            ResolvedScopeIncidents = [new(item.IncidentId!.Value, Guid.NewGuid(), room, asset, Guid.NewGuid(), true, true)]
        };
        Assert.False(LocationAssetInventorySync.TryMerge(current, confirmed with { ResolvedScopeIncidents = [] }, out _));
        Assert.False(LocationAssetInventorySync.TryMerge(current, confirmed with { RetiredAssetIds = [] }, out _));
        Assert.False(LocationAssetInventorySync.TryMerge(current, confirmed with { PendingOwnerRooms = ["P.101"] }, out _));
        Assert.True(LocationAssetInventorySync.TryMerge(current, confirmed, out var merged));
        Assert.Single(merged.Items);
        Assert.Equal(remaining, merged.Items[0]);
        Assert.Equal(item, Assert.Single(merged.ScopeRemovals!).PreviousItem);
        var task = new OperationalTask { MeterStatus = MeterTaskStatus.InProgress };
        Assert.True(LocationAssetInventorySync.Ready(task, merged));
        Assert.True(Assert.Single(merged.ScopeRemovals!).OwnerApproved);
        Assert.Null(merged.ScopeRemovals![0].ConfirmedBy);
        Assert.True(LocationAssetInventorySync.TryMerge(merged, confirmed, out var replay));
        Assert.True(LocationAssetInventorySync.Ready(task, replay));
        Assert.Single(replay.ScopeRemovals!);
    }

    [Fact]
    public void ConfirmedQuantityReductionPreservesMatchingPriorCount()
    {
        var asset = Guid.NewGuid();
        var room = Guid.NewGuid();
        var incident = Guid.NewGuid();
        var item = new LocationAssetInventoryItem(Guid.NewGuid(), room, "P.101", asset,
            "Chair", 2, null, true, Note: "Missing", IncidentId: incident)
        { Condition = "Missing", VerifiedQuantity = 1 };
        var snapshot = new LocationAssetInventorySnapshot(Guid.NewGuid(), new DateOnly(2026, 11, 29), [item]);
        var confirmed = snapshot with
        {
            Items = [item with { Quantity = 1, Checked = false, Note = null,
            IncidentId = null, Condition = "Unassessed", VerifiedQuantity = null }],
            ResolvedScopeIncidents = [new(incident, Guid.NewGuid(), room, asset, Guid.NewGuid(), true, true)]
        };
        Assert.True(LocationAssetInventorySync.TryMerge(snapshot, confirmed, out var merged));
        Assert.Equal(item, Assert.Single(merged.PreviousScopeQuantities!));
        Assert.Equal(1, merged.Items[0].Quantity);
        Assert.True(merged.Items[0].Checked);
        Assert.False(merged.Items[0].RequiresDirectRecheck);
        Assert.False(LocationAssetInventorySync.TryMerge(snapshot, confirmed with { ResolvedScopeIncidents = [] }, out _));
        Assert.False(LocationAssetInventorySync.TryMerge(snapshot with { Items = [item with { Inherited = true }] }, confirmed, out _));
        Assert.True(LocationAssetInventorySync.TryMerge(merged, confirmed, out var replay));
        Assert.Single(replay.PreviousScopeQuantities!);
    }

    [Fact]
    public void OpenUnrelatedAndInheritedReportsDoNotChangeHistoricalObservation()
    {
        var location = Guid.NewGuid();
        var room = Guid.NewGuid();
        var asset = Guid.NewGuid();
        var incident = Guid.NewGuid();
        var item = new LocationAssetInventoryItem(Guid.NewGuid(), room, "P.102", asset,
            "Tủ", 1, null, true, Note: "Thiếu", IncidentId: incident)
        { Condition = "Missing", VerifiedQuantity = 0 };
        var snapshot = new LocationAssetInventorySnapshot(Guid.NewGuid(), new DateOnly(2026, 11, 29), [item]);
        var report = new TaskIncidentTarget(incident, location, room, asset, Guid.NewGuid(), true, false);
        Assert.False(LocationAssetInventorySync.ProjectIncidentRechecks(snapshot, location, [report]).Items[0].IncidentRecheckRequired);
        Assert.False(LocationAssetInventorySync.ProjectIncidentRechecks(snapshot, location,
            [report with { IsResolved = true, AssetId = Guid.NewGuid() }]).Items[0].IncidentRecheckRequired);
        var inherited = snapshot with { Items = [item with { Inherited = true, SourceHandoverContractId = Guid.NewGuid() }] };
        Assert.False(LocationAssetInventorySync.ProjectIncidentRechecks(inherited, location,
            [report with { IsResolved = true }]).Items[0].IncidentRecheckRequired);
    }
}
