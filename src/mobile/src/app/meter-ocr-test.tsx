import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, View } from 'react-native';
import { Redirect } from 'expo-router';
import { ActivityIndicator, Button, Text, TextInput } from 'react-native-paper';
import { CameraCapture } from '../components/CameraCapture';
import { Page, styles } from '../components/Controls';
import { useSession } from '../lib/SessionProvider';
import { MobileApiError, errorMessage } from '../lib/api';
import { meterProfiles, type MeterProfile, type MeterRoi } from '../lib/meterRoi';
import {
  canUseMeterLab,
  matchingCandidates,
  meterLab,
  trainingMaxBytes,
  labRecognitionPrecision,
  labTrainingPrecision,
  normalizeLabReading,
  validLabRoi,
  type MeterCandidateResult,
  type MeterLabResult,
  type MeterSampleSaved,
  type MeterTrainingSample,
  type MeterTrainingStatus,
  type MeterLearningState,
} from '../services/meterLab';

const warningLabels: Record<string, string> = {
  lab_trained_candidate_review:
    'Kết quả từ model PP-OCR đã fine-tune; hãy đối chiếu ảnh trước khi xác nhận và lưu mẫu.',
  lab_electricity_six_digits_required:
    'Điện cơ phải đọc đủ 6 chữ số: 5 số nguyên và 1 số thập phân cuối.',
  lab_electricity_experimental_digit_model:
    'Có thêm kết quả thử nghiệm từ model nước cơ, chỉ để tham khảo; không tự điền chỉ số.',
  no_text: 'Model không nhận diện được ký tự trong khung.',
  reading_not_recognized: 'Không tìm được dãy số phù hợp để trích xuất chỉ số.',
  ambiguous_reading: 'Có nhiều khả năng đọc; chưa xác định được chỉ số duy nhất.',
  multiple_reading_regions: 'Phát hiện nhiều vùng có thể chứa chỉ số.',
  reading_context_unverified: 'Chưa xác minh được dãy số là chỉ số công tơ.',
  reading_region_unverified: 'Chưa xác minh được vùng chứa chỉ số.',
  billing_register_unverified: 'Chưa xác định được đây là chỉ số tiêu thụ, thay vì thông số khác.',
  meter_type_mismatch: 'Đơn vị hoặc loại công tơ không khớp với loại đã chọn.',
  multiple_meters: 'Phát hiện nhiều công tơ.',
  decimal_separator_unverified: 'Chưa xác định được dấu thập phân.',
  low_confidence: 'Điểm tin cậy nhận diện thấp.',
  unclear_digit: 'Một hoặc nhiều chữ số chưa rõ.',
  lab_wheel_row_not_found: 'Chưa tìm được hàng bánh số chính trong khung.',
  lab_wheel_row_conflict: 'Các cách đọc cả hàng bánh số không thống nhất.',
  lab_wheel_row_unreadable: 'Model chưa đọc được đầy đủ hàng bánh số.',
  lab_wheel_row_unverified: 'Chưa có đủ kết quả khớp nhau để xác nhận cả hàng số.',
  lab_wheel_cell_unverified: 'Một hoặc nhiều bánh số chưa đọc được nhất quán.',
  lab_wheel_budget_exhausted: 'Đã hết thời gian kiểm tra từng bánh số.',
  lab_wheel_row_agreement: 'Các cách đọc cả hàng bánh số phù hợp nhau.',
  lab_wheel_cells_agree: 'Kết quả đọc từng bánh số khớp với cả hàng.',
  blur_or_low_detail: 'Ảnh mờ hoặc thiếu chi tiết.',
  conflicting_reading: 'Các lần nhận diện cho kết quả khác nhau.',
  recognizer_conflict: 'Các model nhận diện không thống nhất.',
  digit_model_unavailable: 'Model nhận diện chữ số chưa khả dụng.',
  recognizer_profile_required: 'Chưa xác định được cấu hình model nhận diện.',
  stage2_only_review: 'Chỉ model chữ số cho kết quả; cần kiểm tra trực tiếp ảnh.',
  meter_proposal_requires_manual_entry:
    'Chỉ số chưa đủ điều kiện làm đề xuất an toàn; cần nhập tay.',
  ocr_partial: 'Nhận diện chưa hoàn tất.',
  text_region_limit: 'Số vùng văn bản vượt giới hạn xử lý.',
  orientation_uncertain: 'Chưa xác định được hướng chữ.',
  orientation_corrected: 'Đã hiệu chỉnh hướng chữ.',
  reading_preprocessed: 'Đã tiền xử lý ảnh chỉ số.',
  recognizers_agree: 'Các model nhận diện cho kết quả phù hợp nhau.',
  ocr_busy: 'Model đang bận.',
  ocr_timeout: 'Nhận diện quá thời gian cho phép.',
  ocr_unavailable: 'Model nhận diện chưa khả dụng.',
  unsupported_or_unreadable_layout: 'Bố cục không được hỗ trợ hoặc không đọc được.',
  user_selected_reading_region: 'Nhận diện theo vùng chỉ số được cung cấp.',
  lab_region_only: 'Chỉ xử lý vùng trong khung xanh.',
};

