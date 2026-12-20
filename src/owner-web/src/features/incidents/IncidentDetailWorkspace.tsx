import { useState, type MouseEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useInRouterContext } from 'react-router';
import { Building2, CalendarDays, MapPinned, UserRound } from 'lucide-react';
import {
  Alert,
  Box,
  Button,
  Chip,
  Divider,
  Menu,
  MenuItem,
  Paper,
  Stack,
  Tab,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import {
  ArrowBackRounded,
  ArrowForwardRounded,
  CheckCircleRounded,
  KeyboardArrowDownRounded,
  RefreshRounded,
} from '@mui/icons-material';
import { ValidatedInput } from '../../components/common/ValidatedForm';
import { LocalSamplePhotoButton } from '../../components/common/LocalSamplePhotoButton';
import { UserFeedbackError } from '../../../../../packages/client-core/src/api';
import { mutationKeys } from '../../../../../packages/client-core/src/contracts';
import { formatInstant } from '../../../../../packages/client-core/src/localization';
import { PrivateEvidenceViewer } from '../../components/common/PrivateEvidenceViewer';
import { IncidentActivityTimeline, type IncidentActivity } from './IncidentActivityTimeline';
import { OwnerFeedback, OwnerPagination, OwnerTable } from '../../components/common/OwnerWorkspace';
import { useOwnerAction, useOwnerQuery, type OwnerPage } from '../../hooks/useOwnerWorkspace';
import { type Staff } from '../staff/staffContracts';
import { IncidentCommandDialog, type IncidentCommand } from './IncidentCommandDialog';
import { WorkOrderDetailWorkspace } from './WorkOrderDetailWorkspace';
import { operationalTabs } from '../tasks/components/operationalDetailLayout';
import {
  formatIncidentMoney,
  incidentStatuses,
  statusText,
  workStatusText,
  type Incident,
  type IncidentEvidence,
  type WorkOrder,
} from './incidentContracts';

const incidentRoot = '/api/v1/incidents';
const workRoot = '/api/v1/work-orders';
const reasonFields: IncidentCommand['fields'] = [{ name: 'reason', label: 'Lý do quyết định' }];
const emergencyReworkReasonFields: IncidentCommand['fields'] = [
  { name: 'reason', label: 'Lý do yêu cầu ứng phó lại', maxLength: 2000 },
];
const directAssetFields: IncidentCommand['fields'] = [
  {
    name: 'assetStatus',
    label: 'Quyết định đối với tài sản',
    type: 'asset',
    options: [
      { id: '0', label: 'Sửa chữa (bao gồm thay thế)' },
      { id: '3', label: 'Loại bỏ' },
    ],
  },
  { name: 'assetCondition', label: 'Tình trạng tài sản sau xử lý' },
];
const tabs = [
  { key: 'overview', label: 'Tổng quan' },
  { key: 'repair', label: 'Sửa chữa & xử lý' },
  { key: 'cost', label: 'Chi phí' },
  { key: 'progress', label: 'Tiến độ' },
] as const;
type DetailTab = (typeof tabs)[number]['key'];
type EmergencyAction = {
  id: string;
  activityId: string;
  requestedCost: number | null;
  costApproved: boolean | null;
};
type IncidentExpense = {
  id: string;
  category: string;
  amount: number;
  expenseDate: string;
};
type WorkspaceAction = {
  key: string;
  label: string;
  perform: () => void;
  disabled?: boolean;
  reason?: string;
  destructive?: boolean;
};

const historyLabels: Record<string, string> = {
  submitted: 'Đã gửi báo cáo',
  reviewed: 'Đã tiếp nhận báo cáo',
  assigned: 'Đã giao nhân viên xử lý',
  acknowledged: 'Nhân viên đã tiếp nhận',
  emergency_action: 'Đã ghi nhận ứng phó khẩn cấp',
  emergency_response_submitted: 'Staff đã gửi kết quả ứng phó',
  emergency_response_rework: 'Owner yêu cầu ứng phó lại',
  emergency_response_confirmed_repair: 'Owner xác nhận kiểm soát và chuyển sửa chữa',
  emergency_response_confirmed_close: 'Owner xác nhận kiểm soát và đóng sự cố',
  emergency_cost_decided: 'Đã quyết định chi phí khẩn cấp',
  rejected: 'Đã từ chối báo cáo',
  duplicate: 'Đã đánh dấu báo cáo trùng',
  cancelled: 'Đã hủy sự cố',
  resolved: 'Đã xác nhận giải quyết',
  direct_completed: 'Owner đã hoàn tất xử lý trực tiếp',
  proposal_submitted: 'Nhân viên đã gửi phương án',
  plan_approved: 'Đã duyệt phương án',
  plan_rejected: 'Yêu cầu điều chỉnh phương án',
  start: 'Đã bắt đầu sửa chữa',
  progress: 'Đã cập nhật tiến độ',
  blocker: 'Đã ghi nhận vướng mắc',
  submit: 'Đã gửi yêu cầu nghiệm thu',
  verified: 'Đã xác minh hoàn tất',
  rework: 'Yêu cầu làm lại',
  reassigned: 'Đã đổi nhân viên phụ trách',
  work_order_cancelled: 'Đã hủy lệnh sửa chữa',
  work_order_revoked: 'Owner đã thu hồi công việc',
  direct_execution_fallback: 'Chuyển sang lập phương án',
  fast_repair_started: 'Đã bắt đầu sửa nhanh',
  fast_repair_blocked: 'Sửa nhanh không đủ điều kiện',
  asset_proposed: 'Đã đề xuất liên kết tài sản',
  asset_confirmed: 'Đã xác nhận tài sản',
  asset_rejected: 'Đã từ chối liên kết tài sản',
};

function workflow(incident: Incident, orders: WorkOrder[], totalOrders?: number) {
  const closed = ['Rejected', 'Duplicate', 'Cancelled'].includes(incident.status);
  if (closed) {
    return {
      steps: ['Đã báo cáo', 'Owner quyết định', statusText(incident.status)],
      reached: 2,
      stopped: true,
    };
  }
  if (totalOrders === 0 && ['InProgress', 'Resolved'].includes(incident.status)) {
    return {
      steps: ['Đã báo cáo', 'Quyết định xử lý', 'Đã giải quyết'],
      reached: incident.status === 'Resolved' ? 3 : 1,
      stopped: false,
    };
  }
  const current = orders.find((order) => !['Verified', 'Cancelled'].includes(order.status));
  const currentStatus = current?.status ?? incident.openWorkOrderStatus;
  let reached = 1;
  if (incident.status === 'InProgress') reached = 2;
  if (
    currentStatus === 'InProgress' ||
    (currentStatus === 'PendingApproval' && current?.planApproved)
  )
    reached = 3;
  if (
    currentStatus === 'PendingVerification' ||
    (incident.status === 'InProgress' &&
      orders.some((order) => order.status === 'Verified') &&
      !currentStatus)
  )
    reached = 4;
  if (incident.status === 'Resolved') reached = 6;
  return {
    steps: [
      'Đã báo cáo',
      'Giao xử lý',
      'Phương án / sửa nhanh',
      'Thực hiện',
      'Nghiệm thu',
      'Đã giải quyết',
    ],
    reached,
    stopped: false,
  };
}

function WorkflowStrip({
  incident,
  orders,
  totalOrders,
}: {
  incident: Incident;
  orders: WorkOrder[];
  totalOrders?: number;
}) {
  const state = workflow(incident, orders, totalOrders);
  return (
    <Box aria-label="Tiến trình xử lý sự cố" sx={{ minWidth: 0, pb: 0.5 }}>
      <Stack spacing={0.75} direction={{ xs: 'column', md: 'row' }}>
        {state.steps.map((step, index) => {
          const complete = index < state.reached;
          const current = !state.stopped && index === state.reached;
          const isStop = state.stopped && index === state.steps.length - 1;
          const green = complete && !isStop;
          return (
            <Box
              key={step}
              aria-current={current ? 'step' : undefined}
              data-step-state={
                green ? 'completed' : current ? 'current' : isStop ? 'stopped' : 'pending'
              }
              sx={{
                minWidth: 0,
                flex: 1,
                py: 1.15,
                px: 1,
                borderRadius: 1.5,
                border: '1px solid',
                borderColor: green || current ? 'success.main' : 'divider',
                bgcolor: green || current ? '#eaf6ee' : 'background.paper',
                color: green || current ? 'success.dark' : 'text.secondary',
              }}
            >
              <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center' }}>
                {green ? (
                  <CheckCircleRounded color="success" sx={{ fontSize: 19, flexShrink: 0 }} />
                ) : (
                  <Box
                    sx={{
                      display: 'grid',
                      placeItems: 'center',
                      width: 20,
                      height: 20,
                      flexShrink: 0,
                      fontSize: 12,
                      fontWeight: 700,
                      border: '1px solid',
                      borderColor: current ? 'success.main' : 'divider',
                      borderRadius: '50%',
                      color: current ? 'success.dark' : 'text.secondary',
                    }}
                  >
                    {index + 1}
                  </Box>
                )}
                <Stack spacing={0.25} sx={{ minWidth: 0 }}>
                  <Typography
                    variant="body2"
                    sx={{ fontWeight: complete || current ? 700 : 500, lineHeight: 1.3 }}
                  >
                    {step}
                  </Typography>
                  <Typography variant="caption" color="inherit">
                    {green
                      ? 'Hoàn thành'
                      : current
                        ? 'Hiện tại'
                        : isStop
                          ? 'Đã đóng'
                          : 'Chưa đến bước'}
                  </Typography>
                </Stack>
              </Stack>
            </Box>
          );
        })}
      </Stack>
      {state.stopped && (
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.75 }}>
          Hồ sơ kết thúc tại quyết định của Owner; các bước sửa chữa và nghiệm thu không diễn ra.
        </Typography>
      )}
    </Box>
  );
}

