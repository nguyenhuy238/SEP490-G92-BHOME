import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ApiError } from '../../../../../../packages/client-core/src/api';
import HoldingSettingsPage from './HoldingSettingsPage';

const state = vi.hoisted(() => ({
  request: vi.fn(),
  client: { session: { accessToken: 'synthetic' }, clear: vi.fn(), refresh: vi.fn() },
}));
vi.mock('../../../../../../packages/client-core/src/auth', () => ({
  useAuth: () => ({ client: state.client }),
}));
vi.mock('../../../../../../packages/client-core/src/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../../packages/client-core/src/api')>()),
  createApiClient: () => state.request,
}));
vi.mock('../../../services/config', () => ({ apiBaseUrl: '', isMockMode: false }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const policy = {
  maxHoldingDays: 15,
  minDepositPercent: 20,
  dailyDepositPercent: 50,
  paymentDeadlineHours: 24,
};

it.each([undefined, null])(
  'allows creating the first policy when the API returns %s',
  async (emptySettings) => {
    let saved = false;
    state.request.mockImplementation(async (path: string, init?: RequestInit) => {
      if (path.endsWith('/defaults')) return policy;
      if (init?.method === 'PUT') {
        saved = true;
        return undefined;
      }
      if (path === '/api/v1/contracts/holding-settings')
        return saved
          ? {
              ownerUserId: 'owner',
              terms: 'Điều khoản đầu tiên',
              ...policy,
              version: 1,
              updatedAt: '2026-12-06T00:00:00Z',
              updatedByUserId: 'owner',
            }
          : emptySettings;
      return [];
    });

    render(<HoldingSettingsPage />);
    expect(screen.getByRole('link', { name: 'Tải và quản lý mẫu giữ chỗ' })).toHaveAttribute(
      'href',
      '/configuration/contract-templates?type=Holding',
    );
    expect(await screen.findByText(/Chưa có chính sách toàn cục/)).toBeVisible();
    expect(screen.getByRole('slider', { name: 'Thời gian giữ chỗ tối đa' })).toHaveValue('15');
    expect(screen.getByRole('button', { name: 'Lưu chính sách' })).toBeDisabled();
    expect(state.request.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false);

    fireEvent.input(screen.getByRole('textbox', { name: 'Điều khoản giữ chỗ' }), {
      target: { textContent: 'Điều khoản đầu tiên' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu chính sách' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Xác nhận lưu' }));
    expect(await screen.findByText('Đã lưu chính sách giữ chỗ toàn hệ thống.')).toBeVisible();
    expect(state.request).toHaveBeenCalledWith(
      '/api/v1/contracts/holding-settings',
      expect.objectContaining({
        method: 'PUT',
        body: JSON.stringify({ terms: 'Điều khoản đầu tiên', expectedVersion: 0, ...policy }),
      }),
    );
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Lưu chính sách' })).toBeDisabled(),
    );
  },
);

it('shows one global policy and simulates the authoritative formula for reference', async () => {
  state.request.mockImplementation(async (path: string) => {
    if (path === '/api/v1/contracts/holding-settings')
      return {
        ownerUserId: 'owner',
        holdingMonths: 1,
        depositRentMonths: '1',
        terms: 'Điều khoản hiện hành',
        ...policy,
        version: 2,
        updatedAt: '2026-11-25T00:00:00Z',
        updatedByUserId: 'owner',
      };
    if (path.endsWith('/defaults')) return policy;
    if (path.endsWith('/versions')) return [];
    if (path.endsWith('/simulation'))
      return {
        dailyRent: '100000',
        dailyDeposit: '50000',
        minDeposit: '600000',
        depositByDays: '750000',
        total: '750000',
        threshold: 12,
      };
    return undefined;
  });
  render(<HoldingSettingsPage />);
  expect(
    await screen.findByText(
      'Áp dụng thống nhất cho tất cả cơ sở hiện tại và cơ sở tạo mới thuộc Owner này.',
    ),
  ).toBeInTheDocument();
  expect(
    await screen.findByRole('slider', { name: 'Thời gian giữ chỗ tối đa' }),
  ).toBeInTheDocument();
  expect(await screen.findByText('Tiền cọc bắt đầu tăng từ ngày 13.')).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: /750\.000/ })).toBeInTheDocument();
  expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  expect(state.request).toHaveBeenCalledWith(
    '/api/v1/contracts/holding-settings',
    expect.anything(),
  );
  expect(state.request).toHaveBeenCalledWith(
    '/api/v1/contracts/holding-settings/simulation',
    expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ rent: '3000000', days: 15, policy }),
    }),
  );
});