const diagnosticStages: Record<string, string> = {
  reading_extracted: 'Đã trích xuất được chỉ số.',
  needs_confirmation: 'Đã trích xuất, nhưng chưa đủ điều kiện đề xuất an toàn.',
  reading_not_extracted: 'Đã nhận diện ký tự, nhưng chưa trích xuất được chỉ số.',
  no_text: 'Không nhận diện được ký tự.',
  unavailable: 'Chưa thực hiện được nhận diện.',
};

function scoreLabel(score: unknown) {
  return typeof score === 'number' && Number.isFinite(score) && score >= 0 && score <= 1
    ? score.toFixed(2)
    : '—';
}

function RecognitionDetails({
  result,
  profile,
}: {
  result: MeterLabResult;
  profile: MeterProfile;
}) {
  const { diagnostic, rawProposal, proposal } = result;
  const extracted = rawProposal.proposedFields?.reading;
  const safe = proposal.proposedFields?.reading;
  const electricalReading =
    profile === 'mechanical-electricity'
      ? normalizeLabReading(profile, extracted ?? '')
      : undefined;
  const warnings = [
    ...new Set([
      ...(diagnostic?.warnings ?? []),
      ...(rawProposal.warnings ?? []),
      ...(proposal.warnings ?? []),
    ]),
  ];
  const lines = diagnostic?.lines ?? [];
  return (
    <View style={styles.card}>
      <Text variant="titleMedium">Model nhận diện</Text>
      {rawProposal.engineVersion?.startsWith('lab-ppocr-') && (
        <Text>PP-OCR đã fine-tune · Model Lab {rawProposal.engineVersion.slice(10, 18)}</Text>
      )}
      {diagnostic ? (
        <>
          {lines.length === 0 && (
            <Text>
              {diagnostic.stage === 'unavailable'
                ? 'Chưa có văn bản nhận diện.'
                : 'Không có dòng ký tự nhận diện được.'}
            </Text>
          )}
          {lines.map((line, index) => (
            <View key={index} style={{ gap: 2 }}>
              <Text selectable>{line.text}</Text>
              <Text variant="bodySmall">Điểm nhận diện: {scoreLabel(line.confidence)}</Text>
            </View>
          ))}
        </>
      ) : (
        <Text>Backend chưa cung cấp văn bản nhận diện chi tiết.</Text>
      )}
      <Text variant="titleMedium">Chỉ số trích xuất</Text>
      <Text variant="headlineSmall">{extracted || 'Không trích xuất được chỉ số'}</Text>
      {electricalReading && <Text>Chỉ số điện nguyên: {electricalReading.slice(0, 5)} kWh</Text>}
      {extracted && (
        <Text variant="bodySmall">
          Điểm trích xuất: {scoreLabel(rawProposal.confidence?.reading)}
        </Text>
      )}
      {diagnostic?.stage && <Text>{diagnosticStages[diagnostic.stage] ?? diagnostic.stage}</Text>}
      {safe !== extracted && (
        <>
          <Text variant="titleSmall">Đề xuất an toàn</Text>
          <Text>{safe || 'Không có chỉ số an toàn'}</Text>
        </>
      )}
      <Text>
        {!safe || proposal.isFallback
          ? 'Cần đối chiếu ảnh và nhập chỉ số đúng.'
          : 'Đề xuất, cần đối chiếu ảnh.'}
      </Text>
      {warnings.length > 0 && <Text variant="titleSmall">Lý do / cảnh báo</Text>}
      {warnings.map((warning) => (
        <Text key={warning}>{warningLabels[warning] ?? warning}</Text>
      ))}
    </View>
  );
}

