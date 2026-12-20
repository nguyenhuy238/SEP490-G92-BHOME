using System.Text.Json;
using BHome.Domain.PropertyManagement;
using BHome.Domain.TenantContracts;

namespace BHome.Application.Contracts;

public sealed partial class ContractService
{
    private async Task VerifyFinalMoveOutReadingsAsync(Contract contract, HandoverSnapshot observed,
        DateOnly endDate, CancellationToken token)
    {
        var readings = await repository.FinalReadingsAsync(contract.Id, contract.RoomId, endDate, token);
        foreach (var expected in new[] { observed.Electricity, observed.Water })
        {
            var reading = readings.SingleOrDefault(r => r.Id == expected.Id && r.UtilityType == expected.UtilityType &&
                r.Value == expected.Value && r.EvidenceId == expected.EvidenceId &&
                r.EvidenceHash == expected.EvidenceHash)
                ?? throw ContractException.Conflict("confirmed_final_readings_required");
            using var bytes = new MemoryStream();
            await storage.CopyToAsync(reading.EvidenceObjectKey, bytes, token);
            if (FileHash(bytes) != reading.EvidenceHash)
                throw ContractException.Conflict("inspection_evidence_integrity_failed");
        }
    }

    // A signed SePay settlement webhook is not by itself permission to vacate a
    // room. The Owner's *priced* proposal, the Tenant's immutable acceptance,
    // Staff's unchanged final inspection and today's fully paid ledger are all
    // mandatory. This path never executes for ordinary invoices or deposits.
    // No HTTP user identity is present on a webhook, so the authorizing Owner is
    // taken from that verified proposal, and the system action is audited.
    public Task<bool> TryCompleteAfterVerifiedSettlementAsync(Guid contractId, Guid receivableId,
        CancellationToken token) => TryCompleteAcceptedProposalAsync(contractId, receivableId, token);

    // Invoked only after a committed zero-balance acceptance or verified
    // classified refund. The ledger must independently prove resolution.
    public Task<bool> TryCompleteAfterVerifiedDepositSettlementAsync(Guid contractId, CancellationToken token) =>
        TryCompleteAcceptedProposalAsync(contractId, null, token);

    // Released prepaid rent also appears as excess on its original receipt.
    // Keep both balances open for payout. Never waive an unrelated receipt issue.
    internal static bool OnlyOutgoingRefundsPending(IReadOnlyList<string> items, decimal advanceRefund) =>
        items.Contains("deposit_deduction_refund_policy_required") &&
        items.All(item => item == "deposit_deduction_refund_policy_required" ||
            advanceRefund > 0 && items.Contains("advance_rent_source_refund_pending") &&
            item is "advance_rent_source_refund_pending" or "receipt_excess_refund_pending");

    private sealed record ApprovedReturn(Guid ProposalId, Guid OwnerId, Guid TenantId, decimal Amount);

    // Called only within the Owner decision transaction. The refund remains payable
    // until its separate transfer and evidence are verified.
    internal Task<bool> TryCompleteOnRefundApprovalAsync(Guid contractId, Guid proposalId, Guid ownerId,
        Guid tenantId, decimal amount, CancellationToken token) =>
        TryCompleteAcceptedProposalAsync(contractId, null, token, new(proposalId, ownerId, tenantId, amount));

