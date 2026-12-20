import React, { useEffect, useRef, useState } from 'react';
import { Platform, View } from 'react-native';
import { LocalEvidenceImage } from './LocalEvidenceImage';
import * as picker from 'expo-image-picker';
import type { ImagePickerAsset } from 'expo-image-picker';
import { Button, IconButton, Text } from 'react-native-paper';
import { CameraCapture } from './CameraCapture';
import { useLocalSamplePhoto, samplePhotoBytes } from '../lib/localSamplePhoto';
import { randomUUID } from '../lib/randomUUID';
import { validateIncidentPhoto, type IncidentPhoto } from '../services/incidents';
import { ui } from './WorkspaceKit';

function decodePhoto(value: string) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const clean = value.replace(/=+$/, '');
  const bytes = new Uint8Array(Math.floor((clean.length * 6) / 8));
  let bits = 0,
    buffer = 0,
    offset = 0;
  for (const c of clean) {
    const digit = alphabet.indexOf(c);
    if (digit < 0) throw new Error('Ảnh mã hóa không hợp lệ.');
    buffer = (buffer << 6) | digit;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes[offset++] = (buffer >> bits) & 255;
    }
  }
  return bytes;
}
async function readPhoto(asset: ImagePickerAsset): Promise<Uint8Array<ArrayBuffer>> {
  const original = asset.base64
    ? decodePhoto(asset.base64)
    : asset.file
      ? new Uint8Array(await asset.file.arrayBuffer())
      : null;
  const oversized =
    (asset.fileSize ?? 0) > 5_000_000 ||
    asset.width * asset.height > 12_000_000 ||
    Math.max(asset.width, asset.height) > 16000;
  if (original && !oversized && !validateIncidentPhoto(original)) return original;
  if (!asset.uri) {
    throw new Error(oversized ? 'Ảnh vượt quá 5.000.000 byte.' : 'Không đọc được ảnh đã chọn.');
  }
  const { ImageManipulator, SaveFormat } = await import('expo-image-manipulator');
  const context = ImageManipulator.manipulate(asset.uri);
  try {
    const ratio = Math.min(1, 1600 / Math.max(asset.width, asset.height));
    if (Number.isFinite(ratio) && ratio < 1)
      context.resize({
        width: Math.max(1, Math.round(asset.width * ratio)),
        height: Math.max(1, Math.round(asset.height * ratio)),
      });
    const image = await context.renderAsync();
    try {
      const output = await image.saveAsync({
        format: SaveFormat.JPEG,
        compress: 0.8,
        base64: true,
      });
      if (!output.base64) throw new Error('Không đọc được ảnh đã chọn.');
      const bytes = decodePhoto(output.base64);
      const message = validateIncidentPhoto(bytes);
      if (message) throw new Error(message);
      return bytes;
    } finally {
      image.release();
    }
  } finally {
    context.release();
  }
}
export function IncidentEvidencePicker({
  value,
  onChange,
  disabled = false,
  required,
}: {
  value?: IncidentPhoto[];
  onChange?: (photos: IncidentPhoto[]) => void;
  disabled?: boolean;
  required?: boolean;
}) {
  const [local, setLocal] = useState<IncidentPhoto[]>([]);
  const localSample = useLocalSamplePhoto();
  const [error, setError] = useState(''),
    [picking, setPicking] = useState(false);
  const alive = useRef(true),
    current = useRef(value ?? local);
  useEffect(() => {
    current.current = value ?? local;
  }, [value, local]);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const update = (photos: IncidentPhoto[]) => {
    if (onChange) onChange(photos);
    else setLocal(photos);
  };
  function add(bytes: Uint8Array<ArrayBuffer>) {
    if (!alive.current || disabled) return false;
    const message = validateIncidentPhoto(bytes);
    if (message) {
      setError(message);
      return false;
    }
    if (current.current.length >= 5) {
      setError('Chỉ chọn tối đa 5 ảnh.');
      return false;
    }
    const photos = [
      ...current.current,
      {
        id: randomUUID(),
        // CameraCapture clears its temporary buffer after the callback returns.
        bytes: bytes.slice(),
        contentType: bytes[0] === 137 ? ('image/png' as const) : ('image/jpeg' as const),
      },
    ];
    current.current = photos;
    update(photos);
    setError('');
    return true;
  }
  async function choose(camera = false) {
    if (disabled || picking) return;
    setPicking(true);
    setError('');
    try {
      // Open the browser picker during the original tap (Safari requires user activation).
      const options = {
        mediaTypes: ['images'],
        base64: true,
        quality: 0.85,
        exif: false,
      } satisfies import('expo-image-picker').ImagePickerOptions;
      const result = camera
        ? await picker.launchCameraAsync({ ...options, cameraType: picker.CameraType.back })
        : await picker.launchImageLibraryAsync({
            ...options,
            allowsMultipleSelection: true,
            selectionLimit: 5 - current.current.length,
          });
      if (!result.canceled && alive.current) {
        for (const asset of result.assets) {
          try {
            add(await readPhoto(asset));
          } catch (cause) {
            setError(
              cause instanceof Error && /^(Ảnh|Không đọc|Chỉ nhận)/.test(cause.message)
                ? cause.message
                : 'Không chuẩn hóa được ảnh. Hãy chụp lại hoặc chọn ảnh khác.',
            );
          }
        }
      }
    } catch {
      if (alive.current)
        setError(
          camera
            ? 'Không mở được camera. Kiểm tra quyền camera và thử lại.'
            : 'Không mở được thư viện ảnh. Kiểm tra quyền ảnh hoặc chụp bằng camera.',
        );
    } finally {
      if (alive.current) setPicking(false);
    }
  }
  const photos = value ?? local;
  return (
    <View
      style={{
        gap: 10,
        borderWidth: 1,
        borderStyle: 'dashed',
        borderColor: '#c7d0e8',
        borderRadius: 14,
        padding: 12,
        backgroundColor: '#fafbff',
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text style={{ flex: 1, fontSize: 15, fontWeight: '700' }}>
          Ảnh minh chứng
          {required === true ? ' *' : required === false ? ' (tùy chọn)' : ''}
        </Text>
        <Text style={ui.muted}>{photos.length}/5</Text>
      </View>
      <Text style={ui.muted}>
        {required === true ? 'Cần ít nhất 1 ảnh · ' : ''}Tối đa 5 MB/ảnh · không chụp giấy tờ cá
        nhân
      </Text>
      {Platform.OS === 'web' ? (
        <Button
          mode="outlined"
          disabled={disabled || picking || photos.length >= 5}
          onPress={() => void choose(true)}
        >
          Chụp ảnh hiện trường
        </Button>
      ) : (
        <CameraCapture
          label="Chụp ảnh hiện trường"
          disabled={disabled || picking || photos.length >= 5}
          presentation="evidence"
          reviewBeforeSubmit
          reviewActionLabel="Chọn ảnh này"
          onCapture={async (bytes) => add(bytes)}
        />
      )}
      <Button
        mode="outlined"
        icon="image-outline"
        disabled={disabled || picking || photos.length >= 5}
        loading={picking}
        onPress={() => void choose()}
        style={{ borderRadius: 12 }}
        contentStyle={{ minHeight: 44 }}
      >
        Chọn ảnh từ thư viện
      </Button>
      {Platform.OS === 'web' && localSample && (
        <Button
          mode="outlined"
          disabled={disabled || picking || photos.length >= 5}
          onPress={() => {
            if (!localSample || disabled || picking || current.current.length >= 5) return;
            try {
              const bytes = samplePhotoBytes();
              try {
                add(bytes);
              } finally {
                bytes.fill(0);
              }
            } catch {
              setError('Không tạo được ảnh mẫu.');
            }
          }}
        >
          Tạo ảnh mẫu
        </Button>
      )}
      {!!error && (
        <Text accessibilityRole="alert" style={ui.red}>
          {error}
        </Text>
      )}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {photos.map((photo, index) => (
          <View key={photo.id} style={{ width: 100 }}>
            <LocalEvidenceImage
              bytes={photo.bytes}
              accessibilityLabel={`Ảnh hiện trường ${index + 1}`}
              style={{ width: 100, height: 100, borderRadius: 10 }}
            />
            <IconButton
              icon="close-circle"
              size={22}
              iconColor="#ffffff"
              containerColor="rgba(15,23,42,0.6)"
              style={{ position: 'absolute', top: -6, right: -6, margin: 0 }}
              disabled={disabled}
              accessibilityLabel={`Xóa ảnh hiện trường ${index + 1}`}
              onPress={() => {
                const next = photos.filter((item) => item.id !== photo.id);
                current.current = next;
                update(next);
              }}
            />
          </View>
        ))}
      </View>
    </View>
  );
}
