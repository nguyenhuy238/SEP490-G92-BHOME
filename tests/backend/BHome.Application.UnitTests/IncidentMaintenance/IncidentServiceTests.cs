using BHome.Application.IdentityAccess;
using BHome.Application.IncidentMaintenance;
using BHome.Application.Jobs;
using BHome.Domain.IdentityAccess;
using BHome.Domain.IncidentMaintenance;
using BHome.Domain.PropertyManagement;
using NSubstitute;

namespace BHome.Application.UnitTests.IncidentMaintenance;

public sealed class IncidentServiceTests
{
    private sealed class User(string role) : ICurrentUser
    {
        public Guid? UserId { get; set; } = Guid.NewGuid();
        public bool IsInRole(string candidate) => role == candidate;
    }
    [Theory]
    [InlineData(Roles.Tenant)]
    [InlineData(Roles.Staff)]
    public async Task NonOwnerCannotReviewEvenWhenCalledWithoutController(string role)
    {
        var user = new User(role); var repository = Substitute.For<IIncidentRepository>();
        var service = Service(repository, user);
        Assert.Equal(403, (await Assert.ThrowsAsync<IncidentException>(() => service.ReviewAsync(Guid.NewGuid(), new(1, "x", "x"), Guid.NewGuid(), default))).Status);
        await repository.DidNotReceiveWithAnyArgs().IncidentAsync(default, default);
    }
    [Fact]
    public async Task DisabledOrRemovedOwnerRoleCannotRelyOnStaleClaims()
    {
        var repository = Substitute.For<IIncidentRepository>(); var user = new User(Roles.Owner);
        var service = Service(repository, user);
        Assert.Equal(403, (await Assert.ThrowsAsync<IncidentException>(() => service.ReviewAsync(Guid.NewGuid(), new(1, "x", "x"), Guid.NewGuid(), default))).Status);
        await repository.DidNotReceiveWithAnyArgs().IncidentAsync(default, default);
    }
    [Fact]
    public async Task CrossTenantReadAndEvidenceFailWithoutStorageAccess()
    {
        var repository = Substitute.For<IIncidentRepository>(); var user = new User(Roles.Tenant); var files = Substitute.For<IIncidentFiles>();
        repository.ActiveRoleAsync(user.UserId!.Value, Roles.Tenant, default).Returns(true);
        var report = new IncidentReport { ReporterId = Guid.NewGuid() };
        repository.IncidentAsync(report.Id, default).Returns(report);
        var service = Service(repository, user, files);
        Assert.Equal(404, (await Assert.ThrowsAsync<IncidentException>(() => service.CopyEvidenceAsync(report.Id, Guid.NewGuid(), Stream.Null, default))).Status);
        await files.DidNotReceiveWithAnyArgs().CopyAsync(default!, default!, default);
    }
    [Fact]
    public void NonAssigneeProjectionHidesAmountsAndVendorButRetainsOperationalState()
    {
        var work = new MaintenanceWorkOrder
        {
            EstimatedCost = 900000,
            ActualCost = 1000000,
            CostVarianceReason = "Private cost variance",
            AssetConditionAfter = "Repaired",
            AssetStatusAfter = AssetStatus.Active,
            CompletionSubmittedAt = DateTimeOffset.UtcNow,
            Vendor = "Private vendor",
            Status = WorkOrderStatus.Assigned
        };
        var view = IncidentProjection.Work(work, DateTimeOffset.UtcNow, false);
        Assert.Null(view.ActualCost); Assert.Null(view.EstimatedCost); Assert.Null(view.Vendor); Assert.Null(view.CostVarianceReason);
        Assert.Equal("Repaired", view.AssetConditionAfter); Assert.Equal(AssetStatus.Active.ToString(), view.AssetStatusAfter);
        Assert.NotNull(view.CompletionSubmittedAt); Assert.Equal("Assigned", view.Status);
    }
    [Fact]
    public async Task RevocationPreservesIncidentAndBlocksReasonOnlyOrEvidenceFreeResolution()
    {
        var owner = new User(Roles.Owner);
        var repository = Substitute.For<IIncidentRepository>();
        repository.ActiveRoleAsync(owner.UserId!.Value, Roles.Owner, default).Returns(true);
        var report = new IncidentReport
        {
            LocationId = Guid.NewGuid(),
            ReporterId = Guid.NewGuid(),
            Status = IncidentStatus.InProgress,
            Type = "Technical",
            Category = "Water",
            OwnerDecisionAt = DateTimeOffset.UtcNow
        };
        var work = new MaintenanceWorkOrder { IncidentId = report.Id, LocationId = report.LocationId, AssignedStaffId = Guid.NewGuid() };
        repository.IncidentAsync(report.Id, default).Returns(report);
        repository.WorkOrderAsync(work.Id, default).Returns(work);
        repository.WorkOrdersAsync(report.Id, default).Returns([work]);
        repository.EmergencyActionsAsync(report.Id, default).Returns([]);
        repository.EvidenceAsync(report.Id, default).Returns([]);
        repository.TransactionAsync<IncidentCommandResult>(Arg.Any<Guid>(), Arg.Any<Guid?>(), Arg.Any<Guid>(),
            Arg.Any<Guid>(), Arg.Any<Func<Task<IncidentCommandResult>>>(), default)
            .Returns(call => call.ArgAt<Func<Task<IncidentCommandResult>>>(4)());
        var service = Service(repository, owner);
        await service.RevokeWorkOrderAsync(work.Id, new(work.Version, "Owner takes responsibility"), Guid.NewGuid(), default);
        Assert.Equal(IncidentStatus.InProgress, report.Status);
        Assert.Equal(WorkOrderStatus.Cancelled, work.Status);
        Assert.Equal("Revoked", work.ClosureKind);
        Assert.Null(report.ResolvedAt);
        Assert.Equal("Revoked", IncidentProjection.Work(work, DateTimeOffset.UtcNow, true).ClosureKind);
        repository.Received(1).Add(Arg.Is<object>(value => value is IncidentActivity && ((IncidentActivity)value).Action == "work_order_revoked"));
        Assert.Equal("work_order_verification_required", (await Assert.ThrowsAsync<IncidentException>(() =>
            service.DecideAsync(report.Id, "resolve", new(report.Version, "No evidence"), Guid.NewGuid(), default))).Code);
        Assert.Equal("completion_evidence_required", (await Assert.ThrowsAsync<IncidentException>(() =>
            service.DirectAsync(report.Id, new(report.Version, 0, "Fixed", [], null), Guid.NewGuid(), default))).Code);
        repository.DidNotReceive().Add(Arg.Is<object>(value => value is MaintenanceExpense || value is MaintenanceHistory));
        Assert.Null(report.ResolvedAt);
    }

