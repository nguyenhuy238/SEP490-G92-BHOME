// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const contractId = 'aaaa0000-0000-4000-8000-000000000001';
const chargeId = 'bbbb0000-0000-4000-8000-000000000002';
const state = vi.hoisted(() => ({
  api: { request: vi.fn() },
  userId: 'tenant-one',
}));
vi.mock('react-native', () => ({
  View: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  ScrollView: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Modal: ({ children }: { children: React.ReactNode }) => <div role="dialog">{children}</div>,
  Image: ({
    accessibilityLabel,
    source,
  }: {
    accessibilityLabel: string;
    source: { uri: string };
  }) => <img alt={accessibilityLabel} src={source.uri} />,
  StyleSheet: { create: (styles: unknown) => styles },
}));
vi.mock('react-native-paper', () => ({
  Text: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  IconButton: ({
    accessibilityLabel,
    onPress,
  }: {
    accessibilityLabel: string;
    onPress: () => void;
  }) => <button aria-label={accessibilityLabel} onClick={onPress} />,
}));
vi.mock('../components/WorkspaceKit', () => ({
  Action: ({ children, onPress }: { children: React.ReactNode; onPress: () => void }) => (
    <button onClick={onPress}>{children}</button>
  ),
  Pill: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
}));
vi.mock('../theme/theme', () => ({ colors: {} }));

vi.mock('../lib/SessionProvider', () => ({
  useSession: () => ({ api: state.api, session: { userId: state.userId, roles: ['Tenant'] } }),
}));
import { TenantMoveOutExcessPayment } from '../features/contracts/moveOut/TenantMoveOutExcessPayment';
const root = `/api/v1/contracts/${contractId}/move-out/receivables/${chargeId}`;
const instructionsPath = root + '/transfer-instructions';
const statusPath = root + '/payment-status';
const instructions = (overrides = {}) => ({
  contractId,
  receivableId: chargeId,
  availability: 'Available',
  outstandingAmount: '500000',
  bankIdentifier: 'TEST BANK',
  accountNumber: '0123456789',
  accountHolder: 'TEST OWNER',
  transferReference: 'BHOME TEST',
  qrImageDataUri: 'data:image/png;base64,abc',
  isDevelopmentDemo: true,
  ...overrides,
});
const status = (overrides = {}) => ({
  contractId,
  receivableId: chargeId,
  status: 'Unpaid',
  outstandingAmount: '500000',
  ...overrides,
});
const panel = () => (
  <TenantMoveOutExcessPayment contractId={contractId} chargeId={chargeId} payableAmount="500000" />
);
const calls = () => state.api.request.mock.calls.map(([path]) => path);
const tick = async (ms = 5000) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
const open = async () => {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Xem khoản thanh toán' }));
  });
};
const qr = () => screen.queryByAltText('Mã QR thanh toán trả phòng');
const deferred = () => {
  let resolve!: (value: unknown) => void;
  const promise = new Promise<unknown>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};
