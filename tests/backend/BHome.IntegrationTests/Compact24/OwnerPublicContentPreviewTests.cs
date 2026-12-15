using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using BHome.Application.IdentityAccess;
using BHome.Application.Storage;
using BHome.Application.Operations;
using BHome.Application.PropertyManagement;
using BHome.Domain.PropertyManagement;
using BHome.LocalDevelopment;
using OpenCvSharp;
using Npgsql;
using BHome.Infrastructure.Persistence.Compact24;
using BHome.Infrastructure.Persistence.Compact24.Migrations;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.Extensions.DependencyInjection;

namespace BHome.IntegrationTests.Compact24;

[Trait("Category", "CompactPostgres")]
public sealed class OwnerPublicContentPreviewTests(Compact24WorkflowFixture fixture) : IClassFixture<Compact24WorkflowFixture>
{
    private static readonly Guid LocationId = Compact24SampleSeed.Id(10);
    private static readonly Guid RoomId = Compact24SampleSeed.Id(40);
    private static string LocationRoot => $"/api/v1/public-content/locations/{LocationId}";
    private static string RoomRoot => $"/api/v1/public-content/rooms/{RoomId}";
    private static string GuestLocation => $"/api/v1/public/locations/{LocationId}";
    private static string GuestRoom => $"/api/v1/public/rooms/{RoomId}";

    private async Task<HttpClient> Setup()
    {
        await Compact24SampleSeed.RunAsync(fixture.Capture.Factory.Services, "Development", WorkflowTestUsers.Password);
        var owner = await Login("owner.sample@example.invalid");
        (await owner.PostAsync(LocationRoot + "/unpublish", null)).EnsureSuccessStatusCode();
        await Sql("UPDATE locations SET is_active=true WHERE id=@id", LocationId);
        await Sql("UPDATE rooms SET status=0 WHERE id=@id", RoomId);
        (await owner.PutAsJsonAsync(LocationRoot, new LocationPublicContentWrite("Approved location", ["Wifi"], null, "public@example.invalid"))).EnsureSuccessStatusCode();
        (await owner.PutAsJsonAsync(RoomRoot, new RoomPublicContentWrite("Approved room", ["Wifi"], 2500000))).EnsureSuccessStatusCode();
        return owner;
    }
    private async Task Sql(string sql, Guid id)
    {
        await using var connection = new NpgsqlConnection(fixture.Connection); await connection.OpenAsync();
        await using var command = new NpgsqlCommand(sql, connection); command.Parameters.AddWithValue("id", id); await command.ExecuteNonQueryAsync();
    }

