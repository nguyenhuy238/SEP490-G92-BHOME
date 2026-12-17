using BHome.Application.IdentityAccess;
using BHome.Application.IncidentMaintenance;
using BHome.Application.Jobs;
using BHome.Domain.IdentityAccess;
using BHome.Domain.IncidentMaintenance;
using NSubstitute;

namespace BHome.Application.UnitTests.IncidentMaintenance;

public sealed class WorkOrderReworkTests
{
    private sealed class Owner : ICurrentUser
    {
        public Guid? UserId { get; } = Guid.NewGuid();
        public bool IsInRole(string role) => role == Roles.Owner;
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task ReworkReauthorizesCostAndRetainsOldCompletionInHistory(bool direct)
    {
        var owner = new Owner(); var repository = Substitute.For<IIncidentRepository>();
        var report = new IncidentReport { LocationId = Guid.NewGuid(), Status = IncidentStatus.InProgress };
        var oldStaff = Guid.NewGuid(); var newStaff = Guid.NewGuid(); var completion = Guid.NewGuid();
        var work = new MaintenanceWorkOrder
        {
            IncidentId = report.Id,
            LocationId = report.LocationId,
            AssignedStaffId = oldStaff,
            Description = "Previous task",
            ExpectedOutcome = "Previous result",
            TargetCompletionAt = DateTimeOffset.UtcNow.AddDays(1),
            AssignmentMode = direct ? "DirectExecution" : "ProposalRequired",
            DirectCostLimit = direct ? 100 : null,
            EstimatedCost = direct ? null : 100,
            ProposalVersion = 1,
            ApprovedProposalVersion = direct ? null : 1,
            ApprovedAt = direct ? null : DateTimeOffset.UtcNow,
            ApprovedById = direct ? null : owner.UserId,
            Status = WorkOrderStatus.PendingVerification,
            CompletionActivityId = completion,
            Result = "Previous completion",
            ActualCost = 90,
            CostVarianceReason = "Previous variance",
            AssetConditionAfter = "Still damaged",
            AssetStatusAfter = BHome.Domain.PropertyManagement.AssetStatus.NeedsRepair,
            CompletionSubmittedAt = DateTimeOffset.UtcNow
        };
        repository.ActiveRoleAsync(owner.UserId!.Value, Roles.Owner, default).Returns(true);
        repository.IncidentAsync(report.Id, default).Returns(report);
        repository.WorkOrderAsync(work.Id, default).Returns(work);
        repository.ResponsibleStaffAsync(report.LocationId, Arg.Any<DateOnly>(), default).Returns(newStaff);
        repository.TransactionAsync<IncidentCommandResult>(Arg.Any<Guid>(), Arg.Any<Guid?>(), Arg.Any<Guid>(),
            Arg.Any<Guid>(), Arg.Any<Func<Task<IncidentCommandResult>>>(), default)
            .Returns(call => call.ArgAt<Func<Task<IncidentCommandResult>>>(4)());
        var service = new IncidentService(repository, owner, new PermissionAccess(owner, new ResourceAccess(owner, Substitute.For<IStaffLocationAccess>())),
            Substitute.For<IIncidentFiles>(), Substitute.For<IBackgroundJobQueue>(), TimeProvider.System);
        var due = DateTimeOffset.UtcNow.AddDays(3);
        var version = work.Version;
        var invalid = await Assert.ThrowsAsync<IncidentException>(() => service.ReworkAsync(work.Id,
            new(version, "   ", "Updated task", "Updated outcome", due, 200), Guid.NewGuid(), default));
        Assert.Equal("invalid_incident_text", invalid.Code);
        Assert.Equal(version, work.Version);
        var result = await service.ReworkAsync(work.Id, new(version, "Fix leak", "Updated task", "Updated outcome", due, 200), Guid.NewGuid(), default);
        Assert.Equal(work.Id, result.WorkOrderId);
        Assert.Equal(version + 1, work.Version);
        Assert.Equal(newStaff, work.AssignedStaffId);
        Assert.Equal(WorkOrderStatus.InProgress, work.Status);
        Assert.Equal("Updated task", work.Description);
        Assert.Equal("Updated outcome", work.ExpectedOutcome);
        Assert.Equal(due, work.TargetCompletionAt);
        Assert.Equal(200m, direct ? work.DirectCostLimit : work.EstimatedCost);
        Assert.Null(work.CompletionActivityId); Assert.Null(work.Result); Assert.Null(work.ActualCost);
        Assert.Null(work.CostVarianceReason); Assert.Null(work.AssetConditionAfter); Assert.Null(work.AssetStatusAfter);
        Assert.Null(work.CompletionSubmittedAt);
        Assert.True(work.ExecutionAuthorized);
        repository.Received(1).Add(Arg.Is<object>(x => x is IncidentActivity && ((IncidentActivity)x).Action == "rework" && ((IncidentActivity)x).DataJson.Contains(completion.ToString())));
        repository.Received(1).Add(Arg.Is<object>(x => x is IncidentNotification && ((IncidentNotification)x).RecipientId == newStaff));
        repository.DidNotReceive().Add(Arg.Is<object>(x => x is IncidentNotification && ((IncidentNotification)x).RecipientId == oldStaff));
        work.Submit(Guid.NewGuid());
        work.ActualCost = 201;
        work.CompletionSubmittedAt = DateTimeOffset.UtcNow;
        var error = await Assert.ThrowsAsync<IncidentException>(() => service.VerifyAsync(work.Id,
            new WorkOrderVerification(work.Version), Guid.NewGuid(), default));
        Assert.Equal(direct ? "direct_cost_limit_exceeded" : "approved_cost_limit_exceeded", error.Code);
        Assert.Equal(WorkOrderStatus.PendingVerification, work.Status);
        repository.DidNotReceive().Add(Arg.Is<object>(x => x is MaintenanceExpense));
    }
}
