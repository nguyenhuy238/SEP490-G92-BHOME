import React, { useState } from 'react';
import { Image, Modal, StyleSheet, View } from 'react-native';
import { ActivityIndicator, Icon, Text, TouchableRipple } from 'react-native-paper';
import { useSession } from '../lib/SessionProvider';
import { usePrivatePhoto } from '../lib/usePrivatePhoto';
import { errorMessage } from '../lib/api';
import { colors as c, staffColors as s } from '../theme/theme';

const validReadingId = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

/** Read the authenticated Tenant-only meter photo as bytes on demand. Never build a public photo URL. */
export function TenantMeterReadingEvidence({
  id,
  version,
  label = 'Ảnh chỉ số đồng hồ',
  compact = false,
}: {
  id: string;
  version?: string;
  label?: string;
  compact?: boolean;
}) {
  const { api, session } = useSession();
  const [opened, setOpened] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const requestKey = session?.userId + ':' + id;
  const permitted =
    !!api && !!session?.userId && !!session.roles.includes('Tenant') && validReadingId.test(id);
  const path =
    '/api/v1/tenant/meter-readings/' + encodeURIComponent(id) + '/evidence?variant=preview';
  const {
    uri,
    loading: busy,
    error: failure,
  } = usePrivatePhoto(
    permitted ? api : null,
    opened === requestKey ? path + ':' + (version ?? '') + ':' + retry : null,
    (signal) => api!.request<Uint8Array>(path, { signal }, 'bytes'),
  );
  const error = failure ? errorMessage(failure) : '';
  if (!permitted) return null;
  return (
    <View style={styles.root}>
      <TouchableRipple
        onPress={() => {
          if (failure) setRetry((v) => v + 1);
          else setOpened(uri ? null : requestKey);
        }}
        disabled={busy}
        accessibilityRole="button"
        accessibilityLabel={`${uri ? 'Ẩn' : 'Xem'} ${label.toLocaleLowerCase('vi-VN')}`}
        style={styles.trigger}
      >
        <View style={styles.control}>
          {busy ? (
            <ActivityIndicator size="small" />
          ) : (
            <Icon source={uri ? 'eye-off-outline' : 'image-outline'} size={18} color={s.blue} />
          )}
          <Text style={styles.action}>
            {busy ? 'Đang tải ảnh…' : uri ? 'Ẩn ảnh' : compact ? 'Xem ảnh' : label}
          </Text>
        </View>
      </TouchableRipple>
      {!!error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
      {!!uri &&
        (compact ? (
          <Modal transparent visible animationType="fade" onRequestClose={() => setOpened(null)}>
            <View style={styles.imageOverlay}>
              <TouchableRipple
                accessibilityRole="button"
                accessibilityLabel="Đóng ảnh bằng chứng"
                style={styles.closePhoto}
                onPress={() => setOpened(null)}
              >
                <View style={styles.closePhotoContents}>
                  <Icon source="close" size={20} color={c.white} />
                  <Text style={styles.closePhotoText}>Đóng ảnh</Text>
                </View>
              </TouchableRipple>
              <Image
                source={{ uri }}
                resizeMode="contain"
                style={styles.largePreview}
                accessibilityLabel={label}
              />
            </View>
          </Modal>
        ) : (
          <Image
            source={{ uri }}
            resizeMode="contain"
            style={styles.preview}
            accessibilityLabel={label}
          />
        ))}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: 8, minWidth: 0 },
  trigger: { alignSelf: 'flex-start', borderRadius: 10, minHeight: 44, justifyContent: 'center' },
  control: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingVertical: 8,
    paddingHorizontal: 2,
  },
  action: { color: s.blue, fontSize: 13, fontWeight: '600' },
  preview: { width: '100%', height: 200, backgroundColor: '#F5F7FB', borderRadius: 12 },
  imageOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.95)',
    justifyContent: 'center',
    paddingHorizontal: 12,
    paddingVertical: 28,
  },
  largePreview: { width: '100%', height: '82%' },
  closePhoto: { alignSelf: 'flex-end', borderRadius: 10, minWidth: 96, minHeight: 48 },
  closePhotoContents: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 48,
    paddingHorizontal: 8,
  },
  closePhotoText: { color: c.white, fontSize: 14, fontWeight: '600' },
  error: { color: c.red, fontSize: 12 },
});