beforeEach(() => {
  vi.useFakeTimers();
  state.userId = 'tenant-one';
  state.api.request.mockReset();
  state.api.request.mockImplementation((path: string) =>
    Promise.resolve(path === instructionsPath ? instructions() : status()),
  );
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it('makes one initial instructions request only when opened and keeps QR stable during a slow status poll', async () => {
  const pending = deferred();
  state.api.request.mockImplementation((path: string) =>
    path === instructionsPath ? Promise.resolve(instructions()) : pending.promise,
  );
  render(panel());
  expect(calls()).toEqual([]);
  expect(screen.getAllByRole('button')).toHaveLength(1);
  await open();
  expect(calls()).toEqual([instructionsPath]);
  expect(screen.getByText('Chờ thanh toán')).toBeTruthy();
  expect(qr()).toBeTruthy();
  expect(screen.getByText('0123456789')).toBeTruthy();
  const original = qr();
  await tick();
  expect(calls()).toEqual([instructionsPath, statusPath]);
  await tick(20000);
  expect(calls()).toEqual([instructionsPath, statusPath]);
  expect(qr()).toBe(original);
  await act(async () => pending.resolve(status({ outstandingAmount: '500000.00' })));
  expect(qr()).toBe(original);
  expect(calls()).toHaveLength(2);
});

it('hides every transfer field and stops polling when server confirms paid', async () => {
  state.api.request
    .mockResolvedValueOnce(instructions())
    .mockResolvedValueOnce(status({ status: 'Paid', outstandingAmount: '0.00' }));
  const onPaid = vi.fn();
  render(
    <TenantMoveOutExcessPayment
      contractId={contractId}
      chargeId={chargeId}
      payableAmount="500000"
      onPaid={onPaid}
    />,
  );
  await open();
  await tick();
  expect(screen.getByText('Đã thanh toán')).toBeTruthy();
  expect(qr()).toBeNull();
  expect(screen.queryByText('0123456789')).toBeNull();
  expect(screen.queryByText('BHOME TEST')).toBeNull();
  await tick(20000);
  expect(calls()).toEqual([instructionsPath, statusPath]);
  expect(onPaid).toHaveBeenCalledOnce();
});

it('accepts an initially settled zero balance without a status request', async () => {
  state.api.request.mockResolvedValueOnce(
    instructions({ availability: 'Settled', outstandingAmount: '0' }),
  );
  render(panel());
  await open();
  expect(screen.getByText('Đã thanh toán')).toBeTruthy();
  expect(qr()).toBeNull();
  await tick(20000);
  expect(calls()).toEqual([instructionsPath]);
});

it('hides stale QR on changed balance and only displays verified replacement instructions', async () => {
  const pending = deferred();
  state.api.request
    .mockResolvedValueOnce(instructions())
    .mockResolvedValueOnce(status({ status: 'PartiallyPaid', outstandingAmount: '300000' }))
    .mockReturnValueOnce(pending.promise);
  render(panel());
  await open();
  await tick();
  expect(calls()).toEqual([instructionsPath, statusPath, instructionsPath]);
  expect(qr()).toBeNull();
  expect(screen.queryByText('0123456789')).toBeNull();
  await act(async () =>
    pending.resolve(
      instructions({ outstandingAmount: '300000', qrImageDataUri: 'data:image/png;base64,new' }),
    ),
  );
  expect(qr()?.getAttribute('src')).toBe('data:image/png;base64,new');
  expect(screen.getAllByText(/300.000/).length).toBeGreaterThan(0);
});

it('rejects a replacement that disagrees with the verified changed balance', async () => {
  state.api.request
    .mockResolvedValueOnce(instructions())
    .mockResolvedValueOnce(status({ status: 'PartiallyPaid', outstandingAmount: '300000' }))
    .mockResolvedValueOnce(instructions());
  render(panel());
  await open();
  await tick();
  expect(qr()).toBeNull();
  expect(screen.queryByText('0123456789')).toBeNull();
  expect(screen.getByText(/Chưa xác minh được thông tin thanh toán/)).toBeTruthy();
});

it('hides all bank fields after a failed status poll', async () => {
  state.api.request.mockResolvedValueOnce(instructions()).mockRejectedValueOnce(new Error('503'));
  render(panel());
  await open();
  await tick();
  expect(qr()).toBeNull();
  expect(screen.queryByText('0123456789')).toBeNull();
  expect(screen.queryByText('Đã thanh toán')).toBeNull();
});

it('stops automatic polling after authorization is lost', async () => {
  state.api.request.mockResolvedValueOnce(instructions()).mockRejectedValueOnce({ status: 403 });
  render(panel());
  await open();
  await tick();
  expect(qr()).toBeNull();
  expect(screen.queryByText('0123456789')).toBeNull();
  await tick(20000);
  expect(calls()).toEqual([instructionsPath, statusPath]);
});

it.each([
  { receivableId: 'other-charge' },
  { contractId: 'other-contract' },
  { status: 'Paid', outstandingAmount: '500000' },
  { status: 'Unpaid', outstandingAmount: '0' },
])('fails closed on wrong identity or inconsistent status: %j', async (invalid) => {
  state.api.request.mockResolvedValueOnce(instructions()).mockResolvedValueOnce(status(invalid));
  render(panel());
  await open();
  await tick();
  expect(qr()).toBeNull();
  expect(screen.queryByText('Đã thanh toán')).toBeNull();
});

it('rejects instructions for another receivable', async () => {
  state.api.request.mockResolvedValueOnce(instructions({ receivableId: 'other-charge' }));
  render(panel());
  await open();
  expect(qr()).toBeNull();
  expect(screen.queryByText('0123456789')).toBeNull();
});

it('aborts in-flight status request on close, ignores late result and schedules no more requests', async () => {
  const pending = deferred();
  state.api.request.mockResolvedValueOnce(instructions()).mockReturnValueOnce(pending.promise);
  render(panel());
  await open();
  await tick();
  const signal = state.api.request.mock.calls[1][1].signal as AbortSignal;
  fireEvent.click(screen.getByRole('button', { name: 'Đóng thanh toán' }));
  expect(signal.aborted).toBe(true);
  expect(screen.queryByRole('dialog')).toBeNull();
  await act(async () => pending.resolve(status({ outstandingAmount: '300000' })));
  await tick(20000);
  expect(calls()).toEqual([instructionsPath, statusPath]);
});

it('does not retain another session’s QR while reauthorizing', async () => {
  const pending = deferred();
  state.api.request.mockResolvedValueOnce(instructions()).mockReturnValueOnce(pending.promise);
  const view = render(panel());
  await open();
  expect(qr()).toBeTruthy();
  state.userId = 'tenant-two';
  view.rerender(panel());
  expect(qr()).toBeNull();
  expect(screen.queryByText('0123456789')).toBeNull();
  expect(calls()).toEqual([instructionsPath, instructionsPath]);
});
