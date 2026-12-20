// IncidentContracts.cs: read enums are names; write enums use numeric values.
import { formatContractMoney } from '../../../../../packages/client-core/src/contracts';
export function formatIncidentMoney(value: number | null | undefined) {
  if (value == null) return 'Chưa có';
  return Number.isSafeInteger(value) && value >= 0
    ? formatContractMoney(String(value))
    : 'Cần đối chiếu số tiền trên chứng từ.';
}
export interface Incident {
  id: string;
  code: string;
  locationId: string;
  roomId: string | null;
  assetId: string | null;
  commonArea: string | null;
  description: string;
  severity: string;
  status: string;
  type: string | null;
  category: string | null;
  acknowledgedAt: string | null;
  resolutionNote: string | null;
  emergencyResponseStatus?:
    | 'AwaitingAcknowledgement'
    | 'Responding'
    | 'PendingOwnerConfirmation'
    | 'Contained'
    | 'ReworkRequired'
    | null;
  emergencyResponseResult?: string | null;
  emergencySafetyStatus?: 'Safe' | 'TemporarilyContained' | 'Uncontrolled' | null;
  emergencyRemainingRisk?: string | null;
  emergencyRepairRequired?: boolean | null;
  emergencyResponseSubmittedAt?: string | null;
  emergencyResponseDecision?: 'ConfirmAndClose' | 'ConfirmAndRepair' | 'RequireRework' | null;
  emergencyResponseDecisionNote?: string | null;
  version: number;
  staffAvailable: boolean | null;
  escalationEnabled: boolean;
  createdAt: string;
  incidentOccurredAt?: string | null;
  locationName?: string | null;
  roomNumber?: string | null;
  assetName?: string | null;
  openWorkOrderStatus?: string | null;
  assignedStaffName?: string | null;
}
export interface WorkOrder {
  id: string;
  incidentId: string | null;
  source?: 'Incident' | 'Proactive';
  description?: string;
  commonArea?: string | null;
  usesMaterials?: boolean;
  fastRepairPolicyVersion?: number | null;
  fastRepairCategory?: string | null;
  assetProposalPending?: boolean;
  proposedAssetId?: string | null;
  proposedAssetName?: string | null;
  proposedAssetCategory?: string | null;
  proposedAssetCondition?: string | null;
  locationName?: string | null;
  roomNumber?: string | null;
  assetName?: string | null;
  assignedStaffName?: string | null;
  locationId: string;
  roomId: string | null;
  assetId: string | null;
  assignedStaffId: string;
  expectedOutcome: string;
  targetCompletionAt: string;
  isOverdue: boolean;
  status: string;
  inspectionResult: string | null;
  proposedSolution: string | null;
  estimatedMinutes: number | null;
  estimatedCompletionAt?: string | null;
  effectiveCostLimit?: number | null;
  costAdjustments?: Array<{
    id: string;
    previousCost: number;
    requestedCost: number;
    reason: string;
    requestedAt: string;
    status: 'Pending' | 'Approved' | 'Rejected' | 'Cancelled';
    decidedAt?: string | null;
    decisionReason?: string | null;
  }> | null;
  estimatedCost: number | null;
  vendor: string | null;
  proposalVersion: number;
  planApproved: boolean;
  canStart: boolean;
  approvedById: string | null;
  approvedAt: string | null;
  result: string | null;
  actualCost: number | null;
  completionActivityId?: string | null;
  completionSubmittedAt?: string | null;
  costVarianceReason?: string | null;
  assetConditionAfter?: string | null;
  assetStatusAfter?: string | null;
  verifiedById: string | null;
  verifiedAt: string | null;
  version: number;
  assignmentMode?: 'ProposalRequired' | 'DirectExecution';
  directCostLimit?: number | null;
  closureKind?: 'Cancelled' | 'Revoked' | null;
}
export interface IncidentEvidence {
  id: string;
  kind: string;
  workOrderId: string | null;
  activityId: string | null;
  contentType?: string;
  length: number;
}
export interface IncidentNotification {
  id: string;
  incidentId: string | null;
  workOrderId: string | null;
  event: string;
  highPriority: boolean;
  createdAt: string;
  readAt: string | null;
  deliveryState: string;
}
export const incidentStatuses: Record<string, string> = {
  Submitted: 'Mới báo cáo',
  InProgress: 'Đang xử lý',
  Resolved: 'Đã giải quyết',
  Rejected: 'Đã từ chối',
  Duplicate: 'Trùng báo cáo',
  Cancelled: 'Đã hủy',
};
export const workStatuses: Record<string, string> = {
  Assigned: 'Đã giao',
  PendingApproval: 'Chờ duyệt phương án',
  InProgress: 'Đang sửa chữa',
  PendingVerification: 'Chờ xác minh',
  Verified: 'Đã xác minh',
  Cancelled: 'Đã hủy',
};
export const statusText = (value: string) =>
  ({ ...incidentStatuses, ...workStatuses })[value] ?? value;
export const workStatusText = (work: WorkOrder) =>
  work.closureKind === 'Revoked' ? 'Đã thu hồi' : statusText(work.status);
