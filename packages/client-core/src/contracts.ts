import { imageVariantPath, type ImageVariant } from './privateImagePool';
// D011/D012 REST contract. Amounts remain decimal strings throughout the clients.
import {
  ApiError,
  UserFeedbackError,
  infrastructureError,
  requestDiagnostic,
  catalogError,
} from './api';
import { groupVietnameseIntegerDigits } from './localization';
import { demoBusinessDate, demoBusinessNow } from './demoClock';
import type { RoomConfiguration } from './propertySetup';
import type { Page } from './invoices';
import type { HoldingPreparation } from './holdingSettings';
export const contractStates = [
  'Draft',
  'PendingSigning',
  'PendingActivation',
  'Active',
  'Terminated',
  'Superseded',
  'Cancelled',
  'Expired',
  'Converted',
  'Applied',
] as const;
export interface HoldingCustomerView {
  fullName: string;
  maskedCitizenNumber: string;
}
export interface ContractSummary {
  contractCode?: string | null;
  cancellationReason?: string | null;
  holdingExpiry?: HoldingExpiryDisposition | null;
  representativeName?: string | null;
  representativeCitizenNumber?: string | null;
  holdingCustomer?: HoldingCustomerView | null;
  onboardingDraft?: boolean;
  id: string;
  roomId: string;
  locationId: string;
  locationName: string;
  roomNumber: string;
  kind: string;
  status: string;
  startDate: string;
  endDate: string;
  monthlyRent: string;
  requiredDeposit?: string;
  holdingExpiresAt?: string | null;
  holdingDays?: number | null;
}
export interface HoldingExpiryDisposition {
  forfeitedHolding: string;
  additionalDeposit: string;
  initialRent: string;
  refundOrReviewRequired: string;
  holdingCreditEnded: boolean;
  financialStatus: string;
}
export function holdingExpiryMessages(contract: {
  cancellationReason?: string | null;
  holdingExpiry?: HoldingExpiryDisposition | null;
}): string[] {
  if (contract.cancellationReason !== 'HoldingDeadlineMissed') return [];
  const value = contract.holdingExpiry;
  return [
    'Hợp đồng đã bị hủy do hết thời hạn giữ chỗ.',
    ...(value
      ? [
          `Tiền giữ chỗ không hoàn lại: ${formatContractMoney(value.forfeitedHolding)}.`,
          `Tiền cọc đóng thêm chờ xử lý: ${formatContractMoney(value.additionalDeposit)}.`,
          `Tiền thuê đã đóng chờ xử lý: ${formatContractMoney(value.initialRent)}.`,
          value.financialStatus === 'PendingManualReview'
            ? 'Khoản đóng thêm đang chờ Owner đối soát hoặc hoàn trả. Chưa có xác nhận hoàn tiền.'
            : 'Không ghi nhận khoản đóng thêm cần hoàn trả tại thời điểm hết hạn.',
        ]
      : []),
  ];
}
export interface ContractPage {
  items: ContractSummary[];
  page: number;
  pageSize: number;
  totalCount: number;
}
export interface Signature {
  id: string;
  signerUserId: string;
  status: string;
  signedAt: string | null;
  /** OTP | UPLOAD_PROOF | VIETTEL_MYSIGN | SIMULATED (empty from older servers = certificate signing). */
  method?: string;
  expiresAt?: string | null;
  certificateSubject?: string | null;
  certificateIssuer?: string | null;
}
export interface ContractView {
  contractCode?: string | null;
  cancellationReason?: string | null;
  holdingExpiry?: HoldingExpiryDisposition | null;
  holdingCustomer?: HoldingCustomerView | null;
  onboardingDraft?: boolean;
  id: string;
  roomId: string;
  kind: string;
  status: string;
  startDate: string;
  endDate: string;
  monthlyRent: string;
  requiredDeposit: string;
  terms: string;
  previousContractId: string | null;
  residentIds: string[];
  signatures: Signature[];
  activatedAt: string | null;
  actualEndDate?: string | null;
  ownerSignerId: string;
  tenantUserId: string | null;
  representativeResidentId: string;
  holdingContractId: string | null;
  appliedHoldingDeposit: string;
  isDevelopmentDemo?: boolean;
  initialPaymentRequired?: boolean;
  initialFinancialSummary?: import('./mainDrafts').MainFinancialSummary | null;
  paymentMode?: 'Test' | 'Live' | null;
  ownerOnlySandboxConfirmed?: boolean;
  sandboxTenantSimulated?: boolean;
  roomNumber?: string;
  locationName?: string;
  occupants?: { id: string; label: string; representative: boolean }[] | null;
  roomOccupants?: { id: string; label: string }[] | null;
  holdingExpiresAt?: string | null;
  holdingDays?: number | null;
  approvedAt?: string | null;
  priceLockedAt?: string | null;
  convertedMainContractId?: string | null;
  reservedCapacity?: number | null;
  locationId: string;
  signingMode?: string;
  snapshotHash?: string;
  agreedCharges?:
    | {
        policyId: string;
        chargeCode: string;
        category: number;
        method: number;
        rate: string;
        effectiveFrom: string;
        effectiveTo: string | null;
        version: number;
        name?: string | null;
      }[]
    | null;
}
export interface ContractTemplate {
  id: string;
  version: number;
  title: string;
  notice: string;
  available: boolean;
  developmentOnly: boolean;
  blocker: string | null;
  fields: string[];
}
export interface ContractConfiguration {
  template: ContractTemplate;
  signingMode: string;
  holdingBlocker: string;
  settlementBlocker: string;
}
export interface Preparation {
  locations: NamedOption[];
  rooms: (NamedOption & {
    locationId: string;
    status: string;
    ownerInventoryConfirmed?: boolean | null;
  })[];
  residents: (NamedOption & {
    roomId: string;
    tenantUserId: string | null;
    verified: boolean;
    residentType?: string;
  })[];
  ownerSigners: NamedOption[];
}
export interface PreviewDocument {
  id: string;
  contractId: string;
  kind: string;
  snapshotHash: string;
  templateId: string | null;
  templateVersion: number | null;
  developmentOnly: boolean;
  recordedAt: string;
}
export interface ContractAudit {
  action: string;
  actorId: string | null;
  occurredAt: string;
}
export interface DepositVerification {
  id: string;
  bankTransactionReference: string;
  amount: string;
  verificationReason: string;
  verifiedByUserId: string | null;
  verifiedAt: string;
}
export interface Readiness {
  ready: boolean;
  verifiedDeposit: string;
  remainingDeposit: string;
  blockers: string[];
}
export interface HandoverAsset {
  id: string;
  name: string;
  inventoryCondition: string;
  observedCondition: string;
  configurationItemId?: string | null;
  configuredQuantity?: number | null;
  unit?: string | null;
  trackingMode?: string | null;
  physicalAssets?: {
    id: string;
    version: number;
    quantity: number;
    condition: string;
    status: string;
  }[];
  ownerChecked?: boolean;
  observedQuantity?: number | null;
  handedOverQuantity?: number | null;
  goodQuantity?: number | null;
  wornQuantity?: number | null;
  damagedQuantity?: number | null;
  missingQuantity?: number | null;
  checked?: boolean;
  notes?: string | null;
  evidenceIds?: string[];
  physicalObservations?: {
    id: string;
    quantity: number;
    condition: string;
    handedOverQuantity?: number | null;
  }[];
}
export interface HandoverInventory {
  stateToken: string;
  state: string;
  noAssetsConfirmed: boolean;
  groups: HandoverAsset[];
}
export interface AssetChangeLine {
  groupId: string;
  removedAssetId: string | null;
  addedAssetId: string | null;
  addedQuantity: number;
  withdrawnQuantity: number;
  condition: string;
  evidenceIds: string[];
}
export interface AssetChange {
  id: string;
  version: number;
  status: string;
  acknowledgementContractId?: string | null;
  data: {
    roomId: string;
    sourceId: string;
    kind: string;
    date: string;
    reason: string;
    staffId: string;
    lines: AssetChangeLine[];
    assets: HandoverAsset[];
    parties: { contractId: string; tenantId: string }[];
    acknowledgements: {
      contractId: string;
      tenantId: string;
      at: string;
      accepted: boolean;
      reason: string;
      actingContractId?: string | null;
    }[];
  };
}
export interface AssetChangePreparation {
  inventory: HandoverInventory;
  sources: { id: string; assetId: string; label: string; workOrderId: string | null }[];
  baseline: HandoverSnapshot | null;
}
export interface HandoverReading {
  id: string;
  meterCode: string;
  utilityType: number;
  date: string;
  value: string;
  evidenceId: string;
  evidenceHash: string;
}
export interface HandoverSnapshot {
  date: string;
  roomNumber: string;
  roomCondition: string;
  keysAndAccess: string;
  notes: string;
  assets: HandoverAsset[];
  electricity: HandoverReading;
  water: HandoverReading;
  evidenceIds: string[];
  /** Seven canonical room checks recorded by Staff during the handover. */
  roomChecks?:
    | {
        code: string;
        status: 'Passed' | 'Issue' | 'NotApplicable';
        notes: string | null;
        evidenceIds: string[];
      }[]
    | null;
  accessItems?: { type: string; quantity: number; notes: string }[] | null;
  keyEvidenceIds?: string[] | null;
  /** Item-specific private evidence for Move-Out observations (not used in signed Move-In). */
  physicalItemEvidence?:
    | {
        assetId: string;
        physicalAssetId: string;
        notes: string | null;
        evidenceIds: string[];
      }[]
    | null;
  inventoryToken?: string | null;
  inventoryState?: string | null;
  noAssetsConfirmed?: boolean;
  ownerAcceptance?: {
    version: number;
    actorId: string;
    at: string;
    reason: string;
    handlingPlan: string;
  } | null;
  tenantFeedback?: { actorId: string; at: string; confirmed: boolean; reason: string } | null;
  missingBaselineReason?: string | null;
  otherTenantsRemain?: boolean;
  proposedCompensation?: string | null;
}
export interface HandoverView {
  sourceContractId?: string | null;
  version: number;
  status: string;
  snapshot: HandoverSnapshot;
  tenantConfirmedVersion: number | null;
  tenantConfirmedAt: string | null;
  staffConfirmedAt: string | null;
}
export interface HandoverHistory {
  version: number;
  action: string;
  actorId: string;
  occurredAt: string;
  note: string;
  snapshot: HandoverSnapshot;
}
export interface HandoverChoices {
  assets: HandoverAsset[];
  readings: HandoverReading[];
  evidence: PreviewDocument[];
  inventoryToken?: string | null;
  inventoryState?: string | null;
  noAssetsConfirmed?: boolean;
}
export interface TerminationReview {
  status: 'Requested' | 'Approved' | 'Rejected' | 'AwaitingConsent';
  isForced?: boolean;
  version: number;
  locationName: string;
  roomNumber: string;
  tenantName: string | null;
  startDate: string;
  endDate: string;
  proposedDate: string;
  reason: string;
  decidedAt: string | null;
  decidedBy: string | null;
  rejectionReason: string | null;
  canChooseDepositReturn?: boolean;
  availableDeposit?: string | null;
  approvedEarlyTerminationDepositReturn?: string | null;
}

export function validTerminationDepositReturn(value: string, available?: string | null): boolean {
  return (
    /^(0|[1-9]\d*)$/.test(value) &&
    typeof available === 'string' &&
    /^(0|[1-9]\d*)(?:\.0+)?$/.test(available) &&
    BigInt(value) <= BigInt(available.split('.')[0]!)
  );
}

