using BHome.Application.Contracts;

namespace BHome.Application.UnitTests.Contracts;

public sealed class MoveOutProposalSettlementRulesTests
{
    private static (MoveOutChargeProposal Proposal, MoveOutChargeProposalFeedback Feedback, MoveOutChargeProposalSource Source) ApprovedLedger(decimal fees, bool early = false)
    {
        var contract = Guid.NewGuid(); var room = Guid.NewGuid(); var inspection = Guid.NewGuid();
        var owner = Guid.NewGuid(); var tenant = Guid.NewGuid(); var proposalId = Guid.NewGuid();
        const decimal deposit = 3000000m;
        var now = DateTimeOffset.UtcNow;
        SettlementReceivable Charge(string kind, decimal amount) => new(Guid.NewGuid(), contract, room,
            kind, Guid.NewGuid().ToString(), inspection, 1, null, amount, "Synthetic verified charge", "TEST",
            [], [tenant], owner, now, Guid.NewGuid(), "TEST");
        var electricity = Charge("FinalUtility", 0); var water = Charge("FinalUtility", 0);
        var damage = Charge("TenantDamage", fees);
        var retained = Charge(MoveOutProposalSettlementRules.EarlyTerminationDepositKind, deposit);
        var charges = early ? new[] { electricity, water, damage, retained } : new[] { electricity, water, damage };
        var total = fees + (early ? deposit : 0);
        var applied = Math.Min(deposit, total);
        var offset = new DepositOffsetApproval(Guid.NewGuid(), contract, contract, early ? retained.Id : damage.Id,
            null, applied, "Synthetic approved offset", owner, now, Guid.NewGuid(), Guid.NewGuid(), "TEST", "ref", "{}");
        var signedBalance = deposit - total;
        MoveOutAutomaticCharge[] automatic = [new("FinalUtility", "Electricity", "Electricity", 0, "E", []),
            new("FinalUtility", "Water", "Water", 0, "W", [])];
        if (early) automatic = [.. automatic, new(MoveOutProposalSettlementRules.EarlyTerminationDepositKind,
            MoveOutProposalSettlementRules.EarlyTerminationDepositKind, "Retained deposit", deposit, "D", [])];
        var proposal = new MoveOutChargeProposal(proposalId, contract, "source", inspection, 1, [], deposit, deposit,
            total, signedBalance, null, owner, now, [tenant], Guid.NewGuid(), "fingerprint",
            PhysicalReference: "physical", AutomaticCharges: automatic);
        var outcome = new MoveOutProposalSettlement(signedBalance < 0 ? "Payable" : signedBalance > 0 ? "RefundEligible" : "Settled",
            Math.Max(0, -signedBalance), Math.Max(0, signedBalance), signedBalance < 0 ? damage.Id : null,
            charges.Select(c => c.Id).ToArray(), [offset.Id]);
        var feedback = new MoveOutChargeProposalFeedback(Guid.NewGuid(), contract, proposalId, true, "", tenant,
            now, Guid.NewGuid(), "fingerprint", Settlement: outcome);
        var balances = charges.Select(c => new SettlementReceivableBalance(c, c.Id == offset.ReceivableId ? applied : 0,
            c.Amount - (c.Id == offset.ReceivableId ? applied : 0), "Synthetic")).ToArray();
        var view = new SettlementReceivablesView(contract, room, "view", Math.Max(0, signedBalance), balances, [offset]);
        var context = new SettlementChargeContext(view, contract, inspection, 1, false, false, [], [], [tenant], false,
            VerifiedDeposit: deposit, TenantEarlyTermination: early);
        return (proposal, feedback, new(context, [], "source", true, PhysicalReference: "physical"));
    }

