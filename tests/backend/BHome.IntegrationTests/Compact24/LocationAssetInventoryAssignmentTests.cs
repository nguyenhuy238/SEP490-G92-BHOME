using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using BHome.Application.Contracts;
using BHome.Application.IncidentMaintenance;
using BHome.Application.IdentityAccess;
using BHome.Application.Locations;
using BHome.Application.PropertyManagement;
using BHome.Application.StaffOperations;
using BHome.Application.Operations;
using BHome.Application.Storage;
using BHome.Domain.Billing;
using BHome.Domain.PropertyManagement;
using BHome.Domain.StaffOperations;
using BHome.Domain.TenantContracts;
using BHome.Infrastructure.Persistence.Compact24;
using BHome.Infrastructure.IdentityAccess;
using BHome.Infrastructure.Persistence;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Hosting;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace BHome.IntegrationTests.Compact24;

[Trait("Category", "CompactPostgres")]
public sealed class LocationAssetInventoryAssignmentTests(Compact24Fixture fixture) : IClassFixture<Compact24Fixture>
{
    private const string Password = "Synthetic!LocationAssets-493";
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private static DateOnly Today => DateOnly.FromDateTime(
        TimeZoneInfo.ConvertTimeBySystemTimeZoneId(DateTimeOffset.UtcNow, "Asia/Ho_Chi_Minh").DateTime);

    private static Guid SetupKey(string value) =>
        new(SHA256.HashData(Encoding.UTF8.GetBytes(value)).AsSpan(0, 16));

    private static async Task SaveRoomTemplateAsync(ISetupWorkspaceStore store, Guid locationId,
        Guid roomId, Guid ownerId, Guid templateId, AssetTemplateItem[] items)
    {
        await store.SaveAsync(templateId, locationId, "AssetTemplate", "Published",
            new AssetTemplateWrite(locationId, "Synthetic room asset template", items,
                Scoped: true, ScopeRoomId: roomId), 0, ownerId, default);
        await store.SaveAsync(SetupKey($"asset-template-assignment:{roomId}"), locationId,
            "AssetTemplateAssignment", "Assigned", new AssetTemplateAssignment(templateId),
            0, ownerId, default);
    }

