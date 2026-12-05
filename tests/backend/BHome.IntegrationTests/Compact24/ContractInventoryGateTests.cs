using System.Net;
using System.Net.Http.Json;
using BHome.Application.Contracts;
using BHome.Application.PropertyManagement;
using BHome.Domain.Billing;
using BHome.Domain.IdentityAccess;
using BHome.Domain.PropertyManagement;
using BHome.Domain.TenantContracts;
using BHome.Infrastructure.Persistence.Compact24;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace BHome.IntegrationTests.Compact24;

public sealed partial class Compact24OwnerSetupTests
{
    [CompactPostgresFact]
    public async Task MainContractsRequireOwnerInventoryConfirmationButHoldingDoesNot()
    {
        var w = await Seed();
        using var owner = await Client(w.Owner);
        using var staff = await Client(w.Staff);
        Guid resident;
        await using (var scope = fixture.Factory!.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
            var person = new Resident { RoomId = w.Room, OwnerUserId = w.Owner.Id, TenantUserId = w.Tenant.Id, DisplayLabel = "Synthetic representative", VerificationStatus = IdentityVerificationStatus.Verified, ResidentType = ResidentType.Representative };
            db.Add(person); resident = person.Id;
            db.AddRange(
                new BillingPolicy { LocationId = w.Location, Category = ChargeCategory.Rent, ChargeCode = "RENT", Name = "Synthetic rent", Method = ChargingMethod.FixedPerRoomPerMonth, Rate = 3000000, EffectiveFrom = Today },
                new BillingPolicy { LocationId = w.Location, Category = ChargeCategory.Electricity, ChargeCode = "ELECTRICITY", Name = "Synthetic electricity", Method = ChargingMethod.Metered, Rate = 3500, EffectiveFrom = Today },
                new BillingPolicy { LocationId = w.Location, Category = ChargeCategory.Water, ChargeCode = "WATER", Name = "Synthetic water", Method = ChargingMethod.Metered, Rate = 15000, EffectiveFrom = Today });
            await db.SaveChangesAsync();
        }
        var reviewPath = $"/api/v1/locations/{w.Location}/room-inventory-review";
        var quote = await ConfigureHoldingPolicyAsync(owner, w.Room, "Synthetic holding inventory gate");
        var main = new ContractDraftInput(w.Room, w.Owner.Id, w.Tenant.Id, resident, [resident], Today, Today.AddMonths(6), 3000000, 3000000, "Synthetic main inventory gate");
        var holding = new HoldingDraftInput(w.Room, w.Owner.Id, w.Tenant.Id, resident, [resident], quote.StartDate, quote.EndDate!.Value, quote.ExpiresAt!.Value, quote.HoldingDeposit, quote.Terms, 1, quote.SettingsVersion);
        async Task<HttpResponseMessage> Post(HttpClient client, string path, object input)
        {
            client.DefaultRequestHeaders.Remove("Idempotency-Key");
            client.DefaultRequestHeaders.Add("Idempotency-Key", Guid.NewGuid().ToString());
            return await client.PostAsJsonAsync(path, input);
        }
        Assert.False(Assert.Single((await owner.GetFromJsonAsync<RoomInventoryReviewView>(reviewPath))!.Rooms).OwnerInventoryConfirmed);
        foreach (var actor in new[] { owner, staff })
        {
            using var denied = await Post(actor, "/api/v1/contracts", main);
            Assert.Equal(HttpStatusCode.Conflict, denied.StatusCode);
            Assert.Contains("room_inventory_confirmation_required", await denied.Content.ReadAsStringAsync());
        }
        await using (var scope = fixture.Factory!.Services.CreateAsyncScope())
            Assert.False(await scope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>().Set<Contract>().AnyAsync(c => c.RoomId == w.Room));
        var created = await Read<ContractId>(await Post(staff, "/api/v1/contracts/holdings", holding));
        Assert.NotEqual(Guid.Empty, created.Id);
        var handover = await owner.GetFromJsonAsync<HandoverInventory>($"{reviewPath}/{w.Room}/handover-preparation");
        Assert.NotNull(handover);
        Assert.True((await owner.PostAsJsonAsync($"{reviewPath}/{w.Room}/no-assets", new RoomNoAssetsConfirmation(handover.StateToken, "Owner inspected empty synthetic room"))).IsSuccessStatusCode);
        Assert.True(Assert.Single((await owner.GetFromJsonAsync<RoomInventoryReviewView>(reviewPath))!.Rooms).OwnerInventoryConfirmed);
        var choices = await staff.GetFromJsonAsync<ContractPreparation>($"/api/v1/contracts/preparation?locationId={w.Location}");
        Assert.True(Assert.Single(choices!.Rooms).OwnerInventoryConfirmed);
    }
}
