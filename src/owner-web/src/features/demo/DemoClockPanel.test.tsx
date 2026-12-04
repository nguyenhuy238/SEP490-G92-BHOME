import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import { DemoClockWorkspace } from './DemoClockPanel';
import { ApiError } from '../../../../../packages/client-core/src/api';
import {
  getDemoClockState,
  setDemoBusinessDate,
} from '../../../../../packages/client-core/src/demoClock';

const mocks = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('../meters/useMeterApi', () => ({ useMeterApi: () => ({ request: mocks.request }) }));
vi.mock('../../../../../packages/client-core/src/auth', () => ({
  useAuth: () => ({ session: { userId: 'test-owner' } }),
}));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.unstubAllEnvs();
  setDemoBusinessDate(null);
});

function mount(
  environment = 'Staging',
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
) {
  vi.stubEnv('VITE_DEPLOYMENT_ENVIRONMENT', environment);
  return render(
    <QueryClientProvider client={client}>
      <DemoClockWorkspace>
        <div>Workspace content</div>
      </DemoClockWorkspace>
    </QueryClientProvider>,
  );
}

const clock = { enabled: true, simulated: false, businessDate: '2026-11-24', version: 0 };

it('allows an ordinary Staging workspace to render when the optional endpoint is absent', async () => {
  mocks.request.mockRejectedValue(new ApiError(404));
  mount();
  expect(await screen.findByText('Workspace content')).toBeInTheDocument();
  expect(screen.queryByText(/Demo Clock/)).not.toBeInTheDocument();
  expect(getDemoClockState()).toBeNull();
});

it('preserves the mounted workspace across a clock outage and recovery at the same date', async () => {
  mocks.request.mockResolvedValueOnce(clock).mockRejectedValueOnce(new ApiError(503));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  mount('Staging', client);
  await screen.findByText('Demo Clock · 24/11/2026');
  fireEvent.click(screen.getByRole('button', { name: 'Mở Demo Clock' }));
  const content = screen.getByText('Workspace content');
  await act(() => client.refetchQueries({ queryKey: ['demo-clock', 'test-owner'] }));
  await screen.findByText(/Thời gian nghiệp vụ · Mất kết nối/);
  expect(screen.getByText('Workspace content')).toBe(content);
  mocks.request.mockResolvedValue(clock);
  await act(() => client.refetchQueries({ queryKey: ['demo-clock', 'test-owner'] }));
  expect(screen.getByText('Workspace content')).toBe(content);
});

it('preserves the mounted workspace when an absent optional clock returns a temporary failure', async () => {
  mocks.request.mockRejectedValueOnce(new ApiError(404)).mockRejectedValueOnce(new ApiError(503));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  mount('Staging', client);
  await waitFor(() => expect(screen.queryByText(/Demo Clock/)).not.toBeInTheDocument());
  const content = screen.getByText('Workspace content');
  await act(() => client.refetchQueries({ queryKey: ['demo-clock', 'test-owner'] }));
  await screen.findByRole('button', { name: 'Mở Demo Clock' });
  expect(screen.getByText('Workspace content')).toBe(content);
  mocks.request.mockRejectedValue(new ApiError(404));
  await act(() => client.refetchQueries({ queryKey: ['demo-clock', 'test-owner'] }));
  await waitFor(() => expect(screen.queryByText(/Demo Clock/)).not.toBeInTheDocument());
  expect(screen.getByText('Workspace content')).toBe(content);
});

it('still resets the workspace when a new business date is applied', async () => {
  mocks.request.mockResolvedValue(clock);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  mount('Staging', client);
  await screen.findByText('Demo Clock · 24/11/2026');
  const content = screen.getByText('Workspace content');
  mocks.request.mockResolvedValue({ ...clock, businessDate: '2026-11-25', version: 1 });
  await act(() => client.refetchQueries({ queryKey: ['demo-clock', 'test-owner'] }));
  await screen.findByText('Demo Clock · 25/11/2026');
  expect(screen.getByText('Workspace content')).not.toBe(content);
});

