import React, { useState } from 'react';
import { Image, View } from 'react-native';
import { ActivityIndicator, Button, Text } from 'react-native-paper';
import { useSession } from '../lib/SessionProvider';
import { usePrivatePhoto } from '../lib/usePrivatePhoto';
import { errorMessage } from '../lib/api';

/** Display the persisted private photo for a confirmed Staff reading. */
export function StaffMeterReadingEvidence({ id, label }: { id: string; label: string }) {
  const { api, session } = useSession();
  const actor = session?.userId;
  const permitted = !!api && !!actor && !!session?.roles.includes('Staff');
  const [revision, setRevision] = useState(0);
  const path = '/api/v1/capture/readings/' + encodeURIComponent(id) + '/evidence?variant=preview';
  const photo = usePrivatePhoto(permitted ? api : null, path + ':' + revision, (signal) =>
    api!.request<Uint8Array>(path, { signal }, 'bytes'),
  );
  const [failedUri, setFailedUri] = useState('');
  const failed = !!photo.uri && failedUri === photo.uri;
  const visible = failed
    ? { error: 'Không thể hiển thị ảnh minh chứng.', uri: '' }
    : {
        uri: photo.uri,
        error: photo.error ? errorMessage(photo.error) : '',
      };
  if (!permitted) return null;
  return (
    <View style={{ gap: 6 }}>
      <Text variant="labelLarge">{label}</Text>
      {visible?.uri ? (
        <Image
          source={{ uri: visible.uri }}
          resizeMode="contain"
          accessibilityLabel={label}
          style={{ width: '100%', height: 220, borderRadius: 10 }}
          onError={() => setFailedUri(photo.uri)}
        />
      ) : visible?.error ? (
        <>
          <Text accessibilityRole="alert">Không tải được ảnh minh chứng. {visible.error}</Text>
          <Button onPress={() => setRevision((value) => value + 1)}>Thử tải lại ảnh</Button>
        </>
      ) : (
        <ActivityIndicator accessibilityLabel="Đang tải ảnh minh chứng" />
      )}
    </View>
  );
}