    private async Task<User> User(string role)
    {
        await using var scope = fixture.Factory!.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
        // Compact24 enforces a single Owner per tenant database. Both test methods
        // share one disposable class fixture, so reuse its synthetic Owner.
        if (role == "Owner")
        {
            var existing = await db.Users.AsNoTracking()
                .FirstOrDefaultAsync(user => EF.Property<string[]>(user, "roles").Contains("Owner"));
            if (existing is not null) return existing;
        }
        var id = Guid.NewGuid();
        var user = new User
        {
            Id = id,
            UserName = id.ToString(),
            NormalizedUserName = id.ToString().ToUpperInvariant(),
            Email = $"{id:N}@example.invalid",
            NormalizedEmail = $"{id:N}@example.invalid".ToUpperInvariant(),
            SecurityStamp = Guid.NewGuid().ToString(),
            ConcurrencyStamp = Guid.NewGuid().ToString(),
            LockoutEnabled = true
        };
        user.PasswordHash = scope.ServiceProvider.GetRequiredService<IPasswordHasher<User>>()
            .HashPassword(user, Password);
        db.Users.Add(user);
        db.Entry(user).Property("roles").CurrentValue = new[] { role };
        await db.SaveChangesAsync();
        if (role == "Staff")
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                INSERT INTO staff_employments(id,staff_user_id,start_date,status)
                VALUES ({Guid.NewGuid()},{user.Id},{new DateOnly(2020, 1, 1)},'Active')
                """);
        return user;
    }

    private async Task<Guid> Location()
    {
        await using var scope = fixture.Factory!.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
        var id = Guid.NewGuid();
        await db.Database.ExecuteSqlInterpolatedAsync($"INSERT INTO locations(id,name,address) VALUES ({id},{"Synthetic assets " + id},'Synthetic address')");
        return id;
    }

    private async Task<HttpClient> Client(User account)
    {
        var client = fixture.Factory!.CreateClient();
        var response = await client.PostAsJsonAsync("/api/v1/auth/login", new { email = account.Email, password = Password });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer",
            (await response.Content.ReadFromJsonAsync<LoginResult>())!.AccessToken);
        return client;
    }

    private static async Task<HttpClient> Login(HttpClient client, User account)
    {
        var response = await client.PostAsJsonAsync("/api/v1/auth/login", new { email = account.Email, password = Password });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer",
            (await response.Content.ReadFromJsonAsync<LoginResult>())!.AccessToken);
        return client;
    }

    private static async Task<HttpResponseMessage> Action(HttpClient client, string route, object body, Guid? key = null)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, route) { Content = JsonContent.Create(body) };
        request.Headers.Add("Idempotency-Key", (key ?? Guid.NewGuid()).ToString());
        return await client.SendAsync(request);
    }
    private static async Task<Guid> SubmitIncident(HttpClient client, Guid locationId, Guid roomId, Guid assetId, string description)
    {
        using var form = new MultipartFormDataContent();
        form.Add(new StringContent(locationId.ToString()), "locationId");
        form.Add(new StringContent(roomId.ToString()), "roomId");
        form.Add(new StringContent(assetId.ToString()), "assetId");
        form.Add(new StringContent("Normal"), "severity");
        form.Add(new StringContent(description), "description");
        using var request = new HttpRequestMessage(HttpMethod.Post, "/api/v1/incidents") { Content = form };
        request.Headers.Add("Idempotency-Key", Guid.NewGuid().ToString());
        using var response = await client.SendAsync(request);
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<IncidentCommandResult>())!.IncidentId!.Value;
    }
    private static async Task ResolveIncident(HttpClient owner, Guid incidentId, string reason)
    {
        var report = (await owner.GetFromJsonAsync<IncidentView>($"/api/v1/incidents/{incidentId}"))!;
        using var response = await Action(owner, $"/api/v1/incidents/{incidentId}/resolve",
            new IncidentDecision(report.Version, reason));
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
    }
    private static async Task<LocationAssetInventoryView> PutInventoryItem(HttpClient client, string route,
        Guid itemId, LocationAssetInventoryItemWrite input, Guid key)
    {
        using var request = new HttpRequestMessage(HttpMethod.Put,
            route + "/location-asset-inventory/items/" + itemId)
        { Content = JsonContent.Create(input) };
        request.Headers.Add("Idempotency-Key", key.ToString());
        using var response = await client.SendAsync(request);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<LocationAssetInventoryView>())!;
    }
    private static async Task<LocationAssetInventoryView> Check(HttpClient client, string route, Guid itemId,
        int version, Guid? key = null)
    {
        using var change = new HttpRequestMessage(HttpMethod.Put, route + "/location-asset-inventory/items/" + itemId)
        { Content = JsonContent.Create(new LocationAssetInventoryItemWrite(version, true, "Đã kiểm tra thực tế")) };
        change.Headers.Add("Idempotency-Key", (key ?? Guid.NewGuid()).ToString());
        using var response = await client.SendAsync(change);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<LocationAssetInventoryView>())!;
    }

    [CompactPostgresFact]
    public async Task EffectiveAssignmentCreatesOneScopedTaskWithInheritedTenantHandoverAndStaffBlockers()
    {
        var owner = await User("Owner");
        var staff = await User("Staff");
        var otherStaff = await User("Staff");
        var tenant = await User("Tenant");
        var location = await Location();
        var differentLocation = await Location();
        Guid roomId, assetId, commonAssetId;
        await using (var scope = fixture.Factory!.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
            var room = new Room { LocationId = location, RoomNumber = "Synthetic-101", Status = RoomStatus.Occupied };
            db.Add(room);
            await db.SaveChangesAsync();
            roomId = room.Id;
            var asset = new Asset { LocationId = location, RoomId = roomId, Name = "Synthetic bed", Category = "Furniture", Status = AssetStatus.Active };
            db.Add(asset);
            await db.SaveChangesAsync();
            assetId = asset.Id;
            var commonAsset = new Asset
            {
                LocationId = location,
                RoomId = null,
                CommonArea = "Sảnh",
                Name = "Synthetic common fire extinguisher",
                Category = "Safety",
                Status = AssetStatus.Active
            };
            db.Add(commonAsset);
            await db.SaveChangesAsync();
            commonAssetId = commonAsset.Id;
            var resident = new Resident
            {
                RoomId = roomId,
                OwnerUserId = owner.Id,
                TenantUserId = tenant.Id,
                DisplayLabel = "Synthetic Resident",
                VerificationStatus = IdentityVerificationStatus.Verified
            };
            db.Add(resident);
            await db.SaveChangesAsync();
            var contract = new Contract
            {
                RoomId = roomId,
                OwnerSignerId = owner.Id,
                TenantUserId = tenant.Id,
                RepresentativeResidentId = resident.Id,
                Kind = ContractKind.Main,
                Status = ContractStatus.Active,
                StartDate = Today.AddDays(-3),
                EndDate = Today.AddMonths(3),
                Terms = "Synthetic terms",
                ActivatedAt = DateTimeOffset.UtcNow,
                ActivatedByUserId = owner.Id
            };
            db.Add(contract);
            await db.SaveChangesAsync();
            var readings = new Dictionary<UtilityType, MeterReading>();
            foreach (var utility in new[] { UtilityType.Electricity, UtilityType.Water })
            {
                var meter = new Meter
                {
                    RoomId = roomId,
                    Code = "SYNT-HANDOVER-" + utility,
                    UtilityType = utility,
                    InstalledOn = Today.AddDays(-10)
                };
                db.Add(meter);
                await db.SaveChangesAsync();
                var capture = new OperationalTask
                {
                    RequiredLocationId = location,
                    MeterId = meter.Id,
                    Kind = OperationalTaskKind.MeterReading,
                    ReadingDate = Today.AddDays(-3),
                    Purpose = ReadingPurpose.Initial,
                    MeterStatus = MeterTaskStatus.Completed,
                    CompletedAt = DateTimeOffset.UtcNow
                };
                db.Add(capture);
                await db.SaveChangesAsync();
                var image = new byte[] { 137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0 };
                var evidence = new MeterEvidence
                {
                    TaskId = capture.Id,
                    UploadedByUserId = staff.Id,
                    ContentType = "image/png",
                    Length = image.Length,
                    ObjectKey = $"synthetic/{Guid.NewGuid():N}.png",
                    ImageHash = Convert.ToHexString(SHA256.HashData(image)),
                    IsUploaded = true,
                    IsLinked = true
                };
                // The disposable fixture only needs the confirmed reading FK and JSON
                // metadata. No image download or MinIO behavior is part of this test.
                db.Add(evidence);
                await db.SaveChangesAsync();
                var reading = new MeterReading
                {
                    MeterId = meter.Id,
                    TaskId = capture.Id,
                    EvidenceId = evidence.Id,
                    ConfirmedByUserId = staff.Id,
                    ConfirmedAt = DateTimeOffset.UtcNow,
                    ConfirmedValue = 100
                };
                db.Add(reading);
                await db.SaveChangesAsync();
                readings.Add(utility, reading);
            }
            var roomRequirementId = Guid.NewGuid();
            var snapshot = new BHome.Application.Contracts.HandoverSnapshot(Today.AddDays(-3), "Synthetic-101",
                "Tốt", "Đã bàn giao", "", [new BHome.Application.Contracts.HandoverAsset(
                    roomRequirementId, "Synthetic bed", "Tốt", "Tốt",
                    ConfigurationItemId: roomRequirementId, ConfiguredQuantity: 1, TrackingMode: "BulkQuantity",
                    PhysicalAssets: [new BHome.Application.Contracts.HandoverPhysicalAsset(
                        assetId, asset.Version, 1, asset.Condition.ToString(), asset.Status.ToString())],
                    OwnerChecked: true, ObservedQuantity: 1, HandedOverQuantity: 1,
                    GoodQuantity: 1, WornQuantity: 0, DamagedQuantity: 0, MissingQuantity: 0, Checked: true)],
                null!, null!, [], NoAssetsConfirmed: false);
            db.Add(new ContractHandover
            {
                ContractId = contract.Id,
                Status = ContractHandoverStatus.Confirmed,
                Version = 2,
                TenantConfirmedVersion = 2,
                ElectricityReadingId = readings[UtilityType.Electricity].Id,
                WaterReadingId = readings[UtilityType.Water].Id,
                TenantConfirmedBy = tenant.Id,
                StaffConfirmedBy = staff.Id,
                TenantConfirmedAt = DateTimeOffset.UtcNow,
                StaffConfirmedAt = DateTimeOffset.UtcNow,
                Snapshot = JsonSerializer.Serialize(snapshot)
            });
            await db.SaveChangesAsync();
            var store = scope.ServiceProvider.GetRequiredService<ISetupWorkspaceStore>();
            var roomExpected = new[]
            {
                new AssetTemplateItem(roomRequirementId, "Synthetic bed", "Furniture", "BulkQuantity", 1),
                new AssetTemplateItem(Guid.NewGuid(), "Missing synthetic desk", "Furniture", "BulkQuantity", 1)
            };
            var templateId = Guid.NewGuid();
            await SaveRoomTemplateAsync(store, location, roomId, owner.Id, templateId, roomExpected);
            var desiredDocument = await store.SaveAsync(Guid.NewGuid(), location, "DesiredAssets", "PendingVerification",
                new DesiredAssets(templateId, 1, roomId, roomExpected, "PendingVerification"), 0, owner.Id, default);
            await store.SaveAsync(SetupKey($"owner-attestation:{roomId:N}:{templateId:N}:{roomExpected[0].Id:N}:{assetId:N}"), location, "AssetVerification", "Verified",
                new
                {
                    roomId,
                    templateId,
                    itemId = roomExpected[0].Id,
                    assetId,
                    quantity = 1,
                    source = "OwnerAttestation"
                }, 0, owner.Id, default);
            await store.SaveAsync(SetupKey($"room-inventory-checklist:{roomId:N}"), location, "RoomInventoryChecklistReview", "PartiallyChecked",
                new
                {
                    roomId,
                    desiredId = desiredDocument.Id,
                    desiredVersion = desiredDocument.Version,
                    baseline = "synthetic-reviewed",
                    state = "PartiallyChecked",
                    requestId = Guid.NewGuid(),
                    items = new[] { new { itemId = roomExpected[0].Id, @checked = true, evidenceIds = Array.Empty<Guid>() },
                        new { itemId = roomExpected[1].Id, @checked = false, evidenceIds = Array.Empty<Guid>() } },
                    unlinkedAssetIds = Array.Empty<Guid>()
                }, 0, owner.Id, default);
            var commonRequirement = new SetupCommonAssetRequirement(Guid.NewGuid(), "Synthetic common fire extinguisher",
                "Safety", "BulkQuantity", 1, "Sảnh");
            await store.SaveAsync(Guid.NewGuid(), location, "CommonAssetRequirements", "Configured",
                new CommonAssetRequirementsWrite([commonRequirement]), 0, owner.Id, default);
            var fingerprint = Convert.ToHexString(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(new
            {
                commonRequirement.Id,
                commonRequirement.Name,
                commonRequirement.Category,
                commonRequirement.CommonArea,
                commonRequirement.Quantity,
                commonRequirement.Unit
            }, new JsonSerializerOptions(JsonSerializerDefaults.Web))));
            await store.SaveAsync(Guid.NewGuid(), location, "CommonAssetInventoryVerification", "Verified",
                new
                {
                    itemId = commonRequirement.Id,
                    assetId = (Guid?)commonAssetId,
                    fingerprint,
                    evidenceIds = Array.Empty<Guid>(),
                    requestId = Guid.NewGuid()
                }, 0, owner.Id, default);
        }
        await using (var scope = fixture.Factory!.Services.CreateAsyncScope())
        {
            var assignments = scope.ServiceProvider.GetRequiredService<ILocationAssignments>();
            Assert.Equal(CreateAssignmentStatus.Created, (await assignments.CreateAssignmentAsync(
                owner.Id, location, staff.Id, Today, Today.AddDays(15), default)).Status);
            Assert.Equal(CreateAssignmentStatus.Created, (await assignments.CreateAssignmentAsync(
                owner.Id, differentLocation, otherStaff.Id, Today, Today.AddDays(15), default)).Status);
        }

        Guid taskId;
        await using (var scope = fixture.Factory!.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
            var tasks = await db.Set<OperationalTask>().AsNoTracking().Where(t => t.RequiredLocationId == location &&
                t.Kind == OperationalTaskKind.LocationAssetHandover).ToArrayAsync();
            taskId = Assert.Single(tasks).Id;
            Assert.Equal(staff.Id, tasks[0].AssignedStaffUserId);
            Assert.Single(await db.Set<OperationalTaskNotification>().Where(n => n.TaskId == taskId && n.RecipientUserId == staff.Id).ToArrayAsync());
        }

        using var ownerClient = await Client(owner);
        using var staffClient = await Client(staff);
        using var stranger = await Client(otherStaff);
        var route = $"/api/v1/operational-tasks/{taskId}";
        Assert.Equal(HttpStatusCode.NotFound, (await stranger.GetAsync(route + "/location-asset-inventory")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await ownerClient.GetAsync(route + "/location-asset-inventory")).StatusCode);
        var inventory = (await staffClient.GetFromJsonAsync<LocationAssetInventoryView>(route + "/location-asset-inventory"))!;
        Assert.Equal(2, inventory.TotalCount); // Owner-confirmed bed and common asset; missing configured desk omitted.
        var inherited = Assert.Single(inventory.Items, item => item.AssetId == assetId);
        Assert.True(inherited.Checked && inherited.Inherited && inherited.SourceHandoverContractId.HasValue);
        Assert.Equal(1, inventory.CheckedCount);
        Assert.Contains("Synthetic-101", inventory.PendingOwnerRooms!);
        Assert.False(inventory.PendingOwnerCommonAssets);
        Assert.DoesNotContain(inventory.Items, item => item.Name == "Missing synthetic desk");
        var common = Assert.Single(inventory.Items, item => item.CommonArea == "Sảnh");
        Assert.Equal("Synthetic common fire extinguisher", common.Name);
        Assert.Equal(commonAssetId, common.AssetId);
        var preview = (await ownerClient.GetFromJsonAsync<LocationAssetInventoryReconcilePreview>(
            route + "/location-asset-inventory/reconcile-preview"))!;
        Assert.True(preview.CanApply);
        Assert.Equal(2, preview.OwnerConfirmedCount);
        var started = await Action(staffClient, route + "/start", new { version = inventory.Version });
        Assert.Equal(HttpStatusCode.OK, started.StatusCode);
        var task = (await started.Content.ReadFromJsonAsync<TaskView>())!;
        // Emulate a pre-fix in-progress assignment with one extra configured-only
        // group. The explicit Owner reconcile must remove only this untouched item.
        await using (var scope = fixture.Factory!.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
            var tracked = await db.Set<OperationalTask>().SingleAsync(entry => entry.Id == taskId);
            var previous = JsonSerializer.Deserialize<LocationAssetInventorySnapshot>(tracked.LocationAssetInventoryJson)!;
            tracked.LocationAssetInventoryJson = JsonSerializer.Serialize(previous with
            {
                Items = [.. previous.Items, new LocationAssetInventoryItem(Guid.NewGuid(), roomId,
                    "Synthetic-101", null, "Legacy-only configured asset", 1, null)]
            });
            await db.SaveChangesAsync();
        }
        var oldPreview = (await ownerClient.GetFromJsonAsync<LocationAssetInventoryReconcilePreview>(
            route + "/location-asset-inventory/reconcile-preview"))!;
        Assert.True(oldPreview.CanApply);
        Assert.Equal(3, oldPreview.CurrentCount);
        Assert.Equal(2, oldPreview.OwnerConfirmedCount);
        Assert.Equal(1, oldPreview.RemovedCount);
        using (var reconciledResponse = await Action(ownerClient, route + "/location-asset-inventory/reconcile",
            new { version = task.Version, confirmed = true }))
        {
            Assert.Equal(HttpStatusCode.OK, reconciledResponse.StatusCode);
            var reconciled = (await reconciledResponse.Content.ReadFromJsonAsync<LocationAssetInventoryView>())!;
            Assert.Equal(2, reconciled.TotalCount);
            Assert.DoesNotContain(reconciled.Items, item => item.Name == "Legacy-only configured asset");
            Assert.Contains("Synthetic-101", reconciled.PendingOwnerRooms!);
        }
        task = (await staffClient.GetFromJsonAsync<TaskView>(route))!;
        using (var scope = fixture.Factory!.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
            Assert.Contains(await db.Set<OperationalTaskHistory>().AsNoTracking().Where(h => h.TaskId == taskId).ToArrayAsync(),
                h => h.Action == "location_asset_inventory_owner_reconciled");
        }
        Assert.Equal(HttpStatusCode.Conflict, (await Action(staffClient, route + "/submit", new { version = task.Version, note = "Kiểm kê" })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Action(staffClient, route + "/blockers", new { version = task.Version, note = "Đang chờ kiểm tra khu vực chung" })).StatusCode);
        task = (await staffClient.GetFromJsonAsync<TaskView>(route))!;
        var firstCheckKey = Guid.NewGuid();
        var quickRoute = route + "/location-asset-inventory/quick-confirm";
        Assert.Equal(HttpStatusCode.NotFound, (await Action(stranger, quickRoute,
            new { version = task.Version, confirmed = true })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await Action(staffClient, quickRoute,
            new { version = task.Version, confirmed = false })).StatusCode);
        // The inherited item is immutable and a room still pending Owner confirmation
        // must not be quick-confirmed. The no-op does not advance the task version.
        using var pendingQuick = await Action(staffClient, quickRoute,
            new { version = task.Version, confirmed = true, roomId });
        Assert.Equal(HttpStatusCode.OK, pendingQuick.StatusCode);
        var pendingView = (await pendingQuick.Content.ReadFromJsonAsync<LocationAssetInventoryView>())!;
        Assert.Equal(task.Version, pendingView.Version);
        Assert.Equal(1, pendingView.CheckedCount);
        var firstView = await Check(staffClient, route, common.Id, task.Version, firstCheckKey);
        var replay = await Check(staffClient, route, common.Id, task.Version, firstCheckKey);
        Assert.Equal(firstView.Version, replay.Version);
        var checkedView = firstView;
        Assert.Equal(checkedView.TotalCount, checkedView.CheckedCount);
        // The second configured room asset has NOT been verified by Owner.
        // Staff cannot submit an apparently complete whole-location handover yet.
        using var blocked = await Action(staffClient, route + "/submit", new { version = checkedView.Version, note = "Đã hoàn thành kiểm kê" });
        Assert.Equal(HttpStatusCode.Conflict, blocked.StatusCode);
        Assert.Equal("InProgress", (await ownerClient.GetFromJsonAsync<TaskView>(route))!.Status);

        // Owner confirms the remaining configured group after Staff has already checked
        // every available item. The live task must receive it in the same transaction.
        var reviewRoute = $"/api/v1/locations/{location}/room-inventory-review";
        var ownerReview = (await ownerClient.GetFromJsonAsync<RoomInventoryReviewView>(reviewRoute))!;
        var roomReview = Assert.Single(ownerReview.Rooms);
        var confirmation = new RoomInventoryReviewConfirm(Guid.NewGuid(),
            [new RoomInventoryReviewInputRoom(roomId, roomReview.DesiredId, roomReview.DesiredVersion,
                roomReview.StateToken, roomReview.Items.Select(item =>
                    new RoomInventoryReviewInputItem(item.Id, true, [])).ToArray())], true);
        using var confirmedResponse = await ownerClient.PostAsJsonAsync(reviewRoute + "/confirm", confirmation);
        Assert.True(confirmedResponse.IsSuccessStatusCode, await confirmedResponse.Content.ReadAsStringAsync());
        var confirmedRoom = Assert.Single((await confirmedResponse.Content.ReadFromJsonAsync<RoomInventoryReviewView>())!.Rooms);
        Assert.Equal("Matched", confirmedRoom.State);
        Assert.Equal(2, confirmedRoom.CheckedCount);
        var synced = (await staffClient.GetFromJsonAsync<LocationAssetInventoryView>(route + "/location-asset-inventory"))!;
        Assert.Equal("InProgress", synced.Status);
        Assert.Equal(3, synced.TotalCount);
        Assert.Equal(2, synced.CheckedCount);
        Assert.Empty(synced.PendingOwnerRooms!);
        Assert.True(synced.Version > checkedView.Version);
        Assert.Equal(HttpStatusCode.OK, (await ownerClient.PostAsJsonAsync(reviewRoute + "/confirm", confirmation)).StatusCode);
        Assert.Equal(synced.Version,
            (await staffClient.GetFromJsonAsync<LocationAssetInventoryView>(route + "/location-asset-inventory"))!.Version);
        var desk = Assert.Single(synced.Items, item => !item.Checked);
        Assert.Equal("Missing synthetic desk", desk.Name);
        var batchKey = Guid.NewGuid();
        var batch = new { version = synced.Version, confirmed = true, roomId };
        Assert.Equal(HttpStatusCode.Conflict, (await Action(staffClient, quickRoute,
            new { version = checkedView.Version, confirmed = true, roomId })).StatusCode);
        using var quick = await Action(staffClient, quickRoute, batch, batchKey);
        Assert.Equal(HttpStatusCode.OK, quick.StatusCode);
        var completed = (await quick.Content.ReadFromJsonAsync<LocationAssetInventoryView>())!;
        Assert.Equal("PendingVerification", completed.Status);
        Assert.Equal(completed.TotalCount, completed.CheckedCount);
        Assert.Equal(desk.Quantity, Assert.Single(completed.Items, item => item.Id == desk.Id).VerifiedQuantity);
        Assert.Equal(inherited, Assert.Single(completed.Items, item => item.Id == inherited.Id));
        using var batchReplay = await Action(staffClient, quickRoute, batch, batchKey);
        Assert.Equal(HttpStatusCode.OK, batchReplay.StatusCode);
        Assert.Equal(completed.Version, (await batchReplay.Content.ReadFromJsonAsync<LocationAssetInventoryView>())!.Version);
        Assert.Equal(HttpStatusCode.Conflict, (await Action(staffClient, quickRoute,
            new { version = completed.Version, confirmed = true })).StatusCode);
    }

    [CompactPostgresFact]
    public async Task ConfirmedTenantHandoverBaselineCannotBeRewrittenAfterReplacementAssetInventoryIsSubmitted()
    {
        var owner = await User("Owner");
        var staff = await User("Staff");
        var tenant = await User("Tenant");
        var location = await Location();
        Guid roomId, requirementId, previousAssetId, currentAssetId, contractId;
        BHome.Application.Contracts.HandoverSnapshot tenantSnapshot;
        await using (var scope = fixture.Factory!.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
            var room = new Room { LocationId = location, RoomNumber = "Synthetic-102", Status = RoomStatus.Occupied };
            db.Add(room);
            await db.SaveChangesAsync();
            roomId = room.Id;

            var previousAsset = new Asset
            {
                LocationId = location,
                RoomId = roomId,
                Name = "Synthetic bed",
                Category = "Furniture",
                Status = AssetStatus.Retired
            };
            var currentAsset = new Asset
            {
                LocationId = location,
                RoomId = roomId,
                Name = "Synthetic bed",
                Category = "Furniture",
                Status = AssetStatus.Active
            };
            db.AddRange(previousAsset, currentAsset);
            await db.SaveChangesAsync();
            previousAssetId = previousAsset.Id;
            currentAssetId = currentAsset.Id;

            var resident = new Resident
            {
                RoomId = roomId,
                OwnerUserId = owner.Id,
                TenantUserId = tenant.Id,
                DisplayLabel = "Synthetic Resident",
                VerificationStatus = IdentityVerificationStatus.Verified
            };
            db.Add(resident);
            await db.SaveChangesAsync();
            var contract = new Contract
            {
                RoomId = roomId,
                OwnerSignerId = owner.Id,
                TenantUserId = tenant.Id,
                RepresentativeResidentId = resident.Id,
                Kind = ContractKind.Main,
                Status = ContractStatus.Active,
                StartDate = Today.AddDays(-3),
                EndDate = Today.AddMonths(3),
                Terms = "Synthetic terms",
                ActivatedAt = DateTimeOffset.UtcNow,
                ActivatedByUserId = owner.Id
            };
            db.Add(contract);
            await db.SaveChangesAsync();
            contractId = contract.Id;

            var readings = new Dictionary<UtilityType, MeterReading>();
            foreach (var utility in new[] { UtilityType.Electricity, UtilityType.Water })
            {
                var meter = new Meter
                {
                    RoomId = roomId,
                    Code = $"SYNRPL-{Guid.NewGuid():N}-{utility}",
                    UtilityType = utility,
                    InstalledOn = Today.AddDays(-10)
                };
                db.Add(meter);
                await db.SaveChangesAsync();
                var capture = new OperationalTask
                {
                    RequiredLocationId = location,
                    MeterId = meter.Id,
                    Kind = OperationalTaskKind.MeterReading,
                    ReadingDate = Today.AddDays(-3),
                    Purpose = ReadingPurpose.Initial,
                    MeterStatus = MeterTaskStatus.Completed,
                    CompletedAt = DateTimeOffset.UtcNow
                };
                db.Add(capture);
                await db.SaveChangesAsync();
                var image = new byte[] { 137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0 };
                var evidence = new MeterEvidence
                {
                    TaskId = capture.Id,
                    UploadedByUserId = staff.Id,
                    ContentType = "image/png",
                    Length = image.Length,
                    ObjectKey = $"synthetic/{Guid.NewGuid():N}.png",
                    ImageHash = Convert.ToHexString(SHA256.HashData(image)),
                    IsUploaded = true,
                    IsLinked = true
                };
                db.Add(evidence);
                await db.SaveChangesAsync();
                var reading = new MeterReading
                {
                    MeterId = meter.Id,
                    TaskId = capture.Id,
                    EvidenceId = evidence.Id,
                    ConfirmedByUserId = staff.Id,
                    ConfirmedAt = DateTimeOffset.UtcNow,
                    ConfirmedValue = 100
                };
                db.Add(reading);
                await db.SaveChangesAsync();
                readings.Add(utility, reading);
            }

            requirementId = Guid.NewGuid();
            tenantSnapshot = new BHome.Application.Contracts.HandoverSnapshot(
                Today.AddDays(-3), room.RoomNumber, "Tốt", "Đã bàn giao", "",
                [new BHome.Application.Contracts.HandoverAsset(requirementId, "Synthetic bed", "Tốt", "Tốt",
                    ConfigurationItemId: requirementId, ConfiguredQuantity: 1, TrackingMode: "BulkQuantity",
                    PhysicalAssets: [new BHome.Application.Contracts.HandoverPhysicalAsset(
                        previousAssetId, previousAsset.Version, 1, "Tốt", "Active")],
                    OwnerChecked: true, ObservedQuantity: 1, HandedOverQuantity: 1,
                    GoodQuantity: 1, WornQuantity: 0, DamagedQuantity: 0, MissingQuantity: 0, Checked: true)],
                null!, null!, [], NoAssetsConfirmed: false);
            db.Add(new ContractHandover
            {
                ContractId = contract.Id,
                Status = ContractHandoverStatus.Confirmed,
                Version = 2,
                TenantConfirmedVersion = 2,
                ElectricityReadingId = readings[UtilityType.Electricity].Id,
                WaterReadingId = readings[UtilityType.Water].Id,
                TenantConfirmedBy = tenant.Id,
                StaffConfirmedBy = staff.Id,
                TenantConfirmedAt = DateTimeOffset.UtcNow,
                StaffConfirmedAt = DateTimeOffset.UtcNow,
                Snapshot = JsonSerializer.Serialize(tenantSnapshot)
            });
            await db.SaveChangesAsync();

            var store = scope.ServiceProvider.GetRequiredService<ISetupWorkspaceStore>();
            var roomItems = new[]
            {
                new AssetTemplateItem(requirementId, "Synthetic bed", "Furniture", "BulkQuantity", 1)
            };
            var templateId = Guid.NewGuid();
            await SaveRoomTemplateAsync(store, location, roomId, owner.Id, templateId, roomItems);
            var desired = await store.SaveAsync(Guid.NewGuid(), location, "DesiredAssets", "PendingVerification",
                new DesiredAssets(templateId, 1, roomId, roomItems, "PendingVerification"), 0, owner.Id, default);
            await store.SaveAsync(Guid.NewGuid(), location, "AssetVerification", "Verified", new
            {
                roomId,
                templateId,
                itemId = requirementId,
                assetId = currentAssetId,
                quantity = 1,
                source = "OwnerAttestation"
            }, 0, owner.Id, default);
            await store.SaveAsync(Guid.NewGuid(), location, "RoomInventoryChecklistReview", "Matched", new
            {
                roomId,
                desiredId = desired.Id,
                desiredVersion = desired.Version,
                baseline = "synthetic-replacement-owner-baseline",
                state = "Matched",
                requestId = Guid.NewGuid(),
                items = new[] { new { itemId = requirementId, @checked = true, evidenceIds = Array.Empty<Guid>() } },
                unlinkedAssetIds = Array.Empty<Guid>()
            }, 0, owner.Id, default);

            var assignments = scope.ServiceProvider.GetRequiredService<ILocationAssignments>();
            Assert.Equal(CreateAssignmentStatus.Created, (await assignments.CreateAssignmentAsync(
                owner.Id, location, staff.Id, Today, Today.AddDays(15), default)).Status);
        }

        Guid taskId;
        await using (var scope = fixture.Factory!.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
            taskId = await db.Set<OperationalTask>().AsNoTracking()
                .Where(task => task.RequiredLocationId == location && task.Kind == OperationalTaskKind.LocationAssetHandover)
                .Select(task => task.Id).SingleAsync();
        }
        using var staffClient = await Client(staff);
        var route = $"/api/v1/operational-tasks/{taskId}";
        var inventory = (await staffClient.GetFromJsonAsync<LocationAssetInventoryView>(
            route + "/location-asset-inventory"))!;
        var replacement = Assert.Single(inventory.Items);
        Assert.Equal(currentAssetId, replacement.AssetId);
        Assert.NotEqual(previousAssetId, replacement.AssetId);
        Assert.False(replacement.Checked);
        Assert.False(replacement.Inherited);
        Assert.Null(replacement.SourceHandoverContractId);

        var started = await Action(staffClient, route + "/start", new { version = inventory.Version });
        Assert.Equal(HttpStatusCode.OK, started.StatusCode);
        var task = (await started.Content.ReadFromJsonAsync<TaskView>())!;
        var checkedInventory = await Check(staffClient, route, replacement.Id, task.Version);
        Assert.Equal("PendingVerification", checkedInventory.Status);
        var submitted = await Action(staffClient, route + "/submit", new
        {
            version = checkedInventory.Version,
            note = "Staff đã trực tiếp kiểm tra tài sản thay thế."
        });
        Assert.Equal(HttpStatusCode.OK, submitted.StatusCode);
        Assert.Equal("PendingVerification", (await submitted.Content.ReadFromJsonAsync<TaskView>())!.Status);
        Assert.Equal(checkedInventory.Version, (await staffClient.GetFromJsonAsync<TaskView>(route))!.Version);

        // A confirmed Tenant handover is an immutable historical baseline. A later
        // replacement asset must be recorded as a separate asset-change event, not by
        // rewriting the original signed snapshot after the Staff checklist is submitted.
        await using (var scope = fixture.Factory!.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
            var handover = await db.Set<ContractHandover>().SingleAsync(item => item.ContractId == contractId);
            var changedSnapshot = tenantSnapshot with
            {
                Assets = tenantSnapshot.Assets.Select(group => group with
                {
                    PhysicalAssets = [new BHome.Application.Contracts.HandoverPhysicalAsset(
                        currentAssetId, 1, 1, "Tốt", "Active")]
                }).ToArray()
            };
            handover.Snapshot = JsonSerializer.Serialize(changedSnapshot);
            await Assert.ThrowsAsync<DbUpdateException>(() => db.SaveChangesAsync());
            await db.Entry(handover).ReloadAsync();
            var persisted = JsonSerializer.Deserialize<BHome.Application.Contracts.HandoverSnapshot>(handover.Snapshot)!;
            Assert.Equal(previousAssetId, Assert.Single(persisted.Assets).PhysicalAssets!.Single().Id);
        }
    }

    [CompactPostgresFact]
    public async Task OnlyExplicitOwnerConfirmedEmptyRoomsBecomeChecklistItems()
    {
        var owner = await User("Owner");
        var staff = await User("Staff");
        var location = await Location();
        Guid emptyRoomId;
        await using (var scope = fixture.Factory!.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
            var empty = new Room { LocationId = location, RoomNumber = "Empty-confirmed" };
            var unreviewed = new Room { LocationId = location, RoomNumber = "Not-owner-reviewed" };
            db.AddRange(empty, unreviewed);
            await db.SaveChangesAsync();
            emptyRoomId = empty.Id;
            var baseline = Convert.ToHexString(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(new
            {
                Id = empty.Id,
                assignment = (object?)null,
                desired = (object?)null
            }, new JsonSerializerOptions(JsonSerializerDefaults.Web))));
            var store = scope.ServiceProvider.GetRequiredService<ISetupWorkspaceStore>();
            await store.SaveAsync(Guid.NewGuid(), location, "RoomNoAssets", "Confirmed",
                new { roomId = empty.Id, baseline, reason = "Owner đã xác nhận phòng trống" },
                0, owner.Id, default);
        }
        await using (var scope = fixture.Factory!.Services.CreateAsyncScope())
        {
            var assignments = scope.ServiceProvider.GetRequiredService<ILocationAssignments>();
            Assert.Equal(CreateAssignmentStatus.Created, (await assignments.CreateAssignmentAsync(owner.Id,
                location, staff.Id, Today, Today.AddDays(7), default)).Status);
        }
        using var staffClient = await Client(staff);
        var task = (await staffClient.GetFromJsonAsync<TaskPage<TaskView>>(
            $"/api/v1/operational-tasks?locationId={location}&page=1&pageSize=20"))!;
        var taskId = Assert.Single(task.Items, item => item.Kind == "LocationAssetHandover").Id;
        var view = (await staffClient.GetFromJsonAsync<LocationAssetInventoryView>(
            $"/api/v1/operational-tasks/{taskId}/location-asset-inventory"))!;
        var only = Assert.Single(view.Items);
        Assert.Equal(emptyRoomId, only.RoomId);
        Assert.Null(only.AssetId);
        Assert.Equal(0, only.Quantity);
        Assert.Contains("Not-owner-reviewed", view.PendingOwnerRooms!);
        Assert.DoesNotContain("Empty-confirmed", view.PendingOwnerRooms!);
        Assert.False(view.PendingOwnerCommonAssets);
    }

    [CompactPostgresFact]
    public async Task LegacyCompleteInventoryRecoversOnOwnerConfirmationOrAssignmentReconciliationWithoutManualSync()
    {
        var owner = await User("Owner");
        var staff = await User("Staff");
        using var ownerClient = await Client(owner);
        using var staffClient = await Client(staff);
        foreach (var confirmThroughOwner in new[] { true, false })
        {
            var location = await Location();
            var room = new Room { LocationId = location, RoomNumber = "LEGACY-COMPLETE" };
            var baseline = Convert.ToHexString(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(new
            {
                Id = room.Id,
                assignment = (object?)null,
                desired = (object?)null
            }, Json)));
            var emptyKey = SetupKey($"room-no-assets:{room.Id:N}");
            Guid taskId;
            int version;
            await using (var scope = fixture.Factory!.Services.CreateAsyncScope())
            {
                var db = scope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
                db.Add(room);
                await db.SaveChangesAsync();
                var store = scope.ServiceProvider.GetRequiredService<ISetupWorkspaceStore>();
                await store.SaveAsync(emptyKey, location, "RoomNoAssets", "Confirmed",
                    new { roomId = room.Id, baseline, reason = "Owner xác nhận không có tài sản" },
                    0, owner.Id, default);
                var created = await scope.ServiceProvider.GetRequiredService<ILocationAssignments>()
                    .CreateAssignmentAsync(owner.Id, location, staff.Id, Today, Today.AddDays(7), default);
                Assert.Equal(CreateAssignmentStatus.Created, created.Status);
                taskId = LocationAssetInventoryTaskFactory.TaskId(created.Assignment!.Id);
            }
            await using (var scope = fixture.Factory!.Services.CreateAsyncScope())
            {
                var db = scope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
                var task = await db.Set<OperationalTask>().SingleAsync(x => x.Id == taskId);
                var snapshot = JsonSerializer.Deserialize<LocationAssetInventorySnapshot>(task.LocationAssetInventoryJson)!;
                // Persist a synthetic pre-release task that Staff already checked, but
                // whose Owner scope flag was never refreshed and still waits for submit.
                task.MeterStatus = MeterTaskStatus.InProgress;
                task.LocationAssetInventoryJson = JsonSerializer.Serialize(snapshot with
                {
                    Items = snapshot.Items.Select(item => item with { Checked = true, Condition = "Intact" }).ToArray(),
                    PendingOwnerRooms = [room.RoomNumber]
                });
                task.Version++;
                version = task.Version;
                await db.SaveChangesAsync();
                // An invalidated authoritative row must not disappear or auto-submit.
                var store = scope.ServiceProvider.GetRequiredService<ISetupWorkspaceStore>();
                await store.SaveAsync(emptyKey, location, "RoomNoAssets", "Confirmed",
                    new { roomId = room.Id, baseline = "invalidated", reason = "Synthetic stale source" },
                    1, owner.Id, default);
            }
            var route = $"/api/v1/operational-tasks/{taskId}";
            await using (var scope = fixture.Factory!.Services.CreateAsyncScope())
                await scope.ServiceProvider.GetRequiredService<AssignmentReconciliationJob>()
                    .ExecuteAsync(new(Guid.NewGuid(), "legacy-conflict", "{}"), default);
            var conflict = (await staffClient.GetFromJsonAsync<LocationAssetInventoryView>(route + "/location-asset-inventory"))!;
            Assert.Equal("InProgress", conflict.Status);
            Assert.Equal(version, conflict.Version);
            Assert.True(Assert.Single(conflict.Items).Checked);
            if (confirmThroughOwner)
            {
                var preparationRoute = $"/api/v1/locations/{location}/room-inventory-review/{room.Id}";
                var preparation = (await ownerClient.GetFromJsonAsync<BHome.Application.Contracts.HandoverInventory>(
                    preparationRoute + "/handover-preparation"))!;
                using var response = await ownerClient.PostAsJsonAsync(preparationRoute + "/no-assets",
                    new RoomNoAssetsConfirmation(preparation.StateToken, "Owner xác nhận lại phòng không có tài sản"));
                Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync());
            }
            else
            {
                await using var scope = fixture.Factory!.Services.CreateAsyncScope();
                var store = scope.ServiceProvider.GetRequiredService<ISetupWorkspaceStore>();
                await store.SaveAsync(emptyKey, location, "RoomNoAssets", "Confirmed",
                    new { roomId = room.Id, baseline, reason = "Synthetic previously persisted Owner confirmation" },
                    2, owner.Id, default);
                await scope.ServiceProvider.GetRequiredService<AssignmentReconciliationJob>()
                    .ExecuteAsync(new(Guid.NewGuid(), "legacy-recovery", "{}"), default);
            }
            var completed = (await staffClient.GetFromJsonAsync<LocationAssetInventoryView>(route + "/location-asset-inventory"))!;
            Assert.Equal("PendingVerification", completed.Status);
            Assert.Empty(completed.PendingOwnerRooms!);
            Assert.Equal(version + 1, completed.Version);
            Assert.True(Assert.Single(completed.Items).Checked);
            using var legacySubmit = await Action(staffClient, route + "/submit",
                new { version = completed.Version, note = "Legacy submit retry" });
            Assert.Equal(HttpStatusCode.OK, legacySubmit.StatusCode);
            Assert.Equal(completed.Version, (await legacySubmit.Content.ReadFromJsonAsync<TaskView>())!.Version);
            await using (var scope = fixture.Factory!.Services.CreateAsyncScope())
            {
                var db = scope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
                Assert.Equal(1, await db.Set<OperationalTaskHistory>().CountAsync(h => h.TaskId == taskId && h.Action == "submit"));
            }
        }
    }

    [CompactPostgresFact]
    public async Task ReplacementSupersedes25Of42ChecklistAndSuccessorContinues17WithoutLosingProvenance()
    {
        var owner = await User("Owner");
        var first = await User("Staff");
        var successor = await User("Staff");
        var location = await Location();
        await using (var scope = fixture.Factory!.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
            var room = new Room { LocationId = location, RoomNumber = "TRANSFER-42" };
            db.Add(room);
            await db.SaveChangesAsync();
            var expected = Enumerable.Range(1, 42).Select(n =>
                new AssetTemplateItem(Guid.NewGuid(), $"Verified asset {n:00}", "Furniture", "BulkQuantity", 1)).ToArray();
            var assets = expected.Select(x => new Asset
            {
                LocationId = location,
                RoomId = room.Id,
                Name = x.Name,
                Category = x.Category,
                Status = AssetStatus.Active
            }).ToArray();
            db.AddRange(assets);
            await db.SaveChangesAsync();
            var store = scope.ServiceProvider.GetRequiredService<ISetupWorkspaceStore>();
            var templateId = Guid.NewGuid();
            await SaveRoomTemplateAsync(store, location, room.Id, owner.Id, templateId, expected);
            var desired = await store.SaveAsync(Guid.NewGuid(), location, "DesiredAssets", "PendingVerification",
                new DesiredAssets(templateId, 1, room.Id, expected, "PendingVerification"), 0, owner.Id, default);
            for (var i = 0; i < expected.Length; i++)
                await store.SaveAsync(Guid.NewGuid(), location, "AssetVerification", "Verified",
                    new
                    {
                        roomId = room.Id,
                        templateId,
                        itemId = expected[i].Id,
                        assetId = assets[i].Id,
                        quantity = 1,
                        source = "OwnerAttestation"
                    }, 0, owner.Id, default);
            await store.SaveAsync(Guid.NewGuid(), location, "RoomInventoryChecklistReview", "Matched",
                new
                {
                    roomId = room.Id,
                    desiredId = desired.Id,
                    desiredVersion = desired.Version,
                    items = expected.Select(x => new
                    {
                        itemId = x.Id,
                        @checked = true,
                        evidenceIds = Array.Empty<Guid>()
                    }).ToArray(),
                    unlinkedAssetIds = Array.Empty<Guid>()
                },
                0, owner.Id, default);
        }
        Guid firstAssignment;
        await using (var scope = fixture.Factory!.Services.CreateAsyncScope())
        {
            var assignment = await scope.ServiceProvider.GetRequiredService<ILocationAssignments>()
                .CreateAssignmentAsync(owner.Id, location, first.Id, Today, Today.AddDays(14), default);
            Assert.Equal(CreateAssignmentStatus.Created, assignment.Status);
            firstAssignment = assignment.Assignment!.Id;
        }
        var oldTaskId = LocationAssetInventoryTaskFactory.TaskId(firstAssignment);
        var oldRoute = $"/api/v1/operational-tasks/{oldTaskId}";
        using var firstClient = await Client(first);
        using var ownerClient = await Client(owner);
        using var successorClient = await Client(successor);
        var initial = (await firstClient.GetFromJsonAsync<LocationAssetInventoryView>(
            oldRoute + "/location-asset-inventory"))!;
        Assert.Equal(42, initial.TotalCount);
        Assert.Equal(0, initial.CheckedCount);
        Assert.Empty(initial.PendingOwnerRooms!);
        var started = await Action(firstClient, oldRoute + "/start", new { version = initial.Version });
        Assert.Equal(HttpStatusCode.OK, started.StatusCode);
        var version = (await started.Content.ReadFromJsonAsync<TaskView>())!.Version;
        foreach (var item in initial.Items.Take(25))
            version = (await Check(firstClient, oldRoute, item.Id, version)).Version;
        var partiallyChecked = (await firstClient.GetFromJsonAsync<LocationAssetInventoryView>(
            oldRoute + "/location-asset-inventory"))!;
        Assert.Equal(25, partiallyChecked.CheckedCount);

        Guid successorAssignment;
        await using (var scope = fixture.Factory!.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
            var versionBefore = await db.Locations.Where(x => x.Id == location).Select(x => x.Version).SingleAsync();
            var change = await scope.ServiceProvider.GetRequiredService<ILocationAssignments>()
                .ReplaceAssignmentAsync(owner.Id, location, successor.Id, Today, Today.AddDays(14), versionBefore,
                    "Synthetic handover transfer A to B", default);
            Assert.Equal(ChangeAssignmentStatus.Changed, change.Status);
            successorAssignment = change.Assignment!.Id;
            var transferred = await db.Set<OperationalTask>().AsNoTracking().SingleAsync(task => task.Id == oldTaskId);
            var transferredSnapshot = JsonSerializer.Deserialize<LocationAssetInventorySnapshot>(transferred.LocationAssetInventoryJson, Json)!;
            Assert.Equal(successorAssignment, transferred.AssignmentId);
            Assert.Equal(successorAssignment, transferredSnapshot.AssignmentId);
            Assert.NotNull(transferredSnapshot.Items);
            Assert.Equal(transferredSnapshot.Items.Length, transferredSnapshot.Items.Select(item => item.Id).Distinct().Count());
        }
        var successorTaskId = LocationAssetInventoryTaskFactory.TaskId(successorAssignment);
        // The task is Location-owned: a replacement Staff continues the same task ID.
        var successorRoute = oldRoute;
        var ownerInventoryResponse = await ownerClient.GetAsync(oldRoute + "/location-asset-inventory");
        var ownerInventoryBody = await ownerInventoryResponse.Content.ReadAsStringAsync();
        Assert.True(ownerInventoryResponse.IsSuccessStatusCode,
            $"Owner inventory read failed: {(int)ownerInventoryResponse.StatusCode} {ownerInventoryBody}");
        var oldInventory = JsonSerializer.Deserialize<LocationAssetInventoryView>(ownerInventoryBody, Json)!;
        Assert.Equal("InProgress", oldInventory.Status);
        Assert.Equal(25, oldInventory.CheckedCount);
        Assert.All(oldInventory.Items.Take(25), item => Assert.True(item.Checked));
        Assert.Equal(HttpStatusCode.NotFound, (await firstClient.GetAsync(oldRoute)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await firstClient.GetAsync(oldRoute + "/history")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await successorClient.GetAsync(successorRoute)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await successorClient.GetAsync(successorRoute + "/history")).StatusCode);
        var successorTask = (await successorClient.GetFromJsonAsync<TaskView>(successorRoute))!;
        Assert.Equal(successor.Id, successorTask.CurrentResponsibleStaffUserId);
        Assert.Equal(successor.Id, successorTask.RecordedStaffUserId);
        Assert.Equal(HttpStatusCode.NotFound, (await Action(firstClient, oldRoute + "/progress",
            new { version = oldInventory.Version, note = "Staff cũ không còn quyền tiếp tục." })).StatusCode);
        using (var attempt = new HttpRequestMessage(HttpMethod.Put,
            oldRoute + "/location-asset-inventory/items/" + oldInventory.Items[0].Id)
        { Content = JsonContent.Create(new LocationAssetInventoryItemWrite(oldInventory.Version, false)) })
        {
            attempt.Headers.Add("Idempotency-Key", Guid.NewGuid().ToString());
            Assert.Equal(HttpStatusCode.NotFound, (await firstClient.SendAsync(attempt)).StatusCode);
        }
        var fresh = (await successorClient.GetFromJsonAsync<LocationAssetInventoryView>(
            successorRoute + "/location-asset-inventory"))!;
        Assert.Equal("InProgress", fresh.Status);
        Assert.Equal(42, fresh.TotalCount);
        Assert.Equal(25, fresh.CheckedCount);
        Assert.Equal(17, fresh.TotalCount - fresh.CheckedCount);
        var inherited = fresh.Items.Where(i => i.PriorStaffTaskId == oldTaskId).ToArray();
        Assert.Equal(25, inherited.Length);
        Assert.All(inherited, i =>
        {
            Assert.True(i.Checked);
            Assert.Equal(first.Id, i.PriorStaffUserId);
        });
        var continued = await Check(successorClient, successorRoute, fresh.Items.First(item => !item.Checked).Id,
            fresh.Version);
        Assert.Equal(26, continued.CheckedCount);
        await using (var scope = fixture.Factory!.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
            Assert.Equal(1, await db.Set<OperationalTaskHistory>().CountAsync(h =>
                h.TaskId == oldTaskId && h.Action == "responsibility_changed"));
            Assert.Equal(25, await db.Set<OperationalTaskHistory>().CountAsync(h =>
                h.TaskId == oldTaskId && h.Action == "location_asset_inventory_item_checked" && h.ActorId == first.Id));
            Assert.Equal(1, await db.Set<OperationalTask>().CountAsync(t =>
                t.RequiredLocationId == location && t.Kind == OperationalTaskKind.LocationAssetHandover &&
                t.MeterStatus == MeterTaskStatus.InProgress && t.Id == oldTaskId &&
                t.AssignedStaffUserId == successor.Id && t.AssignmentId == successorAssignment));
            Assert.False(await db.Set<OperationalTask>().AnyAsync(t => t.Id == successorTaskId));
        }
        var responsibilities = (await ownerClient.GetFromJsonAsync<StaffResponsibilitiesView>(
            $"/api/v1/staff/{first.Id}/responsibilities"))!;
        Assert.True(responsibilities.CanDeactivate);
        // Re-running the same scheduler reconciliation must neither duplicate history nor reset B.
        await using (var scope = fixture.Factory!.Services.CreateAsyncScope())
        {
            var jobs = scope.ServiceProvider.GetRequiredService<AssignmentReconciliationJob>();
            await jobs.ExecuteAsync(new(Guid.NewGuid(), "synthetic-transfer-retry", "{}"), default);
        }
        Assert.Equal(26, (await successorClient.GetFromJsonAsync<LocationAssetInventoryView>(
            successorRoute + "/location-asset-inventory"))!.CheckedCount);
        // A nonstandard observation (no incident required for inaccessible) must
        // survive whole-location quick confirmation, including its unknown count.
        var inaccessible = continued.Items.First(item => !item.Checked);
        using var inaccessibleRequest = new HttpRequestMessage(HttpMethod.Put,
            successorRoute + "/location-asset-inventory/items/" + inaccessible.Id)
        {
            Content = JsonContent.Create(new LocationAssetInventoryItemWrite(continued.Version, true, "Không thể tiếp cận tài sản")
            { Condition = "NotAccessible" })
        };
        inaccessibleRequest.Headers.Add("Idempotency-Key", Guid.NewGuid().ToString());
        using var inaccessibleResponse = await successorClient.SendAsync(inaccessibleRequest);
        Assert.Equal(HttpStatusCode.OK, inaccessibleResponse.StatusCode);
        var withException = (await inaccessibleResponse.Content.ReadFromJsonAsync<LocationAssetInventoryView>())!;
        var quickRoute = successorRoute + "/location-asset-inventory/quick-confirm";
        Assert.Equal(HttpStatusCode.NotFound, (await Action(firstClient, quickRoute,
            new { version = withException.Version, confirmed = true })).StatusCode);
        using var batch = await Action(successorClient, quickRoute, new { version = withException.Version, confirmed = true });
        Assert.Equal(HttpStatusCode.OK, batch.StatusCode);
        var final = (await batch.Content.ReadFromJsonAsync<LocationAssetInventoryView>())!;
        Assert.Equal("PendingVerification", final.Status);
        Assert.Equal(42, final.CheckedCount);
        Assert.Equal(Assert.Single(withException.Items, item => item.Id == inaccessible.Id),
            Assert.Single(final.Items, item => item.Id == inaccessible.Id));
        Assert.All(final.Items.Where(item => item.Id != inaccessible.Id), item => Assert.Equal(item.Quantity, item.VerifiedQuantity));
    }

    [CompactPostgresFact]
    public async Task ChecklistUsesOnlyCurrentPublishedTemplateAndRejectsMalformedQuantityMetadata()
    {
        var owner = await User("Owner");
        var staff = await User("Staff");
        var location = await Location();
        var validRoom = new Room { LocationId = location, RoomNumber = "PROVENANCE-VALID" };
        var changedRoom = new Room { LocationId = location, RoomNumber = "PROVENANCE-CHANGED" };
        var removedRoom = new Room { LocationId = location, RoomNumber = "PROVENANCE-REMOVED" };
        var archivedRoom = new Room { LocationId = location, RoomNumber = "PROVENANCE-ARCHIVED" };
        var malformedRoom = new Room { LocationId = location, RoomNumber = "PROVENANCE-MALFORMED" };
        var assets = new[]
        {
            new Asset { LocationId = location, RoomId = validRoom.Id, Name = "Quantity three", Category = "Furniture", Status = AssetStatus.Active },
            new Asset { LocationId = location, RoomId = changedRoom.Id, Name = "Stale after assignment change", Category = "Furniture", Status = AssetStatus.Active },
            new Asset { LocationId = location, RoomId = removedRoom.Id, Name = "Stale after unassignment", Category = "Furniture", Status = AssetStatus.Active },
            new Asset { LocationId = location, RoomId = archivedRoom.Id, Name = "Stale after archive", Category = "Furniture", Status = AssetStatus.Active },
            new Asset { LocationId = location, RoomId = malformedRoom.Id, Name = "Malformed quantity", Category = "Furniture", Status = AssetStatus.Active }
        };
        await using (var scope = fixture.Factory!.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
            db.AddRange(validRoom, changedRoom, removedRoom, archivedRoom, malformedRoom);
            db.AddRange(assets);
            db.Entry(assets[0]).Property<string>("ArchivePurchaseInfo").CurrentValue = JsonSerializer.Serialize(
                new AssetMetadata("BulkQuantity", 3, null, null, null, "cái"), Json);
            db.Entry(assets[4]).Property<string>("ArchivePurchaseInfo").CurrentValue =
                "{\"trackingMode\":\"BulkQuantity\",\"quantity\":\"three\",\"unit\":\"cái\"}";
            await db.SaveChangesAsync();

            var store = scope.ServiceProvider.GetRequiredService<ISetupWorkspaceStore>();
            async Task SeedOwnerConfirmedRoom(Room room, Asset asset, Guid templateId, AssetTemplateItem item)
            {
                await SaveRoomTemplateAsync(store, location, room.Id, owner.Id, templateId, [item]);
                var desired = await store.SaveAsync(Guid.NewGuid(), location, "DesiredAssets", "PendingVerification",
                    new DesiredAssets(templateId, 1, room.Id, [item], "PendingVerification"), 0, owner.Id, default);
                await store.SaveAsync(Guid.NewGuid(), location, "AssetVerification", "Verified", new
                {
                    roomId = room.Id,
                    templateId,
                    itemId = item.Id,
                    assetId = asset.Id,
                    quantity = item.Quantity,
                    source = "OwnerAttestation"
                }, 0, owner.Id, default);
                await store.SaveAsync(Guid.NewGuid(), location, "RoomInventoryChecklistReview", "Matched", new
                {
                    roomId = room.Id,
                    desiredId = desired.Id,
                    desiredVersion = desired.Version,
                    baseline = "synthetic-current-template-review",
                    state = "Matched",
                    requestId = Guid.NewGuid(),
                    items = new[] { new { itemId = item.Id, @checked = true, evidenceIds = Array.Empty<Guid>() } },
                    unlinkedAssetIds = Array.Empty<Guid>()
                }, 0, owner.Id, default);
            }

            var validTemplate = Guid.NewGuid();
            var validItem = new AssetTemplateItem(Guid.NewGuid(), "Quantity three", "Furniture", "BulkQuantity", 3, "cái");
            await SeedOwnerConfirmedRoom(validRoom, assets[0], validTemplate, validItem);

            var changedTemplate = Guid.NewGuid();
            var changedItem = new AssetTemplateItem(Guid.NewGuid(), "Stale after assignment change", "Furniture", "BulkQuantity", 1);
            await SeedOwnerConfirmedRoom(changedRoom, assets[1], changedTemplate, changedItem);
            var replacementTemplate = Guid.NewGuid();
            await store.SaveAsync(replacementTemplate, location, "AssetTemplate", "Published",
                new AssetTemplateWrite(location, "Replacement without synced DesiredAssets", [
                    new AssetTemplateItem(Guid.NewGuid(), "Replacement asset", "Furniture", "BulkQuantity", 1)
                ], Scoped: true, ScopeRoomId: changedRoom.Id), 0, owner.Id, default);
            await store.SaveAsync(SetupKey($"asset-template-assignment:{changedRoom.Id}"), location,
                "AssetTemplateAssignment", "Assigned", new AssetTemplateAssignment(replacementTemplate),
                1, owner.Id, default);

            var removedTemplate = Guid.NewGuid();
            var removedItem = new AssetTemplateItem(Guid.NewGuid(), "Stale after unassignment", "Furniture", "BulkQuantity", 1);
            await SeedOwnerConfirmedRoom(removedRoom, assets[2], removedTemplate, removedItem);
            await store.SaveAsync(SetupKey($"asset-template-assignment:{removedRoom.Id}"), location,
                "AssetTemplateAssignment", "None", new AssetTemplateAssignment(null), 1, owner.Id, default);

            var archivedTemplate = Guid.NewGuid();
            var archivedItem = new AssetTemplateItem(Guid.NewGuid(), "Stale after archive", "Furniture", "BulkQuantity", 1);
            await SeedOwnerConfirmedRoom(archivedRoom, assets[3], archivedTemplate, archivedItem);
            await store.SaveAsync(archivedTemplate, location, "AssetTemplate", "Archived",
                new AssetTemplateWrite(location, "Archived template", [archivedItem], Scoped: true,
                    ScopeRoomId: archivedRoom.Id), 1, owner.Id, default);

            var malformedTemplate = Guid.NewGuid();
            var malformedItem = new AssetTemplateItem(Guid.NewGuid(), "Malformed quantity", "Furniture", "BulkQuantity", 1);
            await SeedOwnerConfirmedRoom(malformedRoom, assets[4], malformedTemplate, malformedItem);
        }

        Guid taskId;
        await using (var scope = fixture.Factory!.Services.CreateAsyncScope())
        {
            var assignments = scope.ServiceProvider.GetRequiredService<ILocationAssignments>();
            var created = await assignments.CreateAssignmentAsync(owner.Id, location, staff.Id,
                Today, Today.AddDays(14), default);
            Assert.Equal(CreateAssignmentStatus.Created, created.Status);
            var db = scope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
            var task = await db.Set<OperationalTask>().AsNoTracking().SingleAsync(item =>
                item.RequiredLocationId == location && item.Kind == OperationalTaskKind.LocationAssetHandover);
            taskId = task.Id;
            var snapshot = JsonSerializer.Deserialize<LocationAssetInventorySnapshot>(task.LocationAssetInventoryJson, Json)!;
            var only = Assert.Single(snapshot.Items);
            Assert.Equal(assets[0].Id, only.AssetId);
            Assert.Equal(3, only.Quantity);
            Assert.DoesNotContain(snapshot.Items, item => item.AssetId == assets[1].Id ||
                item.AssetId == assets[2].Id || item.AssetId == assets[3].Id || item.AssetId == assets[4].Id);
            Assert.Contains(changedRoom.RoomNumber, snapshot.PendingOwnerRooms);
            Assert.Contains(removedRoom.RoomNumber, snapshot.PendingOwnerRooms);
            Assert.Contains(archivedRoom.RoomNumber, snapshot.PendingOwnerRooms);
            Assert.Contains(malformedRoom.RoomNumber, snapshot.PendingOwnerRooms);
            Assert.DoesNotContain(validRoom.RoomNumber, snapshot.PendingOwnerRooms);
        }

        using var staffClient = await Client(staff);
        var view = (await staffClient.GetFromJsonAsync<LocationAssetInventoryView>(
            $"/api/v1/operational-tasks/{taskId}/location-asset-inventory"))!;
        Assert.Equal(1, view.TotalCount);
        Assert.Equal(3, Assert.Single(view.Items).Quantity);
        Assert.Contains(changedRoom.RoomNumber, view.PendingOwnerRooms!);
        Assert.Contains(removedRoom.RoomNumber, view.PendingOwnerRooms!);
        Assert.Contains(archivedRoom.RoomNumber, view.PendingOwnerRooms!);
        Assert.Contains(malformedRoom.RoomNumber, view.PendingOwnerRooms!);
    }

    [CompactPostgresFact]
    public Task ResolvedIncidentRechecksExactLegacyInventoryItemAndPreservesPriorIncidentHistory() =>
        ExerciseResolvedIncidentAsync(false);

    [CompactPostgresFact]
    public Task RetiredAssetAutomaticallyLeavesHandoverAfterOwnerDecision() =>
        ExerciseResolvedIncidentAsync(true);

    [CompactPostgresFact]
    public Task LegacyRetiredAssetCanBeReconciledByOwnerWithoutStaffRecheck() =>
        ExerciseResolvedIncidentAsync(true, true);

    private async Task ExerciseResolvedIncidentAsync(bool withdraw, bool legacyWithdraw = false)
    {
        var owner = await User("Owner");
        var staff = await User("Staff");
        var outsider = await User("Staff");
        var location = await Location();
        var blobs = new InMemoryHandoverDocuments();
        using var host = fixture.Factory!.WithWebHostBuilder(builder => builder.ConfigureServices(services =>
        {
            services.RemoveAll<IObjectStorage>();
            services.AddSingleton<IObjectStorage>(blobs);
        }));
        Guid roomId, firstAssetId, secondAssetId, taskId;
        AssetTemplateItem? remainingRequirement = null;
        await using (var scope = host.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
            var room = new Room { LocationId = location, RoomNumber = "Recheck-101" };
            db.Add(room);
            await db.SaveChangesAsync();
            roomId = room.Id;
            var firstAsset = new Asset
            {
                LocationId = location,
                RoomId = roomId,
                Name = "Synthetic chair",
                Category = "Furniture",
                Status = AssetStatus.Active
            };
            var secondAsset = new Asset
            {
                LocationId = location,
                RoomId = roomId,
                Name = "Synthetic table",
                Category = "Furniture",
                Status = AssetStatus.Active
            };
            db.AddRange(firstAsset, secondAsset);
            await db.SaveChangesAsync();
            firstAssetId = firstAsset.Id;
            secondAssetId = secondAsset.Id;

            var firstItem = new AssetTemplateItem(Guid.NewGuid(), "Synthetic chair", "Furniture", "BulkQuantity", 1);
            var secondItem = new AssetTemplateItem(Guid.NewGuid(), "Synthetic table", "Furniture", "BulkQuantity", 1);
            remainingRequirement = secondItem;
            var templateId = Guid.NewGuid();
            var store = scope.ServiceProvider.GetRequiredService<ISetupWorkspaceStore>();
            await SaveRoomTemplateAsync(store, location, roomId, owner.Id, templateId, [firstItem, secondItem]);
            var desired = await store.SaveAsync(Guid.NewGuid(), location, "DesiredAssets", "PendingVerification",
                new DesiredAssets(templateId, 1, roomId, [firstItem, secondItem], "PendingVerification"),
                0, owner.Id, default);
            await store.SaveAsync(Guid.NewGuid(), location, "AssetVerification", "Verified", new
            {
                roomId,
                templateId,
                itemId = firstItem.Id,
                assetId = firstAssetId,
                quantity = 1,
                source = "OwnerAttestation"
            }, 0, owner.Id, default);
            await store.SaveAsync(Guid.NewGuid(), location, "AssetVerification", "Verified", new
            {
                roomId,
                templateId,
                itemId = secondItem.Id,
                assetId = secondAssetId,
                quantity = 1,
                source = "OwnerAttestation"
            }, 0, owner.Id, default);
            await store.SaveAsync(Guid.NewGuid(), location, "RoomInventoryChecklistReview", "Matched", new
            {
                roomId,
                desiredId = desired.Id,
                desiredVersion = desired.Version,
                baseline = "synthetic-recheck-baseline",
                state = "Matched",
                requestId = Guid.NewGuid(),
                items = new[]
                {
                    new { itemId = firstItem.Id, @checked = true, evidenceIds = Array.Empty<Guid>() },
                    new { itemId = secondItem.Id, @checked = true, evidenceIds = Array.Empty<Guid>() }
                },
                unlinkedAssetIds = Array.Empty<Guid>()
            }, 0, owner.Id, default);
            var assignments = scope.ServiceProvider.GetRequiredService<ILocationAssignments>();
            Assert.Equal(CreateAssignmentStatus.Created, (await assignments.CreateAssignmentAsync(
                owner.Id, location, staff.Id, Today, Today.AddDays(14), default)).Status);
            taskId = await db.Set<OperationalTask>().AsNoTracking()
                .Where(t => t.RequiredLocationId == location && t.Kind == OperationalTaskKind.LocationAssetHandover)
                .Select(t => t.Id).SingleAsync();
        }

        using var ownerClient = await Login(host.CreateClient(), owner);
        using var staffClient = await Login(host.CreateClient(), staff);
        using var outsiderClient = await Login(host.CreateClient(), outsider);
        var route = $"/api/v1/operational-tasks/{taskId}";
        var handover = route + "/location-asset-handover";
        Assert.Equal(HttpStatusCode.NotFound,
            (await outsiderClient.GetAsync(route + "/location-asset-inventory")).StatusCode);
        var initial = (await staffClient.GetFromJsonAsync<LocationAssetInventoryView>(route + "/location-asset-inventory"))!;
        Assert.Equal(2, initial.Items.Count);
        var first = Assert.Single(initial.Items, i => i.AssetId == firstAssetId);
        var second = Assert.Single(initial.Items, i => i.AssetId == secondAssetId);
        Assert.False(first.Inherited);
        Assert.False(second.Inherited);
        var started = await Action(staffClient, route + "/start", new TaskAction(initial.Version));
        Assert.Equal(HttpStatusCode.OK, started.StatusCode);
        var task = (await staffClient.GetFromJsonAsync<TaskView>(route))!;

        var firstIncident = await SubmitIncident(staffClient, location, roomId, firstAssetId,
            "Synthetic incident for the first inventory item");
        var firstObservation = new LocationAssetInventoryItemWrite(task.Version, true,
            "Tài sản đang thiếu sau sự cố", firstIncident)
        { Condition = "Missing", VerifiedQuantity = 0 };
        var afterIssue = await PutInventoryItem(staffClient, route, first.Id, firstObservation, Guid.NewGuid());
        Assert.Equal("InProgress", afterIssue.Status);
        Assert.Equal("Missing", Assert.Single(afterIssue.Items, i => i.Id == first.Id).Condition);

        if (withdraw)
        {
            // Complete the other check while the original incident is still open.
            using var quick = await Action(staffClient, route + "/location-asset-inventory/quick-confirm",
                new LocationAssetInventoryQuickConfirm(afterIssue.Version, true, roomId));
            Assert.True(quick.IsSuccessStatusCode, await quick.Content.ReadAsStringAsync());
            // Owner uses the real direct-completion endpoint with its required photo and Retired outcome.
            var incidentPath = $"/api/v1/incidents/{firstIncident}";
            using var photo = new OpenCvSharp.Mat(12, 12, OpenCvSharp.MatType.CV_8UC3, OpenCvSharp.Scalar.White);
            OpenCvSharp.Cv2.ImEncode(".png", photo, out var photoBytes);
            using var evidenceRequest = new HttpRequestMessage(HttpMethod.Put, incidentPath + "/evidence?kind=Direct")
            { Content = new ByteArrayContent(photoBytes) };
            evidenceRequest.Content.Headers.ContentType = new MediaTypeHeaderValue("image/png");
            evidenceRequest.Headers.Add("Idempotency-Key", Guid.NewGuid().ToString());
            using var evidenceResponse = await ownerClient.SendAsync(evidenceRequest);
            Assert.True(evidenceResponse.IsSuccessStatusCode, await evidenceResponse.Content.ReadAsStringAsync());
            var evidenceId = (await evidenceResponse.Content.ReadFromJsonAsync<IncidentCommandResult>())!.ResourceId!.Value;
            var report = (await ownerClient.GetFromJsonAsync<IncidentView>(incidentPath))!;
            var completion = new DirectCompletion(report.Version, 0, "Owner withdraws missing furniture", [evidenceId], "Removed", AssetStatus.Retired);
            if (legacyWithdraw)
            {
                // Simulate the previous release, which retired the asset but did not update the configured scope.
                using var legacyHost = host.WithWebHostBuilder(builder => builder.ConfigureServices(services =>
                {
                    services.RemoveAll<IncidentService>();
                    services.AddScoped(sp => new IncidentService(sp.GetRequiredService<IIncidentRepository>(),
                        sp.GetRequiredService<ICurrentUser>(), sp.GetRequiredService<PermissionAccess>(),
                        sp.GetRequiredService<IIncidentFiles>(), sp.GetRequiredService<BHome.Application.Jobs.IBackgroundJobQueue>(),
                        sp.GetRequiredService<TimeProvider>()));
                }));
                using var legacyOwner = await Login(legacyHost.CreateClient(), owner);
                using var direct = await Action(legacyOwner, incidentPath + "/direct-completion", completion);
                Assert.True(direct.IsSuccessStatusCode, await direct.Content.ReadAsStringAsync());
                var resolved = (await ownerClient.GetFromJsonAsync<IncidentView>(incidentPath))!;
                var legacyView = (await ownerClient.GetFromJsonAsync<RoomInventoryReviewView>(
                    $"/api/v1/locations/{location}/room-inventory-review"))!;
                var pending = Assert.Single(legacyView.PendingWithdrawals);
                Assert.Equal(firstIncident, pending.IncidentId);
                Assert.Equal(resolved.Version, pending.Version);
                using var forbidden = await Action(staffClient, incidentPath + "/reconcile-withdrawal", new WorkOrderAction(resolved.Version));
                Assert.Equal(HttpStatusCode.Forbidden, forbidden.StatusCode);
                using var reconcile = await Action(ownerClient, incidentPath + "/reconcile-withdrawal", new WorkOrderAction(resolved.Version));
                Assert.True(reconcile.IsSuccessStatusCode, await reconcile.Content.ReadAsStringAsync());
            }
            else
            {
                using var direct = await Action(ownerClient, incidentPath + "/direct-completion", completion);
                Assert.True(direct.IsSuccessStatusCode, await direct.Content.ReadAsStringAsync());
            }
            var reviewPath = $"/api/v1/locations/{location}/room-inventory-review";
            var repairedView = (await ownerClient.GetFromJsonAsync<RoomInventoryReviewView>(reviewPath))!;
            Assert.Empty(repairedView.PendingWithdrawals);
            var review = repairedView.Rooms.Single(r => r.RoomId == roomId);
            Assert.Single(review.Items);
            Assert.Equal(remainingRequirement!.Id, review.Items[0].Id);
            Assert.True(review.Items[0].Checked);
            var confirmed = (await staffClient.GetFromJsonAsync<LocationAssetInventoryView>(route + "/location-asset-inventory"))!;
            Assert.Equal("PendingVerification", confirmed.Status);
            Assert.Equal(secondAssetId, Assert.Single(confirmed.Items).AssetId);
            Assert.True(confirmed.Items[0].Checked);
            var removal = Assert.Single(confirmed.ScopeRemovals!);
            Assert.Equal(firstIncident, removal.PreviousItem.IncidentId);
            Assert.True(removal.OwnerApproved);
            Assert.Null(removal.ConfirmedBy);
            var withdrawalApproval = await ownerClient.PostAsJsonAsync(handover + "/approve", new LocationAssetHandoverApprove(confirmed.Version));
            Assert.True(withdrawalApproval.IsSuccessStatusCode, await withdrawalApproval.Content.ReadAsStringAsync());
            Assert.Equal(1, (await withdrawalApproval.Content.ReadFromJsonAsync<LocationAssetHandoverReportView>())!.TotalItems);
            return;
        }

        // Remove additive fields to exercise a legacy snapshot whose linked incident
        // is resolved after the original physical observation was stored.
        await using (var scope = host.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
            var taskRow = await db.Set<OperationalTask>().SingleAsync(t => t.Id == taskId);
            var root = JsonNode.Parse(taskRow.LocationAssetInventoryJson!)!;
            var item = root["Items"]!.AsArray().Single(node => node!["Id"]!.GetValue<Guid>() == first.Id)!.AsObject();
            item.Remove("IncidentRecheckRequired");
            item.Remove("RecheckedIncidentId");
            item.Remove("IncidentStatus");
            item.Remove("RecheckEvidenceIds");
            taskRow.LocationAssetInventoryJson = root.ToJsonString();
            await db.SaveChangesAsync();
        }

        await ResolveIncident(ownerClient, firstIncident, "Synthetic incident resolved before physical recheck");
        var afterResolution = (await staffClient.GetFromJsonAsync<LocationAssetInventoryView>(
            route + "/location-asset-inventory"))!;
        var pendingFirst = Assert.Single(afterResolution.Items, i => i.Id == first.Id);
        Assert.Equal("InProgress", afterResolution.Status);
        Assert.True(pendingFirst.IncidentRecheckRequired);
        Assert.Equal("Resolved", pendingFirst.IncidentStatus);
        Assert.Equal(firstIncident, pendingFirst.IncidentId);
        Assert.Null(pendingFirst.RecheckedIncidentId);
        Assert.Equal("Missing", pendingFirst.Condition);
        Assert.Equal(0, pendingFirst.VerifiedQuantity);
        Assert.Equal("Tài sản đang thiếu sau sự cố", pendingFirst.Note);

        // Quick-confirm can finish untouched items, but must not auto-submit while
        // this resolved incident's exact asset observation still needs a recheck.
        var quickConfirm = await Action(staffClient, route + "/location-asset-inventory/quick-confirm",
            new LocationAssetInventoryQuickConfirm(afterResolution.Version, true, roomId));
        Assert.Equal(HttpStatusCode.OK, quickConfirm.StatusCode);
        var afterQuickConfirm = (await quickConfirm.Content.ReadFromJsonAsync<LocationAssetInventoryView>())!;
        Assert.Equal("InProgress", afterQuickConfirm.Status);
        Assert.True(Assert.Single(afterQuickConfirm.Items, i => i.Id == first.Id).IncidentRecheckRequired);
        Assert.Equal("Intact", Assert.Single(afterQuickConfirm.Items, i => i.Id == second.Id).Condition);
        Assert.Equal(1, afterQuickConfirm.CheckedCount);
        var outsiderBegin = await Action(outsiderClient,
            route + $"/location-asset-inventory/items/{first.Id}/recheck",
            new LocationAssetInventoryRecheckStart(afterQuickConfirm.Version));
        Assert.Equal(HttpStatusCode.NotFound, outsiderBegin.StatusCode);

        var beginInput = new LocationAssetInventoryRecheckStart(afterQuickConfirm.Version);
        var beginKey = Guid.NewGuid();
        using var beginResponse = await Action(staffClient,
            route + $"/location-asset-inventory/items/{first.Id}/recheck", beginInput, beginKey);
        Assert.Equal(HttpStatusCode.OK, beginResponse.StatusCode);
        var begun = (await beginResponse.Content.ReadFromJsonAsync<LocationAssetInventoryView>())!;
        using var replayResponse = await Action(staffClient,
            route + $"/location-asset-inventory/items/{first.Id}/recheck", beginInput, beginKey);
        Assert.Equal(HttpStatusCode.OK, replayResponse.StatusCode);
        var replayed = (await replayResponse.Content.ReadFromJsonAsync<LocationAssetInventoryView>())!;
        Assert.Equal(begun.Version, replayed.Version);
        Assert.Equal("InProgress", begun.Status);
        var stillPrevious = Assert.Single(begun.Items, i => i.Id == first.Id);
        Assert.True(stillPrevious.IncidentRecheckRequired);
        Assert.Equal("Missing", stillPrevious.Condition);
        Assert.Equal(0, stillPrevious.VerifiedQuantity);
        Assert.Equal("Tài sản đang thiếu sau sự cố", stillPrevious.Note);
        Assert.Equal(firstIncident, stillPrevious.IncidentId);

        var secondIncident = await SubmitIncident(staffClient, location, roomId, firstAssetId,
            "Synthetic replacement incident after recheck still deficient");
        task = (await staffClient.GetFromJsonAsync<TaskView>(route))!;
        var stillMissing = new LocationAssetInventoryItemWrite(task.Version, true,
            "Vẫn thiếu sau khi đã kiểm tra lại", secondIncident)
        { Condition = "Missing", VerifiedQuantity = 0 };
        var recheckKey = Guid.NewGuid();
        var recheckedMissing = await PutInventoryItem(staffClient, route, first.Id, stillMissing, recheckKey);
        var replayedRecheck = await PutInventoryItem(staffClient, route, first.Id, stillMissing, recheckKey);
        Assert.Equal(recheckedMissing.Version, replayedRecheck.Version);
        Assert.Equal("PendingVerification", recheckedMissing.Status);
        var afterFirstRecheck = Assert.Single(recheckedMissing.Items, i => i.Id == first.Id);
        Assert.False(afterFirstRecheck.IncidentRecheckRequired);
        Assert.Equal(firstIncident, afterFirstRecheck.RecheckedIncidentId);
        Assert.Equal(secondIncident, afterFirstRecheck.IncidentId);
        Assert.Equal("Open", afterFirstRecheck.IncidentStatus);
        Assert.Equal("Missing", afterFirstRecheck.Condition);
        Assert.Equal(0, afterFirstRecheck.VerifiedQuantity);

        // The already-rechecked resolved link does not reopen the row again;
        // only the newly linked incident can create the next recheck cycle.
        var noRepeatedReopen = await Action(staffClient,
            route + $"/location-asset-inventory/items/{first.Id}/recheck",
            new LocationAssetInventoryRecheckStart(recheckedMissing.Version));
        Assert.Equal(HttpStatusCode.Conflict, noRepeatedReopen.StatusCode);

        task = (await ownerClient.GetFromJsonAsync<TaskView>(route))!;
        var approved = await ownerClient.PostAsJsonAsync(handover + "/approve",
            new LocationAssetHandoverApprove(task.Version, "Owner accepts the new incident pending another direct recheck"));
        Assert.Equal(HttpStatusCode.OK, approved.StatusCode);
        var approvedReport = (await approved.Content.ReadFromJsonAsync<LocationAssetHandoverReportView>())!;
        Assert.Equal("PendingOwnerSignature", approvedReport.Status);
        Assert.Null(approvedReport.OwnerSignature);

        await ResolveIncident(ownerClient, secondIncident, "Synthetic second incident resolved before final recheck");
        var secondResolution = (await staffClient.GetFromJsonAsync<LocationAssetInventoryView>(
            route + "/location-asset-inventory"))!;
        var pendingSecond = Assert.Single(secondResolution.Items, i => i.Id == first.Id);
        Assert.Equal("PendingVerification", secondResolution.Status);
        Assert.True(pendingSecond.IncidentRecheckRequired);
        Assert.Equal("Resolved", pendingSecond.IncidentStatus);
        Assert.Equal(firstIncident, pendingSecond.RecheckedIncidentId);
        Assert.Equal(secondIncident, pendingSecond.IncidentId);

        var secondBeginKey = Guid.NewGuid();
        var secondBeginInput = new LocationAssetInventoryRecheckStart(secondResolution.Version);
        var secondBegin = await Action(staffClient,
            route + $"/location-asset-inventory/items/{first.Id}/recheck", secondBeginInput, secondBeginKey);
        Assert.Equal(HttpStatusCode.OK, secondBegin.StatusCode);
        var reopened = (await secondBegin.Content.ReadFromJsonAsync<LocationAssetInventoryView>())!;
        Assert.Equal("InProgress", reopened.Status);
        Assert.Equal(secondResolution.Version + 1, reopened.Version);
        var secondBeginReplay = await Action(staffClient,
            route + $"/location-asset-inventory/items/{first.Id}/recheck", secondBeginInput, secondBeginKey);
        Assert.Equal(HttpStatusCode.OK, secondBeginReplay.StatusCode);
        Assert.Equal(reopened.Version,
            (await secondBeginReplay.Content.ReadFromJsonAsync<LocationAssetInventoryView>())!.Version);
        var staleObservation = new LocationAssetInventoryItemWrite(secondResolution.Version, true,
            "Stale version must not overwrite the recheck", secondIncident)
        { Condition = "Intact", VerifiedQuantity = 1 };
        using (var staleRequest = new HttpRequestMessage(HttpMethod.Put,
            route + "/location-asset-inventory/items/" + first.Id)
        { Content = JsonContent.Create(staleObservation) })
        {
            staleRequest.Headers.Add("Idempotency-Key", Guid.NewGuid().ToString());
            using var staleResponse = await staffClient.SendAsync(staleRequest);
            Assert.Equal(HttpStatusCode.Conflict, staleResponse.StatusCode);
        }
        var superseded = (await ownerClient.GetFromJsonAsync<LocationAssetHandoverReportView>(handover))!;
        Assert.Equal("Superseded", superseded.Status);
        Assert.Equal(approvedReport.SnapshotSha256, superseded.SnapshotSha256);
        Assert.Null(superseded.OwnerSignature);
        Assert.Null(superseded.StaffSignature);

        task = (await staffClient.GetFromJsonAsync<TaskView>(route))!;
        var intact = new LocationAssetInventoryItemWrite(task.Version, true,
            "Đã kiểm tra trực tiếp và tài sản nguyên vẹn", secondIncident)
        { Condition = "Intact", VerifiedQuantity = 1 };
        var finalObservation = await PutInventoryItem(staffClient, route, first.Id, intact, Guid.NewGuid());
        Assert.Equal("PendingVerification", finalObservation.Status);
        var finalFirst = Assert.Single(finalObservation.Items, i => i.Id == first.Id);
        Assert.False(finalFirst.IncidentRecheckRequired);
        Assert.Equal(secondIncident, finalFirst.RecheckedIncidentId);
        Assert.Equal(secondIncident, finalFirst.IncidentId);
        Assert.Equal("Resolved", finalFirst.IncidentStatus);
        Assert.Equal("Intact", finalFirst.Condition);
        Assert.Equal(1, finalFirst.VerifiedQuantity);
        Assert.Equal(2, finalObservation.CheckedCount);

        var stableVersion = finalObservation.Version;
        var repeated = await Action(staffClient,
            route + $"/location-asset-inventory/items/{first.Id}/recheck",
            new LocationAssetInventoryRecheckStart(stableVersion));
        Assert.Equal(HttpStatusCode.Conflict, repeated.StatusCode);
        Assert.Equal(stableVersion,
            (await staffClient.GetFromJsonAsync<LocationAssetInventoryView>(route + "/location-asset-inventory"))!.Version);

        var history = (await staffClient.GetFromJsonAsync<TaskPage<TaskHistoryView>>(route + "/history?page=1&pageSize=100"))!;
        var rechecks = history.Items.Where(h => h.Action == "location_asset_inventory_incident_rechecked")
            .OrderBy(h => h.OccurredAt).ToArray();
        Assert.Equal(2, rechecks.Length);
        using (var firstHistory = JsonDocument.Parse(rechecks[0].ChangesJson))
        {
            var before = firstHistory.RootElement.GetProperty("Before");
            var after = firstHistory.RootElement.GetProperty("After");
            Assert.Equal(firstIncident, before.GetProperty("IncidentId").GetGuid());
            Assert.Equal("Missing", before.GetProperty("Condition").GetString());
            Assert.Equal(0, before.GetProperty("VerifiedQuantity").GetInt32());
            Assert.Equal(secondIncident, after.GetProperty("IncidentId").GetGuid());
            Assert.Equal(firstIncident, after.GetProperty("RecheckedIncidentId").GetGuid());
        }
        using (var secondHistory = JsonDocument.Parse(rechecks[1].ChangesJson))
        {
            var before = secondHistory.RootElement.GetProperty("Before");
            var after = secondHistory.RootElement.GetProperty("After");
            Assert.Equal(secondIncident, before.GetProperty("IncidentId").GetGuid());
            Assert.Equal("Missing", before.GetProperty("Condition").GetString());
            Assert.Equal("Intact", after.GetProperty("Condition").GetString());
            Assert.Equal(1, after.GetProperty("VerifiedQuantity").GetInt32());
            Assert.Equal(secondIncident, after.GetProperty("RecheckedIncidentId").GetGuid());
        }

        task = (await ownerClient.GetFromJsonAsync<TaskView>(route))!;
        var finalApproval = await ownerClient.PostAsJsonAsync(handover + "/approve",
            new LocationAssetHandoverApprove(task.Version));
        Assert.Equal(HttpStatusCode.OK, finalApproval.StatusCode);
        var finalReport = (await finalApproval.Content.ReadFromJsonAsync<LocationAssetHandoverReportView>())!;
        var ink = new HandoverInkInput(320, 160, [[[15d, 25d], [45d, 60d], [72d, 40d], [94d, 76d], [125d, 48d]]]);
        var ownerSign = await ownerClient.PostAsJsonAsync(handover + "/sign",
            new LocationAssetHandoverSign(finalReport.Revision, finalReport.SnapshotSha256, true, ink));
        Assert.Equal(HttpStatusCode.OK, ownerSign.StatusCode);
        var ownerSignedReport = (await ownerSign.Content.ReadFromJsonAsync<LocationAssetHandoverReportView>())!;
        Assert.NotNull(ownerSignedReport.OwnerSignature);
        Assert.Null(ownerSignedReport.StaffSignature);
        var staffSign = await staffClient.PostAsJsonAsync(handover + "/sign",
            new LocationAssetHandoverSign(ownerSignedReport.Revision, ownerSignedReport.SnapshotSha256, true, ink));
        Assert.Equal(HttpStatusCode.OK, staffSign.StatusCode);
        var fullySigned = (await staffSign.Content.ReadFromJsonAsync<LocationAssetHandoverReportView>())!;
        Assert.Equal("Completed", fullySigned.Status);
        Assert.NotNull(fullySigned.OwnerSignature);
        Assert.NotNull(fullySigned.StaffSignature);
        task = (await staffClient.GetFromJsonAsync<TaskView>(route))!;
        Assert.Equal("Completed", task.Status);
        var beginAfterSignature = await Action(staffClient,
            route + $"/location-asset-inventory/items/{first.Id}/recheck",
            new LocationAssetInventoryRecheckStart(task.Version));
        Assert.Equal(HttpStatusCode.Conflict, beginAfterSignature.StatusCode);
        Assert.Equal(task.Version, (await staffClient.GetFromJsonAsync<TaskView>(route))!.Version);
        var immutable = (await ownerClient.GetFromJsonAsync<LocationAssetHandoverReportView>(handover))!;
        Assert.Equal("Completed", immutable.Status);
        Assert.Equal(fullySigned.SnapshotSha256, immutable.SnapshotSha256);
    }

    private sealed class InMemoryHandoverDocuments : IObjectStorage
    {
        private readonly ConcurrentDictionary<string, byte[]> data = new();
        public async Task PutAsync(string key, Stream content, long length, string contentType, CancellationToken token)
        {
            using var memory = new MemoryStream();
            await content.CopyToAsync(memory, token);
            if (memory.Length != length || !data.TryAdd(key, memory.ToArray()))
                throw new InvalidOperationException("Immutable document collision.");
        }
        public async Task CopyToAsync(string key, Stream destination, CancellationToken token)
        {
            if (!data.TryGetValue(key, out var bytes)) throw new FileNotFoundException(key);
            await destination.WriteAsync(bytes, token);
        }
        public Task DeleteAsync(string key, CancellationToken token)
        {
            data.TryRemove(key, out _);
            return Task.CompletedTask;
        }
    }
}