    [Theory]
    [InlineData(2800000, false)]
    [InlineData(3000000, false)]
    [InlineData(3500000, false)]
    [InlineData(655000, true)]
    public void ApprovedQuoteProvenanceRemainsSeparateFromPaymentAndRefundStatus(int fees, bool early)
    {
        var (proposal, feedback, source) = ApprovedLedger(fees, early);
        Assert.True(MoveOutProposalSettlementRules.MatchesApprovedLedger(proposal, feedback, source));
        Assert.True(MoveOutProposalSettlementRules.MatchesApprovedLedger(proposal, feedback,
            source with { PhysicalReference = "completed-lifecycle", AcceptedInspectionReference = "physical" }));
        Assert.False(MoveOutProposalSettlementRules.MatchesApprovedLedger(proposal, feedback with { Confirmed = false }, source));
        Assert.False(MoveOutProposalSettlementRules.MatchesApprovedLedger(proposal, feedback, source with { PhysicalReference = "new-inspection" }));
        Assert.False(MoveOutProposalSettlementRules.MatchesApprovedLedger(proposal, feedback, source with { Forced = true }));
        Assert.False(MoveOutProposalSettlementRules.MatchesApprovedLedger(proposal, feedback,
            source with { Context = source.Context with { View = source.Context.View with { Offsets = [] } } }));
        Assert.False(MoveOutProposalSettlementRules.MatchesApprovedLedger(proposal, feedback,
            source with { Context = source.Context with { View = source.Context.View with { Receivables = source.Context.View.Receivables.Skip(1).ToArray() } } }));
        Assert.False(MoveOutProposalSettlementRules.MatchesApprovedLedger(proposal, feedback with
        { Settlement = feedback.Settlement! with { RefundAmount = feedback.Settlement!.RefundAmount + 1 } }, source));
    }

