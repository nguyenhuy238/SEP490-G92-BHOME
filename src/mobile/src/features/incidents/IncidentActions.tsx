import React, { useRef, useState } from 'react';
import { UserFeedbackError } from '../../../../../packages/client-core/src/api';
import { Button, Checkbox, Dialog, Portal, Text } from 'react-native-paper';
import { Action, Box, Heading, ui } from '../../components/WorkspaceKit';
import { ChoiceField, Input } from '../../components/WorkflowControls';
import { QueryState, Pagination } from '../../components/WorkspaceQueryState';
import { IncidentEvidencePicker } from '../../components/IncidentEvidencePicker';
import { IncidentLookupDialog } from './IncidentLookupDialog';
import { assetCategoryIcon, assetCategoryText } from './assetCategory';
import { IncidentActionSheet } from './IncidentActionSheet';
import { CostInfo, StaffActionGrid, staffPanelBox, staffPanelKicker } from './IncidentActionLayout';
import { IncidentDateTimeField, incidentLocalTime } from './IncidentDateTimeField';
import { useSession } from '../../lib/SessionProvider';
import { useWorkspace } from '../workspace/WorkspaceProvider';
import { useWorkspaceQuery } from '../workspace/useWorkspaceQuery';
import {
  businessToday,
  formatContractMoney,
  vnd,
} from '../../../../../packages/client-core/src/contracts';
import { useIncidentMutation, useIncidentQuery } from './useIncidentData';
import { useIncidentDraftGuard } from './useIncidentDraftGuard';
import {
  incidentClient,
  workActions,
  incidentRoot,
  type Incident,
  type WorkOrder,
  type IncidentPhoto,
  type EvidenceKind,
  type IncidentCommands,
  type WorkCommands,
  type EmergencyAction,
  type IncidentActivity,
  type ReportingAsset,
  type ProactiveMaintenanceInput,
  type FastRepairPolicy,
  type IncidentPage,
} from '../../services/incidents';

function incidentMoney(value: number | null) {
  if (value === null) return 'Chưa có thông tin';
  return Number.isSafeInteger(value)
    ? formatContractMoney(String(value))
    : 'Số tiền vượt giới hạn hiển thị chính xác; cần đối chiếu lại.';
}

const names: Record<string, string> = {
  reject: 'Từ chối báo cáo',
  duplicate: 'Đánh dấu báo cáo trùng',
  cancel: 'Hủy',
  revoke: 'Hủy công việc',
  resolve: 'Đóng sự cố',
  'work-orders': 'Giao lệnh sửa chữa',
  'direct-completion': 'Xử lý trực tiếp và hoàn tất',
  acknowledge: 'Tiếp nhận khẩn cấp',
  'emergency-actions': 'Ghi hành động khẩn cấp',
  'emergency-response/submit': 'Gửi kết quả ứng phó khẩn cấp',
  'emergency-response/decision': 'Quyết định kết quả ứng phó',
  reassign: 'Đổi nhân viên',
  proposal: 'Gửi phương án sửa chữa',
  'plan-decision': 'Quyết định phương án',
  start: 'Bắt đầu sửa chữa',
  progress: 'Cập nhật tiến độ',
  'cost-adjustments': 'Đề nghị bổ sung chi phí',
  'cost-adjustment-decision': 'Duyệt bổ sung chi phí',
  submit: 'Gửi kết quả nghiệm thu',
  verify: 'Nghiệm thu hoàn thành',
  rework: 'Yêu cầu làm lại',
  'cost-decision': 'Quyết định chi phí khẩn cấp',
  'report-photo': 'Bổ sung ảnh báo cáo',
  'fast-repair-start': 'Thực hiện sửa nhanh 0 VND',
  'fast-repair-fallback': 'Dừng thực hiện và xin duyệt phương án',
  'asset-proposal': 'Đề xuất tài sản liên quan',
  'asset-decision': 'Xác nhận tài sản liên quan',
};
export function incidentActions(report: Incident, role: string): string[] {
  if (!['Submitted', 'InProgress'].includes(report.status)) return [];
  if (role === 'Owner')
    return [
      'work-orders',
      'direct-completion',
      'resolve',
      'reject',
      'duplicate',
      'cancel',
      ...(report.severity === 'Emergency' ? ['emergency-actions'] : []),
    ];
  if (role === 'Staff')
    if (report.severity === 'Emergency') {
      // Legacy Emergency records (null response state) remain on the original
      // emergency-action workflow and must not be promoted by the mobile UI.
      if (report.emergencyResponseStatus == null)
        return report.acknowledgedAt ? ['emergency-actions'] : ['acknowledge'];
      const state = report.emergencyResponseStatus;
      if (state === 'AwaitingAcknowledgement') return ['acknowledge'];
      if (state === 'Responding' || state === 'ReworkRequired')
        return ['emergency-response/submit', 'emergency-actions'];
      return [];
    }
  if (role === 'Staff') return [];
  return role === 'Tenant' && report.status === 'Submitted' && !report.type
    ? ['cancel', 'report-photo']
    : [];
}
export function ownerReportActions(
  report: Incident,
  noOpenWork: boolean,
  emergencyLoaded: boolean,
  costsPending: boolean,
  evidenceLoaded: boolean,
  staffAvailable: boolean,
  hasWork: boolean,
  hasVerifiedWork = false,
): string[] {
  if (!['Submitted', 'InProgress'].includes(report.status)) return [];
  const managed = report.severity === 'Emergency' && !!report.emergencyResponseStatus;
  const repairAuthorized =
    report.emergencyResponseStatus === 'Contained' &&
    report.emergencyResponseDecision === 'ConfirmAndRepair';
  const actions: string[] = [];
  if (report.severity === 'Emergency' && evidenceLoaded) actions.push('emergency-actions');
  if (emergencyLoaded && costsPending) actions.push('cost-decision');
  if (
    noOpenWork &&
    emergencyLoaded &&
    report.emergencyResponseStatus === 'PendingOwnerConfirmation'
  )
    actions.push('emergency-response/decision');
  if (noOpenWork && (!managed || repairAuthorized)) {
    if (staffAvailable) actions.push('work-orders');
    if (!managed && evidenceLoaded && emergencyLoaded && !costsPending)
      actions.push('direct-completion');
  }
  if (noOpenWork && emergencyLoaded && !costsPending) {
    if (
      report.status === 'Submitted' &&
      (!managed || report.emergencyResponseStatus === 'AwaitingAcknowledgement')
    ) {
      if (!hasVerifiedWork) actions.push('reject', 'duplicate');
      actions.push('cancel');
      if (!managed && !hasVerifiedWork) actions.push('resolve');
    }
    if (managed && repairAuthorized && report.emergencySafetyStatus === 'Safe' && hasWork)
      actions.push('resolve');
  }
  return actions;
}
export function emergencyCostLabel(
  entry: EmergencyAction,
  index: number,
  history: IncidentActivity[],
) {
  const activity = history.find((item) => item.id === entry.activityId);
  const amount =
    entry.requestedCost == null
      ? 'Không yêu cầu chi phí'
      : entry.requestedCost.toLocaleString('vi-VN') + ' đ';
  return `Khoản ${index + 1} · ${amount}${activity?.note ? ' · ' + activity.note : ''}`;
}
function integer(value: string, label: string, required = true): number | null {
  if (!value.trim() && !required) return null;
  if (!/^\d+$/.test(value.trim()) || !Number.isSafeInteger(Number(value)))
    throw new UserFeedbackError(`${label} phải là số nguyên không âm trong giới hạn nhập liệu.`);
  return Number(value);
}
function completionCostLimit(work: WorkOrder): number {
  return (
    work.effectiveCostLimit ??
    (work.assignmentMode === 'DirectExecution'
      ? (work.directCostLimit ?? 0)
      : (work.estimatedCost ?? 0))
  );
}
function requiresCompletionVariance(work: WorkOrder, actualCost: number): boolean {
  return (
    work.assignmentMode !== 'DirectExecution' &&
    !work.fastRepairPolicyVersion &&
    work.planApproved &&
    actualCost !== completionCostLimit(work)
  );
}
export function targetDate(value: string) {
  const match = /^(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2})$/.exec(value.trim());
  if (!match) throw new UserFeedbackError('Nhập hạn hoàn thành theo dd/MM/yyyy HH:mm.');
  const [, day, month, year, hour, minute] = match;
  const text = `${year}-${month}-${day}T${hour}:${minute}:00+07:00`;
  const parsed = new Date(text);
  if (
    +hour > 23 ||
    +minute > 59 ||
    +month < 1 ||
    +month > 12 ||
    +day < 1 ||
    new Date(Date.UTC(+year, +month - 1, +day)).getUTCDate() !== +day ||
    !Number.isFinite(parsed.getTime()) ||
    parsed.getTime() <= Date.now()
  )
    throw new UserFeedbackError('Hạn hoàn thành phải là ngày giờ hợp lệ trong tương lai.');
  return text;
}
interface Assignment {
  id: string;
  staffUserId: string;
  startDate: string;
  endDate: string;
}
interface EligibleStaff {
  userId: string;
  fullName: string;
  email: string;
  isActive: boolean;
  employment: { status: string; startDate: string; endDate: string | null } | null;
}

