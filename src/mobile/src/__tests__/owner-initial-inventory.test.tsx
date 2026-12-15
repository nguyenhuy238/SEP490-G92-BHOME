// @vitest-environment jsdom
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type {
  CommonAssetInventoryReview,
  RoomInventoryReviewRow,
  RoomInventoryReviewItem,
} from '../../../../packages/client-core/src/propertySetup';
const state = vi.hoisted(() => ({
  role: 'Owner',
  preview: false,
  paths: [] as (string | null)[],
  common: null as CommonAssetInventoryReview | null,
  request: vi.fn(),
  reload: vi.fn(),
  rooms: [] as RoomInventoryReviewRow[],
  preparation: {
    stateToken: 'empty-token',
    state: 'NotChecked',
    noAssetsConfirmed: false,
    groups: [] as unknown[],
  },
}));
const api = { request: state.request };
vi.mock('../lib/SessionProvider', () => ({
  useSession: () => ({ api, session: { userId: 'owner', roles: [state.role] } }),
}));
vi.mock('../features/workspace/WorkspaceProvider', () => ({
  useWorkspace: () => ({ role: state.role, preview: state.preview }),
}));
vi.mock('../features/workspace/useWorkspaceQuery', () => ({
  useWorkspaceQuery: (path: string | null) => {
    state.paths.push(path);
    return {
      data: path?.endsWith('/handover-preparation')
        ? state.preparation
        : path?.endsWith('/room-inventory-review')
          ? { rooms: state.rooms }
          : path?.endsWith('/common-asset-inventory-review')
            ? state.common
            : null,
      fetching: false,
      error: '',
      reload: state.reload,
    };
  },
}));
vi.mock('../components/WorkspaceQueryState', () => ({ QueryState: () => null }));
vi.mock('../components/CameraCapture', () => ({ CameraCapture: () => null }));
vi.mock('../lib/usePrivatePhoto', () => ({ usePrivatePhoto: () => ({ uri: '', loading: false }) }));
vi.mock('react-native', () => ({ Platform: { OS: 'web' }, Image: () => null }));
vi.mock('react-native-paper', () => ({
  Text: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
  TextInput: () => null,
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
        type="checkbox"
        aria-label={label}
        checked={status === 'checked'}
        onChange={onPress}
        disabled={disabled}
      />
    ),
  },
}));
vi.mock('../components/WorkspaceKit', () => ({
  ui: {},
  Heading: ({ title }: { title: string }) => <h2>{title}</h2>,
  Box: ({ children }: { children: React.ReactNode }) => <section>{children}</section>,
  Pill: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
  Action: ({
    children,
    onPress,
    disabled,
  }: {
    children: React.ReactNode;
    onPress: () => void;
    disabled: boolean;
  }) => (
    <button disabled={disabled} onClick={onPress}>
      {children}
    </button>
  ),
}));
vi.mock('../components/WorkflowControls', () => ({
  ChoiceField: ({
    label,
    value,
    options,
    onChange,
  }: {
    label: string;
    value: string;
    options: { id: string; label: string }[];
    onChange: (value: string) => void;
  }) => (
    <select aria-label={label} value={value} onChange={(event) => onChange(event.target.value)}>
      {options.map((option) => (
        <option key={option.id} value={option.id}>
          {option.label}
        </option>
      ))}
    </select>
  ),
  Input: ({
    label,
    value,
    onChange,
  }: {
    label: string;
    value: string;
    onChange: (v: string) => void;
  }) => <input aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} />,
}));
import {
  OwnerInitialInventoryScreen,
  emptyRoomEligible,
  initialInventoryCost,
  roomNeedsAttestation,
  roomConfirmation,
} from '../screens/OwnerInitialInventoryScreen';
const location = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const item: RoomInventoryReviewItem = {
  id: 'item',
  name: 'Bed',
  category: 'Furniture',
  quantity: 1,
  unit: null,
  checked: true,
  evidence: [],
  referenceUnitCost: '1000.0000',
};
const room = (patch: Partial<RoomInventoryReviewRow> = {}): RoomInventoryReviewRow => ({
  roomId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  roomNumber: '101',
  desiredId: 'desired',
  desiredVersion: 1,
  stateToken: 'review-token',
  items: [item],
  state: 'Matched',
  checkedCount: 1,
  totalCount: 1,
  unlinkedAssetCount: 0,
  blockedReason: null,
  ownerInventoryConfirmed: false,
  ...patch,
});
afterEach(() => {
  cleanup();
  state.role = 'Owner';
  state.preview = false;
  state.paths = [];
  state.common = null;
  state.rooms = [];
  state.request.mockReset();
  state.reload.mockClear();
});
it('normalizes whole decimal VND without rounding fractional reference prices or losing zero', () => {
  expect(initialInventoryCost(item)).toBe('1000');
  expect(initialInventoryCost({ ...item, acquisitionUnitCost: '0.00' })).toBe('0');
  expect(initialInventoryCost({ ...item, referenceUnitCost: '1000.25' })).toBe('');
  expect(initialInventoryCost({ ...item, referenceUnitCost: '100000000000000' })).toBe('');
});
it('requires an explicit Owner attestation even when Staff has matched inventory', () => {
  expect(roomNeedsAttestation(room())).toBe(true);
  expect(roomNeedsAttestation(room({ ownerInventoryConfirmed: true }))).toBe(false);
  expect(
    roomNeedsAttestation(
      room({
        ownerInventoryConfirmed: undefined,
        state: 'Checked' as RoomInventoryReviewRow['state'],
      }),
    ),
  ).toBe(false);
});
it('blocks empty confirmation for unlinked assets and invalid configuration', () => {
  const empty = room({ items: [], state: 'NotChecked', blockedReason: 'no_asset_requirements' });
  expect(emptyRoomEligible(empty)).toBe(true);
  expect(emptyRoomEligible({ ...empty, unlinkedAssetCount: 1 })).toBe(false);
  expect(emptyRoomEligible({ ...empty, blockedReason: 'desired_inventory_required' })).toBe(false);
});
it('uses exact room snapshot and strips evidence and costs from unchecked and bulk rows', () => {
  const review = {
    requestId: 'req',
    rooms: [room()],
    common: null,
    bulk: false,
    attested: true,
    drafts: [
      {
        key: room().roomId + ':item',
        itemId: 'item',
        name: 'Bed',
        quantity: 1,
        checked: false,
        evidenceIds: ['photo'],
        cost: '1000',
        blocked: false,
      },
    ],
  };
  expect(roomConfirmation(review).rooms[0]).toEqual({
    roomId: room().roomId,
    desiredId: 'desired',
    desiredVersion: 1,
    stateToken: 'review-token',
    items: [{ itemId: 'item', checked: false, evidenceIds: [], unitCost: null }],
  });
  expect(roomConfirmation({ ...review, bulk: true }).rooms[0]?.items).toEqual([
    { itemId: 'item', checked: true, evidenceIds: [], unitCost: '1000' },
  ]);
});
it('blocks save after snapshot version changes and hides Owner controls for Staff', () => {
  state.rooms = [room()];
  const { rerender } = render(<OwnerInitialInventoryScreen initialLocationId={location} />);
  fireEvent.click(screen.getByText('Kiểm kê phòng'));
  fireEvent.click(screen.getByLabelText('Tôi đã kiểm tra thực tế và xác nhận các tài sản đã chọn'));
  expect((screen.getByText('Lưu xác nhận kiểm kê') as HTMLButtonElement).disabled).toBe(false);
  state.rooms = [room({ desiredVersion: 2 })];
  rerender(<OwnerInitialInventoryScreen initialLocationId={location} />);
  expect((screen.getByText('Lưu xác nhận kiểm kê') as HTMLButtonElement).disabled).toBe(true);
  state.role = 'Staff';
  rerender(<OwnerInitialInventoryScreen initialLocationId={location} />);
  expect(screen.queryByText('Lưu xác nhận kiểm kê')).toBeNull();
  expect(state.request).not.toHaveBeenCalled();
});
it('invalidates empty-room consent when the preparation token changes', async () => {
  state.rooms = [room({ items: [], state: 'NotChecked', blockedReason: 'no_asset_requirements' })];
  const { rerender } = render(<OwnerInitialInventoryScreen initialLocationId={location} />);
  fireEvent.click(screen.getByText('Xác nhận không có tài sản'));
  fireEvent.change(screen.getByLabelText('Lý do xác nhận'), { target: { value: 'Đã kiểm tra' } });
  fireEvent.click(
    screen.getByLabelText('Tôi đã kiểm tra thực tế và xác nhận phòng không có tài sản'),
  );
  expect((screen.getByText('Lưu xác nhận') as HTMLButtonElement).disabled).toBe(false);
  state.preparation = { ...state.preparation, stateToken: 'new-token' };
  rerender(<OwnerInitialInventoryScreen initialLocationId={location} />);
  expect((screen.getByText('Lưu xác nhận') as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(
    screen.getByLabelText('Tôi đã kiểm tra thực tế và xác nhận phòng không có tài sản'),
  );
  state.request.mockResolvedValue({});
  fireEvent.click(screen.getByText('Lưu xác nhận'));
  await waitFor(() => expect(state.request).toHaveBeenCalled());
  expect(JSON.parse(state.request.mock.calls[0]![1].body)).toEqual({
    stateToken: 'new-token',
    reason: 'Đã kiểm tra',
  });
});

it('confirms only eligible rooms in the selected location using each room token', async () => {
  state.rooms = [
    room(),
    room({
      roomId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      roomNumber: '102',
      ownerInventoryConfirmed: true,
    }),
    room({
      roomId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
      roomNumber: '103',
      blockedReason: 'conflict',
    }),
  ];
  state.request.mockResolvedValue({ rooms: state.rooms });
  render(<OwnerInitialInventoryScreen initialLocationId={location} />);
  fireEvent.click(screen.getByText('Xác nhận tất cả phòng đủ điều kiện (1)'));
  fireEvent.click(screen.getByLabelText('Tôi đã kiểm tra thực tế và xác nhận các tài sản đã chọn'));
  fireEvent.click(screen.getByText('Lưu xác nhận kiểm kê'));
  await waitFor(() => expect(state.request).toHaveBeenCalledOnce());
  const [path, init] = state.request.mock.calls[0]!;
  expect(path).toBe('/api/v1/locations/' + location + '/room-inventory-review/confirm');
  expect(JSON.parse(init.body)).toEqual({
    requestId: expect.any(String),
    confirmed: true,
    rooms: [
      {
        roomId: room().roomId,
        desiredId: 'desired',
        desiredVersion: 1,
        stateToken: 'review-token',
        items: [{ itemId: 'item', checked: true, evidenceIds: [], unitCost: '1000' }],
      },
    ],
  });
});

it('quick confirms only eligible common items using the server requirements version and state token', async () => {
  state.common = {
    requirementsId: 'req',
    requirementsVersion: 3,
    stateToken: 'common-token',
    state: 'NotChecked',
    checkedCount: 0,
    totalCount: 2,
    reviewedAt: null,
    items: [
      { ...item, checked: false, commonArea: 'Hành lang', blockedReason: null },
      {
        ...item,
        id: 'blocked',
        checked: false,
        commonArea: 'Hành lang',
        blockedReason: 'conflict',
      },
    ],
  };
  state.request.mockResolvedValue(state.common);
  render(<OwnerInitialInventoryScreen initialLocationId={location} />);
  fireEvent.change(screen.getByLabelText('Phạm vi kiểm kê'), { target: { value: 'common' } });
  fireEvent.click(screen.getByText('Xác nhận nhanh tài sản chung'));
  fireEvent.click(screen.getByLabelText('Tôi đã kiểm tra thực tế và xác nhận các tài sản đã chọn'));
  fireEvent.click(screen.getByText('Lưu xác nhận kiểm kê'));
  await waitFor(() => expect(state.request).toHaveBeenCalledOnce());
  const [path, init] = state.request.mock.calls[0]!;
  expect(path).toBe('/api/v1/locations/' + location + '/common-asset-inventory-review/confirm');
  expect(JSON.parse(init.body)).toEqual({
    requestId: expect.any(String),
    requirementsId: 'req',
    requirementsVersion: 3,
    stateToken: 'common-token',
    confirmed: true,
    items: [
      { itemId: 'item', checked: true, evidenceIds: [], unitCost: '1000' },
      { itemId: 'blocked', checked: false, evidenceIds: [], unitCost: null },
    ],
  });
});

it('does not read or mutate private inventory in preview or with an invalid location reference', () => {
  state.preview = true;
  state.rooms = [room()];
  const view = render(<OwnerInitialInventoryScreen initialLocationId={location} />);
  expect(screen.queryByText('Kiểm kê phòng')).toBeNull();
  expect(state.paths.filter(Boolean)).toHaveLength(0);
  state.preview = false;
  view.unmount();
  render(<OwnerInitialInventoryScreen initialLocationId="../foreign" />);
  expect(screen.getByText('Mã cơ sở không hợp lệ. Chọn lại cơ sở.')).toBeTruthy();
  expect(state.paths.some((path) => path?.includes('room-inventory-review'))).toBe(false);
  expect(state.request).not.toHaveBeenCalled();
});
