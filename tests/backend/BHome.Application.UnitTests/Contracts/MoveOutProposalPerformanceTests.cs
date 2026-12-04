using BHome.Application.Contracts;
using BHome.Application.IdentityAccess;
using BHome.Application.PaymentsDebt;
using BHome.Domain.Billing;
using NSubstitute;

namespace BHome.Application.UnitTests.Contracts;

public sealed class MoveOutProposalPerformanceTests
{
    [Theory]
    [InlineData(0, 100, "Unpaid")]
    [InlineData(25, 75, "PartiallyPaid")]
    [InlineData(100, 0, "Paid")]
    public async Task PollReadsOnlyAuthoritativeBalanceWithoutLoadingFullContext(int allocated, int outstanding, string status)
    {
        var id = Guid.NewGuid(); var charge = Guid.NewGuid(); var actor = Guid.NewGuid();
        var repository = Substitute.For<ISettlementReceivablesRepository>();
        var user = Substitute.For<ICurrentUser>(); user.UserId.Returns(actor); user.IsInRole("Tenant").Returns(true);
        repository.CanReadAsync(id, actor, false, default).Returns(true);
        repository.PaymentStatusAsync(id, charge, actor, false, default).Returns(new SettlementPaymentStatusSnapshot(100, allocated, false));
        var service = new SettlementReceivablesService(repository, Substitute.For<IDepositDeductionEvidence>(), user, TimeProvider.System);
        var result = await service.PaymentStatusAsync(id, charge, default);
        Assert.Equal(new SettlementPaymentStatus(id, charge, outstanding, status), result);
        await repository.Received(1).CanReadAsync(id, actor, false, default);
        await repository.Received(1).PaymentStatusAsync(id, charge, actor, false, default);
        await repository.DidNotReceive().ContextAsync(Arg.Any<Guid>(), Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task PollRejectsOtherRecipientAndDisabledTestContractAndOverAllocation()
    {
        var id = Guid.NewGuid(); var charge = Guid.NewGuid(); var actor = Guid.NewGuid();
        var repository = Substitute.For<ISettlementReceivablesRepository>();
        var user = Substitute.For<ICurrentUser>(); user.UserId.Returns(actor); user.IsInRole("Tenant").Returns(true);
        repository.CanReadAsync(id, actor, false, default).Returns(true);
        repository.PaymentStatusAsync(id, charge, actor, false, default).Returns(
            (SettlementPaymentStatusSnapshot?)null, new SettlementPaymentStatusSnapshot(100, 0, true),
            new SettlementPaymentStatusSnapshot(100, 101, false));
        var service = new SettlementReceivablesService(repository, Substitute.For<IDepositDeductionEvidence>(), user, TimeProvider.System);
        Assert.Equal(404, (await Assert.ThrowsAsync<ContractException>(() => service.PaymentStatusAsync(id, charge, default))).Status);
        Assert.Equal("development_payment_unavailable", (await Assert.ThrowsAsync<ContractException>(() => service.PaymentStatusAsync(id, charge, default))).Code);
        Assert.Equal("settlement_ledger_integrity_failed", (await Assert.ThrowsAsync<ContractException>(() => service.PaymentStatusAsync(id, charge, default))).Code);
        await repository.DidNotReceive().ContextAsync(Arg.Any<Guid>(), Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task QrUsesOneAuthorizedContextAndPreservesAcceptedQuoteGate()
    {
        var id = Guid.NewGuid(); var room = Guid.NewGuid(); var inspection = Guid.NewGuid();
        var actor = Guid.NewGuid(); var owner = Guid.NewGuid(); var proposalId = Guid.NewGuid();
        var repository = Substitute.For<ISettlementReceivablesRepository>();
        var user = Substitute.For<ICurrentUser>(); user.UserId.Returns(actor); user.IsInRole("Tenant").Returns(true);
        repository.CanReadAsync(id, actor, false, default).Returns(true);
        var now = DateTimeOffset.UtcNow;
        var charge = new SettlementReceivable(Guid.NewGuid(), id, room, "TenantDamage", "damage", inspection, 1, null, 100,
            "Synthetic", "Test", [], [actor], owner, now, Guid.NewGuid(), "test");
        var balance = new SettlementReceivableBalance(charge, 0, 100, "Unpaid");
        var context = new SettlementChargeContext(new(id, room, "ledger", 0, [balance], []), id, inspection, 1,
            true, false, [], [], [actor], false);
        repository.ContextAsync(id, default).Returns(context);
        var proposal = new MoveOutChargeProposal(proposalId, id, "source", inspection, 1, [], 0, 0, 100, -100, null,
            owner, now, [actor], Guid.NewGuid(), "test", PhysicalReference: "physical",
            AutomaticCharges: [new("FinalUtility", "Electricity", "Electricity", 0, "E", []),
                new("FinalUtility", "Water", "Water", 0, "W", [])]);
        var feedback = new MoveOutChargeProposalFeedback(Guid.NewGuid(), id, proposalId, true, "", actor, now, Guid.NewGuid(), "test",
            Settlement: new("Payable", 100, 0, charge.Id, [charge.Id], []));
        repository.LatestProposalAsync(id, default).Returns(proposal);
        repository.ProposalFeedbackAsync(id, proposalId, default).Returns(feedback);
        repository.ProposalSourceAsync(id, context, default).Returns(
            new MoveOutChargeProposalSource(context, [], "source", true, PhysicalReference: "physical"),
            new MoveOutChargeProposalSource(context, [], "source", true, PhysicalReference: "changed"));
        var service = new SettlementReceivablesService(repository, Substitute.For<IDepositDeductionEvidence>(), user, TimeProvider.System,
            payments: Substitute.For<IPaymentRepository>());
        // No configured provider: the valid quote reaches the payment
        // configuration gate, while the changed inspection remains blocked.
        Assert.Equal("AutomaticPaymentUnavailable", (await service.TransferInstructionsAsync(id, charge.Id, default)).Availability);
        Assert.Equal("OwnerFinancialReviewRequired", (await service.TransferInstructionsAsync(id, charge.Id, default)).Availability);
        await repository.Received(2).ContextAsync(id, default);
        await repository.Received(2).ProposalSourceAsync(id, context, default);
        await repository.DidNotReceive().ProposalSourceAsync(id, default);
        await repository.DidNotReceive().ChargeReviewAsync(id, default);
    }

    [Fact]
    public async Task UtilityPreviewUsesOneLedgerSnapshotPerRequestAndRefreshesOnNextRequest()
    {
        var contract = Guid.NewGuid();
        var owner = Guid.NewGuid();
        var repository = Substitute.For<ISettlementReceivablesRepository>();
        var user = Substitute.For<ICurrentUser>();
        user.UserId.Returns(owner);
        user.IsInRole("Owner").Returns(true);
        repository.CanReadAsync(contract, owner, true, default).Returns(true);
        var context = new SettlementChargeContext(new(contract, Guid.NewGuid(), "ledger-one", 100, [], []),
            contract, Guid.NewGuid(), 1, true, false, [], [], [owner], false);
        var changed = context with { View = context.View with { Reference = "ledger-two", AvailableDeposit = 50 } };
        repository.ContextAsync(contract, default).Returns(context, changed);
        var day = new DateOnly(2026, 11, 1);
        var point = new BillableMeterPoint(Guid.NewGuid(), Guid.NewGuid(), day, 123, "synthetic-hash", 100, "ConfirmedFinal", Guid.NewGuid());
        repository.FinalUtilityAsync(contract, Arg.Any<UtilityType>(), default, Arg.Any<SettlementChargeContext>())
            .Returns(call => new FinalUtilityContext(call.Arg<SettlementChargeContext>(), Guid.NewGuid(),
                call.Arg<UtilityType>(), day, point, point, 0, null, null, null, [], FullyCovered: true));
        var service = new SettlementReceivablesService(repository, Substitute.For<IDepositDeductionEvidence>(), user, TimeProvider.System);

        var first = await service.PreviewFinalUtilitiesAsync(contract, default);
        var second = await service.PreviewFinalUtilitiesAsync(contract, default);

        Assert.Equal(2, first.Count);
        Assert.All(first.Concat(second), row =>
        {
            Assert.Equal(0m, row.Amount);
            Assert.Empty(row.MissingInputs);
        });
        Assert.NotEqual(first[0].Reference, second[0].Reference);
        Assert.NotEqual(first[1].Reference, second[1].Reference);
        await repository.Received(2).ContextAsync(contract, default);
        foreach (var type in new[] { UtilityType.Electricity, UtilityType.Water })
        {
            await repository.Received(1).FinalUtilityAsync(contract, type, default, context);
            await repository.Received(1).FinalUtilityAsync(contract, type, default, changed);
        }
    }
}
