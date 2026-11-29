// @vitest-environment jsdom
import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { LocationAssetInventoryReport } from './LocationAssetInventoryReport';

const state = vi.hoisted(() => ({
  items: [] as Array<Record<string, unknown>>,
  preview: null as null | {
    taskId: string;
    version: number;
    currentCount: number;
    ownerConfirmedCount: number;
    addedCount: number;
    removedCount: number;
    preservedChecks: number;
    canApply: boolean;
    blockedReason: null;
  },
}));

vi.mock('../../../hooks/useOwnerWorkspace', () => ({
  useOwnerQuery: (key: string[]) => ({
    data:
      key[0] === 'task-location-asset-inventory-reconcile-preview'
        ? state.preview
        : {
            taskId: 'task-1',
            locationId: 'location-1',
            assignmentId: 'assignment-1',
            status: 'PendingVerification',
            version: 1,
            totalCount: state.items.length,
            checkedCount: state.items.filter(
              (item) => item.checked && !item.incidentRecheckRequired,
            ).length,
            items: state.items,
            pendingOwnerRooms: ['P.205'],
            pendingOwnerCommonAssets: false,
          },
    isFetching: false,
    error: null,
    refetch: vi.fn(),
  }),
}));

vi.mock('../../../components/common/OwnerWorkspace', () => ({
  OwnerFeedback: () => null,
}));

beforeEach(() => {
  state.preview = null;
  state.items = [
    {
      id: 'checked-noted',
      roomId: 'room-101',
      roomNumber: '101',
      assetId: 'asset-1',
      name: 'Quạt trần',
      quantity: 1,
      commonArea: null,
      checked: true,
      inherited: false,
      sourceHandoverContractId: null,
      note: 'Cần thay cánh quạt',
      incidentId: null,
    },
    {
      id: 'unchecked',
      roomId: 'room-102',
      roomNumber: '102',
      assetId: 'asset-2',
      name: 'Giường đơn',
      quantity: 1,
      commonArea: null,
      checked: false,
      inherited: false,
      sourceHandoverContractId: null,
      note: null,
      incidentId: null,
    },
    {
      id: 'common-noted',
      roomId: null,
      roomNumber: null,
      assetId: 'asset-3',
      name: 'Đèn hành lang',
      quantity: 2,
      commonArea: 'Hành lang',
      checked: false,
      inherited: false,
      sourceHandoverContractId: null,
      note: 'Chưa mở được tủ điện',
      incidentId: null,
    },
    {
      id: 'blank-note',
      roomId: 'room-103',
      roomNumber: '103',
      assetId: 'asset-4',
      name: 'Tủ đồ',
      quantity: 1,
      commonArea: null,
      checked: true,
      inherited: false,
      sourceHandoverContractId: null,
      note: '  ',
      incidentId: null,
    },
  ];
});

afterEach(cleanup);

it('shows read-only scope counts without a manual synchronization control', () => {
  state.preview = {
    taskId: 'task-1',
    version: 1,
    currentCount: 4,
    ownerConfirmedCount: 4,
    addedCount: 0,
    removedCount: 0,
    preservedChecks: 0,
    canApply: true,
    blockedReason: null,
  };
  render(
    <MemoryRouter>
      <LocationAssetInventoryReport taskId="task-1" />
    </MemoryRouter>,
  );

  expect(screen.getByText('Phạm vi Owner: 4 mục xác nhận · checklist 4 mục')).toBeTruthy();
  expect(screen.getByText('Staff đã kiểm tra')).toBeTruthy();
  expect(screen.getAllByRole('progressbar')).toHaveLength(1);
  expect(screen.queryByRole('button', { name: /đối chiếu|đồng bộ/i })).toBeNull();
  expect(screen.getByText(/Cần Owner xác nhận 1 phòng/)).toBeTruthy();
});

it('counts real unchecked and nonblank notes, showing only matching room groups', () => {
  render(
    <MemoryRouter>
      <LocationAssetInventoryReport taskId="task-1" />
    </MemoryRouter>,
  );

  expect(screen.getByRole('button', { name: 'Tất cả (4)' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Chưa kiểm tra (2)' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Có ghi chú (2)' })).toBeTruthy();
  expect(screen.getByText('Chưa xác minh được phạm vi Owner.')).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'Có ghi chú (2)' }));
  expect(screen.getByRole('button', { name: /Phòng 101/ })).toBeTruthy();
  expect(screen.getByRole('button', { name: /Khu vực chung · Hành lang/ })).toBeTruthy();
  expect(screen.queryByRole('button', { name: /Phòng 102/ })).toBeNull();
  expect(screen.queryByRole('button', { name: /Phòng 103/ })).toBeNull();

  fireEvent.click(screen.getByRole('button', { name: 'Chưa kiểm tra (2)' }));
  expect(screen.getByRole('button', { name: /Phòng 102/ })).toBeTruthy();
  expect(screen.getByRole('button', { name: /Khu vực chung · Hành lang/ })).toBeTruthy();
  expect(screen.queryByRole('button', { name: /Phòng 101/ })).toBeNull();
  expect(screen.getByText(/Cần Owner xác nhận 1 phòng/)).toBeTruthy();
});