function SectionHeading({ title, detail }: { title: string; detail?: string }) {
  return (
    <Stack spacing={0.25}>
      <Typography variant="subtitle1" sx={{ fontWeight: 750 }}>
        {title}
      </Typography>
      {detail && (
        <Typography variant="body2" color="text.secondary">
          {detail}
        </Typography>
      )}
    </Stack>
  );
}

function ReadValue({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <Box sx={{ minWidth: 0 }}>
      <Typography variant="caption" color="text.secondary">
        {label}
      </Typography>
      <Typography sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{children}</Typography>
    </Box>
  );
}

export function IncidentDetailWorkspace({
  ...props
}: {
  id: string;
  initialWorkOrderId?: string;
  onBack?: () => void;
  mode?: 'report';
  onOpenWorkOrder?: (id: string) => void;
  inDialog?: boolean;
}) {
  return (
    <IncidentDetailBody
      key={props.id + ':' + (props.initialWorkOrderId ?? '') + ':' + (props.mode ?? '')}
      {...props}
    />
  );
}

function IncidentDetailBody({
  id,
  initialWorkOrderId,
  onBack,
  mode,
  onOpenWorkOrder,
  inDialog = false,
}: {
  id: string;
  initialWorkOrderId?: string;
  onBack?: () => void;
  mode?: 'report';
  onOpenWorkOrder?: (id: string) => void;
  inDialog?: boolean;
}) {
  const reportMode = mode === 'report';
  const [tab, setTab] = useState<DetailTab>(initialWorkOrderId ? 'repair' : 'overview');
  const [historyPage, setHistoryPage] = useState(1);
  const [workPage, setWorkPage] = useState(1);
  const [workChoice, setSelectedWork] = useState<string | undefined>(initialWorkOrderId);
  const [command, setCommand] = useState<IncidentCommand | null>(null);
  const [showCosts, setShowCosts] = useState(false);
  // Nút "Quyết định chi phí ứng phó" mở phần chi phí ở cuối trang: cuộn tới đó để Owner thấy ngay.
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null);
  const cache = useQueryClient();

  const detail = useOwnerQuery<Incident>(['incident', id], `${incidentRoot}/${id}`);
  const incident = detail.data;
  const works = useOwnerQuery<OwnerPage<WorkOrder>>(
    ['incident-works', id, workPage],
    `${workRoot}?incidentId=${id}&page=${workPage}&pageSize=20`,
  );
  const openWork = works.data?.items.find(
    (work) => !['Verified', 'Cancelled'].includes(work.status),
  );
  const selectedWork =
    workChoice ?? (reportMode ? '' : (openWork?.id ?? works.data?.items[0]?.id ?? ''));
  const embeddedWork = !reportMode || !onOpenWorkOrder;
  const activeCosts = tab === 'cost' || (reportMode && tab === 'overview' && showCosts);
  const activeEvidence = tab === 'progress';
  const visibleTabs = reportMode
    ? ([
        { key: 'overview', label: 'Nội dung báo cáo' },
        { key: 'repair', label: 'Công việc liên quan' },
        { key: 'progress', label: 'Tiến độ' },
      ] as const)
    : tabs;
  const selectedWorkRecord = works.data?.items.find((work) => work.id === selectedWork);
  const editable =
    !!incident &&
    !detail.isFetching &&
    !detail.error &&
    ['Submitted', 'InProgress'].includes(incident.status);
  const managedEmergency = incident?.severity === 'Emergency' && !!incident.emergencyResponseStatus;
  const emergencyResponsePending = incident?.emergencyResponseStatus === 'PendingOwnerConfirmation';
  const emergencyRepairAuthorized =
    incident?.emergencyResponseStatus === 'Contained' &&
    incident.emergencyResponseDecision === 'ConfirmAndRepair';
  const canConfirmNoOpenWork =
    !!works.data &&
    !works.isFetching &&
    !works.error &&
    !openWork &&
    !incident?.openWorkOrderStatus &&
    works.data.totalCount <= works.data.items.length;
  const needStaff = editable && canConfirmNoOpenWork;
  const evidenceEnabled =
    activeEvidence ||
    (editable && (canConfirmNoOpenWork || incident?.severity === 'Emergency')) ||
    (activeCosts && incident?.severity === 'Emergency');
  const history = useOwnerQuery<OwnerPage<IncidentActivity>>(
    ['incident-history', id, historyPage],
    `${incidentRoot}/${id}/history?page=${historyPage}&pageSize=20`,
    tab === 'progress' || (activeCosts && incident?.severity === 'Emergency'),
  );
  const evidence = useOwnerQuery<IncidentEvidence[]>(
    ['incident-evidence', id],
    `${incidentRoot}/${id}/evidence`,
    evidenceEnabled,
  );
  // The incident detail owns only report-level evidence. Completion/progress photos
  // stay on their Work Order, while the original Report photos are shown in overview.
  const reportEvidence = evidence.data?.filter(
    (item) => !item.workOrderId && item.kind !== 'Report',
  );
  const emergencyResponseEvidence = evidence.data?.filter(
    (item) => item.kind === 'EmergencyResponse' && !item.workOrderId,
  );
  const emergency = useOwnerQuery<EmergencyAction[]>(
    ['incident-emergency', id],
    `${incidentRoot}/${id}/emergency-actions`,
    incident?.severity === 'Emergency' && (editable || activeCosts),
  );
  const expenses = useOwnerQuery<IncidentExpense[]>(
    ['incident-expenses', id],
    `${incidentRoot}/${id}/expenses`,
    activeCosts,
  );
  const assignments = useOwnerQuery<{ staffId: string | null; available: boolean }>(
    ['incident-responsibility', incident?.locationId],
    `/api/v1/work-orders/assignment?locationId=${incident?.locationId}`,
    needStaff,
  );
  const action = useOwnerAction();
  const resolvedAsset = useOwnerQuery<{ status: string | number }>(
    ['incident-resolved-asset', incident?.assetId],
    `/api/v1/assets/${incident?.assetId}`,
    incident?.status === 'Resolved' && !!incident.assetId,
  );
  const currentStaff = assignments.data?.staffId ?? undefined;
  const responsibleStaff = openWork?.assignedStaffId ?? currentStaff;
  const pendingEmergencyCost =
    incident?.severity === 'Emergency' &&
    emergency.data?.some((entry) => entry.requestedCost != null && entry.costApproved == null);
  const canCloseAfterEmergencyRepair =
    managedEmergency &&
    emergencyRepairAuthorized &&
    incident?.emergencySafetyStatus === 'Safe' &&
    !works.isFetching &&
    (works.data?.totalCount ?? 0) > 0 &&
    !openWork;

  function open(
    operation: string,
    title: string,
    fields: IncidentCommand['fields'],
    extra?: Record<string, unknown>,
    onSaved?: () => void,
  ) {
    if (!incident) return;
    setMenuAnchor(null);
    setCommand({
      title,
      path: `${incidentRoot}/${id}/${operation}`,
      version: incident.version,
      fields,
      extra,
      initialValues:
        operation === 'work-orders'
          ? {
              assignmentMode: 'ProposalRequired',
              directCostLimit: '0',
              description: incident.description,
            }
          : undefined,
      directEvidence:
        operation === 'direct-completion'
          ? {
              incidentId: id,
              existingIds:
                evidence.data
                  ?.filter((image) => image.kind === 'Direct' && !image.activityId)
                  .map((image) => image.id) ?? [],
            }
          : undefined,
      source:
        reportMode && operation === 'work-orders' ? (
          <>
            <IncidentReportSource incident={incident} />
            {operation === 'work-orders' && (
              <Typography variant="body2" color="text.secondary">
                Tự động giao cho nhân viên đang phụ trách cơ sở.
              </Typography>
            )}
          </>
        ) : undefined,
      onSaved:
        onSaved ?? (reportMode && operation === 'work-orders' ? () => setTab('repair') : undefined),
    });
  }

  function openRepair(workId?: string) {
    setMenuAnchor(null);
    if (reportMode && workId && onOpenWorkOrder) {
      onOpenWorkOrder(workId);
      return;
    }
    setTab('repair');
    if (workId) setSelectedWork(workId);
  }

  const commands: WorkspaceAction[] = [];
  if (incident && editable) {
    if (
      (!managedEmergency || emergencyRepairAuthorized) &&
      (canConfirmNoOpenWork || (!openWork && !works.isFetching))
    ) {
      const staffUnavailable = !!assignments.error;
      const staffLoading = assignments.isFetching || !assignments.data;
      commands.push({
        key: 'assign',
        label: 'Giao nhân viên xử lý',
        perform: () =>
          open('work-orders', 'Giao lệnh sửa chữa', [
            { name: 'description', label: 'Nội dung công việc' },
            { name: 'expectedOutcome', label: 'Kết quả cần đạt' },
            { name: 'targetCompletionAt', label: 'Hạn hoàn thành (giờ Việt Nam)', type: 'instant' },
            {
              name: 'assignmentMode',
              label: 'Cách giao việc',
              type: 'select',
              options: [
                { id: 'ProposalRequired', label: 'Khảo sát và đề xuất phương án' },
                { id: 'DirectExecution', label: 'Thực hiện trực tiếp' },
              ],
            },
            {
              name: 'directCostLimit',
              label: 'Hạn mức chi phí được duyệt (VND)',
              type: 'money',
              visibleWhen: { field: 'assignmentMode', value: 'DirectExecution' },
            },
          ]),
        disabled:
          !canConfirmNoOpenWork || staffLoading || staffUnavailable || !assignments.data?.available,
        reason: !canConfirmNoOpenWork
          ? 'Chưa xác nhận được tất cả lệnh sửa chữa của sự cố.'
          : staffUnavailable
            ? 'Không tải được dữ liệu phân công. Hãy tải lại để kiểm tra nhân viên hợp lệ.'
            : staffLoading
              ? 'Đang kiểm tra nhân viên được phân công.'
              : !assignments.data?.available
                ? 'Cơ sở cần có đúng một nhân viên đang hoạt động và có phân công hợp lệ.'
                : undefined,
      });
      {
        if (!managedEmergency) {
          commands.push({
            key: 'direct',
            label: 'Owner xử lý trực tiếp',
            perform: () =>
              open('direct-completion', 'Xác nhận Owner xử lý trực tiếp', [
                { name: 'actualCost', label: 'Chi phí thực tế (VND)', type: 'money' },
                { name: 'result', label: 'Kết quả xử lý' },
                ...(incident.assetId ? directAssetFields : []),
              ]),
            disabled:
              !canConfirmNoOpenWork || evidence.isFetching || !evidence.data || !!evidence.error,
            reason: !canConfirmNoOpenWork
              ? 'Còn lệnh sửa chữa hoặc danh sách lệnh chưa được xác nhận.'
              : 'Cần tải bằng chứng hiện có trước khi xác nhận xử lý trực tiếp.',
          });
        }
      }
    }
    if (incident.severity === 'Emergency') {
      commands.push({
        key: 'emergency',
        label: 'Ghi nhận ứng phó Owner',
        perform: () =>
          open(
            'emergency-actions',
            'Ghi nhận ứng phó của Owner',
            [
              { name: 'note', label: 'Biện pháp an toàn đã thực hiện và khó khăn còn gặp phải' },
              {
                name: 'requestedCost',
                label: 'Chi phí cần quyết định (VND)',
                type: 'money',
                optional: true,
              },
            ],
            {
              evidenceIds:
                evidence.data
                  ?.filter((image) => image.kind === 'EmergencyAction' && !image.activityId)
                  .map((image) => image.id) ?? [],
            },
          ),
        disabled: evidence.isFetching || !evidence.data || !!evidence.error,
        reason: 'Đang tải ảnh ứng phó để bảo toàn danh sách bằng chứng.',
      });
    }
    if (canCloseAfterEmergencyRepair) {
      commands.push({
        key: 'emergency-close-after-repair',
        label: 'Đóng sự cố sau khi dừng sửa chữa',
        perform: () => open('resolve', 'Đóng sự cố sau khi dừng lệnh sửa chữa', reasonFields),
        disabled: !!pendingEmergencyCost,
        reason: pendingEmergencyCost
          ? 'Cần quyết định toàn bộ chi phí ứng phó trước khi đóng sự cố.'
          : undefined,
      });
    }
    if (emergencyResponsePending) {
      const canCloseEmergency =
        incident.emergencySafetyStatus === 'Safe' &&
        incident.emergencyRepairRequired !== true &&
        !pendingEmergencyCost;
      const canConfirmRepair = incident.emergencySafetyStatus !== 'Uncontrolled';
      commands.push(
        {
          key: 'emergency-confirm-close',
          label: 'Xác nhận an toàn và đóng sự cố',
          perform: () =>
            open('emergency-response/decision', 'Xác nhận ứng phó và đóng sự cố', reasonFields, {
              decision: 'ConfirmAndClose',
            }),
          disabled: !canCloseEmergency,
          reason: pendingEmergencyCost
            ? 'Cần quyết định toàn bộ chi phí ứng phó trước khi đóng sự cố.'
            : incident.emergencySafetyStatus !== 'Safe'
              ? 'Chỉ được đóng khi Staff xác nhận khu vực đã an toàn hoàn toàn.'
              : incident.emergencyRepairRequired
                ? 'Staff đã ghi nhận cần sửa chữa tiếp; hãy xác nhận và tạo lệnh sửa chữa.'
                : undefined,
        },
        {
          key: 'emergency-confirm-repair',
          label: 'Xác nhận kiểm soát và tạo lệnh sửa chữa',
          perform: () =>
            open(
              'emergency-response/decision',
              'Xác nhận ứng phó và chuyển sửa chữa',
              reasonFields,
              { decision: 'ConfirmAndRepair' },
            ),
          disabled: !canConfirmRepair,
          reason: 'Chưa thể chuyển sửa chữa khi Staff xác nhận nguy cơ vẫn chưa được kiểm soát.',
        },
        {
          key: 'emergency-rework',
          label: 'Yêu cầu Staff ứng phó lại',
          perform: () =>
            open(
              'emergency-response/decision',
              'Yêu cầu ứng phó khẩn cấp bổ sung',
              emergencyReworkReasonFields,
              {
                decision: 'RequireRework',
              },
            ),
        },
      );
    }
    if (
      incident.status === 'Submitted' &&
      (!managedEmergency || incident.emergencyResponseStatus === 'AwaitingAcknowledgement')
    ) {
      commands.push(
        {
          key: 'reject',
          label: 'Từ chối báo cáo',
          perform: () => open('reject', 'Từ chối báo cáo', reasonFields),
          destructive: true,
        },
        {
          key: 'duplicate',
          label: 'Đánh dấu trùng báo cáo',
          perform: () =>
            open('duplicate', 'Đánh dấu trùng báo cáo', [
              ...reasonFields,
              {
                name: 'duplicateOfId',
                label: 'Sự cố gốc',
                type: 'incident',
                incidentScope: {
                  id: incident.id,
                  locationId: incident.locationId,
                  roomId: incident.roomId,
                  assetId: incident.assetId,
                },
              },
            ]),
        },
        {
          key: 'cancel',
          label: 'Hủy sự cố',
          perform: () => open('cancel', 'Hủy xử lý sự cố', reasonFields),
          destructive: true,
        },
        ...(!managedEmergency
          ? [
              {
                key: 'resolve',
                label: 'Đóng không cần sửa chữa',
                perform: () => open('resolve', 'Đóng sự cố không cần sửa chữa', reasonFields),
              },
            ]
          : []),
      );
    }
  }

  const assignCommand = commands.find((entry) => entry.key === 'assign');
  let primary: WorkspaceAction | undefined;
  if (editable && incident) {
    if (pendingEmergencyCost) {
      primary = {
        key: 'emergency-cost',
        label: 'Quyết định chi phí ứng phó',
        perform: () => {
          if (reportMode) {
            setTab('overview');
            setShowCosts(true);
          } else setTab('cost');
          window.setTimeout(
            () =>
              document
                .getElementById('incident-cost-section')
                ?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }),
            80,
          );
        },
      };
    } else if (emergencyResponsePending) {
      const preferred =
        incident.emergencySafetyStatus === 'Uncontrolled'
          ? 'emergency-rework'
          : incident.emergencySafetyStatus === 'Safe' && incident.emergencyRepairRequired !== true
            ? 'emergency-confirm-close'
            : 'emergency-confirm-repair';
      primary = commands.find((command) => command.key === preferred);
    } else if (openWork) {
      const workLabels: Record<string, string> = {
        Assigned: 'Xem lệnh đã giao',
        PendingApproval: 'Duyệt phương án sửa chữa',
        InProgress: 'Theo dõi tiến độ sửa chữa',
        PendingVerification: 'Nghiệm thu kết quả sửa chữa',
      };
      primary = {
        key: 'open-work',
        label: openWork.assetProposalPending
          ? 'Xem xét tài sản đề xuất'
          : openWork.status === 'PendingApproval' && openWork.planApproved
            ? 'Xem phương án đã duyệt'
            : workLabels[openWork.status] || 'Mở lệnh sửa chữa',
        perform: () => openRepair(openWork.id),
      };
    } else if (managedEmergency && !emergencyRepairAuthorized) {
      primary = undefined;
    } else if (canCloseAfterEmergencyRepair) {
      primary = commands.find((command) => command.key === 'emergency-close-after-repair');
    } else if (canConfirmNoOpenWork) {
      primary = commands.find((command) => command.key === 'assign');
    } else {
      primary = {
        key: 'browse-work',
        label: 'Kiểm tra danh sách lệnh sửa chữa',
        perform: () => openRepair(),
      };
    }
  }
  if (reportMode && incident && !pendingEmergencyCost) {
    const linkedWork = openWork ?? works.data?.items[0];
    if (linkedWork && (openWork || !editable)) {
      primary = {
        key: 'open-work',
        label: 'Xem công việc xử lý',
        perform: () => setTab('repair'),
      };
    } else if (editable && assignCommand) {
      primary = { ...assignCommand, label: 'Tạo công việc xử lý' };
    }
  }
  const secondary = commands.filter((command) => command.key !== primary?.key);
  const nextStep = !incident
    ? ''
    : !editable
      ? incident.status === 'Resolved'
        ? 'Sự cố đã được giải quyết. Bằng chứng, chi phí và quyết định được lưu trong hồ sơ.'
        : 'Hồ sơ đã kết thúc. Có thể xem bằng chứng và lịch sử quyết định.'
      : primary?.key === 'emergency-cost'
        ? 'Có yêu cầu chi phí ứng phó khẩn cấp đang chờ Owner quyết định.'
        : openWork?.assetProposalPending
          ? 'Có đề xuất liên kết tài sản cần Owner quyết định.'
          : openWork?.status === 'PendingApproval' && openWork.planApproved
            ? 'Phương án đã duyệt, đang chờ Staff bắt đầu sửa chữa.'
            : openWork?.status === 'PendingApproval'
              ? 'Phương án đang chờ Owner xem xét và quyết định.'
              : openWork?.status === 'PendingVerification'
                ? 'Staff đã gửi kết quả; Owner cần kiểm tra trước khi xác nhận.'
                : openWork?.status === 'Assigned'
                  ? 'Lệnh đã giao, đang chờ Staff kiểm tra và đề xuất.'
                  : openWork?.status === 'InProgress'
                    ? 'Staff đang thực hiện phương án được duyệt.'
                    : canConfirmNoOpenWork
                      ? 'Chọn người phụ trách hợp lệ hoặc xử lý trực tiếp tại cơ sở.'
                      : 'Mở danh sách lệnh để đối chiếu công việc còn đang xử lý.';

  return (
    <Stack spacing={2.25} sx={{ minWidth: 0, width: '100%' }}>
      <Stack
        direction={{ xs: 'column', sm: 'row' }}
        spacing={1.5}
        sx={{
          alignItems: { sm: 'flex-start' },
          justifyContent: 'space-between',
          pr: inDialog ? 5 : 0,
        }}
      >
        <Stack spacing={0.75} sx={{ minWidth: 0 }}>
          {onBack && (
            <Button
              startIcon={<ArrowBackRounded />}
              onClick={onBack}
              sx={{ alignSelf: 'flex-start', px: 0.5 }}
            >
              {reportMode ? 'Quay lại báo cáo sự cố' : 'Quay lại hàng đợi'}
            </Button>
          )}
          <Stack
            direction="row"
            spacing={1}
            useFlexGap
            sx={{ flexWrap: 'wrap', alignItems: 'center' }}
          >
            <Typography
              variant="h5"
              sx={{ fontWeight: 760, letterSpacing: '-0.02em', overflowWrap: 'anywhere' }}
            >
              {incident?.description || (reportMode ? 'Chi tiết báo cáo sự cố' : 'Chi tiết sự cố')}
            </Typography>
            {incident && (
              <Chip
                size="small"
                label={incidentStatuses[incident.status] ?? incident.status}
                color={
                  incident.status === 'Resolved'
                    ? 'success'
                    : incident.status === 'Submitted'
                      ? 'warning'
                      : incident.status === 'InProgress'
                        ? 'info'
                        : 'default'
                }
              />
            )}
            {incident && (
              <Chip
                size="small"
                variant="outlined"
                color={incident.severity === 'Emergency' ? 'error' : 'default'}
                label={incident.severity === 'Emergency' ? 'Khẩn cấp' : 'Thông thường'}
              />
            )}
          </Stack>
          {incident?.createdAt && !inDialog && (
            <Typography variant="body2" color="text.secondary">
              {incident.code ? `${incident.code} · ` : ''}Báo cáo lúc{' '}
              {formatInstant(incident.createdAt)}
            </Typography>
          )}
        </Stack>
        <Button
          variant="outlined"
          startIcon={<RefreshRounded />}
          disabled={detail.isFetching}
          onClick={() =>
            void Promise.all([
              detail.refetch(),
              works.refetch(),
              ...(selectedWork && tab !== 'overview'
                ? [
                    cache.refetchQueries({
                      type: 'active',
                      predicate: ({ queryKey }) =>
                        queryKey[0] === 'owner-workspace' &&
                        queryKey[3] === selectedWork &&
                        [
                          'work-order',
                          'work-order-activity',
                          'work-maintenance',
                          'work-evidence',
                          'maintenance-compensation',
                          'compensation-contracts',
                          'compensation-history',
                        ].includes(String(queryKey[2])),
                    }),
                  ]
                : []),
              ...(evidenceEnabled ? [evidence.refetch()] : []),
              ...(activeCosts ? [expenses.refetch()] : []),
              ...(incident?.severity === 'Emergency' && (editable || activeCosts)
                ? [emergency.refetch()]
                : []),
              ...(activeCosts && incident?.severity === 'Emergency' ? [history.refetch()] : []),
              ...(tab === 'progress' ? [history.refetch()] : []),
              ...(needStaff ? [assignments.refetch()] : []),
            ])
          }
        >
          Tải lại
        </Button>
      </Stack>
      <OwnerFeedback
        busy={detail.isFetching || action.busy}
        error={detail.error || action.error}
        notice={action.notice}
      />
      {incident && (
        <>
          {incident.status === 'Resolved' &&
            ['Retired', '3'].includes(String(resolvedAsset.data?.status)) && (
              <Alert severity="info">
                Tài sản hiện đã loại bỏ. Staff không cần xác nhận lại quyết định loại bỏ. Biên bản
                đã ký không thay đổi.
                <Button
                  size="small"
                  disabled={action.busy}
                  onClick={() =>
                    void action.run(
                      () =>
                        action.command(
                          `${incidentRoot}/${incident.id}/reconcile-withdrawal`,
                          'POST',
                          { version: incident.version },
                        ),
                      'Đã đồng bộ quyết định loại bỏ vào danh mục bàn giao.',
                    )
                  }
                >
                  Đồng bộ lại nếu còn dữ liệu cũ
                </Button>
              </Alert>
            )}
          {inDialog && !reportMode && (
            <Box
              sx={{
                display: 'grid',
                gridTemplateColumns: {
                  xs: 'repeat(2,minmax(0,1fr))',
                  lg: 'repeat(4,minmax(0,1fr))',
                },
                gap: 1.5,
                px: 1.5,
                py: 1,
                bgcolor: 'action.hover',
                borderRadius: 1.5,
              }}
            >
              {[
                {
                  label: 'Cơ sở',
                  value: incident.locationName || 'Cơ sở liên quan',
                  icon: Building2,
                },
                {
                  label: 'Vị trí',
                  value: incident.roomNumber
                    ? 'Phòng ' + incident.roomNumber
                    : incident.commonArea || 'Khu vực chung',
                  icon: MapPinned,
                },
                {
                  label: 'Người phụ trách',
                  value:
                    openWork?.assignedStaffName || incident.assignedStaffName || 'Chưa phân công',
                  icon: UserRound,
                },
                {
                  label: 'Thời điểm báo cáo',
                  value: incident.createdAt ? formatInstant(incident.createdAt) : 'Chưa có',
                  icon: CalendarDays,
                },
                ...(incident.incidentOccurredAt
                  ? [
                      {
                        label: 'Thời điểm xảy ra',
                        value: formatInstant(incident.incidentOccurredAt),
                        icon: CalendarDays,
                      },
                    ]
                  : []),
              ].map(({ label, value, icon: Icon }) => (
                <Stack key={label} direction="row" spacing={1} sx={{ minWidth: 0 }}>
                  <Box sx={{ color: 'text.secondary', flexShrink: 0, pt: 0.25 }}>
                    <Icon size={18} />
                  </Box>
                  <Box sx={{ minWidth: 0 }}>
                    <Typography variant="caption" color="text.secondary">
                      {label}
                    </Typography>
                    <Typography variant="body2" sx={{ fontWeight: 650, overflowWrap: 'anywhere' }}>
                      {value}
                    </Typography>
                  </Box>
                </Stack>
              ))}
            </Box>
          )}
          {incident.severity === 'Emergency' && (
            <Alert severity="warning" variant="outlined">
              Ưu tiên an toàn; khi có nguy hiểm, liên hệ dịch vụ khẩn cấp công cộng.{' '}
              {incident.acknowledgedAt
                ? `Staff đã tiếp nhận lúc ${formatInstant(incident.acknowledgedAt)}.`
                : 'Chưa có xác nhận tiếp nhận từ Staff.'}{' '}
              {incident.staffAvailable === false ? 'Hiện chưa có Staff khả dụng. ' : ''}
              {incident.escalationEnabled
                ? 'Đã cấu hình leo thang.'
                : 'Chưa bật leo thang tự động.'}
            </Alert>
          )}
          {incident.severity === 'Emergency' && incident.emergencyResponseStatus && (
            <Paper variant="outlined" sx={{ p: 2, borderRadius: 2 }}>
              <Stack spacing={1.5}>
                <Stack
                  direction={{ xs: 'column', sm: 'row' }}
                  spacing={1}
                  sx={{ alignItems: { sm: 'center' }, justifyContent: 'space-between' }}
                >
                  <SectionHeading
                    title="Kết quả ứng phó khẩn cấp"
                    detail={
                      incident.emergencyResponseSubmittedAt
                        ? `Staff gửi lúc ${formatInstant(incident.emergencyResponseSubmittedAt)}`
                        : 'Theo dõi vòng đời ứng phó riêng với lệnh sửa chữa.'
                    }
                  />
                  <Chip
                    size="small"
                    color={
                      incident.emergencyResponseStatus === 'PendingOwnerConfirmation'
                        ? 'warning'
                        : incident.emergencyResponseStatus === 'Contained'
                          ? 'success'
                          : incident.emergencyResponseStatus === 'ReworkRequired'
                            ? 'error'
                            : 'info'
                    }
                    label={
                      incident.emergencyResponseStatus === 'AwaitingAcknowledgement'
                        ? 'Chờ Staff tiếp nhận'
                        : incident.emergencyResponseStatus === 'Responding'
                          ? 'Staff đang ứng phó'
                          : incident.emergencyResponseStatus === 'PendingOwnerConfirmation'
                            ? 'Chờ Owner xác nhận'
                            : incident.emergencyResponseStatus === 'Contained'
                              ? incident.emergencyResponseDecision === 'ConfirmAndRepair'
                                ? 'Đã kiểm soát · Chuyển sửa chữa'
                                : 'Đã kiểm soát và đóng'
                              : 'Yêu cầu ứng phó lại'
                    }
                  />
                </Stack>
                {incident.emergencyResponseResult ? (
                  <ReadValue label="Kết quả Staff báo cáo">
                    {incident.emergencyResponseResult}
                  </ReadValue>
                ) : (
                  <Typography variant="body2" color="text.secondary">
                    {incident.emergencyResponseStatus === 'AwaitingAcknowledgement'
                      ? 'Chưa có Staff xác nhận tiếp nhận.'
                      : 'Staff chưa gửi kết quả hoàn tất ứng phó.'}
                  </Typography>
                )}
                {incident.emergencySafetyStatus && (
                  <ReadValue label="Tình trạng an toàn hiện tại">
                    {incident.emergencySafetyStatus === 'Safe'
                      ? 'Đã an toàn, không còn nguy cơ'
                      : incident.emergencySafetyStatus === 'TemporarilyContained'
                        ? 'Đã cô lập tạm thời'
                        : 'Chưa kiểm soát được nguy cơ'}
                  </ReadValue>
                )}
                {incident.emergencyRemainingRisk && (
                  <ReadValue label="Nguy cơ còn tồn tại">
                    {incident.emergencyRemainingRisk}
                  </ReadValue>
                )}
                {incident.emergencyRepairRequired != null && (
                  <ReadValue label="Đánh giá cần sửa chữa tiếp">
                    {incident.emergencyRepairRequired ? 'Có' : 'Không'}
                  </ReadValue>
                )}
                {incident.emergencyResponseDecisionNote && (
                  <ReadValue label="Quyết định gần nhất của Owner">
                    {incident.emergencyResponseDecisionNote}
                  </ReadValue>
                )}
                {!!emergencyResponseEvidence?.length && (
                  <Stack spacing={1}>
                    <Typography variant="body2" sx={{ fontWeight: 650 }}>
                      Ảnh minh chứng kết quả ứng phó ({emergencyResponseEvidence.length})
                    </Typography>
                    {emergencyResponseEvidence.map((item, index) => (
                      <PrivateEvidenceViewer
                        key={item.id}
                        label={`ảnh kết quả ứng phó ${index + 1}`}
                        filename={`su-co-emergency-response-${item.id}.${item.contentType === 'image/png' ? 'png' : 'jpg'}`}
                        contentType={item.contentType}
                        fetchBlob={(signal) =>
                          action.request<Blob>(
                            `${incidentRoot}/${id}/evidence/${item.id}`,
                            { signal },
                            'blob',
                          )
                        }
                      />
                    ))}
                  </Stack>
                )}
                {emergencyResponsePending && editable && (
                  <Alert severity="info" variant="outlined">
                    Staff đã gửi kết quả. Owner cần xác nhận tình huống đã được kiểm soát, yêu cầu
                    ứng phó lại hoặc chuyển sang sửa chữa.
                  </Alert>
                )}
                {incident.emergencyResponseStatus === 'Contained' &&
                  incident.emergencyResponseDecision === 'ConfirmAndRepair' &&
                  editable && (
                    <Alert severity="success" variant="outlined">
                      Đã xác nhận kiểm soát nguy cơ. Hãy tạo lệnh sửa chữa riêng bên dưới để xử lý
                      hư hỏng còn lại.
                    </Alert>
                  )}
              </Stack>
            </Paper>
          )}
          {incident.severity === 'Emergency' && editable && (
            <OwnerFeedback error={emergency.error} />
          )}
          {inDialog && !reportMode && (
            <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
              Quy trình xử lý sự cố
            </Typography>
          )}
          {!reportMode && (
            <WorkflowStrip
              incident={incident}
              orders={works.data?.items ?? []}
              totalOrders={works.data?.totalCount}
            />
          )}
          <Tabs
            value={tab}
            onChange={(_, value: DetailTab) => setTab(value)}
            aria-label="Nội dung hồ sơ sự cố"
            variant="scrollable"
            scrollButtons="auto"
            allowScrollButtonsMobile
            sx={{
              ...operationalTabs,
              px: { xs: 0.5, sm: 2 },
              borderBottom: '1px solid',
              borderColor: 'divider',
              bgcolor: 'background.paper',
              ...(inDialog ? { position: 'sticky', top: 0, zIndex: 2 } : {}),
            }}
          >
            {visibleTabs.map((item) => (
              <Tab key={item.key} value={item.key} label={item.label} />
            ))}
          </Tabs>
          {(!reportMode || tab === 'overview') && (
            <Paper
              variant="outlined"
              sx={{
                p: { xs: 1.75, md: 2.25 },
                borderRadius: 2,
              }}
            >
              <Stack
                direction={{ xs: 'column', md: 'row' }}
                spacing={2}
                sx={{ alignItems: { md: 'center' }, justifyContent: 'space-between' }}
              >
                <Stack spacing={0.5} sx={{ minWidth: 0 }}>
                  <Typography variant="subtitle1" sx={{ fontWeight: 750 }}>
                    {editable ? 'Việc cần làm tiếp theo' : 'Kết quả xử lý'}
                  </Typography>
                  <Typography color="text.secondary" variant="body2">
                    {nextStep}
                  </Typography>
                  {incident.resolutionNote && incident.status === 'Resolved' && (
                    <Typography sx={{ fontWeight: 600 }}>{incident.resolutionNote}</Typography>
                  )}
                  {primary?.reason && primary.disabled && (
                    <Typography variant="caption" color="warning.dark">
                      {primary.reason}
                    </Typography>
                  )}
                </Stack>
                {editable && (
                  <Stack
                    direction="row"
                    spacing={1}
                    useFlexGap
                    sx={{ flexShrink: 0, alignItems: 'center', flexWrap: 'wrap' }}
                  >
                    {primary &&
                      !(reportMode && primary.key === 'open-work') &&
                      !(
                        !reportMode &&
                        primary.key === 'open-work' &&
                        tab === 'repair' &&
                        selectedWork === openWork?.id
                      ) && (
                        <Button
                          variant="contained"
                          endIcon={<ArrowForwardRounded />}
                          disabled={primary.disabled || action.busy}
                          onClick={primary.perform}
                        >
                          {primary.label}
                        </Button>
                      )}
                    {secondary.length > 0 && (
                      <>
                        <Button
                          variant="outlined"
                          endIcon={<KeyboardArrowDownRounded />}
                          onClick={(event: MouseEvent<HTMLButtonElement>) =>
                            setMenuAnchor(event.currentTarget)
                          }
                        >
                          Thao tác khác
                        </Button>
                        <Menu
                          anchorEl={menuAnchor}
                          open={!!menuAnchor}
                          onClose={() => setMenuAnchor(null)}
                          slotProps={{ paper: { sx: { minWidth: 238, maxWidth: 350 } } }}
                        >
                          {secondary.map((entry) => (
                            <MenuItem
                              key={entry.key}
                              disabled={entry.disabled || action.busy}
                              title={entry.disabled ? entry.reason : undefined}
                              sx={{
                                color: entry.destructive ? 'error.main' : 'text.primary',
                                whiteSpace: 'normal',
                              }}
                              onClick={() => {
                                setMenuAnchor(null);
                                entry.perform();
                              }}
                            >
                              <Stack spacing={0.25}>
                                <Typography variant="body2" sx={{ color: 'inherit' }}>
                                  {entry.label}
                                </Typography>
                                {entry.disabled && entry.reason && (
                                  <Typography variant="caption" sx={{ whiteSpace: 'normal' }}>
                                    {entry.reason}
                                  </Typography>
                                )}
                              </Stack>
                            </MenuItem>
                          ))}
                        </Menu>
                      </>
                    )}
                  </Stack>
                )}
              </Stack>
              {editable && secondary.some((entry) => entry.disabled && entry.reason) && (
                <Typography
                  variant="caption"
                  color="text.secondary"
                  sx={{ display: 'block', mt: 1 }}
                >
                  Các thao tác chưa đủ điều kiện sẽ bị khóa kèm lý do khi mở menu.
                </Typography>
              )}
            </Paper>
          )}
          <Paper variant="outlined" sx={{ borderRadius: 2, overflow: 'hidden' }}>
            <Box
              role="tabpanel"
              aria-label={visibleTabs.find((item) => item.key === tab)?.label}
              sx={{ p: { xs: 1.75, sm: 2.5 }, minWidth: 0 }}
            >
              {embeddedWork &&
                !reportMode &&
                tab !== 'overview' &&
                (selectedWork || !!works.data?.totalCount) && (
                  <Stack spacing={1.25} sx={{ mb: 2.5 }}>
                    <Stack
                      direction={{ xs: 'column', sm: 'row' }}
                      spacing={1}
                      sx={{ alignItems: { sm: 'center' } }}
                    >
                      <TextField
                        select
                        size="small"
                        label="Lệnh sửa chữa đang xem"
                        value={selectedWork}
                        onChange={(event) => setSelectedWork(event.target.value)}
                        sx={{ flex: 1, minWidth: 0 }}
                      >
                        <MenuItem value="">Danh sách các lệnh</MenuItem>
                        {selectedWork && !selectedWorkRecord && (
                          <MenuItem value={selectedWork}>Lệnh được mở từ liên kết</MenuItem>
                        )}
                        {works.data?.items.map((work) => (
                          <MenuItem key={work.id} value={work.id}>
                            {work.description || work.expectedOutcome || 'Lệnh sửa chữa'} ·{' '}
                            {work.status === 'PendingApproval' && work.planApproved
                              ? 'Đã duyệt, chờ bắt đầu'
                              : workStatusText(work)}
                          </MenuItem>
                        ))}
                      </TextField>
                      {selectedWork && (
                        <Button
                          size="small"
                          onClick={() => {
                            setSelectedWork('');
                            setTab('repair');
                          }}
                        >
                          Quay lại các lệnh
                        </Button>
                      )}
                    </Stack>
                    {!!works.data?.totalCount &&
                      works.data.totalCount > 20 &&
                      (tab !== 'repair' || selectedWork) && (
                        <OwnerPagination
                          page={workPage}
                          total={works.data.totalCount}
                          change={setWorkPage}
                          busy={works.isFetching}
                        />
                      )}
                    <OwnerFeedback error={works.error} />
                  </Stack>
                )}
              {tab === 'overview' && (
                <Stack spacing={2}>
                  <SectionHeading title="Báo cáo ban đầu" />
                  {inDialog && incident.code && (
                    <Typography variant="caption" color="text.secondary">
                      Mã báo cáo: {incident.code}
                    </Typography>
                  )}
                  <Typography sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                    {incident.description}
                  </Typography>
                  <Divider />
                  <Box
                    sx={{
                      display: 'grid',
                      gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, minmax(0, 1fr))' },
                      gap: 2,
                    }}
                  >
                    {(!inDialog || reportMode) && (
                      <ReadValue label="Cơ sở">
                        {incident.locationName || 'Cơ sở liên quan'}
                      </ReadValue>
                    )}
                    {(!inDialog || reportMode) && (
                      <ReadValue label="Phòng / khu vực">
                        {incident.roomNumber
                          ? `Phòng ${incident.roomNumber}`
                          : incident.commonArea || 'Khu vực chung'}
                      </ReadValue>
                    )}
                    <ReadValue label="Tài sản">
                      {incident.assetName ||
                        (incident.assetId ? 'Tài sản liên quan' : 'Chưa gắn tài sản')}
                    </ReadValue>
                    {(!inDialog || reportMode) && (
                      <ReadValue label="Người phụ trách">
                        {openWork?.assignedStaffName ||
                          incident.assignedStaffName ||
                          'Chưa rõ nhân viên'}
                      </ReadValue>
                    )}
                  </Box>
                  {inDialog && reportMode && (
                    <ReadValue label="Thời điểm báo cáo">
                      {formatInstant(incident.createdAt)}
                    </ReadValue>
                  )}
                  <IncidentRecordContext
                    locationId={incident.locationId}
                    roomId={incident.roomId}
                    commonArea={incident.commonArea}
                    assetId={incident.assetId}
                    onRepair={reportMode ? undefined : () => openRepair()}
                    compact={reportMode}
                    staffId={responsibleStaff}
                  />
                  <IncidentReportSource incident={incident} evidenceOnly />
                </Stack>
              )}
              {tab === 'repair' && (!selectedWork || !embeddedWork) && (
                <Stack spacing={2}>
                  <SectionHeading
                    title={reportMode ? 'Công việc từ báo cáo' : 'Lệnh sửa chữa'}
                    detail="Mở lệnh để xem phương án, duyệt chi phí, theo dõi tiến độ hoặc nghiệm thu."
                  />
                  <OwnerTable
                    rows={works.data?.items ?? []}
                    loading={works.isFetching}
                    error={works.error}
                    retry={() => void works.refetch()}
                    label="Lệnh sửa chữa của sự cố"
                    id={(work) => work.id}
                    select={(work) => (reportMode ? openRepair(work.id) : setSelectedWork(work.id))}
                    selectLabel={reportMode ? 'Xem công việc xử lý' : 'Mở lệnh'}
                    columns={[
                      {
                        label: 'Công việc',
                        render: (work) => (
                          <Stack spacing={0.25}>
                            <Typography sx={{ fontWeight: 700 }}>
                              {work.description || work.expectedOutcome}
                            </Typography>
                            <Typography variant="body2" color="text.secondary">
                              {work.locationName ?? 'Cơ sở liên quan'} ·{' '}
                              {work.roomNumber
                                ? `Phòng ${work.roomNumber}`
                                : work.commonArea || 'Khu vực chung'}
                              {work.assetName ? ` · ${work.assetName}` : ''}
                            </Typography>
                          </Stack>
                        ),
                      },
                      {
                        label: 'Nhân viên',
                        render: (work) => work.assignedStaffName || 'Chưa rõ nhân viên',
                      },
                      {
                        label: 'Trạng thái',
                        render: (work) =>
                          work.status === 'PendingApproval' && work.planApproved
                            ? 'Đã duyệt, chờ bắt đầu'
                            : workStatusText(work),
                      },
                      {
                        label: 'Hạn hoàn thành',
                        render: (work) => formatInstant(work.targetCompletionAt),
                      },
                    ]}
                  />
                  {!!works.data?.totalCount && (
                    <OwnerPagination
                      page={workPage}
                      total={works.data.totalCount}
                      change={setWorkPage}
                      busy={works.isFetching}
                    />
                  )}
                </Stack>
              )}
              {activeEvidence && (
                <Stack spacing={2}>
                  <SectionHeading title="Tiến độ báo cáo" />
                  <IncidentActivityTimeline
                    activities={(history.data?.items ?? []).filter(
                      (item) => !item.workOrderId || reportMode,
                    )}
                    evidence={reportEvidence ?? []}
                    labels={historyLabels}
                    evidencePath={incidentRoot + '/' + id + '/evidence'}
                    page={historyPage}
                    total={history.data?.totalCount ?? 0}
                    busy={history.isFetching || evidence.isFetching}
                    error={
                      history.error
                        ? 'Không tải được hoạt động.'
                        : evidence.error
                          ? 'Không tải được ảnh minh chứng.'
                          : undefined
                    }
                    reload={() => {
                      void Promise.all([history.refetch(), evidence.refetch()]);
                    }}
                    changePage={setHistoryPage}
                    actorName={(actorId) =>
                      works.data?.items.find((work) => work.assignedStaffId === actorId)
                        ?.assignedStaffName
                    }
                  />
                  {editable && canConfirmNoOpenWork && (
                    <>
                      <Divider />
                      <SectionHeading title="Bằng chứng Owner xử lý trực tiếp" />
                      <DirectEvidenceUpload id={id} />
                    </>
                  )}
                  {editable && incident.severity === 'Emergency' && (
                    <>
                      <Divider />
                      <SectionHeading title="Ảnh ứng phó khẩn cấp" />
                      <DirectEvidenceUpload id={id} kind="EmergencyAction" />
                    </>
                  )}
                </Stack>
              )}
              {reportMode && tab === 'overview' && (
                <Button
                  size="small"
                  variant="text"
                  sx={{ mt: 2 }}
                  onClick={() => setShowCosts((value) => !value)}
                  aria-expanded={showCosts}
                >
                  {showCosts
                    ? 'Ẩn chi phí liên quan'
                    : incident.severity === 'Emergency'
                      ? 'Xem chi phí ứng phó và vận hành'
                      : 'Xem chi phí liên quan'}
                </Button>
              )}
              {activeCosts && (
                <Stack spacing={2} id="incident-cost-section">
                  {incident.severity === 'Emergency' && (
                    <>
                      <SectionHeading
                        title="Quyết định chi phí ứng phó khẩn cấp"
                        detail="Owner xem từng yêu cầu của Staff hoặc của chính Owner trước khi duyệt hay từ chối."
                      />
                      <OwnerFeedback
                        busy={emergency.isFetching}
                        error={emergency.error || history.error}
                      />
                      {!emergency.isFetching && !emergency.error && !emergency.data?.length && (
                        <Typography variant="body2" color="text.secondary">
                          Chưa có khoản chi phí ứng phó được ghi nhận.
                        </Typography>
                      )}
                      {emergency.data?.map((entry) => {
                        const activity = history.data?.items.find(
                          (item) => item.id === entry.activityId,
                        );
                        return (
                          <Paper
                            key={entry.id}
                            variant="outlined"
                            sx={{ p: 1.75, borderRadius: 1.5 }}
                          >
                            <Stack spacing={1}>
                              <Stack
                                direction="row"
                                useFlexGap
                                sx={{
                                  gap: 1,
                                  alignItems: 'center',
                                  justifyContent: 'space-between',
                                  flexWrap: 'wrap',
                                }}
                              >
                                <Typography sx={{ fontWeight: 700 }}>
                                  {entry.requestedCost == null
                                    ? 'Không yêu cầu chi phí'
                                    : formatIncidentMoney(entry.requestedCost)}
                                </Typography>
                                <Chip
                                  size="small"
                                  label={
                                    entry.costApproved == null
                                      ? 'Chưa quyết định'
                                      : entry.costApproved
                                        ? 'Đã duyệt'
                                        : 'Đã từ chối'
                                  }
                                  color={
                                    entry.costApproved == null
                                      ? 'warning'
                                      : entry.costApproved
                                        ? 'success'
                                        : 'default'
                                  }
                                />
                              </Stack>
                              <Typography variant="body2" color="text.secondary">
                                {activity?.occurredAt
                                  ? formatInstant(activity.occurredAt)
                                  : 'Ứng phó khẩn cấp'}
                                {activity?.note ? ` · ${activity.note}` : ''}
                              </Typography>
                              {!!evidence.data?.some(
                                (image) => image.activityId === entry.activityId,
                              ) && (
                                <Button size="small" onClick={() => setTab('progress')}>
                                  Xem ảnh tại Tiến độ
                                </Button>
                              )}
                              {editable &&
                                entry.requestedCost != null &&
                                entry.costApproved == null && (
                                  <Stack
                                    direction="row"
                                    spacing={1}
                                    useFlexGap
                                    sx={{ flexWrap: 'wrap' }}
                                  >
                                    <Button
                                      variant="contained"
                                      size="small"
                                      onClick={() =>
                                        open(
                                          `emergency-actions/${entry.id}/cost-decision`,
                                          'Duyệt chi phí khẩn cấp',
                                          reasonFields,
                                          { approve: true },
                                        )
                                      }
                                    >
                                      Duyệt chi phí
                                    </Button>
                                    <Button
                                      variant="outlined"
                                      size="small"
                                      onClick={() =>
                                        open(
                                          `emergency-actions/${entry.id}/cost-decision`,
                                          'Từ chối chi phí khẩn cấp',
                                          reasonFields,
                                          { approve: false },
                                        )
                                      }
                                    >
                                      Từ chối chi phí
                                    </Button>
                                  </Stack>
                                )}
                            </Stack>
                          </Paper>
                        );
                      })}
                      <Divider />
                    </>
                  )}
                  <SectionHeading
                    title="Chi phí vận hành liên quan"
                    detail="Các khoản đã được máy chủ ghi nhận cho sự cố."
                  />
                  <OwnerFeedback busy={expenses.isFetching} error={expenses.error} />
                  {!expenses.isFetching && !expenses.error && !expenses.data?.length && (
                    <Typography variant="body2" color="text.secondary">
                      Chưa có khoản chi phí được ghi nhận.
                    </Typography>
                  )}
                  {expenses.data?.map((entry) => (
                    <Stack
                      key={entry.id}
                      direction="row"
                      spacing={1}
                      sx={{
                        py: 1.25,
                        borderBottom: '1px solid',
                        borderColor: 'divider',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                      }}
                    >
                      <Box>
                        <Typography sx={{ fontWeight: 600 }}>{entry.category}</Typography>
                        <Typography variant="caption" color="text.secondary">
                          {entry.expenseDate.split('-').reverse().join('/')}
                        </Typography>
                      </Box>
                      <Typography sx={{ fontWeight: 750, fontVariantNumeric: 'tabular-nums' }}>
                        {formatIncidentMoney(entry.amount)}
                      </Typography>
                    </Stack>
                  ))}
                </Stack>
              )}
              {reportMode && !onOpenWorkOrder && tab === 'repair' && selectedWork && (
                <WorkOrderDetailWorkspace
                  key={selectedWork}
                  id={selectedWork}
                  onBack={() => setSelectedWork('')}
                />
              )}
              {!reportMode && embeddedWork && tab !== 'overview' && selectedWork && (
                <Stack spacing={2}>
                  {tab !== 'repair' && <Divider sx={{ mt: 2.5 }} />}
                  <WorkOrderDetailWorkspace
                    key={selectedWork}
                    id={selectedWork}
                    embedded={{
                      incidentId: id,
                      section: tab === 'repair' ? 'repair' : tab === 'cost' ? 'costs' : 'progress',
                      onSectionChange: (section) => setTab(section === 'costs' ? 'cost' : section),
                    }}
                  />
                </Stack>
              )}
            </Box>
          </Paper>
        </>
      )}
      {command && (
        <IncidentCommandDialog
          key={command.path + command.title}
          command={command}
          close={() => setCommand(null)}
        />
      )}
    </Stack>
  );
}

