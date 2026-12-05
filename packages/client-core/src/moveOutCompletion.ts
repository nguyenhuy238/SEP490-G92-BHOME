import type {
  FinalInspection,
  MoveOut,
  SettlementSummary,
  MoveOutProposalCharge,
  MoveOutAutomaticCharge,
} from './contracts';

export type CompletionProposal = {
  contractId: string;
  inspectionId: string;
  inspectionVersion: string | number;
  reference: string;
  status: string;
  forced?: boolean;
  forcedSettlement?: ForcedSettlement | null;
  latestProposal: { id: string; tenantFeedback?: { confirmed: boolean } | null } | null;
};

export type ForcedSettlement = {
  contractId: string;
  reference: string;
  outstandingAmount: string;
  remainingDeposit: string;
  forcedInspectionId?: string | null;
  forcedInspectionVersion?: string | number | null;
  forcedItems?: MoveOutProposalCharge[] | null;
  forcedAutomaticCharges?: MoveOutAutomaticCharge[] | null;
  forcedReason?: string | null;
};

// The current proposal and the current ledger must agree before offering
// explicit completion. Preserve the separate historical no-proposal path.
export function moveOutCompletionReady(
  id: string,
  moveOut: MoveOut,
  inspection: FinalInspection | undefined,
  proposal: CompletionProposal | null | undefined,
  summary: SettlementSummary | null | undefined,
  initialPaymentRequired = false,
): boolean {
  if (
    !['Inspected', 'PendingSettlement', 'Settled'].includes(moveOut.status) ||
    !inspection ||
    inspection.ownerDecision === 'Reinspection' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(inspection.observed?.date ?? '') ||
    !proposal ||
    !!proposal.forced !== !!moveOut.isForced ||
    proposal.contractId !== id ||
    !proposal.reference ||
    proposal.inspectionId !== inspection.id ||
    !(
      proposal.inspectionVersion === inspection.version ||
      proposal.inspectionVersion === String(inspection.version)
    ) ||
    !summary ||
    summary.contractId !== id ||
    !summary.reference ||
    typeof summary.otherActiveContracts !== 'boolean'
  )
    return false;

  if (moveOut.isForced) {
    const closed = proposal.forcedSettlement;
    return (
      proposal.latestProposal === null &&
      !!closed &&
      closed.contractId === id &&
      !!closed.reference &&
      closed.forcedInspectionId === inspection.id &&
      (closed.forcedInspectionVersion === inspection.version ||
        closed.forcedInspectionVersion === String(inspection.version)) &&
      !summary.otherActiveContracts
    );
  }

  if (proposal.status === 'None' && proposal.latestProposal === null)
    return (
      inspection.ownerDecision === 'Confirmed' &&
      !initialPaymentRequired &&
      summary.resolved === true
    );

  return (
    ['Accepted', 'Issued'].includes(proposal.status) &&
    !!proposal.latestProposal?.id &&
    proposal.latestProposal.tenantFeedback?.confirmed === true &&
    summary.resolved === true
  );
}
