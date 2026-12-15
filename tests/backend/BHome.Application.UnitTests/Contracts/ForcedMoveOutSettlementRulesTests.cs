using BHome.Application.Contracts;

namespace BHome.Application.UnitTests.Contracts;

public sealed class ForcedMoveOutSettlementRulesTests
{
    [Fact]
    public void ApprovalBindsInspectionReviewAndActualOutstandingLedger()
    {
        var id = Guid.NewGuid();
        var inspection = Guid.NewGuid();
        var owner = Guid.NewGuid();
        var room = Guid.NewGuid();
        var tenant = Guid.NewGuid();
        var now = DateTimeOffset.UtcNow;
        var invoice = new SettlementOffsetInvoice(Guid.NewGuid(), new DateOnly(2026, 12, 1), 500, 200, 300);
        var charge = new SettlementReceivable(Guid.NewGuid(), id, room, "TenantDamage", "damage",
            inspection, 1, null, 400, "Damage", "TEST", [], [tenant], owner, now, Guid.NewGuid(), "hash");
        var offset = new DepositOffsetApproval(Guid.NewGuid(), id, id, charge.Id, null, 100, "Offset", owner,
            now, Guid.NewGuid(), Guid.NewGuid(), "hash", "ref", "{}");
        var balance = new SettlementReceivableBalance(charge, 100, 300, "PartiallyPaid");
        var view = new SettlementReceivablesView(id, room, "ref", 0, [balance], [offset], Invoices: [invoice]);
        var context = new SettlementChargeContext(view, id, inspection, 1, false, false, [], [], [tenant], false, ForcedMoveOut: true);
        var source = new MoveOutChargeProposalSource(context, [], "source", true, PhysicalReference: "physical", Forced: true);
        var review = new SettlementChargeReview(Guid.NewGuid(), id, "review", [charge.Id], "Approved", owner, now, Guid.NewGuid(), "hash");
        var closed = new SettlementFinancialClose(Guid.NewGuid(), id, "ref", [offset.Id], null, null, 600, 0,
            owner, now, Guid.NewGuid(), "hash", review.Id, [], null, inspection, 1, "physical",
            ForcedChargeIds: [charge.Id], ForcedInvoices: [invoice]);
        bool Matches(MoveOutChargeProposalSource candidate) =>
            ForcedMoveOutSettlementRules.MatchesApproval(closed, candidate, review, "review");
        Assert.True(Matches(source));
        Assert.False(Matches(source with { Forced = false }));
        Assert.False(Matches(source with { PhysicalReference = "changed" }));
        Assert.False(Matches(source with { Context = context with { InspectionVersion = 2 } }));
        Assert.False(Matches(source with { Context = context with { View = view with { Offsets = [] } } }));
        Assert.False(Matches(source with { Context = context with { View = view with { Receivables = [] } } }));
        Assert.False(Matches(source with { Context = context with { View = view with { AvailableDeposit = 1 } } }));
        Assert.False(Matches(source with { Context = context with { View = view with { Invoices = [invoice with { Outstanding = 301 }] } } }));
        Assert.False(ForcedMoveOutSettlementRules.MatchesApproval(closed, source, review, "stale"));
        Assert.True(Matches(source with
        {
            Context = context with
            {
                View = view with
                {
                    Invoices = [invoice with { Allocated = 300, Outstanding = 200 }],
                    Receivables = [balance with { Allocated = 200, Outstanding = 200 }]
                }
            }
        }));
    }

    [Theory]
    [InlineData("invoice_outstanding", true)]
    [InlineData("settlement_receivable_outstanding", true)]
    [InlineData("deposit_deduction_refund_policy_required", true)]
    [InlineData("final_meter_readings_required", false)]
    [InlineData("bank_transfer_pending_review", false)]
    [InlineData("unknown_integrity_blocker", false)]
    public void PhysicalClosureDoesNotPretendResidualMoneyWasPaid(string blocker, bool allowed)
    {
        var summary = new ContractSettlementSummary(Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(), "P101",
            Guid.NewGuid(), 300, 0, null, null, null, null, [], [blocker], false, false, "ref");
        Assert.Equal(allowed, ForcedMoveOutSettlementRules.CanClose(summary));
        Assert.False(ForcedMoveOutSettlementRules.CanClose(summary with { OtherActiveContracts = true }));
    }
}
