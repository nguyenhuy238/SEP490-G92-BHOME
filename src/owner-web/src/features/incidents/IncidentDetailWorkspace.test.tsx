// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { IncidentDetailWorkspace } from './IncidentDetailWorkspace';
import { WorkOrderDetailWorkspace } from './WorkOrderDetailWorkspace';
import { IncidentCommandDialog } from './IncidentCommandDialog';

const mocks = vi.hoisted(() => ({
  request: vi.fn(),
  incident: {} as Record<string, unknown>,
  orders: [] as Record<string, unknown>[],
}));
vi.mock('../meters/useMeterApi', () => ({
  useMeterApi: () => ({ request: mocks.request }),
}));
vi.mock('../../../../../packages/client-core/src/auth', () => ({
  useAuth: () => ({ session: { userId: 'owner-1', roles: ['Owner'] } }),
}));

const baseIncident = {
  id: 'incident',
  code: 'INC-001',
  locationId: 'location',
  roomId: 'room',
  assetId: 'asset',
  locationName: 'Cơ sở Đầu Tiên',
  roomNumber: 'P.101',
  assetName: 'Bóng đèn',
  commonArea: null,
  description: 'Không thấy bóng đèn',
  severity: 'Normal',
  status: 'Submitted',
  type: null,
  category: null,
  createdAt: '2026-11-22T16:14:00Z',
  acknowledgedAt: null,
  resolutionNote: null,
  version: 7,
  staffAvailable: true,
  escalationEnabled: false,
  openWorkOrderStatus: null,
};

beforeEach(() => {
  mocks.incident = { ...baseIncident };
  mocks.orders = [];
  mocks.request.mockReset();
  mocks.request.mockImplementation(async (url: string) => {
    if (url === '/api/v1/incidents/incident') return mocks.incident;
    if (url === '/api/v1/work-orders/assignment?locationId=location')
      return { staffId: 'staff-1', available: true };
    if (url.startsWith('/api/v1/work-orders?')) {
      return { items: mocks.orders, totalCount: mocks.orders.length, page: 1, pageSize: 20 };
    }
    const selectedWork = mocks.orders.find((work) => url === '/api/v1/work-orders/' + work.id);
    if (selectedWork) return selectedWork;
    if (url === '/api/v1/staff-location-assignments?locationId=location') {
      return [{ staffUserId: 'staff-1', startDate: '2026-01-01', endDate: '2027-12-31' }];
    }
    if (url.startsWith('/api/v1/staff?page=')) {
      return {
        items: [
          {
            userId: 'staff-1',
            fullName: 'Nhân viên A',
            isActive: true,
            employment: { status: 'Active', startDate: '2026-01-01', endDate: null },
          },
        ],
        totalCount: 1,
      };
    }
    if (url === '/api/v1/locations/location') return { name: 'Cơ sở Đầu Tiên' };
    if (url === '/api/v1/rooms/room') return { roomNumber: 'P.101' };
    if (url === '/api/v1/assets/asset') return { name: 'Bóng đèn' };
    if (url === '/api/v1/staff/staff-1') return { fullName: 'Nhân viên A' };
    if (
      url.includes('/history?') ||
      url.includes('/expenses') ||
      url.includes('/emergency-actions') ||
      url.includes('/evidence')
    )
      return url.includes('/history?') ? { items: [], totalCount: 0 } : [];
    return [];
  });
});
afterEach(cleanup);

function mount(initialWorkOrderId?: string, onOpenWorkOrder?: (id: string) => void) {
  const onBack = vi.fn();
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter>
        <IncidentDetailWorkspace
          id="incident"
          initialWorkOrderId={initialWorkOrderId}
          onBack={onBack}
          mode={onOpenWorkOrder ? 'report' : undefined}
          onOpenWorkOrder={onOpenWorkOrder}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return onBack;
}

