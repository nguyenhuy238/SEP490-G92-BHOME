import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';
import { router, type Href } from 'expo-router';
import { pushNotificationLink } from '../../services/pushNotificationLink';
import { useWorkspace } from '../workspace/WorkspaceProvider';

export function PushNotificationObserver() {
  const { requestNavigation } = useWorkspace();
  const last = useRef('');
  useEffect(() => {
    if (Platform.OS === 'web') return;
    let alive = true;
    let remove: (() => void) | undefined;
    void import('expo-notifications')
      .then((notifications) => {
        if (!alive) return;
        const redirect = (response: import('expo-notifications').NotificationResponse) => {
          if (!alive || response.actionIdentifier !== notifications.DEFAULT_ACTION_IDENTIFIER)
            return;
          const link = pushNotificationLink(response.notification.request.content.data);
          const key = response.notification.request.identifier;
          if (!link || last.current === key) return;
          last.current = key;
          notifications.clearLastNotificationResponse();
          requestNavigation(() => router.push(link as Href), true);
        };
        const subscription = notifications.addNotificationResponseReceivedListener(redirect);
        remove = () => subscription.remove();
        const response = notifications.getLastNotificationResponse();
        if (response) redirect(response);
      })
      .catch(() => {
        /* Inbox remains available when native notifications are unavailable. */
      });
    return () => {
      alive = false;
      remove?.();
    };
  }, [requestNavigation]);
  return null;
}