function IncidentReportSource({
  incident,
  evidenceOnly = false,
}: {
  incident: Incident;
  evidenceOnly?: boolean;
}) {
  const location = useOwnerQuery<{ name: string }>(
    ['incident-location-name', incident.locationId],
    `/api/v1/locations/${incident.locationId}`,
    !evidenceOnly && !incident.locationName,
  );
  const room = useOwnerQuery<{ roomNumber: string }>(
    ['incident-room-name', incident.roomId],
    `/api/v1/rooms/${incident.roomId}`,
    !evidenceOnly && !!incident.roomId && !incident.roomNumber,
  );
  const asset = useOwnerQuery<{ name: string }>(
    ['incident-asset-name', incident.assetId],
    `/api/v1/assets/${incident.assetId}`,
    !evidenceOnly && !!incident.assetId && !incident.assetName,
  );
  const evidence = useOwnerQuery<IncidentEvidence[]>(
    ['incident-evidence', incident.id],
    `${incidentRoot}/${incident.id}/evidence`,
  );
  const action = useOwnerAction();
  const originalEvidence = evidence.data?.filter(
    (item) => item.kind === 'Report' && !item.workOrderId,
  );
  return (
    <Paper variant="outlined" sx={{ p: 1.5, borderRadius: 1.5 }}>
      <Stack spacing={1.25}>
        {!evidenceOnly && (
          <>
            <SectionHeading
              title="Thông tin tự điền từ báo cáo"
              detail="Nguồn dữ liệu chỉ đọc, được giữ nguyên khi tạo công việc."
            />
            <ReadValue label="Mã báo cáo">{incident.code}</ReadValue>
            <ReadValue label="Cơ sở">
              {incident.locationName || location.data?.name || 'Cơ sở liên quan'}
            </ReadValue>
            <ReadValue label="Phòng / khu vực">
              {incident.roomId
                ? `Phòng ${incident.roomNumber || room.data?.roomNumber || 'liên quan'}`
                : incident.commonArea || 'Khu vực chung'}
            </ReadValue>
            <ReadValue label="Tài sản">
              {incident.assetId
                ? incident.assetName || asset.data?.name || 'Tài sản liên quan'
                : 'Chưa gắn tài sản'}
            </ReadValue>
            <ReadValue label="Mô tả báo cáo">{incident.description}</ReadValue>
            <ReadValue label="Mức độ">
              {incident.severity === 'Emergency' ? 'Khẩn cấp' : 'Thông thường'}
            </ReadValue>
            <ReadValue label="Thời gian báo cáo">{formatInstant(incident.createdAt)}</ReadValue>
          </>
        )}
        <OwnerFeedback
          busy={
            evidence.isFetching ||
            (!evidenceOnly && (location.isFetching || room.isFetching || asset.isFetching))
          }
          error={
            evidence.error ||
            (!evidenceOnly ? location.error || room.error || asset.error : undefined)
          }
        />
        <Typography variant="body2" sx={{ fontWeight: 650 }}>
          Ảnh báo cáo ban đầu{originalEvidence ? ` (${originalEvidence.length})` : ''}
        </Typography>
        {!evidence.isFetching && !evidence.error && !originalEvidence?.length && (
          <Typography variant="body2" color="text.secondary">
            Chưa có ảnh báo cáo.
          </Typography>
        )}
        {originalEvidence?.map((item, index) => {
          const path = `${incidentRoot}/${incident.id}/evidence/${item.id}`;
          return (
            <PrivateEvidenceViewer
              key={item.id}
              label={`ảnh báo cáo ${index + 1}`}
              filename={`su-co-report-${item.id}.${item.contentType === 'image/png' ? 'png' : 'jpg'}`}
              contentType={item.contentType}
              cacheKey={path}
              inlineThumbnail
              inlineDownload
              fetchBlob={(signal) => action.request<Blob>(path, { signal }, 'blob')}
              fetchImageVariant={(signal, variant) =>
                action.request<Blob>(path + '?variant=' + variant, { signal }, 'blob')
              }
            />
          );
        })}
      </Stack>
    </Paper>
  );
}