function TrainingReportView({ report }: { report: unknown }) {
  if (!report || typeof report !== 'object') return null;
  const fields = report as Record<string, unknown>;
  const count = (name: string) => (typeof fields[name] === 'number' ? fields[name] : '—');
  const total = count('testCount');
  if (total === '—') return null;
  return (
    <View style={{ gap: 4 }}>
      <Text variant="titleSmall">Kết quả trên tập kiểm thử riêng</Text>
      {fields.architecture === 'ppocr-meter-rec-v1' && (
        <Text>Model: PP-OCR Recognition fine-tune từ trọng số đã huấn luyện.</Text>
      )}
      {fields.architecture === 'lab-meter-ctc-v1' && (
        <Text>Model: CNN-CTC thử nghiệm trước đây.</Text>
      )}
      <Text>
        Mô hình mới đọc đúng: {String(count('candidateExact'))}/{String(total)}
      </Text>
      <Text>
        OCR gốc đọc đúng (kết quả đã lưu): {String(count('baselineExact'))}/{String(total)}
      </Text>
      <Text>
        Số ảnh có kết quả OCR gốc: {String(count('baselineObservedCount'))}/{String(total)}
      </Text>
      <Text>
        {fields.parityPassed === true
          ? 'Đã kiểm tra tính nhất quán khi xuất ONNX.'
          : 'Chưa xác nhận tính nhất quán khi xuất ONNX.'}
      </Text>
      <Text>Mô hình thử nghiệm chưa thay thế OCR nghiệp vụ.</Text>
    </View>
  );
}

const learningLabels: Record<MeterLearningState, string> = {
  collecting: 'Đang thu thập mẫu',
  queued: 'Đang chờ AI học',
  running: 'AI đang học',
  up_to_date: 'AI đã học xong đợt gần nhất',
  unavailable: 'Chưa thể huấn luyện',
};

export default function MeterOcrTest() {
  const { baseUrl, session } = useSession();
  if (session || !canUseMeterLab(__DEV__, baseUrl)) return <Redirect href="/" />;
  return <LocalMeterLab key={baseUrl} baseUrl={baseUrl} />;
}