it('keeps pending recheck selections after changing filters', () => {
  function ControlledReport() {
    const [selectedIds, setSelectedIds] = useState<string[]>([]);
    return (
      <MemoryRouter>
        <span data-testid="selected-ids">{selectedIds.join(',')}</span>
        <LocationAssetInventoryReport
          taskId="task-1"
          selectable
          selectedIds={selectedIds}
          onSelectedIdsChange={setSelectedIds}
        />
      </MemoryRouter>
    );
  }

  render(<ControlledReport />);
  fireEvent.click(screen.getByRole('button', { name: 'Có ghi chú (2)' }));
  fireEvent.click(screen.getByRole('button', { name: /Phòng 101/ }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Kiểm tra lại' }));
  expect(screen.getByTestId('selected-ids').textContent).toBe('checked-noted');

  fireEvent.click(screen.getByRole('button', { name: 'Chưa kiểm tra (2)' }));
  fireEvent.click(screen.getByRole('button', { name: /Phòng 102/ }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Kiểm tra lại' }));
  expect(screen.getByTestId('selected-ids').textContent).toBe('checked-noted,unchecked');

  fireEvent.click(screen.getByRole('button', { name: 'Tất cả (4)' }));
  expect(screen.getAllByText('1 mục chọn kiểm tra lại')).toHaveLength(2);
  expect(screen.getByTestId('selected-ids').textContent).toBe('checked-noted,unchecked');
});

it('retains the whole-room denominator and separates notes from actual inventory issues', () => {
  state.items = [
    {
      ...state.items[0],
      id: 'missing',
      name: 'Ghế',
      quantity: 3,
      unit: 'cái',
      verifiedQuantity: 1,
      condition: 'Missing',
    },
    {
      ...state.items[0],
      id: 'damaged',
      name: 'Tủ',
      quantity: 2,
      unit: 'cái',
      verifiedQuantity: 2,
      condition: 'Damaged',
    },
    {
      ...state.items[0],
      id: 'clean',
      name: 'Bàn',
      quantity: 1,
      unit: 'cái',
      verifiedQuantity: 1,
      condition: 'Intact',
      note: null,
    },
    {
      ...state.items[0],
      id: 'noted',
      name: 'Đèn',
      condition: 'Intact',
      note: 'Oke',
      incidentId: 'resolved-incident',
      incidentStatus: 'Resolved',
      recheckedIncidentId: 'resolved-incident',
    },
    { ...state.items[3], id: 'unknown', condition: 'Unassessed', note: null },
  ];
  render(
    <MemoryRouter>
      <LocationAssetInventoryReport taskId="task-1" />
    </MemoryRouter>,
  );
  expect(
    screen.getByText(
      /1 mục thiếu \(2 cái xác định thiếu\).*1 mục hư hỏng.*1 mục chưa xác định số lượng/,
    ),
  ).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Có vấn đề (3)' }));
  const room = screen.getByRole('button', { name: /Phòng 101/ });
  expect(room).toHaveTextContent('4/4 đã kiểm tra');
  expect(room).toHaveTextContent('1 thiếu');
  expect(room).toHaveTextContent('1 hư hỏng');
  expect(screen.getByText('4/4 đã kiểm tra').closest('.MuiChip-root')).toHaveClass(
    'MuiChip-colorError',
  );
  expect(screen.getByText('1/1 đã kiểm tra').closest('.MuiChip-root')).toHaveClass(
    'MuiChip-colorWarning',
  );
  fireEvent.click(room);
  expect(screen.queryByText('Bàn')).toBeNull();
  expect(
    screen.getByText(/Số lượng theo hồ sơ: 3 cái · Thực tế: 1 cái · Thiếu: 2 cái/),
  ).toBeVisible();
  expect(screen.queryByText('Đèn')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Có ghi chú (3)' }));
  expect(screen.getByText('Đủ và nguyên vẹn').closest('.MuiChip-root')).toHaveClass(
    'MuiChip-colorSuccess',
  );
  expect(screen.getByText('Oke')).toBeVisible();
});

it('separates resolved incident pending recheck from current missing assets and preserves prior count', () => {
  state.items = [
    {
      ...state.items[0],
      name: 'Ghế',
      quantity: 3,
      verifiedQuantity: 1,
      unit: 'cái',
      condition: 'Missing',
      incidentId: 'resolved-1',
      incidentStatus: 'Resolved',
      incidentRecheckRequired: true,
    },
    {
      ...state.items[0],
      id: 'new-check',
      name: 'Bàn',
      quantity: 1,
      verifiedQuantity: 1,
      condition: 'Intact',
      note: null,
      recheckedIncidentId: 'old-2',
    },
  ];
  render(
    <MemoryRouter>
      <LocationAssetInventoryReport taskId="task-1" />
    </MemoryRouter>,
  );
  expect(screen.getByText('1/2')).toBeVisible();
  expect(
    screen.getByText(/Có 1 mục đã giải quyết sự cố nhưng đang chờ Staff kiểm kê lại/),
  ).toBeVisible();
  expect(screen.queryByText('1 thiếu')).toBeNull();
  expect(screen.queryByText(/Chênh lệch bàn giao:/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Chưa kiểm tra (1)' }));
  fireEvent.click(screen.getByRole('button', { name: /Phòng 101/ }));
  expect(screen.getByText('Chờ kiểm kê lại')).toBeVisible();
  expect(screen.getByText(/Số lượng thực tế trước đó: 1 cái/)).toBeVisible();
  expect(screen.getByRole('link', { name: 'Xem sự cố đã giải quyết' })).toHaveAttribute(
    'href',
    expect.stringContaining('incidentId=resolved-1'),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Tất cả (2)' }));
  expect(screen.getByRole('link', { name: 'Xem sự cố trước khi kiểm kê lại' })).toHaveAttribute(
    'href',
    expect.stringContaining('incidentId=old-2'),
  );
});