function DirectEvidenceUpload({
  id,
  kind = 'Direct',
}: {
  id: string;
  kind?: 'Direct' | 'EmergencyAction';
}) {
  const [file, setFile] = useState<File | null>(null);
  const [inputVersion, setInputVersion] = useState(0);
  const action = useOwnerAction();
  const [keys] = useState(() => mutationKeys(() => crypto.randomUUID()));
  return (
    <Stack spacing={1} sx={{ maxWidth: 540 }}>
      <Typography variant="body2" color="text.secondary">
        PNG/JPEG · tối đa 5 MB/ảnh và 5 ảnh theo giới hạn máy chủ.
      </Typography>
      <ValidatedInput
        key={inputVersion}
        aria-label={kind === 'Direct' ? 'Ảnh xử lý trực tiếp' : 'Ảnh ứng phó khẩn cấp'}
        type="file"
        accept="image/png,image/jpeg"
        disabled={action.busy}
        onChange={(event) => setFile(event.target.files?.[0] ?? null)}
      />
      <LocalSamplePhotoButton disabled={action.busy} onSelect={setFile} />
      <OwnerFeedback busy={action.busy} error={action.error} notice={action.notice} />
      <Button
        sx={{ alignSelf: 'flex-start' }}
        variant="outlined"
        disabled={!file || action.busy}
        onClick={() =>
          void action.run(async () => {
            if (
              !file ||
              file.size > 5 * 1024 * 1024 ||
              !['image/png', 'image/jpeg'].includes(file.type)
            )
              throw new UserFeedbackError('Chọn ảnh PNG/JPEG không quá 5 MB.');
            const bytes = await file.arrayBuffer();
            const fingerprint = Array.from(
              new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
              (byte) => byte.toString(16).padStart(2, '0'),
            ).join('');
            await action.request(`${incidentRoot}/${id}/evidence?kind=${kind}`, {
              method: 'PUT',
              headers: {
                'Content-Type': file.type,
                'Idempotency-Key': keys.get('direct', fingerprint),
              },
              body: bytes,
            });
            keys.confirmed('direct', fingerprint);
            setFile(null);
            setInputVersion((version) => version + 1);
          })
        }
      >
        Tải ảnh {kind === 'Direct' ? 'xử lý trực tiếp' : 'ứng phó khẩn cấp'}
      </Button>
    </Stack>
  );
}

