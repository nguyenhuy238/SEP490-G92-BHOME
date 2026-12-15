import { imageVariantPath, type ImageVariant } from './privateImagePool';
import type { ContractRequest, DepositDeductionPlan } from './contracts';
import type { Page } from './invoices';
export interface TenantRefund {
  id: string;
  amount: string;
  sourceKind: 'ReceiptExcess' | 'SecurityDeposit' | 'HoldingDeposit';
  status: 'REQUESTED' | 'APPROVED' | 'REJECTED' | 'COMPLETED';
  requestedAt: string;
  decidedAt: string | null;
  executedAt: string | null;
  isDevelopmentDemo: boolean;
}
export interface RefundEvent {
  action: string;
  actor: string;
  at: string;
  reason: string;
  version: number;
}
/** Server-linked approved petition destination, not a payment confirmation. */
export interface MoveOutRefundPetition {
  id: string;
  proposalId: string;
  version: number;
  beneficiaryResidentId: string;
  recipientBankName: string;
  recipientAccountNumber: string;
  recipientAccountHolder: string;
  amount: string;
}
export interface Refund {
  moveOutPetition?: MoveOutRefundPetition | null;
  id: string;
  sourcePaymentId: string | null;
  sourceDepositContractId?: string | null;
  beneficiaryResidentId: string | null;
  beneficiaryKind?: 'RESIDENT' | 'EXTERNAL';
  externalPayerAttestationId?: string | null;
  beneficiaryLabel: string;
  amount: string;
  reason: string;
  status: 'REQUESTED' | 'APPROVED' | 'REJECTED' | 'COMPLETED';
  version: number;
  requestedAt: string;
  decisionReason: string | null;
  decidedAt: string | null;
  executedAt: string | null;
  externalReference: string | null;
  isDevelopmentDemo: boolean;
  history: RefundEvent[];
  executionIntent: {
    key: string;
    contentType: string;
    length: number;
    sha256: string;
    executedAt: string;
    externalReference: string;
    reason: string;
  } | null;
}
export interface RefundSource {
  moveOutPetition?: MoveOutRefundPetition | null;
  externalBeneficiary?: { attestationId: string; label: string } | null;
  approvedDepositOffsets?: string;
  maintenanceDeductions?: string;
  sourcePaymentId: string | null;
  sourceDepositContractId?: string | null;
  verifiedDepositAmount?: string | null;
  financialReference?: string | null;
  blockers?: string[] | null;
  depositDeductions?: DepositDeductionPlan | null;
  excessAmount: string;
  refundedAmount: string;
  reservedAmount: string;
  availableAmount: string | null;
  eligibleReceiptRefundAmount?: string | null;
  isDevelopmentDemo: boolean;
  beneficiaries: { id: string; label: string }[];
  requests: Refund[];
}
export interface RefundInput {
  beneficiaryResidentId: string | null;
  externalPayerAttestationId?: string;
  amount: string;
  reason: string;
  humanConfirmed: boolean;
}
export interface RefundExecution {
  expectedVersion: number;
  executedAt: string;
  externalReference: string;
  reason: string;
  humanConfirmed: boolean;
}

// Tenant-submitted petitions are independent of the classified, source-backed
// refunds above. Payment/Contract IDs are optional contextual references only.
export interface TenantRefundPetition {
  id: string;
  amount: string;
  reason: string;
  status: 'REQUESTED' | 'APPROVED' | 'REJECTED' | 'COMPLETED';
  sourcePaymentId: string | null;
  sourceContractId: string | null;
  moveOutProposalId?: string | null;
  recipientBankName?: string | null;
  recipientAccountNumber?: string | null;
  recipientAccountHolder?: string | null;
  classifiedRefundId?: string | null;
  classifiedRefundStatus?: Refund['status'] | null;
  createdAt: string;
  decidedAt: string | null;
  decisionReason: string | null;
  executedAt: string | null;
  externalReference: string | null;
  hasEvidence: boolean;
  version: number;
  tenantLabel?: string | null;
  executionIntent?: {
    key: string;
    contentType: string;
    length: number;
    sha256: string;
    executedAt: string;
    externalReference: string;
    reason: string;
  } | null;
}

