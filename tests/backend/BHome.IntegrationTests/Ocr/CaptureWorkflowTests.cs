using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Cryptography;
using BHome.Application.IdentityAccess;
using BHome.Application.Ocr;
using BHome.Application.Storage;
using BHome.Domain.Billing;
using BHome.Domain.IdentityAccess;
using BHome.Domain.Locations;
using BHome.Domain.TenantContracts;
using BHome.Infrastructure.Ocr;
using BHome.Infrastructure.Persistence;
using DotNet.Testcontainers.Builders;
using DotNet.Testcontainers.Containers;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Minio;
using Minio.DataModel.Args;
using OpenCvSharp;
using Testcontainers.PostgreSql;

namespace BHome.IntegrationTests.Ocr;

[Trait("Category", "Docker")]
public sealed class CaptureWorkflowTests : IClassFixture<CaptureFixture>
{
    private readonly CaptureFixture fixture;
    public CaptureWorkflowTests(CaptureFixture fixture) => this.fixture = fixture;
    private const string Password = "Synthetic-Test-Password!123";
    private readonly string identityNumber = "000" + RandomNumberGenerator.GetInt32(1_000_000_000).ToString("D9");

    private async Task<(HttpClient Client, Guid UserId)> User(string role, DateOnly? employmentStart = null)
    {
        var name = Guid.NewGuid().ToString(); var id = Guid.NewGuid();
        await using (var scope = fixture.Factory.Services.CreateAsyncScope())
        {
            var u = new User { Id = id, UserName = name, Email = name + "@example.invalid", LockoutEnabled = true };
            u = await BHome.IntegrationTests.Compact24.WorkflowTestUsers.CreateAsync(scope.ServiceProvider, u, role, Password, reuseOwner: true);
            id = u.Id; name = u.Email!;
            if (employmentStart is { } start)
                await BHome.IntegrationTests.Compact24.WorkflowTestUsers.AddAssignmentEmploymentAsync(scope.ServiceProvider, id, start);
        }
        var client = fixture.Factory.CreateClient();
        var response = await client.PostAsJsonAsync("/api/v1/auth/login", new { email = name, password = Password });
        response.EnsureSuccessStatusCode(); var session = await response.Content.ReadFromJsonAsync<LoginResult>();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", session!.AccessToken);
        return (client, id);
    }
    private static async Task<Guid> CreateRoom(HttpClient c, Guid location, string number)
    {
        var response = await c.PostAsJsonAsync("/api/v1/rooms", new { locationId = location, roomNumber = number, capacity = 2 });
        response.EnsureSuccessStatusCode();
        return (await response.Content.ReadFromJsonAsync<IdResult>())!.Id;
    }
    private static async Task<Guid> Create(HttpClient c, string path, object data)
    {
        var response = await c.PostAsJsonAsync("/api/v1/capture/" + path, data);
        Assert.True(response.IsSuccessStatusCode, $"{path}: {(int)response.StatusCode} {await response.Content.ReadAsStringAsync()}\n" + string.Join('\n', ApiFactory.Diagnostics.TakeLast(3)));
        return (await response.Content.ReadFromJsonAsync<IdResult>())!.Id;
    }
    private async Task<(HttpClient Owner, HttpClient Staff, Guid OwnerId, Guid StaffId, Guid Location, Guid Room, Guid Resident, Guid Meter)> Workspace()
    {
        var owner = await User(Roles.Owner); var staff = await User(Roles.Staff, Today.AddDays(-30));
        var location = await Create(owner.Client, "locations", new LocationInput("Synthetic Location", "Synthetic Address"));
        var room = await CreateRoom(owner.Client, location, "TEST-01");
        var assignment = await owner.Client.PostAsJsonAsync("/api/v1/staff-location-assignments", new { locationId = location, staffUserId = staff.UserId, startDate = Today.AddDays(-20), endDate = Today.AddDays(365) });
        Assert.True(assignment.StatusCode == HttpStatusCode.Created, await assignment.Content.ReadAsStringAsync());
        var resident = await Create(staff.Client, "residents", new ResidentInput(room, "Hồ sơ kiểm thử", ResidentType.CoOccupant, $"capture-{Guid.NewGuid():N}@example.invalid"));
        await using (var scope = fixture.Factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetFixturePersistence();
            Assert.Equal(owner.UserId, (await db.Set<Resident>().SingleAsync(r => r.Id == resident)).OwnerUserId);
            Assert.Equal(staff.UserId, (await db.SecurityAudit.SingleAsync(a => a.Event == "ResidentCreated" && a.TargetId == resident)).UserId);
        }
        Guid meter;
        await using (var scope = fixture.Factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetFixturePersistence();
            var meters = await db.Set<Meter>().Where(m => m.RoomId == room && m.IsActive).ToArrayAsync();
            Assert.Equal(2, meters.Length);
            Assert.Single(meters, m => m.UtilityType == UtilityType.Electricity);
            var water = Assert.Single(meters, m => m.UtilityType == UtilityType.Water);
            // Historical reading scenarios require a meter installed before their baseline.
            // Backdate only the disposable fixture, not the production provisioning rule.
            water.InstalledOn = Today.AddDays(-20);
            await db.SaveChangesAsync();
            meter = water.Id;
        }
        return (owner.Client, staff.Client, owner.UserId, staff.UserId, location, room, resident, meter);
    }
    private static DateOnly Today => DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeBySystemTimeZoneId(DateTimeOffset.UtcNow, "Asia/Ho_Chi_Minh").DateTime);
    private IdentityConfirmation Identity() => new(true, identityNumber, "NGƯỜI KIỂM THỬ", new(2000, 1, 1), "ĐỊA CHỈ GIẢ LẬP", null, null, null, null, null);
    [Fact]
    public async Task ParallelDuplicateIdentitiesHaveOneWinnerAndNoAutomaticMerge()
    {
        var w = await Workspace();
        var second = await Create(w.Staff, "residents", new ResidentInput(w.Room, "Hồ sơ độc lập", ResidentType.CoOccupant, $"capture-{Guid.NewGuid():N}@example.invalid"));
        var replies = await Task.WhenAll(new[] { w.Resident, second }.Select(id => w.Staff.PostAsJsonAsync($"/api/v1/capture/residents/{id}/confirm", Identity())));
        Assert.Single(replies, r => r.StatusCode == HttpStatusCode.OK); Assert.Single(replies, r => r.StatusCode == HttpStatusCode.Conflict);
        await using var scope = fixture.Factory.Services.CreateAsyncScope(); var db = scope.ServiceProvider.GetFixturePersistence();
        Assert.Equal(2, await db.Set<Resident>().CountAsync(r => r.RoomId == w.Room));
        Assert.Equal(1, await db.Set<Resident>().CountAsync(r => r.RoomId == w.Room && r.VerificationStatus == IdentityVerificationStatus.Verified));
    }
    [Fact]
    public async Task IdentityRequiresHumanConfirmationEncryptsAndDeduplicatesWithoutLeakingOtherRecords()
    {
        var w = await Workspace();
        var path = $"/api/v1/capture/residents/{w.Resident}/confirm";
        Assert.Equal(HttpStatusCode.BadRequest, (await w.Staff.PostAsJsonAsync(path, Identity() with { HumanConfirmed = false })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await w.Staff.PostAsJsonAsync(path, Identity())).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await w.Staff.PostAsJsonAsync(path, Identity())).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await w.Staff.PostAsJsonAsync(path, Identity() with { FullName = "KHÁC" })).StatusCode);
        var duplicate = await Create(w.Staff, "residents", new ResidentInput(w.Room, "Hồ sơ thứ hai", ResidentType.CoOccupant, $"capture-{Guid.NewGuid():N}@example.invalid"));
        var dup = await w.Staff.PostAsJsonAsync($"/api/v1/capture/residents/{duplicate}/confirm", Identity());
        Assert.Equal(HttpStatusCode.Conflict, dup.StatusCode);
        Assert.DoesNotContain(w.Resident.ToString(), await dup.Content.ReadAsStringAsync());
        await using var scope = fixture.Factory.Services.CreateAsyncScope(); var db = scope.ServiceProvider.GetFixturePersistence();
        var saved = await db.Set<Resident>().SingleAsync(r => r.Id == w.Resident);
        Assert.Equal(IdentityVerificationStatus.Verified, saved.VerificationStatus);
        Assert.DoesNotContain(identityNumber, saved.IdentityData); Assert.DoesNotContain("2000-01-01", saved.IdentityData);
        Assert.DoesNotContain("ĐỊA CHỈ", saved.IdentityData); Assert.Equal(64, saved.IdentityHmac!.Length);
        Assert.Equal(1, await db.SecurityAudit.CountAsync(a => a.Event == "IdentityConfirmed" && a.TargetId == w.Resident));
        var listing = await w.Staff.GetStringAsync($"/api/v1/capture/locations/{w.Location}/residents");
        Assert.DoesNotContain("IdentityData", listing); Assert.DoesNotContain(identityNumber, listing);
    }
    [Fact]
    public async Task AssignedStaffCanReopenAndCorrectIdentityWithVersionAndAudit()
    {
        var w = await Workspace();
        var outsider = await User(Roles.Staff);
        var path = $"/api/v1/capture/residents/{w.Resident}";
        (await w.Staff.PostAsJsonAsync(path + "/confirm", Identity())).EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.Forbidden, (await w.Owner.GetAsync(path + "/confirmed-identity")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await outsider.Client.GetAsync(path + "/confirmed-identity")).StatusCode);
        var original = (await w.Staff.GetFromJsonAsync<ConfirmedIdentityView>(path + "/confirmed-identity"))!;
        Assert.True(original.CanCorrect);
        Assert.Equal(identityNumber, original.Identity.CitizenIdentityNumber);
        var correction = path + "/confirm?expectedConfirmedAt=" + Uri.EscapeDataString(original.ConfirmedAt!.Value.ToString("O"));
        var updated = Identity() with { FullName = "TÊN ĐÃ ĐỐI CHIẾU", CitizenIdentityNumber = "001" + identityNumber[3..] };
        Assert.Equal(HttpStatusCode.BadRequest, (await w.Staff.PostAsJsonAsync(correction, updated with { HumanConfirmed = false })).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await outsider.Client.PostAsJsonAsync(correction, updated)).StatusCode);
        (await w.Staff.PostAsJsonAsync(correction, updated)).EnsureSuccessStatusCode();
        (await w.Staff.PostAsJsonAsync(correction, updated)).EnsureSuccessStatusCode();
        var stale = await w.Staff.PostAsJsonAsync(correction, updated with { FullName = "LẦN SỬA CŨ" });
        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        Assert.Contains("identity_confirmation_changed", await stale.Content.ReadAsStringAsync());
        var current = (await w.Staff.GetFromJsonAsync<ConfirmedIdentityView>(path + "/confirmed-identity"))!;
        Assert.Equal(updated, current.Identity);
        Assert.NotEqual(original.ConfirmedAt, current.ConfirmedAt);
        await using var scope = fixture.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetFixturePersistence();
        var audit = await db.SecurityAudit.SingleAsync(a => a.Event == "IdentityCorrected" && a.TargetId == w.Resident);
        Assert.Equal(w.StaffId, audit.UserId);
        db.Add(new Contract
        {
            RoomId = w.Room,
            OwnerSignerId = w.OwnerId,
            RepresentativeResidentId = w.Resident,
            Kind = ContractKind.Main,
            Status = ContractStatus.Draft,
            StartDate = Today,
            EndDate = Today.AddMonths(6),
            RentAmount = 1000000,
            Residents = [new() { ResidentId = w.Resident, ResidenceFrom = Today }]
        });
        await db.SaveChangesAsync();
        var linked = (await w.Staff.GetFromJsonAsync<ConfirmedIdentityView>(path + "/confirmed-identity"))!;
        Assert.False(linked.CanCorrect);
        Assert.Equal(updated, linked.Identity);
        var lockedPath = path + "/confirm?expectedConfirmedAt=" + Uri.EscapeDataString(linked.ConfirmedAt!.Value.ToString("O"));
        var locked = await w.Staff.PostAsJsonAsync(lockedPath, updated with { FullName = "KHÔNG ĐƯỢC ĐỔI" });
        Assert.Equal(HttpStatusCode.Conflict, locked.StatusCode);
        Assert.Contains("identity_locked_by_contract", await locked.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task GlobalOwnerOtherStaffExpiredAssignmentAndTenantAuthorizationIsEnforced()
    {
        var w = await Workspace(); var otherOwner = await User(Roles.Owner); var otherStaff = await User(Roles.Staff); var tenant = await User(Roles.Tenant);
        var path = $"/api/v1/capture/residents/{w.Resident}/confirm";
        // Owner has chain-wide visibility, but identity confirmation remains a Staff operation.
        Assert.Equal(HttpStatusCode.Forbidden, (await otherOwner.Client.PostAsJsonAsync(path, Identity())).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await otherStaff.Client.PostAsJsonAsync(path, Identity())).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await tenant.Client.GetAsync("/api/v1/capture/meter-tasks")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await otherOwner.Client.GetAsync($"/api/v1/capture/locations/{w.Location}/residents")).StatusCode);
        await using (var scope = fixture.Factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetFixturePersistence();
            await db.Set<StaffLocationAssignment>().Where(a => a.LocationId == w.Location && a.StaffUserId == w.StaffId)
                .ExecuteUpdateAsync(s => s.SetProperty(a => a.EndDate, Today.AddDays(-1)));
        }
        Assert.Equal(HttpStatusCode.NotFound, (await w.Staff.PostAsJsonAsync(path, Identity())).StatusCode);
    }
    private static byte[] Image(string value = "123.45")
    { using var image = new Mat(120, 300, MatType.CV_8UC3, Scalar.White); Cv2.PutText(image, value, new(15, 70), HersheyFonts.HersheySimplex, 1.2, Scalar.Black, 2); return image.ImEncode(".png"); }
    private static async Task<Guid> Evidence(HttpClient client, Guid task, byte[]? bytes = null)
    {
        using var content = new ByteArrayContent(bytes ?? Image()); content.Headers.ContentType = new("image/png");
        var response = await client.PutAsync($"/api/v1/capture/meter-tasks/{task}/evidence", content);
        Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync());
        return (await response.Content.ReadFromJsonAsync<IdResult>())!.Id;
    }
    [Fact]
    public Task MeterEvidenceStoredPrivatelyConfirmationIsIdempotentAndOnlyConfirmedUsageIsReturned()
        => ConfirmMeterWorkflowAsync(verifyMinioObject: true);

    internal async Task ConfirmMeterWorkflowAsync(bool verifyMinioObject)
    {
        var w = await Workspace();
        var invalidDisplay = await w.Owner.PostAsJsonAsync("/api/v1/capture/meters",
            new MeterInput(w.Room, "SYN-INVALID", UtilityType.Water, (MeterDisplay)99, 2, Today));
        Assert.Equal(HttpStatusCode.BadRequest, invalidDisplay.StatusCode);
        var initial = await Create(w.Owner, "meter-tasks", new MeterTaskInput(w.Meter, ReadingPurpose.Initial, Today.AddDays(-10), null));
        var initialEvidence = await Evidence(w.Staff, initial);
        var confirmPath = $"/api/v1/capture/meter-tasks/{initial}/confirm";
        Assert.Equal(HttpStatusCode.BadRequest, (await w.Staff.PostAsJsonAsync(confirmPath,
            new { humanConfirmed = true, evidenceId = initialEvidence })).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await w.Staff.PostAsJsonAsync(confirmPath,
            new MeterConfirmation(true, 100m, Guid.Empty))).StatusCode);
        var response = await w.Staff.PostAsJsonAsync($"/api/v1/capture/meter-tasks/{initial}/confirm", new MeterConfirmation(true, 100, initialEvidence));
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var baseline = await response.Content.ReadFromJsonAsync<ConfirmedReading>(); Assert.Null(baseline!.Consumption);
        var period = new DateOnly(Today.Year, Today.Month, 1);
        var periodic = await Create(w.Owner, "meter-tasks", new MeterTaskInput(w.Meter, ReadingPurpose.Periodic, Today, period));
        var evidence = await Evidence(w.Staff, periodic);
        var data = new MeterConfirmation(true, 126m, evidence);
        var outsider = await User(Roles.Staff);
        using var foreignPhoto = new ByteArrayContent(Image());
        foreignPhoto.Headers.ContentType = new("image/png");
        Assert.Equal(HttpStatusCode.NotFound, (await outsider.Client.PutAsync($"/api/v1/capture/meter-tasks/{periodic}/evidence", foreignPhoto)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await outsider.Client.PostAsJsonAsync($"/api/v1/capture/meter-tasks/{periodic}/confirm", data)).StatusCode);
        await using (var seed = fixture.Factory.Services.CreateAsyncScope())
        {
            var seedDb = seed.ServiceProvider.GetFixturePersistence();
            var task = await seedDb.Set<OperationalTask>().SingleAsync(x => x.Id == periodic);
            task.OcrProposedValue = 999m;
            task.OcrImageHash = (await seedDb.Set<MeterEvidence>().SingleAsync(x => x.Id == evidence)).ImageHash;
            task.OcrEngineVersion = "retired-meter-test";
            await seedDb.SaveChangesAsync();
        }
        var replies = await Task.WhenAll(Enumerable.Range(0, 3).Select(_ => w.Staff.PostAsJsonAsync($"/api/v1/capture/meter-tasks/{periodic}/confirm", data)));
        Assert.All(replies, r => Assert.Equal(HttpStatusCode.OK, r.StatusCode));
        var reading = await replies[0].Content.ReadFromJsonAsync<ConfirmedReading>(); Assert.Equal(26m, reading!.Consumption);
        Assert.Equal(MeterReadingStatus.Confirmed, reading.Status);
        var saved = await w.Owner.GetFromJsonAsync<ConfirmedReading>($"/api/v1/capture/readings/{reading.Id}");
        Assert.Equal(reading, saved);
        var completed = await w.Staff.GetFromJsonAsync<MeterTaskSummary>($"/api/v1/capture/meter-tasks/{periodic}");
        Assert.Equal(100m, completed!.PreviousValue);
        Assert.Equal(reading.Id, completed.ConfirmedReadingId);
        var allTasks = await w.Owner.GetFromJsonAsync<MeterTaskSummary[]>("/api/v1/capture/meter-tasks");
        Assert.Null(Assert.Single(allTasks!, x => x.Id == initial).PreviousValue);
        Assert.Equal(100m, Assert.Single(allTasks!, x => x.Id == periodic).PreviousValue);
        Assert.Equal(HttpStatusCode.NotFound, (await outsider.Client.GetAsync($"/api/v1/capture/readings/{reading.Id}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await outsider.Client.GetAsync($"/api/v1/capture/meter-tasks/{periodic}")).StatusCode);
        var tenant = await User(Roles.Tenant);
        Assert.Equal(HttpStatusCode.Forbidden, (await tenant.Client.GetAsync($"/api/v1/capture/readings/{reading.Id}")).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await w.Staff.PostAsJsonAsync($"/api/v1/capture/meter-tasks/{periodic}/confirm", data with { ConfirmedValue = 127 })).StatusCode);
        var file = await w.Staff.GetAsync($"/api/v1/capture/readings/{reading.Id}/evidence"); Assert.Equal(Image(), await file.Content.ReadAsByteArrayAsync());
        // Every Owner has chain-wide access, including private evidence through the authorized API.
        var otherOwner = await User(Roles.Owner); Assert.Equal(HttpStatusCode.OK, (await otherOwner.Client.GetAsync($"/api/v1/capture/readings/{reading.Id}/evidence")).StatusCode);
        await using var scope = fixture.Factory.Services.CreateAsyncScope(); var db = scope.ServiceProvider.GetFixturePersistence();
        Assert.Equal(1, await db.Set<MeterReading>().CountAsync(r => r.TaskId == periodic));
        Assert.Null((await db.Set<MeterReading>().SingleAsync(r => r.TaskId == periodic)).OcrProposedValue);
        Assert.Equal(MeterTaskStatus.Completed, (await db.Set<OperationalTask>().SingleAsync(a => a.Id == periodic)).MeterStatus);
        var stored = await db.Set<MeterEvidence>().SingleAsync(a => a.Id == evidence); Assert.True(stored.IsLinked); Assert.DoesNotContain("http", stored.ObjectKey);
        if (verifyMinioObject)
        {
            using var unauthenticated = new HttpClient();
            var privateObject = await unauthenticated.GetAsync(fixture.StorageUrl + "/capture-tests/" + stored.ObjectKey); Assert.Equal(HttpStatusCode.Forbidden, privateObject.StatusCode);
        }
    }
    [Fact]
    public async Task ConfirmedReadingCorrectionRequiresCurrentVersionAndRetainsEvidence()
    {
        var w = await Workspace();
        var initial = await Create(w.Owner, "meter-tasks", new MeterTaskInput(w.Meter, ReadingPurpose.Initial, Today.AddDays(-10), null));
        var initialEvidence = await Evidence(w.Staff, initial);
        (await w.Staff.PostAsJsonAsync($"/api/v1/capture/meter-tasks/{initial}/confirm", new MeterConfirmation(true, 100, initialEvidence))).EnsureSuccessStatusCode();
        var period = new DateOnly(Today.Year, Today.Month, 1);
        var periodic = await Create(w.Owner, "meter-tasks", new MeterTaskInput(w.Meter, ReadingPurpose.Periodic, Today, period));
        var proof = await Evidence(w.Staff, periodic);
        var route = $"/api/v1/capture/meter-tasks/{periodic}";
        var confirmed = await w.Staff.PostAsJsonAsync(route + "/confirm", new MeterConfirmation(true, 125m, proof));
        confirmed.EnsureSuccessStatusCode();
        var original = (await confirmed.Content.ReadFromJsonAsync<ConfirmedReading>())!;
        var task = (await w.Staff.GetFromJsonAsync<MeterTaskSummary>(route))!;
        Assert.True(task.CanCorrect);
        var replacement = Image("128");
        using var ocr = new ByteArrayContent(replacement);
        ocr.Headers.ContentType = new("image/png");
        // Manual retake must remain available without OCR.
        var recognized = await w.Staff.PostAsync($"/api/v1/ocr/meter-tasks/{periodic}", ocr);
        Assert.Equal(HttpStatusCode.NotFound, recognized.StatusCode);
        var newProof = await Evidence(w.Staff, periodic, replacement);
        // Abandoning a retake leaves the original reading and image untouched.
        Assert.Equal(original, await w.Staff.GetFromJsonAsync<ConfirmedReading>($"/api/v1/capture/readings/{original.Id}"));
        Assert.Equal(Image(), await (await w.Staff.GetAsync($"/api/v1/capture/readings/{original.Id}/evidence")).Content.ReadAsByteArrayAsync());
        var request = new MeterConfirmation(true, 128m, newProof, task.Version);
        Assert.Equal(HttpStatusCode.Conflict, (await w.Staff.PostAsJsonAsync(route + "/confirm", request with { EvidenceId = proof })).StatusCode);
        var fractional = await w.Staff.PostAsJsonAsync(route + "/confirm", request with { ConfirmedValue = 128.5m });
        Assert.Equal(HttpStatusCode.BadRequest, fractional.StatusCode);
        Assert.Contains("reading_integer_required", await fractional.Content.ReadAsStringAsync());
        var correction = await w.Staff.PostAsJsonAsync(route + "/confirm", request);
        correction.EnsureSuccessStatusCode();
        var result = (await correction.Content.ReadFromJsonAsync<ConfirmedReading>())!;
        Assert.Equal(original.Id, result.Id);
        Assert.Equal(28m, result.Consumption);
        Assert.Equal(MeterReadingStatus.Corrected, result.Status);
        Assert.Equal(HttpStatusCode.OK, (await w.Staff.PostAsJsonAsync(route + "/confirm", request)).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await w.Staff.PostAsJsonAsync(route + "/confirm", request with { ConfirmedValue = 129m })).StatusCode);
        var after = (await w.Staff.GetFromJsonAsync<MeterTaskSummary>(route))!;
        Assert.Equal(task.Version + 1, after.Version);
        var lockedBaseline = (await w.Staff.GetFromJsonAsync<MeterTaskSummary>($"/api/v1/capture/meter-tasks/{initial}"))!;
        Assert.False(lockedBaseline.CanCorrect);
        Assert.Equal("subsequent_reading", lockedBaseline.CorrectionLockReason);
        var image = await w.Staff.GetAsync($"/api/v1/capture/readings/{original.Id}/evidence");
        Assert.Equal(replacement, await image.Content.ReadAsByteArrayAsync());
    }

    [Fact]
    public async Task PeriodicReadingOnBaselineDateUsesConfirmedInitialValueWithoutAllowingMeterDecrease()
    {
        var w = await Workspace();
        var initial = await Create(w.Owner, "meter-tasks", new MeterTaskInput(w.Meter, ReadingPurpose.Initial, Today, null));
        var initialEvidence = await Evidence(w.Staff, initial);
        var baselineResponse = await w.Staff.PostAsJsonAsync($"/api/v1/capture/meter-tasks/{initial}/confirm", new MeterConfirmation(true, 100m, initialEvidence));
        baselineResponse.EnsureSuccessStatusCode();
        var baseline = (await baselineResponse.Content.ReadFromJsonAsync<ConfirmedReading>())!;
        Assert.Null(baseline.PreviousValue);
        Assert.Null(baseline.Consumption);

        var period = new DateOnly(Today.Year, Today.Month, 1);
        var periodic = await Create(w.Owner, "meter-tasks", new MeterTaskInput(w.Meter, ReadingPurpose.Periodic, Today, period));
        var pending = await w.Staff.GetFromJsonAsync<MeterTaskSummary>($"/api/v1/capture/meter-tasks/{periodic}");
        Assert.Equal(100m, pending!.PreviousValue);

        var evidence = await Evidence(w.Staff, periodic);
        var route = $"/api/v1/capture/meter-tasks/{periodic}/confirm";
        var decreased = await w.Staff.PostAsJsonAsync(route, new MeterConfirmation(true, 99m, evidence));
        Assert.Equal(HttpStatusCode.Conflict, decreased.StatusCode);
        Assert.Contains("meter_reset_or_rollover_requires_review", await decreased.Content.ReadAsStringAsync());

        var confirmed = await w.Staff.PostAsJsonAsync(route, new MeterConfirmation(true, 126m, evidence));
        confirmed.EnsureSuccessStatusCode();
        var saved = (await confirmed.Content.ReadFromJsonAsync<ConfirmedReading>())!;
        Assert.Equal(100m, saved.PreviousValue);
        Assert.Equal(126m, saved.ConfirmedValue);
        Assert.Equal(26m, saved.Consumption);
        var replay = await w.Staff.PostAsJsonAsync(route, new MeterConfirmation(true, 126m, evidence));
        replay.EnsureSuccessStatusCode();
        Assert.Equal(saved.Id, (await replay.Content.ReadFromJsonAsync<ConfirmedReading>())!.Id);
        await using var scope = fixture.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetFixturePersistence();
        Assert.Equal(1, await db.Set<MeterReading>().CountAsync(r => r.TaskId == periodic));
        Assert.Equal(MeterTaskStatus.Completed, (await db.Set<OperationalTask>().SingleAsync(t => t.Id == periodic)).MeterStatus);
    }
    [Fact]
    public async Task MeterConfirmationSeparatesFutureDateAndFractionalValueAndAcceptsZero()
    {
        var w = await Workspace();
        var future = await Create(w.Owner, "meter-tasks", new MeterTaskInput(w.Meter, ReadingPurpose.Initial, Today.AddDays(1), null));
        var futureProof = await Evidence(w.Staff, future);
        var futureResponse = await w.Staff.PostAsJsonAsync($"/api/v1/capture/meter-tasks/{future}/confirm", new MeterConfirmation(true, 14m, futureProof));
        Assert.Equal(HttpStatusCode.BadRequest, futureResponse.StatusCode);
        Assert.Contains("reading_date_in_future", await futureResponse.Content.ReadAsStringAsync());
        w = await Workspace();
        var current = await Create(w.Owner, "meter-tasks", new MeterTaskInput(w.Meter, ReadingPurpose.Initial, Today, null));
        var proof = await Evidence(w.Staff, current);
        var route = $"/api/v1/capture/meter-tasks/{current}/confirm";
        var fractional = await w.Staff.PostAsJsonAsync(route, new MeterConfirmation(true, 14.5m, proof));
        Assert.Equal(HttpStatusCode.BadRequest, fractional.StatusCode);
        Assert.Contains("reading_integer_required", await fractional.Content.ReadAsStringAsync());
        var response = await w.Staff.PostAsJsonAsync(route, new MeterConfirmation(true, 0m, proof));
        response.EnsureSuccessStatusCode();
        Assert.Equal(0m, (await response.Content.ReadFromJsonAsync<ConfirmedReading>())!.ConfirmedValue);
    }
    [Fact]
    public async Task MissingBaselineWrongEvidenceAndUnconfirmedOrNegativeReadingCannotCompleteTask()
    {
        var w = await Workspace();
        var task = await Create(w.Owner, "meter-tasks", new MeterTaskInput(w.Meter, ReadingPurpose.Periodic, Today, new(Today.Year, Today.Month, 1)));
        var evidence = await Evidence(w.Staff, task); var route = $"/api/v1/capture/meter-tasks/{task}/confirm";
        Assert.Equal(HttpStatusCode.BadRequest, (await w.Staff.PostAsJsonAsync(route, new MeterConfirmation(false, 10, evidence))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await w.Staff.PostAsJsonAsync(route, new MeterConfirmation(true, -1, evidence))).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await w.Staff.PostAsJsonAsync(route, new MeterConfirmation(true, 10, Guid.NewGuid()))).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await w.Staff.PostAsJsonAsync(route, new MeterConfirmation(true, 10, evidence))).StatusCode);
        await using var scope = fixture.Factory.Services.CreateAsyncScope(); var db = scope.ServiceProvider.GetFixturePersistence();
        Assert.False(await db.Set<MeterReading>().AnyAsync(r => r.TaskId == task));
        Assert.Equal(MeterTaskStatus.Assigned, (await db.Set<OperationalTask>().SingleAsync(a => a.Id == task)).MeterStatus);
    }
    [Fact]
    public async Task PartialStorageFailureLeavesDurableCleanupIntentAndCannotCreateConfirmedReading()
    {
        var w = await Workspace();
        var task = await Create(w.Owner, "meter-tasks", new MeterTaskInput(w.Meter, ReadingPurpose.Initial, Today, null));
        await using var services = fixture.Factory.Services.CreateAsyncScope();
        var db = services.ServiceProvider.GetFixturePersistence();
        var realStorage = services.ServiceProvider.GetRequiredService<IObjectStorage>();
        // Simulate a provider accepting bytes, then losing its response. The intent must still recover it.
        var failing = new FailingPutStorage(realStorage);
        using var host = fixture.Factory.WithWebHostBuilder(b => b.ConfigureTestServices(s => s.AddSingleton<IObjectStorage>(failing)));
        using var client = host.CreateClient();
        var email = (await db.Users.SingleAsync(u => u.Id == w.StaffId)).Email;
        var login = await client.PostAsJsonAsync("/api/v1/auth/login", new { email, password = Password });
        login.EnsureSuccessStatusCode();
        var session = await login.Content.ReadFromJsonAsync<LoginResult>(); client.DefaultRequestHeaders.Authorization = new("Bearer", session!.AccessToken);
        using var content = new ByteArrayContent(Image()); content.Headers.ContentType = new("image/png");
        Assert.Equal(HttpStatusCode.InternalServerError, (await client.PutAsync($"/api/v1/capture/meter-tasks/{task}/evidence", content)).StatusCode);
        var intent = await db.Set<MeterEvidence>().SingleAsync(e => e.TaskId == task);
        Assert.False(intent.IsUploaded); Assert.False(intent.IsLinked); Assert.False(await db.Set<MeterReading>().AnyAsync(r => r.TaskId == task));
        var confirm = await w.Staff.PostAsJsonAsync($"/api/v1/capture/meter-tasks/{task}/confirm", new MeterConfirmation(true, 10, intent.Id));
        Assert.Equal(HttpStatusCode.Conflict, confirm.StatusCode);
        intent.CleanupAfter = DateTimeOffset.UtcNow.AddMinutes(-1); await db.SaveChangesAsync();
        await MeterEvidenceCleanup.CleanupAsync(services.ServiceProvider.GetRequiredService<BHomePersistenceContext>(), realStorage, default);
        Assert.False(await db.Set<MeterEvidence>().AnyAsync(e => e.Id == intent.Id));
        await Assert.ThrowsAnyAsync<Exception>(() => realStorage.CopyToAsync(intent.ObjectKey, Stream.Null, default));
    }
    private sealed class FailingPutStorage(IObjectStorage inner) : IObjectStorage
    {
        public async Task PutAsync(string key, Stream data, long length, string type, CancellationToken token)
        { await inner.PutAsync(key, data, length, type, token); throw new IOException("SYNTHETIC_PROVIDER_FAILURE"); }
        public Task CopyToAsync(string key, Stream output, CancellationToken token) => inner.CopyToAsync(key, output, token);
        public Task DeleteAsync(string key, CancellationToken token) => inner.DeleteAsync(key, token);
    }
}

