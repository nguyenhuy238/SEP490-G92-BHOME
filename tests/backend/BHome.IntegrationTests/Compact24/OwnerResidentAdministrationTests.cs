using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using BHome.Application.IdentityAccess;
using BHome.Application.Ocr;
using BHome.Domain.TenantContracts;
using BHome.Infrastructure.Persistence;
using BHome.LocalDevelopment;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;

namespace BHome.IntegrationTests.Compact24;

[Trait("Category", "CompactPostgres")]
public sealed class OwnerResidentAdministrationTests(Compact24WorkflowFixture fixture) : IClassFixture<Compact24WorkflowFixture>
{
    [CompactPostgresFact]
    public async Task OwnerAndSuccessiveStaffCreatorsShareIdentityScopeAndRetainCreatorAudit()
    {
        await Compact24SampleSeed.RunAsync(fixture.Capture.Factory.Services, "Development", WorkflowTestUsers.Password);
        using var owner = await Login("owner.sample@example.invalid");
        using var first = await Login("staff.sample@example.invalid");
        var email = $"{Guid.NewGuid():N}@example.invalid";
        Guid secondId;
        await using (var scope = fixture.Capture.Factory.Services.CreateAsyncScope())
        {
            secondId = (await WorkflowTestUsers.CreateAsync(scope.ServiceProvider,
                new User { Id = Guid.NewGuid(), UserName = email, Email = email }, "Staff", WorkflowTestUsers.Password)).Id;
            await scope.ServiceProvider.GetFixturePersistence().Database.ExecuteSqlInterpolatedAsync($"""
                INSERT INTO staff_employments(id,staff_user_id,start_date,status)
                VALUES ({Guid.NewGuid()},{secondId},{new DateOnly(2020, 1, 1)},'Active')
                """);
        }
        using var second = await Login(email);
        var ids = new[] { await Create(owner, "Owner label"), await Create(first, "First staff label"), Guid.Empty };
        var location = await owner.GetFromJsonAsync<BHome.Application.PropertyManagement.LocationDto>($"/api/v1/locations/{Compact24SampleSeed.Id(10)}");
        var changed = await owner.PutAsJsonAsync($"/api/v1/staff-location-assignments/{location!.Id}",
            new { staffUserId = secondId, effectiveFrom = DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeBySystemTimeZoneId(DateTimeOffset.UtcNow, "Asia/Ho_Chi_Minh").DateTime), endDate = DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeBySystemTimeZoneId(DateTimeOffset.UtcNow, "Asia/Ho_Chi_Minh").DateTime).AddDays(30), locationVersion = location.Version, reason = "Synthetic replacement" });
        Assert.Equal(HttpStatusCode.OK, changed.StatusCode);
        ids[2] = await Create(second, "Second staff label");
        await using (var scope = fixture.Capture.Factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetFixturePersistence();
            var people = await db.Set<Resident>().Where(r => ids.Contains(r.Id)).ToArrayAsync();
            Assert.Equal(3, people.Length);
            Assert.All(people, p => Assert.Equal(Compact24SampleSeed.Id(1), p.OwnerUserId));
            Assert.Equal(3, await db.SecurityAudit.CountAsync(a => a.Event == "ResidentCreated" && ids.Contains(a.TargetId!.Value)));
        }
        var input = new IdentityConfirmation(true, "000000000000", "Synthetic Person", new DateOnly(2000, 1, 1), null, null, null, null, null, null);
        Assert.Equal(HttpStatusCode.OK, (await second.PostAsJsonAsync($"/api/v1/capture/residents/{ids[0]}/confirm", input)).StatusCode);
        // A previously confirmed Staff-scoped envelope must remain readable without a data migration.
        await using (var scope = fixture.Capture.Factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetFixturePersistence();
            var protection = scope.ServiceProvider.GetRequiredService<IIdentityProtection>();
            var legacy = await db.Set<Resident>().SingleAsync(r => r.Id == ids[0]);
            legacy.OwnerUserId = Compact24SampleSeed.Id(2);
            var index = protection.CreateMatchIndex(input.CitizenIdentityNumber, legacy.OwnerUserId);
            legacy.IdentityHmac = index.Digest; legacy.HmacKeyVersion = index.KeyVersion;
            legacy.IdentityData = JsonSerializer.Serialize(protection.Encrypt(JsonSerializer.SerializeToUtf8Bytes(input), new(legacy.OwnerUserId, legacy.Id)));
            await db.SaveChangesAsync();
        }
        Assert.Equal(HttpStatusCode.OK, (await second.PostAsJsonAsync($"/api/v1/capture/residents/{ids[0]}/confirm", input)).StatusCode);
        foreach (var id in ids.Skip(1)) Assert.Equal(HttpStatusCode.Conflict, (await second.PostAsJsonAsync($"/api/v1/capture/residents/{id}/confirm", input)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await owner.PostAsJsonAsync($"/api/v1/capture/residents/{ids[1]}/confirm", input)).StatusCode);
        // A confirmed encrypted identity must never be projected into the Owner administration API.
        foreach (var path in new[] { $"/api/v1/residents/{ids[0]}", "/api/v1/residents?search=Owner%20label&verificationStatus=1" })
        {
            using var response = await owner.GetAsync(path);
            response.EnsureSuccessStatusCode();
            var json = await response.Content.ReadAsStringAsync();
            Assert.Contains(ids[0].ToString(), json);
            Assert.Contains("Verified", json);
            foreach (var forbidden in new[] { "identityData", "identityHmac", "citizenIdentityNumber", "000000000000", "Synthetic Person", "frontImage", "backImage" })
                Assert.DoesNotContain(forbidden, json, StringComparison.OrdinalIgnoreCase);
        }
        var pending = await owner.GetFromJsonAsync<BHome.Application.Operations.OperationsPage<BHome.Application.Operations.ResidentAdministrationView>>("/api/v1/residents?search=Owner%20label&verificationStatus=0");
        Assert.Empty(pending!.Items);
    }

    [CompactPostgresFact]
    public async Task OwnerAdministrationIsPrivatePaginatedVersionedAndDoesNotChangeIdentity()
    {
        await Compact24SampleSeed.RunAsync(fixture.Capture.Factory.Services, "Development", WorkflowTestUsers.Password);
        using var owner = await Login("owner.sample@example.invalid");
        using var staff = await Login("staff.sample@example.invalid");
        var id = await Create(owner, "Independent administration " + Guid.NewGuid());
        Assert.Equal(HttpStatusCode.Forbidden, (await staff.GetAsync("/api/v1/residents")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await staff.GetAsync($"/api/v1/residents/{id}")).StatusCode);
        var response = await owner.GetAsync($"/api/v1/residents/{id}");
        response.EnsureSuccessStatusCode();
        var text = await response.Content.ReadAsStringAsync();
        Assert.DoesNotContain("identityData", text); Assert.DoesNotContain("citizenIdentityNumber", text);
        var value = (await response.Content.ReadFromJsonAsync<BHome.Application.Operations.ResidentAdministrationView>())!;
        Assert.Null(value.TenantUserId);
        var input = new BHome.Application.Operations.ResidentLabelUpdate("Updated workspace label", value.Version, "Synthetic correction");
        var updated = await owner.PutAsJsonAsync($"/api/v1/residents/{id}/workspace-label", input);
        Assert.Equal(HttpStatusCode.OK, updated.StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await owner.PutAsJsonAsync($"/api/v1/residents/{id}/workspace-label", input)).StatusCode);
        var page = await owner.GetFromJsonAsync<BHome.Application.Operations.OperationsPage<BHome.Application.Operations.ResidentAdministrationView>>($"/api/v1/residents?roomId={Compact24SampleSeed.Id(40)}&search=Updated%20workspace%20label&page=1&pageSize=1");
        Assert.Equal(id, Assert.Single(page!.Items).Id);
        Assert.Equal("Pending", page.Items[0].VerificationStatus);
        Assert.Equal("BHOME SAMPLE 1", page.Items[0].LocationName);
        Assert.Equal("NoContract", page.Items[0].ResidenceStatus);
        Assert.Null(page.Items[0].RelevantTenancy);
        Assert.Null(page.Items[0].AccountIsActive);
        Assert.Null(page.Items[0].ContactEmail);
        Assert.Null(page.Items[0].ContactPhone);
        var prefix = "Synthetic pagination " + Guid.NewGuid();
        var firstPageId = await Create(owner, prefix + " A");
        var secondPageId = await Create(owner, prefix + " B");
        var scoped = $"/api/v1/residents?locationId={Compact24SampleSeed.Id(10)}&roomId={Compact24SampleSeed.Id(40)}&search={Uri.EscapeDataString(prefix)}&pageSize=1";
        var firstPage = await owner.GetFromJsonAsync<BHome.Application.Operations.OperationsPage<BHome.Application.Operations.ResidentAdministrationView>>(scoped + "&page=1");
        var secondPage = await owner.GetFromJsonAsync<BHome.Application.Operations.OperationsPage<BHome.Application.Operations.ResidentAdministrationView>>(scoped + "&page=2");
        Assert.Equal(2, firstPage!.TotalCount);
        Assert.Equal(2, secondPage!.TotalCount);
        Assert.Equal(firstPageId, Assert.Single(firstPage.Items).Id);
        Assert.Equal(secondPageId, Assert.Single(secondPage.Items).Id);
        var outside = await owner.GetFromJsonAsync<BHome.Application.Operations.OperationsPage<BHome.Application.Operations.ResidentAdministrationView>>($"/api/v1/residents?locationId={Compact24SampleSeed.Id(11)}&search={Uri.EscapeDataString(prefix)}");
        Assert.Empty(outside!.Items);
        Assert.Equal(0, outside.TotalCount);
        Assert.Equal(HttpStatusCode.BadRequest, (await owner.GetAsync("/api/v1/residents?pageSize=101")).StatusCode);
    }

    [CompactPostgresFact]
    public async Task ListDistinguishesActualStayFromHoldingAndPlannedContracts()
    {
        await Compact24SampleSeed.RunAsync(fixture.Capture.Factory.Services, "Development", WorkflowTestUsers.Password);
        using var owner = await Login("owner.sample@example.invalid");
        using var tenant = await Login("tenant.sample@example.invalid");
        var main = Guid.NewGuid(); var holding = Guid.NewGuid(); var draft = Guid.NewGuid();
        var resident = Compact24SampleSeed.Id(100); var other = Compact24SampleSeed.Id(101);
        var room = Compact24SampleSeed.Id(40); var account = Compact24SampleSeed.Id(3);
        var ownerId = Compact24SampleSeed.Id(1);
        await using (var connection = new NpgsqlConnection(fixture.Connection))
        {
            await connection.OpenAsync();
            await using var command = new NpgsqlCommand("""
                UPDATE users SET full_name='Synthetic linked name' WHERE id=@account;
                INSERT INTO contracts(id,room_id,representative_resident_id,tenant_user_id,owner_signer_id,contract_type,start_date,end_date,deposit_required,terms,status,activated_at,activated_by_user_id)
                VALUES (@main,@room,@resident,@account,@owner,'MAIN','2026-01-01','2028-01-01',0,'Synthetic',3,now(),@owner),
                       (@holding,@room,@resident,@account,@owner,'HOLDING','2026-02-01','2028-01-01',0,'Synthetic',3,now(),@owner),
                       (@draft,@room,@resident,@account,@owner,'MAIN','2026-03-01','2028-01-01',0,'Synthetic',0,NULL,NULL);
                INSERT INTO contract_residents(contract_id,resident_id,resident_role,residence_from,actual_residence_from)
                VALUES (@main,@resident,0,'2026-01-01','2026-01-01'),
                       (@main,@other,1,'2026-01-01',NULL),
                       (@holding,@resident,0,'2026-02-01',NULL),
                       (@draft,@resident,0,'2026-03-01',NULL);
                """, connection);
            foreach (var (name, id) in new[] { ("main", main), ("holding", holding), ("draft", draft), ("resident", resident),
                ("other", other), ("room", room), ("account", account), ("owner", ownerId) })
                command.Parameters.AddWithValue(name, id);
            await command.ExecuteNonQueryAsync();
        }
        Assert.Equal(HttpStatusCode.Forbidden, (await tenant.GetAsync("/api/v1/residents")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await tenant.GetAsync($"/api/v1/residents/{resident}")).StatusCode);
        var response = await owner.GetAsync("/api/v1/residents?search=Synthetic%20linked%20name&pageSize=1");
        response.EnsureSuccessStatusCode();
        var json = await response.Content.ReadAsStringAsync();
        Assert.DoesNotContain("identityData", json); Assert.DoesNotContain("citizenIdentityNumber", json);
        var page = (await response.Content.ReadFromJsonAsync<BHome.Application.Operations.OperationsPage<BHome.Application.Operations.ResidentAdministrationView>>())!;
        var row = Assert.Single(page.Items);
        Assert.Equal("Synthetic linked name", row.AccountName);
        Assert.True(row.AccountIsActive);
        Assert.Null(row.ContactEmail);
        Assert.Null(row.ContactPhone);
        Assert.Equal("BHOME SAMPLE 1", row.LocationName);
        Assert.Equal(main, row.RelevantTenancy!.ContractId);
        Assert.Equal("MAIN", row.RelevantTenancy.ContractKind);
        Assert.Equal(room, row.RelevantTenancy.RoomId);
        Assert.Equal(Compact24SampleSeed.Id(10), row.RelevantTenancy.LocationId);
        Assert.Equal("BHOME SAMPLE 1", row.RelevantTenancy.LocationName);
        Assert.Equal(row.RoomNumber, row.RelevantTenancy.RoomNumber);
        Assert.Equal("Residing", row.ResidenceStatus);
        Assert.Empty(row.Tenancies);
        var planned = await owner.GetFromJsonAsync<BHome.Application.Operations.ResidentAdministrationView>($"/api/v1/residents/{other}");
        Assert.Equal("NotConfirmed", planned!.ResidenceStatus);
        Assert.Null(Assert.Single(planned.Tenancies).ActualResidenceFrom);
        await using (var connection = new NpgsqlConnection(fixture.Connection))
        {
            await connection.OpenAsync();
            await using var command = new NpgsqlCommand("""
                UPDATE contracts SET status=4 WHERE id=@main;
                UPDATE contract_residents SET actual_residence_from='2026-01-01',actual_move_out_date='2026-10-01'
                  WHERE contract_id=@main AND resident_id=@other;
                UPDATE residents SET current_room_id=@newroom WHERE id=@other;
                UPDATE users SET is_active=false WHERE id=@account;
                """, connection);
            command.Parameters.AddWithValue("main", main);
            command.Parameters.AddWithValue("other", other);
            command.Parameters.AddWithValue("account", account);
            command.Parameters.AddWithValue("newroom", Compact24SampleSeed.Id(43));
            await command.ExecuteNonQueryAsync();
        }
        var held = await owner.GetFromJsonAsync<BHome.Application.Operations.ResidentAdministrationView>($"/api/v1/residents/{resident}");
        Assert.Equal(holding, held!.RelevantTenancy!.ContractId);
        Assert.Equal("NotApplicable", held.ResidenceStatus);
        Assert.False(held.AccountIsActive);
        Assert.Equal("tenant.sample@example.invalid", held.ContactEmail);
        Assert.All(held.Tenancies, tenancy =>
        {
            Assert.Equal(room, tenancy.RoomId);
            Assert.Equal("BHOME SAMPLE 1", tenancy.LocationName);
        });
        var movedOut = await owner.GetFromJsonAsync<BHome.Application.Operations.ResidentAdministrationView>($"/api/v1/residents/{other}");
        Assert.Equal("MovedOut", movedOut!.ResidenceStatus);
        Assert.Equal(Compact24SampleSeed.Id(43), movedOut.RoomId);
        Assert.Equal("BHOME SAMPLE 2", movedOut.LocationName);
        var previous = Assert.Single(movedOut.Tenancies);
        Assert.Equal(new DateOnly(2026, 10, 1), previous.ActualMoveOutDate);
        Assert.Equal(room, previous.RoomId);
        Assert.Equal("BHOME SAMPLE 1", previous.LocationName);
        // This class reuses a fixture: restore the synthetic account for other seed scenarios.
        await using var restoreConnection = new NpgsqlConnection(fixture.Connection);
        await restoreConnection.OpenAsync();
        await using var restore = new NpgsqlCommand("UPDATE users SET is_active=true WHERE id=@account", restoreConnection);
        restore.Parameters.AddWithValue("account", account);
        await restore.ExecuteNonQueryAsync();
    }

    private async Task<HttpClient> Login(string email)
    {
        var client = fixture.Capture.Factory.CreateClient();
        var result = await client.PostAsJsonAsync("/api/v1/auth/login", new { email, password = WorkflowTestUsers.Password });
        result.EnsureSuccessStatusCode();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", (await result.Content.ReadFromJsonAsync<LoginResult>())!.AccessToken);
        return client;
    }
    private static async Task<Guid> Create(HttpClient client, string label)
    {
        var result = await client.PostAsJsonAsync("/api/v1/capture/residents", new ResidentInput(Compact24SampleSeed.Id(40), label, ResidentType.CoOccupant, $"capture-{Guid.NewGuid():N}@example.invalid"));
        result.EnsureSuccessStatusCode(); return (await result.Content.ReadFromJsonAsync<IdResult>())!.Id;
    }
}
