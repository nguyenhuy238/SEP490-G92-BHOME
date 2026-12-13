// Push content is untrusted. Only an opaque inbox ID can become a local route.
export function pushNotificationLink(data: unknown): string | null {
  if (!data || typeof data !== 'object' || !('notificationId' in data)) return null;
  const id = data.notificationId;
  return typeof id === 'string' &&
    /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id) &&
    id !== '00000000-0000-0000-0000-000000000000'
    ? `/open-notification?notificationId=${id}`
    : null;
}
