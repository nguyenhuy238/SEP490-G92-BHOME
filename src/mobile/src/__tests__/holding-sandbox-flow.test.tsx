// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  contractClient,
  type ContractRequest,
  type ContractView,
} from '../../../../packages/client-core/src/contracts';
import type { HoldingSandboxState } from '../../../../packages/client-core/src/holdingSandbox';
vi.mock('react-native', () => ({
  StyleSheet: { create: (value: unknown) => value },
  View: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Image: ({ accessibilityLabel }: { accessibilityLabel: string }) => (
    <span>{accessibilityLabel}</span>
  ),
}));
vi.mock('react-native-paper', () => ({
  Icon: () => null,
  Text: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
  Button: ({
    children,
    onPress,
    disabled,
  }: {
    children: React.ReactNode;
    onPress: () => void;
    disabled?: boolean;
  }) => (
    <button disabled={disabled} onClick={onPress}>
      {children}
    </button>
  ),
}));
vi.mock('../components/WorkspaceKit', () => ({
  ui: {},
  Box: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Heading: ({ title }: { title: string }) => <h2>{title}</h2>,
}));
vi.mock('../features/contracts/holding/HoldingProgress', () => ({
  HoldingProgress: () => <span>Tiến trình test</span>,
}));
import {
  HoldingSandboxFlow,
  useHoldingSandbox,
} from '../features/contracts/holding/HoldingSandboxFlow';
const request = vi.fn();
const api = contractClient(request as ContractRequest);
const c = {
  snapshotHash: 'snapshot',
  id: 'contract',
  roomNumber: 'TEST',
  isDevelopmentDemo: true,
  status: 'Draft',
  approvedAt: '2026-11-13T00:00:00Z',
  startDate: '2026-11-13',
  endDate: '2026-12-13',
} as ContractView;
const changed = vi.fn();
let state: HoldingSandboxState;
let ownerConfirmed = true;
function Harness({ contract = c, allowed = true }: { contract?: ContractView; allowed?: boolean }) {
  const sandbox = useHoldingSandbox(api, contract, allowed);
  return sandbox.data ? (
    <HoldingSandboxFlow
      api={api}
      contract={contract}
      sandbox={sandbox}
      onChanged={changed}
      onList={vi.fn()}
    />
  ) : (
    <span>Luồng thật</span>
  );
}
beforeEach(() => {
  vi.stubGlobal('__DEV__', true);
  vi.clearAllMocks();
  ownerConfirmed = true;
  state = {
    mode: 'Test',
    contractId: 'contract',
    ownerSimulated: false,
    tenantSimulated: false,
    canShowQr: false,
    depositVerified: false,
    required: '3000000',
    verified: '0',
    onHold: false,
    contractStatus: 'Draft',
  };
  request.mockImplementation(async (path: string, init?: RequestInit) => {
    if (path.endsWith('/internal-signing'))
      return {
        mode: 'INTERNAL_OTP_DRAWN',
        state: 'AwaitingAcceptance',
        documentHash: null,
        tenantAcceptedAt: null,
        ownerAcceptedAt: ownerConfirmed ? '2026-11-13T00:00:00Z' : null,
        invitations: [],
        tenantSimulated: state.tenantSimulated,
        canContinue: ownerConfirmed && state.tenantSimulated,
        maskedEmail: 't***@example.invalid',
      };
    if (path.endsWith('/simulation/skip-signing-preview')) {
      state.canShowQr = true;
    } else if (path.endsWith('/simulation/signatures')) {
      const { participant } = JSON.parse(init!.body as string);
      if (participant !== 'Tenant') throw { status: 403 };
      state.tenantSimulated = true;
      state.canShowQr = ownerConfirmed && state.tenantSimulated;
    } else if (path.endsWith('/transfer-instructions'))
      return {
        mode: 'Test',
        contractId: 'contract',
        availability: 'Available',
        accountHolder: 'SYNTHETIC TEST',
        accountNumber: '0000000001',
        bankIdentifier: '970422',
        outstandingAmount: '3000000',
        transferReference: 'BH12345678',
        qrImageDataUri: 'data:image/png;base64,TEST',
      };
    else if (path.endsWith('/simulation/activate')) {
      if (!state.depositVerified) throw { status: 409 };
      state.onHold = true;
      state.contractStatus = 'Active';
    }
    return structuredClone(state);
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
it('opens the QR preview through the Sandbox API without simulating a signature', async () => {
  render(<Harness contract={{ ...c, approvedAt: null }} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Bỏ qua ký: xem QR kiểm thử' }));
  await screen.findByText('QR chuyển khoản · Test Mode');
  expect(request).toHaveBeenCalledWith(
    '/api/v1/integrations/sepay/testing/holdings/contract/simulation/skip-signing-preview',
    expect.objectContaining({ method: 'POST', body: JSON.stringify({ previewOnly: true }) }),
  );
  expect(request.mock.calls.some(([path]) => path.endsWith('/simulation/signatures'))).toBe(false);
});
it('requires the signing flow before QR for a configured Holding policy', async () => {
  render(<Harness contract={{ ...c, holdingDays: 15, approvedAt: null }} />);
  await screen.findByText('Chờ hoàn tất chữ ký');
  expect(screen.queryByRole('button', { name: 'Bỏ qua ký: xem QR kiểm thử' })).toBeNull();
  expect(await screen.findByRole('button', { name: 'Mô phỏng người giữ chỗ đã ký' })).toBeTruthy();
  expect(request.mock.calls.some(([path]) => path.endsWith('/transfer-instructions'))).toBe(false);
});
it('keeps verified payment available for backend activation review without reopening an expired QR', async () => {
  state = {
    ...state,
    tenantSimulated: true,
    canShowQr: false,
    depositVerified: true,
    verified: state.required,
    contractStatus: 'PendingActivation',
  };
  render(<Harness contract={{ ...c, holdingDays: 15, status: 'PendingActivation' }} />);
  await screen.findByText('Backend đã xác minh đủ tiền cọc.');
  expect(screen.queryByText('QR chuyển khoản · Test Mode')).toBeNull();
  expect(request.mock.calls.some(([path]) => path.endsWith('/transfer-instructions'))).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Hoàn tất giữ chỗ (Test Mode)' }));
  await screen.findByText('Giữ chỗ thành công · Test Mode');
});
it('shows unavailable payment rather than requesting new signatures after signed Holding loses QR access', async () => {
  state = {
    ...state,
    tenantSimulated: true,
    canShowQr: false,
    depositVerified: false,
    contractStatus: 'PendingActivation',
  };
  render(<Harness contract={{ ...c, holdingDays: 15, status: 'PendingActivation' }} />);
  await screen.findByText('Trạng thái thanh toán');
  expect(screen.queryByText('Chờ hoàn tất chữ ký')).toBeNull();
  expect(screen.queryByText('QR chuyển khoản · Test Mode')).toBeNull();
  expect(screen.getByRole('button', { name: 'Hoàn tất giữ chỗ (Test Mode)' })).toHaveProperty(
    'disabled',
    true,
  );
  expect(request.mock.calls.some(([path]) => path.endsWith('/transfer-instructions'))).toBe(false);
});
it('allows Tenant simulation after Owner confirmation without a separate approval', async () => {
  render(<Harness contract={{ ...c, approvedAt: null }} />);
  const button = await screen.findByRole('button', { name: 'Mô phỏng người giữ chỗ đã ký' });
  await waitFor(() => expect(button).toHaveProperty('disabled', false));
  fireEvent.click(button);
  expect(request.mock.calls.some(([path]) => path.endsWith('/simulation/signatures'))).toBe(true);
});
it('reloads the contract approval and reveals Tenant signing without reopening the screen', async () => {
  let approved = false;
  const previous = request.getMockImplementation()!;
  request.mockImplementation((path, ...args) =>
    path === '/api/v1/contracts/contract'
      ? Promise.resolve({ ...c, kind: 'Holding', approvedAt: approved ? c.approvedAt : null })
      : previous(path, ...args),
  );
  render(<Harness contract={{ ...c, approvedAt: null }} />);
  const reload = await screen.findByRole('button', { name: 'Tải lại trạng thái' });
  approved = true;
  fireEvent.click(reload);
  await screen.findByText('Xác nhận ký hợp đồng');
  expect(screen.queryByText('Chờ Owner phê duyệt')).toBeNull();
  expect(request).toHaveBeenCalledWith('/api/v1/contracts/contract', expect.anything());
});
it('does not load sandbox capabilities when the mobile role excludes test tools', () => {
  render(<Harness allowed={false} />);
  expect(screen.getByText('Luồng thật')).toBeTruthy();
  expect(request).not.toHaveBeenCalled();
});
it('requires both server simulation results before QR and verified deposit before OnHold', async () => {
  render(<Harness />);
  await screen.findByText('X\u00e1c nh\u1eadn k\u00fd h\u1ee3p \u0111\u1ed3ng');
  expect(screen.queryByText('M\u00f4 ph\u1ecfng Owner \u0111\u00e3 k\u00fd')).toBeNull();
  await waitFor(() =>
    expect((screen.getByText('Mô phỏng người giữ chỗ đã ký') as HTMLButtonElement).disabled).toBe(
      false,
    ),
  );
  fireEvent.click(screen.getByText('Mô phỏng người giữ chỗ đã ký'));
  await screen.findByText('✓ Người giữ chỗ đã ký (mô phỏng)');
  expect(request.mock.calls.some(([path]) => path.endsWith('/transfer-instructions'))).toBe(false);
  fireEvent.click(screen.getByText('Tiếp tục: tạo QR'));
  await screen.findByText('QR tiền giữ chỗ Test Mode');
  expect((screen.getByText('Hoàn tất giữ chỗ (Test Mode)') as HTMLButtonElement).disabled).toBe(
    true,
  );
  expect(request.mock.calls.some(([path]) => path.endsWith('/simulation/activate'))).toBe(false);
  state.depositVerified = true;
  state.verified = '3000000';
  fireEvent.click(screen.getByText('Kiểm tra thanh toán'));
  await screen.findByText('Backend đã xác minh đủ tiền cọc.');
  fireEvent.click(screen.getByText('Hoàn tất giữ chỗ (Test Mode)'));
  await screen.findByText('Giữ chỗ thành công · Test Mode');
  expect(changed).toHaveBeenCalledTimes(3);
  expect(
    request.mock.calls.some(
      ([path]) => path.includes('/owner-confirmation') || path.includes('/signing-invitations'),
    ),
  ).toBe(false);
});
it('does not expose simulation for real contracts or production builds', () => {
  const view = render(<Harness contract={{ ...c, isDevelopmentDemo: false }} />);
  expect(request).not.toHaveBeenCalled();
  vi.stubGlobal('__DEV__', false);
  view.rerender(<Harness />);
  expect(request).not.toHaveBeenCalled();
  expect(screen.queryByText('Mô phỏng Owner đã ký')).toBeNull();
});
it('falls back to real flow when sandbox capability is unavailable', async () => {
  request.mockRejectedValue({ status: 404 });
  render(<Harness />);
  await waitFor(() => expect(request).toHaveBeenCalledOnce());
  expect(screen.getByText('Luồng thật')).toBeTruthy();
  expect(screen.queryByText('Mô phỏng Owner đã ký')).toBeNull();
});
it('does not advance when the backend rejects a simulation', async () => {
  const original = request.getMockImplementation()!;
  request.mockImplementation((path: string, init?: RequestInit) =>
    path.endsWith('/simulation/signatures')
      ? Promise.reject({ status: 409 })
      : original(path, init),
  );
  render(<Harness />);
  fireEvent.click(await screen.findByText('Mô phỏng người giữ chỗ đã ký'));
  await waitFor(() =>
    expect((screen.getByText('Mô phỏng người giữ chỗ đã ký') as HTMLButtonElement).disabled).toBe(
      false,
    ),
  );
  expect((screen.getByText('Tiếp tục: tạo QR') as HTMLButtonElement).disabled).toBe(true);
  expect(state.tenantSimulated).toBe(false);
});
it('Tenant simulation cannot enable QR until the actual Owner confirmation comes from backend', async () => {
  ownerConfirmed = false;
  render(<Harness />);
  await waitFor(() =>
    expect((screen.getByText('Mô phỏng người giữ chỗ đã ký') as HTMLButtonElement).disabled).toBe(
      false,
    ),
  );
  fireEvent.click(screen.getByText('Mô phỏng người giữ chỗ đã ký'));
  await waitFor(() => expect(state.tenantSimulated).toBe(true));
  expect((screen.getByText('Tiếp tục: tạo QR') as HTMLButtonElement).disabled).toBe(true);
  expect(
    request.mock.calls.some(
      ([path]) => path.endsWith('/transfer-instructions') || path.endsWith('/owner-confirmation'),
    ),
  ).toBe(false);
});
it('OTP verification alone remains waiting for Tenant signature', async () => {
  const original = request.getMockImplementation()!;
  request.mockImplementation((path: string, init?: RequestInit) =>
    path.endsWith('/internal-signing')
      ? Promise.resolve({
          invitations: [{ id: 'invite', status: 'OtpVerified', expiresAt: '2099-01-01' }],
          tenantAcceptedAt: null,
          ownerAcceptedAt: null,
          canContinue: false,
        })
      : original(path, init),
  );
  render(<Harness />);
  await screen.findByText('Đã xác minh OTP. Người giữ chỗ cần đọc và ký hợp đồng để hoàn tất.');
  expect((screen.getByText('Tiếp tục: tạo QR') as HTMLButtonElement).disabled).toBe(true);
});
it('sends the real invitation endpoint once and reports provider acceptance without exposing a link', async () => {
  const original = request.getMockImplementation()!;
  let sent = false;
  request.mockImplementation((path: string, init?: RequestInit) => {
    if (path.endsWith('/signing-invitations')) {
      sent = true;
      return Promise.resolve({ id: 'invite', status: 'InvitationAcceptedByProvider' });
    }
    if (path.endsWith('/internal-signing'))
      return Promise.resolve({
        invitations: sent
          ? [{ id: 'invite', status: 'InvitationAcceptedByProvider', expiresAt: '2099-01-01' }]
          : [],
        tenantAcceptedAt: null,
        ownerAcceptedAt: null,
        canContinue: false,
      });
    return original(path, init);
  });
  render(<Harness />);
  await waitFor(() =>
    expect((screen.getByText('Gửi thông báo ký hợp đồng') as HTMLButtonElement).disabled).toBe(
      false,
    ),
  );
  fireEvent.click(screen.getByText('Gửi thông báo ký hợp đồng'));
  await screen.findByText('Dịch vụ email đã tiếp nhận lời mời ký.');
  expect((screen.getByText('Gửi thông báo ký hợp đồng') as HTMLButtonElement).disabled).toBe(true);
  expect(request.mock.calls.filter(([path]) => path.endsWith('/signing-invitations'))).toHaveLength(
    1,
  );
  expect((screen.getByText('Tiếp tục: tạo QR') as HTMLButtonElement).disabled).toBe(true);
});
it('reports email delivery failure without claiming it was sent', async () => {
  const original = request.getMockImplementation()!;
  request.mockImplementation((path: string, init?: RequestInit) =>
    path.endsWith('/signing-invitations')
      ? Promise.resolve({ id: 'invite', status: 'InvitationPendingManualDelivery' })
      : original(path, init),
  );
  render(<Harness />);
  await waitFor(() =>
    expect((screen.getByText('Gửi thông báo ký hợp đồng') as HTMLButtonElement).disabled).toBe(
      false,
    ),
  );
  fireEvent.click(screen.getByText('Gửi thông báo ký hợp đồng'));
  await screen.findByText('Chưa gửi được email. Nhờ Owner kiểm tra cấu hình và lời mời trên Web.');
  expect(screen.queryByText('Dịch vụ email đã tiếp nhận lời mời ký.')).toBeNull();
});