export function OwnerFastRepairPolicy() {
  const { role, preview } = useWorkspace();
  const { session } = useSession();
  const [open, setOpen] = useState(false);
  const owner = role === 'Owner' && !preview && !!session?.roles.includes('Owner');
  const policy = useWorkspaceQuery<FastRepairPolicy>(
    owner && open ? '/api/v1/work-orders/fast-repair-policy' : null,
  );
  if (!owner) return null;
  return (
    <>
      <Action secondary onPress={() => setOpen(true)}>
        Chính sách sửa nhanh
      </Action>
      {open && (
        <Box>
          <Heading title="Chính sách sửa nhanh toàn hệ thống" />
          <Text>
            Chỉ áp dụng công việc 0 VND, không sử dụng vật tư; Owner vẫn nghiệm thu kết quả.
          </Text>
          <QueryState {...policy} />
          {policy.data && !policy.error && (
            <FastRepairPolicyForm
              key={policy.data.version}
              policy={policy.data}
              reload={policy.reload}
              close={() => setOpen(false)}
            />
          )}
          {!policy.data && (
            <Action secondary onPress={() => setOpen(false)}>
              Đóng chính sách
            </Action>
          )}
        </Box>
      )}
    </>
  );
}
function FastRepairPolicyForm({
  policy,
  reload,
  close,
}: {
  policy: FastRepairPolicy;
  reload: () => void;
  close: () => void;
}) {
  const { api, session } = useSession();
  const { role, preview } = useWorkspace();
  const [categories, setCategories] = useState(policy.activeCategories.join('\n'));
  const [confirmed, setConfirmed] = useState(false);
  const [validation, setValidation] = useState('');
  const mutation = useIncidentMutation({ successMessage: 'Đã lưu chính sách sửa nhanh.' });
  const values = categories
    .split('\n')
    .map((value) => value.trim())
    .filter(Boolean);
  const valid = values.length <= 50 && values.every((value) => value.length <= 100);
  const changed = JSON.stringify(values) !== JSON.stringify(policy.activeCategories);
  async function save() {
    if (
      !api ||
      role !== 'Owner' ||
      preview ||
      !session?.roles.includes('Owner') ||
      !confirmed ||
      !changed ||
      mutation.busy
    )
      return;
    if (!valid) {
      setValidation('Tối đa 50 nhóm, mỗi nhóm tối đa 100 ký tự.');
      return;
    }
    const input = { version: policy.version, activeCategories: values };
    const saved = await mutation.run(JSON.stringify(input), async (key, signal) => {
      const result = await incidentClient(api).saveFastRepairPolicy(input, key('policy'), signal);
      if (!result.resourceId)
        throw new UserFeedbackError('Máy chủ chưa trả mã chính sách. Hãy tải lại để kiểm tra.');
      return result;
    });
    setConfirmed(false);
    if (saved) {
      reload();
      close();
    }
  }
  return (
    <>
      <Text>Phiên bản {policy.version}</Text>
      <Input
        label="Nhóm sửa nhanh (mỗi dòng một nhóm)"
        value={categories}
        multiline
        disabled={mutation.busy}
        onChange={(value) => {
          setCategories(value);
          setConfirmed(false);
          setValidation('');
        }}
      />
      {!!(validation || mutation.error) && (
        <Text accessibilityRole="alert" style={ui.red}>
          {validation || mutation.error}
        </Text>
      )}
      <Checkbox.Item
        mode="android"
        label="Tôi xác nhận cập nhật chính sách toàn hệ thống"
        status={confirmed ? 'checked' : 'unchecked'}
        disabled={mutation.busy || !changed}
        onPress={() => setConfirmed(!confirmed)}
      />
      <Action disabled={!confirmed || !changed || mutation.busy} onPress={() => void save()}>
        Lưu chính sách sửa nhanh
      </Action>
      <Action secondary disabled={mutation.busy} onPress={reload}>
        Tải lại chính sách từ máy chủ
      </Action>
      <Action secondary disabled={mutation.busy} onPress={close}>
        Đóng chính sách
      </Action>
    </>
  );
}

type ProactiveLocation = { id: string; name: string; isActive: boolean };
type ProactiveRoom = { id: string; roomNumber: string; locationId: string };
type ProactiveAsset = {
  id: string;
  name: string;
  locationId: string;
  roomId: string | null;
  commonArea: string | null;
  status: string;
};

