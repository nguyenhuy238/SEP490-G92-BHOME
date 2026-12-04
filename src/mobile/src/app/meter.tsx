import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AppState,
  BackHandler,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { Redirect, router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { ActivityIndicator, Button, Checkbox, Text } from 'react-native-paper';
import { CameraCapture } from '../components/CameraCapture';
import { StaffMeterReadingEvidence } from '../components/StaffMeterReadingEvidence';
import { Field, Page, styles } from '../components/Controls';
import { Box, Heading, Pill, ui } from '../components/WorkspaceKit';
import { WorkspaceShell } from '../components/WorkspaceShell';
import { useSession } from '../lib/SessionProvider';
import { useFeedbackState } from '../lib/useFeedbackState';
import { showSuccess } from '../lib/toast';
import { errorMessage, type MeterTask } from '../lib/api';
import { formatMeterReading } from '../../../../packages/client-core/src/localization';
import type { ConfirmedReading } from '../../../../packages/client-core/src/meter';
import { meterService } from '../services/meterService';
import { meterProfile, type MeterRoi } from '../lib/meterRoi';
import { meterOcrFeedback } from '../services/meterOcrFeedback';
import { MeterRoomOverview } from '../screens/MeterRoomOverview';
import { meterRoundLabel, roomMeterTasks } from '../features/workspace/roomMeterTasks';
import { useWorkspace } from '../features/workspace/WorkspaceProvider';
import { colors as c } from '../theme/theme';
import {
  estimatedConsumption,
  integerReadingInput,
  normalizedReading,
  readingDecreased,
  readingError,
} from '../features/workspace/meterReading';

export default function MeterScreen() {
  const { taskId } = useLocalSearchParams<{ taskId: string }>();
  const { api, session } = useSession();
  const { staffLocationId } = useWorkspace();
  if (!api || !session) return <Redirect href="/" />;
  if (!session.roles.includes('Staff'))
    return (
      <Page>
        <Text>Chỉ nhân viên được phân công tại cơ sở mới có thể ghi chỉ số.</Text>
      </Page>
    );
  if (!staffLocationId)
    return (
      <WorkspaceShell screen="meter-reading">
        <Text>Chưa có cơ sở được phân công để ghi chỉ số.</Text>
      </WorkspaceShell>
    );
  if (!taskId)
    return (
      <WorkspaceShell screen="meter-reading">
        <Text>Không tìm thấy mã tác vụ.</Text>
      </WorkspaceShell>
    );
  return (
    <RoomMeterScreen
      key={`${session.userId}:${staffLocationId}:${taskId}`}
      taskId={taskId}
      staffLocationId={staffLocationId}
    />
  );
}

function RoomMeterScreen({ taskId, staffLocationId }: { taskId: string; staffLocationId: string }) {
  const { api } = useSession();
  const [tasks, setTasks] = useState<MeterTask[]>([]);
  const [readings, setReadings] = useState<Record<string, ConfirmedReading>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useFeedbackState();
  const [revision, setRevision] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [modalBusy, setModalBusy] = useState(false);
  const loadAbort = useRef<AbortController | null>(null);
  const reload = useCallback(() => {
    setLoading(true);
    setError('');
    setRevision((value) => value + 1);
  }, [setError]);
  const returnToOverview = useCallback(() => {
    setSelected(null);
    setModalBusy(false);
    reload();
  }, [reload]);
  useFocusEffect(
    useCallback(() => {
      reload();
      return () => loadAbort.current?.abort();
    }, [reload]),
  );
  useEffect(() => {
    if (!api || revision === 0) return;
    const controller = new AbortController();
    loadAbort.current = controller;
    void (async () => {
      try {
        const client = meterService(api);
        const current = await client.task(taskId, controller.signal);
        if (current.locationId !== staffLocationId)
          throw new Error(
            'Nhiệm vụ không thuộc cơ sở đang làm việc. Hãy chọn đúng cơ sở ở trang chủ.',
          );
        const candidates: MeterTask[] = [];
        if (current.roomId && current.locationId) {
          for (let page = 1; ; page++) {
            const batch = await api.request<MeterTask[]>(
              `/api/v1/capture/meter-tasks?roomId=${encodeURIComponent(current.roomId)}&locationId=${encodeURIComponent(current.locationId)}&page=${page}`,
              { signal: controller.signal },
            );
            if (controller.signal.aborted) return;
            candidates.push(...batch);
            if (batch.length < 100) break;
          }
        }
        const roomTasks = roomMeterTasks(current, candidates);
        const saved: Record<string, ConfirmedReading> = {};
        for (const task of roomTasks) {
          if (task.confirmedReadingId)
            saved[task.id] = await client.reading(task.confirmedReadingId, controller.signal);
          else if (task.status === 2) throw new Error('Missing confirmed meter reading.');
        }
        if (controller.signal.aborted) return;
        setTasks(roomTasks);
        setReadings(saved);
      } catch (failure) {
        if (!controller.signal.aborted) {
          setTasks([]);
          setReadings({});
          setError(errorMessage(failure));
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [api, taskId, staffLocationId, revision, setError]);
  useEffect(() => {
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'active' && !selected) reload();
    });
    return () => listener.remove();
  }, [selected, reload]);
  const selectedTask = tasks.find((task) => task.id === selected);
  // Keep legacy direct Initial/Final routes intact; only the periodic workspace
  // uses the new room modal. Handover and move-out already embed their own capture.
  if (selectedTask && selectedTask.purpose !== 1)
    return (
      <MeterTaskScreen key={selectedTask.id} taskId={selectedTask.id} onReturn={returnToOverview} />
    );
  const selectedReading = selectedTask ? readings[selectedTask.id] : undefined;
  const closeModal = () => {
    if (!modalBusy) returnToOverview();
  };
  const meterName = selectedTask?.utilityType === 0 ? 'điện' : 'nước';
  return (
    <>
      <MeterRoomOverview
        tasks={tasks}
        readings={readings}
        loading={loading}
        error={error}
        onSelect={setSelected}
        onReload={reload}
        onBack={() => {
          if (router.canGoBack()) router.back();
          else
            router.replace({
              pathname: '/workspace/[screen]',
              params: { screen: 'meter-reading' },
            });
        }}
      />
      {selectedTask && (
        <Modal visible transparent animationType="slide" onRequestClose={closeModal}>
          <KeyboardAvoidingView
            style={meterModalStyles.overlay}
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          >
            <View style={meterModalStyles.card} testID="periodic-meter-modal-card">
              <View style={meterModalStyles.header}>
                <Text variant="titleMedium" style={meterModalStyles.title}>
                  {selectedReading ? 'Chỉ số' : 'Ghi chỉ số'} công tơ {meterName}
                </Text>
                <Button mode="text" disabled={modalBusy} onPress={closeModal}>
                  Đóng
                </Button>
              </View>
              <ScrollView
                style={meterModalStyles.scroll}
                contentContainerStyle={meterModalStyles.body}
                keyboardShouldPersistTaps="handled"
              >
                <MeterTaskScreen
                  key={selectedTask.id}
                  embedded
                  confirmedDetail={!!selectedReading}
                  taskId={selectedTask.id}
                  onReturn={returnToOverview}
                  onBusyChange={setModalBusy}
                />
              </ScrollView>
            </View>
            {modalBusy && <MeterProcessingOverlay testID="periodic-meter-processing-overlay" />}
          </KeyboardAvoidingView>
        </Modal>
      )}
    </>
  );
}

const meterModalStyles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 12,
    backgroundColor: 'rgba(13, 26, 49, 0.62)',
  },
  card: {
    width: '100%',
    maxWidth: 620,
    maxHeight: '93%',
    borderRadius: 16,
    backgroundColor: c.white,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: c.border,
  },
  title: { flex: 1, color: c.primary, fontWeight: '700' },
  scroll: { flexShrink: 1, minHeight: 0 },
  body: { padding: 16, gap: 12, paddingBottom: 24 },
  processingOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 2,
    elevation: 8,
    backgroundColor: 'rgba(13, 26, 49, 0.36)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  processingCard: {
    width: 208,
    maxWidth: '90%',
    alignItems: 'center',
    backgroundColor: c.white,
    borderRadius: 16,
    padding: 20,
    gap: 12,
  },
});

