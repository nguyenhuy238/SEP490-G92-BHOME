import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router';
import { IncidentDetailWorkspace as IncidentDetail } from './IncidentDetailWorkspace';
import { WorkOrderDetailWorkspace as WorkOrderDetail } from './WorkOrderDetailWorkspace';
import { IncidentManagementWorkspace as IncidentWorkspace } from './IncidentManagementWorkspace';
import { formatIncidentMoney } from './incidentContracts';
import { IncidentReferenceField } from './IncidentReferenceField';
import { FastRepairPolicyPanel, ProactiveForm } from './MaintenanceControls';
const mocks = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('../meters/useMeterApi', () => ({ useMeterApi: () => ({ request: mocks.request }) }));
vi.mock('../../../../../packages/client-core/src/auth', () => ({
  useAuth: () => ({ session: { userId: 'owner', roles: ['Owner'] } }),
}));
const incident = {
  id: 'incident',
  code: 'INC-SYN',
  locationId: 'location',
  description: 'Synthetic incident',
  status: 'Submitted',
  severity: 'Emergency',
  type: null,
  category: null,
  version: 7,
};
function mount(element: React.ReactNode) {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({
          defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
        })
      }
    >
      {element}
    </QueryClientProvider>,
  );
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.request.mockImplementation(async (path: string) => {
    if (path === '/api/v1/incidents/incident') return incident;
    if (path === '/api/v1/work-orders/assignment?locationId=location')
      return { staffId: 'staff', available: true };
    if (
      path.includes('/history?') ||
      path.startsWith('/api/v1/locations?') ||
      path.includes('/maintenance-history?') ||
      path.startsWith('/api/v1/work-orders?')
    )
      return { items: [], totalCount: 0 };
    return [];
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
it('creates proactive maintenance with a short trimmed description but rejects whitespace', async () => {
  const original = mocks.request.getMockImplementation()!;
  mocks.request.mockImplementation(async (path: string, init?: RequestInit) => {
    if (path === '/api/v1/locations/location') return { id: 'location', name: 'Cơ sở A' };
    if (path.startsWith('/api/v1/rooms?') || path.startsWith('/api/v1/assets?'))
      return { items: [], totalCount: 0 };
    if (path === '/api/v1/work-orders' && init?.method === 'POST') return { workOrderId: 'work' };
    return original(path, init);
  });
  const close = vi.fn();
  mount(<ProactiveForm close={close} initialLocation="location" />);
  const dialog = await screen.findByRole('dialog', { name: 'Tạo bảo trì chủ động' });
  const description = within(dialog).getByLabelText(/Nội dung bảo trì/);
  fireEvent.change(within(dialog).getByLabelText(/Khu vực chung/), { target: { value: 'Sân' } });
  fireEvent.change(within(dialog).getByLabelText(/Kết quả yêu cầu/), { target: { value: 'Sạch' } });
  fireEvent.change(within(dialog).getByLabelText(/Hạn hoàn thành/), {
    target: { value: '2027-01-01T10:00' },
  });
  const submit = within(dialog).getByRole('button', { name: 'Tạo và giao việc' });
  await waitFor(() => expect(submit).toBeEnabled());
  fireEvent.change(description, { target: { value: '   ' } });
  fireEvent.click(submit);
  expect(mocks.request.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(0);
  fireEvent.change(description, { target: { value: '  Quét sân  ' } });
  fireEvent.click(submit);
  await waitFor(() => expect(close).toHaveBeenCalledOnce());
  const call = mocks.request.mock.calls.find(
    ([path, init]) => path === '/api/v1/work-orders' && init?.method === 'POST',
  )!;
  expect(JSON.parse(call[1].body)).toMatchObject({
    description: 'Quét sân',
    expectedOutcome: 'Sạch',
  });
});

it('renders proactive maintenance with work-owned evidence and no incident request', async () => {
  const original = mocks.request.getMockImplementation()!;
  mocks.request.mockImplementation(async (path: string) =>
    path === '/api/v1/work-orders/proactive'
      ? {
          id: 'proactive',
          incidentId: null,
          source: 'Proactive',
          locationId: 'location',
          roomId: null,
          commonArea: 'Synthetic corridor',
          description: 'Synthetic proactive work',
          expectedOutcome: 'Safe corridor',
          status: 'InProgress',
          version: 3,
          targetCompletionAt: '2027-01-01T03:00:00Z',
        }
      : original(path),
  );
  mount(<WorkOrderDetail id="proactive" showIncident />);
  expect(await screen.findByText(/Synthetic proactive work/)).toBeVisible();
  expect(
    mocks.request.mock.calls.some(([path]) => path === '/api/v1/work-orders/proactive/evidence'),
  ).toBe(false);
  fireEvent.click(screen.getByRole('tab', { name: 'Tiến độ' }));
  await waitFor(() =>
    expect(
      mocks.request.mock.calls.some(([path]) => path === '/api/v1/work-orders/proactive/evidence'),
    ).toBe(true),
  );
  expect(
    mocks.request.mock.calls.some(([path]) => path === '/api/v1/work-orders/proactive/evidence'),
  ).toBe(true);
  expect(
    mocks.request.mock.calls.some(
      ([path]) => path.includes('/incidents/null') || path.includes('incidentId=null'),
    ),
  ).toBe(false);
});
it.each([true, false])(
  'loads work order evidence through the authorized API (allowed=%s)',
  async (allowed) => {
    const createUrl = vi.fn(() => 'blob:synthetic-work-evidence');
    const revokeUrl = vi.fn();
    vi.stubGlobal(
      'URL',
      class extends URL {
        static createObjectURL = createUrl;
        static revokeObjectURL = revokeUrl;
      },
    );
    const original = mocks.request.getMockImplementation()!;
    // PrivateEvidenceViewer verifies the file signature before allowing inline
    // rendering, so the fixture must contain a real PNG signature rather than
    // arbitrary text labelled as image/png.
    const blob = new Blob([new Uint8Array([255, 216, 255, 217])], { type: 'image/jpeg' });
    mocks.request.mockImplementation(async (path: string, init?: RequestInit, type?: string) => {
      if (path === '/api/v1/work-orders/work')
        return {
          id: 'work',
          incidentId: null,
          locationId: 'location',
          expectedOutcome: 'Synthetic completed repair',
          status: 'Verified',
          targetCompletionAt: '2026-11-15T03:00:00Z',
          version: 9,
        };
      if (path === '/api/v1/work-orders/work/evidence')
        return [{ id: 'proof', kind: 'Completion', length: 200 }];
      if (
        [
          '/api/v1/work-orders/work/evidence/proof?variant=thumbnail',
          '/api/v1/work-orders/work/evidence/proof?variant=preview',
        ].includes(path) &&
        type === 'blob'
      ) {
        if (!allowed) throw { status: 403 };
        return blob;
      }
      return original(path, init);
    });
    const view = mount(<WorkOrderDetail id="work" />);
    expect(
      mocks.request.mock.calls.some(([path]) =>
        path.startsWith('/api/v1/work-orders/work/evidence/proof'),
      ),
    ).toBe(false);
    // The default overview is lazy; the timeline loads authenticated,
    // signature-checked thumbnails and separately requests a larger preview.
    fireEvent.click(await screen.findByRole('tab', { name: 'Tiến độ' }));
    if (allowed) {
      await screen.findByRole('img', { name: 'Ảnh kết quả sửa chữa' });
      fireEvent.click(screen.getByRole('button', { name: 'Xem Ảnh kết quả sửa chữa' }));
      const dialog = screen.getByRole('dialog', { name: 'Xem Ảnh kết quả sửa chữa' });
      expect(
        await within(dialog).findByRole('img', { name: 'Ảnh kết quả sửa chữa' }),
      ).toHaveAttribute('src', 'blob:synthetic-work-evidence');
      expect(createUrl).toHaveBeenCalledWith(expect.objectContaining({ type: 'image/jpeg' }));
      expect(
        mocks.request.mock.calls.filter(
          ([path]) => path === '/api/v1/work-orders/work/evidence/proof?variant=thumbnail',
        ),
      ).toHaveLength(1);
      expect(mocks.request).toHaveBeenCalledWith(
        '/api/v1/work-orders/work/evidence/proof?variant=preview',
        { signal: expect.any(AbortSignal) },
        'blob',
      );
    } else {
      expect(await screen.findByText('Không tải được ảnh')).toBeVisible();
      expect(screen.getByRole('button', { name: 'Xem Ảnh kết quả sửa chữa' })).toBeDisabled();
      expect(screen.queryByRole('img', { name: 'Ảnh kết quả sửa chữa' })).toBeNull();
      expect(createUrl).not.toHaveBeenCalled();
      expect(
        mocks.request.mock.calls.some(
          ([path]) => path === '/api/v1/work-orders/work/evidence/proof?variant=preview',
        ),
      ).toBe(false);
    }
    expect(mocks.request).toHaveBeenCalledWith(
      '/api/v1/work-orders/work/evidence/proof?variant=thumbnail',
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
      'blob',
    );
    expect(
      mocks.request.mock.calls.some(([path]) => path === '/api/v1/work-orders/work/evidence/proof'),
    ).toBe(false);
    view.unmount();
    if (allowed) expect(revokeUrl).toHaveBeenCalledWith('blob:synthetic-work-evidence');
  },
);
it('keeps suggested fast repair categories inactive until Owner saves a policy decision', async () => {
  mocks.request.mockImplementation(async (path: string, init?: RequestInit) => {
    if (path === '/api/v1/work-orders/fast-repair-policy' && !init?.method)
      return { version: 0, activeCategories: [] };
    return {};
  });
  mount(<FastRepairPolicyPanel />);
  fireEvent.click(screen.getByRole('button', { name: 'Chính sách sửa nhanh' }));
  const field = await screen.findByLabelText('Nhóm công việc được kích hoạt, mỗi dòng một nhóm');
  expect(field).toHaveValue('');
  expect(mocks.request.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(0);
  fireEvent.change(field, { target: { value: 'Synthetic Owner-enabled category' } });
  fireEvent.click(screen.getByRole('button', { name: 'Lưu chính sách' }));
  await screen.findByRole('button', { name: 'Chính sách sửa nhanh' });
  const write = mocks.request.mock.calls.find(([, init]) => init?.method === 'POST');
  expect(JSON.parse(write![1].body)).toEqual({
    version: 0,
    activeCategories: ['Synthetic Owner-enabled category'],
  });
});
it('posts the reviewed incident version once and preserves fields and retry key after uncertain failure', async () => {
  const original = mocks.request.getMockImplementation()!;
  mocks.request.mockImplementation(async (path: string, init?: RequestInit) => {
    if (init?.method === 'POST') throw new Error('Synthetic network failure');
    return original(path, init);
  });
  mount(<IncidentDetail id="incident" />);
  const assign = await screen.findByRole('button', { name: 'Giao nhân viên xử lý' });
  await waitFor(() => expect(assign).toBeEnabled());
  fireEvent.click(assign);
  const dialog = screen.getByRole('dialog');
  fireEvent.change(within(dialog).getByLabelText(/Nội dung công việc/), {
    target: { value: 'Repair leaking pipe' },
  });
  fireEvent.change(within(dialog).getByLabelText(/Kết quả cần đạt/), {
    target: { value: 'Pipe repaired' },
  });
  fireEvent.change(within(dialog).getByLabelText(/Hạn hoàn thành/), {
    target: { value: '2099-01-01T10:00' },
  });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Xác nhận' }));
  await within(dialog).findByText(
    'Chưa hoàn thành yêu cầu. Tải lại dữ liệu để kiểm tra trước khi thử lại.',
  );
  fireEvent.click(within(dialog).getByRole('button', { name: 'Xác nhận' }));
  const writes = mocks.request.mock.calls.filter(([, init]) => init?.method === 'POST');
  expect(writes).toHaveLength(2);
  expect(JSON.parse(writes[0][1].body)).toEqual({
    version: 7,
    description: 'Repair leaking pipe',
    expectedOutcome: 'Pipe repaired',
    targetCompletionAt: '2099-01-01T03:00:00.000Z',
    assignmentMode: 'ProposalRequired',
  });
  expect(writes[0][1].headers['Idempotency-Key']).toBe(writes[1][1].headers['Idempotency-Key']);
  expect(screen.queryByRole('button', { name: 'Tiếp nhận khẩn cấp' })).toBeNull();
});

it.each([true, false])(
  'requests the authenticated thumbnail for original report evidence (allowed=%s)',
  async (allowed) => {
    vi.stubGlobal(
      'URL',
      class extends URL {
        static createObjectURL = vi.fn(() => 'blob:synthetic-report-evidence');
        static revokeObjectURL = vi.fn();
      },
    );
    const original = mocks.request.getMockImplementation()!;
    mocks.request.mockImplementation(async (path: string, init?: RequestInit, type?: string) => {
      if (path === '/api/v1/incidents/incident/evidence')
        return [{ id: 'report-proof', kind: 'Report', contentType: 'image/jpeg', length: 200 }];
      if (
        path === '/api/v1/incidents/incident/evidence/report-proof?variant=thumbnail' &&
        type === 'blob'
      ) {
        if (!allowed) throw { status: 403 };
        return new Blob([new Uint8Array([255, 216, 255, 217])], { type: 'image/jpeg' });
      }
      return original(path, init);
    });
    mount(<IncidentDetail id="incident" mode="report" />);
    await waitFor(() =>
      expect(mocks.request).toHaveBeenCalledWith(
        '/api/v1/incidents/incident/evidence/report-proof?variant=thumbnail',
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
        'blob',
      ),
    );
    if (allowed) expect(await screen.findByRole('img', { name: 'ảnh báo cáo 1' })).toBeVisible();
    else expect(await screen.findByText('Không tải được ảnh')).toBeVisible();
  },
);

it('offers an explicit legacy withdrawal reconciliation without reopening the report', async () => {
  const original = mocks.request.getMockImplementation()!;
  mocks.request.mockImplementation(async (path: string, init?: RequestInit) => {
    if (path === '/api/v1/incidents/incident')
      return { ...incident, status: 'Resolved', severity: 'Normal', assetId: 'asset' };
    if (path === '/api/v1/assets/asset') return { id: 'asset', status: 'Retired' };
    if (path === '/api/v1/incidents/incident/reconcile-withdrawal' && init?.method === 'POST')
      return { incidentId: 'incident' };
    return original(path, init);
  });
  mount(<IncidentDetail id="incident" mode="report" />);
  fireEvent.click(await screen.findByRole('button', { name: 'Đồng bộ lại nếu còn dữ liệu cũ' }));
  await waitFor(() =>
    expect(mocks.request).toHaveBeenCalledWith(
      '/api/v1/incidents/incident/reconcile-withdrawal',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ version: 7 }) }),
    ),
  );
});