export const classifiedRefundStatusLabels: Record<Refund['status'], string> = {
  REQUESTED: 'Sổ hoàn cọc: Chờ duyệt khoản hoàn',
  APPROVED: 'Sổ hoàn cọc: Đã duyệt · chờ thực chi',
  REJECTED: 'Sổ hoàn cọc: Khoản hoàn bị từ chối',
  COMPLETED: 'Sổ hoàn cọc: Đã ghi nhận hoàn thực tế',
};

export function linkedClassifiedRefundLabel(row: TenantRefundPetition): string | null {
  if (!row.moveOutProposalId || !row.classifiedRefundId || !row.classifiedRefundStatus) return null;
  return classifiedRefundStatusLabels[row.classifiedRefundStatus] ?? null;
}
export interface TenantRefundPetitionInput {
  amount: string;
  reason: string;
  recipientBankName: string;
  recipientAccountNumber: string;
  recipientAccountHolder: string;
  sourcePaymentId?: string | null;
  sourceContractId?: string | null;
  /** Server validates that this is the latest accepted move-out proposal and the amount matches. */
  moveOutProposalId?: string | null;
}
export interface TenantRefundPetitionSources {
  payments: { id: string; label: string }[];
  contracts: { id: string; label: string }[];
}
export function refundPetitionClient(request: ContractRequest) {
  const tenantRoot = '/api/v1/tenant/refund-requests';
  const ownerRoot = '/api/v1/owner/tenant-refund-requests';
  return {
    tenantList: (page = 1, pageSize = 20, signal?: AbortSignal) =>
      request<Page<TenantRefundPetition>>(`${tenantRoot}?page=${page}&pageSize=${pageSize}`, {
        signal,
      }),
    sources: (signal?: AbortSignal) =>
      request<TenantRefundPetitionSources>(`${tenantRoot}/sources`, { signal }),
    create: (body: TenantRefundPetitionInput, key: string) =>
      request<TenantRefundPetition>(tenantRoot, {
        method: 'POST',
        headers: { 'Idempotency-Key': key },
        body: JSON.stringify(body),
      }),
    tenantEvidence: (id: string, signal?: AbortSignal) =>
      request<Blob>(`${tenantRoot}/${id}/evidence`, { signal }, 'blob'),
    ownerList: (page = 1, pageSize = 20, signal?: AbortSignal) =>
      request<Page<TenantRefundPetition>>(`${ownerRoot}?page=${page}&pageSize=${pageSize}`, {
        signal,
      }),
    decide: (
      id: string,
      body: { expectedVersion: number; approve: boolean; reason: string; humanConfirmed: boolean },
      key: string,
    ) =>
      request<TenantRefundPetition>(`${ownerRoot}/${id}/decision`, {
        method: 'POST',
        headers: { 'Idempotency-Key': key },
        body: JSON.stringify(body),
      }),
    execute: (id: string, input: RefundExecution, file: Blob, key: string) => {
      const body = new FormData();
      Object.entries(input).forEach(([name, value]) => body.append(name, String(value)));
      body.append('evidence', file, 'chung-tu-hoan');
      return request<TenantRefundPetition>(`${ownerRoot}/${id}/execution`, {
        method: 'POST',
        headers: { 'Idempotency-Key': key },
        body,
      });
    },
    ownerEvidence: (id: string, signal?: AbortSignal, variant?: ImageVariant) =>
      request<Blob>(imageVariantPath(`${ownerRoot}/${id}/evidence`, variant), { signal }, 'blob'),
  };
}
export function refundClient(request: ContractRequest) {
  return {
    own: (page = 1, pageSize = 20, signal?: AbortSignal) =>
      request<Page<TenantRefund>>(`/api/v1/tenant/refunds?page=${page}&pageSize=${pageSize}`, {
        signal,
      }),
    source: (id: string, signal?: AbortSignal) =>
      request<RefundSource>(`/api/v1/payment-transactions/${id}/refunds`, { signal }),
    depositSource: (id: string, signal?: AbortSignal) =>
      request<RefundSource>(`/api/v1/contracts/${id}/deposit-refunds`, { signal }),
    createDeposit: (
      id: string,
      body: {
        refund: RefundInput;
        expectedFinancialReference: string;
        beneficiaryVerified: boolean;
        noDeductionsConfirmed: boolean;
        expectedDeductionPlanId?: string;
        deductionsConfirmed?: boolean;
      },
      key: string,
    ) =>
      request<Refund>(`/api/v1/contracts/${id}/deposit-refunds`, {
        method: 'POST',
        headers: { 'Idempotency-Key': key },
        body: JSON.stringify(body),
      }),
    create: (id: string, body: RefundInput, key: string) =>
      request<Refund>(`/api/v1/payment-transactions/${id}/refunds`, {
        method: 'POST',
        headers: { 'Idempotency-Key': key },
        body: JSON.stringify(body),
      }),
    decide: (
      id: string,
      body: { expectedVersion: number; approve: boolean; reason: string; humanConfirmed: boolean },
      key: string,
    ) =>
      request<Refund>(`/api/v1/refund-requests/${id}/decision`, {
        method: 'POST',
        headers: { 'Idempotency-Key': key },
        body: JSON.stringify(body),
      }),
    execute: (id: string, input: RefundExecution, file: Blob, key: string) => {
      const body = new FormData();
      Object.entries(input).forEach(([name, value]) => body.append(name, String(value)));
      body.append('evidence', file, 'chung-tu-hoan');
      return request<Refund>(`/api/v1/refund-requests/${id}/execution`, {
        method: 'POST',
        headers: { 'Idempotency-Key': key },
        body,
      });
    },
    evidence: (id: string, signal?: AbortSignal, variant?: ImageVariant) =>
      request<Blob>(
        imageVariantPath(`/api/v1/refund-requests/${id}/evidence`, variant),
        { signal },
        'blob',
      ),
  };
}
export function refundError(error: unknown): string {
  const e = error as { status?: number; code?: string; problem?: { code?: string } };
  const messages: Record<string, string> = {
    deposit_deduction_review_required:
      'Cần xem đúng quyết định khấu trừ đã duyệt trước khi yêu cầu hoàn phần còn lại.',
    deduction_evidence_integrity_failed:
      'Chứng từ thiệt hại không khớp quyết định. Cần Owner đối chiếu lại.',
    refund_amount_unavailable: 'Nguồn tiền đã được giữ chỗ hoặc hoàn. Hãy tải lại nguồn.',
    deposit_refund_confirmation_required:
      'Cần xác nhận người nhận, nguồn cọc và việc có hoặc không khấu trừ trước khi lập yêu cầu.',
    deposit_refund_not_ready:
      'Cọc chưa đủ điều kiện hoàn. Hãy đọc các nghĩa vụ đang chờ và tải lại nguồn.',
    refund_verified_payer_required: 'Cần xác minh hồ sơ người nhận hoàn phù hợp với nguồn tiền.',
    refund_changed: 'Yêu cầu đã thay đổi hoặc chưa ở bước phù hợp. Hãy tải lại.',
    invalid_refund_recipient_account:
      'Thiếu hoặc sai thông tin tài khoản nhận tiền. Cần có tên ngân hàng, số tài khoản và tên chủ tài khoản hợp lệ.',
    refund_source_changed: 'Nguồn tiền hoặc người nhận đã thay đổi. Cần Owner kiểm tra lại.',
    refund_reference_used: 'Tham chiếu hoàn tiền đã dùng cho yêu cầu khác.',
    refund_execution_intent_conflict:
      'Đã có lần ghi nhận đang chờ. Dùng đúng ảnh và thông tin đang hiển thị để thử lại.',
    refund_evidence_integrity_failed:
      'Chứng từ không khớp nội dung đã ghi nhận. Cần Owner kiểm tra.',
    refund_idempotency_conflict: 'Mã thao tác đã dùng với nội dung khác. Hãy tải lại để kiểm tra.',
    move_out_refund_proposal_changed:
      'Đề xuất hoàn cọc trả phòng đã thay đổi hoặc không còn số dư như trước. Vui lòng tải lại kết quả trả phòng.',
    move_out_refund_already_requested:
      'Đã có yêu cầu hoàn cọc cho đề xuất trả phòng này. Vui lòng kiểm tra danh sách yêu cầu.',
    move_out_refund_use_deposit_ledger:
      'Khoản hoàn cọc trả phòng phải được thực hiện qua sổ hoàn cọc của hợp đồng để tránh hoàn trùng.',
    move_out_refund_validation_unavailable:
      'Chưa thể xác minh số tiền hoàn cọc trả phòng. Vui lòng thử lại sau.',
  };
  return (
    messages[e.code ?? e.problem?.code ?? ''] ??
    (e.status === 403
      ? 'Chỉ Owner được xử lý hoàn tiền.'
      : 'Chưa ghi nhận hoàn tất. Tải lại để kiểm tra trước khi thử lại.')
  );
}