    [CompactPostgresFact]
    public async Task RoomBulkPreservesExistingDraftAndReportsEachTargetWithoutPublishing()
    {
        using var owner = await Setup();
        using var staff = await Login("staff.sample@example.invalid");
        using var guest = fixture.Capture.Factory.CreateClient();
        var endpoint = LocationRoot + "/rooms/bulk";
        var original = (await owner.GetFromJsonAsync<RoomPublicContent>(RoomRoot))!;
        var missing = Guid.NewGuid();
        var selected = new[]
        {
            new PublicRoomBulkTarget(RoomId, original.Version),
            new PublicRoomBulkTarget(missing, 1)
        };
        var fill = new PublicRoomBulkRequest(selected, "Manual", null, null,
            ["description", "amenities"], true, "Shared approved description", ["Parking"]);
        Assert.Equal(HttpStatusCode.Forbidden,
            (await staff.PostAsJsonAsync(endpoint + "/preview", fill)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized,
            (await guest.PostAsJsonAsync(endpoint + "/apply", fill)).StatusCode);
        var preserve = (await (await owner.PostAsJsonAsync(endpoint + "/preview", fill))
            .Content.ReadFromJsonAsync<PublicRoomBulkPreview>())!;
        Assert.Equal("Skipped", preserve.Rooms[0].Status);
        Assert.Equal("Conflict", preserve.Rooms[1].Status);
        Assert.Equal("Approved room", (await owner.GetFromJsonAsync<RoomPublicContent>(RoomRoot))!.Description);

        var overwrite = fill with { FillEmptyOnly = false };
        var preview = (await (await owner.PostAsJsonAsync(endpoint + "/preview", overwrite))
            .Content.ReadFromJsonAsync<PublicRoomBulkPreview>())!;
        Assert.Equal("Ready", preview.Rooms[0].Status);
        Assert.Equal("Conflict", preview.Rooms[1].Status);
        Assert.Contains(preview.Rooms[0].Changes, x => x.Field == "description" &&
            x.OldValue == "Approved room" && x.NewValue == "Shared approved description" && x.Conflict);
        var result = (await (await owner.PostAsJsonAsync(endpoint + "/apply", overwrite with
        {
            PreviewHash = preview.PreviewHash
        })).Content.ReadFromJsonAsync<PublicRoomBulkResult>())!;
        Assert.Equal("Applied", result.Rooms[0].Status);
        Assert.Equal("Conflict", result.Rooms[1].Status);
        Assert.Equal("Shared approved description", (await owner.GetFromJsonAsync<RoomPublicContent>(RoomRoot))!.Description);
        Assert.Equal(HttpStatusCode.NotFound, (await guest.GetAsync(GuestRoom)).StatusCode);
        var repeated = (await (await owner.PostAsJsonAsync(endpoint + "/apply", overwrite with
        {
            PreviewHash = preview.PreviewHash
        })).Content.ReadFromJsonAsync<PublicRoomBulkResult>())!;
        Assert.Equal("Conflict", repeated.Rooms[0].Status);
        Assert.Equal("stale_version", repeated.Rooms[0].Issue);
        Assert.Equal("Shared approved description", (await owner.GetFromJsonAsync<RoomPublicContent>(RoomRoot))!.Description);
    }

    [CompactPostgresFact]
    public async Task RoomBulkSourceVersionPreventsCopyingStaleRoomData()
    {
        using var owner = await Setup();
        var rooms = (await owner.GetFromJsonAsync<RoomPublicContent[]>(LocationRoot + "/rooms"))!;
        var source = Assert.Single(rooms, x => x.RoomId == RoomId);
        var target = rooms.First(x => x.RoomId != RoomId);
        var input = new PublicRoomBulkRequest([new(target.RoomId, target.Version)], "Room",
            source.RoomId, source.Version, ["description", "amenities"], false);
        var endpoint = LocationRoot + "/rooms/bulk";
        var preview = (await (await owner.PostAsJsonAsync(endpoint + "/preview", input))
            .Content.ReadFromJsonAsync<PublicRoomBulkPreview>())!;
        Assert.Equal("Ready", Assert.Single(preview.Rooms).Status);
        var applied = (await (await owner.PostAsJsonAsync(endpoint + "/apply",
            input with { PreviewHash = preview.PreviewHash })).Content.ReadFromJsonAsync<PublicRoomBulkResult>())!;
        Assert.Equal("Applied", Assert.Single(applied.Rooms).Status);
        Assert.Equal("Approved room", (await owner.GetFromJsonAsync<RoomPublicContent>(
            $"/api/v1/public-content/rooms/{target.RoomId}"))!.Description);

        (await owner.PutAsJsonAsync(RoomRoot, new RoomPublicContentWrite("New source", ["Parking"], 2000000)))
            .EnsureSuccessStatusCode();
        var currentTarget = (await owner.GetFromJsonAsync<RoomPublicContent>(
            $"/api/v1/public-content/rooms/{target.RoomId}"))!;
        var staleRequest = input with { Targets = [new(target.RoomId, currentTarget.Version)] };
        var stale = (await (await owner.PostAsJsonAsync(endpoint + "/preview", staleRequest))
            .Content.ReadFromJsonAsync<PublicRoomBulkPreview>())!;
        Assert.Equal("Conflict", Assert.Single(stale.Rooms).Status);
        Assert.Equal("stale_source_version", Assert.Single(stale.Rooms).Issue);
        Assert.Equal("Approved room", (await owner.GetFromJsonAsync<RoomPublicContent>(
            $"/api/v1/public-content/rooms/{target.RoomId}"))!.Description);
    }

    [CompactPostgresFact]
    public async Task BulkPublicationRequiresParentAndExplicitApprovalAndCanHideRoom()
    {
        using var owner = await Setup();
        using var guest = fixture.Capture.Factory.CreateClient();
        var endpoint = LocationRoot + "/rooms/bulk";
        var room = (await owner.GetFromJsonAsync<RoomPublicContent>(RoomRoot))!;
        var publish = new PublicRoomBulkRequest([new(RoomId, room.Version)], "Publish",
            null, null, [], true);
        var blocked = (await (await owner.PostAsJsonAsync(endpoint + "/preview", publish))
            .Content.ReadFromJsonAsync<PublicRoomBulkPreview>())!;
        Assert.Equal("public_location_not_published", Assert.Single(blocked.Rooms).Issue);
        Assert.Equal(HttpStatusCode.NotFound, (await guest.GetAsync(GuestRoom)).StatusCode);

        (await owner.PostAsync(LocationRoot + "/publish", null)).EnsureSuccessStatusCode();
        var approval = (await (await owner.PostAsJsonAsync(endpoint + "/preview", publish))
            .Content.ReadFromJsonAsync<PublicRoomBulkPreview>())!;
        Assert.Equal("Ready", Assert.Single(approval.Rooms).Status);
        Assert.Equal(HttpStatusCode.NotFound, (await guest.GetAsync(GuestRoom)).StatusCode);
        var publishing = await owner.PostAsJsonAsync(endpoint + "/apply",
            publish with { PreviewHash = approval.PreviewHash });
        var published = (await publishing.Content.ReadFromJsonAsync<PublicRoomBulkResult>())!;
        Assert.Equal("Applied", Assert.Single(published.Rooms).Status);
        Assert.Equal(HttpStatusCode.OK, (await guest.GetAsync(GuestRoom)).StatusCode);

        (await owner.PutAsJsonAsync(RoomRoot, new RoomPublicContentWrite(
            "Nội dung mới sau khi đã đăng", ["Wifi"], 2200000))).EnsureSuccessStatusCode();
        var oldPublic = (await guest.GetFromJsonAsync<RoomPublicContent>(GuestRoom))!;
        Assert.Equal("Approved room", oldPublic.Description);
        room = (await owner.GetFromJsonAsync<RoomPublicContent>(RoomRoot))!;
        var republish = publish with { Targets = [new(RoomId, room.Version)] };
        var updatePreview = (await (await owner.PostAsJsonAsync(endpoint + "/preview", republish))
            .Content.ReadFromJsonAsync<PublicRoomBulkPreview>())!;
        Assert.Equal("Ready", Assert.Single(updatePreview.Rooms).Status);
        var refresh = await owner.PostAsJsonAsync(endpoint + "/apply",
            republish with { PreviewHash = updatePreview.PreviewHash });
        refresh.EnsureSuccessStatusCode();
        Assert.Equal("Nội dung mới sau khi đã đăng",
            (await guest.GetFromJsonAsync<RoomPublicContent>(GuestRoom))!.Description);

        room = (await owner.GetFromJsonAsync<RoomPublicContent>(RoomRoot))!;
        var unpublish = new PublicRoomBulkRequest([new(RoomId, room.Version)], "Unpublish",
            null, null, [], true);
        var removal = (await (await owner.PostAsJsonAsync(endpoint + "/preview", unpublish))
            .Content.ReadFromJsonAsync<PublicRoomBulkPreview>())!;
        Assert.Equal("Ready", Assert.Single(removal.Rooms).Status);
        var hiding = await owner.PostAsJsonAsync(endpoint + "/apply",
            unpublish with { PreviewHash = removal.PreviewHash });
        var hidden = (await hiding.Content.ReadFromJsonAsync<PublicRoomBulkResult>())!;
        Assert.Equal("Applied", Assert.Single(hidden.Rooms).Status);
        Assert.Equal(HttpStatusCode.NotFound, (await guest.GetAsync(GuestRoom)).StatusCode);
    }

    [CompactPostgresFact]
    public async Task RoomDefaultsBulkAppliesOnlyToMatchingRoomsAndIsIdempotent()
    {
        using var owner = await Setup();
        var defaultsResponse = await owner.PostAsJsonAsync(
            $"/api/v1/locations/{LocationId}/room-defaults",
            new LocalRoomDefaultsWrite("FE09 Studio", "Gợi ý studio", new SharedRoomDefaults(
                2, 20m, ["Wifi", "Máy lạnh"], 2300000m), null));
        defaultsResponse.EnsureSuccessStatusCode();
        var defaults = (await defaultsResponse.Content.ReadFromJsonAsync<SetupDocument>())!;

        var roomResponse = await owner.PostAsJsonAsync("/api/v1/rooms", new RoomWrite(
            LocationId, "FE09-ROOM", null, 2, RoomStatus.Available, Reason: "FE09 test"));
        roomResponse.EnsureSuccessStatusCode();
        var physical = (await roomResponse.Content.ReadFromJsonAsync<RoomDto>())!;

        var configure = await owner.PutAsJsonAsync(
            $"/api/v1/locations/{LocationId}/rooms/{physical.Id}/configuration",
            new RoomConfigurationEdit(physical.RoomNumber, physical.Floor, physical.Capacity,
                RoomStatus.Available, physical.Version, 0, "Associate FE09 studio",
                defaults.Id, defaults.Version));
        configure.EnsureSuccessStatusCode();

        var page = $"/api/v1/public-content/rooms/{physical.Id}";
        var room = (await owner.GetFromJsonAsync<RoomPublicContent>(page))!;
        var request = new PublicRoomBulkRequest([new(physical.Id, room.Version)], "RoomDefaults",
            defaults.Id, defaults.Version, ["description", "amenities", "indicativePrice"], true);
        var endpoint = LocationRoot + "/rooms/bulk";
        var previewResponse = await owner.PostAsJsonAsync(endpoint + "/preview", request);
        Assert.True(previewResponse.IsSuccessStatusCode,
            $"Preview returned {previewResponse.StatusCode}: {await previewResponse.Content.ReadAsStringAsync()}");
        var preview = (await previewResponse.Content.ReadFromJsonAsync<PublicRoomBulkPreview>())!;
        Assert.Equal("Ready", Assert.Single(preview.Rooms).Status);
        Assert.Equal(3, Assert.Single(preview.Rooms).Changes.Count);

        var result = (await (await owner.PostAsJsonAsync(endpoint + "/apply", request with
        {
            PreviewHash = preview.PreviewHash
        })).Content.ReadFromJsonAsync<PublicRoomBulkResult>())!;
        Assert.Equal("Applied", Assert.Single(result.Rooms).Status);
        var updated = (await owner.GetFromJsonAsync<RoomPublicContent>(page))!;
        Assert.Equal("Gợi ý studio", updated.Description);
        Assert.Equal(["Wifi", "Máy lạnh"], updated.Amenities);
        // The effective Location RENT policy is 3,000,000; RoomDefaults.referenceRent
        // is only a template hint and cannot override a real policy.
        Assert.Equal(3000000m, updated.IndicativePrice);
        Assert.False(updated.Published);

        var repeat = request with { Targets = [new(physical.Id, updated.Version)] };
        var secondPreview = (await (await owner.PostAsJsonAsync(endpoint + "/preview", repeat))
            .Content.ReadFromJsonAsync<PublicRoomBulkPreview>())!;
        Assert.Equal("Skipped", Assert.Single(secondPreview.Rooms).Status);
        Assert.Equal(updated.Version, (await owner.GetFromJsonAsync<RoomPublicContent>(page))!.Version);
    }

    [CompactPostgresFact]
    public async Task SnapshotBackfillPreservesExistingPublicationAndIsRepeatable()
    {
        using var owner = await Setup(); using var guest = fixture.Capture.Factory.CreateClient();
        (await owner.PostAsync(LocationRoot + "/publish", null)).EnsureSuccessStatusCode();
        await Sql("UPDATE locations SET public_profile=public_profile-'published' WHERE id=@id", LocationId);
        var before = await guest.GetStringAsync(GuestLocation);
        await using var db = new Compact24DbContext(new DbContextOptionsBuilder<Compact24DbContext>().UseNpgsql(fixture.Connection).Options);
        var commands = db.GetService<IMigrationsSqlGenerator>().Generate(new PublicContentSnapshots().UpOperations, db.Model);
        await using var connection = new NpgsqlConnection(fixture.Connection); await connection.OpenAsync();
        for (var run = 0; run < 2; run++)
            foreach (var command in commands)
            {
                await using var sql = new NpgsqlCommand(command.CommandText, connection); await sql.ExecuteNonQueryAsync();
            }
        Assert.Equal(before, await guest.GetStringAsync(GuestLocation));
        (await owner.PutAsJsonAsync(LocationRoot, new LocationPublicContentWrite("After upgrade draft", [], null, "public@example.invalid"))).EnsureSuccessStatusCode();
        Assert.Equal(before, await guest.GetStringAsync(GuestLocation));
    }

    [CompactPostgresTheory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task DraftAndHiddenArePrivateAndPublishedSnapshotsChangeOnlyOnPublish(bool room)
    {
        using var owner = await Setup(); using var guest = fixture.Capture.Factory.CreateClient();
        var root = room ? RoomRoot : LocationRoot; var url = room ? GuestRoom : GuestLocation;
        Assert.Equal(HttpStatusCode.NotFound, (await guest.GetAsync(url)).StatusCode);
        (await owner.PostAsync(LocationRoot + "/publish", null)).EnsureSuccessStatusCode();
        (await owner.PostAsync(root + "/publish", null)).EnsureSuccessStatusCode();
        var before = await guest.GetStringAsync(url);
        var update = room
            ? await owner.PutAsJsonAsync(root, new RoomPublicContentWrite("New draft room", ["Parking"], 3000000))
            : await owner.PutAsJsonAsync(root, new LocationPublicContentWrite("New draft location", ["Parking"], null, "next@example.invalid"));
        update.EnsureSuccessStatusCode();
        Assert.Equal(before, await guest.GetStringAsync(url));
        Assert.Contains("New draft", await owner.GetStringAsync(root));
        (await owner.PostAsync(root + "/publish", null)).EnsureSuccessStatusCode();
        Assert.Contains("New draft", await guest.GetStringAsync(url));
        (await owner.PostAsync(root + "/unpublish", null)).EnsureSuccessStatusCode();
        (await owner.PostAsync(root + "/unpublish", null)).EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.NotFound, (await guest.GetAsync(url)).StatusCode);
        Assert.Contains("New draft", await owner.GetStringAsync(root));
        if (room) (await owner.PostAsync(LocationRoot + "/publish", null)).EnsureSuccessStatusCode();
        (await owner.PostAsync(root + "/publish", null)).EnsureSuccessStatusCode();
        (await owner.PostAsync(root + "/publish", null)).EnsureSuccessStatusCode();
        Assert.Contains("New draft", await guest.GetStringAsync(url));
    }

    [CompactPostgresFact]
    public async Task ParentPublicationAndOperationGateEveryRoomRoute()
    {
        using var owner = await Setup(); using var guest = fixture.Capture.Factory.CreateClient();
        Assert.Equal(HttpStatusCode.Conflict, (await owner.PostAsync(RoomRoot + "/publish", null)).StatusCode);
        (await owner.PostAsync(LocationRoot + "/publish", null)).EnsureSuccessStatusCode();
        (await owner.PostAsync(RoomRoot + "/publish", null)).EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.OK, (await guest.GetAsync(GuestRoom)).StatusCode);
        await Sql("UPDATE locations SET is_active=false WHERE id=@id", LocationId);
        Assert.Equal(HttpStatusCode.NotFound, (await guest.GetAsync(GuestRoom)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await guest.GetAsync(GuestLocation)).StatusCode);
        Assert.Empty((await guest.GetFromJsonAsync<RoomPublicContent[]>(GuestLocation + "/rooms"))!);
        Assert.Equal(HttpStatusCode.Conflict, (await owner.PostAsync(LocationRoot + "/publish", null)).StatusCode);
        await Sql("UPDATE locations SET is_active=true WHERE id=@id", LocationId);
        (await owner.PostAsync(LocationRoot + "/unpublish", null)).EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.NotFound, (await guest.GetAsync(GuestRoom)).StatusCode);
        Assert.Empty((await guest.GetFromJsonAsync<RoomPublicContent[]>(GuestLocation + "/rooms"))!);
    }

    [CompactPostgresTheory]
    [InlineData(0, "Available")]
    [InlineData(1, "OnHold")]
    [InlineData(2, "Occupied")]
    [InlineData(3, "Unavailable")]
    public async Task VacancyUsesLiveBackendRoomStatus(int status, string expected)
    {
        using var owner = await Setup(); using var guest = fixture.Capture.Factory.CreateClient();
        (await owner.PostAsync(LocationRoot + "/publish", null)).EnsureSuccessStatusCode();
        (await owner.PostAsync(RoomRoot + "/publish", null)).EnsureSuccessStatusCode();
        await Sql($"UPDATE rooms SET status={status} WHERE id=@id", RoomId);
        Assert.Equal(expected, (await guest.GetFromJsonAsync<RoomPublicContent>(GuestRoom))!.Vacancy);
        await Sql("UPDATE rooms SET status=0 WHERE id=@id", RoomId);
    }

    [CompactPostgresFact]
    public async Task GuestSearchFiltersOnlyApprovedRoomsAcrossLocationsAndRetainsSnapshot()
    {
        using var owner = await Setup();
        using var guest = fixture.Capture.Factory.CreateClient();
        var baseUrl = $"/api/v1/public/rooms?locationId={LocationId}";
        using (var scope = fixture.Capture.Factory.Services.CreateScope())
            _ = await scope.ServiceProvider.GetRequiredService<IOperationsRepository>()
                .SearchPublishedRoomsAsync(new PublicRoomSearchQuery { LocationId = LocationId }, default);
        Assert.DoesNotContain((await guest.GetFromJsonAsync<PublicRoomSearchPage>(baseUrl))!.Items,
            r => r.RoomId == RoomId);

        (await owner.PostAsync(LocationRoot + "/publish", null)).EnsureSuccessStatusCode();
        (await owner.PostAsync(RoomRoot + "/publish", null)).EnsureSuccessStatusCode();
        var page = (await guest.GetFromJsonAsync<PublicRoomSearchPage>(
            baseUrl + "&q=Approved&minPrice=2000000&maxPrice=3000000&capacity=1&amenity=Wifi&vacancy=Available&sort=priceAsc&page=1&pageSize=1"))!;
        Assert.Equal(1, page.Total);
        var room = Assert.Single(page.Items);
        Assert.Equal(RoomId, room.RoomId);
        Assert.Equal(2500000m, room.IndicativePrice);
        Assert.False(string.IsNullOrWhiteSpace(room.LocationName));
        Assert.False(string.IsNullOrWhiteSpace(room.LocationAddress));
        Assert.Equal(0, room.Version);
        Assert.Contains((await guest.GetFromJsonAsync<PublicRoomSearchPage>("/api/v1/public/rooms"))!.Items,
            item => item.RoomId == RoomId);
        Assert.DoesNotContain((await guest.GetFromJsonAsync<PublicRoomSearchPage>(baseUrl + "&q=%25"))!.Items,
            item => item.RoomId == RoomId);
        await Sql("UPDATE rooms SET status=2 WHERE id=@id", RoomId);
        Assert.DoesNotContain((await guest.GetFromJsonAsync<PublicRoomSearchPage>(baseUrl + "&vacancy=Available"))!.Items,
            item => item.RoomId == RoomId);
        Assert.Contains((await guest.GetFromJsonAsync<PublicRoomSearchPage>(baseUrl + "&vacancy=Occupied"))!.Items,
            item => item.RoomId == RoomId);
        await Sql("UPDATE rooms SET status=0 WHERE id=@id", RoomId);

        (await owner.PutAsJsonAsync(RoomRoot, new RoomPublicContentWrite("Unapproved draft",
            ["Elevator"], 3500000m))).EnsureSuccessStatusCode();
        var stillApproved = (await guest.GetFromJsonAsync<PublicRoomSearchPage>(baseUrl + "&amenity=Wifi"))!;
        Assert.Contains(stillApproved.Items, item => item.RoomId == RoomId && item.Description == "Approved room");
        Assert.DoesNotContain((await guest.GetFromJsonAsync<PublicRoomSearchPage>(baseUrl + "&amenity=Elevator"))!.Items,
            item => item.RoomId == RoomId);
        Assert.DoesNotContain((await guest.GetFromJsonAsync<PublicRoomSearchPage>(baseUrl + "&minPrice=3000000"))!.Items,
            item => item.RoomId == RoomId);
        Assert.Equal(HttpStatusCode.BadRequest, (await guest.GetAsync(baseUrl + "&minPrice=300&maxPrice=100")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await guest.GetAsync(baseUrl + "&sort=unsafe")).StatusCode);
        (await owner.PostAsync(LocationRoot + "/unpublish", null)).EnsureSuccessStatusCode();
        Assert.DoesNotContain((await guest.GetFromJsonAsync<PublicRoomSearchPage>(baseUrl))!.Items,
            item => item.RoomId == RoomId);
    }

    [CompactPostgresFact]
    public async Task SuggestionsAndPublishedRoomTypeAreaUseRecordedRoomDefaultsAtApprovalTime()
    {
        using var owner = await Setup();
        using var guest = fixture.Capture.Factory.CreateClient();
        using var staff = await Login("staff.sample@example.invalid");
        var suggestionsUrl = LocationRoot + "/suggestions";
        Assert.Equal(HttpStatusCode.Unauthorized, (await guest.GetAsync(suggestionsUrl)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await staff.GetAsync(suggestionsUrl)).StatusCode);

        var template = new LocalRoomDefaultsWrite("FE09 Search Studio", "Type reference",
            new SharedRoomDefaults(2, 22m, ["Wifi"], 2700000m), null);
        var created = await owner.PostAsJsonAsync($"/api/v1/locations/{LocationId}/room-defaults", template);
        created.EnsureSuccessStatusCode();
        var defaults = (await created.Content.ReadFromJsonAsync<SetupDocument>())!;
        var newRoom = await owner.PostAsJsonAsync("/api/v1/rooms", new RoomWrite(
            LocationId, "FE09-SEARCH", null, 2, RoomStatus.Available, Reason: "Search fixture"));
        newRoom.EnsureSuccessStatusCode();
        var physical = (await newRoom.Content.ReadFromJsonAsync<RoomDto>())!;
        (await owner.PutAsJsonAsync($"/api/v1/locations/{LocationId}/rooms/{physical.Id}/configuration",
            new RoomConfigurationEdit(physical.RoomNumber, physical.Floor, physical.Capacity,
                RoomStatus.Available, physical.Version, 0, "Assign search type",
                defaults.Id, defaults.Version))).EnsureSuccessStatusCode();

        var suggestions = (await owner.GetFromJsonAsync<PublicContentSuggestions>(suggestionsUrl))!;
        Assert.Contains(suggestions.RoomTypes, t => t.Id == defaults.Id && t.AreaM2 == 22m &&
            t.ReferenceRent == 2700000m);
        Assert.Contains(suggestions.Rooms, r => r.RoomId == physical.Id && r.RoomType == "FE09 Search Studio" &&
            r.AreaM2 == 22m);

        var newRoomUrl = $"/api/v1/public-content/rooms/{physical.Id}";
        (await owner.PutAsJsonAsync(newRoomUrl, new RoomPublicContentWrite("Search approved", ["Wifi"], 2700000m)))
            .EnsureSuccessStatusCode();
        (await owner.PostAsync(LocationRoot + "/publish", null)).EnsureSuccessStatusCode();
        (await owner.PostAsync(newRoomUrl + "/publish", null)).EnsureSuccessStatusCode();
        var guestSearch = $"/api/v1/public/rooms?locationId={LocationId}&roomType=FE09%20Search%20Studio&minArea=20&maxArea=25";
        var published = (await guest.GetFromJsonAsync<PublicRoomSearchPage>(guestSearch))!;
        Assert.Contains(published.Items, r => r.RoomId == physical.Id && r.AreaM2 == 22m);

        // Source configuration changes do not silently change an approved publication.
        var update = await owner.PutAsJsonAsync(
            $"/api/v1/locations/{LocationId}/room-defaults/{defaults.Id}",
            template with
            {
                Defaults = template.Defaults with { Area = 27m },
                ExpectedVersion = defaults.Version,
                Reason = "New area measured"
            });
        update.EnsureSuccessStatusCode();
        Assert.Equal(22m, (await guest.GetFromJsonAsync<RoomPublicContent>(
            $"/api/v1/public/rooms/{physical.Id}"))!.AreaM2);
        Assert.DoesNotContain((await guest.GetFromJsonAsync<PublicRoomSearchPage>(
            $"/api/v1/public/rooms?locationId={LocationId}&minArea=26"))!.Items,
            r => r.RoomId == physical.Id);

        // A type update between Owner's preview and Apply invalidates the prior approval.
        (await owner.PutAsJsonAsync(newRoomUrl, new RoomPublicContentWrite(
            "Approved next edition", ["Wifi"], 2700000m))).EnsureSuccessStatusCode();
        var draft = (await owner.GetFromJsonAsync<RoomPublicContent>(newRoomUrl))!;
        var bulkRequest = new PublicRoomBulkRequest([new(physical.Id, draft.Version)], "Publish",
            null, null, [], true);
        var bulkUrl = LocationRoot + "/rooms/bulk";
        var preview = (await (await owner.PostAsJsonAsync(bulkUrl + "/preview", bulkRequest))
            .Content.ReadFromJsonAsync<PublicRoomBulkPreview>())!;
        Assert.Equal("Ready", Assert.Single(preview.Rooms).Status);
        var changed = (await update.Content.ReadFromJsonAsync<SetupDocument>())!;
        (await owner.PutAsJsonAsync($"/api/v1/locations/{LocationId}/room-defaults/{defaults.Id}",
            template with
            {
                Defaults = template.Defaults with { Area = 30m },
                ExpectedVersion = changed.Version,
                Reason = "Revised survey"
            })).EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.Conflict,
            (await owner.PostAsJsonAsync(bulkUrl + "/apply", bulkRequest with
            {
                PreviewHash = preview.PreviewHash
            })).StatusCode);
        Assert.Equal("Search approved",
            (await guest.GetFromJsonAsync<RoomPublicContent>($"/api/v1/public/rooms/{physical.Id}"))!.Description);
    }

    [CompactPostgresFact]
    public async Task VersionedDraftAndPhotoRetryRejectStaleOrConflictingWrites()
    {
        using var owner = await Setup();
        var current = (await owner.GetFromJsonAsync<LocationPublicContent>(LocationRoot))!;
        Assert.True(current.Version > 0);
        var write = new LocationPublicContentWrite("Versioned draft", ["Wifi"], null,
            "public@example.invalid", ExpectedVersion: current.Version);
        (await owner.PutAsJsonAsync(LocationRoot, write)).EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.Conflict, (await owner.PutAsJsonAsync(LocationRoot, write)).StatusCode);
        Assert.Equal("Versioned draft", (await owner.GetFromJsonAsync<LocationPublicContent>(LocationRoot))!.Summary);

        var photoKey = Guid.NewGuid().ToString();
        async Task<HttpResponseMessage> PutPhoto(Scalar color)
        {
            using var image = new Mat(40, 90, MatType.CV_8UC3, color);
            using var content = new ByteArrayContent(image.ImEncode(".png"));
            content.Headers.ContentType = new("image/png");
            using var request = new HttpRequestMessage(HttpMethod.Put, LocationRoot + "/photos") { Content = content };
            request.Headers.Add("Idempotency-Key", photoKey);
            return await owner.SendAsync(request);
        }
        var first = await PutPhoto(Scalar.White); first.EnsureSuccessStatusCode();
        var firstAlbum = (await first.Content.ReadFromJsonAsync<LocationPublicContent>())!;
        var replay = await PutPhoto(Scalar.White); replay.EnsureSuccessStatusCode();
        var replayAlbum = (await replay.Content.ReadFromJsonAsync<LocationPublicContent>())!;
        Assert.Equal(firstAlbum.Photos.Select(p => p.Index), replayAlbum.Photos.Select(p => p.Index));
        Assert.Equal(HttpStatusCode.Conflict, (await PutPhoto(Scalar.Black)).StatusCode);
        var added = firstAlbum.Photos.Last();
        (await owner.DeleteAsync(LocationRoot + $"/photos/{added.Index}")).EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.Conflict, (await PutPhoto(Scalar.White)).StatusCode);
    }

    [CompactPostgresFact]
    public async Task RoomPhotosCanBeReusedAcrossOneLocationAndOnlyLastReferenceIsDeleted()
    {
        using var owner = await Setup();
        using var guest = fixture.Capture.Factory.CreateClient();
        using var staff = await Login("staff.sample@example.invalid");
        async Task<RoomDto> Create(string number)
        {
            var response = await owner.PostAsJsonAsync("/api/v1/rooms", new RoomWrite(
                LocationId, number, "1", 2, RoomStatus.Available, Reason: "FE09 public photo reuse"));
            response.EnsureSuccessStatusCode();
            return (await response.Content.ReadFromJsonAsync<RoomDto>())!;
        }
        var source = await Create("FE09-PHOTO-A");
        var middle = await Create("FE09-PHOTO-B");
        var target = await Create("FE09-PHOTO-C");
        string Root(Guid id) => $"/api/v1/public-content/rooms/{id}";
        (await owner.PutAsJsonAsync(Root(source.Id),
            new RoomPublicContentWrite("Shared public image approved", [], null))).EnsureSuccessStatusCode();
        using var image = new Mat(40, 90, MatType.CV_8UC3, Scalar.White);
        var bytes = image.ImEncode(".png");
        using (var content = new ByteArrayContent(bytes))
        {
            content.Headers.ContentType = new("image/png");
            using var request = new HttpRequestMessage(HttpMethod.Put, Root(source.Id) + "/photos")
            {
                Content = content
            };
            request.Headers.Add("Idempotency-Key", Guid.NewGuid().ToString());
            (await owner.SendAsync(request)).EnsureSuccessStatusCode();
        }
        var sourceView = (await owner.GetFromJsonAsync<RoomPublicContent>(Root(source.Id)))!;
        var original = Assert.Single(sourceView.Photos);
        string key;
        await using (var conn = new NpgsqlConnection(fixture.Connection))
        {
            await conn.OpenAsync();
            await using var sql = new NpgsqlCommand("SELECT public_profile->'photos'->0->>'objectKey' FROM rooms WHERE id=@id", conn);
            sql.Parameters.AddWithValue("id", source.Id);
            key = (string)(await sql.ExecuteScalarAsync())!;
        }
        Assert.Contains("/public-photos/", key);
        (await owner.PostAsync(LocationRoot + "/publish", null)).EnsureSuccessStatusCode();
        (await owner.PostAsync(Root(source.Id) + "/publish", null)).EnsureSuccessStatusCode();
        var sourcePublicUrl = $"/api/v1/public/rooms/{source.Id}/photos/{original.Index}";
        Assert.Equal(bytes, await guest.GetByteArrayAsync(sourcePublicUrl));

        var middleVersion = (await owner.GetFromJsonAsync<RoomPublicContent>(Root(middle.Id)))!.Version;
        var middleRequest = new PublicRoomPhotoReuse(source.Id, original.Index,
            middleVersion, Guid.NewGuid());
        Assert.Equal(HttpStatusCode.Unauthorized, (await guest.PostAsJsonAsync(
            Root(middle.Id) + "/photos/reuse", middleRequest)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await staff.PostAsJsonAsync(
            Root(middle.Id) + "/photos/reuse", middleRequest)).StatusCode);
        var middleResponse = await owner.PostAsJsonAsync(Root(middle.Id) + "/photos/reuse", middleRequest);
        middleResponse.EnsureSuccessStatusCode();
        var middlePhoto = Assert.Single((await middleResponse.Content.ReadFromJsonAsync<RoomPublicContent>())!.Photos);
        var replay = await owner.PostAsJsonAsync(Root(middle.Id) + "/photos/reuse", middleRequest);
        replay.EnsureSuccessStatusCode();
        Assert.Equal(middlePhoto.Index,
            Assert.Single((await replay.Content.ReadFromJsonAsync<RoomPublicContent>())!.Photos).Index);
        // SHA-256 is identical to the reused object. The upload endpoint must
        // still reject replaying a *reuse* command's idempotency key.
        using (var content = new ByteArrayContent(bytes))
        {
            content.Headers.ContentType = new("image/png");
            using var upload = new HttpRequestMessage(HttpMethod.Put, Root(middle.Id) + "/photos")
            {
                Content = content
            };
            upload.Headers.Add("Idempotency-Key", middleRequest.RequestKey.ToString());
            Assert.Equal(HttpStatusCode.Conflict, (await owner.SendAsync(upload)).StatusCode);
        }
        Assert.Equal(HttpStatusCode.Conflict, (await owner.PostAsJsonAsync(
            Root(middle.Id) + "/photos/reuse", middleRequest with
            {
                RequestKey = Guid.NewGuid(),
                ExpectedVersion = (await owner.GetFromJsonAsync<RoomPublicContent>(Root(middle.Id)))!.Version
            })).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await owner.PostAsJsonAsync(
            Root(middle.Id) + "/photos/reuse", middleRequest with
            {
                SourceRoomId = Compact24SampleSeed.Id(43),
                RequestKey = Guid.NewGuid(),
                ExpectedVersion = (await owner.GetFromJsonAsync<RoomPublicContent>(Root(middle.Id)))!.Version
            })).StatusCode);

        var targetVersion = (await owner.GetFromJsonAsync<RoomPublicContent>(Root(target.Id)))!.Version;
        var targetResponse = await owner.PostAsJsonAsync(Root(target.Id) + "/photos/reuse",
            new PublicRoomPhotoReuse(middle.Id, middlePhoto.Index, targetVersion, Guid.NewGuid()));
        targetResponse.EnsureSuccessStatusCode();
        var targetPhoto = Assert.Single((await targetResponse.Content.ReadFromJsonAsync<RoomPublicContent>())!.Photos);
        Assert.Equal(bytes, await owner.GetByteArrayAsync(Root(target.Id) + $"/photos/{targetPhoto.Index}"));

        // Deleting a draft photo keeps the independently approved Guest snapshot.
        var sourceVersion = (await owner.GetFromJsonAsync<RoomPublicContent>(Root(source.Id)))!.Version;
        (await owner.DeleteAsync(Root(source.Id) +
            $"/photos/{original.Index}?expectedVersion={sourceVersion}")).EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.NotFound, (await owner.GetAsync(
            Root(source.Id) + $"/photos/{original.Index}")).StatusCode);
        Assert.Equal(bytes, await guest.GetByteArrayAsync(sourcePublicUrl));
        (await owner.DeleteAsync(Root(middle.Id) + $"/photos/{middlePhoto.Index}")).EnsureSuccessStatusCode();
        (await owner.DeleteAsync(Root(target.Id) + $"/photos/{targetPhoto.Index}")).EnsureSuccessStatusCode();
        var storage = fixture.Capture.Factory.Services.GetRequiredService<IObjectStorage>();
        using (var stream = new MemoryStream())
        {
            await storage.CopyToAsync(key, stream, default);
            Assert.Equal(bytes, stream.ToArray());
        }
        (await owner.PostAsync(Root(source.Id) + "/publish", null)).EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.NotFound, (await guest.GetAsync(sourcePublicUrl)).StatusCode);
        await Assert.ThrowsAsync<FileNotFoundException>(() => storage.CopyToAsync(key, Stream.Null, default));
    }

    [CompactPostgresFact]
    public async Task UploadedCandidateCleanupChecksCommittedReferencesBeforeDeletingOrphans()
    {
        using var owner = await Setup();
        using var photo = new Mat(40, 90, MatType.CV_8UC3, Scalar.White);
        var bytes = photo.ImEncode(".png");
        using (var content = new ByteArrayContent(bytes))
        {
            content.Headers.ContentType = new("image/png");
            (await owner.PutAsync(RoomRoot + "/photos", content)).EnsureSuccessStatusCode();
        }
        var ownerRoom = (await owner.GetFromJsonAsync<RoomPublicContent>(RoomRoot))!;
        var attached = Assert.Single(ownerRoom.Photos);
        string attachedKey;
        await using (var connection = new NpgsqlConnection(fixture.Connection))
        {
            await connection.OpenAsync();
            await using var command = new NpgsqlCommand(
                "SELECT public_profile->'photos'->0->>'objectKey' FROM rooms WHERE id=@room", connection);
            command.Parameters.AddWithValue("room", RoomId);
            attachedKey = (string)(await command.ExecuteScalarAsync())!;
        }

        await using var scope = fixture.Capture.Factory.Services.CreateAsyncScope();
        var repository = scope.ServiceProvider.GetRequiredService<IOperationsRepository>();
        var storage = scope.ServiceProvider.GetRequiredService<IObjectStorage>();
        var removed = new List<string>();
        Task Delete(string key, CancellationToken token)
        {
            removed.Add(key);
            return storage.DeleteAsync(key, token);
        }
        // Simulates an upload metadata transaction having committed, followed
        // by a lost HTTP response and the compensator enqueueing the candidate.
        await repository.QueuePublicPhotoCandidateCleanupAsync(LocationId, attachedKey, default);
        await repository.CleanupPublicPhotosAsync(LocationId, Delete, default);
        Assert.Empty(removed);
        Assert.Equal(bytes, await owner.GetByteArrayAsync(RoomRoot + $"/photos/{attached.Index}"));

        var orphanKey = PrivateImageKeys.Evidence(LocationId, RoomId,
            "public-photos", RoomId, Guid.NewGuid());
        await storage.PutAsync(orphanKey, new MemoryStream(bytes), bytes.Length, "image/png", default);
        await repository.QueuePublicPhotoCandidateCleanupAsync(LocationId, orphanKey, default);
        await repository.CleanupPublicPhotosAsync(LocationId, Delete, default);
        Assert.Equal([orphanKey], removed);
        await Assert.ThrowsAsync<FileNotFoundException>(() => storage.CopyToAsync(orphanKey, Stream.Null, default));
        Assert.Equal(bytes, await owner.GetByteArrayAsync(RoomRoot + $"/photos/{attached.Index}"));
    }

    [CompactPostgresFact]
    public async Task PublishReuseAndDraftDeleteRaceWithOneExpectedVersionCannotLoseReferences()
    {
        using var owner = await Setup();
        using var secondOwner = await Login("owner.sample@example.invalid");
        using var thirdOwner = await Login("owner.sample@example.invalid");
        using var guest = fixture.Capture.Factory.CreateClient();
        async Task<Guid> NewRoom(string number)
        {
            var response = await owner.PostAsJsonAsync("/api/v1/rooms", new RoomWrite(
                LocationId, number, "1", 2, RoomStatus.Available, Reason: "FE09 concurrency fixture"));
            response.EnsureSuccessStatusCode();
            return (await response.Content.ReadFromJsonAsync<RoomDto>())!.Id;
        }
        var sourceId = await NewRoom("FE09-RACE-SOURCE");
        var targetId = await NewRoom("FE09-RACE-TARGET");
        var sourceRoot = $"/api/v1/public-content/rooms/{sourceId}";
        var targetRoot = $"/api/v1/public-content/rooms/{targetId}";
        (await owner.PutAsJsonAsync(targetRoot,
            new RoomPublicContentWrite("Approved target", ["Wifi"], 2100000m))).EnsureSuccessStatusCode();
        using var bitmap = new Mat(40, 90, MatType.CV_8UC3, Scalar.White);
        var bytes = bitmap.ImEncode(".png");
        async Task<PublicPhotoView> Upload(string root)
        {
            using var payload = new ByteArrayContent(bytes);
            payload.Headers.ContentType = new("image/png");
            var response = await owner.PutAsync(root + "/photos", payload);
            response.EnsureSuccessStatusCode();
            return Assert.Single((await response.Content.ReadFromJsonAsync<RoomPublicContent>())!.Photos);
        }
        var sourcePhoto = await Upload(sourceRoot);
        var targetPhoto = await Upload(targetRoot);
        (await owner.PostAsync(LocationRoot + "/publish", null)).EnsureSuccessStatusCode();
        var before = (await owner.GetFromJsonAsync<RoomPublicContent>(targetRoot))!;

        // Three independent authorized requests compete for the same row version.
        // The Location/Room lock must serialize them and reject both losers.
        var publish = owner.PostAsync(targetRoot + $"/publish?expectedVersion={before.Version}", null);
        var reuse = secondOwner.PostAsJsonAsync(targetRoot + "/photos/reuse",
            new PublicRoomPhotoReuse(sourceId, sourcePhoto.Index, before.Version, Guid.NewGuid()));
        var remove = thirdOwner.DeleteAsync(targetRoot +
            $"/photos/{targetPhoto.Index}?expectedVersion={before.Version}");
        var responses = await Task.WhenAll(publish, reuse, remove);
        Assert.Single(responses, response => response.IsSuccessStatusCode);
        Assert.Equal(2, responses.Count(response => response.StatusCode == HttpStatusCode.Conflict));

        var latest = (await owner.GetFromJsonAsync<RoomPublicContent>(targetRoot))!;
        Assert.Equal(before.Version + 1, latest.Version);
        if (responses[0].IsSuccessStatusCode)
            Assert.True(latest.Published);
        else if (responses[1].IsSuccessStatusCode)
            Assert.Equal(2, latest.Photos.Count);
        else
            Assert.Empty(latest.Photos);

        (await owner.PostAsync(targetRoot + $"/publish?expectedVersion={latest.Version}", null))
            .EnsureSuccessStatusCode();
        var published = (await guest.GetFromJsonAsync<RoomPublicContent>(
            $"/api/v1/public/rooms/{targetId}"))!;
        Assert.Equal(latest.Description, published.Description);
        Assert.Equal(latest.Photos.Select(p => p.Index), published.Photos.Select(p => p.Index));
        foreach (var remaining in published.Photos)
            Assert.Equal(bytes, await guest.GetByteArrayAsync(remaining.Url));
    }

    [CompactPostgresFact]
    public async Task PublicTypeOverridesPersistAndEffectiveRoomPolicyWinsOverTemplateReferenceRent()
    {
        using var owner = await Setup();
        using var guest = fixture.Capture.Factory.CreateClient();
        using var staff = await Login("staff.sample@example.invalid");
        var defaultsRequest = new LocalRoomDefaultsWrite("FE09 Public Pricing", "Template description",
            new SharedRoomDefaults(2, 23m, ["Template amenity"], 1900000m), null);
        var created = await owner.PostAsJsonAsync($"/api/v1/locations/{LocationId}/room-defaults", defaultsRequest);
        created.EnsureSuccessStatusCode();
        var defaults = (await created.Content.ReadFromJsonAsync<SetupDocument>())!;
        var roomResponse = await owner.PostAsJsonAsync("/api/v1/rooms", new RoomWrite(
            LocationId, "FE09-POLICY", null, 2, RoomStatus.Available, Reason: "Pricing fixture"));
        roomResponse.EnsureSuccessStatusCode();
        var physical = (await roomResponse.Content.ReadFromJsonAsync<RoomDto>())!;
        var today = DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeBySystemTimeZoneId(
            DateTimeOffset.UtcNow, "Asia/Ho_Chi_Minh").DateTime);
        var configUrl = $"/api/v1/locations/{LocationId}/rooms/{physical.Id}/configuration";
        var priorConfig = (await owner.GetFromJsonAsync<RoomConfigurationView>(configUrl))!;
        var currentPolicy = priorConfig.Rent!;
        (await owner.PutAsJsonAsync(configUrl,
            new RoomConfigurationEdit(physical.RoomNumber, physical.Floor, physical.Capacity,
                RoomStatus.Available, physical.Version, 0, "Assign real rent",
                defaults.Id, defaults.Version, Rent: new RoomRentEdit(3700000m, today,
                    currentPolicy.Id, currentPolicy.Version))))
            .EnsureSuccessStatusCode();

        var suggestions = (await owner.GetFromJsonAsync<PublicContentSuggestions>(LocationRoot + "/suggestions"))!;
        Assert.Contains(suggestions.Rooms, r => r.RoomId == physical.Id &&
            r.ReferenceRent == 1900000m && r.EffectiveRent == 3700000m);
        var overrideUrl = LocationRoot + $"/room-types/{defaults.Id}";
        Assert.Equal(HttpStatusCode.Unauthorized, (await guest.GetAsync(overrideUrl)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await staff.GetAsync(overrideUrl)).StatusCode);
        var initial = (await owner.GetFromJsonAsync<PublicRoomTypeOverrideView>(overrideUrl))!;
        Assert.Null(initial.PublicOverride);
        var write = new PublicRoomTypeOverrideWrite(
            "Approved marketing description", ["Verified Wifi"], 4200000m, initial.Version);
        var saved = await owner.PutAsJsonAsync(overrideUrl, write);
        saved.EnsureSuccessStatusCode();
        var current = (await saved.Content.ReadFromJsonAsync<PublicRoomTypeOverrideView>())!;
        Assert.Equal(4200000m, current.PublicOverride!.IndicativePrice);
        Assert.True(current.Version > initial.Version);
        Assert.Equal(HttpStatusCode.Conflict, (await owner.PutAsJsonAsync(overrideUrl, write)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await staff.PutAsJsonAsync(overrideUrl,
            write with { ExpectedVersion = current.Version })).StatusCode);

        var roomUrl = $"/api/v1/public-content/rooms/{physical.Id}";
        var room = (await owner.GetFromJsonAsync<RoomPublicContent>(roomUrl))!;
        var request = new PublicRoomBulkRequest([new(physical.Id, room.Version)], "RoomDefaults",
            defaults.Id, defaults.Version, ["description", "amenities", "indicativePrice"], true);
        var bulkUrl = LocationRoot + "/rooms/bulk";
        var preview = (await (await owner.PostAsJsonAsync(bulkUrl + "/preview", request))
            .Content.ReadFromJsonAsync<PublicRoomBulkPreview>())!;
        Assert.Equal("Ready", Assert.Single(preview.Rooms).Status);
        (await owner.PostAsJsonAsync(bulkUrl + "/apply", request with
        {
            PreviewHash = preview.PreviewHash
        })).EnsureSuccessStatusCode();
        room = (await owner.GetFromJsonAsync<RoomPublicContent>(roomUrl))!;
        Assert.Equal("Approved marketing description", room.Description);
        Assert.Equal(["Verified Wifi"], room.Amenities);
        Assert.Equal(4200000m, room.IndicativePrice);

        // Removing the explicit type price reverts only draft suggestions to real
        // effective room RENT, not the 1,900,000 template reference.
        (await owner.PutAsJsonAsync(overrideUrl, write with
        {
            ExpectedVersion = current.Version,
            IndicativePrice = null
        })).EnsureSuccessStatusCode();
        var now = (await owner.GetFromJsonAsync<RoomPublicContent>(roomUrl))!;
        var nextRequest = request with { Targets = [new(physical.Id, now.Version)], FillEmptyOnly = false };
        var second = (await (await owner.PostAsJsonAsync(bulkUrl + "/preview", nextRequest))
            .Content.ReadFromJsonAsync<PublicRoomBulkPreview>())!;
        Assert.Contains(Assert.Single(second.Rooms).Changes, x => x.Field == "indicativePrice" &&
            decimal.TryParse(x.NewValue, System.Globalization.NumberStyles.Number,
                System.Globalization.CultureInfo.InvariantCulture, out var amount) && amount == 3700000m);
        (await owner.PostAsJsonAsync(bulkUrl + "/apply", nextRequest with
        {
            PreviewHash = second.PreviewHash
        })).EnsureSuccessStatusCode();
        Assert.Equal(3700000m, (await owner.GetFromJsonAsync<RoomPublicContent>(roomUrl))!.IndicativePrice);

        var after = (await owner.GetFromJsonAsync<PublicRoomTypeOverrideView>(overrideUrl))!;
        var cleared = await owner.DeleteAsync(overrideUrl + $"?expectedVersion={after.Version}");
        cleared.EnsureSuccessStatusCode();
        Assert.Null((await cleared.Content.ReadFromJsonAsync<PublicRoomTypeOverrideView>())!.PublicOverride);
        Assert.Null((await owner.GetFromJsonAsync<PublicRoomTypeOverrideView>(overrideUrl))!.PublicOverride);
        Assert.Equal(HttpStatusCode.Conflict,
            (await owner.PostAsync(roomUrl + "/publish?expectedVersion=1", null)).StatusCode);
    }

    [CompactPostgresFact]
    public async Task WhitelistAuthorizationAndNoStoreAreEnforced()
    {
        using var owner = await Setup(); using var guest = fixture.Capture.Factory.CreateClient(); using var staff = await Login("staff.sample@example.invalid");
        Assert.Equal(HttpStatusCode.Unauthorized, (await guest.GetAsync(LocationRoot)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await staff.GetAsync(LocationRoot)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await staff.PostAsync(RoomRoot + "/publish", null)).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await owner.PutAsJsonAsync(LocationRoot, new { summary = "x", amenities = new[] { "Wifi" }, tenantId = Guid.NewGuid() })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await owner.PutAsJsonAsync(RoomRoot, new RoomPublicContentWrite("x", [], -1))).StatusCode);
        (await owner.PostAsync(LocationRoot + "/publish", null)).EnsureSuccessStatusCode();
        var response = await guest.GetAsync(GuestLocation);
        Assert.True(response.Headers.CacheControl!.NoStore);
        var json = System.Text.Json.JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal(new[] { "address", "amenities", "contactEmail", "contactPhone", "locationId", "name", "photos", "publicationStatus", "published", "publishedAt", "summary" }, json.RootElement.EnumerateObject().Select(p => p.Name).Order().ToArray());
    }

    [CompactPostgresFact]
    public async Task AlbumOrderIsDraftOnlyAndDeletionRevokesStablePhotoUrl()
    {
        using var owner = await Setup(); using var guest = fixture.Capture.Factory.CreateClient();
        // Remove leftovers so this test owns its complete synthetic album.
        var initial = (await owner.GetFromJsonAsync<LocationPublicContent>(LocationRoot))!;
        foreach (var photo in initial.Photos) (await owner.DeleteAsync(LocationRoot + $"/photos/{photo.Index}")).EnsureSuccessStatusCode();
        using var image = new Mat(40, 100, MatType.CV_8UC3, Scalar.White);
        async Task<LocationPublicContent> Upload()
        {
            using var content = new ByteArrayContent(image.ImEncode(".png")); content.Headers.ContentType = new("image/png");
            var response = await owner.PutAsync(LocationRoot + "/photos", content); response.EnsureSuccessStatusCode();
            return (await response.Content.ReadFromJsonAsync<LocationPublicContent>())!;
        }
        await Upload(); var album = await Upload(); var indices = album.Photos.Select(p => p.Index).ToArray();
        (await owner.PostAsync(LocationRoot + "/publish", null)).EnsureSuccessStatusCode();
        var next = await Upload(); var added = next.Photos.Last();
        Assert.Equal(HttpStatusCode.NotFound, (await guest.GetAsync(added.Url)).StatusCode);
        var order = next.Photos.Select(p => p.Index).Reverse().ToArray();
        (await owner.PutAsJsonAsync(LocationRoot, new LocationPublicContentWrite("Approved location", [], null, "public@example.invalid", order))).EnsureSuccessStatusCode();
        Assert.Equal(indices, (await guest.GetFromJsonAsync<LocationPublicContent>(GuestLocation))!.Photos.Select(p => p.Index));
        Assert.Equal(HttpStatusCode.BadRequest, (await owner.PutAsJsonAsync(LocationRoot, new LocationPublicContentWrite("Approved", [], null, "public@example.invalid", [99999]))).StatusCode);
        (await owner.PostAsync(LocationRoot + "/publish", null)).EnsureSuccessStatusCode();
        Assert.Equal(order, (await guest.GetFromJsonAsync<LocationPublicContent>(GuestLocation))!.Photos.Select(p => p.Index));
        var removed = next.Photos[0];
        (await owner.DeleteAsync(LocationRoot + $"/photos/{removed.Index}")).EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.OK, (await guest.GetAsync(removed.Url)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await guest.GetAsync(added.Url)).StatusCode);
        var after = await Upload(); Assert.True(after.Photos.Last().Index > added.Index);
        (await owner.PostAsync(LocationRoot + "/publish", null)).EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.NotFound, (await guest.GetAsync(removed.Url)).StatusCode);
        (await owner.PostAsync(LocationRoot + "/unpublish", null)).EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.NotFound, (await guest.GetAsync(added.Url)).StatusCode);
    }

    [CompactPostgresFact]
    public async Task UnpublishedPhotoPreviewIsOwnerOnlyAndPublicPublicationRemainsIndependent()
    {
        await Compact24SampleSeed.RunAsync(fixture.Capture.Factory.Services, "Development", WorkflowTestUsers.Password);
        using var owner = await Login("owner.sample@example.invalid");
        using var staff = await Login("staff.sample@example.invalid");
        using var guest = fixture.Capture.Factory.CreateClient();
        var id = Compact24SampleSeed.Id(10);
        var root = $"/api/v1/public-content/locations/{id}";
        (await owner.PostAsync(root + "/unpublish", null)).EnsureSuccessStatusCode();
        using var image = new Mat(40, 100, MatType.CV_8UC3, Scalar.White);
        var bytes = image.ImEncode(".png");
        using var content = new ByteArrayContent(bytes); content.Headers.ContentType = new("image/png");
        var upload = await owner.PutAsync(root + "/photos", content); upload.EnsureSuccessStatusCode();
        var view = (await upload.Content.ReadFromJsonAsync<LocationPublicContent>())!;
        var index = view.Photos.Last().Index;
        var preview = root + $"/photos/{index}";
        var publicPath = $"/api/v1/public/locations/{id}/photos/{index}";
        Assert.Equal(bytes, await owner.GetByteArrayAsync(preview));
        Assert.Equal(HttpStatusCode.Unauthorized, (await guest.GetAsync(preview)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await staff.GetAsync(preview)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await guest.GetAsync(publicPath)).StatusCode);
        Assert.DoesNotContain("objectKey", await upload.Content.ReadAsStringAsync());
        (await owner.PutAsJsonAsync(root, new LocationPublicContentWrite("Synthetic approved public description", ["Wifi"], null, "public@example.invalid"))).EnsureSuccessStatusCode();
        (await owner.PostAsync(root + "/publish", null)).EnsureSuccessStatusCode();
        Assert.Equal(bytes, await guest.GetByteArrayAsync(publicPath));
        (await owner.PostAsync(root + "/unpublish", null)).EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.NotFound, (await guest.GetAsync(publicPath)).StatusCode);
        Assert.Equal(bytes, await owner.GetByteArrayAsync(preview));
    }
    private async Task<HttpClient> Login(string email)
    {
        var client = fixture.Capture.Factory.CreateClient();
        var response = await client.PostAsJsonAsync("/api/v1/auth/login", new { email, password = WorkflowTestUsers.Password });
        response.EnsureSuccessStatusCode();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", (await response.Content.ReadFromJsonAsync<LoginResult>())!.AccessToken);
        return client;
    }
}
