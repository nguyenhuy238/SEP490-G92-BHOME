import { UserFeedbackError } from '../../../../../../packages/client-core/src/api';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import {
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
  Checkbox,
  Icon,
  IconButton,
  ProgressBar,
  RadioButton,
  SegmentedButtons,
  Text,
  TouchableRipple,
} from 'react-native-paper';
import {
  contractError,
  guid,
  mutationKeys,
  type ContractClient,
  type ContractView,
  type PreviewDocument,
} from '../../../../../../packages/client-core/src/contracts';
import { type DrawnSignature } from '../../../../../../packages/client-core/src/signing';
import { formatMeterReading } from '../../../../../../packages/client-core/src/localization';
import {
  assetInspectionInput,
  quantityFields,
} from '../../../../../../packages/client-core/src/handoverForm';
import { Action, Box, Heading, Pill, Row, ui } from '../../../components/WorkspaceKit';
import { useWorkspaceInlineHeader } from '../../../components/WorkspaceHeaderContext';
import { Input } from '../../../components/WorkflowControls';
import { CameraCapture } from '../../../components/CameraCapture';
import { FloatingDemoPhotoButton } from '../../../components/FloatingDemoPhotoButton';
import { useWorkspace } from '../../workspace/WorkspaceProvider';
import { conciseMessage } from '../../../lib/toast';
import { randomUUID } from '../../../lib/randomUUID';
import { useLocalSamplePhoto, samplePhotoBytes } from '../../../lib/localSamplePhoto';
import {
  canStaffEditMoveIn,
  hasCompleteRoomInspection,
  hasSavedInventoryItem,
  hasCompleteAssetSection,
  firstUnfinishedStep,
  canTenantRespondToMoveIn,
  moveInReinspectionLabel,
  moveInHandover,
  roomHandoverChecks,
  type MoveInDraft,
  type MoveInDraftInput,
  type MoveInRoomCheckCode,
  type MoveInRoomCheckStatus,
  type MoveInAccessItem,
} from '../../../services/moveInHandover';
import { ContractInitialMeterTasks } from './ContractInitialMeterTasks';
import { ContractEvidence } from '../ContractEvidence';
import { TenantMoveInHandoverSummary } from './TenantMoveInHandoverSummary';
import { SignaturePad } from '../signing/SignaturePad';
import { HandoverAssetFields } from './HandoverAssetFields';
import { MeterProcessingOverlay, MeterTaskScreen } from '../../../app/meter';
import { StaffMoveInInventoryScreen } from '../../../screens/StaffMoveInInventoryScreen';
import {
  hasRecheckedInventoryItem,
  inventoryStatusLabels,
  type MoveInInventory,
} from '../../../services/moveInInventory';
import { colors } from '../../../theme/theme';

const statusLabels = {
  Draft: 'Đang kiểm tra bàn giao',
  PendingOwnerReview: 'Chờ chủ trọ duyệt',
  ReinspectionRequested: 'Chủ trọ yêu cầu kiểm tra lại',
  Ready: 'Sẵn sàng bàn giao',
  ChangesRequested: 'Đang xử lý yêu cầu sửa',
  Confirmed: 'Đã xác nhận bàn giao',
} as const;

type InspectionErrorField = 'status' | 'photo' | 'keyQuantity' | 'assetCheck' | 'general';

class InspectionFieldError extends UserFeedbackError {
  constructor(
    readonly field: InspectionErrorField,
    message: string,
  ) {
    super(message);
  }
}

const roomStatusLabels: Record<MoveInRoomCheckStatus, string> = {
  Passed: 'Đạt',
  Issue: 'Có vấn đề',
  NotApplicable: 'Không áp dụng',
};

const staffSteps = [
  {
    title: 'Ghi chỉ số điện nước',
    detail: 'Chụp ảnh từng công tơ, nhập và xác nhận chỉ số thực tế.',
  },
  {
    title: 'Kiểm tra hiện trạng phòng',
    detail: 'Kiểm tra 8 mục hiện trạng phòng.',
  },
  {
    title: 'Kiểm kê tài sản',
    detail:
      'Kiểm kê một lần trong Đối chiếu đầu vào; danh sách bên dưới chỉ hiển thị kết quả đã lưu.',
  },
  {
    title: 'Chìa khóa bàn giao',
    detail: 'Ghi số lượng chìa khóa thực giao và chụp ảnh chìa khóa.',
  },
] as const;

