// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import OpenNotification from '../app/open-notification';
const s = vi.hoisted(() => ({
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  session: { userId: 'synthetic-tenant' } as { userId: string } | null,
  ready: true,
  request: vi.fn(),
  open: vi.fn(),
  remember: vi.fn(),
  go: vi.fn(),
}));
const api = { request: s.request };
vi.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ notificationId: s.id }),
  Redirect: () => <div>Login</div>,
}));
vi.mock('../lib/SessionProvider', () => ({
  useSession: () => ({ api, ready: s.ready, session: s.session }),
}));
vi.mock('../components/Controls', () => ({
  Page: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('react-native-paper', () => ({
  Text: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  ActivityIndicator: () => <div>Loading</div>,
  Button: ({ children, onPress }: { children: React.ReactNode; onPress: () => void }) => (
    <button onClick={onPress}>{children}</button>
  ),
}));
vi.mock('../features/workspace/WorkspaceProvider', () => ({ useWorkspace: () => ({ go: s.go }) }));
vi.mock('../features/notifications/useNotificationActions', () => ({
  useNotificationActions: () => ({ open: s.open }),
}));
vi.mock('../lib/pendingLink', () => ({ rememberPendingLink: s.remember }));
beforeEach(() => {
  vi.clearAllMocks();
  s.ready = true;
  s.session = { userId: 'synthetic-tenant' };
  s.id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
});
afterEach(cleanup);
it('preserves the inbox ID through sign-in without fetching another user’s record', () => {
  s.session = null;
  render(<OpenNotification />);
  expect(s.remember).toHaveBeenCalledWith(`/open-notification?notificationId=${s.id}`);
  expect(s.request).not.toHaveBeenCalled();
});
it('fetches the authorized inbox item before delegating navigation and does not reopen on rerender', async () => {
  const notice = { id: s.id, title: 'Synthetic', summary: 'Open', readAt: null };
  s.request.mockResolvedValue(notice);
  const view = render(<OpenNotification />);
  await waitFor(() => expect(s.open).toHaveBeenCalledWith(notice, false));
  view.rerender(<OpenNotification />);
  expect(s.request).toHaveBeenCalledTimes(1);
});
it('does not navigate after access is revoked or a request completes after unmount', async () => {
  s.request.mockRejectedValueOnce({ status: 404 });
  const view = render(<OpenNotification />);
  await screen.findByText('Thông báo không còn khả dụng với tài khoản này.');
  expect(s.open).not.toHaveBeenCalled();
  view.unmount();
  let finish!: (value: unknown) => void;
  s.request.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const next = render(<OpenNotification />);
  next.unmount();
  await act(async () => finish({ id: s.id, readAt: null }));
  expect(s.open).not.toHaveBeenCalled();
});
