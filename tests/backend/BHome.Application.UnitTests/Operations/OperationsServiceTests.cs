using BHome.Application.IdentityAccess;
using BHome.Application.Locations;
using BHome.Application.Operations;
using BHome.Domain.IdentityAccess;
using NSubstitute;

namespace BHome.Application.UnitTests.Operations;

public sealed class OperationsServiceTests
{
    [Fact]
    public async Task StaffCreationCollectsFormatAndEmploymentErrorsBeforePersistence()
    {
        var repository = Substitute.For<IOperationsRepository>();
        var service = Service(repository, new User(Guid.NewGuid(), Roles.Owner));
        var input = new StaffCreate("invalid", " ", "abc", null,
            new EmploymentWrite(null, "", new DateOnly(2026, 6, 1), new DateOnly(2026, 5, 1), null, 1.5m, "Active"));
        var error = await Assert.ThrowsAsync<BHome.Application.Common.InputValidationException>(() => service.CreateStaffAsync(input, default));
        foreach (var field in new[] { "email", "fullName", "phone", "employment.endDate", "employment.baseRate" })
            Assert.True(error.Errors.ContainsKey(field), field);
        await repository.DidNotReceiveWithAnyArgs().CreateStaffAsync(default, default!, default, default);
    }

    [Fact]
    public async Task StaffCreationRejectsMissingEmploymentWithoutNullReference()
    {
        var repository = Substitute.For<IOperationsRepository>();
        var service = Service(repository, new User(Guid.NewGuid(), Roles.Owner));
        var error = await Assert.ThrowsAsync<BHome.Application.Common.InputValidationException>(() =>
            service.CreateStaffAsync(new StaffCreate("synthetic@example.invalid", "Synthetic", null, null, null!), default));
        Assert.Contains("employment", error.Errors.Keys);
    }

    [Fact]
    public async Task StaffCreationRejectsEndedEmploymentEvenWhenAnEndDateIsProvided()
    {
        var repository = Substitute.For<IOperationsRepository>();
        var service = Service(repository, new User(Guid.NewGuid(), Roles.Owner));
        var ended = Employment() with { EndDate = new DateOnly(2026, 11, 22), Status = "Ended" };
        var input = new StaffCreate("new@example.invalid", "New staff", null, null, ended);

        var error = await Assert.ThrowsAsync<BHome.Application.Common.InputValidationException>(() =>
            service.CreateStaffAsync(input, default));

        Assert.Contains("employment.status", error.Errors.Keys);
        await repository.DidNotReceiveWithAnyArgs().CreateStaffAsync(default, default!, default, default);
    }
    private sealed class User(Guid? id, params string[] roles) : ICurrentUser
    {
        public Guid? UserId { get; } = id;
        public bool IsInRole(string role) => roles.Contains(role);
    }

    private static OperationsService Service(IOperationsRepository repository, ICurrentUser user,
        IOperationsFiles? files = null) =>
        new(repository, files ?? Substitute.For<IOperationsFiles>(), user,
            new PermissionAccess(user, new ResourceAccess(user, Substitute.For<IStaffLocationAccess>())),
            TimeProvider.System);

    [Fact]
    public async Task Residence_StaffCannotReadWorkflow()
    {
        var repository = Substitute.For<IOperationsRepository>();
        var service = Service(repository, new User(Guid.NewGuid(), Roles.Staff));

        var error = await Assert.ThrowsAsync<OperationsException>(() =>
            service.ResidenceAsync(new ResidenceQuery(), default));

        Assert.Equal(403, error.Status);
        await repository.DidNotReceiveWithAnyArgs().ResidenceAsync(default!, default, default);
    }