export interface MoveOut {
  id: string;
  status: string;
  proposedDate: string;
  reason: string;
  inspectionScheduledAt: string | null;
  pendingReason: string;
  inspectionNotes: string | null;
  inspectedAt: string | null;
  electricityReadingId: string | null;
  waterReadingId: string | null;
  evidenceIds: string[];
  inspectionStaffId?: string | null;
  version?: number;
  ownerConfirmedInspection?: boolean;
  isForced?: boolean;
  requiredConsents?: number;
  receivedConsents?: number;
  canConfirm?: boolean;
  canReject?: boolean;
  isGroupPrimary?: boolean;
  financialReviewStatus?: 'PendingReview' | 'OwnerReviewed';
  notYetDue?: boolean;
}
export interface ContractExpiryNotice {
  id: string;
  contractId: string;
  roomNumber: string;
  locationName: string;
  endDate: string;
  stage: string;
  createdAt: string;
}
export interface FinalInspection {
  id: string;
  version: number;
  baselineContractId: string;
  baselineVersion: number;
  baseline: HandoverSnapshot | null;
  observed: HandoverSnapshot;
  staffId: string;
  inspectedAt: string;
  ownerDecision: string | null;
  ownerReason: string | null;
  reviewedAt: string | null;
}
export interface InspectionPreparation {
  baseline: HandoverView | null;
  baselineContractId: string | null;
  finalReadings: HandoverReading[];
  otherTenantsRemain: boolean;
  inventory?: HandoverInventory | null;
  inspectionGroups?: HandoverAsset[];
  legacyExceptionReason?: string | null;
  legacyExceptionRequired?: boolean;
}
export interface SettlementSummary {
  approvedDepositOffsets?: string;
  chargeReview?: SettlementChargeReview | null;
  receivables?: SettlementReceivableBalance[] | null;
  obligationReference?: string;
  depositDeductions?: DepositDeductionPlan | null;
  financialReference?: string;
  calculation?: {
    issuedTotal: string;
    approvedAdjustmentTotal: string;
    payableTotal: string;
    verifiedInvoicePayments: string;
    roomOutstanding: string;
    contractSpecificOutstanding: string | null;
    potentialInvoiceExcess: string;
    depositAllocated: string | null;
    depositRefunded: string | null;
    depositReserved: string | null;
    availableSecurityDeposit: string | null;
    depositPositionConsistent: boolean;
  } | null;
  contractId: string;
  depositContractId: string;
  roomNumber: string;
  verifiedSecurityDeposit: string;
  appliedHoldingDeposit: string;
  contractSpecificOutstanding: string | null;
  approvedFinalCharges: string | null;
  approvedDeductions: string | null;
  refundAmount: string | null;
  invoices: {
    invoiceId: string;
    billingPeriod: string;
    shared: boolean;
    financials: {
      originalIssuedAmount: string;
      approvedAdjustmentTotal: string;
      effectivePayableAmount: string;
      allocatedPayments: string;
      outstandingAmount: string;
      potentialExcessAmount: string;
    };
  }[];
  unresolvedItems: string[];
  otherActiveContracts: boolean;
  resolved: boolean;
  reference: string;
  transferVerificationStatus: string;
}
export interface HoldingDepositStatus {
  paymentDueAt?: string | null;
  contractId: string;
  status: string;
  required: string;
  verified: string;
  remaining: string;
  requiresManualReview: boolean;
  priceLockedAt: string | null;
  priceLockTrigger: string | null;
  disposition?: {
    cause: string;
    status: string;
    forfeitedAmount: string;
    refundRequired: string;
    refunded: string;
    reserved: string;
    financialReference: string;
  } | null;
}
export interface SettlementChargeReview {
  id: string;
  contractId: string;
  sourceReference: string;
  chargeIds: string[];
  reason: string;
  approvedAt: string;
}
export interface SettlementChargeReviewPreview {
  reference: string;
  review: SettlementChargeReview | null;
  isCurrent: boolean;
  missingInputs: string[];
}
export interface DepositDeductionItem {
  assetId: string | null;
  reasonCode: 'TenantDamage';
  amount: string;
  description: string;
  evidenceIds: string[];
}
export interface SettlementReceivable {
  /** Immutable component charges of a single MoveOutSettlement payment target. */
  lines?: SettlementReceivable[] | null;
  fixedCharge?: FixedChargeSource | null;
  utility?: {
    meterId: string;
    utilityType: string;
    billingPeriod: string;
    baseline: BillableMeterPoint;
    final: BillableMeterPoint;
    alreadyBilledQuantity: string;
    quantity: string;
    cumulativePricingSnapshot: string;
    pricePolicyId?: string | null;
    pricePolicyVersion?: number | null;
  } | null;
  id: string;
  contractId: string;
  roomId: string;
  kind: string;
  sourceKey: string;
  inspectionId: string;
  inspectionVersion: number;
  assetId: string | null;
  roomCheckCode?: string | null;
  amount: string;
  description: string;
  calculationPolicy: string;
  evidence: { id: string; length: number; sha256: string }[];
  approvedAt: string;
}
export interface FixedChargeSource {
  residentCount?: number | string | null;
  personDays?: number | string | null;
  policyCalculatedAmount?: string | null;
  approvedReduction?: string;
  approvedAdjustmentIds?: string[] | null;
  billingPeriod: string;
  chargeCode: string;
  category: string;
  rate: string;
  partialMonth: number;
  rounding: number;
  occupiedDays: string | number;
  periodDays: string | number;
  cumulativePricedAmount: string;
  alreadyPricedAmount: string;
}
export interface FinalFixedChargePreview {
  chargeCode: string;
  name: string;
  billingPeriod: string;
  reference: string;
  amount: string | null;
  calculation: FixedChargeSource | null;
  existingReceivableId: string | null;
  missingInputs: string[];
}
export interface SettlementReceivableBalance {
  prepaidRentApplied?: string;
  charge: SettlementReceivable;
  allocated: string;
  outstanding: string;
  status: 'Unpaid' | 'PartiallyPaid' | 'Paid';
}
export interface DepositOffsetApproval {
  id: string;
  receivableId: string | null;
  invoiceId: string | null;
  sourceDepositContractId: string;
  amount: string;
  reason: string;
  approvedAt: string;
  allocationId: string;
}
export interface SettlementReceivables {
  payers?: { userId: string; displayLabel: string }[] | null;
  invoices?:
    | {
        id: string;
        billingPeriod: string;
        payable: string;
        allocated: string;
        outstanding: string;
      }[]
    | null;
  contractId: string;
  roomId: string;
  roomNumber: string;
  reference: string;
  availableDeposit: string;
  receivables: SettlementReceivableBalance[];
  offsets: DepositOffsetApproval[];
  /** Explicitly set by the API when independent room-check charges are supported. */
  roomCheckChargesSupported?: boolean;
  /** Explicit Owner inspection confirmation that no extra damage is chargeable. */
  noAdditionalCharges?: boolean;
}
export interface DamageChargeInput {
  expectedReference: string;
  inspectionId: string;
  inspectionVersion: number;
  assetId: string | null;
  roomCheckCode?: string | null;
  amount: string;
  description: string;
  evidenceIds: string[];
  humanConfirmed: boolean;
}
export interface DepositOffsetInput {
  expectedReference: string;
  receivableId: string | null;
  invoiceId: string | null;
  amount: string;
  reason: string;
  humanConfirmed: boolean;
}
export interface SettlementTransferInstructions {
  contractId: string;
  receivableId: string;
  availability: string;
  bankIdentifier: string | null;
  accountNumber: string | null;
  accountHolder: string | null;
  outstandingAmount: string;
  transferReference: string;
  qrImageDataUri: string | null;
  isDevelopmentDemo: boolean;
}

export interface SettlementPaymentStatus {
  contractId: string;
  receivableId: string;
  outstandingAmount: string;
  status: 'Paid' | 'Unpaid' | 'PartiallyPaid';
}

export interface MoveOutProposalCharge {
  kind: 'Asset' | 'RoomCheck' | 'Access';
  assetId?: string | null;
  roomCheckCode?: string | null;
  accessType?: string | null;
  label?: string | null;
  amount: string;
  reason: string;
}
export interface MoveOutProposalDisputedItem {
  kind: MoveOutProposalCharge['kind'];
  assetId: string | null;
  roomCheckCode: string | null;
  accessType: string | null;
  reason: string;
}
export interface MoveOutProposalFeedbackInput {
  proposalId: string;
  expectedReference: string;
  confirmed: boolean;
  reason: string;
  disputedItems?: MoveOutProposalDisputedItem[];
}
export interface MoveOutProposalReconcileInput {
  proposalId: string;
}
export interface MoveOutAutomaticCharge {
  prepaidRentApplied?: string;
  kind: 'FinalUtility' | 'FinalFixed' | 'EarlyTerminationDeposit';
  code: string;
  name: string;
  amount: string | null;
  reference: string;
  missingInputs: string[];
  existingReceivableId?: string | null;
  quantity?: string | null;
  previousReading?: string | null;
  confirmedReading?: string | null;
}

