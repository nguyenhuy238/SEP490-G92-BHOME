using System.Text.Json;
using BHome.Application.Common;
using BHome.Application.IdentityAccess;
using BHome.Application.Notifications;
using BHome.Application.PropertyManagement;
using BHome.Domain.IdentityAccess;
using NSubstitute;

namespace BHome.Application.UnitTests.PropertyManagement;

public sealed class OperatingPolicyHistoryTests
{
    [Fact]
    public async Task StaffCurrentOnlyReturnsLatestEffectivePublishedPolicyAndEnforcesAssignment()
    {
        var (service, store, user, assignments) = Create(Roles.Staff);
        var location = Guid.NewGuid(); var today = TimeProvider.System.BusinessToday();
        var current = CurrentDocument(location, today, "Published", "Current", 2);
        store.ListAsync(location, "OperatingPolicy", default).Returns(new[] {
            CurrentDocument(location, today.AddDays(-1), "Published", "Old"), current,
            CurrentDocument(location, today.AddDays(1), "Published", "Future"),
            CurrentDocument(location, today, "Draft", "Draft") });
        var policy = await service.StaffCurrentAsync(location, default);
        Assert.Equal(current.Id, policy!.Id); Assert.Equal("Current", policy.Content); Assert.Equal(2, policy.Version);
        assignments.IsAssignedAsync(user.UserId!.Value, location, default).Returns(false);
        store.ClearReceivedCalls();
        Assert.Equal(404, (await Assert.ThrowsAsync<PropertyException>(() => service.StaffCurrentAsync(location, default))).Status);
        await store.DidNotReceiveWithAnyArgs().ListAsync(default, default!, default);
    }

    [Fact]
    public async Task TenantCurrentResolvesOnlyOwnRoomsAndReturnsEmptyPolicyForUnconfiguredLocation()
    {
        var (service, store, user, _) = Create(Roles.Tenant);
        var rooms = Substitute.For<INotificationWorkspace>();
        var location = Guid.NewGuid(); var emptyLocation = Guid.NewGuid(); var today = TimeProvider.System.BusinessToday();
        rooms.RoomsAsync(user.UserId!.Value, today, null, default).Returns(new[] {
            new TenantRoomView(Guid.NewGuid(), location, "A", "101", "Occupied", 2),
            new TenantRoomView(Guid.NewGuid(), emptyLocation, "B", "202", "Occupied", 2) });
        store.ListAsync(location, "OperatingPolicy", default).Returns(new[] { CurrentDocument(location, today, "Published", "Rules A") });
        store.ListAsync(emptyLocation, "OperatingPolicy", default).Returns(Array.Empty<SetupDocument>());
        var result = await service.TenantCurrentAsync(rooms, default);
        Assert.Equal(2, result.Count); Assert.Equal("101", Assert.Single(result[0].RoomNumbers));
        Assert.Equal("Rules A", result[0].Policy!.Content); Assert.Null(result[1].Policy);
        rooms.RoomsAsync(user.UserId!.Value, today, null, default).Returns(Array.Empty<TenantRoomView>());
        store.ClearReceivedCalls(); Assert.Empty(await service.TenantCurrentAsync(rooms, default));
        await store.DidNotReceiveWithAnyArgs().ListAsync(default, default!, default);
    }

    private static SetupDocument CurrentDocument(Guid location, DateOnly date, string status, string content, int edition = 1) =>
        new(Guid.NewGuid(), location, "OperatingPolicy", status, 1,
            JsonSerializer.SerializeToElement(new { locationId = location, title = "Rules", content, effectiveFrom = date, edition }), DateTimeOffset.UtcNow);

    [Theory]
    [InlineData(Roles.Owner, 3)]
    [InlineData(Roles.Staff, 1)]
    public async Task RevisionsAreOrderedAndStaffNeverReceivesDrafts(string role, int count)
    {
        var (service, store, _, _) = Create(role);
        var id = Guid.NewGuid(); var location = Guid.NewGuid();
        var published = Document(id, location, 3, "Published");
        store.GetAsync(id, "OperatingPolicy", default).Returns(published);
        store.HistoryAsync(id, "OperatingPolicy", default).Returns(new[]
        {
            published, Document(Guid.NewGuid(), location, 1, "Published"),
            Document(id, location, 2, "Draft"), Document(id, location, 1, "Draft")
        });
        var history = await service.RevisionsAsync(id, default);
        Assert.Equal(count, history.Count);
        Assert.All(history, revision => Assert.Equal(id, revision.Id));
        Assert.Equal(role == Roles.Owner ? new[] { 1, 2, 3 } : new[] { 3 }, history.Select(r => r.Version));
        await store.DidNotReceiveWithAnyArgs().ListAsync(default, default!, default);
    }

    [Fact]
    public async Task UnassignedStaffCannotReadHistoryEvenForPublishedPolicy()
    {
        var (service, store, user, assignments) = Create(Roles.Staff);
        var id = Guid.NewGuid(); var location = Guid.NewGuid();
        assignments.IsAssignedAsync(user.UserId!.Value, location, default).Returns(false);
        store.GetAsync(id, "OperatingPolicy", default).Returns(Document(id, location, 2, "Published"));
        Assert.Equal(404, (await Assert.ThrowsAsync<PropertyException>(() => service.RevisionsAsync(id, default))).Status);
        await store.DidNotReceiveWithAnyArgs().HistoryAsync(default, default!, default);
    }

    [Theory]
    [InlineData(Roles.Staff)]
    [InlineData(Roles.Tenant)]
    public async Task DraftHistoryCannotBeDiscoveredByOtherRoles(string role)
    {
        var (service, store, _, _) = Create(role); var id = Guid.NewGuid();
        store.GetAsync(id, "OperatingPolicy", default).Returns(Document(id, Guid.NewGuid(), 1, "Draft"));
        Assert.Equal(404, (await Assert.ThrowsAsync<PropertyException>(() => service.RevisionsAsync(id, default))).Status);
        await store.DidNotReceiveWithAnyArgs().HistoryAsync(default, default!, default);
    }

    [Fact]
    public async Task MissingPolicyReturnsNotFoundBeforeReadingHistory()
    {
        var (service, store, _, _) = Create(Roles.Owner);
        Assert.Equal(404, (await Assert.ThrowsAsync<PropertyException>(() => service.RevisionsAsync(Guid.NewGuid(), default))).Status);
        await store.DidNotReceiveWithAnyArgs().HistoryAsync(default, default!, default);
    }

    private static SetupDocument Document(Guid id, Guid location, int version, string status) =>
        new(id, location, "OperatingPolicy", status, version, JsonSerializer.SerializeToElement(new { title = "Synthetic rules" }), DateTimeOffset.UtcNow);

    private static (OperatingPolicyService Service, ISetupWorkspaceStore Store, ICurrentUser User, IStaffLocationAccess Assignments) Create(string role)
    {
        var store = Substitute.For<ISetupWorkspaceStore>(); var user = Substitute.For<ICurrentUser>();
        var assignments = Substitute.For<IStaffLocationAccess>();
        user.UserId.Returns(Guid.NewGuid()); user.IsInRole(role).Returns(true);
        assignments.IsAssignedAsync(Arg.Any<Guid>(), Arg.Any<Guid>(), Arg.Any<CancellationToken>()).Returns(true);
        return (new(store, user, new(user, assignments), TimeProvider.System), store, user, assignments);
    }
}
