// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const contractId = 'aaaa0000-0000-4000-8000-000000000001';
const chargeId = 'bbbb0000-0000-4000-8000-000000000002';
const mock = vi.hoisted(() => ({
  api: { request: vi.fn() },
  reload: vi.fn(),
  outstanding: '500000',
  fetching: false,
  status: 'Unpaid',
}));
vi.mock('expo-router', () => ({ router: { canGoBack: () => false, back: vi.fn() } }));
vi.mock('react-native', () => ({
  View: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Image: ({
    accessibilityLabel,
    source,
  }: {
    accessibilityLabel: string;
    source: { uri: string };
  }) => <img alt={accessibilityLabel} src={source.uri} />,
}));
vi.mock('react-native-paper', () => ({
  Text: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('../components/WorkspaceKit', () => ({
  Box: ({ children }: { children: React.ReactNode }) => <section>{children}</section>,
  Heading: ({ title }: { title: string }) => <h2>{title}</h2>,
  Pill: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
  Action: ({ children, onPress }: { children: React.ReactNode; onPress: () => void }) => (
    <button onClick={onPress}>{children}</button>
  ),
  ui: {},
}));
vi.mock('../lib/SessionProvider', () => ({
  useSession: () => ({ api: mock.api, session: { userId: 'tenant', roles: ['Tenant'] } }),
}));
vi.mock('../features/workspace/WorkspaceProvider', () => ({
  useWorkspace: () => ({ go: vi.fn() }),
}));
vi.mock('../components/WorkspaceHeaderContext', () => ({ useWorkspaceHeaderRefresh: () => true }));
vi.mock('../features/workspace/useWorkspaceQuery', () => ({
  useWorkspaceQuery: () => ({
    data: {
      contractId,
      roomNumber: 'TEST',
      offsets: [],
      receivables: [
        {
          charge: {
            id: chargeId,
            kind: 'MoveOutSettlement',
            amount: '500000',
            description: 'Test',
          },
          allocated: mock.status === 'Paid' ? '500000' : '0',
          outstanding: mock.outstanding,
          status: mock.status,
        },
      ],
    },
    loading: false,
    fetching: mock.fetching,
    error: '',
    reload: mock.reload,
  }),
}));

import { TenantSettlementReceivableDetail } from '../features/tenant/billing/TenantSettlementReceivableDetail';

const root = `/api/v1/contracts/${contractId}/move-out/receivables/${chargeId}`;
const instructionsPath = root + '/transfer-instructions';
const statusPath = root + '/payment-status';
const instructions = (outstandingAmount = '500000') => ({
  contractId,
  receivableId: chargeId,
  availability: 'Available',
  outstandingAmount,
  bankIdentifier: 'TEST',
  accountNumber: '1234567890',
  accountHolder: 'TEST OWNER',
  transferReference: 'TEST-REFERENCE',
  qrImageDataUri: 'data:image/png;base64,abc',
  isDevelopmentDemo: true,
});
const status = (outstandingAmount = '500000', paymentStatus = 'Unpaid') => ({
  contractId,
  receivableId: chargeId,
  outstandingAmount,
  status: paymentStatus,
});
const panel = () => (
  <TenantSettlementReceivableDetail contractId={contractId} chargeId={chargeId} />
);
const calls = () => mock.api.request.mock.calls.map(([path]) => path);
const qr = () => screen.queryByAltText('Mã chuyển khoản khoản phải thu');
const tick = async () => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(5000);
  });
};
beforeEach(() => {
  vi.useFakeTimers();
  mock.outstanding = '500000';
  mock.status = 'Unpaid';
  mock.fetching = false;
  mock.reload.mockReset();
  mock.api.request.mockReset();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it('invoice detail polls only payment status and reloads full details once on verified payment', async () => {
  mock.api.request
    .mockResolvedValueOnce(instructions())
    .mockResolvedValueOnce(status())
    .mockResolvedValueOnce(status('0', 'Paid'));
  const view = render(panel());
  await act(async () => {});
  expect(calls()).toEqual([instructionsPath]);
  const original = qr();
  expect(original).toBeTruthy();
  await tick();
  expect(qr()).toBe(original);
  expect(mock.reload).not.toHaveBeenCalled();
  await tick();
  expect(qr()).toBeNull();
  expect(mock.reload).toHaveBeenCalledTimes(1);
  mock.status = 'Paid';
  mock.outstanding = '0';
  view.rerender(panel());
  expect(screen.getByText(/Máy chủ đã xác nhận thanh toán đủ/)).toBeTruthy();
  await tick();
  expect(calls()).toEqual([instructionsPath, statusPath, statusPath]);
});

it('refreshes instructions once on partial payment and keeps them hidden until detail matches', async () => {
  mock.api.request
    .mockResolvedValueOnce(instructions())
    .mockResolvedValueOnce(status('300000', 'PartiallyPaid'))
    .mockResolvedValueOnce(instructions('300000'));
  const view = render(panel());
  await act(async () => {});
  expect(qr()).toBeTruthy();
  await tick();
  expect(qr()).toBeNull();
  expect(mock.reload).toHaveBeenCalledTimes(1);
  mock.fetching = true;
  view.rerender(panel());
  expect(qr()).toBeNull();
  mock.fetching = false;
  mock.outstanding = '300000';
  mock.status = 'PartiallyPaid';
  view.rerender(panel());
  expect(qr()).toBeTruthy();
  expect(screen.getByText(/Số còn phải trả: 300.000/)).toBeTruthy();
  expect(calls()).toEqual([instructionsPath, statusPath, instructionsPath]);
  expect(mock.reload).toHaveBeenCalledTimes(1);
});
