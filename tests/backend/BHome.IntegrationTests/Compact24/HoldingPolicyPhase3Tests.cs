using System.Net;
using System.Net.Http.Json;
using BHome.Application.Contracts;
using BHome.Domain.Billing;
using BHome.Domain.TenantContracts;
using BHome.Domain.PropertyManagement;
using BHome.Infrastructure.Persistence.Compact24;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace BHome.IntegrationTests.Compact24;

public sealed partial class Compact24OwnerSetupTests
{
    [CompactPostgresFact]
    public async Task Phase3NativeConfiguredPolicyVersioningScopedQuotesAndDraftCreation()
    {
        var w = await Seed(); using var host = Host();
        using var owner = await Client(w.Owner, host); using var staff = await Client(w.Staff, host); using var tenant = await Client(w.Tenant, host);
        await BHome.IntegrationTests.Fixtures.OwnerInventoryTestSetup.ConfirmAsync(owner, w.Location, w.Room);
        await using var scope = host.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<Compact24DbContext>();
        var archive = scope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
        archive.Add(new BillingPolicy
        {
            LocationId = w.Location,
            RoomId = w.Room,
            Category = ChargeCategory.Rent,
            ChargeCode = "RENT",
            Name = "Synthetic dynamic rent",
            Method = ChargingMethod.FixedPerRoomPerMonth,
            Rate = 3000000,
            EffectiveFrom = BusinessDate
        });
        await archive.SaveChangesAsync();
        var saved = await db.Database.SqlQuery<string>($"SELECT COALESCE(business_profile->'holdingContractPolicy','null'::jsonb)::text AS \"Value\" FROM users WHERE id={w.Owner.Id}").SingleAsync();
        const string route = "/api/v1/contracts/holding-settings";
        try
        {
            var initialResponse = await owner.GetAsync(route);
            var initial = initialResponse.StatusCode == HttpStatusCode.NoContent ? null : await Read<HoldingSettings>(initialResponse);
            var input = new HoldingSettingsInput("Synthetic configured terms", initial?.Version ?? 0, 15, 30, 50, 36);
            Assert.Equal(HttpStatusCode.Forbidden, (await staff.PutAsJsonAsync(route, input)).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await tenant.PutAsJsonAsync(route, input)).StatusCode);
            Assert.Equal(HttpStatusCode.NoContent, (await owner.PutAsJsonAsync(route, input)).StatusCode);
            var policy = await Read<HoldingSettings>(await owner.GetAsync(route));
            Assert.False(policy.IsLegacyPolicy); Assert.Equal(15, policy.MaxHoldingDays);
            Assert.Equal(HttpStatusCode.Conflict, (await owner.PutAsJsonAsync(route, input)).StatusCode);
            var before = await db.Database.SqlQuery<int>($"SELECT count(*)::int AS \"Value\" FROM contracts WHERE room_id={w.Room}").SingleAsync();
            var uri = $"/api/v1/contracts/holdings/preparation?roomId={w.Room}&holdingDays=7";
            var q = await Read<HoldingPreparation>(await staff.GetAsync(uri));
            Assert.Equal(900000, q.HoldingDeposit); Assert.Equal(350000, q.DailyDepositAmount);
            Assert.Equal(2100000, q.RemainingSecurityDeposit); Assert.True(q.ExpiresAt > DateTimeOffset.UtcNow);
            Assert.Equal(q.StartDate.AddMonths(1), q.EndDate);
            Assert.Equal(HttpStatusCode.BadRequest, (await staff.GetAsync(uri.Replace("=7", "=7.5"))).StatusCode);
            Assert.Equal(HttpStatusCode.BadRequest, (await staff.GetAsync(uri.Replace("=7", "=16"))).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await tenant.GetAsync(uri)).StatusCode);
            var outside = await Seed();
            Assert.Equal(HttpStatusCode.NotFound, (await staff.GetAsync(uri.Replace(w.Room.ToString(), outside.Room.ToString()))).StatusCode);
            Assert.Equal(HttpStatusCode.NotFound, (await staff.GetAsync(uri.Replace(w.Room.ToString(), Guid.NewGuid().ToString()))).StatusCode);
            var resident = new Resident
            {
                OwnerUserId = w.Owner.Id,
                RoomId = w.Room,
                DisplayLabel = "Synthetic configured tenant",
                VerificationStatus = IdentityVerificationStatus.Verified
            };
            archive.Add(resident);
            await archive.SaveChangesAsync();
            var draft = new HoldingDraftInput(w.Room, w.Owner.Id, null, resident.Id, [resident.Id], q.StartDate, q.EndDate, q.ExpiresAt,
                q.HoldingDeposit, q.Terms, 1, q.SettingsVersion, 7, q.MonthlyRent);
            var low = await Keyed(staff, "/api/v1/contracts/holdings", draft with { HoldingDeposit = 1 }, Guid.NewGuid());
            var lowBody = await low.Content.ReadAsStringAsync();
            Assert.True(low.StatusCode == HttpStatusCode.Conflict && lowBody.Contains("holding_configuration_changed_reload", StringComparison.Ordinal),
                $"Tampered payload: {System.Text.Json.JsonSerializer.Serialize(draft with { HoldingDeposit = 1 })}; HTTP {(int)low.StatusCode} {low.StatusCode}; body: {lowBody}");
            var updates = await Task.WhenAll(owner.PutAsJsonAsync(route, new HoldingSettingsInput("Synthetic terms A", policy.Version)),
                owner.PutAsJsonAsync(route, new HoldingSettingsInput("Synthetic terms B", policy.Version)));
            Assert.Single(updates, r => r.StatusCode == HttpStatusCode.NoContent);
            Assert.Single(updates, r => r.StatusCode == HttpStatusCode.Conflict);
            var after = await Read<HoldingSettings>(await owner.GetAsync(route));
            Assert.Equal(15, after.MaxHoldingDays); Assert.Equal(30, after.MinDepositPercent);
            Assert.Equal(50, after.DailyDepositPercent); Assert.Equal(36, after.PaymentDeadlineHours);
            var stale = await Keyed(staff, "/api/v1/contracts/holdings", draft, Guid.NewGuid());
            var staleBody = await stale.Content.ReadAsStringAsync();
            Assert.True(stale.StatusCode == HttpStatusCode.Conflict && staleBody.Contains("holding_configuration_changed_reload", StringComparison.Ordinal),
                $"Stale payload: {System.Text.Json.JsonSerializer.Serialize(draft)}; HTTP {(int)stale.StatusCode} {stale.StatusCode}; body: {staleBody}");
            var history = await Read<HoldingSettings[]>(await owner.GetAsync(route + "/versions"));
            Assert.Contains(history, x => x == policy);
            Assert.Equal(before, await db.Database.SqlQuery<int>($"SELECT count(*)::int AS \"Value\" FROM contracts WHERE room_id={w.Room}").SingleAsync());
            var refreshed = await Read<HoldingPreparation>(await staff.GetAsync(uri));
            var created = await Keyed(staff, "/api/v1/contracts/holdings", draft with
            {
                SettingsVersion = refreshed.SettingsVersion,
                Terms = refreshed.Terms
            }, Guid.NewGuid());
            Assert.True(created.IsSuccessStatusCode, await created.Content.ReadAsStringAsync());
            Assert.Equal(before + 1, await db.Database.SqlQuery<int>($"SELECT count(*)::int AS \"Value\" FROM contracts WHERE room_id={w.Room}").SingleAsync());
            Assert.Equal(RoomStatus.Available, (await scope.ServiceProvider.GetRequiredService<IContractRepository>().RoomAsync(w.Room, default))!.Status);
        }
        finally
        {
            // Restore only the test policy in this disposable fixture; other tests share the synthetic Owner.
            await db.Database.ExecuteSqlInterpolatedAsync($"UPDATE users SET business_profile=jsonb_set(business_profile,'{{holdingContractPolicy}}',CAST({saved} AS jsonb),true) WHERE id={w.Owner.Id}");
        }
    }
}
