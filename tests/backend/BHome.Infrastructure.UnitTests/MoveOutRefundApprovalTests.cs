using BHome.Application.Contracts;

namespace BHome.Infrastructure.UnitTests;

public sealed class MoveOutRefundApprovalTests
{
    [Fact]
    public void ApprovalCanReleaseOccupancyWithUnusedPrepaidRentButCannotClearOtherDebts()
    {
        const string deposit = "deposit_deduction_refund_policy_required";
        const string advance = "advance_rent_source_refund_pending";
        const string excess = "receipt_excess_refund_pending";
        Assert.True(ContractService.OnlyOutgoingRefundsPending([deposit], 0));
        Assert.True(ContractService.OnlyOutgoingRefundsPending([deposit, advance, excess], 3000000m));
        Assert.False(ContractService.OnlyOutgoingRefundsPending([deposit, advance, excess], 0));
        Assert.False(ContractService.OnlyOutgoingRefundsPending([deposit, excess], 3000000m));
        Assert.False(ContractService.OnlyOutgoingRefundsPending([advance], 3000000m));
        Assert.False(ContractService.OnlyOutgoingRefundsPending([deposit, "invoice_outstanding"], 0));
        Assert.False(ContractService.OnlyOutgoingRefundsPending([deposit, advance, excess, "bank_transfer_pending_review"], 3000000m));
        Assert.False(ContractService.OnlyOutgoingRefundsPending([deposit, "refund_evidence_integrity_failed"], 0));
    }
}