    private async Task<bool> TryCompleteAcceptedProposalAsync(Guid contractId, Guid? receivableId,
        CancellationToken token, ApprovedReturn? refund = null)
    {
        if (settlementRecords is null || contractId == Guid.Empty || receivableId == Guid.Empty)
            return false;

        var before = await repository.FindAsync(contractId, token);
        if (before is null) return false;
        if (before.Status == ContractStatus.Terminated)
            return refund is null && (await repository.MoveOutAsync(contractId, token))?.Status == MoveOutStatus.Completed;
        if (before.Status != ContractStatus.Active) return false;

        return await repository.InTransactionAsync(before.RoomId, async () =>
        {
            var contract = await repository.FindAsync(contractId, token);
            var move = await repository.MoveOutAsync(contractId, token);
            if (contract?.Status == ContractStatus.Terminated && move?.Status == MoveOutStatus.Completed)
                return refund is null;
            if (contract is null || contract.Status != ContractStatus.Active ||
                contract.Kind is not (ContractKind.Main or ContractKind.Renewal) ||
                move?.Status is not (MoveOutStatus.Inspected or MoveOutStatus.PendingSettlement or MoveOutStatus.Settled) || move.InspectedAt is null ||
                move.ApprovedAt is null || move.ElectricityReadingId is null || move.WaterReadingId is null)
                return false;

            // Full verified settlement closes immediately, even when the recorded
            // inspection date is ahead of the current business/demo clock.
            // Preserve that agreed date and verify the physical snapshot below.
            var inspectionDate = DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeBySystemTimeZoneId(
                move.InspectedAt.Value, "Asia/Ho_Chi_Minh").DateTime);
            if (inspectionDate < move.ProposedDate) return false;

            var source = await settlementRecords.ProposalSourceAsync(contractId, token);
            var proposal = await settlementRecords.LatestProposalAsync(contractId, token);
            if (proposal is null || proposal.ContractId != contractId ||
                proposal.OwnerUserId != contract.OwnerSignerId ||
                source.Context.HasLegacyDeductions || source.Context.View.AvailableDeposit != (refund?.Amount ?? 0) ||
                source.Context.View.Receivables.Any(r => r.Outstanding != 0) ||
                source.Context.View.Invoices?.Any(i => i.Outstanding != 0) == true)
                return false;

            var feedback = await settlementRecords.ProposalFeedbackAsync(contractId, proposal.Id, token);
            var settlement = feedback?.Settlement;
            if (!MoveOutProposalSettlementRules.MatchesApprovedLedger(proposal, feedback, source) || settlement is null ||
                (receivableId is { } paidId ? !MoveOutProposalSettlementRules.IsQuotedPayable(settlement, paidId) :
                    settlement.Status is not ("Settled" or "RefundEligible")))
                return false;

            var summary = ledger is IContractSettlementDetails details ? await details.SummaryAsync(contractId, token) : null;
            if (summary?.AcceptedMoveOutProposalId != proposal.Id) return false;
            if (refund is not null)
            {
                if (source.Forced || refund.OwnerId != proposal.OwnerUserId || refund.TenantId != contract.TenantUserId ||
                    refund.ProposalId != proposal.Id || settlement.Status != "RefundEligible" ||
                    settlement.RefundAmount != refund.Amount || summary.AcceptedMoveOutRefundAmount != refund.Amount ||
                    summary.Calculation?.AvailableSecurityDeposit != refund.Amount ||
                    !MoveOutProposalSettlementRules.MatchesCurrentRefundBalance(source.Context, refund.Amount, proposal.EarlyTerminationDepositReturn) ||
                    !OnlyOutgoingRefundsPending(summary.UnresolvedItems, summary.AdvanceRentRefundPending))
                    return false;
            }
            else if (!summary.Resolved ||
                await ledger.ReadAsync(contractId, move.ElectricityReadingId.Value, move.WaterReadingId.Value, token) is not
                { AllObligationsResolved: true, DepositResolved: true, TransfersVerified: true }) return false;

            var inspection = (await repository.FinalInspectionsAsync(contractId, token)).FirstOrDefault();
            if (inspection is null || inspection.Id != proposal.InspectionId ||
                inspection.Version != proposal.InspectionVersion ||
                inspection.OwnerDecision is not (null or "Confirmed") ||
                inspection.StaffId != move.InspectedByUserId)
                return false;
            var observed = JsonSerializer.Deserialize<HandoverSnapshot>(inspection.ObservedSnapshot);
            if (observed is null || observed.Date != inspectionDate || observed.Date < move.ProposedDate ||
                observed.Electricity.Id != move.ElectricityReadingId ||
                observed.Water.Id != move.WaterReadingId)
                return false;

            // Preserve the same private evidence and exact reading-hash checks
            // as the manual Owner 'complete' operation. No QR/client assertion
            // can bypass this integrity gate.
            await VerifyFinalMoveOutReadingsAsync(contract, observed, observed.Date, token);

            if (handoverInventory is not null && inspection.OwnerDecision is null)
            {
                await handoverInventory.SynchronizeAfterVerifiedSettlementAsync(contract.RoomId, contractId,
                    inspection.Version, observed, proposal.OwnerUserId, token);
                await handoverInventory.MarkForReviewAfterVerifiedSettlementAsync(contract.RoomId, contractId,
                    inspection.Version, proposal.OwnerUserId, token);
            }

            var otherActive = await repository.HasOtherActiveContractsAsync(contract.RoomId, contractId, token);
            // Another Tenant must never be displaced. A room deliberately made
            // unavailable for maintenance stays unavailable, not bookable.
            var targetRoomStatus = otherActive ? RoomStatus.Occupied :
                contract.Room.Status == RoomStatus.Occupied ? RoomStatus.Available : contract.Room.Status;
            ChangeRoomStatus(contract, targetRoomStatus, RoomTransitionSource.ContractTermination,
                otherActive, proposal.OwnerUserId, refund is not null ? "AutomaticMoveOutAfterRefundApproval" :
                receivableId.HasValue ? "AutomaticMoveOutAfterVerifiedSePaySettlement" : "AutomaticMoveOutAfterVerifiedDepositSettlement");
            contract.Status = ContractStatus.Terminated;
            contract.ActualEndDate = observed.Date;
            move.Status = MoveOutStatus.Completed;
            move.PendingReason = "";
            move.SettlementDecision = refund is not null ? "OwnerApprovedRefundPendingTransfer" :
                receivableId.HasValue ? "OwnerApprovedTenantAcceptedSePayVerified" : "OwnerApprovedTenantAcceptedDepositSettlementVerified";
            move.SettlementApprovedByUserId = proposal.OwnerUserId;
            move.SettlementApprovedAt = clock.GetUtcNow();
            move.SettlementLedgerReference = summary.Reference;
            move.Version++;
            MoveOutEvent(move, "Completed", authorizedOwner: proposal.OwnerUserId);
            foreach (var resident in contract.Residents) resident.ResidenceTo = observed.Date;
            await repository.CloseResidenceAsync(contract, observed.Date, proposal.OwnerUserId,
                clock.GetUtcNow(), token);
            repository.AuditAnonymous(refund is not null ? "ContractMoveOutCompletedOnRefundApproval" :
                receivableId.HasValue ? "ContractMoveOutAutoCompletedAfterVerifiedPayment" : "ContractMoveOutAutoCompletedAfterVerifiedDepositSettlement", contractId,
                clock.GetUtcNow());
            return true;
        }, token);
    }
}
