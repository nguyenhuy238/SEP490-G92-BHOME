// @vitest-environment jsdom
import React from 'react';
vi.mock('../theme/theme', () => ({ colors: {}, staffColors: {} }));
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({
  request: vi.fn(),
  reload: vi.fn(),
  go: vi.fn(),
  stale: false,
  roles: ['Owner'],
  paths: vi.fn(),
  debtError: '',
  reportError: '',
}));
vi.mock('expo-router', () => ({
  useLocalSearchParams: () => ({
    paymentId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    adjustmentId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  }),
}));
vi.mock('../lib/SessionProvider', () => ({
  useSession: () => ({ api: { request: state.request }, session: { roles: state.roles } }),
}));
vi.mock('../features/workspace/WorkspaceProvider', () => ({
  useWorkspace: () => ({ go: state.go }),
}));
vi.mock('react-native-paper', () => ({
  Text: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('react-native', () => ({
  StyleSheet: { create: (value: unknown) => value },
  View: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('../components/WorkspaceKit', () => ({
  ui: {},
  Box: ({ children }: { children: React.ReactNode }) => <section>{children}</section>,
  Row: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Pill: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
  Heading: ({ title }: { title: string }) => <h2>{title}</h2>,
  Metric: ({ label, value }: { label: string; value: string }) => (
    <div>
      {label}: {value}
    </div>
  ),
  Action: ({ children, onPress }: { children: React.ReactNode; onPress: () => void }) => (
    <button onClick={onPress}>{children}</button>
  ),
}));
vi.mock('../components/OwnerMobileKit', () => ({
  OwnerScreenIntro: ({ title }: { title: string }) => <h1>{title}</h1>,
  OwnerSection: ({ children }: { children: React.ReactNode }) => <section>{children}</section>,
  OwnerSurface: ({ children }: { children: React.ReactNode }) => <section>{children}</section>,
  OwnerDivider: () => <hr />,
  OwnerLinkRow: ({ title, onPress }: { title: string; onPress: () => void }) => (
    <button onClick={onPress}>{title}</button>
  ),
}));
vi.mock('../components/WorkflowControls', () => ({ ChoiceField: () => <input /> }));
vi.mock('../components/WorkspaceQueryState', () => ({
  QueryState: ({ error, reload }: { error: string; reload: () => void }) =>
    error ? <button onClick={reload}>{error}</button> : null,
  Pagination: () => null,
}));
vi.mock('../features/tenant/billing/TenantAdjustmentPanel', () => ({
  AdjustmentEvidenceImage: () => null,
}));
vi.mock('../features/owner/OwnerFinancialActions', () => ({
  OwnerAdjustmentDecision: () => <div>Quyết định điều chỉnh</div>,
  OwnerPaymentDecision: () => <div>Đối chiếu và quyết định</div>,
}));
vi.mock('../features/workspace/useWorkspaceQuery', () => ({
  useWorkspaceQuery: (path: string | null) => {
    state.paths(path);
    const url = path ?? '';
    return {
      reload: state.reload,
      loading: false,
      stale: state.stale,
      error: url.includes('/financial-reports')
        ? state.reportError
        : url.includes('/debts/summary')
          ? state.debtError
          : '',
      data: !path
        ? null
        : url.includes('/capture/locations')
          ? []
          : url.includes('/financial-reports')
            ? {
                total: {
                  verifiedCollections: '123000',
                  outstandingNow: '30000',
                  operatingExpenses: '10000',
                  operatingProfit: '113000',
                  occupiedRooms: 1,
                  totalRooms: 2,
                  initialInvestment: '500000',
                },
                capital: { recoveryPercent: '0', unavailableReason: null },
              }
            : url.includes('/debts/summary')
              ? { overdueInvoiceCount: 2, overdueAmount: '25000' }
              : url.includes('announcements')
                ? [
                    {
                      id: 'sent',
                      title: 'Synthetic sent notice',
                      body: 'Synthetic body',
                      status: 'Sent',
                      recipientCount: 3,
                      sentAt: '2026-11-11T00:00:00Z',
                    },
                  ]
                : url.includes('invoice-adjustments')
                  ? {
                      id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
                      status: 'Pending',
                      submittedAt: '2026-11-11T00:00:00Z',
                      proposedAmount: '100000',
                      invoiceId: 'invoice',
                      currentAmount: '100000',
                      currentInvoice: { id: 'invoice', version: 1, status: 'Final', lines: [] },
                      reason: 'Synthetic request',
                      evidence: [],
                      lineSnapshot: [],
                    }
                  : {
                      status: 'PendingReview',
                      amount: '50000',
                      occurredAt: '2026-11-11T00:00:00Z',
                      bankReference: 'SYNTHETIC',
                      providerIdentity: 'SYNTHETIC',
                      transferDescription: 'Synthetic description',
                      statementReference: 'Synthetic proof',
                      verificationReason: 'Synthetic Owner check',
                    },
    };
  },
}));
import {
  OwnerAdjustmentReviewScreen,
  OwnerPaymentReviewScreen,
  OwnerAnnouncementScreen,
  OwnerFinanceScreen,
} from '../screens/OwnerDecisionScreens';
afterEach(() => {
  cleanup();
  state.stale = false;
  state.roles = ['Owner'];
  state.debtError = '';
  state.reportError = '';
  vi.clearAllMocks();
});
it('composes bank receipt monitoring with Owner decisions and a refund handoff', () => {
  render(<OwnerPaymentReviewScreen />);
  expect(screen.getByText('50.000 ₫')).toBeTruthy();
  expect(screen.getByText('Thực hiện trên Owner Web')).toBeTruthy();
  expect(screen.getByText('Đối chiếu và quyết định')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Phân bổ vào hóa đơn' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Từ chối' })).toBeNull();
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(state.request).not.toHaveBeenCalled();
});
it('composes adjustment evidence with the Owner decision form', () => {
  render(<OwnerAdjustmentReviewScreen />);
  expect(screen.getByText('Quyết định điều chỉnh')).toBeTruthy();
  expect(screen.queryByText('Thực hiện trên Owner Web')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Phê duyệt' })).toBeNull();
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(state.request).not.toHaveBeenCalled();
});
it('labels a cached adjustment snapshot as unverified until refreshed', () => {
  state.stale = true;
  render(<OwnerAdjustmentReviewScreen />);
  expect(
    screen.getByText(
      'Dữ liệu lần tải trước, chưa được xác minh lại. Hãy tải lại trước khi quyết định.',
    ),
  ).toBeTruthy();
  expect(state.request).not.toHaveBeenCalled();
});
it('keeps sent announcements visible and directs composition to Owner Web', () => {
  render(<OwnerAnnouncementScreen />);
  expect(screen.getByText('Synthetic sent notice')).toBeTruthy();
  expect(screen.getByText('Thực hiện trên Owner Web')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Gửi thông báo' })).toBeNull();
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(state.request).not.toHaveBeenCalled();
});

it('never opens Owner finance queries for Staff or Tenant', () => {
  for (const role of ['Staff', 'Tenant']) {
    state.roles = [role];
    const view = render(<OwnerFinanceScreen />);
    expect(screen.queryByText('Tài chính tháng này')).toBeNull();
    expect(state.paths.mock.calls.every(([path]) => path === null)).toBe(true);
    view.unmount();
  }
});

it('keeps known zero recovery visible and scopes valid location requests', () => {
  const locationId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  render(<OwnerFinanceScreen initialLocationId={locationId} />);
  expect(screen.getByText('Thu hồi vốn: 0%')).toBeTruthy();
  expect(state.paths).toHaveBeenCalledWith(
    expect.stringMatching(/financial-reports\?.*&locationId=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa$/),
  );
  expect(state.paths).toHaveBeenCalledWith(`/api/v1/debts/summary?locationId=${locationId}`);
});

it('hides stale or failed finance data and supports retry without fabricating zero', () => {
  state.stale = true;
  const view = render(<OwnerFinanceScreen initialLocationId="invalid" />);
  expect(screen.queryByText(/Thực thu:/)).toBeNull();
  expect(screen.queryByText(/Hóa đơn quá hạn:/)).toBeNull();
  expect(state.paths).toHaveBeenCalledWith('/api/v1/debts/summary');
  fireEvent.click(screen.getByRole('button', { name: 'Tải lại số liệu' }));
  expect(state.reload).toHaveBeenCalledTimes(2);
  state.stale = false;
  state.debtError = 'Không tải được công nợ';
  state.reportError = 'Không tải được báo cáo';
  view.rerender(<OwnerFinanceScreen />);
  expect(screen.queryByText(/Thực thu:/)).toBeNull();
  expect(screen.queryByText(/Hóa đơn quá hạn:/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: state.debtError }));
  expect(state.reload).toHaveBeenCalledTimes(3);
});