    [Fact]
    public async Task Residence_TenantQueryIsForcedToAuthenticatedTenant()
    {
        var tenant = Guid.NewGuid();
        var repository = Substitute.For<IOperationsRepository>();
        repository.ResidenceAsync(Arg.Any<ResidenceQuery>(), tenant, Arg.Any<CancellationToken>())
            .Returns(new OperationsPage<ResidenceTaskView>([], 1, 20, 0));
        var service = Service(repository, new User(tenant, Roles.Tenant));

        await service.ResidenceAsync(new ResidenceQuery(), default);

        await repository.Received(1).ResidenceAsync(Arg.Any<ResidenceQuery>(), tenant, Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task Residence_TenantCannotOwnerConfirm()
    {
        var repository = Substitute.For<IOperationsRepository>();
        var service = Service(repository, new User(Guid.NewGuid(), Roles.Tenant));

        var error = await Assert.ThrowsAsync<OperationsException>(() => service.ConfirmResidenceAsync(
            Guid.NewGuid(), Guid.NewGuid(), new ResidenceOwnerConfirmation("confirmed"), default));

        Assert.Equal(403, error.Status);
        await repository.DidNotReceiveWithAnyArgs().ConfirmResidenceAsync(default, default, default, default!, default, default);
    }

    [Fact]
    public async Task PublicRead_DoesNotRequireAuthentication()
    {
        var repository = Substitute.For<IOperationsRepository>();
        repository.PublishedLocationsAsync(Arg.Any<CancellationToken>()).Returns([]);
        var service = Service(repository, new User(null));

        var result = await service.PublishedLocationsAsync(default);

        Assert.Empty(result);
    }

    [Fact]
    public async Task PublicRoomSearch_AllowsGuestButRejectsInvalidRangesAndSorts()
    {
        var repository = Substitute.For<IOperationsRepository>();
        var service = Service(repository, new User(null));
        repository.SearchPublishedRoomsAsync(Arg.Any<PublicRoomSearchQuery>(), Arg.Any<CancellationToken>())
            .Returns(call => new PublicRoomSearchPage([], 0, call.ArgAt<PublicRoomSearchQuery>(0).Page,
                call.ArgAt<PublicRoomSearchQuery>(0).PageSize));

        var query = new PublicRoomSearchQuery { Page = 2, PageSize = 5, Sort = "priceAsc", RoomType = "Studio" };
        var result = await service.SearchPublishedRoomsAsync(query, default);
        Assert.Equal(2, result.Page);
        Assert.Equal(5, result.PageSize);
        await repository.Received(1).SearchPublishedRoomsAsync(query, Arg.Any<CancellationToken>());
        foreach (var invalid in new[]
        {
            new PublicRoomSearchQuery { MinPrice = 120m, MaxPrice = 100m },
            new PublicRoomSearchQuery { MinArea = 25m, MaxArea = 10m },
            new PublicRoomSearchQuery { Sort = "sql" },
            new PublicRoomSearchQuery { PageSize = 101 },
            new PublicRoomSearchQuery { Page = int.MaxValue, PageSize = 100 },
            new PublicRoomSearchQuery { Vacancy = "Secret" },
            new PublicRoomSearchQuery { Capacity = -1 },
            new PublicRoomSearchQuery { LocationId = Guid.Empty }
        })
        {
            var exception = await Assert.ThrowsAsync<OperationsException>(() =>
                service.SearchPublishedRoomsAsync(invalid, default));
            Assert.Equal(400, exception.Status);
        }
        await repository.Received(1).SearchPublishedRoomsAsync(Arg.Any<PublicRoomSearchQuery>(), Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task PublicSuggestions_RequireOwnerPermission()
    {
        var repository = Substitute.For<IOperationsRepository>();
        var location = Guid.NewGuid();
        foreach (var actor in new User[] { new(null), new(Guid.NewGuid(), Roles.Tenant), new(Guid.NewGuid(), Roles.Staff) })
        {
            var service = Service(repository, actor);
            var error = await Assert.ThrowsAsync<OperationsException>(() => service.PublicSuggestionsAsync(location, default));
            Assert.True(error.Status is 401 or 403);
        }
        await repository.DidNotReceiveWithAnyArgs().PublicSuggestionsAsync(default, default, default);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task PublicPhotoUploadErrorOnlyDeletesObjectWhenUnreferenced(bool committed)
    {
        var actorId = Guid.NewGuid(); var locationId = Guid.NewGuid(); var roomId = Guid.NewGuid();
        var repository = Substitute.For<IOperationsRepository>();
        var files = Substitute.For<IOperationsFiles>();
        var service = Service(repository, new User(actorId, Roles.Owner), files);
        var current = new RoomPublicContent(roomId, locationId, "R1", null, 2, "", [], null,
            "Available", [], false, null);
        repository.RoomContentAsync(roomId, false, Arg.Any<CancellationToken>()).Returns(current);
        files.ValidateImage(Arg.Any<byte[]>()).Returns("image/png");
        string? storedKey = null;
        files.PutAsync(Arg.Any<string>(), Arg.Any<byte[]>(), "image/png", Arg.Any<CancellationToken>())
            .Returns(call =>
            {
                storedKey = call.ArgAt<string>(0);
                return Task.CompletedTask;
            });
        repository.AttachRoomPhotoAsync(actorId, roomId, Arg.Any<OperationsFile>(),
            Arg.Any<DateTimeOffset>(), Arg.Any<CancellationToken>())
            .Returns(Task.FromException<PublicPhotoAttachment<RoomPublicContent>>(
                new IOException("Post-commit response failed")));
        repository.QueuePublicPhotoCandidateCleanupAsync(locationId, Arg.Any<string>(),
            CancellationToken.None).Returns(Task.CompletedTask);
        repository.CleanupPublicPhotosAsync(locationId,
            Arg.Any<Func<string, CancellationToken, Task>>(), CancellationToken.None)
            .Returns(call => committed ? Task.CompletedTask :
                call.ArgAt<Func<string, CancellationToken, Task>>(1)(storedKey!, CancellationToken.None));

        var error = await Assert.ThrowsAsync<IOException>(() =>
            service.UploadRoomPhotoAsync(roomId, new MemoryStream([1, 2, 3, 4]), CancellationToken.None));
        Assert.Equal("Post-commit response failed", error.Message);
        Assert.NotNull(storedKey);
        Assert.Contains("/public-photos/", storedKey);
        await repository.Received(1).QueuePublicPhotoCandidateCleanupAsync(locationId, storedKey,
            CancellationToken.None);
        await repository.Received(1).CleanupPublicPhotosAsync(locationId,
            Arg.Any<Func<string, CancellationToken, Task>>(), CancellationToken.None);
        if (committed)
            await files.DidNotReceiveWithAnyArgs().DeleteAsync(default!, default);
        else
            await files.Received(1).DeleteAsync(storedKey, CancellationToken.None);
    }

    [Fact]
    public async Task PublicPhotoUploadKeepsOriginalErrorIfCleanupQueueIsUnavailable()
    {
        var actorId = Guid.NewGuid(); var locationId = Guid.NewGuid(); var roomId = Guid.NewGuid();
        var repository = Substitute.For<IOperationsRepository>();
        var files = Substitute.For<IOperationsFiles>();
        var service = Service(repository, new User(actorId, Roles.Owner), files);
        repository.RoomContentAsync(roomId, false, Arg.Any<CancellationToken>())
            .Returns(new RoomPublicContent(roomId, locationId, "R1", null, 2, "", [], null,
                "Available", [], false, null));
        files.ValidateImage(Arg.Any<byte[]>()).Returns("image/png");
        repository.AttachRoomPhotoAsync(actorId, roomId, Arg.Any<OperationsFile>(),
            Arg.Any<DateTimeOffset>(), Arg.Any<CancellationToken>())
            .Returns(Task.FromException<PublicPhotoAttachment<RoomPublicContent>>(
                new IOException("Original upload response failure")));
        repository.QueuePublicPhotoCandidateCleanupAsync(locationId, Arg.Any<string>(),
            CancellationToken.None).Returns(_ => throw new IOException("Cleanup DB unavailable"));

        var error = await Assert.ThrowsAsync<IOException>(() =>
            service.UploadRoomPhotoAsync(roomId, new MemoryStream([1, 2, 3]), CancellationToken.None));
        Assert.Equal("Original upload response failure", error.Message);
        await files.DidNotReceiveWithAnyArgs().DeleteAsync(default!, default);
    }

    [Fact]
    public async Task RecurringTemplate_StaffCannotManage()
    {
        var repository = Substitute.For<IOperationsRepository>();
        var service = Service(repository, new User(Guid.NewGuid(), Roles.Staff));

        var error = await Assert.ThrowsAsync<OperationsException>(() => service.TemplatesAsync(Guid.NewGuid(), default));

        Assert.Equal(403, error.Status);
    }

    [Theory]
    [InlineData(Roles.Staff)]
    [InlineData(Roles.Tenant)]
    public async Task EmploymentLifecycle_RequiresOwner(string role)
    {
        var repository = Substitute.For<IOperationsRepository>();
        var service = Service(repository, new User(Guid.NewGuid(), role));
        var id = Guid.NewGuid();
        var request = new EmploymentPeriodCreate("version", Employment(), "renewal");

        Assert.Equal(403, (await Assert.ThrowsAsync<OperationsException>(() => service.StaffEmploymentsAsync(id, default))).Status);
        Assert.Equal(403, (await Assert.ThrowsAsync<OperationsException>(() => service.CreateEmploymentPeriodAsync(id, request, default))).Status);
        Assert.Equal(403, (await Assert.ThrowsAsync<OperationsException>(() => service.StaffResponsibilitiesAsync(id, default))).Status);
        await repository.DidNotReceiveWithAnyArgs().CreateEmploymentPeriodAsync(default, default, default!, default, default);
    }

    [Fact]
    public async Task EmploymentLifecycle_ValidatesDatesStatusReasonAndWholeVnd()
    {
        var repository = Substitute.For<IOperationsRepository>();
        var service = Service(repository, new User(Guid.NewGuid(), Roles.Owner));
        var id = Guid.NewGuid();
        var employment = Employment();
        repository.StaffAsync(id, Arg.Any<CancellationToken>()).Returns(
            new StaffView(id, "Synthetic", null, "synthetic@example.invalid", true, "version",
                new EmploymentView(Guid.NewGuid(), "CURRENT", "FullTime", employment.StartDate,
                    null, employment.SalaryType, employment.BaseRate, "Active")));
        foreach (var request in new EmploymentPeriodCreate[]
        {
            new("version", employment with { EndDate = employment.StartDate.AddDays(-1) }, "renewal"),
            new("version", employment with { BaseRate = 12.5m }, "renewal"),
            new("version", employment, " "),
            new("", employment, "renewal")
        })
            Assert.Equal(400, (await Assert.ThrowsAsync<OperationsException>(() =>
                service.CreateEmploymentPeriodAsync(id, request, default))).Status);
        var endedWithoutDate = employment with { Status = "Ended", EndDate = null };
        Assert.Equal(400, (await Assert.ThrowsAsync<OperationsException>(() => service.CreateEmploymentPeriodAsync(
            id, new EmploymentPeriodCreate("version", endedWithoutDate, "renewal"), default))).Status);
        await repository.DidNotReceiveWithAnyArgs().CreateEmploymentPeriodAsync(default, default, default!, default, default);
    }

    [Fact]
    public async Task EmploymentLifecycle_RejectsEndedFirstPeriodButAllowsEndedHistoricalPeriod()
    {
        var staffId = Guid.NewGuid();
        var repository = Substitute.For<IOperationsRepository>();
        var service = Service(repository, new User(Guid.NewGuid(), Roles.Owner));
        var ended = Employment() with { StartDate = new DateOnly(2026, 1, 1), EndDate = new DateOnly(2026, 1, 31), Status = "Ended" };
        repository.StaffAsync(staffId, Arg.Any<CancellationToken>()).Returns(
            new StaffView(staffId, "Synthetic", null, "synthetic@example.invalid", true, "version-1", null));

        var firstPeriodError = await Assert.ThrowsAsync<BHome.Application.Common.InputValidationException>(() =>
            service.CreateEmploymentPeriodAsync(staffId, new EmploymentPeriodCreate("version-1", ended, "First period"), default));

        Assert.Contains("employment.status", firstPeriodError.Errors.Keys);
        await repository.DidNotReceiveWithAnyArgs().CreateEmploymentPeriodAsync(default, default, default!, default, default);

        repository.StaffAsync(staffId, Arg.Any<CancellationToken>()).Returns(
            new StaffView(staffId, "Synthetic", null, "synthetic@example.invalid", true, "version-2",
                new EmploymentView(Guid.NewGuid(), "OLD", "FullTime", new DateOnly(2025, 1, 1), new DateOnly(2025, 12, 31),
                    "Monthly", 3000000m, "Ended")));

        await service.CreateEmploymentPeriodAsync(staffId,
            new EmploymentPeriodCreate("version-2", ended with { ContractNumber = "HISTORICAL" }, "Historical period"), default);

        await repository.Received(1).CreateEmploymentPeriodAsync(Arg.Any<Guid>(), staffId,
            Arg.Is<EmploymentPeriodCreate>(x => x.Employment.Status == "Ended" && x.Employment.ContractNumber == "HISTORICAL"),
            Arg.Any<DateTimeOffset>(), Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task EmploymentLifecycle_NormalizesInputAndUsesAuthenticatedActor()
    {
        var actor = Guid.NewGuid();
        var staff = Guid.NewGuid();
        var repository = Substitute.For<IOperationsRepository>();
        var service = Service(repository, new User(actor, Roles.Owner));
        var input = new EmploymentPeriodCreate("version", Employment() with { ContractNumber = "  ABC  ", EmploymentType = " FullTime " }, " renewal ");
        repository.StaffAsync(staff, Arg.Any<CancellationToken>()).Returns(
            new StaffView(staff, "Synthetic", null, "synthetic@example.invalid", true, "version",
                new EmploymentView(Guid.NewGuid(), "CURRENT", "FullTime", new DateOnly(2026, 10, 1),
                    null, "Monthly", 3000000m, "Active")));
        await service.CreateEmploymentPeriodAsync(staff, input, default);
        await repository.Received(1).CreateEmploymentPeriodAsync(actor, staff,
            Arg.Is<EmploymentPeriodCreate>(x => x.Employment.ContractNumber == "ABC" &&
                x.Employment.EmploymentType == "FullTime" && x.Reason == "renewal"),
            Arg.Any<DateTimeOffset>(), Arg.Any<CancellationToken>());
    }

    private static EmploymentWrite Employment() =>
        new("ABC", "FullTime", new DateOnly(2026, 11, 1), new DateOnly(2027, 11, 1), "Monthly", 3000000m, "Active");
}
