import { expect, it } from 'vitest';
import {
  notificationPreview,
  ownerNotificationRoute,
} from '../../../../packages/client-core/src/notifications';
import { pushNotificationLink } from '../services/pushNotificationLink';
const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const contract = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
it('removes only a redundant preview, preserving different event content', () => {
  expect(notificationPreview({ title: 'Đã cập nhật', summary: ' Đã cập nhật. ' })).toBe('');
  expect(notificationPreview({ title: 'Đã cập nhật', summary: 'Kiểm tra minh chứng.' })).toBe(
    'Kiểm tra minh chứng.',
  );
});
it('requires a compound residence destination and refuses arbitrary links', () => {
  expect(
    ownerNotificationRoute({ objectType: 'Residence', objectId: id, contractId: contract }),
  ).toBe(`/temporary-residence?contractId=${contract}&residentId=${id}`);
  expect(ownerNotificationRoute({ objectType: 'Residence', objectId: id })).toBeNull();
  expect(
    ownerNotificationRoute({ objectType: 'Residence', objectId: id, contractId: '../other' }),
  ).toBeNull();
});
it('accepts only an opaque notification ID from push payloads', () => {
  expect(pushNotificationLink({ notificationId: id, url: 'https://evil.invalid' })).toBe(
    `/open-notification?notificationId=${id}`,
  );
  for (const data of [
    null,
    {},
    { notificationId: '../other' },
    { notificationId: '00000000-0000-0000-0000-000000000000' },
    { url: '/workspace/signing' },
  ])
    expect(pushNotificationLink(data)).toBeNull();
});