    [Fact]
    public void EarlyTerminationCannotUseRetainedDepositToPayMoveOutDamage()
    {
        var (proposal, feedback, source) = ApprovedLedger(655000, early: true);
        var damage = source.Context.View.Receivables.Single(row => row.Charge.Kind == "TenantDamage");
        var incorrect = source.Context.View.Offsets.Single() with { ReceivableId = damage.Charge.Id };
        Assert.False(MoveOutProposalSettlementRules.MatchesApprovedLedger(proposal, feedback,
            source with { Context = source.Context with { View = source.Context.View with { Offsets = [incorrect] } } }));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void PrepaidCurrentRentPreservesGrossChargeAndNeverConsumesSecurityDeposit(bool early)
    {
        var (proposal, feedback, source) = ApprovedLedger(655000, early);
        const decimal prepaid = 3000000;
        var rent = new SettlementReceivable(Guid.NewGuid(), proposal.ContractId, source.Context.View.RoomId,
            "FinalFixed", "synthetic-prepaid-rent", proposal.InspectionId, proposal.InspectionVersion, null, prepaid,
            "Tiền thuê tháng hiện tại", "Synthetic approved current rent", [], proposal.RecipientUserIds,
            proposal.OwnerUserId, proposal.SentAt, Guid.NewGuid(), "synthetic-rent");
        proposal = proposal with
        {
            TotalCharges = proposal.TotalCharges + prepaid,
            AutomaticCharges = [.. proposal.AutomaticCharges!, new("FinalFixed", "RENT", "Tiền thuê", prepaid,
                "synthetic-rent", [], PrepaidRentApplied: prepaid)]
        };
        feedback = feedback with
        {
            Settlement = feedback.Settlement! with { CreatedReceivableIds = [.. feedback.Settlement!.CreatedReceivableIds, rent.Id] }
        };
        source = source with
        {
            Context = source.Context with
            {
                View = source.Context.View with
                {
                    Receivables = [.. source.Context.View.Receivables, new(rent, prepaid, 0, "Paid", prepaid)]
                }
            }
        };
        Assert.True(MoveOutProposalSettlementRules.MatchesApprovedLedger(proposal, feedback, source));
        Assert.False(MoveOutProposalSettlementRules.MatchesApprovedLedger(proposal with
        {
            SignedBalance = proposal.SignedBalance - prepaid
        }, feedback, source));
        Assert.False(MoveOutProposalSettlementRules.MatchesApprovedLedger(proposal, feedback, source with
        {
            Context = source.Context with
            {
                View = source.Context.View with
                {
                    Receivables = source.Context.View.Receivables.Select(row => row with { PrepaidRentApplied = 0 }).ToArray()
                }
            }
        }));
        Assert.False(MoveOutProposalSettlementRules.MatchesApprovedLedger(proposal with
        {
            AutomaticCharges = proposal.AutomaticCharges!.Select(line => line.Code == "RENT" ? line with { Code = "ELECTRICITY" } : line).ToArray()
        }, feedback, source));
    }

    [Theory]
    [InlineData(true, true, -1, true)]
    [InlineData(true, true, 0, false)]
    [InlineData(true, true, 1, false)]
    [InlineData(false, true, -1, false)]
    [InlineData(true, false, -1, false)]
    public void OnlyApprovedTenantInitiatedEarlyReturnRetainsDeposit(bool tenantRequested, bool approved,
        int daysFromEnd, bool expected)
    {
        var tenant = Guid.NewGuid();
        var end = new DateOnly(2027, 11, 30);
        Assert.Equal(expected, MoveOutProposalSettlementRules.IsTenantEarlyTermination(
            tenant, tenantRequested ? tenant : Guid.NewGuid(), approved, end.AddDays(daysFromEnd), end));
        Assert.False(MoveOutProposalSettlementRules.IsTenantEarlyTermination(tenant, tenant, true, null, end));
    }

    [Fact]
    public void EarlyReturnRetainsOnlyAvailableVerifiedDepositAndCannotRequestRefund()
    {
        var view = new SettlementReceivablesView(Guid.NewGuid(), Guid.NewGuid(), "verified-ref", 4_000_000, [], []);
        var context = new SettlementChargeContext(view, Guid.NewGuid(), Guid.NewGuid(), 1,
            true, false, [], [], [], false, VerifiedDeposit: 5_000_000, TenantEarlyTermination: true);
        Assert.Equal(4_000_000m, MoveOutProposalSettlementRules.DepositToRetain(context));
        Assert.Equal(-255_500m, view.AvailableDeposit - MoveOutProposalSettlementRules.DepositToRetain(context) - 255_500m);
        Assert.False(MoveOutProposalSettlementRules.MatchesCurrentRefundBalance(context, 4_000_000));
        Assert.Equal(0m, MoveOutProposalSettlementRules.DepositToRetain(context with { TenantEarlyTermination = false }));
        Assert.Equal(0m, MoveOutProposalSettlementRules.DepositToRetain(context with { View = view with { AvailableDeposit = 0 } }));
    }

    [Fact]
    public void OwnerEarlyDepositReturnIsBoundedAndLegacyRefundRemainsBlocked()
    {
        var (_, _, source) = ApprovedLedger(655000, early: true);
        var context = source.Context with { View = source.Context.View with { AvailableDeposit = 3_000_000, Receivables = [], Offsets = [] } };
        Assert.True(MoveOutProposalSettlementRules.ValidDepositReturn(context, null));
        Assert.True(MoveOutProposalSettlementRules.ValidDepositReturn(context, 0));
        Assert.True(MoveOutProposalSettlementRules.ValidDepositReturn(context, 1_000_000));
        Assert.True(MoveOutProposalSettlementRules.ValidDepositReturn(context, 3_000_000));
        Assert.False(MoveOutProposalSettlementRules.ValidDepositReturn(context, -1));
        Assert.False(MoveOutProposalSettlementRules.ValidDepositReturn(context, 3_000_001));
        Assert.False(MoveOutProposalSettlementRules.ValidDepositReturn(context, 1.5m));
        Assert.False(MoveOutProposalSettlementRules.ValidDepositReturn(context with { TenantEarlyTermination = false }, 0));
        Assert.False(MoveOutProposalSettlementRules.ValidDepositReturn(source.Context, 0));
        var residual = context with { View = context.View with { AvailableDeposit = 345_000 } };
        Assert.False(MoveOutProposalSettlementRules.MatchesCurrentRefundBalance(residual, 345_000));
        Assert.True(MoveOutProposalSettlementRules.MatchesCurrentRefundBalance(residual, 345_000, 1_000_000));
        Assert.False(MoveOutProposalSettlementRules.MatchesCurrentRefundBalance(residual, 345_000, 344_999));
        Assert.False(MoveOutProposalSettlementRules.MatchesCurrentRefundBalance(residual, 345_001, 1_000_000));
    }

    [Fact]
    public void VerifiedCompletionAcceptsEachQuotedPayableButNeverAnUnrelatedReceivable()
    {
        var electricity = Guid.NewGuid(); var water = Guid.NewGuid(); var covered = Guid.NewGuid();
        var settlement = new MoveOutProposalSettlement("Payable", 400_000, 0, null, [electricity, water, covered], [],
            PayableReceivables: [new(electricity, 100_000, "Electricity"), new(water, 300_000, "Water")]);
        Assert.True(MoveOutProposalSettlementRules.IsQuotedPayable(settlement, electricity));
        Assert.True(MoveOutProposalSettlementRules.IsQuotedPayable(settlement, water));
        Assert.False(MoveOutProposalSettlementRules.IsQuotedPayable(settlement, covered));
        Assert.False(MoveOutProposalSettlementRules.IsQuotedPayable(settlement, Guid.NewGuid()));
        Assert.False(MoveOutProposalSettlementRules.IsQuotedPayable(settlement with { Status = "Settled" }, water));
        Assert.False(MoveOutProposalSettlementRules.IsQuotedPayable(settlement with { CreatedReceivableIds = [electricity] }, water));
        Assert.True(MoveOutProposalSettlementRules.IsQuotedPayable(settlement with { PayableReceivables = null, PayableReceivableId = electricity }, electricity));
    }

    [Fact]
    public void OnlyOfferedUniqueItemsCanBeDisputedAndConfirmedItemsCannotBeDisputed()
    {
        var assetId = Guid.NewGuid();
        MoveOutProposedCharge[] offered =
        [
            new("Asset", assetId, null, null, 200_000, "Owner inspected damaged asset"),
            new("RoomCheck", null, "cleanliness", null, 100_000, "Owner inspected cleaning")
        ];
        var disputed = new MoveOutChargeProposalDisputedItem("RoomCheck", null, "cleanliness", null,
            "  Tenant disputes cleanliness  ");
        Assert.Equal("Tenant disputes cleanliness", Assert.Single(
            SettlementReceivablesService.NormalizeDisputedItems([disputed], offered, false)).Reason);
        Assert.Throws<ContractException>(() =>
            SettlementReceivablesService.NormalizeDisputedItems([disputed, disputed], offered, false));
        Assert.Throws<ContractException>(() =>
            SettlementReceivablesService.NormalizeDisputedItems([disputed], offered, true));
        Assert.Throws<ContractException>(() =>
            SettlementReceivablesService.NormalizeDisputedItems(
                [disputed with { RoomCheckCode = "walls_ceiling_floor" }], offered, false));
    }

    [Fact]
    public void RefundPetitionMustMatchCurrentVerifiedDepositAndHaveNoNewUnpaidInvoice()
    {
        var view = new SettlementReceivablesView(Guid.NewGuid(), Guid.NewGuid(), "verified-ref",
            200_000, [], []);
        var context = new SettlementChargeContext(view, Guid.NewGuid(), Guid.NewGuid(), 1,
            true, false, [], [], [], false);
        Assert.True(MoveOutProposalSettlementRules.MatchesCurrentRefundBalance(context, 200_000));
        Assert.False(MoveOutProposalSettlementRules.MatchesCurrentRefundBalance(context, 201_000));
        Assert.False(MoveOutProposalSettlementRules.MatchesCurrentRefundBalance(
            context with { View = view with { AvailableDeposit = 100_000 } }, 200_000));
        Assert.True(MoveOutProposalSettlementRules.MatchesCurrentRefundBalance(
            context with { InspectionConfirmed = false }, 200_000));
        Assert.False(MoveOutProposalSettlementRules.MatchesCurrentRefundBalance(
            context with { HasLegacyDeductions = true }, 200_000));
        Assert.False(MoveOutProposalSettlementRules.MatchesCurrentRefundBalance(
            context with
            {
                View = view with
                {
                    Invoices =
                [new SettlementOffsetInvoice(Guid.NewGuid(), new DateOnly(2026, 11, 1), 100_000, 0, 100_000)]
                }
            },
            200_000));
    }
}
