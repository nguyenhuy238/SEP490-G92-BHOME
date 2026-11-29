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