public sealed class CaptureFixture : IAsyncLifetime
{
    private PostgreSqlContainer? postgres;
    private readonly bool externallyManaged;
    public CaptureFixture() { }
    internal CaptureFixture(WebApplicationFactory<Program> supplied, string storageUrl)
    { Factory = supplied; StorageUrl = storageUrl; externallyManaged = true; }
    private readonly string storagePassword = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32));
    // Child WebApplicationFactory hosts share this fixture's encrypted records.
    // Generate keys once per fixture, not each time configuration is rebuilt.
    private readonly string encryptionKey = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32));
    private readonly string hmacKey = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32));
    private IContainer? minio;
    private ApiFactory? root;
    public WebApplicationFactory<Program> Factory { get; private set; } = null!;
    public string StorageUrl { get; private set; } = "";
    public async Task InitializeAsync()
    {
        if (externallyManaged) return;
        postgres = new PostgreSqlBuilder("postgres:16-alpine").Build();
        minio = new ContainerBuilder("bhome/minio-local:2025-10-15").WithEnvironment("MINIO_ROOT_USER", "synthetic-test")
            .WithEnvironment("MINIO_ROOT_PASSWORD", storagePassword).WithCommand("server", "/data").WithPortBinding(9000, true)
            .WithWaitStrategy(Wait.ForUnixContainer().UntilHttpRequestIsSucceeded(r => r.ForPort(9000).ForPath("/minio/health/live"))).Build();
        await Task.WhenAll(postgres.StartAsync(), minio.StartAsync());
        var endpoint = $"{minio.Hostname}:{minio.GetMappedPublicPort(9000)}"; StorageUrl = "http://" + endpoint;
        using var storage = new MinioClient().WithEndpoint(endpoint).WithCredentials("synthetic-test", storagePassword).Build();
        await storage.MakeBucketAsync(new MakeBucketArgs().WithBucket("capture-tests"));
        root = new ApiFactory { ConnectionString = postgres.GetConnectionString() };
        Factory = root.WithWebHostBuilder(b => b.ConfigureAppConfiguration((_, c) => c.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["IdentityProtection:ActiveEncryptionVersion"] = "test",
            ["IdentityProtection:ActiveHmacVersion"] = "test",
            ["IdentityProtection:EncryptionKeys:test"] = encryptionKey,
            ["IdentityProtection:HmacKeys:test"] = hmacKey,
            ["ObjectStorage:Endpoint"] = endpoint,
            ["ObjectStorage:UseSsl"] = "false",
            ["ObjectStorage:Bucket"] = "capture-tests",
            ["ObjectStorage:AccessKey"] = "synthetic-test",
            ["ObjectStorage:SecretKey"] = storagePassword
        })));
        await using var scope = Factory.Services.CreateAsyncScope(); await scope.ServiceProvider.GetRequiredService<BHomePersistenceContext>().Database.MigrateAsync();
    }
    public async Task DisposeAsync()
    {
        if (externallyManaged) return;
        try
        {
            if (Factory is not null) await Factory.DisposeAsync();
        }
        finally
        {
            try
            {
                if (root is not null) await root.DisposeAsync();
            }
            finally
            {
                try
                {
                    if (minio is not null) await minio.DisposeAsync();
                }
                finally { if (postgres is not null) await postgres.DisposeAsync(); }
            }
        }
    }
}
