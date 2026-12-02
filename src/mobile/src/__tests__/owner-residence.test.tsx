// @vitest-environment jsdom
import React, { useEffect } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { ResidenceTask } from '../../../../packages/client-core/src/residence';
const state = vi.hoisted(() => ({
  role: 'Owner',
  params: {} as Record<string, string>,
  request: vi.fn(),
  invalidate: vi.fn(),
  go: vi.fn(),
  task: {} as ResidenceTask,
  photo: true,
  paths: [] as string[],
}));
const contractId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  residentId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const api = { request: state.request, queryCache: { invalidate: state.invalidate } };
vi.mock('../lib/SessionProvider', () => ({
  useSession: () => ({ api, session: { roles: [state.role], userId: 'synthetic-owner' } }),
}));
vi.mock('expo-router', () => ({
  useLocalSearchParams: () => state.params,
  useFocusEffect: (callback: () => void) => useEffect(callback, [callback]),
}));
vi.mock('../features/workspace/WorkspaceProvider', () => ({
  useWorkspace: () => ({ go: state.go }),
}));
vi.mock('react-native', () => ({
  Platform: { OS: 'web' },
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
  Checkbox: {
    Item: ({
      label,
      status,
      onPress,
      disabled,
    }: {
      label: string;
      status: string;
      onPress: () => void;
      disabled: boolean;
    }) => (
      <input
        aria-label={label}
        type="checkbox"
        checked={status === 'checked'}
        disabled={disabled}
        onChange={onPress}
      />
    ),
  },
}));
vi.mock('../components/WorkspaceKit', () => ({
  ui: {},
  Box: ({ children }: { children: React.ReactNode }) => <section>{children}</section>,
  Pill: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
  Heading: ({ title }: { title: string }) => <h2>{title}</h2>,
  Action: ({
    children,
    onPress,
    disabled,
  }: {
    children: React.ReactNode;
    onPress: () => void;
    disabled: boolean;
  }) => (
    <button onClick={onPress} disabled={disabled}>
      {children}
    </button>
  ),
}));
vi.mock('../components/WorkflowControls', () => ({
  Input: ({
    label,
    value,
    onChange,
  }: {
    label: string;
    value: string;
    onChange: (v: string) => void;
  }) => <input aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} />,
  ChoiceField: () => null,
}));
vi.mock('../components/WorkspaceQueryState', () => ({
  Pagination: () => null,
  QueryState: ({ error, reload }: { error: string; reload: () => void }) => (
    <>
      <div>{error}</div>
      <button onClick={reload}>Tải lại</button>
    </>
  ),
}));
vi.mock('../features/workspace/useWorkspaceQuery', () => ({
  useWorkspaceQuery: (path: string | null) => {
    if (path) state.paths.push(path);
    return {
      data: path?.includes('/residents/')
        ? { tenancies: [{ contractId, status: 'Active', residenceFrom: '2026-11-01' }] }
        : { items: [state.task], totalCount: 1 },
      loading: false,
      error: '',
      reload: vi.fn(),
    };
  },
}));
import { beforeEach } from 'vitest';
import { OwnerResidenceScreen } from '../screens/OwnerResidenceScreen';
beforeEach(() => {
  state.role = 'Owner';
  state.params = { contractId, residentId };
  state.paths = [];
  state.photo = true;
  state.task = {
    contractId,
    residentId,
    roomNumber: '101',
    residentLabel: 'Người ở tổng hợp',
    residenceFrom: '2026-11-01',
    status: 'Completed',
    hasEvidence: true,
    ownerConfirmed: false,
    resultAt: '2026-11-13T00:00:00Z',
    history: [],
  } as unknown as ResidenceTask;
  state.request.mockImplementation(async (path: string, init?: RequestInit) => {
    if (path.endsWith('/evidence?variant=preview')) {
      if (!state.photo) throw { status: 404 };
      return new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    }
    if (init?.method === 'POST') {
      state.task = { ...state.task, ownerConfirmed: true };
      return state.task;
    }
    return state.task;
  });
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
it('requires a reviewed private result before confirmation and reloads authoritative status', async () => {
  const revoke = vi.spyOn(URL, 'revokeObjectURL');
  const view = render(<OwnerResidenceScreen />);
  const uri = (await screen.findByRole('img', { name: 'Minh chứng kết quả tạm trú' })).getAttribute(
    'src',
  );
  expect(uri).toMatch(/^blob:/);
  expect(state.request).toHaveBeenCalledWith(
    `/api/v1/residence-tasks/${contractId}/${residentId}/evidence?variant=preview`,
    expect.objectContaining({ signal: expect.any(AbortSignal) }),
    'bytes',
  );
  fireEvent.change(screen.getByLabelText('Ghi chú xác nhận'), {
    target: { value: 'Đã đối chiếu kết quả' },
  });
  fireEvent.click(screen.getByLabelText('Tôi đã kiểm tra kết quả và minh chứng'));
  const button = screen.getByText('Xác nhận kết quả trong BHOME');
  fireEvent.click(button);
  fireEvent.click(button);
  await screen.findByText('Owner đã xác nhận');
  const posts = state.request.mock.calls.filter(([, init]) => init?.method === 'POST');
  expect(posts).toHaveLength(1);
  expect(posts[0]![0]).toBe(
    `/api/v1/residence-tasks/${contractId}/${residentId}/owner-confirmation`,
  );
  expect(JSON.parse(posts[0]![1].body)).toEqual({ note: 'Đã đối chiếu kết quả' });
  expect(state.invalidate).toHaveBeenCalledWith(['contracts', 'notifications']);
  expect(
    state.request.mock.calls.filter(
      ([path]) => path === `/api/v1/residence-tasks/${contractId}/${residentId}`,
    ).length,
  ).toBeGreaterThanOrEqual(2);
  view.unmount();
  expect(revoke).toHaveBeenCalledWith(uri);
  revoke.mockRestore();
});
it('resolves a Resident notification through scoped tenancy metadata instead of the first list page', async () => {
  state.params = { residentId };
  render(<OwnerResidenceScreen />);
  await screen.findByRole('img');
  expect(state.paths).toContain(`/api/v1/residents/${residentId}`);
  expect(state.paths.some((path) => path.includes('residence-tasks?'))).toBe(false);
});
it('blocks confirmation if evidence cannot be loaded and offers no government submission action', async () => {
  state.photo = false;
  render(<OwnerResidenceScreen />);
  await screen.findByText('Không tìm thấy hồ sơ hoặc ảnh trong phạm vi tài khoản của bạn.');
  expect((screen.getByText('Xác nhận kết quả trong BHOME') as HTMLButtonElement).disabled).toBe(
    true,
  );
  expect(screen.queryByText('Nộp VNeID')).toBeNull();
});
it('does not read residence data as Staff and rejects malformed route references', async () => {
  state.role = 'Staff';
  const view = render(<OwnerResidenceScreen />);
  expect(state.request).not.toHaveBeenCalled();
  view.unmount();
  state.role = 'Owner';
  state.params = { residentId: '../private' };
  render(<OwnerResidenceScreen />);
  await waitFor(() => expect(screen.getByText('Tham chiếu hồ sơ không hợp lệ.')).toBeTruthy());
  expect(state.request).not.toHaveBeenCalled();
});

it('keeps the dashboard-selected location on the residence list', () => {
  const locationId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  state.params = { locationId };
  render(<OwnerResidenceScreen />);
  expect(state.paths).toContain(
    '/api/v1/residence-tasks?page=1&pageSize=20&status=Completed&locationId=' + locationId,
  );
});

it('updates the existing residence tracking settings with the current reference and exact date, not government registration', async () => {
  state.task = {
    ...state.task,
    reference: 'residence-reference',
    residenceFrom: '2026-11-01',
    registrationRequired: true,
  };
  render(<OwnerResidenceScreen />);
  fireEvent.click(await screen.findByText('Cập nhật diện đăng ký và thời hạn'));
  fireEvent.change(screen.getByLabelText('Ngày hết hạn tạm trú (dd/MM/yyyy)'), {
    target: { value: '31/10/2026' },
  });
  fireEvent.change(screen.getByLabelText('Lý do cập nhật'), {
    target: { value: 'Đối chiếu hồ sơ' },
  });
  fireEvent.click(screen.getByText('Lưu theo dõi'));
  await screen.findByText('Ngày hết hạn không được trước ngày bắt đầu cư trú.');
  expect(state.request.mock.calls.filter(([, init]) => init?.method === 'PUT')).toHaveLength(0);
  fireEvent.change(screen.getByLabelText('Ngày hết hạn tạm trú (dd/MM/yyyy)'), {
    target: { value: '01/12/2027' },
  });
  fireEvent.click(screen.getByText('Lưu theo dõi'));
  await waitFor(() =>
    expect(state.request.mock.calls.filter(([, init]) => init?.method === 'PUT')).toHaveLength(1),
  );
  const write = state.request.mock.calls.find(([, init]) => init?.method === 'PUT')!;
  expect(write[0]).toBe(
    '/api/v1/residence-tasks/' + contractId + '/' + residentId + '/tracking-settings',
  );
  expect(JSON.parse(write[1].body)).toEqual({
    registrationRequired: true,
    registrationExpiresOn: '2027-12-01',
    expectedReference: 'residence-reference',
    reason: 'Đối chiếu hồ sơ',
  });
});

it('records accommodation confirmation with the supplied optional deadline and current reference', async () => {
  state.task = {
    ...state.task,
    reference: 'residence-reference',
    trackingActive: true,
    accommodationConfirmed: false,
  };
  render(<OwnerResidenceScreen />);
  fireEvent.change(await screen.findByLabelText('Ghi chú xác nhận chỗ ở trên kênh chính thức'), {
    target: { value: 'Đã xác nhận trên kênh chính thức' },
  });
  fireEvent.change(screen.getByLabelText('Hạn đăng ký nếu đã xác định (dd/MM/yyyy)'), {
    target: { value: '01/12/2027' },
  });
  fireEvent.click(screen.getByText('Ghi nhận xác nhận chỗ ở'));
  await waitFor(() =>
    expect(state.request.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1),
  );
  const write = state.request.mock.calls.find(([, init]) => init?.method === 'POST')!;
  expect(write[0]).toBe(
    '/api/v1/residence-tasks/' + contractId + '/' + residentId + '/accommodation-confirmation',
  );
  expect(JSON.parse(write[1].body)).toEqual({
    note: 'Đã xác nhận trên kênh chính thức',
    expectedReference: 'residence-reference',
    registrationDeadline: '2027-12-01',
  });
});