// UI-only estimate. The server validates the decision against its current
// verified balance and persists the actual immutable quote.
export function previewEarlyTerminationCharges(
  charges: MoveOutAutomaticCharge[],
  available: bigint | null,
  returned: bigint | null,
): MoveOutAutomaticCharge[] | null {
  if (available === null || returned === null || returned < 0n || returned > available) return null;
  const penalty = charges.filter((row) => row.kind === 'EarlyTerminationDeposit');
  if (available > 0n && (penalty.length !== 1 || penalty[0].existingReceivableId)) return null;
  return charges.map((row) =>
    row.kind === 'EarlyTerminationDeposit'
      ? { ...row, amount: (available - returned).toString() }
      : row,
  );
}
export interface MoveOutProposalSettlement {
  status: 'Payable' | 'RefundEligible' | 'Settled' | 'PendingOwnerReview';
  payableAmount: string;
  refundAmount: string;
  payableReceivableId: string | null;
  payableReceivables?: { id: string; amount: string; name: string }[] | null;
  createdReceivableIds: string[];
  depositOffsetIds: string[];
  reason?: string | null;
}
export interface MoveOutProposalFeedback {
  proposalId: string;
  confirmed: boolean;
  reason: string;
  disputedItems?: MoveOutProposalDisputedItem[] | null;
  settlement?: MoveOutProposalSettlement | null;
}
export interface MoveOutProposalPreview {
  approvedEarlyTerminationDepositReturn?: string | null;
  contractId: string;
  payablePaid?: boolean;
  reference: string;
  verifiedDeposit: string;
  availableDeposit: string;
  existingOutstanding: string;
  automaticCharges?: MoveOutAutomaticCharge[] | null;
  forced?: boolean;
  tenantEarlyTermination?: boolean;
  status: 'None' | 'PendingTenant' | 'Accepted' | 'Disputed' | 'Outdated' | 'Issued';
  latestProposal: {
    id: string;
    items: MoveOutProposalCharge[];
    automaticCharges?: MoveOutAutomaticCharge[] | null;
    verifiedDeposit: string;
    availableDeposit: string;
    existingOutstanding: string;
    totalCharges: string;
    signedBalance: string;
    note: string | null;
    earlyTerminationDepositReturn?: string | null;
    tenantFeedback?: MoveOutProposalFeedback | null;
    issuedSettlement?: MoveOutProposalSettlement | null;
  } | null;
  items: {
    kind: string;
    assetId?: string | null;
    roomCheckCode?: string | null;
    accessType?: string | null;
    label: string;
    baseline?: string | null;
    observed?: string | null;
    evidenceIds?: string[];
  }[];
}
export interface BillableMeterPoint {
  readingId: string;
  evidenceId: string;
  date: string;
  value: string;
  sourceKind: string;
  sourceId: string;
}
export interface FinalUtilityPreview {
  pricePolicyId?: string | null;
  pricePolicyVersion?: number | null;
  contractId: string;
  utilityType: 'Electricity' | 'Water';
  billingPeriod: string;
  reference: string;
  baseline: BillableMeterPoint | null;
  final: BillableMeterPoint | null;
  alreadyBilledQuantity: string;
  quantity: string | null;
  amount: string | null;
  calculationSnapshot: string;
  existingReceivableId: string | null;
  missingInputs: string[];
}
export interface SettlementBankResult {
  transferId: string;
  status: string;
  reason: string;
  allocatedAmount: string;
  unallocatedAmount: string;
}
export interface DepositDeductionPlan {
  id: string;
  contractId: string;
  depositContractId: string;
  inspectionId: string;
  inspectionVersion: number;
  version: number;
  approvedByUserId: string;
  approvedAt: string;
  reason: string;
  obligationReference: string;
  total: string;
  items: DepositDeductionItem[];
  evidence: { id: string; length: number; sha256: string }[];
  isDevelopmentDemo: boolean;
}
export interface SettlementReview {
  id: string;
  decision: string;
  settled: boolean;
  reviewedAt: string;
  reviewedByUserId: string;
}
export interface Certificate {
  id: string;
  provider: string;
  providerUserIdHint: string;
  serialNumber: string;
  subject: string;
  validFrom: string;
  validTo: string;
  locked: boolean;
  usable: boolean;
}
export interface NamedOption {
  id: string;
  label: string;
  parentId?: string;
}
export interface FinalMeterTask {
  id: string;
  contractId: string | null;
  confirmedReadingId: string | null;
  purpose: number;
  utilityType: number;
  status: number;
  readingDate: string;
  meterCode: string;
}
export interface ResidentOption {
  id: string;
  roomId: string;
  displayLabel: string;
  verificationStatus: number;
}
export type ContractRequest = <T>(
  path: string,
  init?: RequestInit,
  responseType?: 'json' | 'blob' | 'bytes',
) => Promise<T>;
const root = '/api/v1/contracts';
export function contractClient(request: ContractRequest) {
  const holdingRoomReadiness = (id: string, signal?: AbortSignal, effectiveOn?: string) =>
    request<{
      roomId: string;
      purpose: string;
      status: string;
      isReady: boolean;
      blockers: { code: string; message: string }[];
      unverifiedConditions: { code: string; message: string }[];
    }>(
      `/api/v1/rooms/${encodeURIComponent(id)}/readiness?purpose=Holding${effectiveOn ? '&effectiveOn=' + encodeURIComponent(effectiveOn) : ''}`,
      { signal },
    );
  return {
    holdingRoomReadiness,
    createHoldingResident: (roomId: string, displayLabel: string, email?: string) => {
      // Preserve older callers without reserving an email before the signing invitation.
      void email;
      return request<{ id: string }>('/api/v1/capture/residents', {
        method: 'POST',
        body: JSON.stringify({
          roomId,
          displayLabel: displayLabel.trim(),
          residentType: 0,
        }),
      });
    },
    holdingRooms: (page = 1, signal?: AbortSignal) =>
      request<Page<RoomConfiguration>>(
        `/api/v1/rooms?roomStatus=Available&page=${page}&pageSize=100`,
        { signal },
      ),
    holdingRoomReady: async (id: string, signal?: AbortSignal, effectiveOn?: string) => {
      const result = await holdingRoomReadiness(id, signal, effectiveOn);
      return (
        result?.roomId === id &&
        result.purpose === 'Holding' &&
        result.status === 'Ready' &&
        result.isReady === true &&
        Array.isArray(result.blockers) &&
        result.blockers.length === 0 &&
        Array.isArray(result.unverifiedConditions) &&
        result.unverifiedConditions.length === 0
      );
    },
    /** The authenticated transport, so related clients (digital signing) share auth and refresh. */
    transport: request,
    expiryReminders: (signal?: AbortSignal) =>
      request<ContractExpiryNotice[]>(`${root}/expiry-reminders`, { signal }),
    inspections: (id: string, signal?: AbortSignal) =>
      request<FinalInspection[]>(`${root}/${id}/move-out/inspections`, { signal }),
    inspectionPreparation: (id: string, signal?: AbortSignal) =>
      request<InspectionPreparation>(`${root}/${id}/move-out/inspection-preparation`, { signal }),
    settlementSummary: (id: string, signal?: AbortSignal) =>
      request<SettlementSummary>(`${root}/${id}/move-out/settlement-summary`, { signal }),
    settlementReceivables: (id: string, signal?: AbortSignal) =>
      request<SettlementReceivables>(`${root}/${id}/move-out/receivables`, { signal }),
    moveOutProposal: (id: string, signal?: AbortSignal) =>
      request<MoveOutProposalPreview>(`${root}/${id}/move-out/receivables/proposal`, { signal }),
    respondMoveOutProposal: (id: string, body: MoveOutProposalFeedbackInput, key: string) =>
      request<MoveOutProposalFeedback>(
        `${root}/${id}/move-out/receivables/proposal/tenant-feedback`,
        {
          method: 'POST',
          headers: { 'Idempotency-Key': key },
          body: JSON.stringify(body),
        },
      ),
    reconcileMoveOutProposal: (id: string, body: MoveOutProposalReconcileInput) =>
      request<MoveOutProposalFeedback>(`${root}/${id}/move-out/receivables/proposal/reconcile`, {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    settlementChargeReview: (id: string, signal?: AbortSignal) =>
      request<SettlementChargeReviewPreview>(`${root}/${id}/move-out/receivables/charge-review`, {
        signal,
      }),
    approveSettlementChargeReview: (
      id: string,
      body: { expectedReference: string; reason: string; allChargesConfirmed: boolean },
      key: string,
    ) =>
      request<SettlementChargeReview>(`${root}/${id}/move-out/receivables/charge-review`, {
        method: 'POST',
        headers: { 'Idempotency-Key': key },
        body: JSON.stringify(body),
      }),
    finalUtilities: (id: string, signal?: AbortSignal) =>
      request<FinalUtilityPreview[]>(`${root}/${id}/move-out/receivables/final-utilities`, {
        signal,
      }),
    finalFixedCharges: (id: string, signal?: AbortSignal) =>
      request<FinalFixedChargePreview[]>(`${root}/${id}/move-out/receivables/final-fixed-charges`, {
        signal,
      }),
    approveFinalFixedCharge: (
      id: string,
      body: {
        chargeCode: string;
        expectedReference: string;
        policyAppliesToSignedTermsConfirmed: boolean;
      },
      key: string,
    ) =>
      request<SettlementReceivable>(`${root}/${id}/move-out/receivables/final-fixed-charges`, {
        method: 'POST',
        headers: { 'Idempotency-Key': key },
        body: JSON.stringify(body),
      }),
    approveFinalUtility: (
      id: string,
      body: { utilityType: number; expectedReference: string; humanConfirmed: boolean },
      key: string,
    ) =>
      request<SettlementReceivable>(`${root}/${id}/move-out/receivables/final-utilities`, {
        method: 'POST',
        headers: { 'Idempotency-Key': key },
        body: JSON.stringify(body),
      }),
    settlementTransferInstructions: (id: string, chargeId: string, signal?: AbortSignal) =>
      request<SettlementTransferInstructions>(
        `${root}/${id}/move-out/receivables/${chargeId}/transfer-instructions`,
        { signal },
      ),
    allocateSettlementBank: (
      id: string,
      chargeId: string,
      body: {
        expectedReference: string;
        transferId: string;
        paidByUserId: string | null;
        humanConfirmed: boolean;
      },
      key: string,
    ) =>
      request<SettlementBankResult>(
        `${root}/${id}/move-out/receivables/${chargeId}/bank-allocations`,
        {
          method: 'POST',
          headers: { 'Idempotency-Key': key },
          body: JSON.stringify(body),
        },
      ),
    approveDamageCharge: (id: string, body: DamageChargeInput, key: string) =>
      request<SettlementReceivable>(`${root}/${id}/move-out/receivables/damage`, {
        method: 'POST',
        headers: { 'Idempotency-Key': key },
        body: JSON.stringify(body),
      }),
    approveDepositOffset: (id: string, body: DepositOffsetInput, key: string) =>
      request<DepositOffsetApproval>(`${root}/${id}/move-out/receivables/deposit-offsets`, {
        method: 'POST',
        headers: { 'Idempotency-Key': key },
        body: JSON.stringify(body),
      }),
    approveDepositDeductions: (
      id: string,
      body: {
        expectedVersion: number;
        expectedReference: string;
        reason: string;
        humanConfirmed: boolean;
        items: DepositDeductionItem[];
      },
      key: string,
    ) =>
      request<DepositDeductionPlan>(`${root}/${id}/deposit-deductions`, {
        method: 'POST',
        headers: { 'Idempotency-Key': key },
        body: JSON.stringify(body),
      }),
    moveOutHistory: (id: string, signal?: AbortSignal) =>
      request<
        {
          version: number;
          action: string;
          occurredAt: string;
          actorId?: string;
          snapshot?: string;
        }[]
      >(`${root}/${id}/move-out/history`, { signal }),
    moveOutAssignments: (signal?: AbortSignal) =>
      request<
        {
          contractId: string;
          roomId: string;
          roomNumber: string;
          locationName: string;
          proposedDate: string;
          scheduledAt: string | null;
          status: string;
          version: number;
        }[]
      >(`${root}/move-out-assignments`, { signal }),
    inspectionStaff: async (locationId: string, signal?: AbortSignal) => {
      const [staff, assignments] = await Promise.all([
        request<NamedOption[]>('/api/v1/capture/staff', { signal }),
        request<{ staffUserId: string; startDate: string; endDate: string }[]>(
          `/api/v1/staff-location-assignments?locationId=${guid(locationId)}`,
          { signal },
        ),
      ]);
      const today = businessToday();
      return staff.filter((s) =>
        assignments.some(
          (a) => a.staffUserId === s.id && a.startDate <= today && a.endDate >= today,
        ),
      );
    },
    versions: (id: string, signal?: AbortSignal) =>
      request<
        {
          id: string;
          previousContractId: string | null;
          kind: string;
          status: string;
          startDate: string;
          endDate: string;
          monthlyRent: string | null;
          terms: string;
        }[]
      >(`${root}/${id}/versions`, { signal }),
    list: async (
      page = 1,
      status = '',
      locationId = '',
      signal?: AbortSignal,
      kind = '',
      pageSize = 20,
      search = '',
    ) => {
      const result = await request<ContractPage>(
        `${root}?${new URLSearchParams({ page: String(page), pageSize: String(pageSize), ...(status ? { status } : {}), ...(locationId ? { locationId } : {}), ...(kind ? { kind } : {}), ...(search.trim() ? { search: search.trim() } : {}) })}`,
        { signal },
      );
      if (
        !result ||
        !Array.isArray(result.items) ||
        !Number.isSafeInteger(result.totalCount) ||
        result.totalCount < result.items.length ||
        result.page !== page ||
        result.pageSize !== pageSize ||
        result.items.some(
          (item) =>
            !item ||
            typeof item.id !== 'string' ||
            typeof item.roomNumber !== 'string' ||
            typeof item.locationName !== 'string' ||
            typeof item.kind !== 'string' ||
            typeof item.status !== 'string' ||
            typeof item.startDate !== 'string' ||
            typeof item.endDate !== 'string' ||
            typeof item.monthlyRent !== 'string',
        )
      )
        throw new ApiError(502, { code: 'invalid_response' });
      return result;
    },
    configuration: (signal?: AbortSignal) =>
      request<ContractConfiguration>(root + '/configuration', { signal }),
    holdingPreparation: (roomId: string, signal?: AbortSignal, holdingDays?: number) =>
      request<HoldingPreparation>(
        `${root}/holdings/preparation?roomId=${encodeURIComponent(roomId)}${holdingDays == null ? '' : '&holdingDays=' + holdingDays}`,
        { signal },
      ),
    handover: (id: string, signal?: AbortSignal) =>
      request<HandoverView>(root + '/' + id + '/handover', { signal }),
    handoverHistory: (id: string, signal?: AbortSignal) =>
      request<HandoverHistory[]>(root + '/' + id + '/handover/history', { signal }),
    handoverChoices: (id: string, signal?: AbortSignal) =>
      request<HandoverChoices>(root + '/' + id + '/handover/choices', { signal }),
    handoverDocuments: (id: string, signal?: AbortSignal) =>
      request<PreviewDocument[]>(`${root}/${id}/handover/documents`, { signal }),
    handoverDocument: (id: string, documentId: string, signal?: AbortSignal) =>
      request<Blob>(`${root}/${id}/handover/documents/${documentId}`, { signal }, 'blob'),
    handoverDocumentBytes: (id: string, documentId: string, signal?: AbortSignal) =>
      request<Uint8Array>(`${root}/${id}/handover/documents/${documentId}`, { signal }, 'bytes'),
    assetChanges: (id: string, signal?: AbortSignal) =>
      request<AssetChange[]>(`${root}/${id}/asset-changes`, { signal }),
    assetChangePreparation: (id: string, signal?: AbortSignal) =>
      request<AssetChangePreparation>(`${root}/${id}/asset-changes/preparation`, { signal }),
    assetChangeEvidence: (
      id: string,
      eventId: string,
      evidenceId: string,
      signal?: AbortSignal,
      variant?: ImageVariant,
    ) =>
      request<Blob>(
        imageVariantPath(`${root}/${id}/asset-changes/${eventId}/evidence/${evidenceId}`, variant),
        { signal },
        'blob',
      ),
    assetChangeEvidenceBytes: (
      id: string,
      eventId: string,
      evidenceId: string,
      signal?: AbortSignal,
      variant?: ImageVariant,
    ) =>
      request<Uint8Array>(
        imageVariantPath(`${root}/${id}/asset-changes/${eventId}/evidence/${evidenceId}`, variant),
        { signal },
        'bytes',
      ),
    handoverEvidence: (id: string, fileId: string, signal?: AbortSignal, variant?: ImageVariant) =>
      request<Blob>(
        imageVariantPath(root + '/' + id + '/handover/evidence/' + fileId, variant),
        { signal },
        'blob',
      ),
    handoverEvidenceBytes: (
      id: string,
      fileId: string,
      signal?: AbortSignal,
      variant?: ImageVariant,
    ) =>
      request<Uint8Array>(
        imageVariantPath(root + '/' + id + '/handover/evidence/' + fileId, variant),
        { signal },
        'bytes',
      ),
    handoverMeterEvidence: (
      id: string,
      readingId: string,
      signal?: AbortSignal,
      variant?: ImageVariant,
    ) =>
      request<Blob>(
        imageVariantPath(root + '/' + id + '/handover/meter-evidence/' + readingId, variant),
        { signal },
        'blob',
      ),
    /** Final reading evidence is authorized against this contract, including Tenant access. */
    moveOutMeterEvidence: (
      id: string,
      readingId: string,
      signal?: AbortSignal,
      variant?: ImageVariant,
    ) =>
      request<Blob>(
        imageVariantPath(
          `${root}/${encodeURIComponent(id)}/move-out/meter-evidence/${encodeURIComponent(readingId)}`,
          variant,
        ),
        { signal },
        'blob',
      ),
    moveOutMeterEvidenceBytes: (
      id: string,
      readingId: string,
      signal?: AbortSignal,
      variant?: ImageVariant,
    ) =>
      request<Uint8Array>(
        imageVariantPath(
          `${root}/${encodeURIComponent(id)}/move-out/meter-evidence/${encodeURIComponent(readingId)}`,
          variant,
        ),
        { signal },
        'bytes',
      ),
    readingEvidence: (readingId: string, signal?: AbortSignal, variant?: ImageVariant) =>
      request<Blob>(
        imageVariantPath(
          `/api/v1/capture/readings/${encodeURIComponent(readingId)}/evidence`,
          variant,
        ),
        { signal },
        'blob',
      ),
    handoverMeterEvidenceBytes: (
      id: string,
      readingId: string,
      signal?: AbortSignal,
      variant?: ImageVariant,
    ) =>
      request<Uint8Array>(
        imageVariantPath(root + '/' + id + '/handover/meter-evidence/' + readingId, variant),
        { signal },
        'bytes',
      ),
    uploadHandover: (id: string, bytes: BodyInit, contentType: string) =>
      request<{ id: string }>(root + '/' + id + '/handover/evidence', {
        method: 'POST',
        headers: { 'Content-Type': contentType },
        body: bytes,
      }),
    preparation: (locationId = '', signal?: AbortSignal) =>
      request<Preparation>(
        root + '/preparation' + (locationId ? '?locationId=' + locationId : ''),
        { signal },
      ),
    tenantAccounts: (signal?: AbortSignal) =>
      request<NamedOption[]>(root + '/preparation/accounts', { signal }),
    linkTenant: (residentId: string, tenantUserId: string) =>
      request<void>(root + '/preparation/residents/' + residentId + '/account', {
        method: 'POST',
        body: JSON.stringify({ tenantUserId }),
      }),
    previews: (id: string, signal?: AbortSignal) =>
      request<PreviewDocument[]>(root + '/' + id + '/previews', { signal }),
    preview: (id: string, fileId: string, signal?: AbortSignal) =>
      request<Blob>(
        root + '/' + id + '/previews/' + fileId,
        { signal, headers: { Accept: 'application/pdf' } },
        'blob',
      ),
    previewBytes: (id: string, fileId: string, signal?: AbortSignal) =>
      request<Uint8Array>(
        root + '/' + id + '/previews/' + fileId,
        { signal, headers: { Accept: 'application/pdf' } },
        'bytes',
      ),
    audit: (id: string, signal?: AbortSignal) =>
      request<ContractAudit[]>(root + '/' + id + '/history', { signal }),
    deposits: (id: string, signal?: AbortSignal) =>
      request<DepositVerification[]>(root + '/' + id + '/deposit-verifications', { signal }),
    get: (id: string, signal?: AbortSignal) => request<ContractView>(`${root}/${id}`, { signal }),
    readiness: (id: string, signal?: AbortSignal) =>
      request<Readiness>(`${root}/${id}/activation-readiness`, { signal }),
    moveOut: (id: string, signal?: AbortSignal) =>
      request<MoveOut>(`${root}/${id}/move-out`, { signal }),
    terminationReview: (id: string, signal?: AbortSignal) =>
      request<TerminationReview>(`${root}/${guid(id)}/move-out/review`, { signal }),
    history: (id: string, signal?: AbortSignal) =>
      request<SettlementReview[]>(`${root}/${id}/move-out/settlement-history`, { signal }),
    locations: (signal?: AbortSignal) =>
      request<NamedOption[]>('/api/v1/capture/locations', { signal }),
    rooms: (locationId: string, signal?: AbortSignal) =>
      request<(NamedOption & { capacity?: number | null })[]>(
        `/api/v1/capture/locations/${locationId}/rooms`,
        { signal },
      ),
    residents: (locationId: string, signal?: AbortSignal) =>
      request<ResidentOption[]>(`/api/v1/capture/locations/${locationId}/residents`, { signal }),
    meters: (locationId: string, signal?: AbortSignal) =>
      request<NamedOption[]>(`/api/v1/capture/locations/${locationId}/meters`, { signal }),
    finalTask: (contractId: string, meterId: string, readingDate: string) =>
      request<{ id: string }>('/api/v1/capture/meter-tasks', {
        method: 'POST',
        body: JSON.stringify({ contractId, meterId, readingDate, purpose: 2, billingPeriod: null }),
      }),
    meterTasks: (signal?: AbortSignal) =>
      request<FinalMeterTask[]>('/api/v1/capture/meter-tasks', { signal }),
    mutate: <T>(id: string | null, operation: string, body: unknown, key: string) =>
      request<T>(
        root + (id ? `/${id}/${operation}` : operation === 'holdings' ? '/holdings' : ''),
        {
          method: 'POST',
          headers: { 'Idempotency-Key': key },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        },
      ),
    document: (id: string, signal?: AbortSignal) =>
      request<Blob>(
        `${root}/${id}/document`,
        { signal, headers: { Accept: 'application/pdf' } },
        'blob',
      ),
    evidence: (id: string, evidenceId: string, signal?: AbortSignal, variant?: ImageVariant) =>
      request<Blob>(
        imageVariantPath(`${root}/${id}/move-out/evidence/${evidenceId}`, variant),
        { signal, headers: { Accept: 'application/octet-stream' } },
        'blob',
      ),
    documentBytes: (id: string, signal?: AbortSignal) =>
      request<Uint8Array>(
        `${root}/${id}/document`,
        { signal, headers: { Accept: 'application/pdf' } },
        'bytes',
      ),
    evidenceBytes: (id: string, evidenceId: string, signal?: AbortSignal, variant?: ImageVariant) =>
      request<Uint8Array>(
        imageVariantPath(`${root}/${id}/move-out/evidence/${evidenceId}`, variant),
        { signal, headers: { Accept: 'application/octet-stream' } },
        'bytes',
      ),
    upload: (id: string, bytes: BodyInit, contentType: string) =>
      request<{ id: string }>(`${root}/${id}/move-out/evidence`, {
        method: 'POST',
        headers: { 'Content-Type': contentType },
        body: bytes,
      }),
  };
}
export type ContractClient = ReturnType<typeof contractClient>;
export function certificateStatus(certificate: Certificate, now = Date.now()) {
  if (certificate.locked) return 'Đã khóa';
  const from = Date.parse(certificate.validFrom),
    to = Date.parse(certificate.validTo);
  if (Number.isFinite(to) && to <= now) return 'Đã hết hạn';
  if (!Number.isFinite(from) || !Number.isFinite(to) || from > now || !certificate.usable)
    return 'Chưa dùng được';
  return 'Có thể dùng';
}
export const canUseCertificate = (certificate: Certificate) =>
  certificateStatus(certificate) === 'Có thể dùng';
export const labels: Record<string, string> = {
  holding_settings_required:
    'Cơ sở chưa có cấu hình giữ chỗ. Owner cần lưu cấu hình trên Owner Web.',
  holding_settings_changed_reload: 'Cấu hình giữ chỗ đã thay đổi. Hãy tải lại trước khi lưu.',
  holding_configuration_changed_reload:
    'Giá phòng hoặc cấu hình giữ chỗ đã thay đổi. Hãy tải lại trước khi tạo hợp đồng.',
  invalid_holding_configuration:
    'Kiểm tra số ngày giữ chỗ, tỷ lệ cọc, hạn thanh toán và điều khoản.',
  holding_conversion_in_progress: 'Hợp đồng giữ chỗ đã có hợp đồng thuê đang xử lý.',
  holding_conversion_terms_mismatch:
    'Thông tin chuyển đổi không khớp hồ sơ đã chốt. Hãy tải lại và kiểm tra hợp đồng thuê đã tạo.',
  holding_deposit_already_applied: 'Tiền giữ chỗ đã được chuyển sang hợp đồng thuê.',
  holding_deposit_cannot_be_applied:
    'Tiền giữ chỗ chưa đủ điều kiện chuyển đổi; Owner cần đối soát.',
  holding_ledger_unavailable: 'Chưa thể xác minh số dư tiền giữ chỗ. Vui lòng thử lại.',
  holding_not_convertible: 'Hợp đồng giữ chỗ không đủ điều kiện chuyển đổi.',
  source_holding_not_convertible:
    'Hợp đồng giữ chỗ nguồn không còn đủ điều kiện chuyển đổi. Cần Owner kiểm tra.',
  receipt_excess_refund_pending: 'Còn tiền dư giao dịch cần đối soát hoặc hoàn lại.',
  Main: 'Hợp đồng thuê',
  Holding: 'Giữ chỗ',
  Addendum: 'Phụ lục',
  Renewal: 'Gia hạn',
  Draft: 'Bản nháp',
  PendingSigning: 'Chờ ký',
  PendingActivation: 'Chờ kích hoạt',
  Expired: 'Đã hết hạn',
  Converted: 'Đã chuyển sang hợp đồng thuê',
  Applied: 'Đã áp dụng',
  holding_owner_approval_required: 'Cần Owner phê duyệt hợp đồng giữ chỗ.',
  holding_deposit_insufficient: 'Cọc giữ chỗ đã xác minh chưa đủ.',
  main_deposit_excess_requires_manual_review:
    'Giao dịch vượt phần cọc còn thiếu. Hãy đối chiếu toàn bộ receipt ngân hàng và phần dư phải hoàn; không sửa số tiền sao kê để ghi thành cọc.',
  holding_deposit_excess_requires_manual_review:
    'Giao dịch vượt phần cọc giữ chỗ còn thiếu. Cần đối chiếu receipt và phần dư phải hoàn riêng.',
  deposit_not_payable: 'Hợp đồng này không còn nhận thêm tiền cọc.',
  holding_expired: 'Hợp đồng giữ chỗ đã hết hạn.',
  HoldingDraftCreated: 'Lập bản nháp giữ chỗ',
  HoldingApproved: 'Owner phê duyệt giữ chỗ',
  HoldingActivated: 'Kích hoạt giữ chỗ',
  'Automatic:HoldingActivated': 'Hệ thống tự động kích hoạt giữ chỗ',
  'Automatic:ContractActivated': 'Hệ thống tự động kích hoạt hợp đồng',
  HoldingCancelled: 'Hủy giữ chỗ',
  HoldingConverted: 'Chuyển sang hợp đồng thuê chính',
  Active: 'Đang hiệu lực',
  Terminated: 'Đã kết thúc',
  Superseded: 'Đã thay thế',
  Cancelled: 'Đã hủy',
  Prepared: 'Đã chuẩn bị ký',
  Dispatching: 'Đang gửi yêu cầu ký',
  Pending: 'Chờ nhà cung cấp xác nhận',
  Signed: 'Đã xác minh chữ ký',
  Simulated: 'Ký mô phỏng',
  Confirmed: 'Đã xác nhận bàn giao',
  Disputed: 'Cần sửa nội dung bàn giao',
  Recorded: 'Ghi nhận phiên bản bàn giao',
  TenantConfirmed: 'Tenant xác nhận nhận phòng',
  ContractDraftCreated: 'Lập bản nháp hợp đồng',
  ContractPreviewGenerated: 'Tạo tài liệu xem trước',
  ContractSigningInitiated: 'Bắt đầu quy trình ký',
  ContractSigningPrepared: 'Chuẩn bị tài liệu ký',
  ContractSigningDispatching: 'Gửi yêu cầu ký',
  ContractSigningRequested: 'Đã gửi yêu cầu ký',
  ContractSignatureSimulated: 'Mô phỏng thao tác ký (Development)',
  ContractSignatureVerified: 'Xác minh chữ ký điện tử',
  ContractDepositVerified: 'Owner xác minh cọc',
  ContractActivated: 'Owner kích hoạt hợp đồng',
  ContractRenewalPrepared: 'Lập bản gia hạn chờ ký',
  ContractRenewalCancelled: 'Hủy bản gia hạn đang chờ',
  ContractSigningNeedsReview: 'Cần kiểm tra yêu cầu ký tại nhà cung cấp',
  ContractSigningFailed: 'Nhà cung cấp báo ký thất bại',
  ContractSigningReferenceRecovered: 'Khôi phục tham chiếu yêu cầu ký',
  ContractMoveOutRequested: 'Gửi yêu cầu trả phòng',
  ContractOwnerMoveOutOpened: 'Owner mở nhiệm vụ trả phòng',
  ContractMoveOutApproved: 'Owner duyệt yêu cầu trả phòng',
  ContractInspectionScheduled: 'Đặt lịch kiểm tra trả phòng',
  ContractMoveOutInspected: 'Lưu kết quả kiểm tra trả phòng',
  ContractSettlementReviewed: 'Owner ghi nhận xem xét quyết toán',
  ContractTerminationCompleted: 'Hoàn tất chấm dứt hợp đồng',
  ContractInspectionEvidenceAdded: 'Tải ảnh kiểm tra trả phòng',
  ContractHandoverRecorded: 'Ghi nhận phiên bản bàn giao',
  ContractHandoverDisputed: 'Tenant yêu cầu sửa bàn giao',
  ContractHandoverTenantConfirmed: 'Tenant xác nhận bàn giao',
  ContractHandoverCompleted: 'Staff hoàn tất bàn giao',
  ContractHandoverEvidenceAdded: 'Tải ảnh nhận phòng',
  MoveInReport: 'Biên bản nhận phòng',
  AssetChangeReport: 'Biên bản thay đổi tài sản',
  MoveOutReport: 'Tài liệu trả phòng lưu trữ (cũ)',
  NotChecked: 'Chưa kiểm kê',
  PartiallyChecked: 'Kiểm kê chưa đủ',
  Matched: 'Đã kiểm kê đủ',
  NeedsReview: 'Cần Owner kiểm tra lại',
  OwnerExceptionApproved: 'Owner chấp nhận ngoại lệ',
  OwnerReinspectionRequested: 'Owner yêu cầu kiểm tra lại',
  handover_version_changed:
    'Biên bản đã thay đổi. Tải lại và kiểm tra phiên bản mới trước khi xác nhận.',
  handover_correction_required: 'Staff cần lưu nội dung đã sửa trước khi Tenant xác nhận lại.',
  tenant_handover_confirmation_required:
    'Cần Tenant xác nhận đúng phiên bản hiện tại trước khi Staff hoàn tất.',
  confirmed_handover_readings_required:
    'Cần đủ chỉ số điện và nước đã xác nhận, kèm ảnh, đúng phòng và ngày bàn giao.',
  handover_already_confirmed: 'Biên bản đã hoàn tất; nội dung và bằng chứng được giữ nguyên.',
  handover_asset_inventory_changed:
    'Tài sản hoặc cấu hình đã thay đổi. Tải lại dữ liệu và kiểm tra phiên bản mới trước khi gửi.',
  owner_no_assets_confirmation_required:
    'Owner cần xác nhận rõ phòng không có tài sản trong màn hình kiểm kê.',
  room_has_asset_requirements_or_inventory:
    'Phòng còn yêu cầu hoặc tài sản thực tế; cần kiểm kê từng nhóm.',
  invalid_handover_quantities:
    'Kiểm tra số lượng: tổng tốt, hao mòn và hỏng phải bằng thực tế; số giao không vượt thực tế.',
  handover_checklist_incomplete: 'Cần đánh dấu đã kiểm tra tất cả nhóm tài sản.',
  asset_group_evidence_required: 'Nhóm tài sản có vấn đề cần ảnh minh chứng riêng.',
  asset_group_evidence_must_be_separate:
    'Chọn ảnh riêng cho nhóm tài sản có vấn đề; không dùng lại ảnh toàn cảnh phòng.',
  withheld_asset_reason_required: 'Nhập lý do khi số lượng bàn giao nhỏ hơn số lượng thực tế.',
  owner_handover_exception_required:
    'Owner cần duyệt ngoại lệ của phiên bản hiện tại trước khi hoàn tất.',
  owner_legacy_handover_exception_required:
    'Owner cần duyệt ngoại lệ thiếu dữ liệu nhận phòng cho hợp đồng cũ.',
  tenant_inspection_response_or_owner_exception_required:
    'Chờ phản hồi Tenant hoặc Owner ghi rõ căn cứ xử lý ngoại lệ.',
  owner_room_disposition_required: 'Owner cần chọn phòng được cho thuê lại hay cần bảo trì.',
  asset_change_source_already_used:
    'Nguồn thay đổi này đã có biên bản. Tải lại lịch sử để xem và xác nhận.',
  asset_change_inventory_invalid:
    'Số lượng bàn giao thay đổi vượt tài sản thực tế hoặc đã được ghi nhận trước đó.',
  verified_replacement_work_order_required:
    'Thay thế cần Work Order BF-07 đã xác minh đúng tài sản.',
  asset_replacement_relationship_required:
    'Cần thao tác thay thế trong quản lý tài sản để liên kết tài sản cũ và mới.',
  physical_asset_quantities_required:
    'Nhóm có nhiều tài sản vật lý: nhập số lượng và hiện trạng của từng tài sản.',
  renewal_inherits_handover_baseline:
    'Hợp đồng gia hạn dùng lại baseline bàn giao trước đó; không lập nhận phòng vật lý lần nữa.',
  invalid_handover_input:
    'Kiểm tra ngày bàn giao, hiện trạng, chìa khóa, tài sản và từ 1 đến 5 ảnh.',
  handover_evidence_integrity_failed:
    'Bằng chứng bàn giao không còn khớp bản đã lưu. Cần kiểm tra tại máy chủ.',
  resident_account_already_linked:
    'Hồ sơ đã liên kết tài khoản khác hoặc có lịch sử hợp đồng khác. Không thể liên kết lại.',
  development_demo_disabled:
    'Hợp đồng demo chỉ có thể xử lý trong Development/Testing đã bật mô phỏng.',
  signing_mode_mismatch: 'Chế độ ký của hợp đồng không khớp cấu hình máy chủ.',
  tenant_account_link_required:
    'Owner cần liên kết tài khoản Tenant với hồ sơ đại diện đã xác minh.',
  tenant_account_mismatch: 'Tài khoản Tenant không khớp người đại diện.',
  holding_policy_and_verified_allocation_required:
    'Giữ phòng / chuyển cọc: chờ chính sách OQ-03 và sổ phân bổ cọc đã xác minh.',
  Failed: 'Ký thất bại',
  ManualReview: 'Cần kiểm tra tại nhà cung cấp',
  Requested: 'Chờ Owner duyệt',
  AwaitingConsent: 'Yêu cầu cũ chưa duyệt',
  personal_termination_requested: 'Chờ chủ trọ duyệt chấm dứt hợp đồng',
  personal_termination_scheduled: 'Đã duyệt · Chờ ngày chấm dứt',
  personal_termination_completed: 'Đã chấm dứt hợp đồng cá nhân',
  move_out_waiting_members: 'Chờ tất cả thành viên đồng thuận',
  move_out_member_rejected: 'Có thành viên từ chối yêu cầu trả phòng',
  forced_move_out_requested: 'Chờ Owner duyệt trả phòng bắt buộc',
  forced_move_out_rejected: 'Yêu cầu trả phòng bắt buộc đã bị từ chối',
  forced_move_out_invalid:
    'Yêu cầu trả phòng bắt buộc cần hợp đồng đang hiệu lực, ngày nghiệp vụ hiện tại và lý do hợp lệ.',
  forced_move_out_inspection: 'Chờ kiểm tra trả phòng bắt buộc',
  forced_move_out_inspected: 'Đã lưu kết quả kiểm tra trả phòng bắt buộc',
  forced_move_out_completed: 'Đã hoàn tất trả phòng bắt buộc',
  forced_move_out_room_scope_requires_review:
    'Phòng có hợp đồng khác đang hiệu lực hoặc đang ràng buộc phòng (chờ ký, chờ kích hoạt, giữ chỗ đã duyệt). Cần xử lý phạm vi hợp đồng trước khi tiếp tục trả phòng bắt buộc.',
  forced_move_out_settlement_required:
    'Cần hoàn tất quyết toán trả phòng bắt buộc trước khi kết thúc hợp đồng.',
  move_out_member_account_required: 'Mỗi thành viên cần có tài khoản khách thuê riêng để xác nhận.',
  move_out_residence_not_started:
    'Ngày nghiệp vụ hiện tại chưa tới ngày bắt đầu cư trú. Hãy kiểm tra ngày trên Demo Clock hoặc liên hệ chủ trọ.',
  move_out_roster_unavailable:
    'Không tìm thấy đầy đủ thành viên đang cư trú theo ngày nghiệp vụ. Hãy kiểm tra ngày và hồ sơ cư trú.',
  move_out_already_requested: 'Hợp đồng đã có yêu cầu chấm dứt đang xử lý.',
  invalid_move_out_date:
    'Ngày chấm dứt phải nằm trong thời hạn hợp đồng và đáp ứng thời gian báo trước.',
  invalid_early_termination_deposit_return:
    'Số tiền cọc trả lại không hợp lệ hoặc điều kiện trả cọc đã thay đổi. Hãy tải lại yêu cầu và kiểm tra cọc khả dụng.',
  deposit_position_unavailable: 'Chưa xác minh được cọc khả dụng. Vui lòng thử lại.',
  move_out_members_changed: 'Danh sách thành viên đã thay đổi. Cần tạo lại yêu cầu.',
  move_out_consent_required: 'Chưa đủ đồng thuận của các thành viên.',
  Approved: 'Đã duyệt',
  Inspected: 'Đã kiểm tra',
  PendingSettlement: 'Chờ quyết toán',
  Settled: 'Đã xác minh quyết toán',
  Completed: 'Đã hoàn tất',
  contract_not_pending_activation: 'Hợp đồng chưa ở bước chờ kích hoạt.',
  location_not_active: 'Location chưa hoạt động.',
  room_not_available: 'Phòng chưa sẵn sàng.',
  signed_terms_changed: 'Nội dung hợp đồng không khớp bản đã đưa đi ký.',
  legacy_demo_snapshot_integrity_failed:
    'Không thể xuất PDF thử nghiệm vì bản chụp hợp đồng đã lưu không khớp mã kiểm tra. Vui lòng liên hệ chủ trọ.',
  signed_document_not_available: 'Chưa có PDF hợp đồng đã ký để tải xuống.',
  signing_evidence_integrity_failed: 'Tài liệu ký không vượt qua kiểm tra tính toàn vẹn.',
  sandbox_signing_not_available: 'Tài liệu thử nghiệm không khả dụng trong môi trường này.',
  contract_template_not_configured:
    'Chưa có mẫu PDF hợp đồng được phê duyệt. Liên hệ Owner để hoàn tất cấu hình trước khi ký.',
  contract_template_not_approved: 'Mẫu PDF hợp đồng chưa được phê duyệt cho môi trường này.',
  contract_configuration_placeholder_invalid:
    'Điều khoản cấu hình có biến không được hỗ trợ hoặc nội dung vượt giới hạn. Vui lòng kiểm tra lại.',
  contract_template_document_data_conflict:
    'Nội dung cố định trong mẫu không khớp dữ liệu hợp đồng. Hãy kiểm tra cấu hình hoặc chọn mẫu phù hợp.',
  contract_template_binding_immutable: 'Không thể thay đổi dữ liệu mẫu của hợp đồng đã chốt.',
  contract_template_placeholder_list_row_invalid:
    'Biến danh sách theo hàng phải nằm riêng trong một hàng Word một ô.',
  contract_template_placeholder_list_row_limit: 'Danh sách vượt giới hạn số hàng của mẫu hợp đồng.',
  contract_pdf_converter_unavailable: 'Máy chủ chưa cấu hình bộ chuyển hợp đồng sang PDF.',
  holding_contract_document_source_unavailable: 'Máy chủ chưa có nguồn PDF hợp đồng giữ chỗ.',
  owner_contract_settings_required:
    'Cơ sở chưa có thông tin bên cho thuê có hiệu lực cho hợp đồng này.',
  signing_certificate_not_valid:
    'Chứng thư đã bị khóa hoặc không còn hiệu lực. Tải lại chứng thư trước khi ký.',
  signing_certificate_no_longer_available:
    'Nhà cung cấp không còn trả về chứng thư đã chọn. Hãy kiểm tra và khai báo lại chứng thư của bạn.',
  contract_not_in_effective_period: 'Chưa đến hoặc đã qua kỳ hiệu lực.',
  verified_signature_evidence_required: 'Cần đủ bằng chứng ký đã xác minh của Owner và Tenant.',
  internal_acceptance_evidence_required:
    'Cần chấp thuận đúng PDF bằng OTP của người đại diện và xác nhận của Owner.',
  resident_email_required: 'Mỗi người ở cần có email riêng trước khi kích hoạt.',
  signing_contacts_required:
    'Nhập email hợp lệ, riêng biệt cho từng người ở trước khi gửi lời mời ký.',
  signing_contacts_invalid:
    'Danh sách email không khớp người ở trong hợp đồng. Hãy tải lại và kiểm tra.',
  verified_residents_with_email_required:
    'Cần xác minh hồ sơ và email riêng hợp lệ cho tất cả người ở.',
  internal_signing_flow_required: 'Hợp đồng này dùng lời mời ký nội bộ qua OTP.',
  signing_otp_key_not_configured: 'Dịch vụ xác nhận OTP chưa được cấu hình.',
  handover_owner_ink_required: 'Owner cần vẽ chữ ký tay trong khung trước khi ký biên bản.',
  handover_owner_signature_consent_required:
    'Chưa xác nhận đồng ý ký biên bản bằng phiên đăng nhập Owner.',
  handover_items_not_passed:
    'Biên bản còn hạng mục chưa đạt. Cần Staff kiểm tra lại và hoàn tất trước khi Owner ký.',
  handover_draft_version_changed:
    'Phiên bản biên bản đã thay đổi. Hãy tải lại và kiểm tra nội dung trước khi ký.',
  handover_owner_signing_failed:
    'Máy chủ chưa xác nhận được chữ ký Owner. Hãy kiểm tra trạng thái biên bản trước khi thử lại.',
  signing_seal_not_configured:
    'Máy chủ chưa cấu hình chứng thư/dấu ký điện tử BHOME. Cần quản trị viên cấu hình để ký biên bản.',
  contract_owner_signer_required: 'Tài khoản hiện tại không phải Owner được phép ký hợp đồng này.',
  verified_residents_required: 'Cần xác minh tất cả người ở và người đại diện.',
  invalid_contract_signers: 'Tài khoản bên ký chưa hợp lệ.',
  security_deposit_insufficient: 'Tiền cọc đã xác minh chưa đủ.',
  room_contract_conflict: 'Phòng đã đủ chỗ hoặc có hợp đồng đang xung đột.',
  room_waiting_for_owner_signature: 'Phòng có hợp đồng đang chờ Owner ký.',
  household_version_changed:
    'Thông tin hộ gia đình đã được cập nhật ở phiên khác. Tải lại hồ sơ trước khi lưu tiếp.',
  household_member_mismatch: 'Thành viên không khớp hộ gia đình đang nhập. Hãy tải lại hồ sơ.',
  household_representative_not_verified:
    'Người đại diện cần hoàn tất xác minh CCCD trước khi lưu thành viên.',
  invalid_household_members:
    'Kiểm tra họ tên, ngày sinh, quan hệ và số điện thoại/CCCD của thành viên nếu có.',
  invalid_household_input: 'Kiểm tra và xác nhận thông tin thành viên trước khi tiếp tục.',
  household_already_used_by_contract:
    'Hợp đồng đã chuyển sang giai đoạn không cho phép sửa danh sách thành viên. Kiểm tra lại hợp đồng.',
  room_capacity_exceeded:
    'Số người ở vượt sức chứa của phòng. Hãy bớt người ở hoặc chọn phòng khác.',
  financial_ledger_and_deposit_policy:
    'Chờ đối chiếu nghĩa vụ, cọc và giao dịch thực tế; trạng thái bàn giao được theo dõi riêng.',
  contract_not_ready_for_activation:
    'Chưa đủ điều kiện kích hoạt. Hãy tải lại điều kiện từ máy chủ.',
  bank_transaction_already_allocated: 'Giao dịch ngân hàng đã được phân bổ. Hãy kiểm tra sao kê.',
  idempotency_key_reused: 'Nội dung thao tác đã thay đổi. Hãy tải lại và kiểm tra.',
  contract_concurrent_or_duplicate_operation: 'Có thao tác trùng hoặc đồng thời. Hãy tải lại.',
  renewal_already_pending: 'Đã có bản gia hạn đang chờ.',
  contract_not_renewable: 'Hợp đồng chưa thể gia hạn hoặc đang có yêu cầu trả phòng.',
  confirmed_final_readings_required:
    'Cần chỉ số điện và nước chốt đã xác nhận, đúng hợp đồng và ngày kiểm tra.',
  move_out_not_ready_for_inspection:
    'Cần có yêu cầu trả phòng đã duyệt, đến ngày trả dự kiến và nhiệm vụ Staff đang thực hiện để lưu kết quả kiểm tra.',
  settlement_unresolved: 'Nghĩa vụ quyết toán chưa hoàn tất hoặc đã thay đổi.',
  deposit_deduction_review_changed:
    'Số liệu hoặc phiên bản quyết định đã đổi. Tải lại và xem xét trước khi duyệt.',
  deposit_deduction_not_ready: 'Chưa đủ điều kiện khấu trừ hoặc đã có khoản hoàn giữ chỗ/hoàn tất.',
  settlement_receivables_replace_legacy_deductions:
    'Luồng khấu trừ cũ chỉ đọc. Ghi thiệt hại thành khoản phải thu rồi duyệt cấn trừ cọc riêng.',
  receipt_payer_already_external:
    'Giao dịch có người thực trả bên ngoài đã xác minh; để người trả Tenant trống và xem hồ sơ payer của giao dịch.',
  deposit_deduction_exceeds_available:
    'Tổng khấu trừ vượt cọc còn khả dụng. Cần xử lý phần nghĩa vụ còn thiếu.',
  invalid_deposit_deduction_item:
    'Kiểm tra loại thiệt hại, số tiền nguyên và ảnh đúng hạng mục kiểm tra.',
  duplicate_deposit_deduction: 'Mỗi phòng hoặc tài sản chỉ được ghi một khoản trong quyết định.',
  deposit_deduction_idempotency_conflict:
    'Mã quyết định đã dùng với nội dung khác. Hãy tải lại để kiểm tra.',
  deduction_evidence_integrity_failed:
    'Chứng từ thiệt hại không khớp bản đã duyệt. Cần Owner đối chiếu lại.',
  settlement_review_changed:
    'Số liệu quyết toán đã thay đổi. Tải lại để đối chiếu và xác nhận phiên bản mới.',
  final_utility_inputs_required:
    'Còn thiếu mốc đã tính tiền, chỉ số chốt, ảnh hoặc chính sách giá hợp lệ. Bổ sung rồi xem lại trước khi duyệt.',
  settlement_source_already_charged:
    'Nguồn thiệt hại này đã có khoản phải thu được duyệt. Kiểm tra sổ hiện có để tránh tính hai lần.',
  settlement_idempotency_conflict:
    'Mã thao tác đã được dùng với nội dung khác. Kiểm tra kết quả trước khi tạo quyết định mới.',
  settlement_charge_not_ready:
    'Cần kết quả kiểm tra đã được xác minh và nhóm người thuê đủ điều kiện trước khi ghi nhận khoản phải thu.',
  settlement_evidence_integrity_failed:
    'Ảnh nguồn không còn khớp với bản đã duyệt. Cần đối chiếu lại trước khi ghi giảm nợ.',
  deposit_offset_not_available:
    'Cọc còn dùng không đủ hoặc đang có khoản giữ cho hoàn tiền. Tải lại số dư để kiểm tra.',
  deposit_offset_target_invalid:
    'Khoản đích hoặc số tiền cấn trừ không còn hợp lệ. Tải lại số dư nghĩa vụ.',
  payer_not_settlement_recipient:
    'Tài khoản người trả chưa thuộc nhóm người thuê của khoản phải thu. Kiểm tra lại người thực chuyển tiền.',
  move_out_version_changed: 'Lịch hoặc kết quả kiểm tra đã thay đổi. Tải lại trước khi thực hiện.',
  inspection_changed_or_reviewed:
    'Kết quả kiểm tra đã thay đổi hoặc đã được xem xét. Tải lại phiên bản hiện tại.',
  move_out_not_settled: 'Chưa thể đóng hợp đồng: kiểm tra quyết toán và ngày kết thúc thực tế.',
  move_out_settlement_not_resolved:
    'Chưa thể hoàn tất trả phòng: đề xuất hiện tại hoặc nghĩa vụ tài chính chưa được máy chủ xác minh. Hãy tải lại quyết toán.',
  move_out_handover_required: 'Cần kết quả kiểm tra trả phòng và ngày kết thúc thực tế hợp lệ.',
  move_out_financial_close_confirmation_required:
    'Cần Owner xác nhận danh sách hạng mục, miễn thu, người nhận hoàn và lý do chốt quyết toán.',
  settlement_financial_close_not_ready:
    'Chưa thể chốt: điện nước, phí cuối kỳ, các khoản phải thu hoặc nguồn cọc còn cần đối chiếu.',
  settlement_financial_already_closed:
    'Quyết toán đã được Owner chốt. Hãy tải lại kết quả, không lập yêu cầu chốt mới.',
  move_out_issues_require_price_or_waiver:
    'Có mục hư hỏng/chìa khóa thiếu chưa được định giá hoặc chưa xác nhận miễn thu riêng.',
  settlement_charge_review_required:
    'Owner cần xác nhận toàn bộ khoản thu cuối kỳ theo phiên bản mới nhất trước khi chốt.',
  refund_beneficiary_owner_confirmation_required:
    'Owner cần chọn và xác minh đúng người nhận cọc theo thỏa thuận trước khi lập yêu cầu hoàn.',
  deposit_refund_already_requested:
    'Đã có yêu cầu hoàn cọc đang xử lý. Không thể tạo thêm yêu cầu cho cùng nguồn cọc.',
  deposit_refund_not_ready:
    'Còn nghĩa vụ chưa được giải quyết hoặc số dư chưa được xác minh. Chưa thể tạo yêu cầu hoàn.',
  settlement_other_obligations_unpaid:
    'Còn khoản thuê, điện, nước hoặc phí cuối kỳ chưa được giải quyết; cần đối soát trước khi chốt.',
  settlement_deposit_allocation_incomplete:
    'Cọc khả dụng chưa được cấn trừ hết cho khoản bồi thường đủ điều kiện. Hãy tải lại số dư.',
  owner_confirmed_inspection_required:
    'Owner cần xác minh kết quả kiểm tra và chỉ số chốt trước khi hoàn tất trả phòng.',
  inspection_snapshot_invalid: 'Kết quả kiểm tra hoặc chỉ số chốt đã thay đổi; cần kiểm tra lại.',
  signer_already_requested: 'Đã có yêu cầu ký. Hãy kiểm tra trạng thái trước khi thử lại.',
  previous_signature_pending: 'Bên ký trước chưa hoàn tất. Hãy chờ xác minh.',
  inspection_evidence_not_available:
    'Ảnh không thuộc người ghi nhận kết quả kiểm tra hoặc đã được sử dụng.',
  inspection_upload_not_allowed: 'Chưa được tải ảnh hoặc đã đủ 5 ảnh.',
  invalid_contract_period_or_residents: 'Kiểm tra kỳ thuê, người đại diện và danh sách người ở.',
  contract_price_snapshot_missing:
    'Hợp đồng chưa có biểu phí đã chốt. Cần đối chiếu điều khoản gốc trước khi tiếp tục.',
  contract_price_snapshot_invalid:
    'Biểu phí đã chốt không hợp lệ. Cần đối chiếu hợp đồng trước khi tiếp tục.',
  contract_utility_profile_requires_review:
    'Phòng sử dụng biểu giá điện nước nâng cao; cần xác nhận biểu giá hợp đồng trước khi ký.',
  room_contract_price_conflict:
    'Các hợp đồng cùng phòng có biểu phí không đồng nhất trong kỳ thuê. Cần đối chiếu trước khi tiếp tục.',
};
Object.assign(labels, {
  room_summary_evidence_required: 'Chụp ít nhất một ảnh hiện trạng chung.',
  room_check_evidence_required: 'Hạng mục Đạt hoặc Có vấn đề cần ít nhất một ảnh.',
  key_evidence_required: 'Chụp ít nhất một ảnh chìa khóa.',
  asset_evidence_required: 'Chụp ít nhất một ảnh cho mỗi tài sản đã kiểm tra.',
  room_summary_evidence: 'Thiếu ảnh hiện trạng chung',
  room_check_evidence: 'Thiếu ảnh hạng mục hiện trạng',
  key_evidence: 'Thiếu ảnh chìa khóa',
});
export const text = (value: string) =>
  labels[value] ?? 'Trạng thái hoặc điều kiện cần kiểm tra với Owner';
export function contractError(error: unknown): string {
  if (error instanceof UserFeedbackError) return error.message;
  if (error instanceof Error && error.name === 'AbortError')
    return 'Đã dừng chờ phản hồi. Hãy tải lại trước khi thử lại.';
  const e = error as {
    status?: number;
    code?: string;
    requestPath?: string;
    correlationId?: string;
    method?: string;
    timeoutMilliseconds?: number;
    problem?: { code?: string };
  } | null;
  const code = e?.code ?? e?.problem?.code;
  const diagnostic = e ? requestDiagnostic(e) : '';
  const infrastructure = infrastructureError(error);
  if (infrastructure) return infrastructure + diagnostic;
  if (code === 'request_timeout')
    return (
      `Máy chủ không phản hồi trong ${(e?.timeoutMilliseconds ?? 15000) / 1000} giây. Hãy tải lại để kiểm tra trước khi gửi lại.` +
      diagnostic
    );
  if (code === 'invalid_response')
    return (
      'Phản hồi máy chủ không đúng định dạng BHOME. Hãy kiểm tra địa chỉ API và phiên bản ứng dụng.' +
      diagnostic
    );
  if (code && labels[code]) return labels[code] + diagnostic;
  const shared = catalogError(error);
  if (shared) return shared + diagnostic;
  return (
    ((
      {
        0: 'Không kết nối được máy chủ. Kết quả thao tác chưa được xác nhận. Hãy tải lại trước khi thử lại.',
        400: 'Dữ liệu chưa hợp lệ. Kiểm tra các trường và ngày thực hiện.',
        401: 'Phiên đăng nhập hết hạn. Hãy đăng nhập lại.',
        403: 'Bạn không có quyền thực hiện thao tác này.',
        404: 'Hợp đồng hoặc tài nguyên không khả dụng trong phạm vi của bạn.',
        409: 'Dữ liệu đã thay đổi hoặc chưa đủ điều kiện. Hãy tải lại trước khi thử lại.',
        413: 'Ảnh vượt quá 5 MB.',
        500: 'Máy chủ gặp lỗi xử lý. Hãy tải lại và cung cấp mã truy vết nếu lỗi tiếp diễn.',
        502: 'Phản hồi máy chủ không hợp lệ. Hãy kiểm tra địa chỉ API.',
        503: 'Dịch vụ ký hoặc thành phần xử lý chưa sẵn sàng. Hãy kiểm tra trạng thái trước khi thử lại.',
      } as Record<number, string>
    )[e?.status ?? 0] ?? 'Chưa xác nhận thành công. Hãy tải lại để kiểm tra.') + diagnostic
  );
}
export function formatContractMoney(value: string) {
  const whole = /^(\d+)(?:\.0+)?$/.exec(value)?.[1];
  if (whole === undefined) return '—';
  return groupVietnameseIntegerDigits(whole) + '\u00a0₫';
}
export function dateOnly(value: string): string {
  const iso = /^\d{2}\/\d{2}\/\d{4}$/.test(value) ? value.split('/').reverse().join('-') : value;
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(iso) ||
    iso.startsWith('0000-') ||
    !Number.isFinite(Date.parse(iso)) ||
    new Date(iso + 'T00:00:00Z').toISOString().slice(0, 10) !== iso
  )
    throw new UserFeedbackError('Ngày không hợp lệ. Nhập dd/MM/yyyy.');
  return iso;
}
export const displayContractDate = (value: string) => value.split('-').reverse().join('/');
export function rentalTermEnd(start: string, months: 6 | 12) {
  const [year, month, day] = dateOnly(start).split('-').map(Number);
  const lastDay = new Date(Date.UTC(year!, month! + months, 0)).getUTCDate();
  const nextAnniversary = new Date(Date.UTC(year!, month! + months - 1, Math.min(day!, lastDay)));
  // The fixed-term picker creates new selections only. Existing saved terms
  // remain untouched, while a six-month period ends the day BEFORE month six.
  nextAnniversary.setUTCDate(nextAnniversary.getUTCDate() - 1);
  return nextAnniversary.toISOString().slice(0, 10);
}
export function businessToday() {
  const simulated = demoBusinessDate();
  if (simulated) return simulated;
  const parts = new Intl.DateTimeFormat('en', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  return ['year', 'month', 'day']
    .map((type) => parts.find((p) => p.type === type)!.value)
    .join('-');
}
export function localSchedule(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value))
    throw new UserFeedbackError('Nhập lịch theo yyyy-MM-ddTHH:mm, giờ Việt Nam.');
  dateOnly(value.slice(0, 10));
  if (Number(value.slice(11, 13)) > 23 || Number(value.slice(14)) > 59)
    throw new UserFeedbackError('Giờ không hợp lệ.');
  const instant = new Date(value + ':00+07:00');
  if (instant.getTime() < demoBusinessNow())
    throw new UserFeedbackError('Lịch kiểm tra không được trong quá khứ.');
  return instant.toISOString();
}
export function vnd(value: string, positive = false) {
  if (!/^(0|[1-9]\d{0,17})$/.test(value) || (positive && value === '0'))
    throw new UserFeedbackError('Nhập số nguyên VND hợp lệ, tối đa 18 chữ số.');
  return value;
}
export function guid(value: string) {
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value) ||
    /^0{8}-0{4}-0{4}-0{4}-0{12}$/.test(value)
  )
    throw new UserFeedbackError('Mã định danh phải là UUID hợp lệ.');
  return value;
}
export function required(value: string, max: number) {
  if (!value.trim() || value.trim().length > max)
    throw new UserFeedbackError(`Nội dung bắt buộc, tối đa ${max} ký tự.`);
  return value.trim();
}
export interface ActionField {
  name: string;
  label: string;
  type?: 'date' | 'money' | 'multiline' | 'schedule' | 'certificate';
  max?: number;
}
export interface ContractAction {
  operation: string;
  label: string;
  fields: ActionField[];
  warning: string;
}
const action = (
  operation: string,
  label: string,
  fields: ActionField[] = [],
  warning = 'Máy chủ sẽ kiểm tra lại quyền và điều kiện trước khi lưu.',
): ContractAction => ({ operation, label, fields, warning });
const proposedFields: ActionField[] = [
  { name: 'proposedDate', label: 'Ngày dự kiến trả phòng', type: 'date' },
  { name: 'reason', label: 'Lý do', type: 'multiline', max: 2000 },
];
/**
 * Signing methods offered by the server; only simulation uses the generic signing action.
 */
