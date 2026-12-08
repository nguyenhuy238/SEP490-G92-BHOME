import { useFeedbackState } from '../lib/useFeedbackState';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Image, Linking, Platform, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { File, Paths } from 'expo-file-system';
import { launchImageLibraryAsync } from 'expo-image-picker';
import { Button, Text } from 'react-native-paper';
import { styles } from './Controls';
import { IdentityCaptureTooLargeError, prepareCapture } from '../lib/prepareCapture';
import { prepareWebCapture, webCaptureBytes } from '../lib/webCapture';
import { LiveCaptureCamera } from './LiveCaptureCamera';
import { DocumentCameraGuide, DocumentCameraView } from './DocumentCameraView';
import { MeterCameraView } from './MeterCameraView';
import {
  meterGuideFrame,
  meterProfiles,
  validImageSize,
  type MeterGuideSource,
  type MeterProfile,
  type MeterRoi,
  type Size,
} from '../lib/meterRoi';
import { TaskEvidenceCameraView } from './TaskEvidenceCameraView';
import { useFocusEffect } from 'expo-router';
import { useLocalSamplePhoto, samplePhotoBytes, samplePhotoUri } from '../lib/localSamplePhoto';

// Only URIs created by this component in the application's cache are accepted for deletion.
function remove(uri: string) {
  if (Platform.OS === 'web') {
    if (uri.startsWith('blob:')) URL.revokeObjectURL(uri);
    return;
  }
  if (uri.startsWith(Paths.cache.uri)) {
    const f = new File(uri);
    if (f.exists) f.delete();
  }
}
export function CameraCapture({
  label,
  buttonMode = 'outlined',
  disabled,
  onCapture,
  retainPreview = false,
  reviewBeforeSubmit = false,
  reviewActionLabel = 'Dùng ảnh này để OCR',
  reviewNotice = 'Kiểm tra ảnh rõ chữ, không lóa. Ảnh chỉ nằm trong bộ nhớ đệm tạm thời và được xóa sau xử lý hoặc khi rời ứng dụng.',
  documentSide,
  presentation = 'inline',
  onManual,
  onPhotoCaptured,
  onPhotoCleared,
  onMeterRoiChange,
  meterStep = 1,
  meterCompact = false,
  meterProfile,
  requireMeterRoi = false,
  meterGuideOnly = false,
  allowGallery = false,
  autoOpen = false,
  captureInstruction,
  retryOnly = false,
  uploadError = '',
  lensPreferenceRef,
  samplePhoto = true,
}: {
  label: string;
  buttonMode?: 'outlined' | 'contained';
  disabled: boolean;
  retainPreview?: boolean;
  reviewBeforeSubmit?: boolean;
  reviewActionLabel?: string;
  reviewNotice?: string;
  documentSide?: 'front' | 'back';
  retryOnly?: boolean;
  uploadError?: string;
  lensPreferenceRef?: { current: string };
  meterStep?: number;
  meterCompact?: boolean;
  meterProfile?: MeterProfile;
  requireMeterRoi?: boolean;
  meterGuideOnly?: boolean;
  allowGallery?: boolean;
  autoOpen?: boolean;
  captureInstruction?: string;
  onManual?: () => void;
  onPhotoCaptured?: () => void;
  onPhotoCleared?: () => void;
  samplePhoto?: boolean;
  onMeterRoiChange?: () => void;
} & (
  | {
      presentation: 'meter';
      onCapture: (bytes: Uint8Array<ArrayBuffer>, roi?: MeterRoi) => Promise<void | boolean>;
    }
  | {
      presentation?: 'inline' | 'document' | 'evidence';
      onCapture: (bytes: Uint8Array<ArrayBuffer>) => Promise<void | boolean>;
    }
)) {
  const [permission, requestPermission] = useCameraPermissions();
  const camera = useRef<CameraView>(null);
  const localLensPreferenceRef = useRef('');
  const [open, setOpen] = useState(false);
  const [session, setSession] = useState(0);
  const [evidenceVisible, setEvidenceVisible] = useState(false);
  const [ready, setReady] = useState(false);
  const [working, setWorking] = useState(false);
  const [preview, setPreview] = useState('');
  const [roi, setRoi] = useState<MeterRoi>();
  const [liveSize, setLiveSize] = useState<Size>();
  const liveSizeRef = useRef<Size | undefined>(undefined);
  const [guidePhoto, setGuidePhoto] = useState<{
    uri: string;
    generation: number;
    source: MeterGuideSource;
  }>();
  const guideRoiRef = useRef<{ photo: NonNullable<typeof guidePhoto>; roi: MeterRoi } | undefined>(
    undefined,
  );
  const [error, setError] = useFeedbackState();
  const [cameraPermissionBlocked, setCameraPermissionBlocked] = useState(false);
  const files = useRef(new Set<string>());
  const pending = useRef('');
  const pendingSample = useRef(false);
  const alive = useRef(true);
  const generation = useRef(0);
  const workingLock = useRef(false);
  const permissionLock = useRef(false);
  const galleryLock = useRef(false);
  const readyAccess = useRef(false);
  const active = useRef(true);
  const pendingOpen = useRef<number | null>(null);
  const permissionAccess = useRef({ permission, requestPermission });
  const clearCallback = useRef(onPhotoCleared);
  useEffect(() => {
    clearCallback.current = onPhotoCleared;
  }, [onPhotoCleared]);
  const [requestingPermission, setRequestingPermission] = useState(false);
  const localSample = useLocalSamplePhoto() && samplePhoto;
  useEffect(() => {
    permissionAccess.current = { permission, requestPermission };
  }, [permission, requestPermission]);
  const clearFiles = useCallback(() => {
    for (const uri of files.current) remove(uri);
    files.current.clear();
    pending.current = '';
    pendingSample.current = false;
    liveSizeRef.current = undefined;
    setLiveSize(undefined);
    guideRoiRef.current = undefined;
    setGuidePhoto(undefined);
    setRoi(undefined);
    clearCallback.current?.();
  }, []);
  const onFixedGuide = useCallback(
    (next?: MeterRoi) => {
      if (
        !guidePhoto ||
        !alive.current ||
        guidePhoto.generation !== generation.current ||
        guidePhoto.uri !== pending.current
      )
        return;
      const previous = guideRoiRef.current;
      if (
        previous?.photo === guidePhoto &&
        next &&
        previous.roi.x === next.x &&
        previous.roi.y === next.y &&
        previous.roi.width === next.width &&
        previous.roi.height === next.height
      )
        return;
      guideRoiRef.current = next ? { photo: guidePhoto, roi: next } : undefined;
      setRoi(next);
      onMeterRoiChange?.();
    },
    [guidePhoto, onMeterRoiChange],
  );
  useFocusEffect(
    useCallback(
      () => () => {
        generation.current++;
        readyAccess.current = false;
        setReady(false);
        clearFiles();
        setPreview('');
        setOpen(false);
        setEvidenceVisible(false);
      },
      [clearFiles],
    ),
  );
  const openCamera = useCallback(async () => {
    if (permissionLock.current || workingLock.current) return;
    permissionLock.current = true;
    const epoch = ++generation.current;
    clearFiles();
    setPreview('');
    setError('');
    setCameraPermissionBlocked(false);
    readyAccess.current = false;
    setReady(false);
    if (presentation === 'evidence') setEvidenceVisible(true);
    setRequestingPermission(true);
    try {
      const access = permissionAccess.current;
      const result = access.permission?.granted
        ? access.permission
        : await access.requestPermission();
      const allowed = result.granted;
      if (!alive.current || epoch !== generation.current) return;
      if (!allowed) {
        setCameraPermissionBlocked(result.canAskAgain === false);
        setError(
          presentation === 'meter' || presentation === 'evidence'
            ? 'Cần cấp quyền camera trong Cài đặt để chụp ảnh.'
            : 'Cần cấp quyền camera trong Cài đặt để chụp ảnh. Nhập thủ công vẫn khả dụng.',
        );
        return;
      }
      setSession(epoch);
      if (active.current) setOpen(true);
      else pendingOpen.current = epoch;
    } catch {
      if (alive.current && epoch === generation.current)
        setError(
          presentation === 'meter' || presentation === 'evidence'
            ? 'Không mở được camera. Hãy thử lại.'
            : 'Không mở được camera. Bạn có thể thử lại hoặc nhập thủ công.',
        );
    } finally {
      permissionLock.current = false;
      if (alive.current) setRequestingPermission(false);
    }
  }, [clearFiles, setError, presentation]);
  useEffect(() => {
    alive.current = true;
    const sub = AppState.addEventListener('change', (state) => {
      active.current = state === 'active';
      if (state === 'active' && pendingOpen.current === generation.current) {
        pendingOpen.current = null;
        setOpen(true);
      }
      // Permission dialogs can inactivate the app before a camera has opened.
      // Android's system photo picker is a separate Activity. The previous photo
      // has already been cleared; let the picker return without invalidating it.
      if (
        !galleryLock.current &&
        (state === 'background' || (state !== 'active' && !permissionLock.current))
      ) {
        generation.current++;
        pendingOpen.current = null;
        readyAccess.current = false;
        setReady(false);
        clearFiles();
        setPreview('');
        setOpen(false);
        setEvidenceVisible(false);
      }
    });
    const invalidate = () => {
      alive.current = false;
      generation.current++;
      clearFiles();
    };
    return () => {
      invalidate();
      sub.remove();
    };
  }, [clearFiles]);
  useEffect(() => {
    // Local testers must be able to choose the sample photo without a camera
    // permission prompt racing with/clearing the generated preview.
    if (localSample || (presentation !== 'document' && !(presentation === 'meter' && autoOpen)))
      return;
    // Let the modal mount before requesting the native camera permission/view.
    const start = setTimeout(() => void openCamera(), 0);
    return () => clearTimeout(start);
  }, [presentation, openCamera, autoOpen, localSample]);
  const take = async () => {
    if (!camera.current || workingLock.current || disabled || !readyAccess.current) return;
    const measured = liveSizeRef.current;
    if (meterGuideOnly && (!meterProfile || !validImageSize(measured))) {
      setError('Chưa xác định được khung camera. Hãy thử lại.');
      return;
    }
    const snapshot = measured ? { ...measured } : undefined;
    workingLock.current = true;
    setWorking(true);
    setError('');
    const epoch = generation.current;
    let saved = '';
    try {
      const current = () => alive.current && epoch === generation.current;
      const purpose =
        presentation === 'evidence' || presentation === 'meter'
          ? 'evidence'
          : presentation === 'document' || documentSide
            ? 'identity'
            : 'ocr';
      if (Platform.OS === 'web') {
        const picture = await camera.current.takePictureAsync({
          imageType: 'jpg',
          quality: purpose === 'evidence' ? 0.85 : purpose === 'identity' ? 1 : 0.95,
        });
        if (!picture) throw new Error('Camera returned no image.');
        saved = await prepareWebCapture(picture, current, purpose);
      } else if (presentation === 'meter' && meterProfile && Platform.OS !== 'ios') {
        const picture = await camera.current.takePictureAsync({ quality: 1 });
        if (!picture) throw new Error('Camera returned no image.');
        try {
          saved = await prepareCapture(
            { sourceUri: picture.uri, width: picture.width, height: picture.height },
            current,
            purpose,
          );
        } finally {
          remove(picture.uri);
        }
        files.current.add(saved);
      } else {
        const picture = await camera.current.takePictureAsync(
          presentation === 'document' || documentSide
            ? { pictureRef: true, quality: 1 }
            : { pictureRef: true },
        );
        try {
          saved = await prepareCapture(picture, current, purpose);
        } finally {
          picture.release();
        }
        files.current.add(saved);
      }
      if (epoch !== generation.current || !alive.current) return;
      if (reviewBeforeSubmit || presentation === 'evidence' || meterGuideOnly) {
        pending.current = saved;
        if (meterGuideOnly && snapshot) {
          setGuidePhoto({
            uri: saved,
            generation: epoch,
            source: { kind: 'camera', viewport: snapshot },
          });
        }
        setPreview(saved);
        setOpen(false);
        onPhotoCaptured?.();
        return;
      }
      const bytes = Platform.OS === 'web' ? webCaptureBytes(saved) : await new File(saved).bytes();
      try {
        if (!alive.current || epoch !== generation.current) return;
        setOpen(false);
        if (retainPreview) setPreview(saved);
        await onCapture(bytes);
      } finally {
        bytes.fill(0);
      }
    } catch (failure) {
      if (alive.current && epoch === generation.current)
        setError(
          failure instanceof IdentityCaptureTooLargeError
            ? 'Ảnh vẫn vượt giới hạn 5 MB. Hãy chụp lại để thẻ chiếm phần lớn khung hoặc nhập thủ công.'
            : presentation === 'meter' || presentation === 'evidence'
              ? 'Không xử lý được ảnh. Hãy chụp lại.'
              : 'Không xử lý được ảnh. Bạn có thể chụp lại hoặc nhập thủ công.',
        );
    } finally {
      if (
        (!retainPreview && pending.current !== saved) ||
        !alive.current ||
        epoch !== generation.current
      ) {
        if (saved) {
          remove(saved);
          files.current.delete(saved);
        }
      }
      if (alive.current) setWorking(false);
      workingLock.current = false;
    }
  };
  const submitPending = async () => {
    if (!pending.current || workingLock.current || disabled) return;
    if (pendingSample.current && !localSample) {
      clearFiles();
      setPreview('');
      setEvidenceVisible(false);
      return;
    }
    const selected = meterGuideOnly
      ? guidePhoto &&
        guideRoiRef.current?.photo === guidePhoto &&
        guidePhoto.generation === generation.current &&
        guidePhoto.uri === pending.current
        ? guideRoiRef.current.roi
        : undefined
      : roi;
    if (presentation === 'meter' && (requireMeterRoi || meterGuideOnly) && !selected) {
      setError(
        meterGuideOnly
          ? 'Chưa xác định được khung chỉ số. Hãy chụp lại.'
          : 'Hãy khoanh vùng chỉ số trước khi thử OCR.',
      );
      return;
    }
    workingLock.current = true;
    const uri = pending.current;
    const epoch = generation.current;
    setWorking(true);
    setError('');
    let confirmed = false;
    try {
      const bytes = uri.startsWith('data:image/jpeg;base64,')
        ? webCaptureBytes(uri)
        : Platform.OS === 'web' && uri.startsWith('blob:')
          ? new Uint8Array(await (await fetch(uri)).arrayBuffer())
          : await new File(uri).bytes();
      try {
        if (alive.current && epoch === generation.current) {
          const result = await (selected && presentation === 'meter'
            ? onCapture(bytes, selected)
            : onCapture(bytes));
          confirmed = result !== false;
        }
      } finally {
        bytes.fill(0);
      }
    } catch {
      if (alive.current && epoch === generation.current)
        setError(
          presentation === 'evidence'
            ? 'Chưa tải được ảnh. Hãy thử lại.'
            : presentation === 'meter'
              ? 'Không xử lý được ảnh. Hãy chụp lại.'
              : 'Không xử lý được ảnh. Hãy chụp lại hoặc nhập thủ công.',
        );
    } finally {
      // Meter evidence stays available for review/retry; identity captures keep their
      // existing immediate cleanup behavior. All captures are removed on exit/background.
      const keep =
        (retainPreview || (presentation === 'evidence' && !confirmed)) &&
        alive.current &&
        epoch === generation.current;
      if (!keep) {
        remove(uri);
        files.current.delete(uri);
        if (pending.current === uri) pending.current = '';
      }
      if (alive.current && epoch === generation.current) {
        if (!keep) setPreview('');
        if (presentation === 'evidence' && confirmed) setEvidenceVisible(false);
      }
      if (alive.current) setWorking(false);
      workingLock.current = false;
    }
  };
  const frame = meterProfile
    ? meterGuideFrame(meterProfile, meterGuideOnly ? liveSize : undefined)
    : undefined;
  const liveCamera =
    open && !preview ? (
      <LiveCaptureCamera
        key={session}
        camera={camera}
        disabled={disabled || working}
        dark={presentation === 'document'}
        showControls={presentation !== 'evidence'}
        previewHeight={presentation === 'meter' ? (meterCompact ? 300 : 460) : undefined}
        preserveIdentityDetail={presentation === 'document' || !!documentSide}
        lensPreferenceRef={lensPreferenceRef ?? localLensPreferenceRef}
        onPreviewLayout={
          meterGuideOnly
            ? (size) => {
                if (!alive.current || generation.current !== session) return;
                liveSizeRef.current = validImageSize(size) ? { ...size } : undefined;
                setLiveSize(liveSizeRef.current);
              }
            : undefined
        }
        onReady={(value) => {
          if (!alive.current || generation.current !== session) return;
          readyAccess.current = value;
          setReady(value);
        }}
        onError={() => {
          if (!alive.current || generation.current !== session) return;
          setOpen(false);
          setError('Không mở được camera. Hãy thử lại.');
        }}
      >
        {presentation === 'document' && <DocumentCameraGuide />}
        {presentation === 'meter' && meterProfile && frame && (
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              top: `${frame.y * 100}%`,
              left: `${frame.x * 100}%`,
              width: `${frame.width * 100}%`,
              height: `${frame.height * 100}%`,
              borderColor: '#45e6ad',
              borderWidth: 2,
              borderRadius: 8,
              justifyContent: 'flex-end',
            }}
          >
            <Text style={{ backgroundColor: '#172b4d', color: 'white', padding: 4 }}>
              {meterProfiles[meterProfile].label} · Căn vùng chỉ số
            </Text>
          </View>
        )}
      </LiveCaptureCamera>
    ) : null;
  const closeCamera = () => {
    generation.current++;
    pendingOpen.current = null;
    readyAccess.current = false;
    liveSizeRef.current = undefined;
    setLiveSize(undefined);
    setReady(false);
    setOpen(false);
  };
  const resetCapture = () => {
    closeCamera();
    clearFiles();
    setPreview('');
    setError('');
  };
  const retake = () => {
    if (
      pending.current.startsWith('data:image/jpeg;base64,') ||
      !permissionAccess.current.permission?.granted
    ) {
      resetCapture();
      void openCamera();
      return;
    }
    resetCapture();
    setSession(generation.current);
    setOpen(true);
  };
  const selectDemoPhoto = async () => {
    if (!localSample || disabled || retryOnly || workingLock.current || permissionLock.current)
      return;
    workingLock.current = true;
    setWorking(true);
    let bytes: Uint8Array<ArrayBuffer> | undefined;
    try {
      bytes = samplePhotoBytes();
      const uri = samplePhotoUri(bytes);
      resetCapture();
      if (
        reviewBeforeSubmit ||
        presentation === 'meter' ||
        presentation === 'document' ||
        presentation === 'evidence'
      ) {
        pending.current = uri;
        pendingSample.current = true;
        if (meterGuideOnly)
          setGuidePhoto({ uri, generation: generation.current, source: { kind: 'demo' } });
        setPreview(uri);
        if (presentation === 'evidence') setEvidenceVisible(true);
        onPhotoCaptured?.();
      } else {
        if (retainPreview) setPreview(uri);
        await onCapture(bytes);
      }
    } catch {
      if (alive.current) setError('Không tạo hoặc xử lý được ảnh mẫu. Hãy thử lại.');
    } finally {
      bytes?.fill(0);
      workingLock.current = false;
      if (alive.current) setWorking(false);
    }
  };
  const sampleButton =
    localSample &&
    (!preview || (presentation === 'inline' && !reviewBeforeSubmit)) &&
    !retryOnly ? (
      <Button
        mode="outlined"
        disabled={disabled || working || requestingPermission}
        onPress={() => void selectDemoPhoto()}
      >
        Tạo ảnh mẫu
      </Button>
    ) : null;
  const chooseGallery = async () => {
    if (!allowGallery || disabled || workingLock.current || permissionLock.current) return;
    workingLock.current = true;
    galleryLock.current = true;
    setWorking(true);
    resetCapture();
    const epoch = generation.current;
    let saved = '';
    try {
      const result = await launchImageLibraryAsync({ mediaTypes: ['images'], exif: false });
      galleryLock.current = false;
      if (result.canceled || !alive.current || epoch !== generation.current) return;
      const asset = result.assets[0];
      if (!asset) return;
      saved = await prepareCapture(
        { sourceUri: asset.uri, width: asset.width, height: asset.height },
        () => alive.current && epoch === generation.current,
        'evidence',
        Platform.OS === 'web',
      );
      if (!alive.current || epoch !== generation.current) return;
      clearFiles();
      files.current.add(saved);
      pending.current = saved;
      if (meterGuideOnly)
        setGuidePhoto({ uri: saved, generation: epoch, source: { kind: 'gallery' } });
      setPreview(saved);
      setOpen(false);
      onPhotoCaptured?.();
      saved = '';
    } catch {
      if (alive.current && epoch === generation.current)
        setError('Không đọc được ảnh đã chọn. Hãy thử lại.');
    } finally {
      galleryLock.current = false;
      if (saved) remove(saved);
      workingLock.current = false;
      if (alive.current) setWorking(false);
    }
  };
  if (presentation === 'evidence') {
    const close = () => {
      if (workingLock.current) return;
      closeCamera();
      clearFiles();
      setPreview('');
      setReady(false);
      setOpen(false);
      setEvidenceVisible(false);
      setError('');
    };
    return (
      <>
        <Button
          mode={buttonMode}
          disabled={disabled || working || retryOnly}
          onPress={() => void openCamera()}
        >
          {label}
        </Button>
        {sampleButton}
        <TaskEvidenceCameraView
          visible={evidenceVisible}
          camera={liveCamera}
          preview={preview}
          working={working || requestingPermission}
          ready={ready}
          disabled={disabled}
          retryOnly={retryOnly}
          error={uploadError || error}
          onClose={close}
          onTake={() => void take()}
          onUse={() => void submitPending()}
          onOpen={() => void openCamera()}
          onRetake={retake}
          onUseDemo={
            localSample && !preview && !retryOnly ? () => void selectDemoPhoto() : undefined
          }
        />
      </>
    );
  }
  if (presentation === 'meter')
    return (
      <MeterCameraView
        camera={liveCamera}
        label={label}
        step={meterStep}
        compact={meterCompact}
        captureInstruction={
          meterGuideOnly && meterProfile === 'mechanical-electricity'
            ? 'Căn đủ 6 bánh số vào khung xanh, giữ máy thẳng. Tránh lấy hàng hệ số nhỏ, chói sáng hoặc bánh số đang chuyển.'
            : meterProfile
              ? meterProfiles[meterProfile].instruction
              : captureInstruction
        }
        roiEnabled={!!meterProfile}
        roiRequired={requireMeterRoi}
        guideOnly={meterGuideOnly}
        guideProfile={meterProfile}
        guideSource={guidePhoto?.source}
        guideReviewKey={guidePhoto?.generation}
        roi={roi}
        onRoiChange={
          meterGuideOnly
            ? onFixedGuide
            : (next) => {
                setRoi(next);
                onMeterRoiChange?.();
              }
        }
        preview={preview}
        disabled={disabled}
        working={working}
        ready={ready && (!meterGuideOnly || validImageSize(liveSize))}
        requestingPermission={requestingPermission}
        error={error}
        onOpen={() => void openCamera()}
        onTake={() => void take()}
        onClose={closeCamera}
        onUse={() => void submitPending()}
        onRetake={retake}
        onUseDemo={localSample && !preview ? () => void selectDemoPhoto() : undefined}
        onGallery={allowGallery ? () => void chooseGallery() : undefined}
      />
    );
  if (presentation === 'document')
    return (
      <DocumentCameraView
        camera={liveCamera}
        preview={preview}
        documentSide={documentSide}
        working={working}
        disabled={disabled}
        ready={ready && open}
        requestingPermission={requestingPermission}
        error={error}
        onTake={() => void take()}
        onUse={() => void submitPending()}
        onRetake={retake}
        onUseDemo={localSample && !preview ? () => void selectDemoPhoto() : undefined}
        onRequestPermission={() => void openCamera()}
        showSettings={cameraPermissionBlocked}
        onOpenSettings={() => {
          void Linking.openSettings().catch(() =>
            setError('Không mở được Cài đặt. Hãy cấp quyền Camera cho BHOME rồi thử lại.'),
          );
        }}
        onManual={() => {
          closeCamera();
          clearFiles();
          onManual?.();
        }}
      />
    );
  return (
    <View style={styles.row}>
      <Button
        mode={buttonMode}
        disabled={disabled || working}
        loading={working}
        onPress={() => void openCamera()}
      >
        {label}
      </Button>
      {sampleButton}
      {open && (
        <>
          <View style={{ height: 460, overflow: 'hidden', borderRadius: 12 }}>
            {liveCamera}
            {documentSide && (
              <View
                pointerEvents="none"
                style={{
                  position: 'absolute',
                  left: 20,
                  right: 20,
                  top: 60,
                  height: 180,
                  borderWidth: 2,
                  borderColor: '#94f5cf',
                  borderRadius: 12,
                  alignItems: 'center',
                  justifyContent: 'flex-end',
                  padding: 8,
                }}
              >
                <Text style={{ color: 'white', backgroundColor: '#172b4d', padding: 4 }}>
                  {documentSide === 'front' ? 'MẶT TRƯỚC CCCD' : 'MẶT SAU CCCD'} • Căn giấy tờ trong
                  khung
                </Text>
              </View>
            )}
          </View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <Button mode="contained" disabled={!ready || working} onPress={() => void take()}>
              Chụp ảnh
            </Button>
            <Button disabled={working} onPress={closeCamera}>
              Hủy chụp
            </Button>
          </View>
          <Text>
            {captureInstruction ??
              'Giữ giấy tờ hoặc mặt số ở giữa khung, đủ sáng. Di chuyển chậm và chờ chữ rõ rồi chụp.'}
          </Text>
        </>
      )}
      {!!preview && (
        <Image
          accessibilityLabel="Ảnh vừa chụp"
          source={{ uri: preview }}
          resizeMode="contain"
          style={{ width: '100%', height: 200 }}
        />
      )}
      {reviewBeforeSubmit && !!preview && (
        <View style={{ gap: 8 }}>
          <Text>{reviewNotice}</Text>
          <Button
            mode="contained"
            disabled={disabled || working}
            loading={working}
            onPress={() => void submitPending()}
          >
            {reviewActionLabel}
          </Button>
          <Button disabled={disabled || working} onPress={retake}>
            Chụp lại
          </Button>
          <Button
            disabled={disabled || working}
            onPress={() => {
              clearFiles();
              setPreview('');
            }}
          >
            Xóa ảnh tạm
          </Button>
        </View>
      )}
      {!!error && <Text style={styles.error}>{error}</Text>}
    </View>
  );
}
