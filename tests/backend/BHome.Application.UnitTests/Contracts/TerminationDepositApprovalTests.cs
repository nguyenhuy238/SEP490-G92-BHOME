using BHome.Application.Contracts;
using BHome.Domain.IdentityAccess;
using BHome.Domain.TenantContracts;
using NSubstitute;

namespace BHome.Application.UnitTests.Contracts;

public sealed partial class ContractServiceTests
{
    private static async Task<(Rig Rig, Contract Contract, MoveOutView Request)> DepositApprovalRequest()
    {
        var records = Substitute.For<ISettlementReceivablesRepository>();
        var r = new Rig(settlementRecords: records);
        var c = await r.Ready();
        c.Status = ContractStatus.Active;
        c.EndDate = Today.AddDays(90);
        records.ContextAsync(c.Id, default).Returns(new SettlementChargeContext(
            new(c.Id, c.RoomId, "synthetic", 1_000_000, [], []), c.Id,
            Guid.Empty, 0, false, false, [], [], [], false));
        r.User.Role = Roles.Tenant;
        r.User.UserId = c.TenantUserId;
        var request = await r.Service.RequestTerminationAsync(c.Id,
            new(Today.AddDays(30), "Synthetic early departure"), Guid.NewGuid(), false, default);
        r.User.Role = Roles.Owner;
        r.User.UserId = c.OwnerSignerId;
        return (r, c, request);
    }

    [Theory]
    [InlineData(0)]
    [InlineData(600000)]
    [InlineData(1000000)]
    public async Task EarlyDepositApprovalPersistsChoiceAndReplaysOnlyTheSameAmount(int amount)
    {
        var (r, c, request) = await DepositApprovalRequest();
        var before = await r.Service.GetTerminationReviewAsync(c.Id, default);
        Assert.True(before.CanChooseDepositReturn);
        Assert.Equal(1_000_000m, before.AvailableDeposit);
        var key = Guid.NewGuid();
        var input = new TerminationApproval(amount);
        await r.Service.ApproveTerminationAsync(c.Id, key, default, request.Version, input);
        var review = await r.Service.GetTerminationReviewAsync(c.Id, default);
        Assert.Equal((decimal)amount, review.ApprovedEarlyTerminationDepositReturn);
        var count = r.MoveHistory.Count;
        await r.Service.ApproveTerminationAsync(c.Id, key, default, request.Version, input);
        Assert.Equal(count, r.MoveHistory.Count);
        await Assert.ThrowsAsync<ContractException>(() => r.Service.ApproveTerminationAsync(c.Id,
            key, default, request.Version, new(amount == 0 ? 1 : 0)));
        Assert.Equal((decimal)amount, TerminationDepositApproval.Read(r.Moves.Single(), r.MoveHistory));
        r.User.Role = Roles.Staff;
        r.Staff.IsAssignedAsync(default, default, default).ReturnsForAnyArgs(true);
        Assert.DoesNotContain(await r.Service.MoveOutHistoryAsync(c.Id, default),
            h => h.Snapshot.Contains(nameof(TerminationDepositApproval)));
    }

    [Theory]
    [InlineData(-1)]
    [InlineData(1000001)]
    [InlineData(0.5)]
    public async Task EarlyDepositApprovalRejectsInvalidAmountsBeforeAnyStateChange(decimal amount)
    {
        var (r, c, request) = await DepositApprovalRequest();
        var count = r.MoveHistory.Count;
        var error = await Assert.ThrowsAsync<ContractException>(() => r.Service.ApproveTerminationAsync(
            c.Id, Guid.NewGuid(), default, request.Version, new(amount)));
        Assert.Equal("invalid_early_termination_deposit_return", error.Code);
        Assert.Equal(MoveOutStatus.Requested, r.Moves.Single().Status);
        Assert.Equal(count, r.MoveHistory.Count);
    }

    [Theory]
    [InlineData(Roles.Staff)]
    [InlineData(Roles.Tenant)]
    public async Task EarlyDepositApprovalRejectsNonOwner(string role)
    {
        var (r, c, request) = await DepositApprovalRequest();
        r.User.Role = role;
        await Assert.ThrowsAsync<ContractException>(() => r.Service.ApproveTerminationAsync(
            c.Id, Guid.NewGuid(), default, request.Version, new(100)));
        Assert.Equal(MoveOutStatus.Requested, r.Moves.Single().Status);
    }

    [Fact]
    public async Task EarlyDepositApprovalRejectsSpendingTheDepositOfContinuingTenants()
    {
        var (r, c, request) = await DepositApprovalRequest();
        r.Contracts.Add(new Contract
        {
            RoomId = c.RoomId,
            Kind = ContractKind.Main,
            Status = ContractStatus.Active,
            StartDate = c.StartDate,
            EndDate = c.EndDate
        });
        Assert.False((await r.Service.GetTerminationReviewAsync(c.Id, default)).CanChooseDepositReturn);
        await Assert.ThrowsAsync<ContractException>(() => r.Service.ApproveTerminationAsync(
            c.Id, Guid.NewGuid(), default, request.Version, new(100)));
        Assert.Equal(MoveOutStatus.Requested, r.Moves.Single().Status);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task EarlyDepositApprovalRejectsForcedAndExpiryBranches(bool forced)
    {
        var (r, c, request) = await DepositApprovalRequest();
        var move = r.Moves.Single();
        if (forced) move.PendingReason = "forced_move_out_requested";
        else move.IsExpiry = true;
        await Assert.ThrowsAsync<ContractException>(() => r.Service.ApproveTerminationAsync(
            c.Id, Guid.NewGuid(), default, request.Version, new(0)));
        Assert.Equal(MoveOutStatus.Requested, move.Status);
    }

    [Fact]
    public async Task EarlyDepositApprovalReviewMoneyRoundTripsAsStrings()
    {
        var (r, c, request) = await DepositApprovalRequest();
        await r.Service.ApproveTerminationAsync(c.Id, Guid.NewGuid(), default, request.Version, new(600000));
        var review = await r.Service.GetTerminationReviewAsync(c.Id, default);
        var json = System.Text.Json.JsonSerializer.Serialize(review);
        var restored = System.Text.Json.JsonSerializer.Deserialize<TerminationReview>(json)!;
        Assert.Equal(1000000m, restored.AvailableDeposit);
        Assert.Equal(600000m, restored.ApprovedEarlyTerminationDepositReturn);
    }
}
