import React, { useEffect, useRef, useState } from 'react';
import { Image, Modal, ScrollView, View } from 'react-native';
import { usePrivatePhoto } from '../../lib/usePrivatePhoto';
import {
  ActivityIndicator,
  Button,
  Icon,
  IconButton,
  ProgressBar,
  Text,
  TouchableRipple,
} from 'react-native-paper';
import { colors as c } from '../../theme/theme';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  residenceError,
  type ResidenceClient,
  type ResidenceEvidence as Evidence,
  type ResidenceTask,
} from '../../../../../packages/client-core/src/residence';
import { usePrivatePhoto as usePrivatePhotoResource } from '../../lib/usePrivatePhoto';
import { readResidencePhoto } from '../../services/residencePhoto';
import { useLocalSamplePhoto, samplePhotoBytes, samplePhotoUri } from '../../lib/localSamplePhoto';

type Picked = Awaited<ReturnType<typeof readResidencePhoto>>;
const MAX_EVIDENCE = 5;

function SavedEvidence({
  api,
  task,
  evidence,
  index,
  onOpen,
}: {
  api: ResidenceClient;
  task: ResidenceTask;
  evidence: Evidence;
  index: number;
  onOpen: () => void;
}) {
  const [retry, setRetry] = useState(0);
  const key = `residence:${task.contractId}:${task.residentId}:${evidence.id}:${retry}`;
  const photo = usePrivatePhotoResource(api, key, (signal) =>
    api.evidenceImage(task, evidence.id, signal, 'thumbnail'),
  );
  return (
    <View style={{ width: 108, gap: 4 }}>
      {photo.uri ? (
        <TouchableRipple
          onPress={onOpen}
          accessibilityRole="button"
          accessibilityLabel={`Xem ảnh minh chứng ${index + 1}`}
        >
          <Image
            source={{ uri: photo.uri }}
            resizeMode="cover"
            style={{ height: 108, width: 108, borderRadius: 12 }}
          />
        </TouchableRipple>
      ) : photo.error ? (
        <View
          style={{
            height: 108,
            width: 108,
            borderRadius: 12,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: '#f1f3ff',
          }}
        >
          <Text variant="labelSmall">Không tải được</Text>
          <Button compact onPress={() => setRetry((value) => value + 1)}>
            Thử lại
          </Button>
        </View>
      ) : (
        <View style={{ height: 108, alignItems: 'center', justifyContent: 'center' }}>
          <ActivityIndicator />
        </View>
      )}
      <Text variant="labelSmall" numberOfLines={1}>
        Ảnh {index + 1}
      </Text>
    </View>
  );
}