export function MeterProcessingOverlay({
  testID = 'meter-processing-overlay',
}: {
  testID?: string;
}) {
  return (
    <View style={meterModalStyles.processingOverlay} testID={testID} accessibilityViewIsModal>
      <View style={meterModalStyles.processingCard}>
        <ActivityIndicator size="large" color={c.primary} accessibilityLabel="Đang xử lý chỉ số" />
        <Text variant="titleMedium" accessibilityLiveRegion="polite">
          Đang xử lý…
        </Text>
      </View>
    </View>
  );
}

export function MeterTaskScreen({
  taskId,
  onReturn,
  embedded = false,
  confirmedDetail = false,
  onBusyChange,
}: {
  taskId: string;
  onReturn: () => void;
  embedded?: boolean;
  confirmedDetail?: boolean;
  onBusyChange?: (busy: boolean) => void;
}) {
  const { api } = useSession();
  const [task, setTask] = useState<MeterTask | null>(null);
  const [reading, setReading] = useState('');
  const [evidence, setEvidence] = useState('');
  const [checked, setChecked] = useState(false);
  const [step, setStep] = useState(1);
  const [error, setError] = useFeedbackState('error', false);
  const [operation, setOperation] = useState<'upload' | 'ocr' | 'save' | null>(null);
  const [ocrFeedback, setOcrFeedback] = useState('');
  const busy = operation !== null;
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [saved, setSaved] = useState<ConfirmedReading | null>(null);
  const [correcting, setCorrecting] = useState(false);
  const lock = useRef(false);
  const abort = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  const photoGeneration = useRef(0);
  const clearPhoto = () => {
    photoGeneration.current++;
    abort.current?.abort();
    setOcrFeedback('');
    setEvidence('');
    setReading('');
    setChecked(false);
    setStep(1);
    setError('');
  };
  useEffect(() => {
    mounted.current = true;
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') abort.current?.abort();
    });
    return () => {
      mounted.current = false;
      sub.remove();
      abort.current?.abort();
    };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    if (api)
      void (async () => {
        try {
          const current = await meterService(api).task(taskId, controller.signal);
          if (controller.signal.aborted) return;
          setTask(current);
          if (current.confirmedReadingId) {
            const result = await meterService(api).reading(
              current.confirmedReadingId,
              controller.signal,
            );
            if (!controller.signal.aborted) setSaved(result);
          }
        } catch (e) {
          if (!controller.signal.aborted) setError(errorMessage(e));
        } finally {
          if (!controller.signal.aborted) setLoading(false);
        }
      })();
    return () => controller.abort();
  }, [api, taskId, revision, setError]);
  const back = () => {
    if (!lock.current) onReturn();
  };
  useFocusEffect(useCallback(() => () => abort.current?.abort(), []));
  useFocusEffect(
    useCallback(() => {
      // React Native Web has no hardware back button, and calling BackHandler
      // there shows a red runtime error. Browser history stays with Expo Router.
      if (Platform.OS === 'web') return undefined;
      const listener = BackHandler.addEventListener('hardwareBackPress', () => {
        if (!lock.current) onReturn();
        return true;
      });
      return () => listener.remove();
    }, [onReturn]),
  );
  const unit = task?.utilityType === 0 ? 'kWh' : 'm³';
  const meterLabel = task?.utilityType === 0 ? 'Công tơ điện' : 'Công tơ nước';
  const captureLabel = task?.utilityType === 0 ? 'Chụp công tơ điện' : 'Chụp công tơ nước';
  const isInitial = task?.purpose === 0;
  const validation = task ? readingError(reading) : '';
  // A new contract baseline on a reused physical meter must also be monotonic.
  const decreased = readingDecreased(reading, task?.previousValue ?? null);
  const consumption =
    isInitial || validation ? null : estimatedConsumption(reading, task?.previousValue ?? null);
  const editable =
    !!task &&
    (task.status < 2 ||
      (correcting && !!saved && task.canCorrect === true && task.version != null));

  async function uploadPhoto(bytes: Uint8Array<ArrayBuffer>, roi?: MeterRoi) {
    if (lock.current || !api || !editable) return;
    // Back/forward through an unchanged photo preserves the Staff's correction.
    if (evidence && step === 1) {
      setStep(2);
      return;
    }
    lock.current = true;
    setStep(2);
    setOperation('upload');
    setError('');
    setEvidence('');
    setChecked(false);
    setReading('');
    setOcrFeedback('');
    const generation = photoGeneration.current;
    const isCurrent = () => mounted.current && photoGeneration.current === generation;
    const controller = new AbortController();
    abort.current = controller;
    onBusyChange?.(true);
    let timeout = setTimeout(() => controller.abort(), 45000);
    try {
      const file = await api.image<{ id: string }>(
        `/api/v1/capture/meter-tasks/${encodeURIComponent(taskId)}/evidence`,
        bytes,
        controller.signal,
        'PUT',
      );
      if (controller.signal.aborted) throw new Error('Đã dừng tải ảnh.');
      if (!file.id) throw new Error('Máy chủ chưa xác nhận ảnh minh chứng.');
      if (!isCurrent()) return;
      // Use exactly the uploaded image; the server selects the reader from the task.
      // A missing/disabled capability or OCR failure must never require a second upload.
      clearTimeout(timeout);
      timeout = setTimeout(() => controller.abort(), 2500);
      const client = meterService(api);
      const available = await client.ocrAvailable(controller.signal).catch(() => false);
      clearTimeout(timeout);
      if (available && !controller.signal.aborted && isCurrent()) {
        setOperation('ocr');
        // The evidence upload is complete. Let Staff skip OCR or close the
        // enclosing modal; keep the child locked until the OCR request settles.
        onBusyChange?.(false);
        setOcrFeedback('OCR chưa đọc được. Hãy nhập chỉ số thủ công.');
        timeout = setTimeout(() => controller.abort(), 15000);
        try {
          const proposal = await client.suggest(taskId, bytes, controller.signal, roi);
          if (!controller.signal.aborted && isCurrent()) {
            const raw = proposal.proposedFields?.reading;
            const suggested = typeof raw === 'string' ? integerReadingInput(raw) : '';
            const valid = proposal.isFallback === false && !readingError(suggested);
            const feedback = meterOcrFeedback(valid ? proposal : { ...proposal, isFallback: true });
            setReading(valid ? suggested : '');
            setOcrFeedback(
              /^\d+\.\d*[1-9]\d*$/.test(suggested)
                ? `${feedback} OCR trả về chỉ số có phần thập phân. Không tự làm tròn; hãy đối chiếu ảnh và nhập chỉ số nguyên.`
                : feedback,
            );
          }
        } catch {
          // The evidence is already stored, so the human can continue independently.
        }
        if (isCurrent() && controller.signal.aborted)
          setOcrFeedback('Đã dừng OCR. Hãy nhập chỉ số thủ công.');
      }
      if (isCurrent()) setEvidence(file.id);
    } catch (e) {
      if (isCurrent()) {
        setStep(1);
        setError(controller.signal.aborted ? 'Đã dừng tải ảnh. Hãy thử lại.' : errorMessage(e));
      }
    } finally {
      clearTimeout(timeout);
      lock.current = false;
      if (mounted.current) {
        setOperation(null);
        onBusyChange?.(false);
      }
    }
  }
  async function confirm() {
    if (lock.current || !api || !task || !editable || !checked || !evidence || step !== 2) return;
    if (validation || decreased) return;
    lock.current = true;
    setOperation('save');
    setError('');
    const controller = new AbortController();
    abort.current = controller;
    onBusyChange?.(true);
    const timeout = setTimeout(() => controller.abort(), 45000);
    try {
      const client = meterService(api);
      const result =
        correcting && task.version != null
          ? await client.correct(
              taskId,
              normalizedReading(reading),
              evidence,
              task.version,
              controller.signal,
            )
          : await (async () => {
              const current = await client.task(taskId, controller.signal);
              return current.confirmedReadingId
                ? client.reading(current.confirmedReadingId, controller.signal)
                : client.confirm(taskId, normalizedReading(reading), evidence, controller.signal);
            })();
      if (!controller.signal.aborted) {
        setSaved(result);
        showSuccess(correcting ? 'Đã sửa chỉ số.' : 'Đã lưu chỉ số.');
        setCorrecting(false);
        onReturn();
      }
    } catch (e) {
      if (mounted.current)
        setError(
          controller.signal.aborted
            ? 'Chưa rõ kết quả lưu. Thử lại với cùng ảnh và chỉ số.'
            : errorMessage(e),
        );
    } finally {
      clearTimeout(timeout);
      lock.current = false;
      if (mounted.current) {
        setOperation(null);
        onBusyChange?.(false);
      }
    }
  }
  const correctionForm = task?.canCorrect && task.version != null && saved && (
    <Button
      mode="outlined"
      disabled={busy}
      onPress={() => {
        clearPhoto();
        setCorrecting(true);
      }}
    >
      Sửa chỉ số
    </Button>
  );
  const correctionNotice = saved && !correctionForm && (
    <View style={{ backgroundColor: '#FFF4D6', padding: 10, borderRadius: 8 }}>
      <Text style={{ color: '#92400E' }}>
        {task?.correctionLockReason === 'official_invoice'
          ? 'Chỉ số đã được sử dụng để tính hóa đơn chính thức, không thể sửa.'
          : task?.correctionLockReason === 'subsequent_reading'
            ? 'Chỉ số đã được dùng làm mốc cho lần ghi tiếp theo, không thể sửa trực tiếp.'
            : task?.canCorrect === undefined
              ? 'Chưa xác định được quyền sửa chỉ số. Hãy tải lại hoặc kiểm tra phiên bản máy chủ.'
              : 'Chỉ số đã khóa theo trạng thái nghiệp vụ, không thể sửa trực tiếp.'}
      </Text>
    </View>
  );
  const content = (
    <>
      {loading && <ActivityIndicator accessibilityLabel="Đang tải tác vụ" />}
      {!!error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
      {!loading && !task && (
        <Button
          onPress={() => {
            setLoading(true);
            setError('');
            setRevision((v) => v + 1);
          }}
        >
          Thử tải lại tác vụ
        </Button>
      )}
      {task &&
        (!confirmedDetail || correcting) &&
        (embedded ? (
          <View style={{ paddingHorizontal: 2, paddingVertical: 2, gap: 4 }}>
            <Text variant="titleMedium" style={{ fontWeight: '700' }}>
              Phòng {task.room}
            </Text>
            <Text variant="bodySmall" style={ui.muted}>
              Chỉ số trước:{' '}
              {task.previousValue !== null
                ? formatMeterReading(task.previousValue, unit)
                : 'Chưa có'}
            </Text>
          </View>
        ) : (
          <Box style={{ padding: 14, gap: 6 }}>
            <Heading
              title={`${meterLabel} · Phòng ${task.room}`}
              detail={`${task.meterCode} · ${meterRoundLabel(task)}`}
            />
            <Text variant="labelMedium">Cơ sở: {task.location}</Text>
            {step === 1 && (
              <Text>
                Chỉ số trước:{' '}
                {task.previousValue !== null
                  ? formatMeterReading(task.previousValue, unit)
                  : 'Chưa có'}
              </Text>
            )}
          </Box>
        ))}
      {saved && !correcting && embedded ? (
        <>
          {confirmedDetail ? (
            <>
              <Text variant="labelLarge">Chỉ số đã xác nhận</Text>
              <Text variant="headlineMedium" style={ui.money}>
                {formatMeterReading(saved.confirmedValue, unit)}
              </Text>
            </>
          ) : (
            <Text variant="titleMedium">
              Đã chốt: {formatMeterReading(saved.confirmedValue, unit)}
            </Text>
          )}
          <StaffMeterReadingEvidence
            key={saved.id}
            id={saved.id}
            label={`Ảnh minh chứng ${meterLabel.toLowerCase()}`}
          />
          {correctionForm}
          {correctionNotice}
        </>
      ) : saved && !correcting ? (
        <Box style={{ padding: 14, gap: 10 }}>
          <Pill tone="green">Đã lưu chỉ số</Pill>
          {isInitial && <Pill tone="blue">Đã lưu chỉ số ban đầu</Pill>}
          <Text variant="headlineMedium">{formatMeterReading(saved.confirmedValue, unit)}</Text>
          <Text>
            Chỉ số trước:{' '}
            {saved.previousValue !== null
              ? formatMeterReading(saved.previousValue, unit)
              : 'Chưa có'}
          </Text>
          <Text>
            Tiêu thụ:{' '}
            {isInitial || saved.consumption === null
              ? 'Chỉ số ban đầu'
              : formatMeterReading(saved.consumption, unit)}
          </Text>
          <Text variant="bodySmall" style={ui.muted}>
            {isInitial
              ? task.contractId
                ? 'Giá trị này là mốc khởi tạo riêng cho hợp đồng nhận phòng, không tính lượng điện/nước của người thuê trước.'
                : 'Giá trị này được lưu làm mốc chỉ số ban đầu cho phòng, không tính tiền tiêu thụ định kỳ.'
              : 'Chỉ số và mức tiêu thụ đã lưu vào hệ thống để tổng hợp vào hóa đơn kỳ theo lịch cấu hình.'}
          </Text>
          {correctionForm}
          {correctionNotice}
          <Button mode="contained" contentStyle={{ minHeight: 48 }} onPress={onReturn}>
            Về tổng quan phòng
          </Button>
        </Box>
      ) : (
        task &&
        (!confirmedDetail || correcting) && (
          <>
            {!editable && <Text>Tác vụ đã đóng.</Text>}
            <CameraCapture
              label={captureLabel}
              presentation="meter"
              meterProfile={meterProfile(task.utilityType, task.display)}
              captureInstruction={
                task.display === 1
                  ? 'Căn rõ màn hình điện tử, toàn bộ chữ số, dấu thập phân và đơn vị. Chờ màn hình hiện tổng chỉ số dùng tính tiền, tránh lóa và không cắt sát màn hình.'
                  : task.display === 0
                    ? 'Căn rõ toàn bộ dãy bánh số công tơ cơ, kể cả ô số màu khác và đơn vị. Giữ thẳng camera, không cắt sát ô số.'
                    : undefined
              }
              meterCompact={embedded}
              meterStep={step}
              retainPreview
              reviewBeforeSubmit
              autoOpen={editable}
              disabled={busy || !editable}
              onPhotoCleared={clearPhoto}
              onCapture={uploadPhoto}
            />
            {(operation === 'ocr' || (operation === 'upload' && !onBusyChange)) && (
              <View
                style={{ gap: 8 }}
                accessibilityRole="progressbar"
                accessibilityLabel={
                  operation === 'ocr' ? 'Đang đọc chỉ số OCR' : 'Đang tải ảnh minh chứng'
                }
              >
                <ActivityIndicator size="small" />
                <Text>
                  {operation === 'ocr' ? 'Đang đọc chỉ số OCR…' : 'Đang tải ảnh minh chứng…'}
                </Text>
                {operation === 'ocr' && (
                  <Button onPress={() => abort.current?.abort()}>Bỏ qua OCR, nhập tay</Button>
                )}
              </View>
            )}
            {step >= 2 && !!evidence && (
              <Box style={{ padding: embedded ? 10 : 14, gap: embedded ? 8 : 10 }}>
                <Text style={ui.muted}>Nhập chỉ số thực tế trên ảnh công tơ vừa chụp.</Text>
                {!!ocrFeedback && <Text accessibilityLiveRegion="polite">{ocrFeedback}</Text>}
                {!embedded && (
                  <Text>
                    Chỉ số trước:{' '}
                    {task.previousValue !== null
                      ? formatMeterReading(task.previousValue, unit)
                      : 'Chưa có'}
                  </Text>
                )}
                {isInitial && !embedded && (
                  <Text style={ui.muted}>
                    {task.contractId
                      ? 'Loại ghi: Khởi tạo chỉ số cho hợp đồng (chụp mới cả khi công tơ tái sử dụng)'
                      : 'Loại ghi: Chỉ số ban đầu (mốc khởi tạo, không tính tiêu thụ tháng)'}
                  </Text>
                )}
                <Field
                  label={`Chỉ số ${meterLabel.toLowerCase()} (${unit})`}
                  value={reading}
                  integer
                  onChange={(v) => {
                    if (!lock.current) {
                      setReading(v);
                      setChecked(false);
                      setError('');
                    }
                  }}
                />
                {!!validation && !busy && !!reading.trim() && (
                  <Text accessibilityRole="alert" style={ui.red}>
                    {validation}
                  </Text>
                )}
                {!validation && decreased && (
                  <Text accessibilityRole="alert" style={ui.red}>
                    Chỉ số không được nhỏ hơn lần ghi trước.
                  </Text>
                )}
                {consumption !== null && (
                  <Text variant="titleMedium">
                    Tiêu thụ dự kiến: {formatMeterReading(consumption, unit)}
                  </Text>
                )}
                <Checkbox.Item
                  mode="android"
                  label="Tôi đã đối chiếu ảnh và chỉ số"
                  status={checked ? 'checked' : 'unchecked'}
                  onPress={() => setChecked(!checked)}
                  disabled={busy}
                />
                <Button
                  mode="contained"
                  contentStyle={{ minHeight: 48 }}
                  loading={operation === 'save' && !onBusyChange}
                  disabled={busy || !evidence || !checked || !!validation || decreased}
                  onPress={() => void confirm()}
                >
                  {operation === 'save'
                    ? 'Đang lưu chỉ số…'
                    : correcting
                      ? 'Lưu chỉ số đã sửa'
                      : 'Xác nhận chỉ số'}
                </Button>
              </Box>
            )}
            {busy && operation !== 'ocr' && !onBusyChange && (
              <Button onPress={() => abort.current?.abort()}>Hủy yêu cầu</Button>
            )}
          </>
        )
      )}
    </>
  );
  return embedded ? (
    content
  ) : (
    <WorkspaceShell screen="meter-reading" onBack={back} backDisabled={busy} contentRevision={step}>
      {content}
    </WorkspaceShell>
  );
}