function LocalMeterLab({ baseUrl }: { baseUrl: string }) {
  const [available, setAvailable] = useState(false);
  const [checking, setChecking] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [profile, setProfile] = useState<MeterProfile>('mechanical-electricity');
  const decimalPlaces = labRecognitionPrecision(profile);
  const [result, setResult] = useState<MeterLabResult>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [training, setTraining] = useState(false);
  const [foreground, setForeground] = useState(true);
  const [status, setStatus] = useState<MeterTrainingStatus>();
  const [statusError, setStatusError] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState('');
  const [learning, setLearning] = useState<{
    profile: MeterProfile;
    value: NonNullable<MeterSampleSaved['learning']>;
  }>();
  const [reading, setReading] = useState('');
  const [hasSample, setHasSample] = useState(false);
  const [sampleCandidateId, setSampleCandidateId] = useState<string>();
  const [candidateResult, setCandidateResult] = useState<MeterCandidateResult>();
  const [candidateMessage, setCandidateMessage] = useState('');
  const [comparing, setComparing] = useState(false);
  const sample = useRef<MeterTrainingSample | null>(null);
  const request = useRef<AbortController | null>(null);
  const statusRequest = useRef<AbortController | null>(null);
  const saveRequest = useRef<AbortController | null>(null);
  const compareRequest = useRef<AbortController | null>(null);
  const cancelComparison = useCallback(() => {
    compareRequest.current?.abort();
    compareRequest.current = null;
    setComparing(false);
    setCandidateResult(undefined);
    setCandidateMessage('');
  }, []);
  const discardSample = useCallback(() => {
    cancelComparison();
    sample.current?.bytes.fill(0);
    sample.current = null;
    setHasSample(false);
    setSampleCandidateId(undefined);
    setReading('');
  }, [cancelComparison]);
  const clear = useCallback(() => {
    request.current?.abort();
    discardSample();
    setResult(undefined);
    setError('');
    setSaveMessage('');
  }, [discardSample]);
  const disconnect = useCallback(() => {
    statusRequest.current?.abort();
    statusRequest.current = null;
    saveRequest.current?.abort();
    saveRequest.current = null;
    setSaving(false);
    setStatus(undefined);
    setStatusError('');
    setLearning(undefined);
    discardSample();
  }, [discardSample]);
  useEffect(() => {
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'background') {
        setForeground(false);
        clear();
        disconnect();
      } else if (state === 'active') {
        setForeground(true);
      }
    });
    return () => {
      request.current?.abort();
      statusRequest.current?.abort();
      saveRequest.current?.abort();
      compareRequest.current?.abort();
      sample.current?.bytes.fill(0);
      sample.current = null;
      listener.remove();
    };
  }, [clear, disconnect]);
  useEffect(() => {
    const controller = new AbortController();
    void meterLab(baseUrl, __DEV__)
      .available(controller.signal)
      .then((response) => {
        if (!controller.signal.aborted) {
          setAvailable(response.available === true);
          if (!response.available) setError('Backend chưa bật phòng thử nghiệm OCR.');
        }
      })
      .catch((failure) => {
        if (!controller.signal.aborted) {
          setAvailable(false);
          setError(
            failure instanceof MobileApiError && failure.status === 404
              ? 'Backend Development chưa bật Ocr:EnableAnonymousMeterLab.'
              : errorMessage(failure),
          );
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setChecking(false);
      });
    return () => controller.abort();
  }, [baseUrl, attempt]);

  const refreshTraining = useCallback(
    async (replace = false) => {
      if (statusRequest.current && !replace) return;
      statusRequest.current?.abort();
      const controller = new AbortController();
      statusRequest.current = controller;
      try {
        const updated = await meterLab(baseUrl, __DEV__).trainingStatus(controller.signal);
        if (!controller.signal.aborted) {
          setStatus(updated);
          setStatusError('');
          // A current server snapshot supersedes the immediate learning response.
          setLearning((previous) =>
            previous && updated.perProfile?.[previous.profile] ? undefined : previous,
          );
        }
      } catch (failure) {
        if (!controller.signal.aborted) {
          setStatusError(
            failure instanceof MobileApiError && failure.status === 404
              ? 'Backend chưa bật huấn luyện OCR local.'
              : 'Chưa tải được thống kê. Hãy thử lại.',
          );
        }
      } finally {
        if (statusRequest.current === controller) statusRequest.current = null;
      }
    },
    [baseUrl],
  );

  useEffect(() => {
    if (!training || !foreground || !available) return;
    const initial = setTimeout(() => void refreshTraining(), 0);
    const timer = setInterval(() => void refreshTraining(), 5000);
    return () => {
      clearTimeout(initial);
      clearInterval(timer);
      statusRequest.current?.abort();
      statusRequest.current = null;
    };
  }, [training, foreground, available, refreshTraining]);

  const normalizedReading = normalizeLabReading(profile, reading);
  const precision = labTrainingPrecision(profile, reading);
  const candidate = status ? matchingCandidates(status, profile)[0] : undefined;
  const currentLearning = status?.perProfile?.[profile];
  const immediateLearning = learning?.profile === profile ? learning.value : undefined;
  const currentLearningState = immediateLearning?.state ?? currentLearning?.learningState;
  const currentLearningMessage = immediateLearning?.message ?? currentLearning?.message;

  const saveSample = async () => {
    const captured = sample.current;
    const confirmed = captured ? normalizeLabReading(captured.profile, reading) : undefined;
    const exactPrecision = captured ? labTrainingPrecision(captured.profile, reading) : undefined;
    if (
      !captured ||
      !status?.enabled ||
      confirmed === undefined ||
      exactPrecision === undefined ||
      saveRequest.current
    )
      return;
    cancelComparison();
    const controller = new AbortController();
    saveRequest.current = controller;
    setSaving(true);
    setSaveMessage('');
    // Prevent a status response started before the sample was saved from replacing the result.
    statusRequest.current?.abort();
    statusRequest.current = null;
    try {
      const response = await meterLab(baseUrl, __DEV__).saveTrainingSample(
        { ...captured, decimalPlaces: exactPrecision },
        confirmed,
        controller.signal,
      );
      if (controller.signal.aborted || sample.current !== captured) return;
      discardSample();
      setSaveMessage(
        response.duplicate ? 'Mẫu ảnh này đã có trong bộ dữ liệu.' : 'Đã lưu mẫu huấn luyện.',
      );
      setLearning(
        response.learning ? { profile: captured.profile, value: response.learning } : undefined,
      );
      // Learning or status failures are separate from successful dataset persistence.
      void refreshTraining(true);
    } catch (failure) {
      if (controller.signal.aborted) return;
      if (failure instanceof MobileApiError && failure.code === 'training_sample_conflict') {
        setSaveMessage('Ảnh đã được lưu với nhãn hoặc vùng chỉ số khác. Hãy chụp ảnh mới.');
      } else if (failure instanceof MobileApiError && failure.code === 'training_dataset_full') {
        setSaveMessage('Bộ dữ liệu huấn luyện đã đạt giới hạn lưu trữ.');
      } else {
        setSaveMessage('Chưa xác nhận được việc lưu mẫu. Hãy thử lại.');
      }
    } finally {
      if (saveRequest.current === controller) {
        saveRequest.current = null;
        setSaving(false);
      }
    }
  };

  async function compareCaptured(captured: MeterTrainingSample, candidateId: string) {
    const controller = new AbortController();
    compareRequest.current = controller;
    setComparing(true);
    try {
      const comparison = await meterLab(baseUrl, __DEV__).compareCandidate(
        candidateId,
        captured,
        controller.signal,
      );
      if (!controller.signal.aborted && sample.current === captured) setCandidateResult(comparison);
    } catch {
      if (!controller.signal.aborted)
        setCandidateMessage('Chưa thử được mô hình mới. Bạn vẫn có thể lưu mẫu.');
    } finally {
      if (compareRequest.current === controller) {
        compareRequest.current = null;
        setComparing(false);
      }
    }
  }

  async function recognize(bytes: Uint8Array<ArrayBuffer>, roi?: MeterRoi) {
    if (!available || request.current || saveRequest.current) return false;
    if (!validLabRoi(roi)) {
      discardSample();
      setResult(undefined);
      setError('Chưa xác định được khung chỉ số. Hãy chụp lại.');
      return false;
    }
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    discardSample();
    setResult(undefined);
    setError('');
    setSaveMessage('');
    try {
      const response = await meterLab(baseUrl, __DEV__).recognize(
        profile,
        bytes,
        controller.signal,
        decimalPlaces,
        roi,
      );
      if (controller.signal.aborted) return false;
      setResult(response);
      if (
        training &&
        status?.enabled &&
        bytes.byteLength > 0 &&
        bytes.byteLength <= trainingMaxBytes
      ) {
        const captured: MeterTrainingSample = {
          bytes: bytes.slice(),
          profile,
          decimalPlaces,
          roi: { ...roi },
          rawReading: response.rawProposal.proposedFields?.reading,
          safeReading: response.proposal.proposedFields?.reading,
          engineVersion: response.proposal.engineVersion,
        };
        sample.current = captured;
        setHasSample(true);
        // The local Lab can already use this checkpoint as its primary reader.
        // Avoid a second upload/inference with the same model (direct ROI only).
        const primaryTrained = response.rawProposal.engineVersion?.startsWith('lab-ppocr-');
        setSampleCandidateId(primaryTrained ? undefined : candidate?.id);
        const raw = response.rawProposal.proposedFields?.reading ?? '';
        const safe = response.proposal.proposedFields?.reading ?? '';
        setReading(normalizeLabReading(profile, raw) ?? normalizeLabReading(profile, safe) ?? '');
        if (candidate && !primaryTrained) void compareCaptured(captured, candidate.id);
      }
      return true;
    } catch (failure) {
      if (!controller.signal.aborted) setError(errorMessage(failure));
      return false;
    } finally {
      if (request.current === controller) {
        request.current = null;
        setBusy(false);
      }
    }
  }

  return (
    <Page>
      <Text variant="headlineSmall">Thử OCR công tơ (local)</Text>
      <Text>
        Căn dãy số trong khung xanh rồi chụp hoặc chọn ảnh. AI chỉ đọc vùng trong khung. Chỉ dùng
        ảnh công tơ.
      </Text>
      {checking && <ActivityIndicator accessibilityLabel="Đang kiểm tra OCR" />}
      {!!error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
      {!available && !checking && (
        <Button
          onPress={() => {
            setChecking(true);
            setError('');
            setAttempt((n) => n + 1);
          }}
        >
          Kiểm tra lại
        </Button>
      )}
      {available && (
        <>
          <Text variant="titleMedium">Loại công tơ</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {(
              [
                'mechanical-electricity',
                'digital-electricity',
                'mechanical-water',
                'digital-water',
              ] as const
            ).map((item) => (
              <Button
                key={item}
                disabled={busy || saving}
                mode={item === profile ? 'contained-tonal' : 'outlined'}
                onPress={() => {
                  if (item === profile) return;
                  clear();
                  setLearning(undefined);
                  setProfile(item);
                }}
              >
                {meterProfiles[item].label}
              </Button>
            ))}
          </View>
          {profile === 'mechanical-electricity' && (
            <Text>Căn đủ 6 bánh số trong khung xanh: 5 số nguyên và 1 số thập phân cuối.</Text>
          )}
          <Button
            disabled={busy || saving}
            mode={training ? 'contained-tonal' : 'outlined'}
            onPress={() => {
              clear();
              disconnect();
              setTraining(!training);
            }}
          >
            {training ? 'Tắt chế độ huấn luyện' : 'Bật chế độ huấn luyện'}
          </Button>
          {training && (
            <View style={styles.card}>
              <Text variant="titleMedium">AI tự học từ ảnh đã xác nhận</Text>
              {profile === 'mechanical-electricity' && (
                <Text>
                  Điện cơ: tiếp tục fine-tune từ checkpoint PP-OCR đã học gần nhất. Hãy kiểm tra và
                  xác nhận chỉ số trên ảnh để AI học tiếp.
                </Text>
              )}
              <Text>
                AI bắt đầu học khi có ít nhất 12 ảnh không trùng đã xác nhận cho mỗi loại công tơ,
                sau đó học thêm theo đợt 12 ảnh mới. Chỉ dùng trên mạng LAN tin cậy.
              </Text>
              {status?.enabled && (
                <>
                  <Text>Tổng số mẫu: {status.total}</Text>
                  {(Object.keys(meterProfiles) as MeterProfile[]).map((item) => (
                    <Text key={item}>
                      {meterProfiles[item].label}:{' '}
                      {status.perProfile?.[item]?.sampleCount ?? status.counts[item] ?? 0}
                    </Text>
                  ))}
                  {currentLearning && (
                    <Text>
                      Loại đã chọn: {currentLearning.sampleCount} ảnh đã lưu,{' '}
                      {currentLearning.newSamples} ảnh mới
                    </Text>
                  )}
                  {currentLearningState && <Text>{learningLabels[currentLearningState]}</Text>}
                  {!!currentLearningMessage && <Text>{currentLearningMessage}</Text>}
                  {!currentLearningState &&
                    status.run &&
                    (status.run.state === 'queued' || status.run.state === 'running') && (
                      <Text>{learningLabels[status.run.state]}</Text>
                    )}
                  {candidate && <TrainingReportView report={candidate.report} />}
                </>
              )}
              {!status && !statusError && (
                <ActivityIndicator accessibilityLabel="Đang tải thống kê" />
              )}
              {!!statusError && (
                <>
                  <Text accessibilityRole="alert">{statusError}</Text>
                  <Button onPress={() => void refreshTraining(true)}>Tải lại thống kê</Button>
                </>
              )}
            </View>
          )}
          <CameraCapture
            key={profile}
            label="Chụp công tơ"
            presentation="meter"
            meterProfile={profile}
            requireMeterRoi
            meterGuideOnly
            allowGallery
            reviewBeforeSubmit
            retainPreview
            disabled={busy || saving || (training && !status && !statusError)}
            onCapture={recognize}
            onPhotoCaptured={clear}
            onPhotoCleared={clear}
            onMeterRoiChange={clear}
          />
          {busy && <ActivityIndicator accessibilityLabel="Đang thử OCR" />}
          {result && (
            <>
              <Text>Thời gian máy chủ: {result.elapsedMilliseconds} ms</Text>
              <Text>Phạm vi nhận diện: chỉ vùng chỉ số trong khung xanh.</Text>
              <RecognitionDetails result={result} profile={profile} />
              {training && status?.enabled && hasSample && (
                <View style={styles.card}>
                  <Text variant="titleMedium">Kiểm tra chỉ số</Text>
                  <TextInput
                    label="Chỉ số đúng (giữ số 0 đầu)"
                    value={reading}
                    onChangeText={(value) =>
                      setReading(
                        profile === 'mechanical-electricity' && /^\d{6}$/.test(value)
                          ? normalizeLabReading(profile, value)!
                          : value,
                      )
                    }
                    disabled={saving}
                    autoCorrect={false}
                    keyboardType="decimal-pad"
                  />
                  <Text>
                    {profile === 'mechanical-electricity'
                      ? 'Nhập đủ 6 chữ số, ví dụ 00012.3 (hoặc 000123). Số cuối là phần thập phân.'
                      : 'Nhập đúng số hiển thị, dùng dấu chấm nếu có phần thập phân.'}
                  </Text>
                  {profile === 'mechanical-electricity' && normalizedReading && (
                    <Text>
                      Chỉ số điện nguyên sau xác nhận: {normalizedReading.slice(0, 5)} kWh
                    </Text>
                  )}
                  <Text>
                    Bằng việc xác nhận, bạn đồng ý lưu ảnh công tơ và xác nhận ảnh không chứa thông
                    tin cá nhân.
                  </Text>
                  {reading.length > 0 && precision === undefined && (
                    <Text style={styles.error}>
                      {profile === 'mechanical-electricity'
                        ? 'Cần đủ 5 số nguyên và 1 số thập phân.'
                        : 'Chỉ số chưa đúng định dạng.'}
                    </Text>
                  )}
                  {sampleCandidateId && (
                    <>
                      {comparing && (
                        <ActivityIndicator accessibilityLabel="Đang so sánh mô hình mới" />
                      )}
                      {!!candidateMessage && <Text>{candidateMessage}</Text>}
                      {candidateResult?.runId === sampleCandidateId && (
                        <View style={styles.card}>
                          <Text variant="titleMedium">Kết quả mô hình thử nghiệm</Text>
                          <Text>Chuỗi model thử nghiệm: {candidateResult.rawReading || '—'}</Text>
                          <Text>
                            Chỉ số đề xuất: {candidateResult.reading ?? 'Không có chỉ số'}
                          </Text>
                          {profile === 'mechanical-electricity' &&
                            /^\d{5}\.\d$/.test(candidateResult.reading ?? '') && (
                              <Text>
                                Chỉ số điện nguyên (mô hình thử nghiệm):{' '}
                                {candidateResult.reading!.slice(0, 5)} kWh
                              </Text>
                            )}
                          <Text>Thời gian máy chủ: {candidateResult.elapsedMilliseconds} ms</Text>
                          <Text>Chỉ so sánh; không thay thế kết quả OCR đang dùng.</Text>
                        </View>
                      )}
                    </>
                  )}
                  <Button
                    mode="contained"
                    loading={saving}
                    disabled={saving || precision === undefined}
                    onPress={() => void saveSample()}
                  >
                    Xác nhận và lưu mẫu
                  </Button>
                </View>
              )}
            </>
          )}
          {!!saveMessage && <Text accessibilityRole="alert">{saveMessage}</Text>}
        </>
      )}
    </Page>
  );
}