it('ignores late quotes after input changes and retries a failed quote without saving settings', async () => {
  const pending: {
    rent: string;
    signal?: AbortSignal | null;
    resolve: (result: unknown) => void;
    reject: (error: Error) => void;
  }[] = [];
  const response = (total: string) => ({
    dailyRent: '100000',
    dailyDeposit: '50000',
    minDeposit: '600000',
    depositByDays: total,
    total,
    threshold: 12,
  });
  state.request.mockImplementation(async (path: string, init?: RequestInit) => {
    if (path.endsWith('/defaults')) return policy;
    if (path.endsWith('/simulation')) {
      const { rent } = JSON.parse(String(init?.body));
      return new Promise((resolve, reject) =>
        pending.push({ rent, signal: init?.signal, resolve, reject }),
      );
    }
    if (path === '/api/v1/contracts/holding-settings')
      return { ownerUserId: 'owner', terms: 'Điều khoản', ...policy, version: 2 };
    return [];
  });
  render(<HoldingSettingsPage />);
  const rent = await screen.findByRole('textbox', { name: 'Giá thuê tháng tham khảo (VNĐ)' });
  expect(rent).toHaveValue('3.000.000');
  await waitFor(() => expect(pending).toHaveLength(1));
  fireEvent.change(rent, { target: { value: '4.000.000' } });
  expect(rent).toHaveValue('4.000.000');
  expect(pending[0].signal?.aborted).toBe(true);
  await waitFor(() => expect(pending).toHaveLength(2));
  expect(pending[1].rent).toBe('4000000');
  await act(async () => pending[1].resolve(response('980000')));
  expect(await screen.findByRole('heading', { name: /980\.000/ })).toBeVisible();
  await act(async () => pending[0].resolve(response('750000')));
  expect(screen.queryByRole('heading', { name: /750\.000/ })).not.toBeInTheDocument();
  fireEvent.change(rent, { target: { value: '5000000' } });
  expect(screen.queryByRole('heading', { name: /980\.000/ })).not.toBeInTheDocument();
  await waitFor(() => expect(pending).toHaveLength(3));
  await act(async () => pending[2].reject(new Error('Network unavailable')));
  fireEvent.click(await screen.findByRole('button', { name: 'Thử lại' }));
  await waitFor(() => expect(pending).toHaveLength(4));
  expect(pending[3].rent).toBe('5000000');
  await act(async () => pending[3].resolve(response('1250000')));
  expect(await screen.findByRole('heading', { name: /1\.250\.000/ })).toBeVisible();
  expect(state.request.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false);
});

it('requires confirmation and saves all four policy fields to the global endpoint', async () => {
  const current = {
    ownerUserId: 'owner',
    holdingMonths: 1,
    depositRentMonths: '1',
    terms: 'Điều khoản cũ',
    ...policy,
    version: 2,
    updatedAt: '2026-11-25T00:00:00Z',
    updatedByUserId: 'owner',
  };
  const next = { ...current, terms: 'Điều khoản mới', paymentDeadlineHours: 48, version: 3 };
  let saved = false;
  state.request.mockImplementation(async (path: string, init?: RequestInit) => {
    if (path === '/api/v1/contracts/holding-settings' && init?.method === 'PUT') {
      saved = true;
      return undefined;
    }
    if (path === '/api/v1/contracts/holding-settings') return saved ? next : current;
    if (path.endsWith('/defaults')) return policy;
    if (path.endsWith('/versions')) return [next, current];
    return undefined;
  });
  render(<HoldingSettingsPage />);
  const field = await screen.findByRole('textbox', { name: 'Điều khoản giữ chỗ' });
  fireEvent.input(field, { target: { textContent: 'Điều khoản mới' } });
  fireEvent.change(await screen.findByRole('spinbutton', { name: 'Hạn thanh toán (giờ)' }), {
    target: { value: '48' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Lưu chính sách' }));
  expect(await screen.findByRole('dialog')).toHaveTextContent(
    'Hợp đồng và cấu hình lịch sử hiện có được giữ nguyên.',
  );
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận lưu' }));
  await waitFor(() =>
    expect(state.request).toHaveBeenCalledWith(
      '/api/v1/contracts/holding-settings',
      expect.objectContaining({
        method: 'PUT',
        body: JSON.stringify({
          terms: 'Điều khoản mới',
          expectedVersion: 2,
          ...policy,
          paymentDeadlineHours: 48,
        }),
      }),
    ),
  );
  expect(await screen.findByText('Đã lưu chính sách giữ chỗ toàn hệ thống.')).toBeInTheDocument();
});

it('keeps the legacy policy until explicit save, rejects invalid inputs and reloads after a conflict', async () => {
  const legacy = {
    ownerUserId: 'owner',
    holdingMonths: 1,
    depositRentMonths: '1',
    terms: 'Điều khoản cũ',
    isLegacyPolicy: true,
    version: 2,
    updatedAt: '2026-11-25T00:00:00Z',
    updatedByUserId: 'owner',
  };
  let conflicted = false;
  state.request.mockImplementation(async (path: string, init?: RequestInit) => {
    if (init?.method === 'PUT') {
      conflicted = true;
      throw new ApiError(409, { code: 'holding_settings_changed_reload' });
    }
    if (path.endsWith('/defaults')) return policy;
    if (path === '/api/v1/contracts/holding-settings')
      return conflicted
        ? { ...legacy, ...policy, isLegacyPolicy: false, terms: 'Phiên bản mới', version: 3 }
        : legacy;
    return [];
  });
  render(<HoldingSettingsPage />);
  expect(await screen.findByText(/Chính sách hiện tại vẫn giữ một tháng/)).toBeVisible();
  expect(state.request.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false);
  const hours = screen.getByRole('spinbutton', { name: 'Hạn thanh toán (giờ)' });
  fireEvent.change(hours, { target: { value: '0' } });
  expect(screen.getByRole('button', { name: 'Lưu chính sách' })).toBeDisabled();
  fireEvent.change(hours, { target: { value: '24' } });
  fireEvent.click(screen.getByRole('button', { name: 'Lưu chính sách' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Xác nhận lưu' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Tải lại chính sách' }));
  await waitFor(() =>
    expect(screen.getByRole('textbox', { name: 'Điều khoản giữ chỗ' })).toHaveTextContent(
      'Phiên bản mới',
    ),
  );
  expect(state.request.mock.calls.filter(([, init]) => init?.method === 'PUT')).toHaveLength(1);
  expect(screen.getByRole('button', { name: 'Lưu chính sách' })).toBeDisabled();
});
