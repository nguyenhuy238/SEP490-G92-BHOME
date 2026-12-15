import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import {
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { Directory, File, Paths } from 'expo-file-system';
import {
  Button,
  Icon,
  IconButton,
  ProgressBar,
  RadioButton,
  SegmentedButtons,
  Text,
  TouchableRipple,
} from 'react-native-paper';
import {
  businessToday,
  contractClient,
  contractError,
  displayContractDate,
  mutationKeys,
  type ContractView,
  type HandoverAsset,
  type InspectionPreparation,
  type MoveOut,
} from '../../../../../../packages/client-core/src/contracts';
import { handoverQuantity } from '../../../../../../packages/client-core/src/handoverForm';
import type { MeterTask } from '../../../../../../packages/client-core/src/meter';
import {
  formatInstant,
  formatMeterReading,
} from '../../../../../../packages/client-core/src/localization';
import { Action, Box, Heading, Pill, Row, ui } from '../../../components/WorkspaceKit';
import { CameraCapture } from '../../../components/CameraCapture';
import { FloatingDemoPhotoButton } from '../../../components/FloatingDemoPhotoButton';
import { Input } from '../../../components/WorkflowControls';
import { useLocalSamplePhoto, samplePhotoBytes } from '../../../lib/localSamplePhoto';
import { ContractInitialMeterTasks } from '../handover/ContractInitialMeterTasks';
import { ContractEvidence } from '../ContractEvidence';
import { MeterProcessingOverlay, MeterTaskScreen } from '../../../app/meter';
import { roomHandoverChecks, type MoveInRoomCheckStatus } from '../../../services/moveInHandover';
import { useWorkspace } from '../../workspace/WorkspaceProvider';
import { useWorkspaceQuery } from '../../workspace/useWorkspaceQuery';
import { useSession } from '../../../lib/SessionProvider';
import type { Named } from '../../../lib/api';
import { randomUUID } from '../../../lib/randomUUID';
import { showSuccess } from '../../../lib/toast';
import { colors } from '../../../theme/theme';
import { operationalTasks, type OperationalTask } from '../../../services/operationalTasks';
import { draftToLocal, type InspectionDraft, type DraftPatch } from './moveOutInspectionDraft';
import { useWorkspaceInlineHeader } from '../../../components/WorkspaceHeaderContext';
import { queryPolicies } from '../../../lib/queryPolicies';

function MoveOutHeading({
  roomNumber,
  onBack,
  disabled = false,
}: {
  roomNumber?: string;
  onBack: () => void;
  disabled?: boolean;
}) {
  useWorkspaceInlineHeader(true);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <IconButton
        icon="arrow-left"
        accessibilityLabel="Quay lại"
        disabled={disabled}
        onPress={onBack}
        style={{ margin: 0 }}
      />
      <Text variant="titleMedium" style={[wizardStyles.compactTitle, { flex: 1 }]}>
        Kiểm tra trả phòng{roomNumber ? ` · phòng ${roomNumber}` : ''}
      </Text>
    </View>
  );
}

const guidPattern = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const sections = [
  'Ghi chỉ số điện nước',
  'Kiểm tra hiện trạng phòng',
  'Kiểm kê tài sản',
  'Chìa khóa thu lại',
] as const;
const statuses = [
  { id: 'Passed', label: 'Đạt' },
  { id: 'Issue', label: 'Có vấn đề' },
  { id: 'NotApplicable', label: 'Không áp dụng' },
];
const assetStatuses = [
  { value: 'Good', label: 'Đủ' },
  { value: 'Missing', label: 'Thiếu' },
  { value: 'Damaged', label: 'Hỏng' },
] as const;

// Local-development artwork only; it must never be presented as real evidence.
function moveOutDemoJpeg(): Uint8Array<ArrayBuffer> {
  return samplePhotoBytes();
}
type Assignment = {
  contractId: string;
  roomId: string;
  roomNumber: string;
  locationName: string;
  status: string;
  proposedDate?: string;
  scheduledAt: string | null;
};
type InspectionRecord = {
  contract: ContractView;
  moveOut: MoveOut;
  preparation: InspectionPreparation;
};

type InspectionErrorField = 'status' | 'notes' | 'quantity' | 'photo';
type InspectionErrors = Partial<Record<InspectionErrorField, string>>;