function IncidentRecordContext({
  locationId,
  roomId,
  commonArea,
  assetId,
  onRepair,
  compact = false,
  staffId,
}: {
  locationId: string;
  roomId?: string | null;
  commonArea?: string | null;
  assetId?: string | null;
  onRepair?: () => void;
  compact?: boolean;
  staffId?: string;
}) {
  const routed = useInRouterContext();
  const location = useOwnerQuery<{ name: string }>(
    ['incident-location-name', locationId],
    `/api/v1/locations/${locationId}`,
    !compact && !!locationId,
  );
  const room = useOwnerQuery<{ roomNumber: string }>(
    ['incident-room-name', roomId],
    `/api/v1/rooms/${roomId}`,
    !compact && !!roomId,
  );
  const asset = useOwnerQuery<{ name: string }>(
    ['incident-asset-name', assetId],
    `/api/v1/assets/${assetId}`,
    !compact && !!assetId,
  );
  const staff = useOwnerQuery<Staff>(
    ['staff-detail', staffId],
    `/api/v1/staff/${staffId}`,
    !compact && !!staffId,
  );
  return (
    <Stack spacing={1}>
      {!compact && (
        <Typography variant="body2" color="text.secondary">
          {location.data?.name ?? 'Cơ sở liên quan'} ·{' '}
          {roomId ? `Phòng ${room.data?.roomNumber ?? 'liên quan'}` : commonArea || 'Khu vực chung'}
          {' · '}
          {assetId ? `Tài sản: ${asset.data?.name ?? 'đang tải'}` : 'Chưa gắn tài sản'}
          {' · '}
          {staffId
            ? (staff.data?.fullName ?? 'Nhân viên đã phân công')
            : 'Chưa có nhân viên phụ trách'}
        </Typography>
      )}
      {!compact && (
        <OwnerFeedback error={location.error || room.error || asset.error || staff.error} />
      )}
      {routed && (
        <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
          {onRepair && <Button onClick={onRepair}>Các lệnh sửa chữa</Button>}
        </Stack>
      )}
    </Stack>
  );
}
