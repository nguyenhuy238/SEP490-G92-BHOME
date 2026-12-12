import { useFeedbackState } from '../lib/useFeedbackState';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Image, Platform, View } from 'react-native';
import { Redirect } from 'expo-router';
import { ActivityIndicator, Button, Text } from 'react-native-paper';
import {
  usePreventScreenCapture,
  enableAppSwitcherProtectionAsync,
  disableAppSwitcherProtectionAsync,
} from 'expo-screen-capture';
import { CameraCapture } from '../components/CameraCapture';
import { Field, Page, Select, styles } from '../components/Controls';
import { useSession } from '../lib/SessionProvider';
import { errorMessage, MobileApiError, type Proposal } from '../lib/api';
import { displayDate } from '../lib/identity';
import {
  type DiagnosticResult,
  diagnosticFields,
  diagnosticEndpoint,
  ocrProfiles,
  diagnosticWarning,
} from '../lib/ocrDiagnostics';
import { TemporaryOcrImage, ocrPreview } from '../lib/automaticOcr';

export default function OcrTest() {
  const { api, session } = useSession();
  const allowed = !!session?.roles.some((role) => role === 'Owner' || role === 'Staff');
  const [available, setAvailable] = useState(false);
  const [checking, setChecking] = useState(true);
  const [checkAttempt, setCheckAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [resultProfile, setResultProfile] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState('');
  const [manualProfile, setManualProfile] = useState('');
  const [error, setError] = useFeedbackState();
  const generation = useRef(0);
  const lock = useRef(false);
  const mounted = useRef(true);
  const abort = useRef<AbortController | null>(null);
  const image = useRef(new TemporaryOcrImage());
  const expiry = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clear = useCallback(() => {
    generation.current++;
    abort.current?.abort();
    image.current.clear();
    if (expiry.current) clearTimeout(expiry.current);
    setProposal(null);
    setResultProfile('');
    setFields({});
    setPreview('');
    setManualProfile('');
    setError('');
  }, [setError]);
  usePreventScreenCapture('ocr-test');
  useEffect(() => {
    mounted.current = true;
    const temporaryImage = image.current;
    const listener = AppState.addEventListener('change', (state) => {
      if (state !== 'active') clear();
    });
    if (Platform.OS === 'ios') void enableAppSwitcherProtectionAsync().catch(() => {});
    const invalidate = () => {
      mounted.current = false;
      generation.current++;
      abort.current?.abort();
      temporaryImage.clear();
    };
    return () => {
      invalidate();
      if (expiry.current) clearTimeout(expiry.current);
      listener.remove();
      if (Platform.OS === 'ios') void disableAppSwitcherProtectionAsync().catch(() => {});
    };
  }, [clear]);
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    let active = true;
    if (api && allowed)
      void api
        .request('/api/v1/ocr/diagnostics', { signal: controller.signal })
        .then(() => {
          if (active) setAvailable(true);
        })
        .catch((e) => {
          if (active)
            setError(
              e instanceof MobileApiError && e.status === 404
                ? 'Máy chủ chưa bật thử OCR. Hãy dùng cấu hình phát triển của BHOME.'
                : errorMessage(e),
            );
        })
        .finally(() => {
          if (active) setChecking(false);
        });
    return () => {
      active = false;
      clearTimeout(timer);
      controller.abort();
      clear();
    };
  }, [api, allowed, checkAttempt, clear, setError]);
  const apply = (result: Proposal, profile: string) => {
    setProposal(result);
    setResultProfile(profile);
    const keys = [...new Set([...Object.keys(result.proposedFields), ...result.missingFields])];
    if (!keys.length)
      keys.push(
        ...(profile === 'identity-front'
          ? ['citizenIdentityNumber', 'fullName', 'dateOfBirth']
          : ['dateOfIssue', 'placeOfIssue', 'residentialAddress']),
      );
    setFields(
      Object.fromEntries(
        keys
          .filter((key) => diagnosticFields[key])
          .map((key) => [
            key,
            key.startsWith('dateOf')
              ? displayDate(result.proposedFields[key] ?? '')
              : (result.proposedFields[key] ?? ''),
          ]),
      ),
    );
  };
  const run = async (profile: string) => {
    if (
      !api ||
      !image.current.bytes ||
      lock.current ||
      !ocrProfiles.some((item) => item.id === profile)
    )
      return;
    lock.current = true;
    setBusy(true);
    setError('');
    const epoch = generation.current;
    const controller = new AbortController();
    abort.current = controller;
    const timer = setTimeout(() => controller.abort(), 20000);
    const valid = () =>
      mounted.current && epoch === generation.current && !controller.signal.aborted;
    try {
      const result = await api.image<DiagnosticResult>(
        diagnosticEndpoint(profile),
        image.current.bytes,
        controller.signal,
      );
      if (valid()) {
        apply(result.proposal, profile);
        image.current.clear();
      }
    } catch (e) {
      if (mounted.current && epoch === generation.current) {
        if (e instanceof MobileApiError && (e.status === 401 || e.status === 403)) clear();
        else image.current.clear();
        setError(errorMessage(e));
      }
    } finally {
      clearTimeout(timer);
      lock.current = false;
      if (mounted.current) setBusy(false);
    }
  };
  if (!api || !session || !allowed) return <Redirect href="/" />;
  const warnings = [
    ...new Set((proposal?.warnings ?? []).map((warning) => diagnosticWarning(warning, false))),
  ];
  return (
    <Page>
      <Text variant="headlineMedium">Thử OCR CCCD</Text>
      <Text>Chọn mặt CCCD và chụp ảnh để đọc thông tin.</Text>
      <Text style={styles.note}>
        Dùng CCCD giả lập khi kiểm thử. Kết quả chỉ để xem và chỉnh sửa tạm thời.
      </Text>
      {checking && <ActivityIndicator accessibilityLabel="Đang kiểm tra kết nối" />}
      {!checking && !available && (
        <Button
          mode="outlined"
          onPress={() => {
            setError('');
            setAvailable(false);
            setChecking(true);
            setCheckAttempt((v) => v + 1);
          }}
        >
          Kiểm tra lại máy chủ
        </Button>
      )}
      {available && (
        <Select
          label="Mặt CCCD"
          items={ocrProfiles}
          selected={manualProfile}
          onSelect={(id) => {
            if (!busy) setManualProfile(id);
          }}
        />
      )}
      <CameraCapture
        label={preview ? 'Chụp lại' : 'Chụp ảnh OCR'}
        buttonMode="contained"
        disabled={!available || busy || !manualProfile}
        onCapture={async (bytes) => {
          if (lock.current) return;
          clear();
          setManualProfile(manualProfile);
          image.current.replace(bytes);
          setPreview(ocrPreview(bytes));
          expiry.current = setTimeout(() => {
            if (mounted.current) clear();
          }, 60000);
          await run(manualProfile);
        }}
      />
      {busy && <Text>Đang đọc thông tin CCCD…</Text>}
      {busy && <Button onPress={clear}>Dừng xử lý</Button>}
      {!!error && <Text style={styles.error}>{error}</Text>}
      {!!preview && (
        <Image
          accessibilityLabel="Ảnh vừa chụp để đối chiếu"
          source={{ uri: preview }}
          resizeMode="contain"
          style={{ width: '100%', height: 200 }}
        />
      )}
      {proposal && (
        <View style={styles.card}>
          <Text variant="titleLarge">
            {proposal.isFallback || proposal.missingFields.length
              ? 'Cần kiểm tra lại thông tin'
              : 'Đã đọc thông tin — cần đối chiếu'}
          </Text>
          <Text>
            Loại ảnh đã chọn: {ocrProfiles.find((item) => item.id === resultProfile)?.label}
          </Text>
          {Object.entries(fields).map(([key, value]) => (
            <Field
              key={key}
              label={diagnosticFields[key]!}
              value={value}
              onChange={(text) => setFields((before) => ({ ...before, [key]: text }))}
            />
          ))}
          <Text style={styles.note}>
            Các chỉnh sửa chỉ ở màn thử, không xác nhận hồ sơ nghiệp vụ.
          </Text>
        </View>
      )}
      {warnings.map((warning) => (
        <Text key={warning} style={styles.note}>
          {warning}
        </Text>
      ))}
      {!!preview && (
        <Button disabled={busy} onPress={clear}>
          Xóa kết quả tạm
        </Button>
      )}
    </Page>
  );
}
