// @vitest-environment jsdom
import React, { useEffect } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  StaffEmploymentsScreen,
  employmentImageUri,
  employmentStatus,
  type StaffEmployment,
} from '../screens/StaffEmploymentsScreen';
import { activeWorkspaceTab, canOpenScreen } from '../features/workspace/navigation';

const state = vi.hoisted(() => ({
  role: 'Staff',
  userId: 'synthetic-staff',
  request: vi.fn(),
  api: null as null | { request: ReturnType<typeof vi.fn> },
}));
vi.mock('../lib/SessionProvider', () => ({
  useSession: () => ({ session: { userId: state.userId, roles: [state.role] }, api: state.api }),
}));
vi.mock('expo-router', () => ({
  useFocusEffect: (callback: () => void | (() => void)) => useEffect(callback, [callback]),
}));
vi.mock('../features/workspace/useCachedWorkspaceQuery', () => ({
  useCachedWorkspaceQuery: () => ({}),
}));
vi.mock('../components/WorkspaceHeaderContext', () => ({
  useWorkspaceHeaderRefresh: () => false,
}));
vi.mock('../components/PrivateFileDownload', () => ({
  PrivateFileDownload: ({ path, label }: { path: string; label: string }) => (
    <button data-path={path}>{label}</button>
  ),
}));
vi.mock('react-native', () => ({
  View: ({ children }: React.PropsWithChildren) => <div>{children}</div>,
  Modal: ({ children, visible }: React.PropsWithChildren<{ visible: boolean }>) =>
    visible ? <div role="dialog">{children}</div> : null,
  ScrollView: ({ children }: React.PropsWithChildren) => <div>{children}</div>,
  Image: ({
    source,
    accessibilityLabel,
  }: {
    source: { uri: string };
    accessibilityLabel: string;
  }) => <img src={source.uri} alt={accessibilityLabel} />,
  useWindowDimensions: () => ({ width: 400, height: 800 }),
}));
vi.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: React.PropsWithChildren) => <div>{children}</div>,
}));
vi.mock('react-native-paper', () => ({
  MD3LightTheme: { colors: {} },
  configureFonts: () => ({}),
  Text: ({
    children,
    accessibilityRole,
  }: React.PropsWithChildren<{ accessibilityRole?: string }>) => (
    <span role={accessibilityRole}>{children}</span>
  ),
  Button: ({
    children,
    onPress,
    disabled,
  }: React.PropsWithChildren<{ onPress?: () => void; disabled?: boolean }>) => (
    <button disabled={disabled} onClick={onPress}>
      {children}
    </button>
  ),
  TouchableRipple: ({
    children,
    onPress,
    accessibilityLabel,
  }: React.PropsWithChildren<{ onPress: () => void; accessibilityLabel: string }>) => (
    <button onClick={onPress} aria-label={accessibilityLabel}>
      {children}
    </button>
  ),
  ActivityIndicator: () => <span>loading</span>,
}));
vi.mock('../components/WorkspaceKit', () => ({
  Box: ({ children }: React.PropsWithChildren) => <section>{children}</section>,
  Heading: ({ title }: { title: string }) => <h1>{title}</h1>,
  Pill: ({ children }: React.PropsWithChildren) => <span>{children}</span>,
  Row: ({ children }: React.PropsWithChildren) => <div>{children}</div>,
  Action: ({
    children,
    onPress,
    disabled,
  }: React.PropsWithChildren<{ onPress?: () => void; disabled?: boolean }>) => (
    <button disabled={disabled} onClick={onPress}>
      {children}
    </button>
  ),
  ui: {},
}));
const doc = {
  id: '00000000-0000-4000-8000-000000000001',
  fileName: 'hop-dong.pdf',
  contentType: 'application/pdf' as const,
  fileSize: 100,
  sortOrder: 1,
  uploadedAt: '2026-01-01T00:00:00Z',
  status: 'Active' as const,
};
const period: StaffEmployment = {
  id: '00000000-0000-4000-8000-000000000011',
  contractNumber: 'HDNV-01',
  startDate: '2020-01-01',
  endDate: '2099-12-31',
  salaryType: 'Monthly',
  baseRate: 7000000,
  status: 'Active',
  documents: [
    doc,
    {
      ...doc,
      id: '00000000-0000-4000-8000-000000000002',
      fileName: 'old-wrong.pdf',
      status: 'Archived',
    },
  ],
};
const old: StaffEmployment = {
  ...period,
  id: '00000000-0000-4000-8000-000000000012',
  contractNumber: 'HDNV-OLD',
  startDate: '2019-01-01',
  endDate: '2019-12-31',
  status: 'Ended',
  baseRate: '6000000',
  documents: [],
};
const base = '/api/v1/employment-documents/' + doc.id;
beforeEach(() => {
  state.role = 'Staff';
  state.userId = 'synthetic-staff';
  state.request.mockReset();
  state.api = { request: state.request };
  state.request.mockImplementation(async (url: string) => {
    if (url === '/api/v1/account/employments') return [period, old];
    if (url === base + '/preview') return { pageCount: 2 };
    if (url.startsWith(base + '/preview/pages/'))
      return new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    throw new Error('Unexpected request');
  });
});
afterEach(cleanup);
it('allows only Staff navigation and classifies active, future and expired periods', () => {
  expect(canOpenScreen('Staff', 'staff-employments')).toBe(true);
  expect(canOpenScreen('Tenant', 'staff-employments')).toBe(false);
  expect(canOpenScreen('Owner', 'staff-employments')).toBe(false);
  expect(activeWorkspaceTab('Staff', 'staff-employments')).toBe('profile');
  expect(employmentStatus(period, '2019-01-01')).toBe('Chưa đến hạn');
  expect(employmentStatus(period, '2100-01-01')).toBe('Đã hết hạn');
  expect(employmentStatus(old, '2019-06-01')).toBe('Đã kết thúc');
});
it('shows self contract and history, not archived documents or editing actions, and loads private PDF pages on demand', async () => {
  render(<StaffEmploymentsScreen />);
  await screen.findByText('7.000.000 đ/tháng');
  expect(screen.queryByText('old-wrong.pdf')).toBeNull();
  expect(screen.queryByText('6.000.000 đ/tháng')).toBeNull();
  expect(state.request).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'HDNV-OLD' }));
  expect(screen.getByText('6.000.000 đ/tháng')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Xem tài liệu hop-dong.pdf' }));
  await screen.findByAltText('Trang 1 hợp đồng PDF');
  expect(
    screen.getByRole('button', { name: 'Mở hoặc lưu bản gốc' }).getAttribute('data-path'),
  ).toBe(base + '/file');
  fireEvent.click(screen.getByRole('button', { name: 'Sau' }));
  await screen.findByAltText('Trang 2 hợp đồng PDF');
  expect(state.request).toHaveBeenCalledWith(
    base + '/preview/pages/2',
    expect.objectContaining({ signal: expect.anything() }),
    'bytes',
  );
  fireEvent.click(screen.getByRole('button', { name: 'Đóng' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(state.request.mock.calls.some(([url]) => url === base + '/file')).toBe(false);
});
it('does not request employment data for a Tenant and drops previous session preview', async () => {
  const { rerender } = render(<StaffEmploymentsScreen />);
  fireEvent.click(await screen.findByRole('button', { name: 'Xem tài liệu hop-dong.pdf' }));
  await screen.findByRole('dialog');
  state.role = 'Tenant';
  state.api = { request: vi.fn() };
  rerender(<StaffEmploymentsScreen />);
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(screen.queryByText('7.000.000 đ/tháng')).toBeNull();
  expect(state.api.request).not.toHaveBeenCalled();
});
it('rejects non-image bytes and supports PNG/JPEG signatures', () => {
  expect(() => employmentImageUri(new Uint8Array([60, 104, 116, 109, 108]), 'image/png')).toThrow();
  expect(employmentImageUri(new Uint8Array([255, 216, 255]), 'image/jpeg')).toBe(
    'data:image/jpeg;base64,/9j/',
  );
});