it('shows one primary action to assign an unclassified incident directly', async () => {
  const onBack = mount();
  expect((await screen.findAllByText('Không thấy bóng đèn')).length).toBeGreaterThan(0);
  expect(screen.getByText('Việc cần làm tiếp theo')).toBeVisible();
  expect(await screen.findByRole('button', { name: 'Giao nhân viên xử lý' })).toBeVisible();
  expect(screen.queryByRole('button', { name: /Phân loại sự cố/ })).not.toBeInTheDocument();
  expect(screen.getByRole('tab', { name: 'Tiến độ' })).toBeVisible();
  expect(screen.queryByRole('tab', { name: 'Ảnh & bằng chứng' })).not.toBeInTheDocument();
  expect(screen.queryByRole('tab', { name: 'Lịch sử' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Quay lại hàng đợi' }));
  expect(onBack).toHaveBeenCalledTimes(1);
});

it('lets the Owner assign an unclassified incident only after eligible Staff are known', async () => {
  mount();
  const assign = await screen.findByRole('button', { name: 'Giao nhân viên xử lý' });
  await vi.waitFor(() => expect(assign).toBeEnabled());
  fireEvent.click(assign);
  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).getByText('Giao lệnh sửa chữa')).toBeVisible();
  expect(
    within(dialog).queryByRole('combobox', { name: /Nhân viên phụ trách/ }),
  ).not.toBeInTheDocument();
  expect(within(dialog).getByLabelText(/Hạn hoàn thành/)).toBeVisible();
  fireEvent.mouseDown(within(dialog).getByRole('combobox', { name: /Cách giao việc/ }));
  fireEvent.click(await screen.findByRole('option', { name: 'Thực hiện trực tiếp' }));
  expect(within(dialog).getByLabelText(/Hạn mức chi phí được duyệt/)).toBeVisible();
});

it('requires direct completion evidence before sending the command', async () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <IncidentCommandDialog
        command={{
          title: 'Xác nhận xử lý',
          path: '/api/v1/incidents/incident/direct-completion',
          version: 7,
          fields: [],
          directEvidence: { incidentId: 'incident', existingIds: [] },
        }}
        close={vi.fn()}
      />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận' }));
  expect(await screen.findByText('Cần ít nhất một ảnh kết quả xử lý.')).toBeVisible();
  expect(mocks.request).not.toHaveBeenCalled();
});

it('uses existing direct evidence and retains the reviewed incident version', async () => {
  mocks.incident = { ...baseIncident, version: 8 };
  const close = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <IncidentCommandDialog
        command={{
          title: 'Xác nhận xử lý',
          path: '/api/v1/incidents/incident/direct-completion',
          version: 7,
          fields: [],
          directEvidence: { incidentId: 'incident', existingIds: ['evidence-1'] },
        }}
        close={close}
      />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận' }));
  await vi.waitFor(() => expect(close).toHaveBeenCalled());
  const request = mocks.request.mock.calls.find(([path]) => path.endsWith('/direct-completion'));
  expect(request).toBeDefined();
  expect(JSON.parse(request![1].body)).toEqual({ version: 7, evidenceIds: ['evidence-1'] });
});

