import type { FinalInspection, MoveOut, SettlementSummary } from './contracts';

export type CompletionProposal = {
  contractId: string;
  inspectionId: string;
  inspectionVersion: string | number;
  reference: string;
  status: string;
  forced?: boolean;
  latestProposal: { id: string; tenantFeedback?: { confirmed: boolean } | null } | null;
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
    moveOut.isForced ||
    !['Inspected', 'PendingSettlement', 'Settled'].includes(moveOut.status) ||
    !inspection ||
    inspection.ownerDecision === 'Reinspection' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(inspection.observed?.date ?? '') ||
    !proposal ||
    proposal.forced ||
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
