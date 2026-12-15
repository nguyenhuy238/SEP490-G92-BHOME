// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ContractClient } from '../../../../packages/client-core/src/contracts';
const state = vi.hoisted(() => ({ prepare: vi.fn(), rooms: vi.fn(), opened: vi.fn() }));
vi.mock('react-native', () => ({
  StyleSheet: { create: (styles: unknown) => styles },
  View: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('expo-router', () => ({ router: { setParams: vi.fn() } }));
vi.mock('../components/IdentityDateField', () => ({ IdentityDateField: () => null }));
vi.mock('react-native-paper', () => ({
  TextInput: ({
    accessibilityLabel,
    value,
    onChangeText,
  }: {
    accessibilityLabel: string;
    value: string;
    onChangeText: (value: string) => void;
  }) => (
    <input
      aria-label={accessibilityLabel}
      value={value}
      onChange={(event) => onChangeText(event.target.value)}
    />
  ),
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
  Checkbox: {
    Item: ({ label, onPress, status }: { label: string; onPress: () => void; status: string }) => (
      <button
        role="checkbox"
        aria-label={label}
        aria-checked={status === 'checked'}
        onClick={onPress}
      >
        {label}
      </button>
    ),
  },
}));
vi.mock('../components/WorkspaceKit', () => ({
  Box: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Heading: ({ title }: { title: string }) => <h2>{title}</h2>,
}));
vi.mock('../components/WorkflowControls', () => ({
  ChoiceField: ({
    label,
    value,
    options,
    onChange,
    disabled,
  }: {
    label: string;
    value: string;
    options: { id: string; label: string; disabledReason?: string }[];
    onChange: (v: string) => void;
    disabled: boolean;
  }) => (
    <select
      aria-label={label}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="" />
      {options.map((o) => (
        <option key={o.id} value={o.id} disabled={!!o.disabledReason}>
          {o.label}
          {o.disabledReason ? ` — ${o.disabledReason}` : ''}
        </option>
      ))}
    </select>
  ),
}));
// Native room-picker interactions have their own tests; keep this suite focused
// on preparation, eligibility and opening the correct draft.
vi.mock('../features/contracts/holding/HoldingRoomPicker', () => ({
  HoldingRoomPicker: ({
    rooms,
    value,
    disabled,
    onChange,
    fieldLabel,
  }: {
    rooms: { id: string; label: string; capacity?: number; disabledReason?: string }[];
    value: string;
    disabled: boolean;
    onChange: (id: string) => void;
    fieldLabel: string;
  }) => (
    <select
      aria-label={fieldLabel}
      value={value}
      disabled={disabled}
      onChange={(event) => onChange(event.target.value)}
    >
      <option value="" />
      {rooms.map((room) => (
        <option key={room.id} value={room.id} disabled={!!room.disabledReason}>
          {room.label}
          {room.capacity == null ? '' : ` · ${room.capacity} người`}
          {room.disabledReason ? ` — ${room.disabledReason}` : ''}
        </option>
      ))}
    </select>
  ),
}));
vi.mock('../features/contracts/main/MainDraftScreen', () => ({
  MainDraftScreen: (props: { onSaved?: (id: string) => void; onCancel: () => void }) => {
    state.opened(props);
    return (
      <>
        <span>Form nháp</span>
        <button onClick={() => props.onSaved?.('saved-draft')}>Test saved</button>
        <button onClick={props.onCancel}>Test close</button>
      </>
    );
  },
}));
import { MainDraftStart } from '../features/contracts/main/MainDraftStart';
import { router } from 'expo-router';
beforeEach(() => {
  vi.clearAllMocks();
  state.rooms.mockResolvedValue([
    { id: 'room', capacity: 2 },
    { id: 'room-2', capacity: 4 },
  ]);
  state.prepare.mockResolvedValue({
    locations: [{ id: 'location', label: 'Cơ sở' }],
    rooms: [
      { id: 'room', label: '101', ownerInventoryConfirmed: true },
      { id: 'room-2', label: '102', ownerInventoryConfirmed: true },
      { id: 'unconfirmed', label: '103', ownerInventoryConfirmed: false },
      { id: 'unknown', label: '104' },
    ],
    residents: [
      { id: 'verified', roomId: 'room', label: 'Đã xác minh', verified: true, tenantUserId: null },
      {
        id: 'pending',
        roomId: 'room',
        label: 'Chưa xác minh',
        verified: false,
        tenantUserId: null,
      },
    ],
    ownerSigners: [],
  });
});
afterEach(cleanup);
async function setup() {
  render(
    <MainDraftStart
      api={{ preparation: state.prepare, rooms: state.rooms } as unknown as ContractClient}
      onCancel={vi.fn()}
      onList={vi.fn()}
    />,
  );
  await waitFor(() =>
    expect((screen.getByLabelText('Phòng') as HTMLSelectElement).disabled).toBe(false),
  );
  fireEvent.change(screen.getByLabelText('Phòng'), { target: { value: 'room' } });
}
it('keeps unconfirmed and unknown rooms visible but disabled, including programmatic selection', async () => {
  await setup();
  expect(screen.getByRole('option', { name: /103.*Owner chưa xác nhận kiểm kê/ })).toHaveProperty(
    'disabled',
    true,
  );
  expect(
    screen.getByRole('option', { name: /104.*Chưa xác minh được kết quả kiểm kê/ }),
  ).toHaveProperty('disabled', true);
  fireEvent.change(screen.getByLabelText('Phòng'), { target: { value: 'unconfirmed' } });
  expect(screen.getByLabelText('Phòng')).toHaveProperty('value', 'room');
  expect(state.opened).not.toHaveBeenCalled();
});
it('starts a draft from a verified resident without requiring a Tenant account', async () => {
  await setup();
  expect(screen.queryByRole('checkbox', { name: 'Chưa xác minh' })).toBeNull();
  fireEvent.click(screen.getByRole('checkbox', { name: 'Đã xác minh' }));
  fireEvent.change(screen.getByLabelText('Người đại diện hợp đồng'), {
    target: { value: 'verified' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục tạo hợp đồng nháp' }));
  expect(state.opened).toHaveBeenCalledWith(
    expect.objectContaining({
      roomId: 'room',
      representativeResidentId: 'verified',
      residentIds: ['verified'],
    }),
  );
});
it('clears the old representative and members when changing rooms', async () => {
  await setup();
  fireEvent.click(screen.getByRole('checkbox', { name: 'Đã xác minh' }));
  fireEvent.change(screen.getByLabelText('Người đại diện hợp đồng'), {
    target: { value: 'verified' },
  });
  fireEvent.change(screen.getByLabelText('Phòng'), { target: { value: 'room-2' } });
  expect(
    (screen.getByRole('button', { name: 'Tiếp tục tạo hợp đồng nháp' }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  expect(state.opened).not.toHaveBeenCalled();
});

it('shows only rooms that can fit the entered number of people', async () => {
  await setup();
  await screen.findByText('101 · 2 người');
  fireEvent.change(screen.getByLabelText('Sức chứa tối thiểu'), { target: { value: '3' } });
  expect(screen.queryByText('101 · 2 người')).toBeNull();
  expect(screen.getByText('102 · 4 người')).toBeTruthy();
  expect((screen.getByLabelText('Phòng') as HTMLSelectElement).value).toBe('');
});

it('fetches each assigned location independently when staff changes location', async () => {
  state.prepare.mockImplementation(async (location: string) => ({
    locations: [
      { id: 'location-a', label: 'Cơ sở A' },
      { id: 'location-b', label: 'Cơ sở B' },
    ],
    rooms: location
      ? [
          {
            id: location,
            label: location === 'location-a' ? 'P101' : 'P201',
            ownerInventoryConfirmed: true,
          },
        ]
      : [],
    residents: [],
    ownerSigners: [],
  }));
  state.rooms.mockImplementation(async (location: string) => [
    { id: location, capacity: location === 'location-a' ? 2 : 4 },
  ]);
  render(
    <MainDraftStart
      api={{ preparation: state.prepare, rooms: state.rooms } as unknown as ContractClient}
      onCancel={vi.fn()}
      onList={vi.fn()}
    />,
  );
  await screen.findByText('Cơ sở A');
  fireEvent.change(screen.getByLabelText('Cơ sở được phân công'), {
    target: { value: 'location-a' },
  });
  await screen.findByText('P101 · 2 người');
  fireEvent.change(screen.getByLabelText('Cơ sở được phân công'), {
    target: { value: 'location-b' },
  });
  await screen.findByText('P201 · 4 người');
  expect(screen.queryByText(/P101/)).toBeNull();
  expect(state.rooms).toHaveBeenCalledWith('location-b', expect.any(AbortSignal));
});
it('reopens the saved draft instead of creating another one after closing the standalone form', async () => {
  await setup();
  fireEvent.click(screen.getByRole('checkbox', { name: 'Đã xác minh' }));
  fireEvent.change(screen.getByLabelText('Người đại diện hợp đồng'), {
    target: { value: 'verified' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục tạo hợp đồng nháp' }));
  fireEvent.click(screen.getByRole('button', { name: 'Test saved' }));
  fireEvent.click(screen.getByRole('button', { name: 'Test close' }));
  fireEvent.click(screen.getByRole('button', { name: 'Mở lại hợp đồng nháp' }));
  expect(state.opened).toHaveBeenLastCalledWith(
    expect.objectContaining({ initialId: 'saved-draft', persistRoute: false }),
  );
});
it('keeps independent representatives separate, includes only explicitly selected co-occupants and persists the Owner draft route', async () => {
  state.prepare.mockResolvedValue({
    locations: [{ id: 'location', label: 'Location' }],
    rooms: [{ id: 'room', label: 'Room', ownerInventoryConfirmed: true }],
    residents: [
      {
        id: 'a',
        roomId: 'room',
        label: 'Individual A',
        verified: true,
        residentType: 'Representative',
      },
      {
        id: 'b',
        roomId: 'room',
        label: 'Individual B',
        verified: true,
        residentType: 'Representative',
      },
      {
        id: 'member',
        roomId: 'room',
        label: 'Confirmed co-occupant',
        verified: true,
        residentType: 'CoOccupant',
      },
    ],
    ownerSigners: [],
  });
  const saved = vi.fn();
  render(
    <MainDraftStart
      owner
      onSaved={saved}
      api={{ preparation: state.prepare, rooms: state.rooms } as unknown as ContractClient}
      onCancel={vi.fn()}
      onList={vi.fn()}
    />,
  );
  await waitFor(() =>
    expect((screen.getByLabelText('Phòng') as HTMLSelectElement).disabled).toBe(false),
  );
  fireEvent.change(screen.getByLabelText('Phòng'), { target: { value: 'room' } });
  fireEvent.change(screen.getByLabelText('Bên thuê / đại diện đã xác minh'), {
    target: { value: 'a' },
  });
  expect(screen.queryByRole('checkbox', { name: 'Individual B' })).toBeNull();
  fireEvent.click(screen.getByRole('checkbox', { name: 'Confirmed co-occupant' }));
  fireEvent.change(screen.getByLabelText('Bên thuê / đại diện đã xác minh'), {
    target: { value: 'b' },
  });
  await waitFor(() =>
    expect((screen.getByText('Tiếp tục tạo hợp đồng nháp') as HTMLButtonElement).disabled).toBe(
      false,
    ),
  );
  fireEvent.click(screen.getByText('Tiếp tục tạo hợp đồng nháp'));
  expect(state.opened).toHaveBeenLastCalledWith(
    expect.objectContaining({ representativeResidentId: 'b', residentIds: ['b'] }),
  );
  fireEvent.click(screen.getByText('Test saved'));
  expect(saved).toHaveBeenCalledWith('saved-draft');
  expect(router.setParams).toHaveBeenCalledWith({
    contractId: 'saved-draft',
    mainDraftId: '',
    roomId: '',
  });
});
