// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { LocationAssetHandoverReport } from '../services/locationAssetHandover';

const state = vi.hoisted(() => ({
  request: vi.fn(),
  reload: vi.fn(),
  success: vi.fn(),
  report: {} as LocationAssetHandoverReport,
  userId: '',
  role: 'Owner',
  current: {} as LocationAssetHandoverReport,
  previewHash: '',
  stale: false,
}));
const taskId = '11111111-1111-4111-8111-111111111111';
const ownerId = '22222222-2222-4222-8222-222222222222';
const staffId = '33333333-3333-4333-8333-333333333333';
const locationId = '44444444-4444-4444-8444-444444444444';
const path = '/api/v1/operational-tasks/' + taskId + '/location-asset-handover';
const ink = {
  width: 320,
  height: 200,
  strokes: [
    [
      [1, 2],
      [40, 50],
      [60, 80],
    ],
  ],
};
const api = { request: state.request };
vi.mock('../lib/SessionProvider', () => ({
  useSession: () => ({ api, session: { userId: state.userId, roles: [state.role] } }),
}));
vi.mock('../features/workspace/useWorkspaceQuery', () => ({
  useWorkspaceQuery: () => ({
    data: state.report,
    error: '',
    loading: false,
    fetching: false,
    stale: state.stale,
    reload: state.reload,
  }),
}));
vi.mock('../lib/toast', () => ({ showSuccess: state.success }));
vi.mock('../features/contracts/signing/pdfPreview', () => ({
  previewPngUri: () => 'data:image/png;base64,AA==',
}));
vi.mock('../features/contracts/signing/SignaturePad', () => ({
  SignaturePad: ({
    onChange,
    disabled,
  }: {
    onChange: (value: unknown) => void;
    disabled: boolean;
  }) => (
    <button disabled={disabled} onClick={() => onChange(ink)}>
      Vẽ chữ ký
    </button>
  ),
}));
type Children = { children?: React.ReactNode };
vi.mock('react-native', () => ({
  Platform: { OS: 'web' },
  useWindowDimensions: () => ({ width: 400 }),
  View: ({ children }: Children) => <div>{children}</div>,
  ScrollView: ({ children }: Children) => <div>{children}</div>,
  Image: ({
    accessibilityLabel,
    source,
  }: {
    accessibilityLabel: string;
    source: { uri: string };
  }) => <img alt={accessibilityLabel} src={source.uri} />,
}));
vi.mock('react-native-paper', () => ({
  ActivityIndicator: () => <span>Đang tải</span>,
  Text: ({ children, accessibilityRole }: Children & { accessibilityRole?: string }) => (
    <span role={accessibilityRole}>{children}</span>
  ),
  Button: ({
    children,
    disabled,
    onPress,
  }: Children & { disabled?: boolean; onPress?: () => void }) => (
    <button disabled={disabled} onClick={onPress}>
      {children}
    </button>
  ),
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
  Box: ({ children }: Children) => <section>{children}</section>,
  Pill: ({ children }: Children) => <span>{children}</span>,
  ui: {},
}));
import { LocationAssetHandoverSigning } from '../screens/LocationAssetHandoverSigning';
const refresh = vi.fn();
const writes = () => state.request.mock.calls.filter(([, init]) => init?.method === 'POST');
beforeEach(() => {
  vi.clearAllMocks();
  state.role = 'Owner';
  state.userId = ownerId;
  state.stale = false;
  state.report = {
    taskId,
    locationId,
    assignmentId: staffId,
    staffId,
    approvedBy: ownerId,
    taskVersion: 5,
    revision: 2,
    status: 'PendingOwnerSignature',
    snapshotSha256: 'a'.repeat(64),
    pdfSha256: 'b'.repeat(64),
    totalItems: 1,
    directItems: 1,
    inheritedItems: 0,
    approvedAt: '2026-11-01T00:00:00Z',
    exceptionDecision: null,
    ownerSignature: null,
    staffSignature: null,
    canDownloadFinal: false,
  };
  state.current = state.report;
  state.previewHash = state.report.pdfSha256;
  state.request.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url === path) return state.current;
    if (url === path + '/document/preview')
      return { pageCount: 1, documentSha256: state.previewHash };
    if (url === path + '/document/pages/1') return new Uint8Array([1]);
    if (url === path + '/sign' && init?.method === 'POST')
      return {
        ...state.report,
        status: 'PendingStaffSignature',
        ownerSignature: { actorId: ownerId },
      };
    throw new Error(url);
  });
});
afterEach(cleanup);
const submit = () =>
  screen.getByRole('button', { name: 'Ký và xác nhận bàn giao' }) as HTMLButtonElement;
