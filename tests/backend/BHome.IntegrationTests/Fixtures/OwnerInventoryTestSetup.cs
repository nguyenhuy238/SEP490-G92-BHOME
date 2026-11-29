using System.Net.Http.Json;
using BHome.Application.Contracts;
using BHome.Application.PropertyManagement;
using BHome.Domain.PropertyManagement;
using BHome.LocalDevelopment;

namespace BHome.IntegrationTests.Fixtures;

// Use the real Owner endpoints for isolated Compact24 fixture setup. Never
// replace the production gate or fabricate an attestation in native tests.
internal static class OwnerInventoryTestSetup
{
    // Sample signing fixtures exercise empty-room contracts, not the sample
    // fan, which is an unlinked physical asset in the development seed.
    // Retire only this known synthetic asset using the actual Owner API.
    internal static async Task ConfirmSampleEmptyRoomAsync(HttpClient owner, int sampleRoom)
    {
        var roomId = Compact24SampleSeed.Id(sampleRoom);
        var assetId = Compact24SampleSeed.Id(sampleRoom + 10);
        var route = $"/api/v1/assets/{assetId}";
        var asset = (await owner.GetFromJsonAsync<AssetDto>(route))!;
        Assert.Equal(roomId, asset.RoomId);
        Assert.StartsWith("SAMPLE-FAN-", asset.Code);
        if (asset.Status != AssetStatus.Retired)
        {
            using var response = await owner.PutAsJsonAsync(route, new AssetWrite(asset.LocationId, asset.RoomId,
                asset.CommonArea, asset.Code, asset.Name, asset.Category, asset.Condition, AssetStatus.Retired,
                asset.Version, "Retire synthetic fan for empty-room signing fixture"));
            Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync());
        }
        await ConfirmAsync(owner, Compact24SampleSeed.Id(10), roomId);
    }

    internal static async Task ConfirmAsync(HttpClient owner, Guid locationId, Guid roomId)
    {
        var root = $"/api/v1/locations/{locationId}/room-inventory-review";
        async Task<T> Read<T>(HttpResponseMessage response)
        {
            using (response)
            {
                Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync());
                return (await response.Content.ReadFromJsonAsync<T>())!;
            }
        }
        async Task<RoomInventoryReviewRoom> Current() => Assert.Single(
            (await Read<RoomInventoryReviewView>(await owner.GetAsync(root))).Rooms,
            row => row.RoomId == roomId);

        var room = await Current();
        if (room.OwnerInventoryConfirmed) return;
        if (room.Items.Count == 0)
        {
            var inventory = await Read<HandoverInventory>(await owner.GetAsync($"{root}/{roomId}/handover-preparation"));
            Assert.Empty(inventory.Groups);
            await Read<HandoverInventory>(await owner.PostAsJsonAsync($"{root}/{roomId}/no-assets",
                new RoomNoAssetsConfirmation(inventory.StateToken, "Owner checked synthetic empty room")));
        }
        else
        {
            await Read<RoomInventoryReviewView>(await owner.PostAsJsonAsync($"{root}/confirm",
                new RoomInventoryReviewConfirm(Guid.NewGuid(), [new(roomId, room.DesiredId, room.DesiredVersion,
                    room.StateToken, room.Items.Select(item => new RoomInventoryReviewInputItem(item.Id, true, [])).ToArray())], true)));
        }
        Assert.True((await Current()).OwnerInventoryConfirmed);
    }
}