class InspectionFieldError extends Error {
  constructor(
    readonly field: InspectionErrorField,
    message: string,
  ) {
    super(message);
  }
}
const wizardStyles = StyleSheet.create({
  root: { gap: 12 },
  phoneRoot: { padding: 12, minWidth: 0, gap: 12 },
  header: { gap: 9 },
  section: { gap: 12 },
  sectionPanel: {
    gap: 12,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    padding: 12,
    backgroundColor: '#f8fafc',
    minWidth: 0,
  },
  workList: { gap: 8 },
  conditionField: { gap: 4 },
  conditionOptions: { gap: 6 },
  conditionOption: { borderWidth: 1, borderRadius: 10, borderColor: colors.border, minHeight: 44 },
  conditionSelected: { backgroundColor: colors.tint, borderColor: colors.blue },
  photoField: { gap: 6 },
  workRow: {
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: '#ffffff',
    borderRadius: 12,
    padding: 14,
    minHeight: 66,
    flexShrink: 0,
  },
  phoneWorkRow: { padding: 10, minHeight: 62 },
  rowContent: { flexDirection: 'row', alignItems: 'center', gap: 12, minWidth: 0 },
  rowText: { flex: 1, minWidth: 0, gap: 3 },
  rowTitle: { fontWeight: '700', color: '#14213d' },
  rowDetail: { color: '#5a6a84', lineHeight: 19, flexShrink: 1 },
  comparisonPair: { flexDirection: 'row', gap: 8, alignItems: 'stretch' },
  comparisonCell: {
    flex: 1,
    minWidth: 0,
    borderWidth: 1,
    borderRadius: 10,
    borderColor: colors.border,
    backgroundColor: colors.tint,
    gap: 5,
    padding: 10,
  },
  physicalItem: {
    gap: 10,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
  },
  progress: { height: 6, borderRadius: 6, backgroundColor: colors.tint },
  compactTitle: { fontWeight: '700', color: '#14213d' },
  compactSummary: { flexDirection: 'row', gap: 8, flexWrap: 'wrap', alignItems: 'flex-start' },
  compactSummaryTitle: { flex: 1, minWidth: 0 },
  modalOverlay: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 12,
    backgroundColor: 'rgba(13, 26, 49, 0.62)',
  },
  modalCard: {
    width: '100%',
    maxWidth: 620,
    maxHeight: '93%',
    borderRadius: 16,
    backgroundColor: '#ffffff',
    overflow: 'hidden',
  },
  modalHeader: {
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  modalBody: { padding: 18, paddingBottom: 30, gap: 14 },
  modalFooter: {
    flexDirection: 'row',
    gap: 8,
    padding: 12,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  phoneModalOverlay: { padding: 4, justifyContent: 'flex-end' },
  phoneModalCard: { maxHeight: '100%', borderRadius: 12 },
  phoneModalHeader: { paddingHorizontal: 12, paddingTop: 12, paddingBottom: 8 },
  phoneModalBody: { padding: 12, paddingBottom: 22, gap: 12 },
  phoneModalFooter: { padding: 8, gap: 6 },
  photoGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  photoTile: {
    width: '47%',
    minWidth: 116,
    maxWidth: 210,
    flexGrow: 1,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: '#ffffff',
    padding: 4,
    overflow: 'hidden',
  },
  removePhoto: {
    position: 'absolute',
    top: 2,
    right: 2,
    margin: 0,
    width: 36,
    height: 36,
    backgroundColor: '#ffffff',
    borderRadius: 18,
  },
});

export function StaffMoveOutInspectionScreen() {
  const { contractId, taskId } = useLocalSearchParams<{ contractId?: string; taskId?: string }>();
  const { api, session } = useSession();
  const { role, preview, staffLocationId, go } = useWorkspace();
  const allowed = role === 'Staff' && !preview && !!session?.roles.includes('Staff');
  const selectedId =
    typeof contractId === 'string' && guidPattern.test(contractId) ? contractId : '';
  const selectedTaskId = typeof taskId === 'string' && guidPattern.test(taskId) ? taskId : '';
  const task = useWorkspaceQuery<OperationalTask>(
    allowed && selectedId && selectedTaskId
      ? `/api/v1/operational-tasks/${encodeURIComponent(selectedTaskId)}`
      : null,
    { notifyError: false, cache: queryPolicies.tasks },
  );
  const assignments = useWorkspaceQuery<Assignment[]>(
    allowed && staffLocationId ? '/api/v1/contracts/move-out-assignments' : null,
    { notifyError: false, cache: queryPolicies.contracts },
  );
  const rooms = useWorkspaceQuery<Named[]>(
    allowed && staffLocationId
      ? `/api/v1/capture/locations/${encodeURIComponent(staffLocationId)}/rooms`
      : null,
    { notifyError: false, cache: queryPolicies.rooms },
  );
  const client = useMemo(
    () => (api ? contractClient((path, init, type) => api.request(path, init, type)) : null),
    [api],
  );
  const taskClient = useMemo(() => (api ? operationalTasks(api) : null), [api]);
  const [startBusy, setStartBusy] = useState(false);
  const [startError, setStartError] = useState('');
  const startLock = useRef(false);
  const [startKeys] = useState(() => mutationKeys(randomUUID));
  const beginWork = async () => {
    if (
      startLock.current ||
      !validTask ||
      workOrder?.status !== 'Assigned' ||
      workOrder.notYetDue ||
      !taskClient
    )
      return;
    const body = { version: workOrder.version, note: '', evidenceIds: [] as string[] };
    const scope = 'staff-move-out-start';
    startLock.current = true;
    setStartBusy(true);
    setStartError('');
    try {
      const started = await taskClient.act(
        workOrder.id,
        'start',
        body.version,
        body.note,
        body.evidenceIds,
        startKeys.get(scope, body),
      );
      if (started.status !== 'InProgress')
        throw new Error('Máy chủ chưa xác nhận đã bắt đầu nhiệm vụ.');
      startKeys.confirmed(scope, body);
      api?.queryCache.invalidate(['tasks', 'contracts']);
      task.reload();
      showSuccess('Đã bắt đầu kiểm tra trả phòng.');
    } catch (cause) {
      setStartError(contractError(cause));
      task.reload();
    } finally {
      startLock.current = false;
      setStartBusy(false);
    }
  };
  const [revision, setRevision] = useState(0);
  const [response, setResponse] = useState<{
    key: string;
    record: InspectionRecord | null;
    error: string;
  } | null>(null);
  const key = `${selectedId}:${staffLocationId}:${revision}`;
  const authorizedRoomIds = new Set((rooms.data ?? []).map((room) => room.id));
  const locationAssignments = (assignments.data ?? []).filter((item) =>
    authorizedRoomIds.has(item.roomId),
  );
  const assigned = locationAssignments.find((item) => item.contractId === selectedId);
  const workOrder = task.data;
  const validTask =
    !!workOrder &&
    workOrder.id === selectedTaskId &&
    workOrder.locationId === staffLocationId &&
    workOrder.title.startsWith('Kiểm tra trả phòng') &&
    workOrder.target?.contractId === selectedId &&
    workOrder.target?.roomId === assigned?.roomId;
  const isAssignedWorker =
    workOrder?.status !== 'InProgress' ||
    (!!session?.userId && workOrder.currentResponsibleStaffUserId === session.userId);
  const assignmentReady =
    !!assigned &&
    allowed &&
    !!staffLocationId &&
    !!rooms.data &&
    validTask &&
    isAssignedWorker &&
    workOrder.status === 'InProgress';
  const reloadAssignments = assignments.reload;
  const reloadRooms = rooms.reload;
  const reloadTask = task.reload;
  const reloadQueue = useCallback(() => {
    reloadAssignments();
    reloadRooms();
  }, [reloadAssignments, reloadRooms]);
  useFocusEffect(
    useCallback(() => {
      setRevision((value) => value + 1);
      // The loaded checklist stays mounted when Staff returns from a Final
      // meter capture. A transient assignment refresh would discard every
      // locally entered room, asset and key observation.
      if (!selectedId) reloadQueue();
      if (selectedTaskId) reloadTask();
    }, [reloadQueue, reloadTask, selectedId, selectedTaskId, setRevision]),
  );
  useEffect(() => {
    if (!assignmentReady || !selectedId || !client) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const [contract, moveOut, preparation] = await Promise.all([
          client.get(selectedId, controller.signal),
          client.moveOut(selectedId, controller.signal),
          client.inspectionPreparation(selectedId, controller.signal),
        ]);
        if (controller.signal.aborted) return;
        if (
          contract.id !== selectedId ||
          contract.locationId !== staffLocationId ||
          contract.roomId !== assigned.roomId
        )
          throw new Error('Nhiệm vụ không thuộc cơ sở đang chọn.');
        setResponse({ key, record: { contract, moveOut, preparation }, error: '' });
      } catch (cause) {
        if (!controller.signal.aborted)
          setResponse({ key, record: null, error: contractError(cause) });
      }
    })();
    return () => controller.abort();
  }, [assigned?.roomId, assignmentReady, client, key, selectedId, staffLocationId]);
  if (!allowed) return <Text>Chỉ nhân viên có quyền tại cơ sở mới được kiểm tra trả phòng.</Text>;
  if (!staffLocationId) return <Text>Chọn cơ sở được phân công để xem kiểm tra trả phòng.</Text>;
  if (contractId && !selectedId) return <Text>Mã hợp đồng trả phòng không hợp lệ.</Text>;
  if (taskId && !selectedTaskId) return <Text>Mã nhiệm vụ kiểm tra trả phòng không hợp lệ.</Text>;
  if (assignments.error || rooms.error)
    return (
      <Box>
        <Text style={ui.red}>{assignments.error || rooms.error}</Text>
        <Action secondary onPress={reloadQueue}>
          Tải lại công việc
        </Action>
      </Box>
    );
  if (assignments.loading || rooms.loading || !rooms.data)
    return <Text>Đang tải công việc trả phòng tại cơ sở…</Text>;
  if (!selectedId)
    return (
      <Box>
        <Heading
          title="Kiểm tra trả phòng"
          detail="Mở nhiệm vụ trong mục Bàn giao / Trả phòng để bắt đầu"
        />
        <Action onPress={() => go('staff-handovers', { tab: 'MoveOut' })}>
          Xem nhiệm vụ trả phòng
        </Action>
      </Box>
    );
  if (!assigned)
    return (
      <Box>
        <Text style={ui.red}>
          Hợp đồng này hiện không nằm trong danh sách nhiệm vụ của cơ sở đang chọn.
        </Text>
        <Action secondary onPress={() => go('staff-handovers', { tab: 'MoveOut' })}>
          Về công việc tại cơ sở
        </Action>
      </Box>
    );
  if (!selectedTaskId)
    return (
      <Box>
        <Text>
          Hãy mở nhiệm vụ kiểm tra trả phòng từ mục Bàn giao / Trả phòng để xác nhận bắt đầu.
        </Text>
        <Action onPress={() => go('staff-handovers', { tab: 'MoveOut' })}>
          Đến danh sách trả phòng
        </Action>
      </Box>
    );
  if (task.error)
    return (
      <Box>
        <Text accessibilityRole="alert" style={ui.red}>
          {task.error}
        </Text>
        <Action secondary onPress={task.reload}>
          Tải lại nhiệm vụ
        </Action>
      </Box>
    );
  if (task.loading || !workOrder) return <Text>Đang kiểm tra trạng thái nhiệm vụ trả phòng…</Text>;
  if (!validTask)
    return <Text accessibilityRole="alert">Nhiệm vụ không thuộc hợp đồng hoặc cơ sở này.</Text>;
  if (!isAssignedWorker)
    return (
      <Box>
        <Text accessibilityRole="alert">
          Nhân viên khác đang xử lý nhiệm vụ này. Chỉ người đã bắt đầu mới có thể cập nhật kết quả
          kiểm tra.
        </Text>
        <Action secondary onPress={() => go('staff-handovers', { tab: 'MoveOut' })}>
          Về danh sách công việc
        </Action>
      </Box>
    );
  if (workOrder.notYetDue)
    return (
      <Box>
        <MoveOutHeading
          roomNumber={assigned.roomNumber}
          onBack={() => go('staff-handovers', { tab: 'MoveOut' })}
        />
        <Pill tone="neutral">Chưa đến ngày làm nhiệm vụ</Pill>
        <Text style={ui.muted}>
          {workOrder.availableOn
            ? `Có thể bắt đầu từ ${workOrder.availableOn.split('-').reverse().join('/')}.`
            : 'Vui lòng quay lại khi đến ngày làm nhiệm vụ.'}
        </Text>
        <Action secondary onPress={() => go('staff-handovers', { tab: 'MoveOut' })}>
          Về danh sách trả phòng
        </Action>
      </Box>
    );
  if (workOrder.status !== 'InProgress')
    return (
      <Box>
        <MoveOutHeading
          roomNumber={assigned.roomNumber}
          disabled={startBusy}
          onBack={() => go('staff-handovers', { tab: 'MoveOut' })}
        />
        <Pill
          tone={
            workOrder.status === 'Assigned'
              ? 'amber'
              : workOrder.status === 'PendingVerification'
                ? 'green'
                : 'neutral'
          }
        >
          {workOrder.status === 'Assigned'
            ? 'Cần làm'
            : workOrder.status === 'PendingVerification'
              ? 'Chờ chủ trọ duyệt'
              : 'Đã kết thúc'}
        </Pill>
        <Text style={workOrder.status === 'PendingVerification' ? ui.green : ui.muted}>
          {workOrder.status === 'Assigned'
            ? 'Hãy bấm Bắt đầu công việc trong nhiệm vụ để mở 4 phần kiểm tra.'
            : workOrder.status === 'PendingVerification'
              ? 'Đã gửi kết quả kiểm tra cho chủ trọ xem xét. Bạn sẽ được thông báo nếu cần bổ sung.'
              : 'Nhiệm vụ đã kết thúc. Không thể cập nhật kết quả kiểm tra.'}
        </Text>
        {!!startError && (
          <Text accessibilityRole="alert" style={ui.red}>
            {startError}
          </Text>
        )}
        {workOrder.status === 'Assigned' && (
          <Action disabled={startBusy} onPress={() => void beginWork()}>
            Bắt đầu công việc
          </Action>
        )}
      </Box>
    );
  const current = response?.key.startsWith(`${selectedId}:${staffLocationId}:`) ? response : null;
  if (!current) return <Text>Đang tải hiện trạng và chỉ số chốt trả phòng…</Text>;
  if (current.error || !current.record)
    return (
      <Box>
        <Text style={ui.red}>{current.error || 'Không tải được dữ liệu kiểm tra trả phòng.'}</Text>
        <Action secondary onPress={() => setRevision((v) => v + 1)}>
          Tải lại kết quả kiểm tra
        </Action>
      </Box>
    );
  return (
    <InspectionForm
      key={`${selectedId}:${current.record.moveOut.id}`}
      data={current.record}
      client={client!}
      taskId={selectedTaskId}
      refresh={() => {
        setRevision((v) => v + 1);
        assignments.reload();
        task.reload();
        api?.queryCache.invalidate(['tasks', 'contracts']);
      }}
    />
  );
}