async function readyToSign() {
  await screen.findByRole('img', { name: 'Trang 1 của biên bản bàn giao tài sản' });
  await waitFor(() =>
    expect((screen.getByText('Vẽ chữ ký') as HTMLButtonElement).disabled).toBe(false),
  );
  fireEvent.click(screen.getByText('Vẽ chữ ký'));
  fireEvent.click(screen.getByLabelText('Tôi đã đọc PDF và đồng ý ký nhận bàn giao.'));
}
it('signs the exact approved snapshot only after PDF review, explicit consent and fresh server checks', async () => {
  render(
    <LocationAssetHandoverSigning
      taskId={taskId}
      taskStatus="PendingVerification"
      taskVersion={5}
      onTaskRefresh={refresh}
    />,
  );
  expect(submit().disabled).toBe(true);
  await readyToSign();
  expect(submit().disabled).toBe(false);
  fireEvent.click(submit());
  fireEvent.click(submit());
  await waitFor(() => expect(state.success).toHaveBeenCalledOnce());
  expect(writes()).toEqual([
    [
      path + '/sign',
      {
        method: 'POST',
        body: JSON.stringify({ revision: 2, snapshotSha256: 'a'.repeat(64), confirmed: true, ink }),
      },
    ],
  ]);
  expect(state.request.mock.calls.some(([url]) => url === path)).toBe(true);
  expect(refresh).toHaveBeenCalledOnce();
});
it('does not enable signing if PDF metadata hash differs from the approved report', async () => {
  state.previewHash = 'c'.repeat(64);
  render(
    <LocationAssetHandoverSigning
      taskId={taskId}
      taskStatus="PendingVerification"
      taskVersion={5}
      onTaskRefresh={refresh}
    />,
  );
  await screen.findByText('Tải lại bản xem trước');
  expect(submit().disabled).toBe(true);
  expect(writes()).toHaveLength(0);
});
it('rechecks the current report before posting a signature and rejects a replaced revision', async () => {
  render(
    <LocationAssetHandoverSigning
      taskId={taskId}
      taskStatus="PendingVerification"
      taskVersion={5}
      onTaskRefresh={refresh}
    />,
  );
  await readyToSign();
  state.current = { ...state.report, revision: 3, snapshotSha256: 'c'.repeat(64) };
  fireEvent.click(submit());
  await screen.findByText('Biên bản đã thay đổi. Hãy tải lại và đối chiếu trước khi ký.');
  expect(writes()).toHaveLength(0);
  expect(submit().disabled).toBe(true);
  expect(state.success).not.toHaveBeenCalled();
});
it('blocks a different Owner and a report with a stale task version', async () => {
  state.userId = staffId;
  const view = render(
    <LocationAssetHandoverSigning
      taskId={taskId}
      taskStatus="PendingVerification"
      taskVersion={5}
      onTaskRefresh={refresh}
    />,
  );
  expect(screen.queryByText('Ký và xác nhận bàn giao')).toBeNull();
  state.userId = ownerId;
  view.rerender(
    <LocationAssetHandoverSigning
      taskId={taskId}
      taskStatus="PendingVerification"
      taskVersion={6}
      onTaskRefresh={refresh}
    />,
  );
  expect(screen.queryByText('Ký và xác nhận bàn giao')).toBeNull();
  expect(writes()).toHaveLength(0);
});