const wizardStyles = StyleSheet.create({
  header: { gap: 9 },
  step: { gap: 12 },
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
  reinspectionCard: {
    gap: 6,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    padding: 8,
    backgroundColor: '#ffffff',
  },
  pendingReinspectionCard: { borderColor: colors.red },
  actions: { flexDirection: 'row', gap: 8, flexWrap: 'wrap', alignItems: 'center' },
  progress: { height: 6, borderRadius: 6, backgroundColor: colors.tint },
  divider: { height: 1, backgroundColor: colors.border },
  workList: { gap: 8 },
  workRow: {
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: '#ffffff',
    borderRadius: 12,
    padding: 14,
    minHeight: 66,
    flexShrink: 0,
  },
  rowContent: { flexDirection: 'row', alignItems: 'center', gap: 12, minWidth: 0 },
  rowText: { flex: 1, minWidth: 0, gap: 3 },
  rowTitle: { fontWeight: '700', color: '#14213d' },
  rowDetail: { color: '#5a6a84', lineHeight: 19, flexShrink: 1 },
  modalOverlay: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(13, 26, 49, 0.62)',
    padding: 12,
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
    gap: 8,
  },
  modalBody: { padding: 18, paddingBottom: 30, gap: 14 },
  modalFooter: {
    flexDirection: 'row',
    gap: 8,
    padding: 12,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  phoneRoot: { padding: 12, gap: 12, minWidth: 0 },
  phoneWorkRow: { padding: 10, minHeight: 62 },
  compactTitle: { fontWeight: '700', color: '#14213d' },
  compactSummaryRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, flexWrap: 'wrap' },
  compactSummaryTitle: { flex: 1, minWidth: 0 },
  phoneModalOverlay: { padding: 4, justifyContent: 'flex-end' },
  phoneModalCard: { maxHeight: '100%', borderRadius: 12 },
  phoneModalHeader: { paddingHorizontal: 12, paddingTop: 12, paddingBottom: 8 },
  phoneModalBody: { padding: 12, paddingBottom: 22, gap: 12 },
  phoneModalFooter: { padding: 8, gap: 6 },
  conditionOptions: { gap: 6 },
  conditionOption: { borderWidth: 1, borderRadius: 10, borderColor: colors.border, minHeight: 44 },
  conditionSelected: { backgroundColor: colors.tint, borderColor: colors.blue },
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

// Synthetic test-only artwork; it never depicts a real room or a meter reading.
function handoverDemoJpeg(): Uint8Array<ArrayBuffer> {
  return samplePhotoBytes();
}

export function MoveInDraftHandoverPanel({
  api,
  contract,
  role,
  onBack,
  onUpdated,
  legacyFallback,
}: {
  api: ContractClient;
  contract: ContractView;
  role: string;
  onBack?: () => void;
  onUpdated?: () => void;
  legacyFallback?: React.ReactNode;
}) {
  const { staffLocationId, resetScroll } = useWorkspace();
  const { width } = useWindowDimensions();
  const compactPhone = width <= 380;
  const client = useMemo(() => moveInHandover(api), [api]);
  const staff = role === 'Staff' && contract.locationId === staffLocationId;
  const tenant = role === 'Tenant';
  const allowed = (staff || tenant) && contract.kind === 'Main';
  const [response, setResponse] = useState<{
    key: string;
    record: MoveInDraft | null;
    error: string;
    notFound: boolean;
    documents: PreviewDocument[];
    documentsError: string;
    documentsLoading: boolean;
    inventory: MoveInInventory | null;
    inventoryError: string;
  } | null>(null);
  const [actionError, setActionError] = useState('');
  const [itemError, setItemError] = useState<{
    item: string;
    field: InspectionErrorField;
    message: string;
  } | null>(null);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const [editing, setEditing] = useState(false);
  const [wizardStep, setWizardStep] = useState(0);
  const [sectionOpen, setSectionOpen] = useState(false);
  const [activeItem, setActiveItem] = useState<string | null>(null);
  const [inventoryBusy, setInventoryBusy] = useState(false);
  const [meterTask, setMeterTask] = useState<{ id: string; label: string } | null>(null);
  const [meterBusy, setMeterBusy] = useState(false);
  const modalScroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const fieldOffsets = useRef<Record<string, number>>({});
  const visibleItemError = itemError?.item === activeItem ? itemError : null;
  useEffect(() => {
    if (!visibleItemError) return;
    const offset = fieldOffsets.current[`${visibleItemError.item}:${visibleItemError.field}`] ?? 0;
    modalScroll.current?.scrollTo?.({ y: Math.max(0, offset - 8), animated: true });
  }, [visibleItemError]);

  function clearFieldError(field: InspectionErrorField) {
    setItemError((previous) =>
      previous?.item === activeItem && previous.field === field ? null : previous,
    );
  }

  function fieldError(field: InspectionErrorField) {
    return visibleItemError?.field === field ? visibleItemError.message : undefined;
  }

  function recordFieldOffset(field: InspectionErrorField, y: number) {
    if (activeItem) fieldOffsets.current[`${activeItem}:${field}`] = y;
  }

  function inlineError(field: InspectionErrorField) {
    const message = fieldError(field);
    return message ? (
      <Text accessibilityRole="alert" variant="bodySmall" style={ui.red}>
        {message}
      </Text>
    ) : null;
  }
  const loadedWizardContract = useRef('');
  const [values, setValues] = useState<Record<string, string>>({});
  const [evidencePool, setEvidencePool] = useState<string[]>([]);
  const [selectedEvidence, setSelectedEvidence] = useState<string[]>([]);
  const [selectedKeyEvidence, setSelectedKeyEvidence] = useState<string[]>([]);
  const [photoPreviewUris, setPhotoPreviewUris] = useState<Record<string, string>>({});
  const previewFiles = useRef(new Map<string, { uri: string; dispose: () => void }>());
  const [keyQuantity, setKeyQuantity] = useState('');
  const [keyNotes, setKeyNotes] = useState('');
  const [feedback, setFeedback] = useState({ version: -1, acknowledged: false });
  const [correctionOpen, setCorrectionOpen] = useState(false);
  const [correctionReason, setCorrectionReason] = useState('');
  const [tenantDrawing, setTenantDrawing] = useState<DrawnSignature | null>(null);
  const lock = useRef(false);
  const [keys] = useState(() => mutationKeys(randomUUID));

  useEffect(
    () => () => {
      for (const preview of previewFiles.current.values()) preview.dispose();
      previewFiles.current.clear();
    },
    [contract.id],
  );

  useFocusEffect(
    useCallback(() => {
      setRevision((value) => value + 1);
    }, []),
  );

  const key = `${contract.id}:${contract.locationId}:${role}:${revision}`;
  const current = response?.key === key ? response : null;
  const loading = allowed && !current;
  const error = actionError || current?.error || '';
  const draft = allowed ? (current?.record ?? null) : null;
  const inventory = current?.inventory ?? null;
  const isPendingInventoryReinspection = (assetId: string) => {
    if (!inventory?.reinspectionItemIds?.includes(assetId)) return false;
    const item = inventory.items.find((entry) => entry.id === assetId);
    return !item || !hasRecheckedInventoryItem(item, inventory.recheckedItemIds ?? []);
  };
  const started = canStaffEditMoveIn(draft);
  const checkedRooms =
    Number((draft?.evidenceIds ?? []).length > 0) +
    (draft?.roomChecks ?? []).filter(
      (check) => check.status === 'NotApplicable' || check.evidenceIds.length > 0,
    ).length;
  const checkedAssets = draft?.moveInTask?.inventoryTaskId
    ? draft.assets.filter((asset) =>
        inventory?.items.some(
          (item) =>
            item.id === asset.id &&
            !isPendingInventoryReinspection(item.id) &&
            hasSavedInventoryItem(item, inventory.status === 'Completed'),
        ),
      ).length
    : (draft?.assets ?? []).filter((asset) => asset.checked && (asset.evidenceIds ?? []).length > 0)
        .length;
  const inspectionIssues = (draft?.roomChecks ?? []).filter((check) => check.status === 'Issue');
  const savedWizardSteps = draft
    ? [
        !!draft.electricity && !!draft.water,
        hasCompleteRoomInspection(draft),
        hasCompleteAssetSection(draft, inventory),
        (draft.accessItems ?? []).length === 1 &&
          draft.accessItems[0]?.type === 'RoomKey' &&
          (draft.keyEvidenceIds ?? []).length > 0,
      ]
    : [false, false, false, false];
  const recordedKeyQuantity = draft?.accessItems?.find((item) => item.type === 'RoomKey')?.quantity;
  const keyDetail = savedWizardSteps[3] ? `${recordedKeyQuantity} chìa khóa` : 'Chưa kiểm tra';
  // Only the server can confirm that the requested observation was saved.
  // The server updates reinspectionItems[].rechecked.
  const isReinspectionItemComplete = (item: { rechecked?: boolean }): boolean =>
    item.rechecked === true;
  const reinspectionItems = draft?.reinspectionItems ?? [];
  const isReinspectionDisplayComplete = (item: (typeof reinspectionItems)[number]) =>
    isReinspectionItemComplete(item) ||
    (item.kind === 'Asset' &&
      !!item.assetId &&
      !!inventory?.reinspectionItemIds?.includes(item.assetId) &&
      !isPendingInventoryReinspection(item.assetId));
  const pendingReinspectionItems = reinspectionItems.filter(
    (item) => !isReinspectionDisplayComplete(item),
  );
  const completedReinspectionItems = reinspectionItems.filter(isReinspectionDisplayComplete);
  const reinspectionReady =
    draft?.status !== 'ReinspectionRequested' ||
    ((draft.reinspectionItems?.length ?? 0) > 0 &&
      (draft.reinspectionItems ?? []).every(isReinspectionItemComplete));
  // Staff completes an inspection by recording its four sections. Conditions
  // that only the Owner can resolve before signing are not Staff blockers.
  const inspectionReady = savedWizardSteps.every(Boolean) && reinspectionReady;
  const recommendedStep = draft ? firstUnfinishedStep(draft, inventory) : 0;
  const availableEvidence = [
    ...new Set([
      ...selectedEvidence,
      ...selectedKeyEvidence,
      ...evidencePool,
      ...(draft?.assets.flatMap((asset) => asset.evidenceIds ?? []) ?? []),
      ...(draft?.roomChecks ?? []).flatMap((check) => check.evidenceIds ?? []),
    ]),
  ];
  const localSampleEnabled = useLocalSamplePhoto();
  const canUploadSample =
    staff && contract.isDevelopmentDemo === true && localSampleEnabled && Platform.OS === 'web';
  const set = (name: string, value: string) => {
    if (name.endsWith('.checked') && value === 'true') clearFieldError('assetCheck');
    setValues((previous) => ({ ...previous, [name]: value }));
    if (value === 'true' && name.includes('.evidence.')) {
      const evidenceId = name.split('.evidence.')[1];
      if (evidenceId) setSelectedEvidence((previous) => previous.filter((id) => id !== evidenceId));
    }
  };
  const setRoomCheck = (code: MoveInRoomCheckCode, field: string, value: string) => {
    if (field === 'status') {
      clearFieldError('status');
      if (value === 'NotApplicable') clearFieldError('photo');
    }
    setValues((previous) => ({
      ...previous,
      [`roomCheck.${code}.${field}`]: value,
    }));
  };

  useEffect(() => {
    if (!allowed || !revision) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const value = await client.get(contract.id, controller.signal);
        let inventory: MoveInInventory | null = null;
        let inventoryError = '';
        if (staff && value.moveInTask?.inventoryTaskId) {
          try {
            const taskId = guid(value.moveInTask.inventoryTaskId);
            const result = await api.transport<MoveInInventory>(
              `/api/v1/operational-tasks/${taskId}/move-in-inventory`,
              { signal: controller.signal },
            );
            if (result.taskId !== taskId || result.contractId !== contract.id)
              throw new UserFeedbackError('Kết quả kiểm kê không thuộc hợp đồng này.');
            inventory = result;
          } catch (cause) {
            if (controller.signal.aborted) return;
            inventoryError = conciseMessage(contractError(cause));
          }
        }
        if (staff && loadedWizardContract.current !== contract.id) {
          loadedWizardContract.current = contract.id;
          setWizardStep(firstUnfinishedStep(value, inventory));
        }
        if (!controller.signal.aborted) {
          setResponse({
            key,
            record: value,
            error: '',
            notFound: false,
            documents: [],
            documentsError: '',
            documentsLoading: value.status === 'Confirmed',
            inventory,
            inventoryError,
          });
        }
        if (value.status === 'Confirmed' && !controller.signal.aborted) {
          try {
            // Render the confirmed state before fetching the separate document list.
            // Only the immutable MoveIn PDF from this contract is exposed.
            const files = await api.handoverDocuments(contract.id, controller.signal);
            const documents = files
              .filter((file) => file.kind === 'MoveInReport' && file.contractId === contract.id)
              .sort((a, b) => b.recordedAt.localeCompare(a.recordedAt))
              .slice(0, 1);
            if (!controller.signal.aborted)
              setResponse((previous) =>
                previous?.key === key
                  ? { ...previous, documents, documentsLoading: false }
                  : previous,
              );
          } catch (cause) {
            if (!controller.signal.aborted)
              setResponse((previous) =>
                previous?.key === key
                  ? {
                      ...previous,
                      documentsError: conciseMessage(contractError(cause)),
                      documentsLoading: false,
                    }
                  : previous,
              );
          }
        }
      } catch (cause) {
        if (!controller.signal.aborted) {
          const notFound =
            typeof cause === 'object' &&
            cause !== null &&
            'status' in cause &&
            cause.status === 404;
          setResponse({
            key,
            record: null,
            error: notFound ? '' : conciseMessage(contractError(cause)),
            notFound,
            documents: [],
            documentsError: '',
            documentsLoading: false,
            inventory: null,
            inventoryError: '',
          });
        }
      }
    })();
    return () => controller.abort();
  }, [allowed, api, client, contract.id, key, revision, staff]);

  const acknowledged = feedback.version === draft?.version && feedback.acknowledged;
  const setAcknowledged = (next: boolean) =>
    setFeedback(() => ({
      version: draft?.version ?? -1,
      acknowledged: next,
    }));

  function closeCorrection() {
    if (busy) return;
    setCorrectionOpen(false);
    setCorrectionReason('');
    setActionError('');
  }

  // Browser scrolling must not compete with the form/footer touch responder when
  // submitting closes the modal. Keep native keyboard-aware ScrollView behavior.
  const CorrectionBody = Platform.OS === 'web' ? View : ScrollView;

  async function run(
    command: () => Promise<unknown>,
    success: string,
    refresh = true,
    failureField: InspectionErrorField = 'general',
  ) {
    if (lock.current) return false;
    lock.current = true;
    setBusy(true);
    setActionError('');
    setItemError(null);
    setNotice('');
    try {
      await command();
      setNotice(success);
      // Evidence uploads do not mutate the draft. Reloading at this point
      // would unmount the active modal and interrupt the Staff's inspection.
      if (refresh) {
        setRevision((value) => value + 1);
        onUpdated?.();
      }
      return true;
    } catch (cause) {
      const message = conciseMessage(contractError(cause));
      if (activeItem) {
        const code =
          (cause as { code?: string; problem?: { code?: string } } | null)?.code ??
          (cause as { problem?: { code?: string } } | null)?.problem?.code;
        const field =
          cause instanceof InspectionFieldError
            ? cause.field
            : code &&
                [
                  'room_summary_evidence_required',
                  'room_check_evidence_required',
                  'key_evidence_required',
                  'asset_evidence_required',
                ].includes(code)
              ? 'photo'
              : failureField;
        setItemError({ item: activeItem, field, message });
      } else {
        setActionError(message);
      }
      // CameraCapture must retain its preview for retry after a failed private upload.
      return false;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  function beginEdit() {
    if (!draft || !canStaffEditMoveIn(draft)) return;
    setValues({
      roomCondition: draft.roomCondition || '',
      keysAndAccess: draft.keysAndAccess || '',
      notes: draft.notes || '',
      ...Object.fromEntries(
        (draft.roomChecks ?? []).flatMap((check) => [
          [`roomCheck.${check.code}.status`, check.status],
          [`roomCheck.${check.code}.notes`, check.notes || ''],
          ...(check.evidenceIds ?? []).map((id) => [
            `roomCheck.${check.code}.evidence.${id}`,
            'true',
          ]),
        ]),
      ),
      ...Object.fromEntries(
        draft.assets.flatMap((asset) => [
          [`asset-${asset.id}`, asset.observedCondition || ''],
          ...quantityFields.map(([name]) => [
            `${asset.id}.${name}`,
            asset[name] == null ? '' : String(asset[name]),
          ]),
          [`${asset.id}.checked`, asset.checked ? 'true' : 'false'],
          [`${asset.id}.notes`, asset.notes || ''],
          ...(asset.evidenceIds ?? []).map((id) => [`${asset.id}.evidence.${id}`, 'true']),
          ...(asset.physicalObservations ?? []).flatMap((item) => [
            [`${item.id}.physicalQuantity`, String(item.quantity)],
            [`${item.id}.physicalCondition`, item.condition],
            [
              `${item.id}.physicalHandedOverQuantity`,
              item.handedOverQuantity == null ? '' : String(item.handedOverQuantity),
            ],
          ]),
        ]),
      ),
    });
    setSelectedEvidence(draft.evidenceIds ?? []);
    setSelectedKeyEvidence(draft.keyEvidenceIds ?? []);
    setEvidencePool([
      ...new Set([
        ...(draft.evidenceIds ?? []),
        ...(draft.keyEvidenceIds ?? []),
        ...draft.assets.flatMap((asset) => asset.evidenceIds ?? []),
        ...(draft.roomChecks ?? []).flatMap((check) => check.evidenceIds ?? []),
      ]),
    ]);
    const recordedKeys = (draft.accessItems ?? []).find((item) => item.type === 'RoomKey');
    setKeyQuantity(recordedKeys ? String(recordedKeys.quantity) : '');
    setKeyNotes(recordedKeys?.notes ?? '');
    setEditing(true);
  }

  async function saveDraft() {
    if (!draft || !canStaffEditMoveIn(draft)) return;
    const touchedChecks = roomHandoverChecks.filter((check) => activeItem === `room:${check.code}`);
    const roomChecks: NonNullable<MoveInDraftInput['roomChecks']> = touchedChecks.map(
      ({ code, label }) => {
        const status = values[`roomCheck.${code}.status`] as MoveInRoomCheckStatus | undefined;
        const notes = (values[`roomCheck.${code}.notes`] ?? '').trim();
        const evidenceIds = availableEvidence.filter(
          (id) => values[`roomCheck.${code}.evidence.${id}`] === 'true',
        );
        if (!status)
          throw new InspectionFieldError('status', `Hãy chọn kết quả kiểm tra: ${label}.`);
        if (status !== 'NotApplicable' && !evidenceIds.length)
          throw new InspectionFieldError('photo', `Chụp ít nhất một ảnh: ${label}.`);
        if (evidenceIds.length > 5) {
          throw new InspectionFieldError('photo', `Mục "${label}" chỉ được gắn tối đa 5 ảnh.`);
        }
        return { code, status, notes: notes || null, evidenceIds };
      },
    );
    let validatedAccessItems: MoveInAccessItem[] | undefined;
    if (activeItem === 'keys') {
      const quantity = Number(keyQuantity);
      if (!keyQuantity.trim() || !Number.isInteger(quantity) || quantity < 0 || quantity > 100)
        throw new InspectionFieldError(
          'keyQuantity',
          'Số lượng chìa khóa bàn giao phải là số nguyên từ 0 đến 100.',
        );
      if (!selectedKeyEvidence.length)
        throw new InspectionFieldError('photo', 'Chụp ít nhất một ảnh chìa khóa.');
      validatedAccessItems = [{ type: 'RoomKey', quantity, notes: keyNotes.trim() }];
    }
    // Unchecked groups remain untouched. Each checked group can be saved separately.
    const checkedAssets = draft.assets.filter((asset) => activeItem === `asset:${asset.id}`);
    if (checkedAssets.some((asset) => values[`${asset.id}.checked`] !== 'true')) {
      throw new InspectionFieldError('assetCheck', 'Hãy xác nhận đã kiểm tra tài sản.');
    }
    if (checkedAssets.some((asset) => !photoIdsFor('asset', asset.id).length))
      throw new InspectionFieldError('photo', 'Chụp ít nhất một ảnh tài sản.');
    if (activeItem === 'room-summary' && !selectedEvidence.length)
      throw new InspectionFieldError('photo', 'Chụp ít nhất một ảnh hiện trạng chung.');
    const input: MoveInDraftInput = {
      version: draft.version,
      ...(activeItem === 'room-summary'
        ? { roomCondition: values.roomCondition?.trim() ?? '' }
        : {}),
      ...(touchedChecks.length ? { roomChecks } : {}),
      ...(validatedAccessItems ? { accessItems: validatedAccessItems } : {}),
      ...(checkedAssets.length
        ? {
            assets: checkedAssets.map((asset) => ({
              ...assetInspectionInput(asset, values, availableEvidence, !!draft.inventoryToken),
              checked: true,
              notes: values[`${asset.id}.notes`] ?? '',
              evidenceIds: availableEvidence.filter(
                (id) => values[`${asset.id}.evidence.${id}`] === 'true',
              ),
            })),
            inventoryToken: draft.inventoryToken,
          }
        : {}),
      ...(activeItem === 'room-summary' ? { evidenceIds: selectedEvidence } : {}),
      ...(activeItem === 'keys' ? { keyEvidenceIds: selectedKeyEvidence } : {}),
    };
    const key = keys.get('draft', input);
    await client.save(contract.id, input, key);
    keys.confirmed('draft', input);
    setEditing(false);
    setActiveItem(null);
    // Keep Staff inside the current section after saving an individual check.
    // The modal closes, while the refreshed server version is rehydrated when
    // they open the next check. Returning to the four-section menu is explicit.
  }

  async function requestTenantCorrection() {
    if (!draft) return;
    const input = { version: draft.version, reason: correctionReason.trim() };
    const key = keys.get('correction', input);
    await client.requestCorrection(contract.id, draft.version, input.reason, key);
    keys.confirmed('correction', input);
    setFeedback({ version: -1, acknowledged: false });
  }

  async function signTenantInSession() {
    if (
      !tenant ||
      !draft ||
      !canTenantRespondToMoveIn(draft) ||
      !acknowledged ||
      !tenantDrawing ||
      contract.status !== 'Active'
    )
      return;
    const input = { version: draft.version, ink: tenantDrawing, note: '' };
    const key = keys.get('tenant-handover-session-sign', input);
    try {
      await client.signTenantInSession(contract.id, input.version, input.ink, input.note, key);
    } catch (cause) {
      // The client may lose the response after the signed PDF was committed.
      // Verify server state via GET; never automatically repeat the signature POST.
      const uncertain = cause as { code?: string; status?: number } | null;
      if (uncertain?.code !== 'request_timeout' && uncertain?.code !== 'network_unavailable')
        throw cause;
      let completed = false;
      try {
        const latest = await client.get(contract.id);
        completed = latest.status === 'Confirmed' && !!latest.tenantSignedAt;
      } catch {
        // Keep the original ambiguous result: do not misreport a signed PDF.
      }
      if (!completed) throw cause;
    }
    keys.confirmed('tenant-handover-session-sign', input);
    setTenantDrawing(null);
    setFeedback({ version: -1, acknowledged: false });
  }

  async function beginWork() {
    if (!staff || draft?.status !== 'Draft' || draft.moveInTask?.status !== 'Assigned') return;
    const input = { taskId: draft.moveInTask.id, version: draft.moveInTask.version };
    const key = keys.get('start-move-in', input);
    await client.beginWork(draft.moveInTask, key);
    keys.confirmed('start-move-in', input);
  }

  async function submitInspection() {
    if (!staff || !draft || !started || !inspectionReady) return;
    const resubmit = draft.status === 'ReinspectionRequested';
    const input = { version: draft.version };
    const action = resubmit ? 'resubmit-move-in' : 'submit-move-in';
    const key = keys.get(action, input);
    if (resubmit) await client.resubmit(contract.id, draft.version, key);
    else await client.submit(contract.id, draft.version, key);
    keys.confirmed(action, input);
    setSectionOpen(false);
  }

  function openReinspectionItem(kind: string, code?: string | null, assetId?: string | null) {
    if (!started) return;
    if (kind === 'Meter') goToStep(0);
    else if (kind === 'RoomCheck' || kind === 'Room') goToStep(1);
    else if (kind === 'Asset') goToStep(2);
    else if (kind === 'Access') goToStep(3);
    if (kind === 'RoomCheck' && code && roomHandoverChecks.some((check) => check.code === code))
      setActiveItem(`room:${code}`);
    else if (kind === 'Room') setActiveItem('room-summary');
    else if (kind === 'Access') setActiveItem('keys');
    else if (kind === 'Asset' && assetId && draft?.assets.some((asset) => asset.id === assetId))
      // A canonical inventory task, once reopened by Owner, is the only
      // authoritative place to record the updated asset condition.
      setActiveItem(`asset:${assetId}`);
    // A shortcut opens a single check from the overview; return there on close.
    if (kind !== 'Meter') setSectionOpen(false);
  }

  function goToStep(next: number) {
    if (!started || busy || next < 0 || next >= staffSteps.length) return;
    if (next !== 0 && !editing) beginEdit();
    setWizardStep(next);
    setSectionOpen(true);
    setActiveItem(null);
    if (compactPhone) resetScroll?.();
  }
  function closeItem() {
    if (busy || inventoryBusy || meterBusy) return;
    setItemError(null);
    setActionError('');
    setNotice('');
    const legacyInventory =
      activeItem === 'legacy-inventory' ||
      (!!draft?.moveInTask?.inventoryTaskId && !!activeItem?.startsWith('asset:'));
    setActiveItem(null);
    if (legacyInventory) setRevision((value) => value + 1);
  }

  async function uploadInspectionPhoto(
    bytes: Uint8Array<ArrayBuffer>,
    kind: 'room' | 'asset' | 'keys',
    targetId?: string,
  ) {
    if (!started) throw new UserFeedbackError('Hãy bắt đầu công việc trước khi chụp ảnh kiểm kê.');
    if (bytes.byteLength > 5 * 1024 * 1024) throw new UserFeedbackError('Ảnh vượt quá 5 MB.');
    const file = await client.uploadEvidence(contract.id, bytes, 'image/jpeg');
    // Newly uploaded private files cannot be GET-previewed until Save links them
    // into the draft. Retain a short-lived local preview instead of weakening
    // the server's evidence authorization or auto-saving an unfinished form.
    let preview: { uri: string; dispose: () => void };
    if (Platform.OS === 'web') {
      const uri = URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }));
      preview = { uri, dispose: () => URL.revokeObjectURL(uri) };
    } else {
      const directory = new Directory(Paths.cache, 'bhome-handover-unsaved-photos');
      directory.create({ idempotent: true, intermediates: true });
      const cached = new File(directory, `${randomUUID()}.jpg`);
      cached.create();
      await cached.write(bytes);
      preview = {
        uri: cached.uri,
        dispose: () => {
          if (cached.exists) cached.delete();
        },
      };
    }
    previewFiles.current.get(file.id)?.dispose();
    previewFiles.current.set(file.id, preview);
    setPhotoPreviewUris((items) => ({ ...items, [file.id]: preview.uri }));
    setEvidencePool((items) => [...new Set([...items, file.id])]);
    // A photo taken for a specific room/asset check stays attached to that
    // check, not also counted as an unrelated general handover photo.
    if (kind === 'keys') setSelectedKeyEvidence((items) => [...new Set([...items, file.id])]);
    if (kind === 'room' && !targetId)
      setSelectedEvidence((items) => [...new Set([...items, file.id])]);
    // When a specific inspection form opened the camera, link the uploaded
    // evidence to that same form immediately. Staff must not hunt through a
    // shared image pool or accidentally attach it to another asset.
    if (kind === 'asset' && targetId) set(`${targetId}.evidence.${file.id}`, 'true');
    if (kind === 'room' && targetId)
      setRoomCheck(targetId as MoveInRoomCheckCode, 'evidence.' + file.id, 'true');
  }

  function photoIdsFor(kind: 'room' | 'asset' | 'keys', targetId?: string) {
    const belongsToThisItem = (id: string) =>
      kind === 'asset' && targetId
        ? values[`${targetId}.evidence.${id}`] === 'true'
        : kind === 'room' && targetId
          ? values[`roomCheck.${targetId}.evidence.${id}`] === 'true'
          : kind === 'keys'
            ? selectedKeyEvidence.includes(id)
            : selectedEvidence.includes(id);
    return availableEvidence.filter(belongsToThisItem);
  }

  function photoGallery(kind: 'room' | 'asset' | 'keys', targetId?: string) {
    // Every thumbnail belongs to this inspection; no cross-room image choices.
    const photos = photoIdsFor(kind, targetId);
    if (!photos.length) return null;
    const remove = (id: string) => {
      if (kind === 'asset' && targetId) set(`${targetId}.evidence.${id}`, 'false');
      if (kind === 'room' && targetId)
        setRoomCheck(targetId as MoveInRoomCheckCode, `evidence.${id}`, 'false');
      if (kind === 'keys') setSelectedKeyEvidence((ids) => ids.filter((value) => value !== id));
      if (kind === 'room' && !targetId)
        setSelectedEvidence((ids) => ids.filter((value) => value !== id));
      // No server-side file DELETE exists: remove this inspection's attachment
      // on the next Save, preserving any other area's existing references.
      const linkedElsewhere =
        (!(kind === 'room' && !targetId) && selectedEvidence.includes(id)) ||
        (kind !== 'keys' && selectedKeyEvidence.includes(id)) ||
        Object.entries(values).some(
          ([field, value]) =>
            value === 'true' &&
            field.endsWith(`.evidence.${id}`) &&
            field !==
              (kind === 'room' && targetId
                ? `roomCheck.${targetId}.evidence.${id}`
                : `${targetId}.evidence.${id}`),
        );
      if (linkedElsewhere) return;
      setEvidencePool((ids) => ids.filter((value) => value !== id));
      const localPreview = previewFiles.current.get(id);
      if (localPreview) {
        localPreview.dispose();
        previewFiles.current.delete(id);
        setPhotoPreviewUris((items) => {
          const updated = { ...items };
          delete updated[id];
          return updated;
        });
      }
    };
    return (
      <View style={wizardStyles.photoGrid}>
        {photos.map((id, index) => (
          <View key={id} style={wizardStyles.photoTile}>
            <ContractEvidence
              api={api}
              contractId={contract.id}
              evidenceId={id}
              draftHandoverEvidence
              thumbnail
              localThumbnailUri={photoPreviewUris[id]}
              label={`${kind === 'keys' ? 'Ảnh chìa khóa' : 'Ảnh hiện trạng'} ${index + 1}`}
            />
            <IconButton
              icon="close"
              size={20}
              disabled={busy}
              accessibilityLabel={`Xóa ${kind === 'keys' ? 'ảnh chìa khóa' : 'ảnh hiện trạng'} ${index + 1}`}
              style={wizardStyles.removePhoto}
              onPress={() => remove(id)}
            />
          </View>
        ))}
      </View>
    );
  }

  // The returned camera callback only reads the mutation lock after the user
  // confirms a capture; this helper is evaluated during render, not the callback.
  function photoCapture(kind: 'room' | 'asset' | 'keys', targetId?: string) {
    const assetPhoto = kind === 'asset';
    const photoLimit = 5;
    const photoCount = photoIdsFor(kind, targetId).length;
    const optional =
      kind === 'room' && !!targetId && values[`roomCheck.${targetId}.status`] === 'NotApplicable';
    return (
      <View
        testID="inspection-photo-field"
        onLayout={({ nativeEvent }) => recordFieldOffset('photo', nativeEvent.layout.y)}
        style={wizardStyles.section}
      >
        <Text variant="labelMedium" style={{ color: colors.navy }}>
          {kind === 'keys'
            ? 'Ảnh chìa khóa *'
            : optional
              ? 'Ảnh minh chứng (không bắt buộc)'
              : 'Ảnh minh chứng *'}
        </Text>
        {inlineError('photo')}
        <CameraCapture
          label="Chụp ảnh"
          samplePhoto={!canUploadSample}
          presentation="evidence"
          reviewBeforeSubmit
          reviewActionLabel="Dùng ảnh này"
          disabled={busy || photoCount >= photoLimit}
          onCapture={(bytes) =>
            run(
              () => uploadInspectionPhoto(bytes, kind, targetId),
              kind === 'keys'
                ? 'Đã tải ảnh chìa khóa; bấm Lưu để gắn vào biên bản.'
                : assetPhoto
                  ? 'Đã tải và gắn ảnh vào phiếu tài sản.'
                  : 'Đã tải ảnh hiện trạng lên máy chủ.',
              false,
              'photo',
            )
          }
        />
        {photoGallery(kind, targetId)}
      </View>
    );
  }

  function workEntry(
    id: string,
    title: string,
    detail: string,
    status: string,
    onPress: () => void,
    done = false,
    indicator: 'passed' | 'issue' | 'not-applicable' | 'unreviewed' = done
      ? 'passed'
      : 'unreviewed',
    pendingReinspection = false,
  ) {
    const source =
      indicator === 'passed'
        ? 'check-circle-outline'
        : indicator === 'issue'
          ? 'alert-circle-outline'
          : indicator === 'not-applicable'
            ? 'minus-circle-outline'
            : 'clipboard-text-outline';
    const color =
      indicator === 'passed'
        ? colors.green
        : indicator === 'issue'
          ? colors.amber
          : indicator === 'not-applicable'
            ? colors.muted
            : colors.blue;
    return (
      <TouchableRipple
        key={id}
        accessibilityRole="button"
        accessibilityLabel={title}
        disabled={busy}
        onPress={onPress}
        style={[
          wizardStyles.workRow,
          compactPhone && wizardStyles.phoneWorkRow,
          pendingReinspection && wizardStyles.pendingReinspectionCard,
        ]}
      >
        <View style={wizardStyles.rowContent}>
          <Icon source={source} size={23} color={color} />
          <View style={wizardStyles.rowText}>
            <Text variant="titleSmall" style={wizardStyles.rowTitle}>
              {title}
            </Text>
            {!!detail && (
              <Text variant="bodySmall" style={wizardStyles.rowDetail}>
                {detail}
              </Text>
            )}
            {!!status && (
              <Text
                variant="labelSmall"
                style={
                  indicator === 'passed'
                    ? ui.green
                    : indicator === 'issue'
                      ? { color: colors.amber }
                      : ui.muted
                }
              >
                {status}
              </Text>
            )}
          </View>
          <Icon source="chevron-right" size={22} color={colors.blue} />
        </View>
      </TouchableRipple>
    );
  }

  const selectedRoomCode = activeItem?.startsWith('room:')
    ? (activeItem.slice(5) as MoveInRoomCheckCode)
    : null;
  const selectedRoomCheck = roomHandoverChecks.find((check) => check.code === selectedRoomCode);
  const selectedAsset = activeItem?.startsWith('asset:')
    ? draft?.assets.find((asset) => asset.id === activeItem.slice(6))
    : undefined;
  const canonicalAsset = !!draft?.moveInTask?.inventoryTaskId && !!selectedAsset;
  const modalTitle =
    activeItem === 'meter'
      ? `Ghi chỉ số ${meterTask?.label.toLocaleLowerCase('vi') ?? 'công tơ'}`
      : activeItem === 'legacy-inventory'
        ? 'Kiểm kê đầu vào của hợp đồng'
        : activeItem === 'room-summary'
          ? 'Hiện trạng tổng quan'
          : (selectedRoomCheck?.label ??
            selectedAsset?.name ??
            (activeItem === 'keys' ? 'Chìa khóa bàn giao' : ''));

  const hasInlineBack = staff && allowed && !!onBack && !(current?.notFound && legacyFallback);
  useWorkspaceInlineHeader(hasInlineBack);
  if (!allowed) return <Text>Không thể mở biên bản của cơ sở hoặc tài khoản này.</Text>;
  if (current?.notFound && legacyFallback) return <>{legacyFallback}</>;

  return (
    <Box style={compactPhone && staff ? wizardStyles.phoneRoot : undefined}>
      {hasInlineBack ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <IconButton
            icon="arrow-left"
            accessibilityLabel="Quay lại"
            disabled={busy || inventoryBusy || meterBusy}
            onPress={onBack}
            style={{ margin: 0 }}
          />
          <Text variant="titleMedium" style={[wizardStyles.compactTitle, { flex: 1 }]}>
            Kiểm tra bàn giao · phòng {draft?.roomNumber ?? contract.roomNumber ?? ''}
          </Text>
        </View>
      ) : compactPhone && staff ? (
        <View style={wizardStyles.section}>
          <Text variant="titleMedium" style={wizardStyles.compactTitle}>
            Kiểm tra bàn giao · phòng {draft?.roomNumber ?? contract.roomNumber ?? ''}
          </Text>
        </View>
      ) : (
        <Heading
          title={
            staff
              ? `Kiểm tra bàn giao · phòng ${draft?.roomNumber ?? contract.roomNumber ?? ''}`
              : 'Biên bản bàn giao phòng'
          }
        />
      )}
      {loading && <Text>Đang tải biên bản bàn giao…</Text>}
      {!loading && !draft && !error && (
        <Text>Chưa tìm thấy biên bản nháp cho hợp đồng này. Hãy yêu cầu chủ trọ kiểm tra.</Text>
      )}
      {staff && draft && (
        <View style={wizardStyles.section}>
          <View style={wizardStyles.compactSummaryRow}>
            <Pill
              tone={
                draft.status === 'Confirmed' || draft.status === 'PendingOwnerReview'
                  ? 'green'
                  : draft.status === 'Ready'
                    ? 'blue'
                    : 'amber'
              }
            >
              {draft.status === 'Draft' && draft.moveInTask?.status === 'Assigned'
                ? 'Chưa bắt đầu'
                : (statusLabels[draft.status] ?? draft.status)}
            </Pill>
          </View>
          {draft.status === 'Draft' && draft.moveInTask?.status === 'Assigned' && (
            <>
              <Text variant="titleMedium">Chưa bắt đầu công việc</Text>
              <Action
                disabled={busy || loading}
                onPress={() =>
                  void run(beginWork, 'Đã bắt đầu công việc. Bạn có thể kiểm tra phòng và công tơ.')
                }
              >
                Bắt đầu công việc
              </Action>
            </>
          )}
          {(draft.status === 'Draft' || draft.status === 'ReinspectionRequested') &&
            !started &&
            draft.moveInTask?.status !== 'Assigned' && (
              <Text style={ui.muted}>
                Chưa thể ghi nhận. Nhiệm vụ bàn giao cần được phân công và bắt đầu đúng trạng thái.
              </Text>
            )}
          {draft.status === 'PendingOwnerReview' && (
            <Text style={ui.green}>
              Đã gửi kết quả kiểm tra cho chủ trọ. Bạn sẽ nhận được yêu cầu cụ thể nếu cần kiểm tra
              lại.
            </Text>
          )}
          {draft.status === 'ReinspectionRequested' && !sectionOpen && (
            <View testID="handover-reinspection-panel" style={wizardStyles.sectionPanel}>
              <Text variant="titleMedium">Các mục chủ trọ yêu cầu kiểm tra lại</Text>
              {!!draft.reinspectionHistory?.length && (
                <Text>
                  {draft.reinspectionHistory[draft.reinspectionHistory.length - 1]?.reason}
                </Text>
              )}
              {[
                { title: 'Chưa kiểm tra lại', items: pendingReinspectionItems, pending: true },
                { title: 'Đã kiểm tra lại', items: completedReinspectionItems, pending: false },
              ].map(({ title, items, pending }) => (
                <View
                  key={title}
                  testID={pending ? 'reinspection-pending' : 'reinspection-completed'}
                  style={[wizardStyles.workList, !items.length && { display: 'none' }]}
                >
                  {items.map((item, index) => (
                    <View
                      key={`${item.kind}:${item.code ?? item.assetId ?? index}`}
                      testID="reinspection-card"
                      style={[
                        wizardStyles.reinspectionCard,
                        pending && wizardStyles.pendingReinspectionCard,
                      ]}
                    >
                      <Button
                        mode="text"
                        disabled={busy || !started}
                        onPress={() => openReinspectionItem(item.kind, item.code, item.assetId)}
                      >
                        {moveInReinspectionLabel(item, draft)} · Mở kiểm tra
                      </Button>
                    </View>
                  ))}
                </View>
              ))}
            </View>
          )}
          {!!error && !activeItem && (
            <Text accessibilityRole="alert" style={ui.red}>
              {error}
            </Text>
          )}
          {!!notice && !activeItem && <Text style={ui.green}>{notice}</Text>}
          {started && (
            <View
              testID={sectionOpen ? 'handover-section-panel' : undefined}
              style={sectionOpen ? wizardStyles.sectionPanel : wizardStyles.step}
            >
              {sectionOpen && (
                <Button
                  icon="arrow-left"
                  mode="outlined"
                  disabled={busy}
                  style={{ alignSelf: 'flex-start' }}
                  onPress={() => {
                    setSectionOpen(false);
                    resetScroll?.();
                  }}
                >
                  Về 4 mục bàn giao
                </Button>
              )}
              <View style={wizardStyles.header}>
                <View style={wizardStyles.compactSummaryRow}>
                  <Text variant="titleMedium" style={wizardStyles.compactSummaryTitle}>
                    {sectionOpen ? staffSteps[wizardStep]!.title : '4 mục bàn giao phòng'}
                  </Text>
                  {!sectionOpen && (
                    <Pill tone={savedWizardSteps.every(Boolean) ? 'green' : 'blue'}>
                      {savedWizardSteps.filter(Boolean).length}/4 đã ghi nhận
                    </Pill>
                  )}
                </View>
                {!sectionOpen && (
                  <>
                    <ProgressBar
                      progress={savedWizardSteps.filter(Boolean).length / staffSteps.length}
                      color={colors.blue}
                      style={wizardStyles.progress}
                    />
                  </>
                )}
              </View>
              {!sectionOpen ? (
                <View style={wizardStyles.workList}>
                  {staffSteps.map((step, index) =>
                    workEntry(
                      `section-${index}`,
                      `${index + 1}. ${step.title}`,
                      index === 0
                        ? `${Number(!!draft.electricity) + Number(!!draft.water)}/2 công tơ đã xác nhận`
                        : index === 1
                          ? `${checkedRooms}/8 mục đã kiểm tra`
                          : index === 2
                            ? `${checkedAssets}/${draft.assets.length} nhóm tài sản đã kiểm tra`
                            : keyDetail,
                      index === 3
                        ? savedWizardSteps[3]
                          ? 'Đã ghi nhận'
                          : index === recommendedStep
                            ? 'Nên làm tiếp'
                            : ''
                        : savedWizardSteps[index]
                          ? index === 1 && inspectionIssues.length
                            ? `Đã ghi nhận · ${inspectionIssues.length} khu vực có vấn đề`
                            : 'Đã lưu đủ'
                          : index === recommendedStep
                            ? 'Nên làm tiếp'
                            : 'Chưa hoàn tất',
                      () => goToStep(index),
                      savedWizardSteps[index],
                      index === 1 && inspectionIssues.length ? 'issue' : undefined,
                    ),
                  )}
                </View>
              ) : (
                <View style={wizardStyles.section}>
                  {wizardStep === 0 && (
                    <>
                      <Text>
                        Chỉ số công tơ điện:{' '}
                        {draft.electricity
                          ? formatMeterReading(draft.electricity.value, 'kWh')
                          : 'Chưa ghi'}
                      </Text>
                      <Text>
                        Chỉ số công tơ nước:{' '}
                        {draft.water ? formatMeterReading(draft.water.value, 'm³') : 'Chưa ghi'}
                      </Text>
                      <ContractInitialMeterTasks
                        contract={contract}
                        integrated
                        moveInTaskId={draft.moveInTask?.id}
                        moveInStarted={started}
                        refreshRevision={revision}
                        onOpenTask={(id, label) => {
                          setMeterTask({ id, label });
                          setActiveItem('meter');
                        }}
                      />
                    </>
                  )}
                  {wizardStep === 1 && (
                    <View style={wizardStyles.workList}>
                      {workEntry(
                        'room-condition',
                        'Hiện trạng chung',
                        draft.roomCondition || 'Không có ghi chú',
                        (draft.evidenceIds ?? []).length > 0 ? 'Đã lưu' : 'Chưa kiểm tra',
                        () => setActiveItem('room-summary'),
                        (draft.evidenceIds ?? []).length > 0,
                      )}
                      {roomHandoverChecks.map(({ code, label }) => {
                        const check = (draft.roomChecks ?? []).find((item) => item.code === code);
                        return workEntry(
                          code,
                          label,
                          check?.notes?.trim() || '',
                          check
                            ? `${roomStatusLabels[check.status]}${check.status === 'NotApplicable' || check.evidenceIds.length ? '' : ' · Thiếu ảnh'}`
                            : 'Chưa kiểm tra',
                          () => setActiveItem(`room:${code}`),
                          !!check &&
                            (check.status === 'NotApplicable' ||
                              (check.evidenceIds ?? []).length > 0),
                          check?.status === 'Issue'
                            ? 'issue'
                            : check?.status === 'NotApplicable'
                              ? 'not-applicable'
                              : undefined,
                        );
                      })}
                      {inspectionIssues.length > 0 && (
                        <Text style={ui.red}>{inspectionIssues.length} khu vực có vấn đề</Text>
                      )}
                    </View>
                  )}
                  {wizardStep === 2 && (
                    <View style={wizardStyles.workList}>
                      {draft.moveInTask?.inventoryTaskId &&
                        draft.assets.length === 0 &&
                        workEntry(
                          'legacy-inventory',
                          'Xác nhận phòng không có tài sản',
                          'Kiểm tra danh sách tài sản của phòng.',
                          draft.moveInTask.inventoryStatus === 'Completed'
                            ? 'Đã hoàn tất'
                            : 'Cần hoàn thành',
                          () => setActiveItem('legacy-inventory'),
                          draft.moveInTask.inventoryStatus === 'Completed',
                        )}
                      {draft.moveInTask?.inventoryTaskId && !!current?.inventoryError && (
                        <View style={wizardStyles.section}>
                          <Text accessibilityRole="alert" style={ui.red}>
                            Không tải được trạng thái kiểm kê: {current.inventoryError}
                          </Text>
                        </View>
                      )}
                      {draft.assets.length === 0 && (
                        <Text style={ui.muted}>
                          {draft.noAssetsConfirmed
                            ? 'Chủ trọ đã xác nhận phòng không có tài sản.'
                            : 'Chưa có danh sách tài sản; cần chủ trọ kiểm tra cấu hình.'}
                        </Text>
                      )}
                      {draft.moveInTask?.inventoryTaskId
                        ? draft.assets.map((asset) => {
                            const item = inventory?.items.find((entry) => entry.id === asset.id);
                            const pendingReinspection = isPendingInventoryReinspection(asset.id);
                            const saved =
                              !!item &&
                              !pendingReinspection &&
                              hasSavedInventoryItem(item, inventory?.status === 'Completed');
                            const passed = saved && item?.condition === 'Good';
                            const problem =
                              saved &&
                              (item?.condition === 'Missing' || item?.condition === 'Damaged');
                            return workEntry(
                              asset.id,
                              asset.name,
                              item
                                ? `Dự kiến ${item.expectedQuantity} · Thực tế ${item.actualQuantity ?? 'chưa ghi'}`
                                : `Dự kiến ${asset.configuredQuantity ?? 'chưa rõ'} ${asset.unit ?? 'đơn vị'}`,
                              pendingReinspection
                                ? 'Chưa kiểm tra lại'
                                : saved
                                  ? `Đã kiểm kê · ${inventoryStatusLabels[item!.condition!]}`
                                  : 'Chưa kiểm kê',
                              () => setActiveItem(`asset:${asset.id}`),
                              saved,
                              passed ? 'passed' : problem ? 'issue' : 'unreviewed',
                              pendingReinspection,
                            );
                          })
                        : draft.assets.map((asset) =>
                            workEntry(
                              asset.id,
                              asset.name,
                              asset.configuredQuantity == null
                                ? 'Đối chiếu tình trạng thực tế'
                                : `Cần đối chiếu ${asset.configuredQuantity} ${asset.unit ?? 'đơn vị'}`,
                              asset.checked ? 'Đã kiểm tra' : 'Chưa kiểm tra',
                              () => setActiveItem(`asset:${asset.id}`),
                              asset.checked,
                            ),
                          )}
                    </View>
                  )}
                  {wizardStep === 3 && (
                    <View style={wizardStyles.workList}>
                      {workEntry(
                        'keys',
                        'Chìa khóa bàn giao',
                        keyDetail,
                        savedWizardSteps[3] ? 'Đã ghi nhận' : '',
                        () => setActiveItem('keys'),
                        savedWizardSteps[3],
                      )}
                    </View>
                  )}
                </View>
              )}
            </View>
          )}
          {started && !sectionOpen && (
            <View style={wizardStyles.section}>
              <Text variant="titleMedium">
                {draft.status === 'ReinspectionRequested'
                  ? 'Hoàn thành kiểm tra lại'
                  : 'Hoàn thành nhiệm vụ kiểm tra'}
              </Text>
              {!inspectionReady && (
                <Text style={ui.muted}>
                  {draft.status === 'ReinspectionRequested' && !reinspectionReady
                    ? 'Hoàn tất các mục cần kiểm tra lại.'
                    : `${savedWizardSteps.filter(Boolean).length}/4 mục đã hoàn tất.`}
                </Text>
              )}
              <Action
                disabled={busy || !inspectionReady || !!activeItem}
                onPress={() => void run(submitInspection, '')}
              >
                {draft.status === 'ReinspectionRequested'
                  ? 'Xác nhận hoàn thành kiểm tra lại'
                  : 'Xác nhận hoàn thành'}
              </Action>
            </View>
          )}
        </View>
      )}
      {draft && !editing && tenant && (
        <TenantMoveInHandoverSummary
          api={api}
          contractId={contract.id}
          draft={draft}
          documents={current?.documents ?? []}
          documentsError={current?.documentsError}
          documentsLoading={current?.documentsLoading}
        />
      )}

      {staff && draft?.status === 'Ready' && (
        <Text>Chủ trọ đã đánh dấu sẵn sàng. Khách thuê có thể xem và xác nhận biên bản.</Text>
      )}
      {staff && draft?.status === 'ChangesRequested' && (
        <Text>
          Đã có yêu cầu sửa từ khách thuê. Chờ chủ trọ quyết định trước khi nhân viên cập nhật biên
          bản.
        </Text>
      )}
      {staff && draft && started && (
        <Modal visible={!!activeItem} transparent animationType="slide" onRequestClose={closeItem}>
          <KeyboardAvoidingView
            style={[wizardStyles.modalOverlay, compactPhone && wizardStyles.phoneModalOverlay]}
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          >
            <View style={[wizardStyles.modalCard, compactPhone && wizardStyles.phoneModalCard]}>
              <View
                style={[wizardStyles.modalHeader, compactPhone && wizardStyles.phoneModalHeader]}
              >
                <Row spread>
                  <View style={wizardStyles.rowText}>
                    <Text variant="titleMedium" style={wizardStyles.rowTitle}>
                      {modalTitle}
                    </Text>
                  </View>
                  <Button
                    mode="text"
                    disabled={busy || inventoryBusy || meterBusy}
                    onPress={closeItem}
                  >
                    Đóng
                  </Button>
                </Row>
              </View>
              <View style={{ flexShrink: 1, minHeight: 0 }}>
                <ScrollView
                  ref={modalScroll}
                  style={{ flexShrink: 1 }}
                  contentContainerStyle={[
                    wizardStyles.modalBody,
                    compactPhone && wizardStyles.phoneModalBody,
                  ]}
                  keyboardShouldPersistTaps="handled"
                >
                  {inlineError('general')}
                  {activeItem === 'meter' && meterTask && (
                    <MeterTaskScreen
                      embedded
                      taskId={meterTask.id}
                      onBusyChange={setMeterBusy}
                      onReturn={() => {
                        setMeterBusy(false);
                        setActiveItem(null);
                        setMeterTask(null);
                        setRevision((value) => value + 1);
                      }}
                    />
                  )}
                  {activeItem === 'legacy-inventory' && draft.moveInTask?.inventoryTaskId && (
                    <StaffMoveInInventoryScreen
                      embeddedTaskId={draft.moveInTask.inventoryTaskId}
                      developmentDemo={contract.isDevelopmentDemo === true}
                      onPaneChange={() => modalScroll.current?.scrollTo({ y: 0, animated: false })}
                    />
                  )}
                  {canonicalAsset && selectedAsset && draft.moveInTask?.inventoryTaskId && (
                    <StaffMoveInInventoryScreen
                      key={selectedAsset.id}
                      embeddedTaskId={draft.moveInTask.inventoryTaskId}
                      embeddedItemId={selectedAsset.id}
                      developmentDemo={contract.isDevelopmentDemo === true}
                      onBusyChange={setInventoryBusy}
                      onItemSaved={() => {
                        setActiveItem(null);
                        setRevision((value) => value + 1);
                        onUpdated?.();
                      }}
                      onPaneChange={() => modalScroll.current?.scrollTo({ y: 0, animated: false })}
                    />
                  )}
                  {activeItem === 'room-summary' && (
                    <View style={wizardStyles.section}>
                      <Input
                        label="Ghi chú"
                        value={values.roomCondition ?? ''}
                        disabled={busy}
                        multiline
                        onChange={(value) => set('roomCondition', value)}
                      />
                      {photoCapture('room')}
                    </View>
                  )}
                  {selectedRoomCode && selectedRoomCheck && (
                    <View style={wizardStyles.section}>
                      <View testID="inspection-status-field" style={{ gap: 6 }}>
                        {compactPhone ? (
                          <View style={wizardStyles.conditionOptions}>
                            {(
                              [
                                ['Passed', 'Đạt'],
                                ['Issue', 'Có vấn đề'],
                                ['NotApplicable', 'Không áp dụng'],
                              ] as const
                            ).map(([value, label]) => (
                              <RadioButton.Item
                                key={value}
                                label={label}
                                value={value}
                                status={
                                  values['roomCheck.' + selectedRoomCode + '.status'] === value
                                    ? 'checked'
                                    : 'unchecked'
                                }
                                onPress={() => setRoomCheck(selectedRoomCode, 'status', value)}
                                disabled={busy}
                                mode="android"
                                color={colors.blue}
                                style={[
                                  wizardStyles.conditionOption,
                                  !!fieldError('status') && { borderColor: colors.red },
                                  values['roomCheck.' + selectedRoomCode + '.status'] === value &&
                                    wizardStyles.conditionSelected,
                                ]}
                              />
                            ))}
                          </View>
                        ) : (
                          <SegmentedButtons
                            value={values['roomCheck.' + selectedRoomCode + '.status'] ?? ''}
                            onValueChange={(value) =>
                              setRoomCheck(selectedRoomCode, 'status', value)
                            }
                            density="small"
                            buttons={[
                              { value: 'Passed', label: 'Đạt', disabled: busy },
                              { value: 'Issue', label: 'Có vấn đề', disabled: busy },
                              { value: 'NotApplicable', label: 'Không áp dụng', disabled: busy },
                            ]}
                          />
                        )}
                        {inlineError('status')}
                      </View>
                      <Input
                        label={'Ghi chú (không bắt buộc)'}
                        value={values['roomCheck.' + selectedRoomCode + '.notes'] ?? ''}
                        disabled={busy}
                        multiline
                        onChange={(value) => setRoomCheck(selectedRoomCode, 'notes', value)}
                      />
                      {photoCapture('room', selectedRoomCode)}
                    </View>
                  )}
                  {selectedAsset && !canonicalAsset && (
                    <View style={wizardStyles.section}>
                      <HandoverAssetFields
                        asset={selectedAsset}
                        values={values}
                        set={set}
                        evidenceIds={availableEvidence}
                        disabled={busy}
                        quantities={!!draft.inventoryToken}
                        showCheckWithoutQuantities
                        compact
                        embedded
                        hideEvidenceChoices
                        checkError={fieldError('assetCheck')}
                        onCheckLayout={(y) => recordFieldOffset('assetCheck', y)}
                      />
                      {photoCapture('asset', selectedAsset.id)}
                    </View>
                  )}
                  {activeItem === 'keys' && (
                    <View style={wizardStyles.section}>
                      <View testID="inspection-key-field">
                        <Input
                          label="Số lượng chìa khóa bàn giao"
                          numeric
                          value={keyQuantity}
                          disabled={busy}
                          error={fieldError('keyQuantity')}
                          onChange={(value) => {
                            setKeyQuantity(value);
                            clearFieldError('keyQuantity');
                          }}
                        />
                      </View>
                      <Input
                        label="Ghi chú chìa khóa (nếu có)"
                        multiline
                        value={keyNotes}
                        disabled={busy}
                        onChange={(value) => {
                          setKeyNotes(value);
                        }}
                      />
                      {photoCapture('keys')}
                    </View>
                  )}
                  {!!notice && <Text style={ui.green}>{notice}</Text>}
                </ScrollView>
                {canUploadSample &&
                  activeItem &&
                  activeItem !== 'meter' &&
                  !canonicalAsset &&
                  activeItem !== 'legacy-inventory' && (
                    <FloatingDemoPhotoButton
                      disabled={
                        busy ||
                        photoIdsFor(
                          activeItem === 'keys' ? 'keys' : selectedAsset ? 'asset' : 'room',
                          selectedAsset?.id ?? selectedRoomCode ?? undefined,
                        ).length >= 5
                      }
                      onPress={() => {
                        const kind =
                          activeItem === 'keys' ? 'keys' : selectedAsset ? 'asset' : 'room';
                        const targetId = selectedAsset?.id ?? selectedRoomCode ?? undefined;
                        if (!canUploadSample || busy || photoIdsFor(kind, targetId).length >= 5)
                          return;
                        void run(
                          async () => {
                            const bytes = handoverDemoJpeg();
                            try {
                              await uploadInspectionPhoto(bytes, kind, targetId);
                            } finally {
                              bytes.fill(0);
                            }
                          },
                          'Đã tải ảnh giả lập DEV lên biên bản test.',
                          false,
                          'photo',
                        );
                      }}
                    />
                  )}
              </View>
              {activeItem !== 'meter' && activeItem !== 'legacy-inventory' && !canonicalAsset && (
                <View
                  style={[wizardStyles.modalFooter, compactPhone && wizardStyles.phoneModalFooter]}
                >
                  <View style={{ flex: 1 }}>
                    <Button mode="outlined" disabled={busy} onPress={closeItem}>
                      Để sau
                    </Button>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Button
                      mode="contained"
                      loading={busy}
                      disabled={busy || loading}
                      onPress={() => void run(saveDraft, '')}
                    >
                      Lưu tiến độ
                    </Button>
                  </View>
                </View>
              )}
            </View>
            {activeItem === 'meter' && meterBusy && <MeterProcessingOverlay />}
          </KeyboardAvoidingView>
        </Modal>
      )}

      {tenant && draft && draft.status !== 'Confirmed' && (
        <>
          {canTenantRespondToMoveIn(draft) ? (
            <>
              <Heading
                title="Ký biên bản bàn giao"
                detail="Đọc PDF chủ trọ đã ký và ký trực tiếp bằng tài khoản khách thuê đang đăng nhập"
              />
              {contract.status !== 'Active' && (
                <Text style={ui.muted}>Chờ hợp đồng được kích hoạt để ký nhận bàn giao.</Text>
              )}
              {contract.status === 'Active' && (
                <>
                  <Text variant="titleSmall">Chữ ký của khách thuê</Text>
                  <SignaturePad disabled={busy} onChange={setTenantDrawing} />
                  <Checkbox.Item
                    mode="android"
                    label="Tôi đã xem biên bản và đồng ý nhận phòng theo hiện trạng ghi nhận, kể cả các mục có vấn đề"
                    status={acknowledged ? 'checked' : 'unchecked'}
                    disabled={busy}
                    onPress={() => setAcknowledged(!acknowledged)}
                  />
                  <Action
                    disabled={busy || !acknowledged || !tenantDrawing}
                    onPress={() =>
                      void run(
                        signTenantInSession,
                        'Đã ký và hoàn thành bàn giao. PDF có đủ chữ ký đã được lưu.',
                      )
                    }
                  >
                    Ký và hoàn tất bàn giao
                  </Action>
                </>
              )}
              <Action
                secondary
                disabled={busy}
                onPress={() => {
                  setActionError('');
                  setCorrectionReason('');
                  setCorrectionOpen(true);
                }}
              >
                Gửi yêu cầu chỉnh sửa
              </Action>
            </>
          ) : (
            <Text>
              Biên bản đang được nhân viên kiểm tra hoặc chủ trọ xem xét. Bạn sẽ nhận được bản PDF
              đã ký của chủ trọ trước khi ký nhận bàn giao.
            </Text>
          )}
        </>
      )}
      {tenant && draft && correctionOpen && (
        <Modal visible transparent animationType="slide" onRequestClose={closeCorrection}>
          <KeyboardAvoidingView
            style={[wizardStyles.modalOverlay, compactPhone && wizardStyles.phoneModalOverlay]}
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          >
            <View
              style={[
                wizardStyles.modalCard,
                { maxWidth: 460 },
                compactPhone && wizardStyles.phoneModalCard,
              ]}
            >
              <View
                style={[wizardStyles.modalHeader, compactPhone && wizardStyles.phoneModalHeader]}
              >
                <Row spread>
                  <Text variant="titleMedium" style={wizardStyles.rowTitle}>
                    Yêu cầu chỉnh sửa biên bản
                  </Text>
                  <Button mode="text" disabled={busy} onPress={closeCorrection}>
                    Đóng
                  </Button>
                </Row>
              </View>
              <CorrectionBody
                testID="handover-correction-body"
                style={
                  Platform.OS === 'web'
                    ? [
                        { flexShrink: 1, overflow: 'scroll' },
                        wizardStyles.modalBody,
                        compactPhone && wizardStyles.phoneModalBody,
                      ]
                    : { flexShrink: 1 }
                }
                {...(Platform.OS === 'web'
                  ? {}
                  : {
                      keyboardShouldPersistTaps: 'handled' as const,
                      contentContainerStyle: [
                        wizardStyles.modalBody,
                        compactPhone && wizardStyles.phoneModalBody,
                      ],
                    })}
              >
                <Text style={ui.muted}>Mô tả nội dung cần chủ trọ kiểm tra và chỉnh sửa.</Text>
                <Input
                  label="Lý do yêu cầu chỉnh sửa"
                  multiline
                  value={correctionReason}
                  disabled={busy}
                  onChange={(value) => setCorrectionReason(value.slice(0, 2000))}
                />
                {!!actionError && (
                  <Text accessibilityRole="alert" style={ui.red}>
                    {actionError}
                  </Text>
                )}
              </CorrectionBody>
              <View
                style={[wizardStyles.modalFooter, compactPhone && wizardStyles.phoneModalFooter]}
              >
                <View style={{ flex: 1 }}>
                  <Button mode="outlined" disabled={busy} onPress={closeCorrection}>
                    Hủy
                  </Button>
                </View>
                <View style={{ flex: 1 }}>
                  <Button
                    mode="contained"
                    loading={busy}
                    disabled={busy || !correctionReason.trim()}
                    onPress={() => {
                      void (async () => {
                        const succeeded = await run(
                          requestTenantCorrection,
                          'Đã gửi yêu cầu sửa biên bản cho chủ trọ.',
                        );
                        if (succeeded) {
                          setCorrectionOpen(false);
                          setCorrectionReason('');
                        }
                      })();
                    }}
                  >
                    Gửi yêu cầu
                  </Button>
                </View>
              </View>
            </View>
          </KeyboardAvoidingView>
        </Modal>
      )}
      {(!staff || !draft) && !!error && (
        <Text accessibilityRole="alert" style={ui.red}>
          {error}
        </Text>
      )}
      {(!staff || !draft) && !!notice && <Text style={ui.green}>{notice}</Text>}
    </Box>
  );
}