it('shows the shared date but hides mutating controls from other Owners', async () => {
  mocks.request.mockResolvedValue({ ...clock, canChange: false });
  mount();
  expect(await screen.findByText('Workspace content')).toBeInTheDocument();
  expect(screen.getByText('Demo Clock · 24/11/2026')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Mở Demo Clock' }));
  expect(screen.getByText(/Chỉ xem/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Áp dụng' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Giờ thực' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Tạo HĐ test' })).not.toBeInTheDocument();
});

it('uses the versioned API for the designated Owner and displays a shared Staging warning', async () => {
  mocks.request.mockResolvedValueOnce({ ...clock, canChange: true }).mockResolvedValueOnce({
    ...clock,
    canChange: true,
    simulated: true,
    businessDate: '2026-11-25',
    version: 1,
  });
  mount();
  await screen.findByText('Workspace content');
  fireEvent.click(screen.getByRole('button', { name: 'Mở Demo Clock' }));
  expect(screen.getByText(/Đổi thời gian sẽ áp dụng cho toàn bộ Staging/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '+1 ngày' }));
  await waitFor(() =>
    expect(mocks.request).toHaveBeenCalledWith('/api/v1/demo-clock', {
      method: 'PUT',
      body: JSON.stringify({
        businessDate: null,
        businessDateTime: '2026-11-25T00:00:00+07:00',
        expectedVersion: 0,
      }),
    }),
  );
  expect(await screen.findByText('Demo Clock · 25/11/2026')).toBeInTheDocument();
  expect(getDemoClockState()?.version).toBe(1);
});

it('provides date controls in the Production academic portal', async () => {
  mocks.request.mockResolvedValue({ ...clock, canChange: true });
  mount('Production');
  await screen.findByText('Workspace content');
  fireEvent.click(screen.getByRole('button', { name: 'Mở Demo Clock' }));
  expect(screen.getByText(/Đổi thời gian sẽ áp dụng cho toàn bộ Production/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Áp dụng' })).toBeEnabled();
});

it('keeps the page mounted while expanding and minimizing the floating controls', async () => {
  mocks.request.mockResolvedValue({ ...clock, canChange: true });
  mount();
  const content = await screen.findByText('Workspace content');
  expect(screen.queryByRole('region', { name: 'Điều khiển Demo Clock' })).not.toBeInTheDocument();
  const toggle = screen.getByRole('button', { name: 'Mở Demo Clock' });
  expect(toggle).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(toggle);
  const panel = screen.getByRole('region', { name: 'Điều khiển Demo Clock' });
  expect(panel).toBeInTheDocument();
  expect(screen.getByText('Workspace content')).toBe(content);
  expect(toggle).toHaveAttribute('aria-expanded', 'true');
  fireEvent.keyDown(panel, { key: 'Escape' });
  expect(screen.queryByRole('region', { name: 'Điều khiển Demo Clock' })).not.toBeInTheDocument();
  expect(screen.getByText('Workspace content')).toBe(content);
  expect(toggle).toHaveFocus();
  expect(mocks.request).toHaveBeenCalledTimes(1);
});

it('does not expose the retired quick contract generator', async () => {
  mocks.request.mockResolvedValue({ ...clock, canChange: true });
  mount('Production');
  fireEvent.click(await screen.findByRole('button', { name: 'Mở Demo Clock' }));
  expect(screen.getByRole('region', { name: 'Điều khiển Demo Clock' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Tạo HĐ test' })).not.toBeInTheDocument();
  expect(mocks.request).toHaveBeenCalledTimes(1);
});

it('drags the floating clock within the viewport without opening it and still opens on click', async () => {
  mocks.request.mockResolvedValue({ ...clock, canChange: true });
  mount();
  await screen.findByText('Workspace content');
  const toggle = screen.getByRole('button', { name: 'Mở Demo Clock' });
  const floating = toggle.parentElement!.parentElement!;
  vi.spyOn(floating, 'getBoundingClientRect').mockReturnValue({
    x: 700,
    y: 700,
    left: 700,
    top: 700,
    right: 1000,
    bottom: 744,
    width: 300,
    height: 44,
    toJSON: () => ({}),
  });
  const pointer = (type: string, x: number, y: number) => {
    const event = new MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y });
    Object.defineProperty(event, 'pointerId', { value: 1 });
    fireEvent(toggle, event);
  };
  pointer('pointerdown', 850, 720);
  pointer('pointermove', 650, 520);
  pointer('pointerup', 650, 520);
  fireEvent.click(toggle, { detail: 1 });
  expect(getComputedStyle(floating).right).toBe(window.innerWidth - 1000 + 200 + 'px');
  expect(getComputedStyle(floating).bottom).toBe(window.innerHeight - 744 + 200 + 'px');
  expect(toggle).toHaveAttribute('aria-expanded', 'false');
  pointer('pointerdown', 650, 520);
  pointer('pointerup', 650, 520);
  fireEvent.click(toggle, { detail: 1 });
  expect(screen.getByRole('region', { name: 'Điều khiển Demo Clock' })).toBeInTheDocument();
});
it('displays the real and business times and applies an exact time without an automation switch', async () => {
  const original = {
    ...clock,
    canChange: true,
    businessTime: '2026-11-24T21:10:00+07:00',
    realTime: '2026-11-24T21:10:00+07:00',
  };
  mocks.request.mockResolvedValueOnce(original).mockResolvedValue({
    ...original,
    simulated: true,
    businessDate: '2026-12-25',
    businessTime: '2026-12-25T23:59:58+07:00',
    version: 1,
  });
  mount();
  await screen.findByText('Workspace content');
  fireEvent.click(screen.getByRole('button', { name: 'Mở Demo Clock' }));
  expect(screen.getByText(/Giờ máy chủ: 24\/11\/2026 21:10:/)).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Ngày giờ demo'), {
    target: { value: '2026-12-25T23:59:58' },
  });
  expect(
    screen.queryByRole('checkbox', { name: 'Chạy tự động điện nước & hóa đơn' }),
  ).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Áp dụng' }));
  await waitFor(() =>
    expect(mocks.request).toHaveBeenCalledWith('/api/v1/demo-clock', {
      method: 'PUT',
      body: JSON.stringify({
        businessDate: null,
        businessDateTime: '2026-12-25T23:59:58+07:00',
        expectedVersion: 0,
      }),
    }),
  );
  expect(await screen.findByText(/Demo Clock · 25\/12\/2026/)).toBeInTheDocument();
});