export function ProactiveMaintenanceForm({ close }: { close: () => void }) {
  const { role, preview } = useWorkspace();
  const { api, session } = useSession();
  const owner = role === 'Owner' && !preview && !!session?.roles.includes('Owner');
  const mutation = useIncidentMutation({ successMessage: 'Đã tạo và giao bảo trì chủ động.' });
  const [location, setLocation] = useState<ProactiveLocation | null>(null);
  const [room, setRoom] = useState<ProactiveRoom | null>(null);
  const [area, setArea] = useState('');
  const [asset, setAsset] = useState<ProactiveAsset | null>(null);
  const [description, setDescription] = useState('');
  const [outcome, setOutcome] = useState('');
  const [deadline, setDeadline] = useState('');
  const [mode, setMode] = useState<ProactiveMaintenanceInput['assignmentMode']>('ProposalRequired');
  const [cost, setCost] = useState('0');
  const [picker, setPicker] = useState<'location' | 'room' | 'asset' | null>(null);
  const [confirmation, setConfirmation] = useState('');
  const [validation, setValidation] = useState('');
  const assignment = useWorkspaceQuery<{ staffId: string | null; available: boolean }>(
    owner && location ? '/api/v1/work-orders/assignment?locationId=' + location.id : null,
  );
  const assignable =
    assignment.data?.available === true &&
    !!assignment.data.staffId &&
    !assignment.fetching &&
    !assignment.error;
  const fingerprint = JSON.stringify([
    session?.userId,
    location?.id,
    room?.id,
    area.trim(),
    asset?.id,
    description.trim(),
    outcome.trim(),
    deadline.trim(),
    mode,
    cost,
    assignment.data?.staffId,
  ]);
  const confirmed = confirmation === fingerprint;
  async function save() {
    if (!owner || !api || !location || !assignable || !confirmed || mutation.busy) return;
    let input: ProactiveMaintenanceInput;
    try {
      if (
        !description.trim() ||
        description.trim().length > 8000 ||
        outcome.trim().length < 1 ||
        outcome.trim().length > 4000 ||
        (!room && (!area.trim() || area.trim().length > 200)) ||
        (room && room.locationId !== location.id)
      )
        throw new UserFeedbackError(
          'Nhập nội dung (tối đa 8.000 ký tự), kết quả (tối đa 4.000 ký tự) và phòng hoặc khu vực chung hợp lệ.',
        );
      input = {
        locationId: location.id,
        roomId: room?.id ?? null,
        commonArea: room ? null : area.trim(),
        assetId: asset?.id ?? null,
        description: description.trim(),
        expectedOutcome: outcome.trim(),
        targetCompletionAt: targetDate(deadline),
        assignmentMode: mode,
        ...(mode === 'DirectExecution' ? { directCostLimit: vnd(cost) } : {}),
      };
    } catch (error) {
      setValidation((error as Error).message);
      return;
    }
    setValidation('');
    const result = await mutation.run(JSON.stringify(input), async (key, signal) => {
      const saved = await incidentClient(api).createProactive(input, key('proactive'), signal);
      if (!saved.workOrderId)
        throw new UserFeedbackError(
          'Máy chủ chưa trả mã công việc. Kiểm tra danh sách trước khi gửi lại.',
        );
      return saved;
    });
    setConfirmation('');
    if (result) close();
    else assignment.reload();
  }
  if (!owner) return null;
  return (
    <Box>
      <Heading title="Tạo bảo trì chủ động" />
      <Action secondary disabled={mutation.busy} onPress={() => setPicker('location')}>
        {location?.name ?? 'Chọn cơ sở'}
      </Action>
      {location && (
        <>
          <Action secondary disabled={mutation.busy} onPress={() => setPicker('room')}>
            {room ? 'Phòng ' + room.roomNumber : 'Chọn phòng (tùy chọn)'}
          </Action>
          {room ? (
            <Action
              secondary
              disabled={mutation.busy}
              onPress={() => {
                setRoom(null);
                setAsset(null);
              }}
            >
              Chuyển sang khu vực chung
            </Action>
          ) : (
            <Input
              label="Khu vực chung"
              value={area}
              disabled={mutation.busy}
              onChange={(value) => {
                setArea(value);
                setAsset(null);
              }}
            />
          )}
          {(room || area.trim()) && (
            <>
              <Action secondary disabled={mutation.busy} onPress={() => setPicker('asset')}>
                {asset?.name ?? 'Chọn tài sản (tùy chọn)'}
              </Action>
              {asset && (
                <Action secondary disabled={mutation.busy} onPress={() => setAsset(null)}>
                  Bỏ tài sản đã chọn
                </Action>
              )}
            </>
          )}
          <QueryState {...assignment} />
          {assignment.data && (
            <Text style={assignable ? ui.muted : ui.red}>
              {assignable
                ? 'Giao cho Staff đang phụ trách cơ sở.'
                : 'Cơ sở chưa có Staff đủ điều kiện.'}
            </Text>
          )}
        </>
      )}
      <Input
        label="Nội dung bảo trì"
        value={description}
        onChange={setDescription}
        multiline
        disabled={mutation.busy}
      />
      <Input
        label="Kết quả yêu cầu"
        value={outcome}
        onChange={setOutcome}
        multiline
        disabled={mutation.busy}
      />
      <Input
        label="Hạn hoàn thành (dd/MM/yyyy HH:mm)"
        value={deadline}
        onChange={setDeadline}
        disabled={mutation.busy}
      />
      <ChoiceField
        label="Cách giao việc"
        value={mode}
        options={[
          { id: 'ProposalRequired', label: 'Khảo sát và đề xuất phương án' },
          { id: 'DirectExecution', label: 'Thực hiện trực tiếp' },
        ]}
        onChange={(value) => setMode(value === 'DirectExecution' ? value : 'ProposalRequired')}
        disabled={mutation.busy}
      />
      {mode === 'DirectExecution' && (
        <Input
          label="Hạn mức chi phí được duyệt (VND)"
          money
          value={cost}
          onChange={setCost}
          disabled={mutation.busy}
        />
      )}
      {!!(validation || mutation.error) && (
        <Text accessibilityRole="alert" style={ui.red}>
          {validation || mutation.error}
        </Text>
      )}
      <Checkbox.Item
        mode="android"
        label="Tôi xác nhận nội dung và giao việc"
        status={confirmed ? 'checked' : 'unchecked'}
        disabled={!assignable || mutation.busy}
        onPress={() => setConfirmation(confirmed ? '' : fingerprint)}
      />
      <Action disabled={!assignable || !confirmed || mutation.busy} onPress={() => void save()}>
        Tạo và giao việc
      </Action>
      <Action secondary disabled={mutation.busy} onPress={close}>
        Đóng
      </Action>
      {picker === 'location' && (
        <IncidentLookupDialog<ProactiveLocation>
          title="Chọn cơ sở"
          prefix="/api/v1/locations?"
          load={(client, path, signal) => client.request(path, { signal })}
          identity={(row) => row.id}
          label={(row) => row.name}
          matches={(row) => row.isActive === true}
          selected={(row) => row.id === location?.id}
          choose={(row) => {
            setLocation(row);
            setRoom(null);
            setArea('');
            setAsset(null);
            setPicker(null);
          }}
          close={() => setPicker(null)}
        />
      )}
      {picker === 'room' && location && (
        <IncidentLookupDialog<ProactiveRoom>
          title="Chọn phòng"
          prefix={`/api/v1/rooms?locationId=${location.id}&`}
          load={(client, path, signal) => client.request(path, { signal })}
          identity={(row) => row.id}
          label={(row) => row.roomNumber}
          matches={(row) => row.locationId === location.id}
          selected={(row) => row.id === room?.id}
          choose={(row) => {
            setRoom(row);
            setArea('');
            setAsset(null);
            setPicker(null);
          }}
          close={() => setPicker(null)}
        />
      )}
      {picker === 'asset' && location && (
        <IncidentLookupDialog<ProactiveAsset>
          title="Chọn tài sản liên quan"
          prefix={`/api/v1/assets?locationId=${location.id}&${room ? 'roomId=' + room.id : 'commonAreaOnly=true'}&`}
          load={(client, path, signal) => client.request(path, { signal })}
          identity={(row) => row.id}
          label={(row) => row.name}
          matches={(row) =>
            row.locationId === location.id &&
            row.status !== 'Retired' &&
            (room ? row.roomId === room.id : row.roomId === null && row.commonArea === area.trim())
          }
          selected={(row) => row.id === asset?.id}
          choose={(row) => {
            setAsset(row);
            setPicker(null);
          }}
          close={() => setPicker(null)}
        />
      )}
    </Box>
  );
}

