using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using BHome.Application.Contracts;
using BHome.Application.Ocr;
using BHome.Application.PropertyManagement;
using BHome.Domain.PropertyManagement;

namespace BHome.IntegrationTests.Compact24;

public sealed partial class Compact24OwnerSetupTests
{
    [CompactPostgresFact]
    public async Task ContractRoomChoicesRetainUnconfirmedRoomsAndRespectStaffLocationScope()
    {
        var w = await Seed();
        var outside = await Seed();
        using var owner = await Client(w.Owner);
        using var staff = await Client(w.Staff);
        using var stranger = await Client(outside.Staff);
        var second = await Read<RoomDto>(await owner.PostAsJsonAsync("/api/v1/rooms",
            new RoomWrite(w.Location, "S102", "1", 2)));
        var reviewPath = $"/api/v1/locations/{w.Location}/room-inventory-review/{w.Room}";
        var handover = await owner.GetFromJsonAsync<HandoverInventory>($"{reviewPath}/handover-preparation");
        Assert.NotNull(handover);
        Assert.True((await owner.PostAsJsonAsync($"{reviewPath}/no-assets",
            new RoomNoAssetsConfirmation(handover.StateToken, "Owner inspected empty synthetic room"))).IsSuccessStatusCode);

        var preparationPath = $"/api/v1/contracts/preparation?locationId={w.Location}";
        var capturePath = $"/api/v1/capture/locations/{w.Location}/rooms";
        var catalogPath = $"/api/v1/rooms?locationId={w.Location}&roomStatus=Available";
        void AssertChoices(IEnumerable<(Guid Id, bool? Confirmed)> values)
        {
            var byId = values.ToDictionary(x => x.Id, x => x.Confirmed);
            Assert.Equal(2, byId.Count);
            Assert.True(byId[w.Room]);
            Assert.False(byId[second.Id]);
        }
        foreach (var actor in new[] { owner, staff })
        {
            var preparation = await actor.GetFromJsonAsync<ContractPreparation>(preparationPath);
            AssertChoices(preparation!.Rooms.Select(room => (room.Id, room.OwnerInventoryConfirmed)));
            var capture = await actor.GetFromJsonAsync<NamedResource[]>(capturePath);
            AssertChoices(capture!.Select(room => (room.Id, room.OwnerInventoryConfirmed)));
            var catalog = await actor.GetFromJsonAsync<PagedResult<RoomDto>>(catalogPath);
            Assert.Equal(new[] { w.Room, second.Id }.Order(), catalog!.Items.Select(room => room.Id).Order());
            Assert.Equal(2, catalog.TotalCount);
            var blocked = await actor.GetFromJsonAsync<RoomReadinessDto>($"/api/v1/rooms/{second.Id}/readiness?purpose=Holding");
            Assert.DoesNotContain(blocked!.Blockers, b => b.Code == "ROOM_INVENTORY_CONFIRMATION_REQUIRED");
            var confirmed = await actor.GetFromJsonAsync<RoomReadinessDto>($"/api/v1/rooms/{w.Room}/readiness?purpose=Holding");
            Assert.DoesNotContain(confirmed!.Blockers, b => b.Code == "ROOM_INVENTORY_CONFIRMATION_REQUIRED");
        }

        Assert.Equal(HttpStatusCode.NotFound, (await stranger.GetAsync(preparationPath)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await stranger.GetAsync(capturePath)).StatusCode);
        using var outsideCatalog = await stranger.GetAsync(catalogPath);
        if (outsideCatalog.StatusCode != HttpStatusCode.NotFound)
            Assert.Empty((await Read<PagedResult<RoomDto>>(outsideCatalog)).Items);

        var locations = await staff.GetFromJsonAsync<JsonElement[]>("/api/v1/capture/locations");
        Assert.All(locations!, location => Assert.False(location.TryGetProperty("ownerInventoryConfirmed", out _)));
    }
}