    [Fact]
    public async Task DirectAssignmentProgressDoesNotOverwriteProposalAndVerificationRejectsNonzeroCost()
    {
        var staff = new User(Roles.Staff);
        var repository = Substitute.For<IIncidentRepository>();
        var report = new IncidentReport { LocationId = Guid.NewGuid(), Status = IncidentStatus.InProgress };
        var work = new MaintenanceWorkOrder
        {
            IncidentId = report.Id,
            LocationId = report.LocationId,
            AssignedStaffId = staff.UserId!.Value,
            AssignmentMode = "DirectExecution",
            EstimatedCost = 0
        };
        repository.ActiveRoleAsync(staff.UserId.Value, Roles.Staff, default).Returns(true);
        repository.StaffAssignedAsync(staff.UserId.Value, report.LocationId, Arg.Any<DateOnly>(), default).Returns(true);
        repository.IncidentAsync(report.Id, default).Returns(report);
        repository.WorkOrderAsync(work.Id, default).Returns(work);
        repository.WorkEvidenceAsync(work.Id, default).Returns([]);
        repository.TransactionAsync<IncidentCommandResult>(Arg.Any<Guid>(), Arg.Any<Guid?>(), Arg.Any<Guid>(),
            Arg.Any<Guid>(), Arg.Any<Func<Task<IncidentCommandResult>>>(), default)
            .Returns(call => call.ArgAt<Func<Task<IncidentCommandResult>>>(4)());
        var service = Service(repository, staff);
        await service.ActAsync(work.Id, "start", new(work.Version), Guid.NewGuid(), default);
        await service.ActAsync(work.Id, "progress", new(work.Version, "First update"), Guid.NewGuid(), default);
        await service.ActAsync(work.Id, "progress", new(work.Version, "Second update"), Guid.NewGuid(), default);
        Assert.Equal(WorkOrderStatus.InProgress, work.Status);
        Assert.Null(work.ProposedSolution);
        Assert.Equal(0, work.ProposalVersion);
        repository.Received(1).Add(Arg.Is<object>(value => value is IncidentActivity && ((IncidentActivity)value).Action == "progress" && ((IncidentActivity)value).Note == "First update"));
        repository.Received(1).Add(Arg.Is<object>(value => value is IncidentActivity && ((IncidentActivity)value).Action == "progress" && ((IncidentActivity)value).Note == "Second update"));
        work.Submit(Guid.NewGuid());
        work.Result = "Staff completion";
        work.ActualCost = 10000;
        work.CompletionSubmittedAt = DateTimeOffset.UtcNow;
        var owner = new User(Roles.Owner);
        repository.ActiveRoleAsync(owner.UserId!.Value, Roles.Owner, default).Returns(true);
        Assert.Equal("direct_cost_limit_exceeded", (await Assert.ThrowsAsync<IncidentException>(() =>
            Service(repository, owner).VerifyAsync(work.Id, new WorkOrderVerification(work.Version), Guid.NewGuid(), default))).Code);
        Assert.Equal(WorkOrderStatus.PendingVerification, work.Status);
        repository.DidNotReceive().Add(Arg.Is<object>(value => value is MaintenanceExpense));
    }
    [Fact]
    public async Task TenantProgressProjectsOnlyPublicMilestonesAndHidesInternalWorkOrderData()
    {
        var user = new User(Roles.Tenant);
        var repository = Substitute.For<IIncidentRepository>();
        repository.ActiveRoleAsync(user.UserId!.Value, Roles.Tenant, default).Returns(true);
        var report = new IncidentReport
        {
            ReporterId = user.UserId.Value,
            ReporterRole = Roles.Tenant,
            Status = IncidentStatus.InProgress,
            LocationId = Guid.NewGuid()
        };
        repository.IncidentAsync(report.Id, default).Returns(report);
        repository.HistoryAsync(report.Id, Arg.Any<IncidentScope>(), 1, 100, default).Returns(
            new IncidentPage<IncidentActivityView>([
                new(Guid.NewGuid(), null, "reject", "PRIVATE REJECTION NOTE", DateTimeOffset.UtcNow.AddMinutes(-4), Guid.NewGuid(), "{\"Reason\":\"private\"}"),
                new(Guid.NewGuid(), null, "assigned", "PRIVATE OWNER NOTE", DateTimeOffset.UtcNow.AddMinutes(-3), Guid.NewGuid(), "{\"AssignedStaffId\":\"private\"}")
            ], 1, 100, 2));
        var order = new MaintenanceWorkOrder { IncidentId = report.Id, Status = WorkOrderStatus.InProgress };
        repository.WorkOrdersAsync(report.Id, default).Returns([order]);
        repository.WorkHistoryAsync(order.Id, Arg.Any<IncidentScope>(), 1, 100, default).Returns(
            new IncidentPage<IncidentActivityView>([
                new(Guid.NewGuid(), order.Id, "proposal_submitted", "PRIVATE INSPECTION NOTE", DateTimeOffset.UtcNow.AddMinutes(-2), Guid.NewGuid(), "{\"EstimatedCost\":999999}"),
                new(Guid.NewGuid(), order.Id, "progress", "PRIVATE STAFF PROGRESS", DateTimeOffset.UtcNow.AddMinutes(-1), Guid.NewGuid(), "{\"Vendor\":\"private\"}")
            ], 1, 100, 2));

        var progress = await Service(repository, user).TenantProgressAsync(report.Id, default);

        Assert.Equal("Nhân viên đang sửa chữa", progress.CurrentStep);
        Assert.Equal(4, progress.Events.Count);
        Assert.Contains(progress.Events, item => item.Message == "Báo cáo đã được xem xét và từ chối");
        Assert.Contains(progress.Events, item => item.Message == "Đã giao nhân viên kiểm tra và xử lý");
        Assert.Contains(progress.Events, item => item.Message == "Nhân viên đã kiểm tra thực tế và gửi phương án sửa chữa");
        Assert.Contains(progress.Events, item => item.Message == "Nhân viên đang thực hiện công việc");
        var rendered = string.Join(" ", progress.Events.Select(item => item.Message));
        Assert.DoesNotContain("PRIVATE", rendered);
        Assert.DoesNotContain("999999", rendered);
        Assert.DoesNotContain(order.Id.ToString(), rendered);
    }
    [Theory]
    [InlineData(0, 20)]
    [InlineData(1, 101)]
    [InlineData(1000001, 20)]
    public async Task InvalidPaginationCannotReachRepositoryList(int page, int size)
    {
        var repository = Substitute.For<IIncidentRepository>(); var user = new User(Roles.Owner);
        repository.ActiveRoleAsync(user.UserId!.Value, Roles.Owner, default).Returns(true);
        await Assert.ThrowsAsync<IncidentException>(() => Service(repository, user).ListAsync(new() { Page = page, PageSize = size }, default));
        await repository.DidNotReceiveWithAnyArgs().ListAsync(default!, default!, default);
    }
    private static IncidentService Service(IIncidentRepository repository, ICurrentUser user, IIncidentFiles? files = null) =>
        new(repository, user, new PermissionAccess(user, new ResourceAccess(user, Substitute.For<IStaffLocationAccess>())),
            files ?? Substitute.For<IIncidentFiles>(), Substitute.For<IBackgroundJobQueue>(), TimeProvider.System);
}