function InspectionForm({
  data,
  client,
  taskId,
  refresh,
}: {
  data: InspectionRecord;
  client: NonNullable<ReturnType<typeof contractClient>>;
  taskId: string;
  refresh: () => void;
}) {
  const { contract, moveOut, preparation } = data;
  const { resetScroll, go } = useWorkspace();
  const { width } = useWindowDimensions();
  const compactPhone = width < 540;
  const [step, setStep] = useState<number | null>(null);
  const [activeItem, setActiveItem] = useState<string | null>(null);
  const [meterTask, setMeterTask] = useState<{
    id: string;
    label: string;
    utilityType: 0 | 1;
  } | null>(null);
  const [meterRevision, setMeterRevision] = useState(0);
  const [meterBusy, setMeterBusy] = useState(false);
  const [meterReady, setMeterReady] = useState(false);
  const [meterProvisionError, setMeterProvisionError] = useState('');
  const [latestFinalReadings, setLatestFinalReadings] = useState<
    InspectionPreparation['finalReadings'] | null
  >(null);
  const finalReadings = latestFinalReadings ?? preparation.finalReadings;
  const [values, setValues] = useState<Record<string, string>>({});
  const [photos, setPhotos] = useState<Record<string, string[]>>({});
  const [draft, setDraft] = useState<InspectionDraft | null>(null);
  const [draftLoading, setDraftLoading] = useState(true);
  const [draftError, setDraftError] = useState('');
  const [draftReload, setDraftReload] = useState(0);
  const canLoadDraft = moveOut.status === 'Approved' && businessToday() >= moveOut.proposedDate;
  const draftPath = `/api/v1/contracts/${encodeURIComponent(contract.id)}/move-out/inspection-draft`;
  useEffect(() => {
    if (!canLoadDraft) return;
    const controller = new AbortController();
    void client.transport<InspectionDraft>(draftPath, { signal: controller.signal }).then(
      (result) => {
        if (controller.signal.aborted) return;
        if (
          result.contractId !== contract.id ||
          result.status !== 'Draft' ||
          !Number.isInteger(result.version)
        ) {
          setDraftError('Phiếu nháp không hợp lệ. Hãy thử tải lại.');
          setDraftLoading(false);
          return;
        }
        const restored = draftToLocal(result);
        setDraft(result);
        setValues(restored.values);
        setPhotos(restored.photos);
        setDraftError('');
        setDraftLoading(false);
      },
      (cause) => {
        if (controller.signal.aborted) return;
        setDraftError(contractError(cause));
        setDraftLoading(false);
      },
    );
    return () => controller.abort();
  }, [canLoadDraft, client, contract.id, draftPath, draftReload]);
  const [photoPreviews, setPhotoPreviews] = useState<
    Record<string, { uri: string; dispose: () => void }>
  >({});
  const previewCleanup = useRef(photoPreviews);
  useEffect(() => {
    const previous = previewCleanup.current;
    for (const [id, preview] of Object.entries(previous)) {
      if (!photoPreviews[id]) preview.dispose();
    }
    previewCleanup.current = photoPreviews;
  }, [photoPreviews]);
  useEffect(() => {
    const heldPreviews = previewCleanup;
    return () => {
      for (const preview of Object.values(heldPreviews.current)) preview.dispose();
    };
  }, []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [showItemErrors, setShowItemErrors] = useState(false);
  const [photoError, setPhotoError] = useState('');
  const [notice, setNotice] = useState('');
  const lock = useRef(false);
  const meterReturnLock = useRef(false);
  const meterEnsureLock = useRef(false);
  const [keys] = useState(() => mutationKeys(randomUUID));
  const groups = preparation.inspectionGroups ?? preparation.baseline?.snapshot.assets ?? [];
  const baseline = preparation.baseline?.snapshot;
  const openingAsset = (assetId: string) =>
    baseline?.assets.find((asset) => asset.id === assetId) ?? null;
  const noAssetsConfirmed =
    preparation.inventory?.noAssetsConfirmed ?? baseline?.noAssetsConfirmed ?? false;
  const editable = moveOut.status === 'Approved' && businessToday() >= moveOut.proposedDate;
  // Inspection is a physical Move-Out observation, not an extension of Move-In.
  // A missing historical handover only removes comparison data; it does not
  // prevent Staff from photographing, checking and saving what exists today.
  const ensureFinalMeterTasks = useCallback(async () => {
    if (!editable || meterEnsureLock.current) return;
    meterEnsureLock.current = true;
    setMeterReady(false);
    setMeterProvisionError('');
    const scope = 'staff-move-out-ensure-final-meter-tasks';
    const identity = { taskId, date: businessToday() };
    try {
      const ids = await client.transport<string[]>(
        `/api/v1/operational-tasks/${encodeURIComponent(taskId)}/final-meter-tasks/ensure`,
        {
          method: 'POST',
          headers: { 'Idempotency-Key': keys.get(scope, identity) },
        },
      );
      if (!Array.isArray(ids) || ids.some((id) => !guidPattern.test(id)))
        throw new Error('Máy chủ chưa trả về nhiệm vụ Final hợp lệ.');
      keys.confirmed(scope, identity);
      if (ids.length === 0)
        throw new Error(
          'Phòng chưa có công tơ điện/nước đang hoạt động. chủ trọ cần cấu hình công tơ trước khi chốt chỉ số.',
        );
      setMeterRevision((value) => value + 1);
      setMeterReady(true);
    } catch (cause) {
      setMeterProvisionError(
        cause instanceof Error && !('status' in cause) ? cause.message : contractError(cause),
      );
    } finally {
      meterEnsureLock.current = false;
    }
  }, [client, editable, keys, taskId]);
  useEffect(() => {
    if (step !== 0 || meterReady || meterProvisionError) return;
    // Provision asynchronously: state changes belong to the network response,
    // not to the synchronous effect phase during the initial step render.
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled) void ensureFinalMeterTasks();
    });
    return () => {
      cancelled = true;
    };
  }, [step, meterReady, meterProvisionError, ensureFinalMeterTasks]);
  const confirmed = draft ? draftToLocal(draft) : { values: {}, photos: {} };
  const confirmedValues = confirmed.values;
  const confirmedPhotos = (bucket: string) => confirmed.photos[bucket] ?? [];
  const getPhotos = (bucket: string) => photos[bucket] ?? [];
  const expectedAssetQuantity = (asset: HandoverAsset) =>
    openingAsset(asset.id)?.handedOverQuantity ??
    asset.handedOverQuantity ??
    asset.configuredQuantity ??
    (asset.physicalAssets?.length
      ? asset.physicalAssets.reduce((sum, part) => sum + part.quantity, 0)
      : undefined);
  function assetResult(asset: HandoverAsset) {
    const condition = values[`asset-${asset.id}`]?.trim() ?? '';
    if (!assetStatuses.some((entry) => entry.value === condition))
      throw new InspectionFieldError('status', `Chọn tình trạng của tài sản: ${asset.name}.`);
    const current = values[`${asset.id}.observedQuantity`] ?? '';
    const openingQuantity = openingAsset(asset.id)?.handedOverQuantity;
    const expected = expectedAssetQuantity(asset);
    const hasCount = expected != null;
    const result = hasCount
      ? (() => {
          let count: number;
          try {
            count = handoverQuantity(current.trim(), `${asset.name} · Số lượng lúc trả`);
          } catch (cause) {
            throw new InspectionFieldError(
              'quantity',
              cause instanceof Error ? cause.message : 'Nhập số lượng lúc trả hợp lệ.',
            );
          }
          if (count > expected)
            throw new InspectionFieldError(
              'quantity',
              `Số lượng thực tế không được vượt ${expected}.`,
            );
          if (condition === 'Good' && count !== expected)
            throw new InspectionFieldError('quantity', `Tài sản Đạt phải đủ ${expected}.`);
          if (condition === 'Missing' && count >= expected)
            throw new InspectionFieldError(
              'quantity',
              'Chọn Thiếu khi số lượng thực tế ít hơn số dự kiến.',
            );
          return {
            id: asset.id,
            condition,
            observedQuantity: count,
            ...(openingQuantity == null
              ? {}
              : { missingQuantity: Math.max(0, openingQuantity - count) }),
          };
        })()
      : { id: asset.id, condition };
    return result;
  }
  const set = (name: string, value: string) => {
    setValues((prior) => ({ ...prior, [name]: value }));
    setError('');
  };
  const readingId = (type: 0 | 1) =>
    values[type === 0 ? 'electricityReadingId' : 'waterReadingId'] ?? '';
  const generalCompleted = confirmedPhotos('general').length > 0;
  const roomCheckCompleted = (code: string) => {
    const status = confirmedValues[`room.${code}.status`];
    return (
      status === 'NotApplicable' ||
      ((status === 'Passed' || status === 'Issue') && confirmedPhotos(`room:${code}`).length > 0)
    );
  };
  const roomCompleted =
    generalCompleted && roomHandoverChecks.every(({ code }) => roomCheckCompleted(code));
  const assetIssue = (asset: HandoverAsset, condition: string, actual: number | undefined) => {
    const expected = openingAsset(asset.id)?.handedOverQuantity;
    return (
      !['Tốt', 'Good', 'Passed'].includes(condition) ||
      (actual !== undefined && expected != null && actual !== expected)
    );
  };
  const assetCompleted = groups.length
    ? groups.every((item) => {
        if (confirmedValues[`${item.id}.checked`] !== 'true') return false;
        try {
          const observed = draft?.assets.find((asset) => asset.id === item.id);
          if (!observed || observed.checked === false || !observed.condition) return false;
          return observed.observedQuantity === 0 || confirmedPhotos(`asset:${item.id}`).length > 0;
        } catch {
          return false;
        }
      })
    : noAssetsConfirmed;
  const keyCount = values.keyQuantity ?? '';
  const confirmedKeyCount = confirmedValues.keyQuantity ?? '';
  const openingKeyQuantity = baseline?.accessItems?.find(
    (item) => item.type === 'RoomKey',
  )?.quantity;
  const keyCountChanged =
    openingKeyQuantity != null &&
    /^\d+$/.test(confirmedKeyCount) &&
    Number(confirmedKeyCount) !== openingKeyQuantity;
  const assetIssues = groups.some((asset) => {
    const saved = draft?.assets.find((item) => item.id === asset.id);
    return (
      !!saved &&
      saved.checked !== false &&
      assetIssue(asset, saved.condition, saved.observedQuantity)
    );
  });
  const keysCompleted =
    /^\d+$/.test(confirmedKeyCount) &&
    Number(confirmedKeyCount) <= 100 &&
    confirmedPhotos('keys').length > 0;
  const completedSteps = [
    !!confirmedValues.electricityReadingId && !!confirmedValues.waterReadingId,
    roomCompleted,
    assetCompleted,
    keysCompleted,
  ];
  const inspectedRooms =
    Number(generalCompleted) +
    roomHandoverChecks.filter(({ code }) => roomCheckCompleted(code)).length;
  const inspectedAssets = groups.filter(
    (item) => confirmedValues[`${item.id}.checked`] === 'true',
  ).length;
  const roomIssues = roomHandoverChecks.filter(
    ({ code }) => confirmedValues[`room.${code}.status`] === 'Issue',
  ).length;
  const sectionHasIssue = [false, roomIssues > 0, assetIssues, keyCountChanged];
  const recordedSteps = completedSteps.filter(Boolean).length;
  const recommendedStep = completedSteps.findIndex((complete) => !complete);
  const confirmedElectricity = finalReadings.find(
    (reading) => reading.utilityType === 0 && reading.id === confirmedValues.electricityReadingId,
  );
  const confirmedWater = finalReadings.find(
    (reading) => reading.utilityType === 1 && reading.id === confirmedValues.waterReadingId,
  );
  const selectedRoomCode = activeItem?.startsWith('room:') ? activeItem.slice(5) : '';
  const selectedRoomCheck = roomHandoverChecks.find(({ code }) => code === selectedRoomCode);
  const openingRoomCheck = baseline?.roomChecks?.find((item) => item.code === selectedRoomCode);
  const selectedAssetId = activeItem?.startsWith('asset:') ? activeItem.slice(6) : '';
  const selectedAsset = groups.find((item) => item.id === selectedAssetId);
  const modalTitle =
    activeItem === 'meter'
      ? `Ghi chỉ số ${meterTask?.label.toLocaleLowerCase('vi') ?? 'chốt trả phòng'}`
      : activeItem === 'keys'
        ? 'Chìa khóa thu lại'
        : activeItem === 'general'
          ? 'Hiện trạng chung'
          : (selectedRoomCheck?.label ?? selectedAsset?.name ?? '');
  const isSubmitted = moveOut.status !== 'Approved';
  async function upload(bytes: Uint8Array<ArrayBuffer>, bucket: string) {
    if (busy || !editable || isSubmitted) throw new Error('Nhiệm vụ hiện không cho phép tải ảnh.');
    if (bytes.byteLength > 5 * 1024 * 1024) throw new Error('Ảnh vượt quá 5 MB.');
    if (getPhotos(bucket).length >= 5) throw new Error('Đã đạt giới hạn ảnh cho hạng mục này.');
    setBusy(true);
    setPhotoError('');
    try {
      const file = await client.upload(contract.id, bytes, 'image/jpeg');
      try {
        let preview: { uri: string; dispose: () => void };
        if (Platform.OS === 'web') {
          const uri = URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }));
          preview = { uri, dispose: () => URL.revokeObjectURL(uri) };
        } else {
          const folder = new Directory(Paths.cache, 'bhome-move-out-unsaved-photos');
          folder.create({ idempotent: true, intermediates: true });
          const cached = new File(folder, `${randomUUID()}.jpg`);
          cached.create();
          await cached.write(bytes);
          preview = {
            uri: cached.uri,
            dispose: () => {
              if (cached.exists) cached.delete();
            },
          };
        }
        setPhotoPreviews((current) => ({ ...current, [file.id]: preview }));
      } catch {
        // The private evidence was uploaded successfully; a device preview
        // failure must not discard its identifier or force another upload.
      }
      setPhotos((previous) => ({
        ...previous,
        [bucket]: [...(previous[bucket] ?? []), file.id],
      }));
      setNotice('');
    } catch (cause) {
      const message = contractError(cause);
      setPhotoError(message);
      throw new Error(message, { cause });
    } finally {
      setBusy(false);
    }
  }
  const canUseSample = useLocalSamplePhoto() && Platform.OS === 'web';
  const fieldErrors = showItemErrors && activeItem ? validateItem(activeItem) : {};
  function inlineError(field: InspectionErrorField) {
    const message = fieldErrors[field];
    return message ? (
      <Text accessibilityRole="alert" style={ui.red}>
        {message}
      </Text>
    ) : null;
  }
  function photoSection(bucket: string, label: string) {
    const count = getPhotos(bucket).length;
    return (
      <View testID="move-out-photo-field" style={wizardStyles.photoField}>
        <Text variant="labelMedium">
          {label}
          {count > 0 ? ` · ${count} ảnh` : ''}
        </Text>
        <CameraCapture
          label="Chụp ảnh"
          samplePhoto={!canUseSample}
          presentation="evidence"
          reviewBeforeSubmit
          reviewActionLabel="Dùng ảnh này"
          disabled={busy || !editable || count >= 5}
          onCapture={(bytes) => upload(bytes, bucket)}
        />
        {inlineError('photo')}
        {!!photoError && (
          <Text accessibilityRole="alert" style={ui.red}>
            {photoError}
          </Text>
        )}
        {count > 0 && (
          <View style={wizardStyles.photoGrid}>
            {getPhotos(bucket).map((id, index) => (
              <View key={id} style={wizardStyles.photoTile}>
                {photoPreviews[id] ? (
                  <Image
                    source={{ uri: photoPreviews[id].uri }}
                    accessibilityLabel={`Ảnh minh chứng ${index + 1}`}
                    style={{ width: '100%', height: 108, borderRadius: 8 }}
                    resizeMode="cover"
                  />
                ) : (
                  <ContractEvidence
                    api={client}
                    contractId={contract.id}
                    evidenceId={id}
                    thumbnail
                    thumbnailHeight={108}
                    label={`Ảnh minh chứng ${index + 1}`}
                  />
                )}
                <IconButton
                  icon="close"
                  size={20}
                  accessibilityLabel={`Xóa ảnh minh chứng ${index + 1}`}
                  disabled={busy || !editable}
                  style={wizardStyles.removePhoto}
                  onPress={() => {
                    setPhotos((current) => ({
                      ...current,
                      [bucket]: (current[bucket] ?? []).filter((item) => item !== id),
                    }));
                    setPhotoPreviews((current) => {
                      const next = { ...current };
                      delete next[id];
                      return next;
                    });
                    setNotice('');
                  }}
                />
              </View>
            ))}
          </View>
        )}
      </View>
    );
  }
  function buildBody() {
    if (!editable) throw new Error('Chưa đủ điều kiện kiểm tra trả phòng.');
    const electricity = finalReadings.find(
      (item) => item.id === readingId(0) && item.utilityType === 0,
    );
    const water = finalReadings.find((item) => item.id === readingId(1) && item.utilityType === 1);
    if (!electricity || !water)
      throw new Error('Cần chọn đủ chỉ số điện và nước chốt đã được nhân viên xác nhận.');
    const roomChecks = roomHandoverChecks.map(({ code, label }) => {
      const status = values[`room.${code}.status`] as MoveInRoomCheckStatus | undefined;
      const notes = values[`room.${code}.notes`]?.trim() ?? '';
      const evidenceIds = getPhotos(`room:${code}`);
      if (status !== 'Passed' && status !== 'Issue' && status !== 'NotApplicable')
        throw new Error(`Chưa kiểm tra: ${label}.`);
      if (status !== 'NotApplicable' && !evidenceIds.length)
        throw new Error(`Chụp ít nhất một ảnh: ${label}.`);
      return { code, status, notes, evidenceIds };
    });
    const roomCondition = values.roomCondition?.trim() ?? '';
    const quantity = Number(keyCount);
    if (!keysCompleted) throw new Error('Nhập số chìa khóa thực nhận và chụp ảnh chìa khóa.');
    const evidenceIds = getPhotos('general');
    if (!evidenceIds.length) throw new Error('Chụp ít nhất một ảnh hiện trạng chung.');
    const assets = groups.map((item: HandoverAsset) => {
      const result = assetResult(item);
      if (
        (!('observedQuantity' in result) || result.observedQuantity !== 0) &&
        !getPhotos(`asset:${item.id}`).length
      )
        throw new Error(`Chụp ít nhất một ảnh tài sản: ${item.name}.`);
      return {
        ...result,
        checked: true,
        notes: values[`${item.id}.notes`]?.trim() ?? '',
        evidenceIds: getPhotos(`asset:${item.id}`),
      };
    });
    const notes =
      values.notes?.trim() ||
      'Đã hoàn thành kiểm tra thực tế điện nước, hiện trạng phòng, tài sản và chìa khóa.';
    const allIds = [
      ...evidenceIds,
      ...roomChecks.flatMap((item) => item.evidenceIds),
      ...assets.flatMap((item) => ('evidenceIds' in item ? item.evidenceIds : []) ?? []),
      ...getPhotos('keys'),
    ];
    if (new Set(allIds).size !== allIds.length)
      throw new Error('Một ảnh bằng chứng chỉ được gắn vào một hạng mục.');
    const accessItems = [{ type: 'RoomKey', quantity, notes: values.keyNotes?.trim() ?? '' }];
    return {
      electricityReadingId: electricity.id,
      waterReadingId: water.id,
      roomCondition,
      notes,
      keysAndAccess: `Đã nhận lại ${quantity} chìa khóa phòng.`,
      roomChecks,
      assets,
      accessItems,
      keyEvidenceIds: getPhotos('keys'),
      evidenceIds,
      inventoryToken: preparation.inventory?.stateToken ?? null,
      expectedVersion: moveOut.version,
    };
  }
  function rollbackItem() {
    if (draft) {
      const restored = draftToLocal(draft);
      setValues(restored.values);
      setPhotos(restored.photos);
      const keptIds = new Set(Object.values(restored.photos).flat());
      setPhotoPreviews((current) =>
        Object.fromEntries(Object.entries(current).filter(([id]) => keptIds.has(id))),
      );
    }
    setError('');
    setShowItemErrors(false);
    setPhotoError('');
    setActiveItem(null);
    setMeterTask(null);
  }
  function validateItem(item: string): InspectionErrors {
    const errors: InspectionErrors = {};
    if (item === 'general') {
      const notes = values.roomCondition?.trim() ?? '';
      if (notes.length > 2000) errors.notes = 'Ghi chú không quá 2000 ký tự.';
      if (!getPhotos(item).length) errors.photo = 'Chụp ít nhất một ảnh hiện trạng chung.';
    } else if (item.startsWith('room:')) {
      const code = item.slice(5);
      const check = roomHandoverChecks.find((entry) => entry.code === code);
      if (!check) return errors;
      const status = values[`room.${code}.status`];
      if (!statuses.some((entry) => entry.id === status))
        errors.status = `Hãy chọn kết quả kiểm tra: ${check.label}.`;
      else if (status !== 'NotApplicable' && !getPhotos(item).length)
        errors.photo = `Chụp ít nhất một ảnh: ${check.label}.`;
      if ((values[`room.${code}.notes`]?.trim().length ?? 0) > 2000)
        errors.notes = 'Ghi chú không quá 2000 ký tự.';
    } else if (item.startsWith('asset:')) {
      const asset = groups.find((entry) => entry.id === item.slice(6));
      if (!asset) return errors;
      try {
        const result = assetResult(asset);
        if (
          (!('observedQuantity' in result) || result.observedQuantity !== 0) &&
          !getPhotos(item).length
        )
          errors.photo = 'Chụp ít nhất một ảnh tài sản.';
      } catch (cause) {
        if (cause instanceof InspectionFieldError) errors[cause.field] = cause.message;
        else throw cause;
      }
      if ((values[`${asset.id}.notes`]?.trim().length ?? 0) > 2000)
        errors.notes = 'Ghi chú không quá 2000 ký tự.';
    } else if (item === 'keys') {
      if (!/^\d+$/.test(keyCount) || Number(keyCount) > 100)
        errors.quantity = 'Nhập số chìa khóa lúc trả từ 0 đến 100 (số nguyên).';
      if (!getPhotos(item).length) errors.photo = 'Chụp ít nhất một ảnh chìa khóa.';
      if ((values.keyNotes?.trim().length ?? 0) > 500)
        errors.notes = 'Ghi chú chìa khóa không quá 500 ký tự.';
    }
    return errors;
  }
  function patchForItem(item: string, version: number): DraftPatch {
    if (!editable) throw new Error('Chưa đủ điều kiện kiểm tra trả phòng.');
    if (item === 'general') {
      const roomCondition = values.roomCondition?.trim() ?? '';
      const evidenceIds = getPhotos(item);
      return { version, roomCondition, evidenceIds };
    }
    if (item.startsWith('room:')) {
      const code = item.slice(5);
      const check = roomHandoverChecks.find((entry) => entry.code === code);
      if (!check) throw new Error('Hạng mục hiện trạng phòng không hợp lệ.');
      const status = values[`room.${code}.status`] as MoveInRoomCheckStatus | undefined;
      if (status !== 'Passed' && status !== 'Issue' && status !== 'NotApplicable')
        throw new InspectionFieldError('status', `Hãy chọn kết quả kiểm tra: ${check.label}.`);
      const notes = values[`room.${code}.notes`]?.trim() ?? '';
      const evidenceIds = getPhotos(item);
      return {
        version,
        roomChecks: [{ code, status, notes: notes || null, evidenceIds }],
      };
    }
    if (item.startsWith('asset:')) {
      const asset = groups.find((entry) => entry.id === item.slice(6));
      if (!asset) throw new Error('Hạng mục kiểm kê tài sản không hợp lệ.');
      const evidenceIds = getPhotos(item);
      const result = assetResult(asset);
      const notes = values[`${asset.id}.notes`]?.trim() ?? '';
      return {
        version,
        assets: [{ ...result, checked: true, notes, evidenceIds }],
        ...(preparation.inventory?.stateToken
          ? { inventoryToken: preparation.inventory.stateToken }
          : {}),
      };
    }
    if (item === 'keys') {
      const quantity = Number(keyCount);
      return {
        version,
        accessItems: [{ type: 'RoomKey', quantity, notes: values.keyNotes?.trim() ?? '' }],
        keyEvidenceIds: getPhotos('keys'),
      };
    }
    throw new Error('Hạng mục kiểm tra không hợp lệ.');
  }
  async function writeDraftPatch(patch: DraftPatch): Promise<boolean> {
    if (!draft || draftLoading || lock.current) return false;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      const scope = 'staff-move-out-draft';
      const result = await client.transport<InspectionDraft>(draftPath, {
        method: 'PATCH',
        headers: { 'Idempotency-Key': keys.get(scope, patch) },
        body: JSON.stringify(patch),
      });
      if (
        result.contractId !== contract.id ||
        result.status !== 'Draft' ||
        !Number.isInteger(result.version) ||
        result.version < draft.version
      )
        throw new Error('Máy chủ chưa xác nhận lưu phiếu.');
      if (
        patch.physicalItemEvidence?.some((item) => {
          const confirmed = result.physicalItemEvidence?.find(
            (part) =>
              part.assetId === item.assetId && part.physicalAssetId === item.physicalAssetId,
          );
          return (
            !confirmed ||
            confirmed.notes !== item.notes ||
            confirmed.evidenceIds.length !== item.evidenceIds.length ||
            item.evidenceIds.some((id) => !confirmed.evidenceIds.includes(id))
          );
        })
      )
        throw new Error('Máy chủ chưa xác nhận ảnh riêng của từng tài sản. Hãy kiểm tra lại.');
      keys.confirmed(scope, patch);
      const confirmed = draftToLocal(result);
      setDraft(result);
      setValues(confirmed.values);
      setPhotos(confirmed.photos);
      setShowItemErrors(false);
      setPhotoError('');
      setActiveItem(null);
      setMeterTask(null);
      setNotice('');
      return true;
    } catch (cause) {
      setError(contractError(cause));
      if ((cause as { status?: number })?.status === 409) {
        try {
          const latest = await client.transport<InspectionDraft>(draftPath);
          if (latest.contractId === contract.id && latest.status === 'Draft') {
            setDraft(latest);
            setError(
              activeItem === 'meter'
                ? 'Dữ liệu đã thay đổi. Đóng mục này và mở lại để thử lưu chỉ số.'
                : 'Phiếu đã thay đổi trên máy chủ. Kiểm tra lại mục đang nhập và bấm Lưu tiến độ để lưu với phiên bản mới.',
            );
          }
        } catch {
          setError('Phiếu đã thay đổi. Tải lại màn kiểm tra trước khi lưu tiếp.');
        }
      }
      return false;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function saveItem() {
    if (!draft || draftLoading || !activeItem || lock.current || busy) return;
    try {
      setError('');
      if (Object.keys(validateItem(activeItem)).length) {
        setShowItemErrors(true);
        return;
      }
      await writeDraftPatch(patchForItem(activeItem, draft.version));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Cần hoàn thiện mục trước khi lưu.');
    }
  }
  async function finishMeterTask(selected: { id: string; utilityType: 0 | 1 }) {
    if (meterReturnLock.current || lock.current || !draft || !editable) return;
    meterReturnLock.current = true;
    setBusy(true);
    setError('');
    try {
      // Only the current contract's Final capture is eligible, never a
      // periodic/initial reading or a Final reading from an earlier day.
      const task = await client.transport<MeterTask>(
        `/api/v1/capture/meter-tasks/${encodeURIComponent(selected.id)}`,
      );
      if (
        task.id !== selected.id ||
        task.contractId !== contract.id ||
        task.roomId !== contract.roomId ||
        task.locationId !== contract.locationId ||
        task.purpose !== 2 ||
        task.utilityType !== selected.utilityType ||
        task.readingDate !== businessToday()
      ) {
        throw new Error('Nhiệm vụ Final không thuộc hợp đồng, cơ sở hoặc ngày trả phòng hôm nay.');
      }
      setMeterRevision((value) => value + 1);
      if (task.status !== 2 || !task.confirmedReadingId) {
        setActiveItem(null);
        setMeterTask(null);
        setNotice('Chỉ số chưa được xác nhận, nên chưa lưu vào phiếu trả phòng.');
        return;
      }
      const field = selected.utilityType === 0 ? 'electricityReadingId' : 'waterReadingId';
      if (draft[field] === task.confirmedReadingId) {
        setActiveItem(null);
        setMeterTask(null);
        setNotice('');
        return;
      }
      // The preparation endpoint is the authoritative eligibility projection.
      // Do not trust just a task status or reading ID from local capture state.
      const fresh = await client.inspectionPreparation(contract.id);
      const matching = fresh.finalReadings.find(
        (reading) =>
          reading.id === task.confirmedReadingId && reading.utilityType === selected.utilityType,
      );
      if (!matching)
        throw new Error('Chỉ số Final chưa đủ điều kiện ghi nhận. Hãy tải lại công việc.');
      const patch: DraftPatch =
        selected.utilityType === 0
          ? { version: draft.version, electricityReadingId: matching.id }
          : { version: draft.version, waterReadingId: matching.id };
      const saved = await writeDraftPatch(patch);
      if (saved) {
        setLatestFinalReadings(fresh.finalReadings);
        // The confirmed patch and fresh eligibility projection already contain
        // the new reading. Reloading the parent task here resets the active section.
      }
    } catch (cause) {
      setError(
        cause instanceof Error && !('status' in cause) ? cause.message : contractError(cause),
      );
    } finally {
      meterReturnLock.current = false;
      setBusy(false);
    }
  }
  function closeInspectionItem() {
    if (meterBusy) return;
    if (activeItem === 'meter' && meterTask) {
      void finishMeterTask(meterTask);
    } else {
      rollbackItem();
    }
  }
  async function submit() {
    if (
      lock.current ||
      busy ||
      isSubmitted ||
      draftLoading ||
      !draft ||
      !completedSteps.every(Boolean)
    )
      return;
    let body: ReturnType<typeof buildBody>;
    try {
      body = buildBody();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Dữ liệu kiểm tra chưa đầy đủ.');
      return;
    }
    lock.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const scope = 'staff-move-out-inspection';
      const result = await client.mutate<MoveOut>(
        contract.id,
        'move-out/inspection',
        body,
        keys.get(scope, body),
      );
      if (result.status !== 'Inspected')
        throw new Error('Máy chủ chưa xác nhận đã lưu kết quả kiểm tra trả phòng.');
      keys.confirmed(scope, body);
      setNotice('');
      showSuccess('Đã hoàn tất kiểm tra trả phòng.');
      refresh();
    } catch (cause) {
      if ((cause as { code?: string } | null)?.code === 'request_timeout') {
        // A disconnected response does not prove the server rolled back.
        // Read the authoritative Move-Out state before allowing another submit.
        try {
          const latest = await client.moveOut(contract.id);
          if (latest.status === 'Inspected') {
            keys.confirmed('staff-move-out-inspection', body);
            showSuccess('Đã lưu kết quả kiểm tra.');
            refresh();
            return;
          }
        } catch {
          // Leave the original idempotency key intact for a deliberate retry.
        }
        setError('Chưa xác nhận được kết quả gửi. Tải lại trang để kiểm tra trước khi gửi lại.');
      } else {
        setError(contractError(cause));
      }
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  function workEntry(
    id: string,
    title: string,
    detail: string,
    status: string,
    onPress: () => void,
    done = false,
    issue = false,
  ) {
    return (
      <TouchableRipple
        key={id}
        accessibilityRole="button"
        accessibilityLabel={title}
        disabled={busy || isSubmitted}
        onPress={onPress}
        style={[wizardStyles.workRow, compactPhone && wizardStyles.phoneWorkRow]}
      >
        <View style={wizardStyles.rowContent}>
          <Icon
            source={
              issue
                ? 'alert-circle-outline'
                : done
                  ? 'check-circle-outline'
                  : 'clipboard-text-outline'
            }
            size={23}
            color={issue ? colors.amber : done ? colors.green : colors.blue}
          />
          <View style={wizardStyles.rowText}>
            <Text variant="titleSmall" style={wizardStyles.rowTitle}>
              {title}
            </Text>
            {!!detail && (
              <Text variant="bodySmall" style={wizardStyles.rowDetail}>
                {detail}
              </Text>
            )}
            <Text
              variant="labelSmall"
              style={issue ? { color: colors.amber } : done ? ui.green : ui.muted}
            >
              {status}
            </Text>
          </View>
          <Icon source="chevron-right" size={22} color={colors.blue} />
        </View>
      </TouchableRipple>
    );
  }
  if (!canLoadDraft)
    return (
      <Box>
        <MoveOutHeading
          roomNumber={contract.roomNumber}
          onBack={() => go('staff-handovers', { tab: 'MoveOut' })}
        />
        <Text accessibilityRole="status">
          Nhiệm vụ đã bắt đầu. Bạn có thể kiểm tra từ ngày trả phòng đã duyệt:{' '}
          {displayContractDate(moveOut.proposedDate)}.
        </Text>
      </Box>
    );
  if (draftLoading) return <Text>Đang tải các mục kiểm tra đã lưu…</Text>;
  if (draftError || !draft)
    return (
      <Box>
        <Text accessibilityRole="alert" style={ui.red}>
          {draftError || 'Chưa tải được phiếu nháp kiểm tra trả phòng.'}
        </Text>
        <Action
          secondary
          onPress={() => {
            setDraftLoading(true);
            setDraftError('');
            setDraftReload((current) => current + 1);
          }}
        >
          Tải lại các mục đã lưu
        </Action>
      </Box>
    );
  return (
    <Box style={compactPhone ? wizardStyles.phoneRoot : undefined}>
      <View style={wizardStyles.section}>
        <MoveOutHeading
          roomNumber={contract.roomNumber}
          disabled={busy || meterBusy}
          onBack={() => go('staff-handovers', { tab: 'MoveOut' })}
        />
        <View style={wizardStyles.compactSummary}>
          <Pill tone={isSubmitted ? 'green' : 'amber'}>
            {moveOut.status === 'Inspected'
              ? moveOut.isForced
                ? 'Đã gửi Owner quyết toán'
                : 'Chờ chủ trọ duyệt'
              : 'Đang kiểm tra trả phòng'}
          </Pill>
        </View>
        <Text variant="bodySmall" style={ui.muted}>
          Ngày trả dự kiến: {displayContractDate(moveOut.proposedDate)}
          {moveOut.inspectionScheduledAt
            ? ` · Lịch kiểm tra: ${formatInstant(moveOut.inspectionScheduledAt)}`
            : ''}
        </Text>
        {!editable && !isSubmitted && (
          <Text accessibilityRole="alert" style={ui.red}>
            Chỉ được kiểm tra từ ngày trả phòng đã được duyệt.
          </Text>
        )}
        {preparation.otherTenantsRemain && <Text style={ui.muted}>Phòng vẫn còn người thuê.</Text>}
        {!!error && !activeItem && (
          <Text accessibilityRole="alert" style={ui.red}>
            {error}
          </Text>
        )}
        {!!notice && !activeItem && (
          <Text accessibilityRole="status" style={ui.green}>
            {notice}
          </Text>
        )}
      </View>
      {!isSubmitted && (
        <View
          testID={step !== null ? 'move-out-section-panel' : undefined}
          style={step !== null ? wizardStyles.sectionPanel : wizardStyles.section}
        >
          {step !== null && (
            <Button
              icon="arrow-left"
              mode="outlined"
              disabled={busy}
              style={{ alignSelf: 'flex-start' }}
              onPress={() => {
                setActiveItem(null);
                setStep(null);
                resetScroll?.();
              }}
            >
              Về 4 mục trả phòng
            </Button>
          )}
          <View style={wizardStyles.header}>
            <View style={wizardStyles.compactSummary}>
              <Text variant="titleMedium" style={wizardStyles.compactSummaryTitle}>
                {step === null ? '4 mục trả phòng' : sections[step]}
              </Text>
              {step === null && (
                <Pill tone={completedSteps.every(Boolean) ? 'green' : 'blue'}>
                  {recordedSteps}/4 đã ghi nhận
                </Pill>
              )}
            </View>
            {step === null && (
              <ProgressBar
                progress={recordedSteps / sections.length}
                color={colors.blue}
                style={wizardStyles.progress}
              />
            )}
          </View>
          {step === null ? (
            <View style={wizardStyles.workList}>
              {sections.map((label, index) =>
                workEntry(
                  `section-${index}`,
                  `${index + 1}. ${label}`,
                  index === 0
                    ? `${Number(!!confirmedValues.electricityReadingId) + Number(!!confirmedValues.waterReadingId)}/2 công tơ đã xác nhận`
                    : index === 1
                      ? `${inspectedRooms}/8 mục đã kiểm tra`
                      : index === 2
                        ? groups.length
                          ? `${inspectedAssets}/${groups.length} nhóm tài sản đã kiểm tra`
                          : noAssetsConfirmed
                            ? 'Không có tài sản'
                            : 'Chưa có tài sản'
                        : openingKeyQuantity != null
                          ? `${confirmedKeyCount || '—'}/${openingKeyQuantity} chìa khóa`
                          : `${confirmedKeyCount || 'Chưa ghi'} chìa khóa`,
                  completedSteps[index]
                    ? sectionHasIssue[index]
                      ? index === 1
                        ? `Đã ghi nhận · ${roomIssues} khu vực có vấn đề`
                        : 'Đã ghi nhận · Có vấn đề'
                      : index === 3
                        ? 'Đã ghi nhận'
                        : 'Đã lưu đủ'
                    : index === recommendedStep
                      ? 'Nên làm tiếp'
                      : 'Chưa hoàn tất',
                  () => {
                    setStep(index);
                    resetScroll?.();
                  },
                  completedSteps[index],
                  sectionHasIssue[index],
                ),
              )}
            </View>
          ) : (
            <View style={wizardStyles.workList}>
              {step === 0 && (
                <>
                  <Text>
                    Chỉ số công tơ điện:{' '}
                    {confirmedElectricity
                      ? formatMeterReading(confirmedElectricity.value, 'kWh')
                      : 'Chưa ghi'}
                  </Text>
                  <Text>
                    Chỉ số công tơ nước:{' '}
                    {confirmedWater ? formatMeterReading(confirmedWater.value, 'm³') : 'Chưa ghi'}
                  </Text>
                  {!meterReady && !meterProvisionError && (
                    <Text variant="bodySmall" style={ui.muted}>
                      Đang chuẩn bị nhiệm vụ chốt công tơ điện và nước…
                    </Text>
                  )}
                  {!!meterProvisionError && (
                    <Text accessibilityRole="alert" style={ui.red}>
                      Không chuẩn bị được nhiệm vụ chốt công tơ: {meterProvisionError}
                    </Text>
                  )}
                  {meterReady && (
                    <ContractInitialMeterTasks
                      contract={contract}
                      integrated
                      purpose={2}
                      refreshRevision={meterRevision}
                      onOpenTask={(id, label, utilityType) => {
                        if (draftLoading || !draft || busy) return;
                        setError('');
                        setMeterTask({ id, label, utilityType });
                        setActiveItem('meter');
                      }}
                    />
                  )}
                  {!!meterProvisionError && (
                    <Button
                      mode="text"
                      disabled={busy}
                      onPress={() => void ensureFinalMeterTasks()}
                    >
                      Thử lại
                    </Button>
                  )}
                </>
              )}
              {step === 1 && (
                <>
                  {workEntry(
                    'general',
                    'Hiện trạng chung',
                    confirmedValues.roomCondition?.trim() || '',
                    generalCompleted ? 'Đã lưu' : 'Chưa kiểm tra',
                    () => setActiveItem('general'),
                    generalCompleted,
                  )}
                  {roomHandoverChecks.map(({ code, label }) => {
                    const status = confirmedValues[`room.${code}.status`];
                    const done = roomCheckCompleted(code);
                    return workEntry(
                      code,
                      label,
                      confirmedValues[`room.${code}.notes`]?.trim() || '',
                      done
                        ? status === 'Issue'
                          ? 'Có vấn đề'
                          : status === 'NotApplicable'
                            ? 'Không áp dụng'
                            : 'Đạt'
                        : 'Chưa kiểm tra',
                      () => setActiveItem(`room:${code}`),
                      done,
                      status === 'Issue',
                    );
                  })}
                </>
              )}
              {step === 2 && (
                <>
                  {!groups.length && (
                    <Text style={ui.muted}>
                      {noAssetsConfirmed
                        ? 'Không có tài sản cần kiểm kê.'
                        : 'Không có danh sách tài sản để đối chiếu, không có nghĩa là phòng không có tài sản. Cần chủ trọ xác nhận trước khi hoàn tất.'}
                    </Text>
                  )}
                  {groups.map((asset) => {
                    const checked = confirmedValues[`${asset.id}.checked`] === 'true';
                    const current = draft?.assets.find((item) => item.id === asset.id);
                    return workEntry(
                      asset.id,
                      asset.name,
                      expectedAssetQuantity(asset) == null
                        ? ''
                        : `Dự kiến ${expectedAssetQuantity(asset)} · Thực tế ${current?.observedQuantity ?? 'chưa ghi'}`,
                      checked
                        ? assetIssue(asset, current?.condition ?? '', current?.observedQuantity)
                          ? 'Có vấn đề'
                          : 'Đã lưu kiểm kê'
                        : 'Chưa kiểm kê',
                      () => setActiveItem(`asset:${asset.id}`),
                      checked,
                      checked &&
                        !!current &&
                        assetIssue(asset, current.condition, current.observedQuantity),
                    );
                  })}
                </>
              )}
              {step === 3 &&
                workEntry(
                  'keys',
                  'Chìa khóa thu lại',
                  keysCompleted ? `${confirmedKeyCount} chìa khóa` : '',
                  keysCompleted ? (keyCountChanged ? 'Có vấn đề' : 'Đã lưu') : 'Chưa hoàn tất',
                  () => setActiveItem('keys'),
                  keysCompleted,
                  keyCountChanged,
                )}
            </View>
          )}
        </View>
      )}
      {!isSubmitted && step === null && (
        <View style={wizardStyles.section}>
          <Text variant="titleMedium">Hoàn thành nhiệm vụ kiểm tra</Text>
          {!completedSteps.every(Boolean) && (
            <Text style={ui.muted}>{recordedSteps}/4 mục đã hoàn tất.</Text>
          )}
          <Action
            disabled={busy || !!activeItem || !editable || !completedSteps.every(Boolean)}
            onPress={() => void submit()}
          >
            Xác nhận hoàn thành
          </Action>
        </View>
      )}
      {isSubmitted && <Text style={ui.green}>Đã gửi kết quả kiểm tra cho chủ trọ xem xét.</Text>}
      <Modal
        visible={!!activeItem && !isSubmitted}
        transparent
        animationType="slide"
        onRequestClose={() => {
          if (!busy) closeInspectionItem();
        }}
      >
        <KeyboardAvoidingView
          style={[wizardStyles.modalOverlay, compactPhone && wizardStyles.phoneModalOverlay]}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={[wizardStyles.modalCard, compactPhone && wizardStyles.phoneModalCard]}>
            <View style={[wizardStyles.modalHeader, compactPhone && wizardStyles.phoneModalHeader]}>
              <Row spread>
                <Text variant="titleMedium" style={wizardStyles.rowTitle}>
                  {modalTitle}
                </Text>
                <Button mode="text" disabled={busy || meterBusy} onPress={closeInspectionItem}>
                  Đóng
                </Button>
              </Row>
            </View>
            <View style={{ flexShrink: 1, minHeight: 0 }}>
              <ScrollView
                style={{ flexShrink: 1 }}
                contentContainerStyle={[
                  wizardStyles.modalBody,
                  compactPhone && wizardStyles.phoneModalBody,
                ]}
                keyboardShouldPersistTaps="handled"
              >
                {!!error && (
                  <Text accessibilityRole="alert" style={ui.red}>
                    {error}
                  </Text>
                )}
                {activeItem === 'meter' && meterTask && (
                  <MeterTaskScreen
                    embedded
                    key={meterTask.id}
                    taskId={meterTask.id}
                    onBusyChange={setMeterBusy}
                    onReturn={() => {
                      setMeterBusy(false);
                      void finishMeterTask(meterTask);
                    }}
                  />
                )}
                {activeItem === 'general' && (
                  <>
                    <Input
                      label="Ghi chú (không bắt buộc)"
                      error={fieldErrors.notes}
                      value={values.roomCondition ?? ''}
                      onChange={(value) => set('roomCondition', value)}
                      multiline
                      disabled={busy || !editable}
                    />
                    {photoSection('general', 'Ảnh hiện trạng chung (bắt buộc)')}
                  </>
                )}
                {selectedRoomCheck && (
                  <>
                    <Text variant="bodySmall" style={ui.muted}>
                      Khi bàn giao:{' '}
                      {openingRoomCheck?.status
                        ? openingRoomCheck.status === 'NotApplicable'
                          ? 'Không áp dụng'
                          : (statuses.find((status) => status.id === openingRoomCheck.status)
                              ?.label ?? openingRoomCheck.status)
                        : 'Chưa có ghi nhận'}
                      {openingRoomCheck?.notes ? ` · ${openingRoomCheck.notes}` : ''}
                    </Text>
                    <View testID="move-out-status-field" style={wizardStyles.conditionField}>
                      <Text variant="labelMedium">Tình trạng · {selectedRoomCheck.label}</Text>
                      {compactPhone ? (
                        <View style={wizardStyles.conditionOptions}>
                          {statuses.map((status) => (
                            <RadioButton.Item
                              key={status.id}
                              label={status.label}
                              value={status.id}
                              status={
                                values[`room.${selectedRoomCode}.status`] === status.id
                                  ? 'checked'
                                  : 'unchecked'
                              }
                              onPress={() => set(`room.${selectedRoomCode}.status`, status.id)}
                              disabled={busy || !editable}
                              mode="android"
                              color={colors.blue}
                              style={[
                                wizardStyles.conditionOption,
                                values[`room.${selectedRoomCode}.status`] === status.id &&
                                  wizardStyles.conditionSelected,
                              ]}
                            />
                          ))}
                        </View>
                      ) : (
                        <SegmentedButtons
                          value={values[`room.${selectedRoomCode}.status`] ?? ''}
                          onValueChange={(status) => set(`room.${selectedRoomCode}.status`, status)}
                          density="small"
                          buttons={statuses.map((status) => ({
                            value: status.id,
                            label: status.label,
                            disabled: busy || !editable,
                          }))}
                        />
                      )}
                      {inlineError('status')}
                    </View>
                    <Input
                      label="Ghi chú (không bắt buộc)"
                      error={fieldErrors.notes}
                      value={values[`room.${selectedRoomCode}.notes`] ?? ''}
                      onChange={(value) => set(`room.${selectedRoomCode}.notes`, value)}
                      disabled={busy || !editable}
                      multiline
                    />
                    {photoSection(
                      `room:${selectedRoomCode}`,
                      values[`room.${selectedRoomCode}.status`] === 'NotApplicable'
                        ? 'Ảnh kiểm tra khu vực (tùy chọn)'
                        : 'Ảnh kiểm tra khu vực (bắt buộc)',
                    )}
                  </>
                )}
                {selectedAsset && (
                  <>
                    {(openingAsset(selectedAsset.id)?.handedOverQuantity != null ||
                      selectedAsset.configuredQuantity != null ||
                      selectedAsset.handedOverQuantity != null ||
                      !!selectedAsset.physicalAssets?.length) && (
                      <>
                        <Text style={ui.muted}>
                          Số lượng lúc nhận:{' '}
                          {openingAsset(selectedAsset.id)?.handedOverQuantity ?? 'Chưa có dữ liệu'}
                        </Text>
                        <Input
                          label="Số lượng lúc trả"
                          error={fieldErrors.quantity}
                          value={values[`${selectedAsset.id}.observedQuantity`] ?? ''}
                          onChange={(value) => set(`${selectedAsset.id}.observedQuantity`, value)}
                          numeric
                          disabled={busy || !editable}
                        />
                      </>
                    )}
                    <View testID="move-out-status-field" style={wizardStyles.conditionField}>
                      <Text variant="labelMedium">Tình trạng hiện tại</Text>
                      <SegmentedButtons
                        density="small"
                        value={values[`asset-${selectedAsset.id}`] ?? ''}
                        onValueChange={(value) => set(`asset-${selectedAsset.id}`, value)}
                        buttons={assetStatuses.map((status) => ({
                          ...status,
                          disabled: busy || !editable,
                        }))}
                      />
                      {inlineError('status')}
                    </View>
                    <Input
                      label="Ghi chú (không bắt buộc)"
                      error={fieldErrors.notes}
                      value={values[`${selectedAsset.id}.notes`] ?? ''}
                      onChange={(value) => set(`${selectedAsset.id}.notes`, value)}
                      multiline
                      disabled={busy || !editable}
                    />
                    {photoSection(`asset:${selectedAsset.id}`, 'Ảnh tài sản')}
                  </>
                )}
                {activeItem === 'keys' && (
                  <>
                    <Text style={ui.muted}>
                      Số chìa khóa lúc nhận: {openingKeyQuantity ?? 'Chưa có dữ liệu'}
                    </Text>
                    <Input
                      label="Số chìa khóa lúc trả"
                      error={fieldErrors.quantity}
                      value={keyCount}
                      onChange={(value) => set('keyQuantity', value)}
                      numeric
                      disabled={busy || !editable}
                    />
                    <Input
                      label="Ghi chú chìa khóa (nếu có)"
                      error={fieldErrors.notes}
                      multiline
                      value={values.keyNotes ?? ''}
                      onChange={(value) => set('keyNotes', value)}
                      disabled={busy || !editable}
                    />
                    {photoSection('keys', 'Ảnh chìa khóa thu lại')}
                  </>
                )}
                {!!notice && (
                  <Text accessibilityRole="status" style={ui.green}>
                    {notice}
                  </Text>
                )}
              </ScrollView>
              {canUseSample && activeItem && activeItem !== 'meter' && (
                <FloatingDemoPhotoButton
                  disabled={busy || !editable || getPhotos(activeItem).length >= 5}
                  onPress={() => {
                    if (!canUseSample || busy || !editable || getPhotos(activeItem).length >= 5)
                      return;
                    try {
                      const bytes = moveOutDemoJpeg();
                      void upload(bytes, activeItem)
                        .catch(() => undefined)
                        .finally(() => bytes.fill(0));
                    } catch {
                      setPhotoError('Không tạo được ảnh mẫu DEV. Hãy thử lại trên web local.');
                    }
                  }}
                />
              )}
            </View>
            {activeItem !== 'meter' && (
              <View
                style={[wizardStyles.modalFooter, compactPhone && wizardStyles.phoneModalFooter]}
              >
                <View style={{ flex: 1 }}>
                  <Button mode="outlined" disabled={busy} onPress={rollbackItem}>
                    Để sau
                  </Button>
                </View>
                <View style={{ flex: 1 }}>
                  <Button
                    mode="contained"
                    loading={busy}
                    disabled={busy}
                    onPress={() => void saveItem()}
                  >
                    Lưu tiến độ
                  </Button>
                </View>
              </View>
            )}
          </View>
          {activeItem === 'meter' && (meterBusy || busy) && <MeterProcessingOverlay />}
        </KeyboardAvoidingView>
      </Modal>
    </Box>
  );
}