it('shows both private evidence actions and never bypasses the authorized incident request', async () => {
  const original = mocks.request.getMockImplementation()!;
  mocks.request.mockImplementation(async (path: string, init?: RequestInit, type?: string) => {
    if (path === '/api/v1/incidents/incident/evidence')
      return [{ id: 'proof', kind: 'Direct', workOrderId: null, activityId: null, length: 200 }];
    if (path === '/api/v1/incidents/incident/evidence/proof' && type === 'blob')
      throw { status: 403 };
    return original(path, init);
  });
  mount(<IncidentDetail id="incident" />);
  fireEvent.click(await screen.findByRole('tab', { name: 'Tiến độ' }));
  const label = /Ảnh Owner xử lý trực tiếp/;
  expect(
    await screen.findByRole('button', { name: new RegExp(`Tải xuống ${label.source}`) }),
  ).toBeInTheDocument();
  expect(await screen.findByText('Không tải được ảnh')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Xem Ảnh Owner xử lý trực tiếp' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Tải xuống Ảnh Owner xử lý trực tiếp' }));
  expect(await screen.findByText('Không tải được chứng từ.')).toBeVisible();
  await waitFor(() =>
    expect(mocks.request).toHaveBeenCalledWith(
      '/api/v1/incidents/incident/evidence/proof',
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
      'blob',
    ),
  );
});
it('offers Owner approval but no Staff execution for a proposed work order', async () => {
  const original = mocks.request.getMockImplementation()!;
  mocks.request.mockImplementation(async (path: string) =>
    path === '/api/v1/work-orders/work'
      ? {
          id: 'work',
          incidentId: 'incident',
          locationId: 'location',
          expectedOutcome: 'Repair pipe',
          status: 'PendingApproval',
          proposalVersion: 3,
          version: 8,
          targetCompletionAt: '2026-11-10T03:00:00Z',
        }
      : original(path),
  );
  mount(<WorkOrderDetail id="work" />);
  expect(await screen.findByRole('button', { name: 'Duyệt phương án' })).toBeEnabled();
  expect(screen.queryByRole('button', { name: 'Bắt đầu sửa chữa' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Xác minh hoàn tất' })).toBeNull();
});
it('keeps failed lists distinct from empty data and filters emergencies on the server', async () => {
  mocks.request.mockImplementation(async (path: string) => {
    if (path.startsWith('/api/v1/incidents?')) throw new Error('Synthetic unavailable');
    return { items: [], totalCount: 0 };
  });
  mount(
    <MemoryRouter>
      <IncidentWorkspace />
    </MemoryRouter>,
  );
  expect(await screen.findByRole('alert')).toBeInTheDocument();
  expect(screen.queryByText('Không có dữ liệu phù hợp với bộ lọc.')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Ưu tiên khẩn cấp' }));
  await vi.waitFor(() =>
    expect(mocks.request).toHaveBeenCalledWith(
      expect.stringContaining('severity=Emergency'),
      expect.anything(),
    ),
  );
});
it('opens linked work orders directly and preserves the incident filter', async () => {
  const original = mocks.request.getMockImplementation()!;
  mocks.request.mockImplementation(async (path: string) =>
    path === '/api/v1/work-orders/work'
      ? {
          id: 'work',
          incidentId: 'incident',
          locationId: 'location',
          expectedOutcome: 'Linked repair',
          status: 'Verified',
          targetCompletionAt: '2026-11-10T03:00:00Z',
          version: 9,
        }
      : original(path),
  );
  mount(
    <MemoryRouter initialEntries={['/maintenance?workOrderId=work&incidentId=incident']}>
      <IncidentWorkspace maintenance />
    </MemoryRouter>,
  );
  expect((await screen.findAllByText(/Linked repair/)).length).toBeGreaterThan(0);
  expect(screen.getAllByRole('link', { name: 'Mở sự cố' })[0]).toHaveAttribute(
    'href',
    '/incidents?incidentId=incident',
  );
  fireEvent.click(screen.getByRole('button', { name: 'Quay lại danh sách' }));
  await waitFor(() =>
    expect(mocks.request).toHaveBeenCalledWith(
      expect.stringContaining('incidentId=incident'),
      expect.anything(),
    ),
  );
});
it('requires a rework reason and posts the reviewed version once', async () => {
  const original = mocks.request.getMockImplementation()!;
  mocks.request.mockImplementation(async (path: string, init?: RequestInit) => {
    if (path === '/api/v1/work-orders/work')
      return {
        id: 'work',
        incidentId: 'incident',
        locationId: 'location',
        description: 'Repair pipe',
        expectedOutcome: 'Repair',
        assignmentMode: 'DirectExecution',
        directCostLimit: 100000,
        status: 'PendingVerification',
        completionActivityId: 'submit-1',
        completionSubmittedAt: '2026-11-10T04:00:00Z',
        result: 'Đã thay dây cấp nước và kiểm tra không còn rò rỉ.',
        actualCost: 85000,
        targetCompletionAt: '2026-11-10T03:00:00Z',
        version: 9,
      };
    if (path === '/api/v1/work-orders/work/history?page=1&pageSize=20')
      return {
        items: [
          {
            id: 'submit-1',
            action: 'submit',
            note: 'Đã thay dây cấp nước và kiểm tra không còn rò rỉ.',
            occurredAt: '2026-11-10T04:00:00Z',
            actorId: 'staff-1',
          },
        ],
        totalCount: 1,
      };
    if (path === '/api/v1/work-orders/work/evidence')
      return [
        {
          id: 'completion-photo',
          workOrderId: 'work',
          activityId: 'submit-1',
          kind: 'Completion',
          length: 120,
          contentType: 'image/png',
        },
      ];
    if (path.endsWith('/rework') && init?.method === 'POST')
      return { incidentId: 'incident', workOrderId: 'work' };
    return original(path, init);
  });
  mount(<WorkOrderDetail id="work" />);
  const rework = await screen.findByRole('button', { name: 'Yêu cầu làm lại' });
  await vi.waitFor(() => expect(rework).toBeEnabled());
  fireEvent.click(rework);
  const dialog = screen.getByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Xác nhận' }));
  expect(await within(dialog).findByText('Nhập lý do làm lại.')).toBeInTheDocument();
  expect(mocks.request.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(0);
  fireEvent.change(within(dialog).getByLabelText(/Lý do làm lại/), {
    target: { value: '   ' },
  });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Xác nhận' }));
  expect(mocks.request.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(0);
  fireEvent.change(within(dialog).getByLabelText(/Lý do làm lại/), {
    target: { value: '  Còn rò  ' },
  });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Xác nhận' }));
  fireEvent.click(within(dialog).getByRole('button', { name: 'Xác nhận' }));
  await vi.waitFor(() =>
    expect(mocks.request.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1),
  );
  const call = mocks.request.mock.calls.find(([, init]) => init?.method === 'POST')!;
  expect(JSON.parse(call[1].body)).toEqual({
    version: 9,
    note: 'Còn rò',
  });
});
it('does not display rounded financial values beyond JavaScript exact integers', () => {
  expect(formatIncidentMoney(9007199254740992)).toBe('Cần đối chiếu số tiền trên chứng từ.');
  expect(formatIncidentMoney(null)).toBe('Chưa có');
  expect(formatIncidentMoney(100000)).toMatch(/^100\.000\s₫$/);
});
it('groups photos only by exact activity ID, deduplicates them, and keeps null legacy photos separate from other pages', async () => {
  const original = mocks.request.getMockImplementation()!;
  const first = {
    id: 'activity-1',
    action: 'progress',
    note: 'Đã kiểm tra đường ống',
    actorId: 'staff-1',
    occurredAt: '2026-11-28T10:00:00Z',
  };
  const second = {
    id: 'activity-2',
    action: 'submit',
    note: 'Đã gửi nghiệm thu',
    actorId: 'owner',
    occurredAt: '2026-11-28T11:00:00Z',
  };
  const verified = {
    id: 'activity-verified',
    action: 'verified',
    note: 'Owner đã nghiệm thu',
    actorId: 'owner',
    occurredAt: '2026-11-28T12:00:00Z',
  };
  const later = {
    id: 'activity-later',
    action: 'blocker',
    note: 'Vướng mắc trước đó',
    actorId: null,
    occurredAt: '2026-11-27T09:00:00Z',
  };
  const proof = {
    id: 'proof-first',
    activityId: first.id,
    workOrderId: 'work',
    kind: 'Inspection',
    length: 12,
    contentType: 'image/png',
  };
  mocks.request.mockImplementation(async (path: string, init?: RequestInit, type?: string) => {
    if (path === '/api/v1/work-orders/work')
      return {
        id: 'work',
        incidentId: null,
        locationId: 'location',
        assignedStaffId: 'staff-1',
        assignedStaffName: 'Nhân viên A',
        status: 'Verified',
        expectedOutcome: 'Sửa ống nước',
        targetCompletionAt: '2027-01-01T03:00:00Z',
        version: 4,
      };
    if (path.startsWith('/api/v1/work-orders/work/history?'))
      return {
        items: path.includes('page=2&') ? [later] : [verified, second, first],
        totalCount: 21,
      };
    if (path === '/api/v1/work-orders/work/evidence')
      return [
        proof,
        { ...proof },
        { ...proof, id: 'proof-second', activityId: second.id, kind: 'Completion' },
        { ...proof, id: 'proof-later', activityId: later.id, kind: 'Before' },
        { ...proof, id: 'proof-legacy', activityId: null, kind: 'After' },
      ];
    if (type === 'blob') throw { status: 403 };
    return original(path, init);
  });
  mount(<WorkOrderDetail id="work" />);
  await screen.findByRole('heading', { name: 'Sửa ống nước' });
  expect(
    mocks.request.mock.calls.some(
      ([path]) => path.includes('/work/history?') || path.includes('/work/evidence'),
    ),
  ).toBe(false);
  fireEvent.click(screen.getByRole('tab', { name: 'Tiến độ' }));
  const progress = await screen.findByRole('article', { name: 'Đã cập nhật tiến độ' });
  const completion = screen.getByRole('article', { name: 'Đã gửi yêu cầu nghiệm thu' });
  const accepted = screen.getByRole('article', { name: 'Đã xác minh hoàn tất' });
  expect(within(progress).getByText(/Nhân viên A/)).toBeVisible();
  expect(within(progress).getByText(first.note)).toBeVisible();
  const progressColor = getComputedStyle(within(progress).getByText('Đã cập nhật tiến độ')).color;
  const submitColor = getComputedStyle(
    within(completion).getByText('Đã gửi yêu cầu nghiệm thu'),
  ).color;
  const acceptedColor = getComputedStyle(within(accepted).getByText('Đã xác minh hoàn tất')).color;
  expect(new Set([progressColor, submitColor, acceptedColor]).size).toBe(3);
  expect(within(completion).getByText(/Owner/)).toBeVisible();
  expect(await within(progress).findAllByRole('button', { name: 'Xem Ảnh kiểm tra' })).toHaveLength(
    1,
  );
  expect(within(progress).queryByRole('button', { name: 'Xem Ảnh kết quả sửa chữa' })).toBeNull();
  expect(
    within(completion).getByRole('button', { name: 'Xem Ảnh kết quả sửa chữa' }),
  ).toBeVisible();
  expect(screen.getByText('Ảnh chưa gắn hoạt động')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Xem Ảnh sau sửa chữa' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Xem Ảnh trước sửa chữa' })).toBeNull();
  expect(mocks.request.mock.calls.some(([path]) => path.endsWith('/proof-later'))).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Trang sau' }));
  const laterCard = await screen.findByRole('article', { name: 'Đã ghi nhận vướng mắc' });
  const blockerColor = getComputedStyle(within(laterCard).getByText('Đã ghi nhận vướng mắc')).color;
  expect(new Set([progressColor, submitColor, acceptedColor, blockerColor]).size).toBe(4);
  expect(within(laterCard).getByRole('button', { name: 'Xem Ảnh trước sửa chữa' })).toBeVisible();
  expect(screen.queryByText('Ảnh chưa gắn hoạt động')).toBeNull();
});

it('shows Staff-submitted completion details and Owner confirms with version only', async () => {
  const original = mocks.request.getMockImplementation()!;
  mocks.request.mockImplementation(async (path: string, init?: RequestInit, type?: string) => {
    if (path === '/api/v1/work-orders/work')
      return {
        id: 'work',
        incidentId: 'incident',
        locationId: 'location',
        roomId: 'room',
        assetId: 'asset',
        assignedStaffId: 'staff-1',
        status: 'PendingVerification',
        assignmentMode: 'ProposalRequired',
        estimatedCost: 100000,
        result: 'Đã thay dây cấp nước và kiểm tra không còn rò rỉ.',
        actualCost: 85000,
        costVarianceReason: 'Sử dụng linh kiện còn trong kho.',
        assetStatusAfter: 'Active',
        assetConditionAfter: 'Đã thay mới, hoạt động bình thường.',
        completionActivityId: 'submit-1',
        completionSubmittedAt: '2026-11-10T04:00:00Z',
        description: 'Sửa ống nước',
        expectedOutcome: 'Ống không rò',
        targetCompletionAt: '2027-01-01T03:00:00Z',
        version: 9,
      };
    if (path === '/api/v1/work-orders/work/history?page=1&pageSize=20')
      return {
        items: [
          {
            id: 'submit-1',
            action: 'submit',
            note: 'Đã thay dây cấp nước và kiểm tra không còn rò rỉ.',
            occurredAt: '2026-11-10T04:00:00Z',
            actorId: 'staff-1',
            actorDisplayName: 'Nhân viên A',
          },
        ],
        totalCount: 1,
      };
    if (path === '/api/v1/work-orders/work/evidence')
      return [
        {
          id: 'completion-photo',
          workOrderId: 'work',
          activityId: 'submit-1',
          kind: 'Completion',
          length: 120,
          contentType: 'image/png',
        },
      ];
    if (type === 'blob') return new Blob(['evidence'], { type: 'image/png' });
    if (path.endsWith('/verify') && init?.method === 'POST') return { workOrderId: 'work' };
    return original(path, init);
  });
  mount(<WorkOrderDetail id="work" />);
  const verify = await screen.findByRole('button', { name: 'Xác nhận nghiệm thu' });
  await vi.waitFor(() => expect(verify).toBeEnabled());
  fireEvent.click(verify);
  const dialog = await screen.findByRole('dialog', {
    name: 'Xác nhận nghiệm thu kết quả sửa chữa',
  });
  expect(within(dialog).getByText('Chi phí thực tế Staff gửi')).toBeVisible();
  expect(within(dialog).getByText('85.000 ₫')).toBeVisible();
  expect(within(dialog).getByText('Sử dụng linh kiện còn trong kho.')).toBeVisible();
  expect(within(dialog).getByText('Đã thay mới, hoạt động bình thường.')).toBeVisible();
  expect(within(dialog).getByRole('button', { name: 'Xem Ảnh kết quả sửa chữa' })).toBeVisible();
  expect(within(dialog).queryByLabelText(/Chi phí thực tế/)).not.toBeInTheDocument();
  expect(within(dialog).queryByLabelText(/Kết quả xác minh/)).not.toBeInTheDocument();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Xác nhận' }));
  await vi.waitFor(() =>
    expect(
      mocks.request.mock.calls.some(
        ([path, init]) => path.endsWith('/verify') && init?.method === 'POST',
      ),
    ).toBe(true),
  );
  const call = mocks.request.mock.calls.find(
    ([path, init]) => path.endsWith('/verify') && init?.method === 'POST',
  )!;
  expect(JSON.parse(call[1].body)).toEqual({ version: 9 });
});
it.each([true, false, null])(
  'shows cost adjustments only in the costs tab and allows pending decisions (%s)',
  async (approve) => {
    const original = mocks.request.getMockImplementation()!;
    mocks.request.mockImplementation(async (path: string, init?: RequestInit) => {
      if (path === '/api/v1/work-orders/work')
        return {
          id: 'work',
          incidentId: 'incident',
          locationId: 'location',
          roomId: 'room',
          assignedStaffId: 'staff-1',
          status: approve === null ? 'Verified' : 'InProgress',
          assignmentMode: 'ProposalRequired',
          description: 'Sửa ống nước',
          estimatedCost: 100000,
          effectiveCostLimit: approve === null ? 150000 : 100000,
          expectedOutcome: 'Ống không rò',
          version: 9,
          targetCompletionAt: '2027-01-01T03:00:00Z',
          costAdjustments: [
            {
              id: 'adjustment-1',
              previousCost: 100000,
              requestedCost: 150000,
              reason: 'Thay linh kiện',
              status: approve === null ? 'Approved' : 'Pending',
              requestedAt: '2026-11-10T04:00:00Z',
            },
          ],
        };
      if (path.endsWith('/cost-adjustments/adjustment-1/decision') && init?.method === 'POST')
        return { workOrderId: 'work' };
      return original(path, init);
    });
    mount(<WorkOrderDetail id="work" />);
    await screen.findByRole('tab', { name: 'Tổng quan' });
    expect(screen.queryByText('Phê duyệt bổ sung chi phí')).not.toBeInTheDocument();
    expect(screen.queryByText('Thay linh kiện')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Phương án & sửa chữa' }));
    expect(screen.queryByText('Phê duyệt bổ sung chi phí')).not.toBeInTheDocument();
    expect(screen.queryByText('Thay linh kiện')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Tiến độ' }));
    expect(screen.queryByText('Phê duyệt bổ sung chi phí')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Chi phí' }));
    expect(screen.getByText('Phê duyệt bổ sung chi phí')).toBeVisible();
    expect(screen.getByText('Thay linh kiện')).toBeVisible();
    if (approve === null) {
      expect(screen.getByText('Đã duyệt')).toBeVisible();
      expect(
        screen.queryByRole('button', { name: 'Duyệt bổ sung chi phí' }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Từ chối bổ sung chi phí' }),
      ).not.toBeInTheDocument();
      return;
    }
    const title = approve ? 'Duyệt bổ sung chi phí' : 'Từ chối bổ sung chi phí';
    const decision = await screen.findByRole('button', { name: title });
    await vi.waitFor(() => expect(decision).toBeEnabled());
    fireEvent.click(decision);
    const dialog = await screen.findByRole('dialog', { name: title });
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Đã xem báo giá' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Xác nhận' }));
    await vi.waitFor(() =>
      expect(
        mocks.request.mock.calls.some(
          ([path, init]) =>
            path.endsWith('/cost-adjustments/adjustment-1/decision') && init?.method === 'POST',
        ),
      ).toBe(true),
    );
    const call = mocks.request.mock.calls.find(
      ([path, init]) =>
        path.endsWith('/cost-adjustments/adjustment-1/decision') && init?.method === 'POST',
    )!;
    expect(JSON.parse(call[1].body)).toEqual({ version: 9, approve, reason: 'Đã xem báo giá' });
  },
);
it('lets Owner request rework for a legacy pending submission but blocks verification without new fields', async () => {
  const original = mocks.request.getMockImplementation()!;
  mocks.request.mockImplementation(async (path: string, init?: RequestInit) => {
    if (path === '/api/v1/work-orders/work')
      return {
        id: 'work',
        incidentId: 'incident',
        locationId: 'location',
        status: 'PendingVerification',
        assignmentMode: 'ProposalRequired',
        result: 'Kết quả từ lần gửi theo quy trình cũ.',
        actualCost: null,
        completionActivityId: 'legacy-submit',
        completionSubmittedAt: null,
        targetCompletionAt: '2026-11-10T05:00:00Z',
        version: 11,
      };
    if (path === '/api/v1/work-orders/work/history?page=1&pageSize=20')
      return {
        items: [
          {
            id: 'legacy-submit',
            action: 'submit',
            note: 'Kết quả từ lần gửi theo quy trình cũ.',
            occurredAt: '2026-11-10T04:00:00Z',
            actorId: 'staff-1',
          },
        ],
        totalCount: 1,
      };
    if (path === '/api/v1/work-orders/work/evidence') return [];
    if (path.endsWith('/rework') && init?.method === 'POST') return { workOrderId: 'work' };
    return original(path, init);
  });
  mount(<WorkOrderDetail id="work" />);
  expect(
    await screen.findByText(/Lần gửi này chưa đủ dữ liệu nghiệm thu theo quy trình hiện tại/),
  ).toBeVisible();
  const verify = screen.getByRole('button', { name: 'Xác nhận nghiệm thu' });
  const rework = screen.getByRole('button', { name: 'Yêu cầu làm lại' });
  expect(verify).toBeDisabled();
  await vi.waitFor(() => expect(rework).toBeEnabled());
  expect(rework).toBeEnabled();
  fireEvent.click(rework);
  const dialog = screen.getByRole('dialog', { name: 'Yêu cầu làm lại' });
  fireEvent.change(within(dialog).getByLabelText(/Lý do làm lại/), {
    target: { value: 'Vui lòng gửi lại đầy đủ chi phí và ảnh nghiệm thu.' },
  });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Xác nhận' }));
  await vi.waitFor(() =>
    expect(
      mocks.request.mock.calls.some(
        ([path, init]) => path.endsWith('/rework') && init?.method === 'POST',
      ),
    ).toBe(true),
  );
  const call = mocks.request.mock.calls.find(
    ([path, init]) => path.endsWith('/rework') && init?.method === 'POST',
  )!;
  expect(JSON.parse(call[1].body)).toEqual({
    version: 11,
    note: 'Vui lòng gửi lại đầy đủ chi phí và ảnh nghiệm thu.',
  });
});
it('chooses a duplicate reference by code and excludes itself or mismatched Room records', async () => {
  const change = vi.fn();
  mocks.request.mockResolvedValue({
    items: [
      { ...incident, id: 'self', roomId: null, assetId: null },
      { ...incident, id: 'other-room', code: 'WRONG', roomId: 'outside', assetId: null },
      { ...incident, id: 'candidate', code: 'INC-ORIGINAL', roomId: null, assetId: null },
    ],
    totalCount: 3,
  });
  mount(
    <IncidentReferenceField
      scope={{ id: 'self', locationId: 'location', roomId: null, assetId: null }}
      change={change}
      disabled={false}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Chọn sự cố gốc' }));
  const dialog = screen.getByRole('dialog', { name: 'Chọn sự cố gốc cùng phạm vi' });
  fireEvent.click(await within(dialog).findByRole('button', { name: 'Chọn sự cố này' }));
  expect(change).toHaveBeenCalledWith('candidate');
  expect(screen.queryByText('WRONG')).not.toBeInTheDocument();
});