export function ResidenceEvidence({
  api,
  task,
  revision,
  disabled,
  upload,
  reviewRequired,
  evidence,
  readOnly = false,
  onPendingChange,
}: {
  api: ResidenceClient;
  task: ResidenceTask;
  revision: number;
  disabled: boolean;
  upload: (bytes: Uint8Array<ArrayBuffer>) => Promise<boolean>;
  reviewRequired: boolean;
  evidence: Evidence[];
  readOnly?: boolean;
  onPendingChange?: (pending: boolean) => void;
}) {
  const localSample = useLocalSamplePhoto();
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0),
    [largeIndex, setLargeIndex] = useState(-2);
  const [picked, setPicked] = useState<Picked[]>([]);
  useEffect(() => {
    onPendingChange?.(picked.length > 0);
    return () => onPendingChange?.(false);
  }, [picked.length, onPendingChange]);
  const [picking, setPicking] = useState(false),
    [approved, setApproved] = useState(false);
  const selected = useRef<Picked[]>([]),
    lock = useRef(false),
    alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      selected.current.forEach((photo) => {
        photo.bytes.fill(0);
        photo.dispose();
      });
      selected.current = [];
    };
  }, []);
  const imageKey = [
    'residence',
    task.contractId,
    task.residentId,
    task.reference ?? task.resultAt,
    revision,
    retry,
  ].join(':');
  const legacy = usePrivatePhoto(
    api,
    task.hasEvidence && !evidence.length ? imageKey + ':legacy:thumbnail' : null,
    (signal) => api.image(task, signal, 'thumbnail'),
  );
  const savedLegacyLarge = largeIndex === -1 && !evidence.length && task.hasEvidence;
  const full = usePrivatePhoto(
    api,
    savedLegacyLarge ? imageKey + ':legacy:preview' : null,
    (signal) => api.image(task, signal, 'preview'),
  );
  const fullEvidence = largeIndex >= 0 && evidence[largeIndex] ? evidence[largeIndex] : null;
  const largePhoto = usePrivatePhoto(
    api,
    fullEvidence ? `${imageKey}:${fullEvidence.id}:preview` : null,
    (signal) => api.evidenceImage(task, fullEvidence!.id, signal, 'preview'),
  );

  async function pick(camera: boolean) {
    if (lock.current || disabled || (task.ownerConfirmed && !approved)) return;
    if (evidence.length + selected.current.length >= MAX_EVIDENCE) {
      setError(`Mỗi hồ sơ lưu tối đa ${MAX_EVIDENCE} ảnh minh chứng.`);
      return;
    }
    lock.current = true;
    setPicking(true);
    setError('');
    try {
      const picker = await import('expo-image-picker');
      if (camera && !(await picker.requestCameraPermissionsAsync()).granted) {
        setError('Chưa có quyền camera. Hãy cấp quyền trong Cài đặt hoặc chọn từ thư viện.');
        return;
      }
      const result = camera
        ? await picker.launchCameraAsync({
            mediaTypes: ['images'],
            quality: 1,
            exif: false,
            base64: false,
          })
        : await picker.launchImageLibraryAsync({
            mediaTypes: ['images'],
            allowsMultipleSelection: true,
            selectionLimit: Math.max(1, MAX_EVIDENCE - evidence.length - selected.current.length),
            quality: 1,
            exif: false,
            base64: false,
          });
      if (result.canceled || !alive.current) return;
      const additions: Picked[] = [];
      try {
        for (const asset of result.assets.slice(
          0,
          MAX_EVIDENCE - evidence.length - selected.current.length,
        )) {
          additions.push(await readResidencePhoto(asset));
        }
      } catch (failure) {
        additions.forEach((photo) => {
          photo.bytes.fill(0);
          photo.dispose();
        });
        throw failure;
      }
      if (!alive.current) {
        additions.forEach((photo) => {
          photo.bytes.fill(0);
          photo.dispose();
        });
        return;
      }
      selected.current = [...selected.current, ...additions];
      setPicked(selected.current);
    } catch (failure) {
      if (alive.current)
        setError(
          failure instanceof Error && /^(Chỉ nhận|Ảnh cần)/.test(failure.message)
            ? failure.message
            : 'Không mở hoặc đọc được ảnh. Hãy thử lại.',
        );
    } finally {
      lock.current = false;
      if (alive.current) setPicking(false);
    }
  }

  function removePicked(index: number) {
    const current = selected.current;
    const removed = current[index];
    if (removed) {
      removed.bytes.fill(0);
      removed.dispose();
    }
    selected.current = current.filter((_, itemIndex) => itemIndex !== index);
    setPicked(selected.current);
  }

  async function save() {
    if (lock.current || disabled || !picked.length || (task.ownerConfirmed && !approved)) return;
    lock.current = true;
    setPicking(true);
    setError('');
    try {
      while (selected.current.length) {
        const current = selected.current[0];
        try {
          if (!(await upload(current.bytes))) return;
          current.bytes.fill(0);
          current.dispose();
          selected.current = selected.current.slice(1);
          if (alive.current) setPicked(selected.current);
        } catch (failure) {
          if (alive.current) setError(residenceError(failure));
          return;
        }
      }
      if (alive.current) setApproved(false);
    } finally {
      lock.current = false;
      if (alive.current) setPicking(false);
    }
  }

  const canAdd = !readOnly && (!task.ownerConfirmed || approved);
  return (
    <View style={{ gap: 10 }}>
      <View
        style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' }}
      >
        <Text variant="titleSmall">Ảnh minh chứng</Text>
        <Text variant="bodySmall">
          {evidence.length + picked.length}/{MAX_EVIDENCE}
        </Text>
      </View>
      <Text variant="bodySmall">
        JPG hoặc PNG · tối đa 5 MB mỗi ảnh. Chỉ chọn ảnh thể hiện kết quả đăng ký.
      </Text>
      {evidence.length ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 10 }}
        >
          {evidence.map((item, index) => (
            <SavedEvidence
              key={item.id}
              api={api}
              task={task}
              evidence={item}
              index={index}
              onOpen={() => setLargeIndex(index)}
            />
          ))}
        </ScrollView>
      ) : task.hasEvidence ? (
        legacy.uri ? (
          <TouchableRipple
            onPress={() => setLargeIndex(-1)}
            accessibilityRole="button"
            accessibilityLabel="Xem ảnh minh chứng"
          >
            <Image
              source={{ uri: legacy.uri }}
              resizeMode="cover"
              style={{ height: 108, width: 108, borderRadius: 12 }}
            />
          </TouchableRipple>
        ) : legacy.error ? (
          <View>
            <Text accessibilityRole="alert" style={{ color: '#b42318' }}>
              {residenceError(legacy.error)}
            </Text>
            <Button compact onPress={() => setRetry((value) => value + 1)}>
              Tải lại ảnh
            </Button>
          </View>
        ) : (
          <ActivityIndicator size="small" />
        )
      ) : (
        <Text variant="bodySmall">Chưa có ảnh minh chứng.</Text>
      )}
      {task.ownerConfirmed && !readOnly && (
        <View style={{ gap: 4 }}>
          <Text variant="bodySmall">
            Thêm ảnh sẽ hủy xác nhận Owner hiện tại và cần xác nhận lại.
          </Text>
          <Button compact onPress={() => setApproved(!approved)}>
            {approved ? 'Hủy thêm ảnh' : 'Tôi muốn cập nhật ảnh'}
          </Button>
        </View>
      )}
      {canAdd && evidence.length + picked.length < MAX_EVIDENCE && (
        <View
          style={{
            padding: 16,
            gap: 12,
            borderRadius: 12,
            borderWidth: 1,
            borderStyle: 'dashed',
            borderColor: c.blue,
            backgroundColor: c.background,
          }}
        >
          <Icon source="image-plus-outline" size={30} color={c.blue} />
          <Text variant="titleSmall">Thêm ảnh minh chứng</Text>
          <Text style={{ color: c.muted }}>Chụp ảnh hoặc chọn từ thư viện.</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <Button
              compact
              mode="outlined"
              disabled={disabled || picking}
              onPress={() => void pick(true)}
            >
              Chụp ảnh
            </Button>
            <Button
              compact
              mode="outlined"
              disabled={disabled || picking}
              onPress={() => void pick(false)}
            >
              {task.ownerConfirmed && approved
                ? 'Thay ảnh'
                : evidence.length || picked.length
                  ? 'Thêm ảnh'
                  : 'Chọn ảnh'}
            </Button>
          </View>
        </View>
      )}
      {localSample && canAdd && evidence.length + picked.length < MAX_EVIDENCE && (
        <Button
          mode="outlined"
          disabled={disabled || picking}
          onPress={() => {
            if (
              !localSample ||
              lock.current ||
              disabled ||
              (task.ownerConfirmed && !approved) ||
              evidence.length + selected.current.length >= MAX_EVIDENCE
            )
              return;
            try {
              const bytes = samplePhotoBytes();
              const photo = { bytes, uri: samplePhotoUri(bytes), dispose: () => {} };
              selected.current = [...selected.current, photo];
              setPicked(selected.current);
              setError('');
            } catch {
              setError('Không tạo được ảnh mẫu.');
            }
          }}
        >
          Tạo ảnh mẫu
        </Button>
      )}
      {!!picked.length && (
        <View style={{ gap: 8 }}>
          <Text variant="bodySmall">Ảnh đã chọn · chưa tải lên</Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: 10 }}
          >
            {picked.map((photo, index) => (
              <View key={photo.uri} style={{ width: 108, gap: 4 }}>
                <TouchableRipple
                  onPress={() => setLargeIndex(evidence.length + index)}
                  accessibilityRole="button"
                  accessibilityLabel={`Xem ảnh đã chọn ${index + 1}`}
                >
                  <Image
                    source={{ uri: photo.uri }}
                    accessibilityLabel="Ảnh đã chọn chưa tải lên"
                    resizeMode="cover"
                    style={{ height: 108, width: 108, borderRadius: 12 }}
                  />
                </TouchableRipple>
                <Button compact disabled={picking} onPress={() => removePicked(index)}>
                  Xóa ảnh {index + 1}
                </Button>
              </View>
            ))}
          </ScrollView>
          <Button
            mode="outlined"
            loading={picking}
            disabled={disabled || picking || reviewRequired}
            onPress={() => void save()}
            contentStyle={{ minHeight: 48 }}
          >
            {error ? 'Thử gửi lại ảnh còn lại' : 'Lưu ảnh minh chứng'}
          </Button>
          {picking && (
            <View style={{ gap: 6 }}>
              <ProgressBar indeterminate color={c.blue} />
              <Text>Đang tải ảnh minh chứng…</Text>
            </View>
          )}
        </View>
      )}
      {!!error && (
        <Text accessibilityRole="alert" style={{ color: '#b42318' }}>
          {error}
        </Text>
      )}
      <Modal
        visible={largeIndex >= -1}
        onRequestClose={() => setLargeIndex(-2)}
        presentationStyle="fullScreen"
      >
        <SafeAreaView style={{ flex: 1, backgroundColor: 'white' }}>
          <View
            style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}
          >
            <Text variant="titleSmall">Ảnh minh chứng</Text>
            <IconButton
              icon="close"
              accessibilityLabel="Đóng ảnh minh chứng"
              onPress={() => setLargeIndex(-2)}
            />
          </View>
          <Image
            source={{
              uri:
                largeIndex >= evidence.length
                  ? picked[largeIndex - evidence.length]?.uri
                  : savedLegacyLarge
                    ? full.uri
                    : largePhoto.uri,
            }}
            resizeMode="contain"
            accessibilityLabel="Ảnh minh chứng phóng lớn"
            style={{ flex: 1, width: '100%' }}
          />
        </SafeAreaView>
      </Modal>
    </View>
  );
}