it('opens the linked work order in the incident repair tab without a nested tab bar', async () => {
  mocks.incident = {
    ...baseIncident,
    status: 'InProgress',
    type: 'MissingAsset',
    category: 'Room',
    openWorkOrderStatus: 'PendingApproval',
  };
  mocks.orders = [
    {
      id: 'work-1',
      incidentId: 'incident',
      locationId: 'location',
      roomId: 'room',
      assignedStaffName: 'Nhân viên A',
      status: 'PendingApproval',
      expectedOutcome: 'Thay bóng đèn',
      planApproved: false,
      targetCompletionAt: '2026-11-26T09:00:00Z',
    },
  ];
  mount();
  const action = await screen.findByRole('button', { name: 'Duyệt phương án sửa chữa' });
  fireEvent.click(action);
  expect(await screen.findByRole('button', { name: 'Duyệt phương án' })).toBeVisible();
  expect(screen.getAllByRole('tablist')).toHaveLength(1);
  expect(screen.getByRole('tab', { name: 'Sửa chữa & xử lý' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  fireEvent.click(screen.getByRole('button', { name: 'Quay lại các lệnh' }));
  expect(screen.queryByRole('button', { name: 'Duyệt phương án' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Mở lệnh' })).toBeVisible();
});

it('deep-links an approved child and uses one shared progress tab for evidence and history', async () => {
  mocks.incident = {
    ...baseIncident,
    status: 'InProgress',
    type: 'MissingAsset',
    category: 'Room',
    openWorkOrderStatus: 'PendingApproval',
  };
  mocks.orders = [
    {
      id: 'work-1',
      incidentId: 'incident',
      status: 'Verified',
      expectedOutcome: 'Lệnh trước',
      targetCompletionAt: '2026-11-26T09:00:00Z',
    },
    {
      id: 'work-2',
      incidentId: 'incident',
      locationId: 'location',
      roomId: 'room',
      assignedStaffName: 'Nhân viên A',
      status: 'PendingApproval',
      planApproved: true,
      canStart: true,
      expectedOutcome: 'Thay bóng đèn',
      targetCompletionAt: '2026-11-26T09:00:00Z',
    },
  ];
  mount('work-2');
  expect(await screen.findByText('Chờ nhân viên bắt đầu sửa chữa')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Duyệt phương án' })).not.toBeInTheDocument();
  expect(screen.getAllByRole('tablist')).toHaveLength(1);
  expect(
    mocks.request.mock.calls.some(([path]) => path === '/api/v1/work-orders/work-2/evidence'),
  ).toBe(false);
  fireEvent.click(screen.getByRole('tab', { name: 'Tiến độ' }));
  expect(await screen.findByText('Tiến độ thực hiện')).toBeVisible();
  await vi.waitFor(() =>
    expect(
      mocks.request.mock.calls.some(([path]) => path === '/api/v1/work-orders/work-2/evidence'),
    ).toBe(true),
  );
  await vi.waitFor(() =>
    expect(
      mocks.request.mock.calls.some(([path]) =>
        path.startsWith('/api/v1/work-orders/work-2/history?'),
      ),
    ).toBe(true),
  );
  expect(screen.getByText('Tiến độ báo cáo')).toBeVisible();
});

it('separates emergency evidence and decisions from ordinary report actions', async () => {
  mocks.incident = { ...baseIncident, severity: 'Emergency', staffAvailable: false };
  mount();
  expect(await screen.findByText(/Chưa có xác nhận tiếp nhận từ Staff/)).toBeVisible();
  fireEvent.click(screen.getByRole('tab', { name: 'Tiến độ' }));
  expect(screen.getByText('Ảnh ứng phó khẩn cấp')).toBeVisible();
  fireEvent.click(screen.getByRole('tab', { name: 'Chi phí' }));
  expect(await screen.findByText('Quyết định chi phí ứng phó khẩn cấp')).toBeVisible();
});

it('lets Owner confirm a safe emergency response and close the incident', async () => {
  mocks.incident = {
    ...baseIncident,
    severity: 'Emergency',
    status: 'Submitted',
    acknowledgedAt: '2026-11-29T08:00:00Z',
    emergencyResponseStatus: 'PendingOwnerConfirmation',
    emergencyResponseResult: 'Đã cô lập nguồn nguy hiểm, khu vực hiện an toàn.',
    emergencySafetyStatus: 'Safe',
    emergencyRepairRequired: false,
    emergencyResponseSubmittedAt: '2026-11-29T08:15:00Z',
  };
  mount();
  expect(await screen.findByText('Kết quả Staff báo cáo')).toBeVisible();
  expect(screen.getByText('Đã cô lập nguồn nguy hiểm, khu vực hiện an toàn.')).toBeVisible();
  expect(screen.getByText('Chờ Owner xác nhận')).toBeVisible();
  fireEvent.click(await screen.findByRole('button', { name: 'Xác nhận an toàn và đóng sự cố' }));
  const dialog = await screen.findByRole('dialog', { name: 'Xác nhận ứng phó và đóng sự cố' });
  fireEvent.change(within(dialog).getByRole('textbox', { name: 'Lý do quyết định' }), {
    target: { value: 'Đã kiểm tra lại hiện trường, không còn nguy cơ và không cần sửa chữa.' },
  });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Xác nhận' }));
  await vi.waitFor(() =>
    expect(
      mocks.request.mock.calls.some(
        ([path, init]) =>
          path === '/api/v1/incidents/incident/emergency-response/decision' &&
          init?.method === 'POST',
      ),
    ).toBe(true),
  );
  const call = mocks.request.mock.calls.find(
    ([path, init]) => path.endsWith('/emergency-response/decision') && init?.method === 'POST',
  );
  expect(JSON.parse(call![1].body)).toEqual({
    version: 7,
    decision: 'ConfirmAndClose',
    reason: 'Đã kiểm tra lại hiện trường, không còn nguy cơ và không cần sửa chữa.',
  });
  expect(screen.queryByRole('button', { name: 'Đóng không cần sửa chữa' })).not.toBeInTheDocument();
});

it('requires repair or rework when the emergency response is not fully safe', async () => {
  mocks.incident = {
    ...baseIncident,
    severity: 'Emergency',
    status: 'InProgress',
    acknowledgedAt: '2026-11-29T08:00:00Z',
    emergencyResponseStatus: 'PendingOwnerConfirmation',
    emergencyResponseResult: 'Đã cô lập tạm thời, cần thay đường ống.',
    emergencySafetyStatus: 'TemporarilyContained',
    emergencyRemainingRisk: 'Đường ống vẫn hỏng, khu vực đang được cô lập.',
    emergencyRepairRequired: true,
    emergencyResponseSubmittedAt: '2026-11-29T08:15:00Z',
  };
  const original = mocks.request.getMockImplementation()!;
  mocks.request.mockImplementation(async (path: string, init?: RequestInit) => {
    if (
      path === '/api/v1/incidents/incident/emergency-response/decision' &&
      init?.method === 'POST'
    ) {
      mocks.incident = {
        ...mocks.incident,
        emergencyResponseStatus: 'Contained',
        emergencyResponseDecision: 'ConfirmAndRepair',
        emergencyResponseDecisionNote: 'Đã kiểm soát nguy cơ, cần thay đường ống.',
        status: 'InProgress',
        version: 8,
      };
      return { incidentId: 'incident' };
    }
    return original(path, init);
  });
  mount();
  expect(await screen.findByText('Nguy cơ còn tồn tại')).toBeVisible();
  expect(screen.getByText('Đường ống vẫn hỏng, khu vực đang được cô lập.')).toBeVisible();
  expect(
    screen.queryByRole('button', { name: 'Xác nhận an toàn và đóng sự cố' }),
  ).not.toBeInTheDocument();
  fireEvent.click(
    await screen.findByRole('button', { name: 'Xác nhận kiểm soát và tạo lệnh sửa chữa' }),
  );
  const dialog = await screen.findByRole('dialog', { name: 'Xác nhận ứng phó và chuyển sửa chữa' });
  fireEvent.change(within(dialog).getByRole('textbox', { name: 'Lý do quyết định' }), {
    target: { value: 'Đã kiểm soát nguy cơ tức thời, cần thay đường ống bị hỏng.' },
  });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Xác nhận' }));
  await screen.findByRole('button', { name: 'Giao nhân viên xử lý' });
  const call = mocks.request.mock.calls.find(
    ([path, init]) => path.endsWith('/emergency-response/decision') && init?.method === 'POST',
  );
  expect(JSON.parse(call![1].body)).toMatchObject({
    decision: 'ConfirmAndRepair',
    reason: 'Đã kiểm soát nguy cơ tức thời, cần thay đường ống bị hỏng.',
  });
  expect(screen.getByText(/Hãy tạo lệnh sửa chữa riêng/)).toBeVisible();
});

it('accepts a short emergency rework reason but rejects whitespace', async () => {
  mocks.incident = {
    ...baseIncident,
    severity: 'Emergency',
    status: 'InProgress',
    acknowledgedAt: '2026-11-29T08:00:00Z',
    emergencyResponseStatus: 'PendingOwnerConfirmation',
    emergencyResponseResult: 'Chưa kiểm soát được nguy cơ.',
    emergencySafetyStatus: 'Uncontrolled',
    emergencyRepairRequired: true,
  };
  mount();
  fireEvent.click(await screen.findByRole('button', { name: 'Yêu cầu Staff ứng phó lại' }));
  const dialog = await screen.findByRole('dialog', { name: 'Yêu cầu ứng phó khẩn cấp bổ sung' });
  const reason = within(dialog).getByRole('textbox', { name: 'Lý do yêu cầu ứng phó lại' });
  const confirm = within(dialog).getByRole('button', { name: 'Xác nhận' });
  fireEvent.change(reason, { target: { value: '   ' } });
  fireEvent.click(confirm);
  expect(await within(dialog).findByText('Nhập lý do yêu cầu ứng phó lại.')).toBeVisible();
  expect(mocks.request.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(0);
  fireEvent.change(reason, { target: { value: '  Còn rò  ' } });
  fireEvent.click(confirm);
  await vi.waitFor(() => {
    const call = mocks.request.mock.calls.find(
      ([path, init]) => path.endsWith('/emergency-response/decision') && init?.method === 'POST',
    );
    expect(JSON.parse(call![1].body)).toEqual({
      version: 7,
      decision: 'RequireRework',
      reason: 'Còn rò',
    });
  });
});

it('allows Owner to explicitly close a contained emergency after its repair order is stopped', async () => {
  mocks.incident = {
    ...baseIncident,
    severity: 'Emergency',
    status: 'InProgress',
    emergencyResponseStatus: 'Contained',
    emergencyResponseDecision: 'ConfirmAndRepair',
    emergencySafetyStatus: 'Safe',
    emergencyRepairRequired: false,
  };
  mocks.orders = [
    {
      id: 'work-revoked',
      incidentId: 'incident',
      locationId: 'location',
      status: 'Cancelled',
      closureKind: 'Revoked',
      isOpen: false,
      version: 2,
    },
  ];
  mount();
  fireEvent.click(await screen.findByRole('button', { name: 'Đóng sự cố sau khi dừng sửa chữa' }));
  const dialog = await screen.findByRole('dialog', {
    name: 'Đóng sự cố sau khi dừng lệnh sửa chữa',
  });
  fireEvent.change(within(dialog).getByRole('textbox', { name: 'Lý do quyết định' }), {
    target: { value: 'Owner xác nhận nguy cơ đã được kiểm soát và không cần sửa chữa tiếp.' },
  });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Xác nhận' }));
  await vi.waitFor(() =>
    expect(
      mocks.request.mock.calls.some(
        ([path, init]) => path === '/api/v1/incidents/incident/resolve' && init?.method === 'POST',
      ),
    ).toBe(true),
  );
});

it('shows a completed incident read-only without forcing the standard repair workflow', async () => {
  mocks.incident = { ...baseIncident, status: 'Resolved', resolutionNote: 'Đã bổ sung bóng đèn' };
  mount();
  expect(await screen.findByText('Đã bổ sung bóng đèn')).toBeVisible();
  expect(screen.getByText('Kết quả xử lý')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Phân loại sự cố' })).not.toBeInTheDocument();
});

it('creates work directly from an unclassified report and links to the resulting work', async () => {
  const staffId = '11111111-1111-4111-8111-111111111111';
  const original = mocks.request.getMockImplementation()!;
  mocks.request.mockImplementation(async (path: string, init?: RequestInit, type?: string) => {
    if (type === 'blob')
      return new Blob([Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10])], {
        type: 'image/png',
      });
    if (path === '/api/v1/staff-location-assignments?locationId=location') {
      return [{ staffUserId: staffId, startDate: '2026-01-01', endDate: '2027-12-31' }];
    }
    if (path.startsWith('/api/v1/staff?page=')) {
      return {
        items: [
          {
            userId: staffId,
            fullName: 'Nhân viên A',
            isActive: true,
            employment: { status: 'Active', startDate: '2026-01-01', endDate: null },
          },
        ],
        totalCount: 1,
      };
    }
    if (path === '/api/v1/incidents/incident/evidence') {
      return [
        {
          id: 'proof',
          kind: 'Report',
          workOrderId: null,
          activityId: null,
          contentType: 'image/png',
        },
        {
          id: 'completion-proof',
          kind: 'Completion',
          workOrderId: 'work-existing',
          activityId: 'completion-activity',
          contentType: 'image/jpeg',
        },
      ];
    }
    if (path === '/api/v1/incidents/incident/work-orders' && init?.method === 'POST') {
      mocks.incident = {
        ...mocks.incident,
        status: 'InProgress',
        openWorkOrderStatus: 'Assigned',
        version: 9,
      };
      mocks.orders = [
        {
          id: 'work-new',
          incidentId: 'incident',
          locationId: 'location',
          roomId: 'room',
          assignedStaffName: 'Nhân viên A',
          status: 'Assigned',
          description: 'Không thấy bóng đèn',
          expectedOutcome: 'Thay bóng đèn',
          targetCompletionAt: '2027-01-01T03:00:00Z',
        },
      ];
      return { incidentId: 'incident', workOrderId: 'work-new' };
    }
    return original(path, init, type);
  });
  const onOpenWorkOrder = vi.fn();
  mount(undefined, onOpenWorkOrder);
  expect((await screen.findAllByRole('tab')).map((tab) => tab.textContent)).toEqual([
    'Nội dung báo cáo',
    'Công việc liên quan',
    'Tiến độ',
  ]);
  expect(await screen.findByText('Ảnh báo cáo ban đầu (1)')).toBeVisible();
  expect(screen.queryByText('Ảnh kết quả sửa chữa')).not.toBeInTheDocument();
  expect(mocks.request.mock.calls.some(([path]) => path.includes('/evidence/proof'))).toBe(false);
  fireEvent.click(await screen.findByRole('button', { name: 'Tạo công việc xử lý' }));
  const dialog = await screen.findByRole('dialog', { name: 'Giao lệnh sửa chữa' });
  expect(within(dialog).getByText('Thông tin tự điền từ báo cáo')).toBeVisible();
  expect(within(dialog).getByText('Không thấy bóng đèn')).toBeVisible();
  expect(within(dialog).getByText('Cơ sở Đầu Tiên')).toBeVisible();
  expect(within(dialog).getByText('Phòng P.101')).toBeVisible();
  expect(within(dialog).getByText('Bóng đèn')).toBeVisible();
  expect(await within(dialog).findByText('Ảnh báo cáo ban đầu (1)')).toBeVisible();
  expect(within(dialog).queryByLabelText(/Loại sự cố/)).not.toBeInTheDocument();
  expect(within(dialog).queryByLabelText(/Nhóm xử lý/)).not.toBeInTheDocument();
  expect(
    within(dialog).queryByRole('combobox', { name: /Nhân viên phụ trách/ }),
  ).not.toBeInTheDocument();
  fireEvent.change(within(dialog).getByLabelText(/Nội dung công việc/), {
    target: { value: 'Kiểm tra và thay bóng đèn' },
  });
  fireEvent.change(within(dialog).getByLabelText(/Kết quả cần đạt/), {
    target: { value: 'Thay bóng đèn' },
  });
  fireEvent.change(within(dialog).getByLabelText(/Hạn hoàn thành/), {
    target: { value: '2027-01-01T10:00' },
  });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Xác nhận' }));
  expect(await screen.findByText('Công việc từ báo cáo')).toBeVisible();
  expect(screen.getByRole('tab', { name: 'Công việc liên quan' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  expect(screen.getAllByRole('button', { name: 'Xem công việc xử lý' })).toHaveLength(1);
  expect(screen.queryByText('Tiến độ báo cáo')).not.toBeInTheDocument();
  expect(
    mocks.request.mock.calls.some(
      ([path, init]) => path.endsWith('/review') && init?.method === 'POST',
    ),
  ).toBe(false);
  const write = mocks.request.mock.calls.find(
    ([path, init]) => path === '/api/v1/incidents/incident/work-orders' && init?.method === 'POST',
  );
  expect(JSON.parse(write![1].body)).toEqual({
    version: 7,
    description: 'Kiểm tra và thay bóng đèn',
    expectedOutcome: 'Thay bóng đèn',
    targetCompletionAt: '2027-01-01T03:00:00.000Z',
    assignmentMode: 'ProposalRequired',
  });
  fireEvent.click(
    within(screen.getByRole('table', { name: 'Lệnh sửa chữa của sự cố' })).getByRole('button', {
      name: 'Xem công việc xử lý',
    }),
  );
  expect(onOpenWorkOrder).toHaveBeenCalledWith('work-new');
  expect(mocks.request.mock.calls.some(([path]) => path === '/api/v1/work-orders/work-new')).toBe(
    false,
  );
});

it('navigates from a standalone work order to its source report', async () => {
  mocks.orders = [
    {
      id: 'work-link',
      incidentId: 'incident',
      locationId: 'location',
      status: 'Assigned',
      targetCompletionAt: '2027-01-01T03:00:00Z',
      expectedOutcome: 'Thay bóng đèn',
    },
  ];
  const onOpenIncident = vi.fn();
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <WorkOrderDetailWorkspace id="work-link" onOpenIncident={onOpenIncident} />
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Xem báo cáo sự cố gốc' }));
  expect(onOpenIncident).toHaveBeenCalledWith('incident');
  expect(screen.getByText('Quy trình xử lý')).toBeVisible();
  fireEvent.click(screen.getByRole('tab', { name: 'Tiến độ' }));
  expect(screen.queryByText('Quy trình xử lý')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('tab', { name: 'Chi phí' }));
  expect(screen.queryByText('Quy trình xử lý')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('tab', { name: 'Tiến độ' }));
  expect(screen.queryByText('Quy trình xử lý')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('tab', { name: 'Tổng quan' }));
  expect(screen.getByText('Quy trình xử lý')).toBeVisible();
});

it('shows exactly three direct-work steps and cancels linked work by revoking it', async () => {
  mocks.orders = [
    {
      id: 'work-direct',
      incidentId: 'incident',
      locationId: 'location',
      roomId: 'room',
      assetId: 'asset',
      status: 'Assigned',
      version: 1,
      assignmentMode: 'DirectExecution',
      directCostLimit: 110000,
      targetCompletionAt: '2027-01-01T03:00:00Z',
      expectedOutcome: 'Sửa bóng đèn',
    },
  ];
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter>
        <WorkOrderDetailWorkspace id="work-direct" />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  const strip = await screen.findByLabelText('Tiến trình công việc');
  expect(within(strip).getByText('Giao công việc')).toBeVisible();
  expect(within(strip).getByText('Staff thực hiện')).toBeVisible();
  expect(within(strip).getByText('Owner nghiệm thu')).toBeVisible();
  expect(strip.querySelectorAll('[data-step-state]')).toHaveLength(3);
  expect(screen.queryByText('Mở phòng')).not.toBeInTheDocument();
  expect(screen.queryByText('Chi phí tại cơ sở')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Thu hồi công việc' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Hủy công việc' }));
  const dialog = await screen.findByRole('dialog', { name: 'Hủy công việc' });
  expect(within(dialog).getByText(/Báo cáo sự cố vẫn mở/)).toBeVisible();
  fireEvent.change(within(dialog).getByLabelText(/Lý do quyết định/), {
    target: { value: 'Owner tiếp tục xử lý' },
  });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Xác nhận' }));
  await vi.waitFor(() =>
    expect(
      mocks.request.mock.calls.some(
        ([path, init]) =>
          path === '/api/v1/work-orders/work-direct/revoke' && init?.method === 'POST',
      ),
    ).toBe(true),
  );
  const call = mocks.request.mock.calls.find(([path]) => path.endsWith('/revoke'))!;
  expect(JSON.parse(call[1].body)).toEqual({ version: 1, reason: 'Owner tiếp tục xử lý' });
});

it('preserves emergency decision access in the three-tab report view', async () => {
  mocks.incident = { ...baseIncident, severity: 'Emergency', staffAvailable: false };
  mount(undefined, vi.fn());
  expect(await screen.findByRole('tab', { name: 'Tiến độ' })).toBeVisible();
  expect(screen.getAllByRole('tab')).toHaveLength(3);
  fireEvent.click(screen.getByRole('button', { name: 'Xem chi phí ứng phó và vận hành' }));
  expect(await screen.findByText('Quyết định chi phí ứng phó khẩn cấp')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Ẩn chi phí liên quan' }));
  expect(screen.queryByText('Quyết định chi phí ứng phó khẩn cấp')).not.toBeInTheDocument();
});
