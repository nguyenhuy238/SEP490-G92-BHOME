import React, { useEffect, useState } from 'react';
import { Redirect, useLocalSearchParams, type Href } from 'expo-router';
import { ActivityIndicator, Button, Text } from 'react-native-paper';
import type { NotificationItem } from '../../../../packages/client-core/src/notifications';
import { Page } from '../components/Controls';
import { useSession } from '../lib/SessionProvider';
import { rememberPendingLink } from '../lib/pendingLink';
import { pushNotificationLink } from '../services/pushNotificationLink';
import { useNotificationActions } from '../features/notifications/useNotificationActions';
import { useWorkspace } from '../features/workspace/WorkspaceProvider';

const sync = { confirmRead: () => {}, refresh: async () => {}, refreshCount: () => {} };
export default function OpenNotification() {
  const { notificationId } = useLocalSearchParams<{ notificationId?: string }>();
  const { ready, session } = useSession();
  const link = pushNotificationLink({ notificationId });
  if (!link)
    return (
      <Page>
        <Text>Liên kết thông báo không hợp lệ.</Text>
      </Page>
    );
  if (!ready)
    return (
      <Page>
        <ActivityIndicator accessibilityLabel="Đang khôi phục phiên" />
      </Page>
    );
  if (!session) {
    rememberPendingLink(link as Href);
    return <Redirect href="/" />;
  }
  return (
    <AuthorizedNotification key={`${session.userId}:${notificationId}`} id={notificationId!} />
  );
}
function AuthorizedNotification({ id }: { id: string }) {
  const { api } = useSession();
  const { go } = useWorkspace();
  const { open } = useNotificationActions(sync);
  const [loading, setLoading] = useState(true);
  const [item, setItem] = useState<NotificationItem | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!api) return;
    const controller = new AbortController();
    void api
      .request<NotificationItem>(`/api/v1/notifications/${id}`, { signal: controller.signal })
      .then(async (notice) => {
        if (controller.signal.aborted) return;
        setItem(notice);
        await open(notice, !!notice.readAt);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError('Thông báo không còn khả dụng với tài khoản này.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [api, id, open]);
  return (
    <Page>
      {loading ? (
        <ActivityIndicator accessibilityLabel="Đang mở thông báo" />
      ) : (
        <>
          {!!error && <Text accessibilityRole="alert">{error}</Text>}
          {item && (
            <>
              <Text variant="titleMedium">{item.title}</Text>
              <Text>{item.summary}</Text>
            </>
          )}
          <Button onPress={() => go('notifications')}>Về thông báo</Button>
        </>
      )}
    </Page>
  );
}