export function contractActions(
  c: ContractView,
  m: MoveOut | null,
  role: string,
  actorId: string,
  signingMethods?: readonly string[],
): ContractAction[] {
  if (c.kind === 'Main' && c.onboardingDraft) return [];
  const owner = role === 'Owner',
    staff = role === 'Staff',
    tenant = role === 'Tenant' && c.tenantUserId === actorId;
  const signer = (owner || tenant) && (c.ownerSignerId === actorId || c.tenantUserId === actorId);
  const active = c.status === 'Active',
    waiting = ['Draft', 'PendingSigning', 'PendingActivation'].includes(c.status);
  const mine = c.signatures.filter((s) => s.signerUserId === actorId);
  const open = c.signatures.some((s) => !['Signed', 'Simulated', 'Failed'].includes(s.status));
  const certificateSigning =
    c.isDevelopmentDemo && (!signingMethods || signingMethods.includes('SIMULATED'));
  // Polling and reference recovery only exist for remote (certificate) signing.
  const remote = mine.filter(
    (s) => !s.method || ['VIETTEL_MYSIGN', 'SIMULATED'].includes(s.method),
  );
  const result: ContractAction[] = [];
  if (
    signer &&
    (c.signingMode !== 'INTERNAL_OTP_DRAWN' || (owner && !c.isDevelopmentDemo)) &&
    ['Draft', 'PendingSigning'].includes(c.status) &&
    !mine.some((s) => s.status !== 'Failed') &&
    !open &&
    certificateSigning
  )
    result.push(action('signing', 'Mô phỏng ký', [], ''));
  if (signer && remote.some((s) => s.status === 'Pending'))
    result.push(action('signing/sync', 'Kiểm tra kết quả ký'));
  if (signer && remote.some((s) => ['Dispatching', 'ManualReview'].includes(s.status)))
    result.push(
      action(
        'signing/recover',
        'Khôi phục tham chiếu ký',
        [
          {
            name: 'providerReference',
            label: 'Mã giao dịch đã kiểm tra tại nhà cung cấp',
            max: 200,
          },
        ],
        'Chỉ nhập mã đã đối chiếu với nhà cung cấp. Sau khôi phục vẫn phải kiểm tra kết quả ký.',
      ),
    );
  if (owner && waiting && !['Main', 'Holding'].includes(c.kind))
    result.push(
      action(
        'activate',
        'Kích hoạt hợp đồng',
        [],
        'Chỉ kích hoạt khi đủ chữ ký, cọc, người ở và kỳ hiệu lực. Phòng chuyển sang đang thuê sau khi máy chủ xác nhận.',
      ),
    );
  if (
    owner &&
    !c.previousContractId &&
    ['Main', 'Holding'].includes(c.kind) &&
    !['Terminated', 'Superseded', 'Cancelled', 'Expired', 'Converted', 'Applied'].includes(c.status)
  )
    result.push(
      action(
        'deposit-verifications',
        'Xác minh cọc ngân hàng',
        [
          { name: 'bankTransactionReference', label: 'Mã giao dịch trên sao kê', max: 150 },
          { name: 'amount', label: 'Số tiền cọc đã nhận (VND)', type: 'money' },
          {
            name: 'verificationReason',
            label: 'Căn cứ đối chiếu sao kê',
            type: 'multiline',
            max: 2000,
          },
        ],
        'Chỉ xác minh giao dịch đã đối chiếu sao kê, không vượt phần cọc còn thiếu sau Holding đã áp dụng. Giao dịch có phần dư phải đối chiếu receipt và khoản hoàn riêng; không sửa số tiền sao kê. Ảnh chuyển khoản riêng lẻ chưa đủ chứng minh tiền đã về.',
      ),
    );
  if (c.kind === 'Holding') {
    const cutoffClock =
      c.holdingDays != null && c.status !== 'Active' ? Date.now() : demoBusinessNow();
    const expired = !!c.holdingExpiresAt && Date.parse(c.holdingExpiresAt) <= cutoffClock;
    if (owner && c.status === 'Draft' && !c.approvedAt && !expired)
      result.push(
        action(
          'holding-approval',
          'Phê duyệt hợp đồng giữ chỗ',
          [{ name: 'reason', label: 'Căn cứ phê duyệt', type: 'multiline', max: 2000 }],
          'Kiểm tra phòng, thời hạn, giá và tiền giữ chỗ trước khi phê duyệt. Phê duyệt chưa đồng nghĩa phòng đã được giữ.',
        ),
      );
    if (owner && ['Draft', 'PendingSigning', 'PendingActivation', 'Active'].includes(c.status))
      result.push(
        action(
          'holding-cancellation',
          'Hủy hợp đồng giữ chỗ',
          [{ name: 'reason', label: 'Lý do hủy', type: 'multiline', max: 2000 }],
          'Chọn rõ nguyên nhân: Tenant tự hủy thì mất cọc; Owner không cung cấp được phòng phải hoàn bên ngoài và ghi nhận bằng chứng thực chi. Lịch sử được giữ lại.',
        ),
      );
    if ((owner || staff) && active && !expired && !c.convertedMainContractId)
      result.push(
        action(
          'holding-conversion',
          'Chuyển sang hợp đồng thuê chính',
          [],
          'Tạo bản nháp hợp đồng thuê chính và áp dụng tiền giữ chỗ đã xác minh, đủ điều kiện vào cọc đảm bảo; phần còn thiếu phải thanh toán theo hợp đồng thuê.',
        ),
      );
    return result;
  }
  if ((owner || staff) && active && !m)
    result.push(
      action(
        'renewals',
        'Chuẩn bị gia hạn',
        [
          { name: 'endDate', label: 'Ngày hết hạn mới', type: 'date' },
          { name: 'monthlyRent', label: 'Tiền thuê kỳ mới (VND)', type: 'money' },
          { name: 'terms', label: 'Điều khoản gia hạn', type: 'multiline', max: 12000 },
        ],
        'Tạo phiên bản mới để hai bên ký. Hợp đồng hiện tại giữ nguyên đến khi Owner kích hoạt bản gia hạn.',
      ),
    );
  if (owner && c.kind === 'Renewal' && waiting)
    result.push(
      action(
        'renewal-cancellation',
        'Hủy bản gia hạn',
        [],
        'Hủy bản gia hạn đang chờ; giữ nguyên hợp đồng gốc và lịch sử.',
      ),
    );
  if (active && (!m || ['Rejected', 'AwaitingConsent'].includes(m.status)) && tenant)
    result.push(
      action(
        'termination-requests',
        'Yêu cầu chấm dứt trước hạn',
        proposedFields,
        'Gửi yêu cầu cho chủ trọ trước ít nhất 30 ngày. Yêu cầu chỉ áp dụng cho hợp đồng của bạn.',
      ),
    );
  if (active && (!m || m.status === 'Rejected') && staff && c.kind !== 'Holding')
    result.push(
      action(
        'forced-move-out',
        'Trả phòng bắt buộc',
        [{ name: 'reason', label: 'Lý do', type: 'multiline', max: 2000 }],
        'Chỉ sử dụng khi xác minh tất cả khách thuê đã bỏ phòng. Gửi yêu cầu để Owner duyệt trước khi tạo nhiệm vụ kiểm tra trả phòng.',
      ),
    );
  if (owner && m?.status === 'Requested') {
    result.push(
      action(
        'move-out/approve',
        'Duyệt yêu cầu chấm dứt hợp đồng',
        [],
        m.isForced
          ? 'Sau khi duyệt, hệ thống tạo nhiệm vụ kiểm tra trả phòng cho Staff. Owner quyết toán sau khi kiểm tra, không cần người thuê phản hồi.'
          : undefined,
      ),
    );
    result.push(
      action(
        'move-out/reject',
        'Từ chối yêu cầu',
        [{ name: 'reason', label: 'Lý do từ chối', type: 'multiline', max: 2000 }],
        m.isForced
          ? 'Nêu rõ lý do từ chối yêu cầu trả phòng bắt buộc. Hợp đồng vẫn có hiệu lực.'
          : 'Nêu rõ lý do để người thuê có thể điều chỉnh và gửi yêu cầu mới. Hợp đồng vẫn có hiệu lực.',
      ),
    );
  }
  if (
    (owner || staff) &&
    m?.status === 'Approved' &&
    m.pendingReason !== 'personal_termination_scheduled'
  )
    result.push(
      action('move-out/schedule', 'Đặt lịch kiểm tra', [
        { name: 'scheduledAt', label: 'Lịch kiểm tra (giờ Việt Nam)', type: 'schedule' },
      ]),
    );
  // Staff records move-out observations through its started /work-orders task:
  // four independently persisted sections, private images, confirmed Final
  // meter readings and explicit submission. Do not offer the obsolete generic
  // contract form that bypasses the optimized checklist.
  if (
    owner &&
    m &&
    !m.isForced &&
    ['Inspected', 'PendingSettlement', 'Settled', 'Completed'].includes(m.status)
  )
    result.push(
      action(
        'move-out/settlement',
        'Ghi nhận xem xét quyết toán',
        [
          {
            name: 'decision',
            label: 'Quyết định và căn cứ của Owner',
            type: 'multiline',
            max: 2000,
          },
        ],
        'Lưu quyết định vào lịch sử. Chỉ đánh dấu đã quyết toán khi máy chủ đối chiếu đầy đủ nghĩa vụ, cọc và giao dịch thực tế.',
      ),
    );
  if (
    owner &&
    active &&
    m &&
    !m.isForced &&
    ['Inspected', 'PendingSettlement', 'Settled'].includes(m.status) &&
    (m.ownerConfirmedInspection || m.status === 'Settled')
  )
    result.push(
      action(
        'move-out/complete',
        'Hoàn tất trả phòng',
        [{ name: 'actualEndDate', label: 'Ngày kết thúc thực tế', type: 'date' }],
        'Hoàn tất trả phòng dựa trên kết quả kiểm tra thực tế đã xác minh. Nợ, cọc và hoàn tiền tiếp tục được theo dõi riêng. Ngày kết thúc phải trùng ngày kiểm tra.',
      ),
    );
  return result;
}
export function earlyTerminationDate(
  value: string,
  contract: Pick<ContractView, 'startDate' | 'endDate'>,
): string {
  const date = dateOnly(/^\d{2}-\d{2}-\d{4}$/.test(value) ? value.replaceAll('-', '/') : value);
  const minimum = new Date(businessToday() + 'T00:00:00Z');
  minimum.setUTCDate(minimum.getUTCDate() + 30);
  if (date < minimum.toISOString().slice(0, 10))
    throw new UserFeedbackError(
      'Ngày chấm dứt hợp đồng phải cách ngày gửi yêu cầu ít nhất 30 ngày.',
    );
  if (date < contract.startDate)
    throw new UserFeedbackError('Ngày trả phòng phải từ ngày bắt đầu hợp đồng.');
  if (date >= contract.endDate)
    throw new UserFeedbackError('Yêu cầu trước hạn cần ngày trả phòng trước ngày hết hạn.');
  return date;
}

