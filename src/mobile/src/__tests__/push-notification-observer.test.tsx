// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PushNotificationObserver } from '../features/notifications/PushNotificationObserver';
const s = vi.hoisted(() => ({
  push: vi.fn(),
  clear: vi.fn(),
  remove: vi.fn(),
  last: null as unknown,
  listener: null as ((response: unknown) => void) | null,
  platform: 'android',
  navigate: vi.fn((action: () => void) => action()),
}));
vi.mock('react-native', () => ({
  Platform: {
    get OS() {
      return s.platform;
    },
  },
}));
vi.mock('expo-router', () => ({ router: { push: s.push } }));
vi.mock('../features/workspace/WorkspaceProvider', () => ({
  useWorkspace: () => ({ requestNavigation: s.navigate }),
}));
vi.mock('expo-notifications', () => ({
  DEFAULT_ACTION_IDENTIFIER: 'default',
  getLastNotificationResponse: () => s.last,
  clearLastNotificationResponse: s.clear,
  addNotificationResponseReceivedListener: (listener: typeof s.listener) => {
    s.listener = listener;
    return { remove: s.remove };
  },
}));
const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const response = (key = 'synthetic-1', data: unknown = { notificationId: id }) => ({
  actionIdentifier: 'default',
  notification: { request: { identifier: key, content: { data } } },
});
beforeEach(() => {
  vi.clearAllMocks();
  s.last = null;
  s.listener = null;
  s.platform = 'android';
  s.navigate.mockImplementation((action: () => void) => action());
});
afterEach(cleanup);
it('handles a cold-start response once and removes its listener on unmount', async () => {
  s.last = response();
  const view = render(<PushNotificationObserver />);
  await waitFor(() =>
    expect(s.push).toHaveBeenCalledWith(`/open-notification?notificationId=${id}`),
  );
  act(() => s.listener?.(response()));
  expect(s.push).toHaveBeenCalledTimes(1);
  expect(s.clear).toHaveBeenCalledTimes(1);
  view.unmount();
  expect(s.remove).toHaveBeenCalledTimes(1);
  act(() => s.listener?.(response('late')));
  expect(s.push).toHaveBeenCalledTimes(1);
});
it('handles a background tap but ignores payload URLs and invalid IDs', async () => {
  render(<PushNotificationObserver />);
  await waitFor(() => expect(s.listener).toBeTypeOf('function'));
  act(() => s.listener?.(response('bad', { url: '/workspace/signing' })));
  expect(s.push).not.toHaveBeenCalled();
  act(() => s.listener?.(response('valid')));
  expect(s.push).toHaveBeenCalledTimes(1);
});
it('does not load native notification handling on web', async () => {
  s.platform = 'web';
  render(<PushNotificationObserver />);
  await act(async () => {});
  expect(s.listener).toBeNull();
});
it('respects an unsaved-form navigation guard before opening a push', async () => {
  let leave!: () => void;
  s.navigate.mockImplementation((action) => {
    leave = action;
  });
  render(<PushNotificationObserver />);
  await waitFor(() => expect(s.listener).toBeTypeOf('function'));
  act(() => s.listener?.(response()));
  expect(s.push).not.toHaveBeenCalled();
  act(() => leave());
  expect(s.push).toHaveBeenCalledTimes(1);
});
