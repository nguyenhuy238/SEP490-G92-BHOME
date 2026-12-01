import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, View } from 'react-native';
import { Redirect } from 'expo-router';
import { ActivityIndicator, Button, Text } from 'react-native-paper';
import { CameraCapture } from '../components/CameraCapture';
import { Page, styles } from '../components/Controls';
import { useSession } from '../lib/SessionProvider';
import { MobileApiError, errorMessage, type Proposal } from '../lib/api';
import { meterProfiles, type MeterProfile, type MeterRoi } from '../lib/meterRoi';
import { canUseMeterLab, meterLab, type MeterLabResult } from '../services/meterLab';

function ProposalView({ title, proposal }: { title: string; proposal: Proposal }) {
  return (
    <View style={styles.card}>
      <Text variant="titleMedium">{title}</Text>
      <Text variant="headlineSmall">{proposal.proposedFields?.reading ?? 'Không có chỉ số'}</Text>
      <Text>
        Độ tin cậy:{' '}
        {typeof proposal.confidence?.reading === 'number' ? proposal.confidence.reading : '—'}
      </Text>
      <Text>
        {proposal.isFallback ? 'Cần nhập tay / kiểm tra lại' : 'Đề xuất, cần đối chiếu ảnh'}
      </Text>
      {(proposal.warnings ?? []).map((warning, index) => (
        <Text key={`${warning}-${index}`}>{warning}</Text>
      ))}
    </View>
  );
}

export default function MeterOcrTest() {
  const { baseUrl, session } = useSession();
  const allowed = !session && canUseMeterLab(__DEV__, baseUrl);
  const [available, setAvailable] = useState(false);
  const [checking, setChecking] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [profile, setProfile] = useState<MeterProfile>('mechanical-water');
  const [decimalPlaces, setDecimalPlaces] = useState('auto');
  const [result, setResult] = useState<MeterLabResult>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  const clear = useCallback(() => {
    request.current?.abort();
    setResult(undefined);
    setError('');
  }, []);
  useEffect(() => {
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'background') clear();
    });
    return () => {
      request.current?.abort();
      listener.remove();
    };
  }, [clear]);
  useEffect(() => {
    if (!allowed) return;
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
  }, [allowed, baseUrl, attempt]);

  if (!allowed) return <Redirect href="/" />;
  async function recognize(bytes: Uint8Array<ArrayBuffer>, roi?: MeterRoi) {
    if (!available || request.current) return false;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setResult(undefined);
    setError('');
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
      return true;
    } catch (failure) {
      if (!controller.signal.aborted) setError(errorMessage(failure));
      return false;
    } finally {
      request.current = null;
      setBusy(false);
    }
  }
  return (
    <Page>
      <Text variant="headlineSmall">Thử OCR công tơ (local)</Text>
      <Text>
        Chọn loại công tơ, chụp hoặc chọn ảnh, khoanh vùng chỉ số rồi thử đọc. Không lưu chỉ số vào
        hệ thống. Chỉ dùng ảnh công tơ.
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
            {(Object.keys(meterProfiles) as MeterProfile[]).map((key) => (
              <Button
                key={key}
                disabled={busy}
                mode={key === profile ? 'contained-tonal' : 'outlined'}
                onPress={() => {
                  clear();
                  setProfile(key);
                }}
              >
                {meterProfiles[key].label}
              </Button>
            ))}
          </View>
          <Text variant="titleMedium">Số chữ số thập phân</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {['auto', '0', '1', '2', '3', '4'].map((value) => (
              <Button
                key={value}
                compact
                disabled={busy}
                mode={value === decimalPlaces ? 'contained-tonal' : 'outlined'}
                onPress={() => {
                  clear();
                  setDecimalPlaces(value);
                }}
              >
                {value === 'auto' ? 'Chưa xác định' : value}
              </Button>
            ))}
          </View>
          <CameraCapture
            key={profile}
            label="Chụp công tơ"
            presentation="meter"
            meterProfile={profile}
            allowGallery
            reviewBeforeSubmit
            retainPreview
            disabled={busy}
            onCapture={recognize}
            onPhotoCaptured={clear}
            onPhotoCleared={clear}
          />
          {busy && <ActivityIndicator accessibilityLabel="Đang thử OCR" />}
          {result && (
            <>
              <Text>Thời gian máy chủ: {result.elapsedMilliseconds} ms</Text>
              <ProposalView title="Kết quả đọc thô" proposal={result.rawProposal} />
              <ProposalView title="Đề xuất an toàn" proposal={result.proposal} />
            </>
          )}
        </>
      )}
    </Page>
  );
}