export function holdingConversionPeriod(values: Record<string, string>) {
  const startDate = dateOnly(values.startDate ?? '');
  const endDate = dateOnly(values.endDate ?? '');
  if (endDate <= startDate)
    throw new UserFeedbackError('Ngày kết thúc thuê phải sau ngày bắt đầu.');
  return { startDate, endDate };
}

export function actionPayload(
  a: ContractAction,
  values: Record<string, string>,
  c: ContractView,
): Record<string, unknown> | undefined {
  if (a.operation === 'signing' && c.isDevelopmentDemo)
    return { certificateId: '00000000-0000-0000-0000-000000000000' };
  if (a.operation === 'holding-conversion') {
    const period = holdingConversionPeriod(values);
    const rentPaymentPeriods = Number(values.rentPaymentPeriods ?? '1');
    if (!Number.isSafeInteger(rentPaymentPeriods) || rentPaymentPeriods < 1)
      throw new UserFeedbackError('Chọn số kỳ tiền thuê nguyên trong giới hạn hợp đồng.');
    return { ...period, rentPaymentPeriods, requireInitialPayment: true };
  }
  if (!a.fields.length) return undefined;
  const body: Record<string, unknown> = {};
  for (const f of a.fields) {
    const value = values[f.name] ?? '';
    body[f.name] =
      f.type === 'date'
        ? a.operation === 'termination-requests' && f.name === 'proposedDate'
          ? earlyTerminationDate(value, c)
          : dateOnly(value)
        : f.type === 'money'
          ? vnd(value, true)
          : f.type === 'schedule'
            ? localSchedule(value)
            : f.name.endsWith('Id')
              ? guid(value)
              : required(value, f.max ?? 200);
  }
  if (a.operation === 'renewals' && String(body.endDate) <= c.endDate)
    throw new UserFeedbackError('Ngày hết hạn mới phải sau ngày hết hạn hiện tại.');
  if (a.operation === 'holding-cancellation') {
    if (!['0', '1'].includes(values.cause) || values.humanConfirmed !== 'true')
      throw new UserFeedbackError(
        'Chọn nguyên nhân hủy và xác nhận đã đối chiếu trách nhiệm về cọc.',
      );
    body.cause = Number(values.cause);
    body.humanConfirmed = true;
  }
  if (a.operation === 'expiry-move-out') {
    if (String(body.proposedDate) < businessToday())
      throw new UserFeedbackError('Ngày trả phòng không được trong quá khứ.');
  }
  if (['owner-move-out', 'forced-move-out'].includes(a.operation)) {
    body.proposedDate = businessToday();
  }
  return body;
}
function draftCore(
  values: Record<string, string>,
  residentIds: string[],
  tenantUserId: string | null = guid(values.tenantUserId ?? ''),
) {
  const startDate = dateOnly(values.startDate ?? ''),
    endDate = dateOnly(values.endDate ?? '');
  if (endDate <= startDate) throw new UserFeedbackError('Ngày hết hạn phải sau ngày bắt đầu.');
  if (
    !residentIds.length ||
    residentIds.length > 50 ||
    !residentIds.includes(values.representativeResidentId)
  )
    throw new UserFeedbackError('Chọn người ở và một người đại diện trong danh sách.');
  return {
    roomId: guid(values.roomId ?? ''),
    ownerSignerId: guid(values.ownerSignerId ?? ''),
    tenantUserId,
    representativeResidentId: guid(values.representativeResidentId),
    residentIds: residentIds.map(guid),
    startDate,
    endDate,
    terms: required(values.terms ?? '', 12000),
  };
}
export function draftPayload(values: Record<string, string>, residentIds: string[]) {
  const rentPaymentPeriods = Number(values.rentPaymentPeriods ?? '1');
  if (!Number.isSafeInteger(rentPaymentPeriods) || rentPaymentPeriods < 1)
    throw new UserFeedbackError('Chọn số kỳ tiền thuê nguyên từ 1 đến giới hạn hợp đồng.');
  return {
    ...draftCore(values, residentIds),
    monthlyRent: vnd(values.monthlyRent ?? '', true),
    requiredDeposit: vnd(values.requiredDeposit ?? ''),
    holdingContractId: values.holdingContractId ? guid(values.holdingContractId) : null,
    rentPaymentPeriods,
  };
}
export function holdingDraftPayload(values: Record<string, string>, residentIds: string[]) {
  const capacity = Number(values.reservedCapacity || residentIds.length);
  const expires = new Date((values.expiresAt ?? '') + ':00+07:00');
  if (
    !Number.isInteger(capacity) ||
    capacity < residentIds.length ||
    capacity > 32767 ||
    !Number.isFinite(expires.getTime())
  )
    throw new UserFeedbackError('Kiểm tra số người giữ chỗ và thời điểm hết hạn.');
  return {
    ...draftCore(values, residentIds, values.tenantUserId ? guid(values.tenantUserId) : null),
    holdingDeposit: vnd(values.requiredDeposit ?? ''),
    expiresAt: expires.toISOString(),
    reservedCapacity: capacity,
  };
}
// Retain the same key after an ambiguous response. Forget only once the server confirms success.
export function mutationKeys(newKey: () => string) {
  const keys = new Map<string, string>();
  const fingerprint = (scope: string, body: unknown) => JSON.stringify([scope, body]);
  return {
    get(scope: string, body: unknown) {
      const f = fingerprint(scope, body);
      let k = keys.get(f);
      if (!k) {
        k = newKey();
        keys.set(f, k);
      }
      return k;
    },
    confirmed(scope: string, body: unknown) {
      keys.delete(fingerprint(scope, body));
    },
  };
}
