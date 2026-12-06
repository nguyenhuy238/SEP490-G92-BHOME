using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text.Json;
using BHome.Application.Contracts;
using BHome.Application.Ocr;
using BHome.Domain.Billing;
using BHome.Domain.Locations;
using BHome.Domain.PropertyManagement;
using BHome.Domain.TenantContracts;
using BHome.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace BHome.IntegrationTests.Contracts;

public sealed partial class ContractLifecycleApiTests
{
    [Fact]
    public async Task OwnerRepresentativeSearchFiltersBeforePagingAndProtectsCitizenNumber()
    {
        var own = await Setup(); var second = await Setup(); var noise = await Setup(); var outside = await Setup();
        async Task<Guid> Seed(Workspace workspace, Guid ownerId, string name, string number, string phone, bool draftPhone, int startOffset, bool linkResident = true)
        {
            await using var scope = fixture.Factory.Services.CreateAsyncScope();
            var db = scope.ServiceProvider.GetFixturePersistence();
            var resident = await db.Set<Resident>().FindAsync(workspace.Resident);
            Assert.NotNull(resident);
            resident.OwnerUserId = ownerId;
            var identity = new IdentityConfirmation(true, number, name, new(2000, 1, 2), null, null, null, null, new(2021, 1, 1), null);
            var bytes = JsonSerializer.SerializeToUtf8Bytes(identity);
            try
            {
                resident.IdentityData = JsonSerializer.Serialize(scope.ServiceProvider.GetRequiredService<IIdentityProtection>().Encrypt(bytes, new(ownerId, resident.Id)));
            }
            finally { CryptographicOperations.ZeroMemory(bytes); }
            if (!draftPhone)
            {
                if (linkResident) resident.TenantUserId = workspace.Tenant.Id;
                var account = await db.Users.FindAsync(workspace.Tenant.Id);
                Assert.NotNull(account);
                account.PhoneNumber = phone;
            }
            var contract = new Contract
            {
                RoomId = workspace.Room,
                OwnerSignerId = ownerId,
                RepresentativeResidentId = resident.Id,
                TenantUserId = draftPhone ? null : workspace.Tenant.Id,
                Status = ContractStatus.Draft,
                Kind = ContractKind.Main,
                StartDate = Today.AddDays(startOffset),
                EndDate = Today.AddDays(startOffset + 60),
                RentAmount = 3000000,
                RequiredDeposit = 3000000,
                Terms = "Synthetic representative search",
                Residents = [new ContractResident { ResidentId = resident.Id, Role = ResidentType.Representative, ResidenceFrom = Today.AddDays(startOffset) }]
            };
            if (draftPhone)
            {
                var input = new MainDraftInput(workspace.Room, resident.Id, [resident.Id], contract.StartDate, contract.EndDate, "", phone, "");
                contract.DraftMetadata = scope.ServiceProvider.GetRequiredService<IMainDraftData>().Protect(contract, new(input, [], 1, "", ""));
            }
            db.Add(contract);
            await db.SaveChangesAsync();
            return contract.Id;
        }

        var firstId = await Seed(own, own.Owner.Id, "SYNTHETIC MATCH Alpha", "000000000111", "+84900000011", true, 1);
        var secondId = await Seed(second, own.Owner.Id, "SYNTHETIC MATCH Beta", "000000000222", "+84900000022", false, 2, linkResident: false);
        var noiseId = await Seed(noise, own.Owner.Id, "OTHER REPRESENTATIVE", "000000000333", "+84900000033", false, 3);
        // Compact24 enforces one Owner. The source fixture also exercises
        // distinct Owner identities, where the extra privacy boundary applies.
        var distinctOwner = outside.Owner.Id != own.Owner.Id;
        var outsideId = await Seed(outside, outside.Owner.Id, distinctOwner ? "SYNTHETIC MATCH Outside" : "OUTSIDE REPRESENTATIVE", "000000000444", "+84900000044", true, 4);
        string Search(string value, int page = 1, string filters = "") =>
            $"/api/v1/contracts?page={page}&pageSize=1&search={Uri.EscapeDataString(value)}{filters}";

        var first = await Success<ContractPage>(await own.Owner.Client.GetAsync(Search("synthetic match")));
        Assert.Equal(2, first.TotalCount);
        Assert.Equal(secondId, Assert.Single(first.Items).Id);
        var next = await Success<ContractPage>(await own.Owner.Client.GetAsync(Search("synthetic match", 2)));
        Assert.Equal(2, next.TotalCount);
        var match = Assert.Single(next.Items);
        Assert.Equal(firstId, match.Id);
        Assert.Equal("SYNTHETIC MATCH Alpha", match.RepresentativeName);
        Assert.Equal("000000000111", match.RepresentativeCitizenNumber);
        foreach (var (value, expected) in new[] { ("000000000111", firstId), ("090 000 0011", firstId), ("090-000-0022", secondId), ("+84900000033", noiseId) })
        {
            var result = await Success<ContractPage>(await own.Owner.Client.GetAsync(Search(value)));
            Assert.Equal(1, result.TotalCount);
            Assert.Equal(expected, Assert.Single(result.Items).Id);
        }
        Assert.Empty((await Success<ContractPage>(await own.Owner.Client.GetAsync(Search("not present")))).Items);
        if (distinctOwner)
            foreach (var value in new[] { "000000000444", "0900000044" })
                Assert.Empty((await Success<ContractPage>(await own.Owner.Client.GetAsync(Search(value)))).Items);
        Assert.Equal(firstId, Assert.Single((await Success<ContractPage>(await own.Owner.Client.GetAsync(Search("synthetic match", filters: $"&locationId={own.Location}")))).Items).Id);
        Assert.Empty((await Success<ContractPage>(await own.Owner.Client.GetAsync(Search("synthetic match", filters: $"&locationId={outside.Location}")))).Items);
        Assert.Empty((await Success<ContractPage>(await own.Owner.Client.GetAsync(Search("synthetic match", filters: "&status=Active")))).Items);
        Assert.Empty((await Success<ContractPage>(await own.Owner.Client.GetAsync(Search("synthetic match", filters: "&kind=Holding")))).Items);
        Assert.Equal(outsideId, Assert.Single((await Success<ContractPage>(await outside.Owner.Client.GetAsync(Search("000000000444")))).Items).Id);

        var otherOwner = await Success<ContractPage>(await own.Owner.Client.GetAsync($"/api/v1/contracts?locationId={outside.Location}"));
        Assert.Equal(distinctOwner ? null : "000000000444", Assert.Single(otherOwner.Items).RepresentativeCitizenNumber);
        var staff = await Success<ContractPage>(await own.Staff.Client.GetAsync($"/api/v1/contracts?locationId={own.Location}"));
        Assert.Null(Assert.Single(staff.Items).RepresentativeCitizenNumber);
        Assert.Equal(HttpStatusCode.Forbidden, (await own.Staff.Client.GetAsync(Search("000000000111"))).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await second.Tenant.Client.GetAsync(Search("000000000222"))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await own.Owner.Client.GetAsync(Search(new string('a', 151)))).StatusCode);
        var tenant = await Success<ContractPage>(await second.Tenant.Client.GetAsync($"/api/v1/contracts?locationId={second.Location}"));
        Assert.Null(Assert.Single(tenant.Items).RepresentativeCitizenNumber);
    }

    internal async Task HoldingSettingsAreOwnerGlobalVersionedAndDoNotRewriteCreatedContracts()
    {
        var w = await Setup(); var outside = await Setup();
        await using (var scope = fixture.Factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetFixturePersistence();
            foreach (var site in new[] { w, outside }) db.Add(new BillingPolicy
            {
                LocationId = site.Location,
                RoomId = site.Room,
                Category = ChargeCategory.Rent,
                ChargeCode = "RENT",
                Name = "Synthetic Holding configuration rate",
                Method = ChargingMethod.FixedPerRoomPerMonth,
                Rate = site == w ? 3000000 : 4000000,
                EffectiveFrom = Today
            });
            await db.SaveChangesAsync();
        }
        var path = $"/api/v1/contracts/holding-settings/{w.Location}";
        var currentSettings = await ReadHoldingPolicyAsync(w.Owner.Client);
        var initialVersion = currentSettings?.Version ?? 0;
        var config = new HoldingSettingsInput("Synthetic global terms " + Guid.NewGuid().ToString("N"), initialVersion);
        Assert.Equal(HttpStatusCode.Forbidden, (await w.Staff.Client.PutAsJsonAsync(path, config)).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await w.Owner.Client.PutAsJsonAsync(path, config)).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await w.Owner.Client.PutAsJsonAsync($"/api/v1/contracts/holding-settings/{outside.Location}", new HoldingSettingsInput("Synthetic conflicting terms", initialVersion))).StatusCode);
        var shared = await Success<HoldingSettings>(await outside.Owner.Client.GetAsync($"/api/v1/contracts/holding-settings/{outside.Location}"));
        Assert.Equal(config.Terms, shared.Terms);
        var quote = await Success<HoldingPreparation>(await w.Staff.Client.GetAsync($"/api/v1/contracts/holdings/preparation?roomId={w.Room}"));
        Assert.Equal(3000000, quote.HoldingDeposit); Assert.Equal(1, quote.HoldingMonths);
        var other = await Success<HoldingPreparation>(await outside.Staff.Client.GetAsync($"/api/v1/contracts/holdings/preparation?roomId={outside.Room}"));
        Assert.Equal(4000000, other.HoldingDeposit); Assert.Equal(1, other.HoldingMonths);
        Assert.Equal(HttpStatusCode.NotFound, (await outside.Staff.Client.GetAsync($"/api/v1/contracts/holdings/preparation?roomId={w.Room}")).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await w.Owner.Client.PutAsJsonAsync(path, config)).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await w.Owner.Client.PutAsJsonAsync(path, config with { Terms = "Updated global terms " + Guid.NewGuid().ToString("N"), ExpectedVersion = initialVersion + 1 })).StatusCode);
        var stale = new HoldingDraftInput(w.Room, w.Owner.Id, w.Tenant.Id, w.Resident, [w.Resident], quote.StartDate, quote.EndDate!.Value, quote.ExpiresAt!.Value, quote.HoldingDeposit, quote.Terms, 1, quote.SettingsVersion);
        Assert.Equal(HttpStatusCode.Conflict, (await Post(w.Staff, "/api/v1/contracts/holdings", stale)).StatusCode);
        quote = await Success<HoldingPreparation>(await w.Staff.Client.GetAsync($"/api/v1/contracts/holdings/preparation?roomId={w.Room}"));
        var id = (await Success<ContractId>(await Post(w.Staff, "/api/v1/contracts/holdings", stale with { StartDate = quote.StartDate, EndDate = quote.EndDate!.Value, ExpiresAt = quote.ExpiresAt!.Value, HoldingDeposit = quote.HoldingDeposit, Terms = quote.Terms, SettingsVersion = quote.SettingsVersion }))).Id;
        Assert.Equal(HttpStatusCode.NoContent, (await w.Owner.Client.PutAsJsonAsync(path, config with { Terms = "Next global terms " + Guid.NewGuid().ToString("N"), ExpectedVersion = initialVersion + 2 })).StatusCode);
        var created = await Success<ContractView>(await w.Staff.Client.GetAsync(Path(id)));
        Assert.Equal(3000000, created.RequiredDeposit); Assert.Equal(quote.EndDate!.Value, created.EndDate);
    }
    [Fact]
    public async Task StaffListIncludesHoldingAndMainWithTypeSpecificFieldsAndPreservesLocationScope()
    {
        if (await RunHoldingSigningOnNativeSchemaAsync(true, tests => tests.StaffListIncludesHoldingAndMainWithTypeSpecificFieldsAndPreservesLocationScope())) return;
        var main = await Setup(); var holding = await Setup(); var outside = await Setup();
        var mainId = await Draft(main); var outsideId = await Draft(outside);
        await using (var scope = fixture.Factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetFixturePersistence();
            db.Add(new BillingPolicy
            {
                LocationId = holding.Location,
                RoomId = holding.Room,
                Category = ChargeCategory.Rent,
                ChargeCode = "RENT",
                Name = "Synthetic Holding rate",
                Method = ChargingMethod.FixedPerRoomPerMonth,
                Rate = 3000000,
                EffectiveFrom = Today
            });
            await db.SaveChangesAsync();
        }
        var quote = await ConfigureHoldingPolicyAsync(holding, "Synthetic Holding list terms");
        var expiry = quote.ExpiresAt!.Value;
        var input = new HoldingDraftInput(holding.Room, holding.Owner.Id, holding.Tenant.Id, holding.Resident,
            [holding.Resident], quote.StartDate, quote.EndDate!.Value, expiry, quote.HoldingDeposit, quote.Terms, 1, quote.SettingsVersion);
        var holdingId = (await Success<ContractId>(await Post(holding.Staff, "/api/v1/contracts/holdings", input))).Id;
        await using (var scope = fixture.Factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetFixturePersistence();
            var prior = await db.StaffLocationAssignments.SingleAsync(a => a.LocationId == holding.Location);
            prior.ChangePeriod(Today.AddDays(-30), Today.AddDays(-1));
            await db.SaveChangesAsync();
            db.Add(new StaffLocationAssignment(holding.Location, main.Staff.Id, holding.Owner.Id, Today, Today.AddDays(30)));
            await db.SaveChangesAsync();
        }
        var response = await main.Staff.Client.GetAsync("/api/v1/contracts?page=1&pageSize=20");
        var page = await Success<ContractPage>(response);
        Assert.Equal(2, page.TotalCount);
        Assert.Contains(page.Items, c => c.Id == mainId && c.Kind == "Main");
        var item = Assert.Single(page.Items, c => c.Id == holdingId);
        Assert.Equal("Holding", item.Kind); Assert.Equal("Draft", item.Status);
        Assert.False(item.OnboardingDraft); Assert.Equal(3000000, item.RequiredDeposit);
        Assert.NotNull(item.HoldingExpiresAt);
        Assert.InRange(Math.Abs((item.HoldingExpiresAt.Value - expiry).TotalSeconds), 0, 1);
        Assert.DoesNotContain(page.Items, c => c.Id == outsideId);
        using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        var serialized = json.RootElement.GetProperty("items").EnumerateArray().Single(c => c.GetProperty("id").GetGuid() == holdingId);
        Assert.Equal(JsonValueKind.String, serialized.GetProperty("requiredDeposit").ValueKind);
        var drafts = await Success<ContractPage>(await main.Staff.Client.GetAsync("/api/v1/contracts?page=1&pageSize=20&status=Draft"));
        Assert.Equal(2, drafts.TotalCount);
        Assert.Equal(HttpStatusCode.NotFound, (await outside.Staff.Client.GetAsync(Path(holdingId))).StatusCode);
    }
}