export function IncidentActionPanel({
  report: sourceReport,
  work,
  role,
  emergencyActions = [],
  emergencyHistory = [],
  actionGroup,
  ownerContext,
  verificationReady = false,
}: {
  report?: Incident;
  work?: WorkOrder;
  role: string;
  emergencyActions?: EmergencyAction[];
  emergencyHistory?: IncidentActivity[];
  actionGroup?: 'proposal' | 'execution';
  verificationReady?: boolean;
  ownerContext?: {
    noOpenWork: boolean;
    emergencyLoaded: boolean;
    evidenceLoaded: boolean;
    hasWork: boolean;
    hasVerifiedWork?: boolean;
    fetching: boolean;
  };
}) {
  const { api, session } = useSession();
  const report = sourceReport ?? work!;
  const responsibility = useIncidentQuery<{ staffId: string | null; available: boolean }>(
    role === 'Owner' && !!sourceReport && !work && ownerContext?.noOpenWork
      ? '/api/v1/work-orders/assignment?locationId=' + report.locationId
      : null,
  );
  const pendingCost = emergencyActions.some(
    (entry) => entry.requestedCost != null && entry.costApproved == null,
  );
  const pendingCostOptions = emergencyActions.flatMap((entry, index) =>
    entry.requestedCost != null && entry.costApproved == null
      ? [{ id: entry.id, label: emergencyCostLabel(entry, index, emergencyHistory) }]
      : [],
  );
  const emergencyDecisions = [
    ...(sourceReport?.emergencySafetyStatus === 'Safe' &&
    sourceReport.emergencyRepairRequired !== true &&
    !pendingCost
      ? [{ id: 'ConfirmAndClose', label: 'Xác nhận an toàn và đóng sự cố' }]
      : []),
    ...(sourceReport?.emergencySafetyStatus !== 'Uncontrolled'
      ? [{ id: 'ConfirmAndRepair', label: 'Xác nhận kiểm soát và chuyển sửa chữa' }]
      : []),
    { id: 'RequireRework', label: 'Yêu cầu Staff ứng phó lại' },
  ];
  const available =
    role === 'Owner'
      ? work
        ? workActions(work, role, session?.userId ?? '').filter(
            (id) =>
              work.status !== 'PendingVerification' ||
              (id === 'verify' ? verificationReady : ['rework', 'asset-decision'].includes(id)),
          )
        : sourceReport && ownerContext && !ownerContext.fetching
          ? ownerReportActions(
              sourceReport,
              ownerContext.noOpenWork,
              ownerContext.emergencyLoaded,
              pendingCost,
              ownerContext.evidenceLoaded,
              !!responsibility.data?.available &&
                !!responsibility.data.staffId &&
                !responsibility.fetching &&
                !responsibility.error,
              ownerContext.hasWork,
              ownerContext.hasVerifiedWork,
            )
          : []
      : work
        ? workActions(work, role, session?.userId ?? '')
        : sourceReport
          ? incidentActions(sourceReport, role)
          : [];
  const allowed = available.filter(
    (id) =>
      (id !== 'fast-repair-start' ||
        !sourceReport ||
        (!!sourceReport.type && !!sourceReport.category)) &&
      (!actionGroup ||
        (actionGroup === 'proposal') === ['proposal', 'fast-repair-start'].includes(id)),
  );
  const [action, setAction] = useState(''),
    [values, setValues] = useState<Record<string, string>>({});
  const [showMore, setShowMore] = useState(false);
  const [photos, setPhotos] = useState<IncidentPhoto[]>([]),
    [confirmed, setConfirmed] = useState(false);
  const [confirmDecision, setConfirmDecision] = useState(false);
  // Staff xác nhận bằng hộp thoại (bố cục mới) thay cho ô tick; vẫn bắt buộc một bước xác nhận.
  const dialogConfirmed = useRef(false);
  const [assetPicker, setAssetPicker] = useState(false);
  const [assetLabel, setAssetLabel] = useState('');
  const [drafts, setDrafts] = useState(
    () =>
      new Map<
        string,
        { values: Record<string, string>; photos: IncidentPhoto[]; assetLabel: string }
      >(),
  );
  useIncidentDraftGuard(
    photos.length > 0 ||
      Object.values(values).some((value) => !!value.trim()) ||
      Array.from(drafts.values()).some(
        (draft) =>
          draft.photos.length > 0 || Object.values(draft.values).some((value) => !!value.trim()),
      ),
  );
  const mutation = useIncidentMutation();
  const policy = useIncidentQuery<{ version: number; activeCategories: string[] }>(
    action === 'fast-repair-start' || allowed.includes('fast-repair-start')
      ? '/api/v1/work-orders/fast-repair-policy'
      : null,
  );
  const actions: string[] = allowed.filter(
    (id) =>
      id !== 'fast-repair-start' ||
      (policy.data?.activeCategories.length ?? 0) > 0 ||
      action === id,
  );
  const [originalPage, setOriginalPage] = useState(1);
  // Snapshot a report version after this form's own uploads, then retain it on ambiguous retries.
  const versions = useRef(new Map<string, number>());
  const assignment = role === 'Owner' && action === 'reassign';
  const assignments = useWorkspaceQuery<Assignment[]>(
    assignment ? `/api/v1/staff-location-assignments?locationId=${report.locationId}` : null,
  );
  const [staffPage, setStaffPage] = useState(1);
  const staff = useWorkspaceQuery<IncidentPage<EligibleStaff>>(
    assignment ? '/api/v1/staff?page=' + staffPage + '&pageSize=100' : null,
  );
  const today = businessToday();
  const staffChoices = (staff.data?.items ?? [])
    .filter(
      (s) =>
        s.isActive &&
        s.employment?.status === 'Active' &&
        s.employment.startDate <= today &&
        (!s.employment.endDate || s.employment.endDate >= today) &&
        assignments.data?.some(
          (a) => a.staffUserId === s.userId && a.startDate <= today && a.endDate >= today,
        ),
    )
    .map((s) => ({ id: s.userId, label: s.fullName || s.email }));
  const set = (key: string, value: string) => {
    setValues((previous) => ({ ...previous, [key]: value }));
    setConfirmed(false);
  };
  const field = (key: string, label: string, numeric = false, multiline = false) => (
    <Input
      key={key}
      label={label}
      value={values[key] ?? ''}
      onChange={(value) => set(key, value)}
      numeric={numeric && key !== 'cost'}
      money={key === 'cost'}
      multiline={multiline}
      disabled={mutation.busy}
    />
  );
  const needsPhotos = [
    'proposal',
    'cost-adjustments',
    'progress',
    'submit',
    'direct-completion',
    'emergency-actions',
    'emergency-response/submit',
    'report-photo',
  ].includes(action);
  const linkedAssetId = action === 'submit' ? work?.assetId : (work?.assetId ?? report.assetId);
  const assetOutcome =
    !!linkedAssetId &&
    ['submit', 'direct-completion', ...(work ? ['cancel'] : [])].includes(action);
  const showSubmitVarianceReason =
    action === 'submit' &&
    !!work &&
    /^\d+$/.test(values.cost?.trim() ?? '') &&
    Number.isSafeInteger(Number(values.cost)) &&
    Number(values.cost) <= completionCostLimit(work) &&
    requiresCompletionVariance(work, Number(values.cost));
  const singleTapStart = (id: string) => role === 'Staff' && id === 'start';
  const draftKey = (id: string) => JSON.stringify([report.id, work?.id, id]);
  const activeAction = action;
  const activeValues = values;
  const activePhotos = photos;
  async function execute(action = activeAction, values = activeValues, photos = activePhotos) {
    if (
      !api ||
      !session?.roles.some((value) => value === role) ||
      !action ||
      !actions.includes(action) ||
      (!singleTapStart(action) && !confirmed && !dialogConfirmed.current)
    )
      return;
    dialogConfirmed.current = false;
    const signature = JSON.stringify([
      report.id,
      work?.id,
      report.version,
      work?.version,
      action,
      values,
      photos.map((p) => p.id),
    ]);
    const result = await mutation.run(signature, async (key, signal, progress) => {
      const client = incidentClient(api);
      const required = (name: string, label: string, max = 8000) => {
        const value = values[name]?.trim() ?? '';
        if (!value || value.length > max)
          throw new UserFeedbackError(`${label}: cần nhập nội dung, tối đa ${max} ký tự.`);
        return value;
      };
      const evidenceIds: string[] = [];
      const kind: EvidenceKind =
        action === 'proposal'
          ? 'Inspection'
          : action === 'direct-completion'
            ? 'Direct'
            : action === 'emergency-actions'
              ? 'EmergencyAction'
              : action === 'emergency-response/submit'
                ? 'EmergencyResponse'
                : action === 'report-photo'
                  ? 'Report'
                  : 'Completion';
      // Validate all scalar inputs BEFORE any evidence upload.
      let input:
        | IncidentCommands[keyof IncidentCommands]
        | WorkCommands[keyof WorkCommands]
        | { version: number; approve: boolean; reason: string };
      const version = work?.version ?? report.version;
      const outcome = {
        assetCondition:
          assetOutcome && action !== 'submit'
            ? required('assetCondition', 'Hiện trạng tài sản', 1000)
            : null,
        assetStatus:
          assetOutcome && action !== 'submit'
            ? Number(required('assetStatus', 'Chọn trạng thái tài sản'))
            : 0,
      };
      switch (action) {
        case 'fast-repair-start': {
          if (
            policy.fetching ||
            policy.error ||
            !policy.data?.activeCategories.includes(values.fastCategory)
          )
            throw new UserFeedbackError('Chọn nhóm sửa nhanh đang được kích hoạt.');
          const estimatedCompletionAt = required('completionAt', 'Dự kiến hoàn thành');
          if (!(Date.parse(estimatedCompletionAt) > Date.now()))
            throw new UserFeedbackError('Mốc hoàn thành phải sau thời điểm hiện tại.');
          input = {
            version,
            category: required('fastCategory', 'Nhóm sửa nhanh'),
            inspectionResult: required('inspection', 'Kết quả kiểm tra'),
            solution: required('solution', 'Cách xử lý'),
            estimatedCompletionAt,
            estimatedCost: 0,
            usesMaterials: false,
          };
          break;
        }
        case 'fast-repair-fallback':
          input = { version, note: required('note', 'Lý do cần phương án thông thường') };
          break;
        case 'asset-proposal':
          input = {
            version,
            assetId: values.assetId?.trim() || null,
            name: values.assetId?.trim() ? null : required('assetName', 'Tên tài sản', 200),
            category: values.assetId?.trim()
              ? null
              : required('assetCategory', 'Loại tài sản', 100),
            condition: values.assetId?.trim()
              ? null
              : required('assetCondition', 'Hiện trạng', 1000),
            reason: required('reason', 'Lý do đề xuất', 2000),
          };
          break;
        case 'asset-decision':
          if (!['true', 'false'].includes(values.approve))
            throw new UserFeedbackError('Chọn xác nhận hoặc từ chối.');
          input = {
            version,
            approve: values.approve === 'true',
            reason: required('reason', 'Lý do', 2000),
          };
          break;
        case 'work-orders':
          if (
            !responsibility.data?.available ||
            !responsibility.data.staffId ||
            responsibility.fetching ||
            responsibility.error
          )
            throw new UserFeedbackError(
              'Cơ sở chưa có Staff đủ điều kiện hoặc cần tải lại phân công.',
            );
          if (!['ProposalRequired', 'DirectExecution'].includes(values.assignmentMode))
            throw new UserFeedbackError('Chọn cách giao việc.');
          input = {
            version,
            description: required('description', 'Nội dung công việc', 8000),
            expectedOutcome: required('expectedOutcome', 'Kết quả yêu cầu', 4000),
            targetCompletionAt: targetDate(required('target', 'Hạn hoàn thành')),
            assignmentMode: values.assignmentMode as 'ProposalRequired' | 'DirectExecution',
            ...(values.assignmentMode === 'DirectExecution'
              ? {
                  directCostLimit: vnd(required('cost', 'Hạn mức chi phí')),
                }
              : {}),
          };
          break;
        case 'reassign':
          if (
            assignments.error ||
            staff.error ||
            assignments.fetching ||
            staff.fetching ||
            !staffChoices.some((item) => item.id === values.staffId)
          )
            throw new UserFeedbackError('Chọn nhân viên có phân công hợp lệ.');
          input = {
            version,
            staffId: required('staffId', 'Nhân viên'),
            reason: required('reason', 'Lý do', 2000),
          };
          break;
        case 'revoke':
          input = { version, reason: required('reason', 'Lý do', 2000) };
          break;
        case 'proposal': {
          const estimatedCompletionAt = required('completionAt', 'Dự kiến hoàn thành');
          if (!(Date.parse(estimatedCompletionAt) > Date.now()))
            throw new UserFeedbackError('Mốc hoàn thành phải sau thời điểm hiện tại.');
          input = {
            version,
            inspectionResult: required('inspection', 'Kết quả kiểm tra'),
            solution: required('solution', 'Phương án'),
            estimatedCompletionAt,
            estimatedCost: integer(values.cost ?? '', 'Chi phí dự kiến', false),
            evidenceIds,
          };
          break;
        }
        case 'plan-decision':
          required('approve', 'Chọn quyết định');
          input = {
            version,
            approve: values.approve === 'true',
            reason:
              values.approve === 'false'
                ? required('reason', 'Lý do', 2000)
                : values.reason?.trim() || null,
            vendor: values.vendor?.trim() || null,
          };
          break;
        case 'verify':
          input = { version };
          break;
        case 'direct-completion':
          if (!photos.length) throw new UserFeedbackError('Cần ít nhất một ảnh kết quả.');
          input = {
            version,
            actualCost: integer(required('cost', 'Chi phí thực tế'), 'Chi phí thực tế')!,
            result: required('result', 'Kết quả xử lý'),
            evidenceIds,
            ...outcome,
          };
          break;
        case 'emergency-actions': {
          if (!photos.length)
            throw new UserFeedbackError('Cần ít nhất một ảnh ghi nhận tình huống khẩn cấp.');
          const cost = integer(values.cost ?? '', 'Chi phí đề nghị', false);
          input = {
            version,
            note: required('note', 'Hành động đã thực hiện'),
            evidenceIds,
            // 0 đ nghĩa là không phát sinh chi phí: không tạo khoản chờ Owner quyết định.
            requestedCost: cost ? cost : null,
          };
          break;
        }
        case 'emergency-response/submit': {
          if (!photos.length)
            throw new UserFeedbackError('Cần ít nhất một ảnh minh chứng kết quả ứng phó khẩn cấp.');
          const safetyStatus = required('safetyStatus', 'Tình trạng an toàn') as
            'Safe' | 'TemporarilyContained' | 'Uncontrolled';
          const remainingRisk = values.remainingRisk?.trim() || null;
          if (safetyStatus !== 'Safe' && !remainingRisk)
            throw new UserFeedbackError(
              'Cần mô tả nguy cơ còn tồn tại khi khu vực chưa an toàn hoàn toàn.',
            );
          if (values.repairRequired !== 'true' && values.repairRequired !== 'false')
            throw new UserFeedbackError('Chọn rõ có cần sửa chữa sau ứng phó hay không.');
          input = {
            version,
            result: required('result', 'Kết quả ứng phó', 4000),
            safetyStatus,
            remainingRisk,
            repairRequired: values.repairRequired === 'true',
            evidenceIds,
          };
          break;
        }
        case 'emergency-response/decision': {
          if (!emergencyDecisions.some((option) => option.id === values.decision))
            throw new UserFeedbackError('Chọn quyết định hợp lệ.');
          const reason = required('reason', 'Lý do quyết định', 2000);
          input = {
            version,
            decision: values.decision as 'ConfirmAndClose' | 'ConfirmAndRepair' | 'RequireRework',
            reason,
          };
          break;
        }
        case 'cost-decision':
          required('entryId', 'Khoản chi phí');
          if (
            !emergencyActions.some(
              (entry) =>
                entry.id === values.entryId &&
                entry.requestedCost != null &&
                entry.costApproved == null,
            )
          )
            throw new UserFeedbackError('Khoản chi phí không còn chờ quyết định.');
          if (!['true', 'false'].includes(values.approve))
            throw new UserFeedbackError('Chọn phê duyệt hoặc từ chối.');
          input = {
            version,
            approve: values.approve === 'true',
            reason: required('reason', 'Lý do', 2000),
          };
          break;
        case 'start':
        case 'acknowledge':
          input = { version };
          break;
        case 'progress':
          input = { version, note: required('note', 'Nội dung cập nhật'), evidenceIds };
          break;
        case 'cost-adjustments': {
          const requestedCost = integer(required('cost', 'Tổng chi phí đề xuất mới'), 'Chi phí')!;
          if (
            !work ||
            requestedCost <=
              (work.effectiveCostLimit ?? work.directCostLimit ?? work.estimatedCost ?? 0)
          )
            throw new UserFeedbackError('Mức đề xuất mới phải cao hơn chi phí đã duyệt.');
          input = {
            version,
            requestedCost,
            reason: required('reason', 'Lý do phát sinh', 2000),
            evidenceIds,
          };
          break;
        }
        case 'cost-adjustment-decision':
          if (!['true', 'false'].includes(values.approve))
            throw new UserFeedbackError('Chọn quyết định.');
          input = {
            version,
            approve: values.approve === 'true',
            reason:
              values.approve === 'false'
                ? required('reason', 'Lý do', 2000)
                : values.reason?.trim() || null,
          };
          break;
        case 'submit': {
          if (!work) throw new UserFeedbackError('Không tìm thấy lệnh sửa chữa cần gửi kết quả.');
          if (!photos.length)
            throw new UserFeedbackError('Cần ít nhất một ảnh kết quả cho lần gửi nghiệm thu này.');
          const actualCost = integer(required('cost', 'Chi phí thực tế'), 'Chi phí thực tế')!;
          const limit = completionCostLimit(work);
          if (actualCost > limit)
            throw new UserFeedbackError(
              'Chi phí thực tế không được vượt hạn mức đã duyệt. Hãy gửi đề nghị bổ sung chi phí.',
            );
          const costVarianceReason = requiresCompletionVariance(work, actualCost)
            ? required('variance', 'Lý do chênh lệch chi phí', 2000)
            : null;
          const linkedAsset = !!linkedAssetId;
          const assetStatus = linkedAsset
            ? Number(required('assetStatus', 'Chọn trạng thái tài sản'))
            : 0;
          if (linkedAsset && ![0, 1, 3].includes(assetStatus))
            throw new UserFeedbackError('Chọn trạng thái tài sản hợp lệ.');
          input = {
            version,
            result: required('result', 'Kết quả sửa chữa', 4000),
            actualCost,
            costVarianceReason,
            assetCondition: null,
            assetStatus,
            evidenceIds,
          };
          break;
        }
        case 'rework': {
          const reason = required('reason', 'Lý do yêu cầu làm lại', 2000);
          input = { version, note: reason };
          break;
        }
        case 'report-photo':
          if (!photos.length) throw new UserFeedbackError('Chọn ảnh báo cáo.');
          input = { version };
          break;
        default:
          input = {
            version,
            reason: required('reason', 'Lý do', 2000),
            ...(action === 'duplicate'
              ? { duplicateOfId: required('duplicateOfId', 'Chọn báo cáo gốc') }
              : {}),
            ...(work?.assetId ? outcome : {}),
          };
      }
      for (const [index, photo] of photos.entries()) {
        progress(`Đang tải ảnh ${index + 1}/${photos.length}…`);
        const result = await client.upload(
          sourceReport?.id ?? null,
          work?.id ?? null,
          kind,
          photo,
          key(`upload:${report.id}:${work?.id ?? ''}:${kind}:${photo.id}`),
          signal,
        );
        if (!result.resourceId)
          throw new UserFeedbackError('Máy chủ chưa trả mã ảnh. Tải lại để kiểm tra.');
        evidenceIds.push(result.resourceId);
      }
      if (action === 'report-photo')
        return { incidentId: report.id, workOrderId: null, resourceId: evidenceIds[0] };
      if (!work && photos.length) {
        if (!versions.current.has(signature))
          versions.current.set(signature, (await client.get(report.id, signal)).version);
        input.version = versions.current.get(signature)!;
      }
      progress('Đang gửi thao tác…');
      if (action === 'cost-decision')
        return client.costDecision(
          report.id,
          values.entryId,
          input as { version: number; approve: boolean; reason: string },
          key('command'),
          signal,
        );
      if (action === 'cost-adjustment-decision' && work) {
        const pending = work.costAdjustments?.find((item) => item.status === 'Pending');
        if (!pending) throw new UserFeedbackError('Yêu cầu không còn chờ duyệt.');
        return client.costAdjustmentDecision(
          work.id,
          pending.id,
          input as WorkCommands['cost-adjustment-decision'],
          key('command'),
          signal,
        );
      }
      if (work)
        return client.workCommand(
          work.id,
          action as keyof WorkCommands,
          input as WorkCommands[keyof WorkCommands],
          key('command'),
          signal,
        );
      return client.command(
        report.id,
        action as keyof IncidentCommands,
        input as IncidentCommands[keyof IncidentCommands],
        key('command'),
        signal,
      );
    });
    if (result) {
      setDrafts((previous) => {
        const next = new Map(previous);
        next.delete(draftKey(action));
        return next;
      });
      versions.current.delete(signature);
      setAction('');
      setValues({});
      setPhotos([]);
      setConfirmed(false);
      setAssetLabel('');
      setAssetPicker(false);
    }
  }
  const originals = useIncidentQuery<import('../../services/incidents').IncidentPage<Incident>>(
    action === 'duplicate'
      ? `${incidentRoot}?locationId=${report.locationId}${report.roomId ? '&roomId=' + report.roomId : ''}${report.assetId ? '&assetId=' + report.assetId : ''}&page=${originalPage}&pageSize=20`
      : null,
  );
  if (!actions.length) return null;
  const primaryAction =
    role === 'Owner'
      ? actions.includes('cost-adjustment-decision')
        ? 'cost-adjustment-decision'
        : actions.includes('cost-decision')
          ? 'cost-decision'
          : actions.includes('asset-decision')
            ? 'asset-decision'
            : actions.includes('plan-decision')
              ? 'plan-decision'
              : actions.includes('verify')
                ? 'verify'
                : actions.includes('reassign')
                  ? 'reassign'
                  : actions[0]
      : work
        ? actions.includes('start')
          ? 'start'
          : work.status === 'Assigned' && actions.includes('fast-repair-start')
            ? 'fast-repair-start'
            : work.status === 'InProgress' && actions.includes('submit')
              ? 'submit'
              : actions.includes('proposal')
                ? 'proposal'
                : actions[0]
        : role === 'Tenant' && actions.includes('report-photo')
          ? 'report-photo'
          : actions[0];
  const showPrimaryAlternatives =
    actionGroup === 'execution' ||
    (role === 'Staff' && work?.status === 'InProgress') ||
    (role === 'Owner' && work?.status === 'PendingVerification');
  const selectAction = (id: string) => {
    if (mutation.busy) return;
    if (singleTapStart(id)) {
      void execute(id, {}, []);
      return;
    }
    const nextDrafts = new Map(drafts);
    if (action) nextDrafts.set(draftKey(action), { values, photos, assetLabel });
    const draft = nextDrafts.get(draftKey(id));
    nextDrafts.delete(draftKey(id));
    setDrafts(nextDrafts);
    setAction(id);
    setOriginalPage(1);
    setValues(
      draft?.values ??
        (id === 'work-orders'
          ? {
              description: sourceReport?.description ?? '',
              assignmentMode: 'ProposalRequired',
              cost: '0',
            }
          : id === 'cost-decision' && pendingCostOptions.length === 1
            ? { entryId: pendingCostOptions[0].id }
            : id === 'proposal' || id === 'fast-repair-start'
              ? { completionAt: incidentLocalTime(undefined, 60) }
              : id === 'cost-adjustments' && action === 'submit'
                ? { cost: values.cost ?? '' }
                : {}),
    );
    setPhotos(draft?.photos ?? []);
    setConfirmed(false);
    setShowMore(false);
    setAssetPicker(false);
    setAssetLabel(draft?.assetLabel ?? '');
  };
  return (
    <Box style={role === 'Staff' ? staffPanelBox : undefined}>
      {role === 'Owner' ? (
        <Heading title="Xem xét kết quả" />
      ) : (
        <Text style={staffPanelKicker}>THAO TÁC CỦA BẠN</Text>
      )}
      {allowed.includes('fast-repair-start') && policy.loading && (
        <Text>Đang kiểm tra nhóm sửa chữa nhanh được Owner kích hoạt…</Text>
      )}
      {allowed.includes('fast-repair-start') && !!policy.error && (
        <Text style={ui.red}>
          Không tải được chính sách sửa nhanh. Bạn vẫn có thể gửi phương án sửa chữa thông thường.
        </Text>
      )}
      {!action && role === 'Staff' ? (
        <>
          <Action
            minHeight={52}
            disabled={mutation.busy}
            loading={singleTapStart(primaryAction) && mutation.busy}
            onPress={() => selectAction(primaryAction)}
          >
            {names[primaryAction]}
          </Action>
          <StaffActionGrid
            disabled={mutation.busy}
            onSelect={selectAction}
            items={actions
              .filter((id) => id !== primaryAction)
              .map((id) => ({ id, label: names[id] }))}
          />
        </>
      ) : !action ? (
        <>
          <Action
            disabled={mutation.busy}
            loading={singleTapStart(primaryAction) && mutation.busy}
            onPress={() => selectAction(primaryAction)}
          >
            {names[primaryAction]}
          </Action>
          {actions.length > 1 &&
            showPrimaryAlternatives &&
            actions
              .filter((id) => id !== primaryAction)
              .map((id) => (
                <Action
                  key={id}
                  secondary
                  disabled={mutation.busy}
                  onPress={() => selectAction(id)}
                >
                  {names[id]}
                </Action>
              ))}
          {actions.length > 1 && !showPrimaryAlternatives && (
            <>
              <Button compact mode="text" onPress={() => setShowMore((value) => !value)}>
                {showMore ? 'Ẩn thao tác khác' : 'Thao tác khác'}
              </Button>
              {showMore &&
                actions
                  .filter((id) => id !== primaryAction)
                  .map((id) => (
                    <Action
                      key={id}
                      secondary
                      disabled={mutation.busy}
                      onPress={() => selectAction(id)}
                    >
                      {names[id]}
                    </Action>
                  ))}
            </>
          )}
        </>
      ) : (
        <>
          <Text>{names[action]}</Text>
          <Button compact mode="text" disabled={mutation.busy} onPress={() => selectAction('')}>
            Quay lại chọn thao tác
          </Button>
        </>
      )}
      <IncidentActionSheet
        visible={!!action}
        title={names[action] || 'Thao tác'}
        closeDisabled={mutation.busy}
        onClose={() => selectAction('')}
      >
        {assignment && (
          <>
            {(assignments.loading || staff.loading) && (
              <Text>Đang tải nhân viên được phân công…</Text>
            )}
            {(assignments.error || staff.error) && (
              <>
                <Text style={ui.red}>{assignments.error || staff.error}</Text>
                <Action
                  secondary
                  onPress={() => {
                    assignments.reload();
                    staff.reload();
                  }}
                >
                  Tải lại nhân viên
                </Action>
              </>
            )}
            <ChoiceField
              label="Nhân viên tại cơ sở"
              value={values.staffId ?? ''}
              disabled={mutation.busy}
              options={staffChoices.map((s) => ({ id: s.id, label: s.label }))}
              onChange={(id) => set('staffId', id)}
            />
            {!assignments.fetching &&
              !staff.fetching &&
              !assignments.error &&
              !staff.error &&
              !staffChoices.length && (
                <Text>
                  Không có nhân viên đang làm việc và được phân công hợp lệ trên trang này.
                </Text>
              )}
            {staff.data && (
              <Pagination
                page={staffPage}
                total={staff.data.totalCount}
                pageSize={100}
                loading={staff.fetching || mutation.busy}
                onChange={(page) => {
                  setStaffPage(page);
                  set('staffId', '');
                }}
              />
            )}
          </>
        )}
        {action === 'work-orders' && (
          <>
            <Text>Tự động giao cho nhân viên đang phụ trách cơ sở.</Text>
            {field('description', 'Nội dung công việc', false, true)}
            {field('expectedOutcome', 'Kết quả yêu cầu', false, true)}
            {field('target', 'Hạn hoàn thành (dd/MM/yyyy HH:mm)')}
            <ChoiceField
              label="Cách giao việc"
              value={values.assignmentMode ?? ''}
              onChange={(value) => set('assignmentMode', value)}
              options={[
                { id: 'ProposalRequired', label: 'Khảo sát và đề xuất phương án' },
                { id: 'DirectExecution', label: 'Thực hiện trực tiếp' },
              ]}
              disabled={mutation.busy}
            />
            {values.assignmentMode === 'DirectExecution' &&
              field('cost', 'Hạn mức chi phí được duyệt (VND)', true)}
          </>
        )}
        {[
          'reject',
          'duplicate',
          'cancel',
          'revoke',
          'resolve',
          'reassign',
          'plan-decision',
          'cost-decision',
          'emergency-response/decision',
        ].includes(action) && field('reason', 'Lý do quyết định', false, true)}
        {action === 'emergency-response/decision' && (
          <ChoiceField
            label="Kết quả ứng phó"
            value={values.decision ?? ''}
            onChange={(value) => set('decision', value)}
            options={emergencyDecisions}
            disabled={mutation.busy}
          />
        )}
        {action === 'duplicate' && (
          <>
            <Text style={ui.red}>{originals.error}</Text>
            <ChoiceField
              label="Báo cáo gốc cùng vị trí/tài sản"
              value={values.duplicateOfId ?? ''}
              disabled={mutation.busy}
              options={(originals.data?.items ?? [])
                .filter(
                  (i) =>
                    i.id !== report.id &&
                    i.roomId === report.roomId &&
                    i.assetId === report.assetId &&
                    i.commonArea === report.commonArea &&
                    !['Duplicate', 'Rejected', 'Cancelled'].includes(i.status),
                )
                .map((i) => ({ id: i.id, label: i.code }))}
              onChange={(id) => set('duplicateOfId', id)}
            />
            <QueryState {...originals} />
            {originals.data && (
              <Pagination
                page={originalPage}
                total={originals.data.totalCount}
                loading={originals.loading || mutation.busy}
                onChange={(page) => {
                  setOriginalPage(page);
                  set('duplicateOfId', '');
                }}
              />
            )}
          </>
        )}
        {action === 'proposal' && (
          <>
            {field('inspection', 'Kết quả kiểm tra', false, true)}
            {field('solution', 'Phương án sửa chữa', false, true)}
            <IncidentDateTimeField
              label="Dự kiến hoàn thành"
              value={values.completionAt ?? ''}
              onChange={(value) => set('completionAt', value)}
              disabled={mutation.busy}
            />
            {!!work &&
              Date.parse(values.completionAt ?? '') > Date.parse(work.targetCompletionAt) && (
                <Text style={ui.red}>Dự kiến vượt hạn hoàn thành Owner giao.</Text>
              )}
            {field('cost', 'Chi phí dự kiến (VND, tùy chọn)', true)}
          </>
        )}
        {action === 'fast-repair-start' && (
          <>
            <Text>Chi phí 0 VND, không sử dụng vật tư. Owner sẽ nghiệm thu kết quả.</Text>
            <QueryState {...policy} />
            <ChoiceField
              label="Nhóm sửa nhanh đã kích hoạt"
              value={values.fastCategory ?? ''}
              onChange={(value) => set('fastCategory', value)}
              options={(policy.data?.activeCategories ?? []).map((id) => ({ id, label: id }))}
            />
            {policy.data?.activeCategories.length === 0 && (
              <Text>
                Owner chưa kích hoạt nhóm sửa nhanh. Gửi phương án sửa chữa để được duyệt.
              </Text>
            )}
            {field('inspection', 'Kết quả kiểm tra', false, true)}
            {field('solution', 'Cách xử lý không dùng vật tư', false, true)}
            <IncidentDateTimeField
              label="Dự kiến hoàn thành"
              value={values.completionAt ?? ''}
              onChange={(value) => set('completionAt', value)}
              disabled={mutation.busy}
            />
          </>
        )}
        {action === 'fast-repair-fallback' &&
          field('note', 'Lý do cần chi phí hoặc vật tư', false, true)}
        {action === 'asset-proposal' && (
          <>
            <Text>{assetLabel || 'Đề xuất tạo tài sản mới hoặc chọn tài sản đã quản lý.'}</Text>
            <Button disabled={mutation.busy} onPress={() => setAssetPicker(true)}>
              Chọn tài sản đã quản lý
            </Button>
            {!!values.assetId && (
              <Button
                disabled={mutation.busy}
                onPress={() => {
                  set('assetId', '');
                  setAssetLabel('');
                }}
              >
                Đề xuất tài sản mới
              </Button>
            )}
            {assetPicker && (
              <IncidentLookupDialog<ReportingAsset>
                title="Chọn tài sản đúng phòng hoặc khu vực"
                prefix={`/api/v1/incidents/reporting-assets?locationId=${report.locationId}${report.roomId ? '&roomId=' + report.roomId : ''}&`}
                load={(client, path, signal) => client.request(path, { signal })}
                identity={(asset) => asset.assetId}
                label={(asset) => `${asset.name} · ${assetCategoryText(asset.category)}`}
                icon={(asset) => assetCategoryIcon(asset.category)}
                matches={(asset) =>
                  asset.roomId === report.roomId &&
                  (report.roomId !== null || asset.commonArea === report.commonArea) &&
                  asset.status !== 'Retired'
                }
                selected={(asset) => asset.assetId === values.assetId}
                choose={(asset) => {
                  set('assetId', asset.assetId);
                  setAssetLabel(asset.name);
                  setAssetPicker(false);
                }}
                close={() => setAssetPicker(false)}
              />
            )}
            {!values.assetId?.trim() && (
              <>
                {field('assetName', 'Tên tài sản mới')}
                {field('assetCategory', 'Loại tài sản')}
                {field('assetCondition', 'Hiện trạng tài sản', false, true)}
              </>
            )}
            {field('reason', 'Lý do đề xuất', false, true)}
          </>
        )}
        {action === 'asset-decision' && (
          <>
            <Text>
              {work?.proposedAssetName || 'Tài sản mới được đề xuất'} ·{' '}
              {work?.proposedAssetCategory} · {work?.proposedAssetCondition}
            </Text>
            <ChoiceField
              label="Quyết định tài sản"
              value={values.approve ?? ''}
              onChange={(value) => set('approve', value)}
              options={[
                { id: 'true', label: 'Xác nhận' },
                { id: 'false', label: 'Từ chối' },
              ]}
            />
            {field('reason', 'Lý do quyết định', false, true)}
          </>
        )}
        {['plan-decision', 'cost-decision'].includes(action) && (
          <ChoiceField
            label="Quyết định phê duyệt"
            value={values.approve ?? ''}
            disabled={mutation.busy}
            options={[
              { id: 'true', label: 'Phê duyệt' },
              { id: 'false', label: 'Từ chối' },
            ]}
            onChange={(value) => set('approve', value)}
          />
        )}
        {action === 'plan-decision' && field('vendor', 'Đơn vị sửa chữa (tùy chọn)')}
        {action === 'cost-decision' && (
          <ChoiceField
            label="Khoản chi phí chờ duyệt"
            value={values.entryId ?? ''}
            disabled={mutation.busy}
            options={pendingCostOptions}
            onChange={(id) => set('entryId', id)}
          />
        )}
        {['progress', 'emergency-actions'].includes(action) &&
          field(
            'note',
            action === 'emergency-actions'
              ? 'Biện pháp an toàn đã thực hiện và khó khăn còn gặp phải'
              : 'Nội dung cập nhật',
            false,
            true,
          )}
        {action === 'emergency-response/submit' && (
          <>
            {field('result', 'Kết quả ứng phó đã thực hiện', false, true)}
            <ChoiceField
              label="Tình trạng an toàn hiện tại"
              value={values.safetyStatus ?? ''}
              disabled={mutation.busy}
              options={[
                { id: 'Safe', label: 'Đã an toàn, không còn nguy cơ' },
                { id: 'TemporarilyContained', label: 'Đã cô lập tạm thời, còn việc cần khắc phục' },
                { id: 'Uncontrolled', label: 'Chưa kiểm soát được nguy cơ' },
              ]}
              onChange={(value) => set('safetyStatus', value)}
            />
            {!!values.safetyStatus &&
              values.safetyStatus !== 'Safe' &&
              field('remainingRisk', 'Nguy cơ còn tồn tại và biện pháp kiểm soát', false, true)}
            <ChoiceField
              label="Có cần sửa chữa sau ứng phó không?"
              value={values.repairRequired ?? ''}
              disabled={mutation.busy}
              options={[
                { id: 'false', label: 'Không cần sửa chữa' },
                { id: 'true', label: 'Cần tạo lệnh sửa chữa' },
              ]}
              onChange={(value) => set('repairRequired', value)}
            />
            <Text style={ui.muted}>
              Gửi kết quả sẽ chuyển hồ sơ sang Owner xác nhận. Bạn không thể tự đóng sự cố.
            </Text>
          </>
        )}
        {action === 'rework' && field('reason', 'Lý do yêu cầu làm lại', false, true)}
        {action === 'cost-adjustments' && (
          <>
            <CostInfo
              label="Chi phí được duyệt"
              value={incidentMoney(
                work?.effectiveCostLimit ?? work?.directCostLimit ?? work?.estimatedCost ?? 0,
              )}
            />
            {field('cost', 'Tổng chi phí đề xuất mới (VND)', true)}
            {field('reason', 'Lý do phát sinh', false, true)}
          </>
        )}
        {action === 'cost-adjustment-decision' && (
          <>
            {work?.costAdjustments
              ?.filter((item) => item.status === 'Pending')
              .map((item) => (
                <Box key={item.id}>
                  <Text>Đã duyệt: {incidentMoney(item.previousCost)}</Text>
                  <Text>Đề xuất mới: {incidentMoney(item.requestedCost)}</Text>
                  <Text>{item.reason}</Text>
                </Box>
              ))}
            <ChoiceField
              label="Quyết định bổ sung chi phí"
              value={values.approve ?? ''}
              onChange={(value) => set('approve', value)}
              options={[
                { id: 'true', label: 'Phê duyệt' },
                { id: 'false', label: 'Từ chối' },
              ]}
              disabled={mutation.busy}
            />
            {field('reason', 'Ý kiến Owner', false, true)}
          </>
        )}
        {['direct-completion', 'emergency-actions'].includes(action) && (
          <>
            {field(
              'cost',
              action === 'emergency-actions'
                ? 'Chi phí đề nghị (VND, tùy chọn)'
                : 'Chi phí thực tế (VND, nhập 0 nếu không có)',
              true,
            )}
            {action !== 'emergency-actions' && field('result', 'Kết quả xác nhận', false, true)}
          </>
        )}
        {action === 'submit' && (
          <>
            <CostInfo
              label={
                work?.assignmentMode === 'DirectExecution'
                  ? 'Hạn mức chi phí được duyệt'
                  : 'Chi phí dự kiến đã duyệt'
              }
              value={incidentMoney(work ? completionCostLimit(work) : null)}
            />
            {field('result', 'Kết quả sửa chữa', false, true)}
            {field('cost', 'Chi phí thực tế (VND)', true)}
            {actions.includes('cost-adjustments') &&
              !!work &&
              Number(values.cost) > completionCostLimit(work) && (
                <Action secondary onPress={() => selectAction('cost-adjustments')}>
                  Chi phí vượt hạn mức — đề nghị bổ sung
                </Action>
              )}
            {showSubmitVarianceReason &&
              field('variance', 'Lý do chênh lệch chi phí so với dự toán', false, true)}
          </>
        )}
        {assetOutcome && (
          <>
            {action !== 'submit' &&
              field('assetCondition', 'Hiện trạng tài sản sau xử lý', false, true)}
            <ChoiceField
              label="Trạng thái tài sản sau xử lý"
              value={values.assetStatus ?? ''}
              disabled={mutation.busy}
              options={[
                { id: '0', label: 'Hoạt động' },
                { id: '1', label: 'Cần sửa' },
                { id: '3', label: 'Ngừng sử dụng' },
              ]}
              onChange={(v) => set('assetStatus', v)}
            />
          </>
        )}
        {needsPhotos && (
          <IncidentEvidencePicker
            required={[
              'submit',
              'report-photo',
              'direct-completion',
              'emergency-actions',
              'emergency-response/submit',
            ].includes(action)}
            value={photos}
            onChange={(next) => {
              setPhotos(next);
              setConfirmed(false);
            }}
            disabled={mutation.busy}
          />
        )}
        {!!action && (
          <>
            {role !== 'Staff' && (
              <Checkbox.Item
                mode="android"
                label="Tôi đã kiểm tra thông tin và xác nhận gửi thao tác này"
                status={confirmed ? 'checked' : 'unchecked'}
                disabled={mutation.busy}
                onPress={() => setConfirmed(!confirmed)}
              />
            )}
            <Action
              minHeight={role === 'Owner' ? 48 : 52}
              loading={mutation.busy}
              disabled={(role !== 'Staff' && !confirmed) || mutation.busy}
              onPress={() =>
                role === 'Owner' || role === 'Staff' ? setConfirmDecision(true) : void execute()
              }
            >
              {mutation.busy ? 'Đang gửi cập nhật…' : names[action]}
            </Action>
          </>
        )}
        {!!mutation.progress && <Text accessibilityRole="status">{mutation.progress}</Text>}
        {!!mutation.error && (
          <Text accessibilityRole="alert" style={ui.red}>
            {mutation.error}
          </Text>
        )}
      </IncidentActionSheet>
      <Portal>
        <Dialog
          visible={confirmDecision}
          onDismiss={() => !mutation.busy && setConfirmDecision(false)}
        >
          <Dialog.Title>{names[action] || 'Xác nhận quyết định'}</Dialog.Title>
          <Dialog.Content>
            {action === 'cost-decision' && (
              <Text>
                {values.approve === 'true'
                  ? 'Phê duyệt'
                  : values.approve === 'false'
                    ? 'Từ chối'
                    : 'Chưa chọn quyết định'}{' '}
                ·{' '}
                {pendingCostOptions.find((option) => option.id === values.entryId)?.label ??
                  'Chưa chọn khoản chi phí'}
              </Text>
            )}
            <Text>
              {role === 'Staff'
                ? 'Gửi thao tác này? Hãy kiểm tra lại nội dung và ảnh minh chứng trước khi gửi.'
                : action === 'verify'
                  ? 'Xác nhận nghiệm thu kết quả và thông tin Staff đã gửi?'
                  : action === 'rework'
                    ? 'Gửi yêu cầu Staff thực hiện lại theo lý do đã nhập?'
                    : 'Gửi quyết định sau khi đã kiểm tra phương án, kết quả và ảnh minh chứng?'}
            </Text>
          </Dialog.Content>
          <Dialog.Actions>
            <Button
              contentStyle={{ minHeight: 48 }}
              disabled={mutation.busy}
              onPress={() => setConfirmDecision(false)}
            >
              Quay lại
            </Button>
            <Button
              contentStyle={{ minHeight: 48 }}
              disabled={mutation.busy}
              loading={mutation.busy}
              onPress={() => {
                setConfirmDecision(false);
                if (role === 'Staff') dialogConfirmed.current = true;
                void execute();
              }}
            >
              Xác nhận gửi
            </Button>
          </Dialog.Actions>
        </Dialog>
      </Portal>
      {!action && !!mutation.progress && (
        <Text accessibilityRole="status">{mutation.progress}</Text>
      )}
      {!action && !!mutation.error && (
        <Text accessibilityRole="alert" style={ui.red}>
          {mutation.error}
        </Text>
      )}
    </Box>
  );
}
