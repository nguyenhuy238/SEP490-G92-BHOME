import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import { PublicRoomsWorkspace } from './PublicRoomsWorkspace';
import { PublicContentApiPage } from './PublicContentApiPage';

const mocks = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('../meters/useMeterApi', () => ({ useMeterApi: () => ({ request: mocks.request }) }));
vi.mock('../../../../../packages/client-core/src/auth', () => ({
  useAuth: () => ({ session: { userId: 'owner', roles: ['Owner'] } }),
}));
const a = {
  roomId: 'room-a',
  roomNumber: 'A1',
  version: 3,
  description: '',
  amenities: [],
  indicativePrice: null,
  photos: [],
  published: false,
  publicationStatus: 'Draft',
};
const b = {
  roomId: 'room-b',
  roomNumber: 'B2',
  version: 6,
  description: 'Mô tả phòng nguồn',
  amenities: ['Wifi'],
  indicativePrice: 2000000,
  photos: [{ index: 0 }],
  published: true,
  publicationStatus: 'Published',
};
const defaults = [
  {
    id: 'defaults-a',
    version: 4,
    status: 'Recorded',
    data: {
      name: 'Loại Studio',
      description: 'Mô tả tham khảo',
      defaults: { capacity: 2, area: 22, amenities: ['Wifi'], referenceRent: 2200000 },
    },
  },
];
const preview = {
  previewHash: 'synthetic-preview',
  rooms: [
    {
      roomId: 'room-a',
      roomNumber: 'A1',
      currentVersion: 3,
      status: 'Ready',
      issue: null,
      changes: [
        { field: 'description', oldValue: '', newValue: 'Mô tả tham khảo', conflict: false },
      ],
    },
  ],
};
function show(
  onTemplateBlocked?: (blocked: boolean) => void,
  page = false,
  initiallyUnavailable = false,
) {
  let roomsUnavailable = initiallyUnavailable;
  let roomVersion = a.version;
  let template = {
    locationId: 'location',
    roomTypeId: 'defaults-a',
    version: 4,
    publicOverride: {
      description: 'Custom template',
      amenities: ['Wifi'],
      indicativePrice: null as number | null,
    },
  };
  let stale = false;
  let release: (() => void) | undefined;
  let pending: Promise<void> | undefined;
  let bulkPending: Promise<void> | undefined;
  let releaseBulk: (() => void) | undefined;
  mocks.request.mockImplementation(async (path: string, init?: RequestInit) => {
    if (path.startsWith('/api/v1/locations?'))
      return {
        items: [
          { id: 'location', name: 'Cơ sở A' },
          { id: 'other', name: 'Cơ sở B' },
        ],
        totalCount: 2,
      };
    if (path.endsWith('/public-content/locations/location'))
      return {
        locationId: 'location',
        name: 'Cơ sở A',
        summary: 'Summary',
        amenities: [],
        photos: [],
        published: false,
        version: 1,
        publishedAt: null,
      };
    if (path.endsWith('/room-types/defaults-a')) {
      if (init?.method === 'PUT') {
        if (pending) await pending;
        if (stale) throw { status: 409 };
        const { expectedVersion, ...publicOverride } = JSON.parse(String(init.body));
        expect(expectedVersion).toBe(template.version);
        template = { ...template, version: template.version + 1, publicOverride };
      }
      return template;
    }
    if (path.endsWith('/rooms/bulk/preview')) {
      if (bulkPending) await bulkPending;
      return {
        ...preview,
        rooms: preview.rooms.map((row) => ({ ...row, currentVersion: roomVersion })),
      };
    }
    if (path.endsWith('/rooms/bulk/apply')) {
      if (bulkPending) await bulkPending;
      return {
        rooms: preview.rooms.map((r) => ({ ...r, status: 'Applied' })),
      };
    }
    if (path.endsWith('/room-defaults')) return defaults;
    if (path.endsWith('/suggestions'))
      return {
        rooms: [
          { roomId: 'room-a', roomTypeId: 'defaults-a' },
          { roomId: 'room-b', roomTypeId: 'different-type' },
        ],
      };
    if (path.endsWith('/rooms')) {
      if (roomsUnavailable) throw { status: 503 };
      return [{ ...a, version: roomVersion }, b];
    }
    throw new Error(`unexpected request: ${path}`);
  });
  render(
    <QueryClientProvider
      client={
        new QueryClient({
          defaultOptions: { queries: { retry: false } },
        })
      }
    >
      {page ? (
        <PublicContentApiPage />
      ) : (
        <PublicRoomsWorkspace
          location="location"
          onEdit={vi.fn()}
          onTemplateBlocked={onTemplateBlocked}
        />
      )}
    </QueryClientProvider>,
  );
  return {
    failRooms: () => {
      roomsUnavailable = true;
    },
    restoreRooms: (version = a.version) => {
      roomsUnavailable = false;
      roomVersion = version;
    },
    pauseBulk: () => {
      bulkPending = new Promise<void>((resolve) => {
        releaseBulk = resolve;
      });
    },
    releaseBulk: () => {
      releaseBulk?.();
      bulkPending = undefined;
    },
    stale: () => {
      stale = true;
      template = {
        ...template,
        version: 5,
        publicOverride: { ...template.publicOverride, description: 'Concurrent template' },
      };
    },
    allowSave: () => {
      stale = false;
    },
    pauseSave: () => {
      pending = new Promise<void>((resolve) => {
        release = resolve;
      });
    },
    releaseSave: () => {
      release?.();
      pending = undefined;
    },
  };
}
async function selectOption(label: string, name: string) {
  fireEvent.mouseDown(screen.getByRole('combobox', { name: label }));
  fireEvent.click(await screen.findByRole('option', { name }));
}
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

it('distinguishes a failed room list from an empty property and recovers on retry', async () => {
  const fixture = show(undefined, false, true);
  await screen.findByText('Chưa tải được danh sách phòng. Tải lại để xem dữ liệu.');
  await screen.findByText('Không thể tải danh sách phòng.');
  expect(screen.queryByText('Chưa có phòng tại cơ sở.')).not.toBeInTheDocument();
  expect(screen.getAllByText('—')).toHaveLength(4);
  expect(screen.getByRole('button', { name: 'Xem trước thay đổi' })).toBeDisabled();
  expect(screen.getByLabelText('Chọn tối đa 100 phòng')).toBeDisabled();
  fixture.restoreRooms();
  const reload = screen.getByRole('button', { name: 'Tải lại danh sách' });
  await waitFor(() => expect(reload).toBeEnabled());
  fireEvent.click(reload);
  const room = await screen.findByLabelText('Chọn phòng A1');
  await waitFor(() => expect(room).toBeEnabled());
  expect(screen.getByText('Danh sách phòng · 2/2 phòng')).toBeVisible();
});

it('invalidates a preview on failed refresh, keeps selected rooms and previews the fresh version', async () => {
  const fixture = show();
  fireEvent.click(await screen.findByLabelText('Chọn phòng A1'));
  await selectOption('Loại phòng', 'Loại Studio');
  fireEvent.click(screen.getByRole('button', { name: 'Xem trước thay đổi' }));
  const apply = await screen.findByRole('button', { name: 'Xác nhận áp dụng thay đổi' });
  await waitFor(() => expect(apply).toBeEnabled());
  const reload = screen.getByRole('button', { name: 'Tải lại danh sách' });
  expect(reload).toBeEnabled();
  const readsBefore = mocks.request.mock.calls.filter(([path]) => path.endsWith('/rooms')).length;
  fixture.failRooms();
  fireEvent.click(reload);
  await screen.findByText(/Danh sách đang hiển thị dữ liệu lần tải trước/);
  expect(mocks.request.mock.calls.filter(([path]) => path.endsWith('/rooms'))).toHaveLength(
    readsBefore + 1,
  );
  expect(screen.getByLabelText('Chọn phòng A1')).toBeChecked();
  expect(screen.getByRole('button', { name: 'Xem trước thay đổi' })).toBeDisabled();
  expect(
    screen.queryByRole('button', { name: 'Xác nhận áp dụng thay đổi' }),
  ).not.toBeInTheDocument();
  expect(mocks.request.mock.calls.filter(([path]) => path.endsWith('/apply'))).toHaveLength(0);
  expect(mocks.request.mock.calls.filter(([path]) => path.endsWith('/preview'))).toHaveLength(1);
  fixture.restoreRooms(7);
  await waitFor(() => expect(reload).toBeEnabled());
  fireEvent.click(reload);
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Xem trước thay đổi' })).toBeEnabled(),
  );
  expect(screen.getByLabelText('Chọn phòng A1')).toBeChecked();
  fireEvent.click(screen.getByRole('button', { name: 'Xem trước thay đổi' }));
  const freshApply = await screen.findByRole('button', { name: 'Xác nhận áp dụng thay đổi' });
  await waitFor(() => expect(freshApply).toBeEnabled());
  const requests = mocks.request.mock.calls.filter(([path]) => path.endsWith('/preview'));
  expect(requests).toHaveLength(2);
  expect(JSON.parse(requests[1][1].body).targets).toEqual([
    { roomId: 'room-a', expectedVersion: 7 },
  ]);
});

it('previews room-default changes and requires explicit approval to apply without publishing', async () => {
  show();
  fireEvent.click(await screen.findByLabelText('Chọn phòng A1'));
  await selectOption('Loại phòng', 'Loại Studio');
  fireEvent.click(screen.getByRole('button', { name: 'Xem trước thay đổi' }));
  await screen.findByText('Mô tả tham khảo');
  expect(mocks.request.mock.calls.filter(([path]) => path.endsWith('/apply'))).toHaveLength(0);
  const sent = mocks.request.mock.calls.find(([path]) => path.endsWith('/preview'));
  expect(JSON.parse(sent![1].body)).toMatchObject({
    mode: 'RoomDefaults',
    sourceId: 'defaults-a',
    sourceVersion: 4,
    fillEmptyOnly: true,
    targets: [{ roomId: 'room-a', expectedVersion: 3 }],
  });
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận áp dụng thay đổi' }));
  await waitFor(() =>
    expect(mocks.request.mock.calls.some(([path]) => path.endsWith('/apply'))).toBe(true),
  );
  const apply = mocks.request.mock.calls.find(([path]) => path.endsWith('/apply'));
  expect(JSON.parse(apply![1].body).previewHash).toBe('synthetic-preview');
  expect(mocks.request.mock.calls.some(([path]) => path.endsWith('/publish'))).toBe(false);
  expect(await screen.findByText(/Đã áp dụng 1 phòng/)).toBeVisible();
  expect(
    within(screen.getByRole('table', { name: 'Kết quả xử lý từng phòng' })).getByText('Đã áp dụng'),
  ).toBeVisible();
});

it('copies only selected fields from another room and shows the overwrite warning', async () => {
  show();
  fireEvent.click(await screen.findByLabelText('Chọn phòng A1'));
  await selectOption('Cách áp dụng', 'Sao chép từ phòng khác');
  await selectOption('Phòng nguồn', 'Phòng B2');
  fireEvent.click(screen.getByRole('checkbox', { name: 'Giá tham khảo' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Tiện nghi' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Chỉ điền những trường còn trống' }));
  fireEvent.click(screen.getByRole('button', { name: 'Xem trước thay đổi' }));
  await screen.findByRole('table', { name: 'Xem trước thay đổi hàng loạt' });
  const sent = mocks.request.mock.calls.find(([path]) => path.endsWith('/preview'));
  expect(JSON.parse(sent![1].body)).toMatchObject({
    mode: 'Room',
    sourceId: 'room-b',
    sourceVersion: 6,
    fields: ['description'],
    fillEmptyOnly: false,
  });
  expect(
    within(screen.getByRole('table', { name: 'Xem trước thay đổi hàng loạt' })).getByText(
      'Mô tả tham khảo',
    ),
  ).toBeVisible();
});
it('selects only visible rooms after filtering and previews their versions', async () => {
  show();
  await screen.findByLabelText('Chọn phòng A1');
  fireEvent.change(screen.getByLabelText('Tìm số phòng'), { target: { value: 'A1' } });
  expect(screen.queryByLabelText('Chọn phòng B2')).not.toBeInTheDocument();
  fireEvent.click(screen.getByLabelText('Chọn tối đa 100 phòng'));
  await selectOption('Loại phòng', 'Loại Studio');
  fireEvent.click(screen.getByRole('button', { name: 'Xem trước thay đổi' }));
  await screen.findByRole('table', { name: 'Xem trước thay đổi hàng loạt' });
  const sent = mocks.request.mock.calls.find(([path]) => path.endsWith('/preview'));
  expect(JSON.parse(sent![1].body).targets).toEqual([{ roomId: 'room-a', expectedVersion: 3 }]);
});
it('prepares a reusable type template for matching rooms only with overrides preserved', async () => {
  show();
  await screen.findByLabelText('Chọn phòng B2');
  fireEvent.click(screen.getByLabelText('Chọn phòng B2'));
  await selectOption('Lọc theo loại phòng', 'Loại Studio');
  expect(screen.queryByLabelText('Chọn phòng B2')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Chuẩn bị áp dụng mẫu cho phòng cùng loại' }));
  expect(screen.getByLabelText('Chọn phòng A1')).toBeChecked();
  fireEvent.click(screen.getByRole('button', { name: 'Xem trước thay đổi' }));
  await screen.findByRole('table', { name: 'Xem trước thay đổi hàng loạt' });
  const sent = mocks.request.mock.calls.find(([path]) => path.endsWith('/preview'));
  expect(JSON.parse(sent![1].body)).toMatchObject({
    mode: 'RoomDefaults',
    sourceId: 'defaults-a',
    sourceVersion: 4,
    fillEmptyOnly: true,
    targets: [{ roomId: 'room-a', expectedVersion: 3 }],
  });
  expect(mocks.request.mock.calls.some(([path]) => path.endsWith('/apply'))).toBe(false);
});
it('loads and persists the nested public override DTO using its version without changing rooms', async () => {
  show();
  await screen.findByLabelText('Chọn phòng A1');
  await selectOption('Lọc theo loại phòng', 'Loại Studio');
  const input = await screen.findByLabelText('Mô tả mẫu công khai');
  expect(input).toHaveValue('Custom template');
  fireEvent.change(input, { target: { value: 'New custom template' } });
  fireEvent.click(screen.getByRole('button', { name: 'Lưu mẫu công khai' }));
  await waitFor(() =>
    expect(
      mocks.request.mock.calls.filter(
        ([path, init]) => path.endsWith('/room-types/defaults-a') && init?.method === 'PUT',
      ),
    ).toHaveLength(1),
  );
  const write = mocks.request.mock.calls.find(
    ([path, init]) => path.endsWith('/room-types/defaults-a') && init?.method === 'PUT',
  )!;
  expect(JSON.parse(write[1].body)).toEqual({
    description: 'New custom template',
    amenities: ['Wifi'],
    indicativePrice: null,
    expectedVersion: 4,
  });
  await waitFor(() =>
    expect(screen.getByLabelText('Mô tả mẫu công khai')).toHaveValue('New custom template'),
  );
  expect(mocks.request.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(0);
});
it('blocks outer location and tab navigation while a template is dirty or saving', async () => {
  const fixture = show(undefined, true);
  const picker = await screen.findByRole('combobox');
  fireEvent.mouseDown(picker);
  fireEvent.click(await screen.findByRole('option', { name: /Cơ sở A/ }));
  fireEvent.click(await screen.findByRole('tab', { name: 'Theo phòng' }));
  await screen.findByLabelText('Chọn phòng A1');
  await selectOption('Lọc theo loại phòng', 'Loại Studio');
  const input = await screen.findByLabelText('Mô tả mẫu công khai');
  fireEvent.change(input, { target: { value: 'Unsaved template' } });
  fireEvent.click(screen.getByRole('tab', { name: 'Theo cơ sở' }));
  expect(screen.getByRole('tab', { name: 'Theo phòng' })).toHaveAttribute('aria-selected', 'true');
  expect(input).toHaveValue('Unsaved template');
  fireEvent.mouseDown(picker);
  fireEvent.click(await screen.findByRole('option', { name: /Cơ sở B/ }));
  expect(input).toHaveValue('Unsaved template');
  fixture.pauseSave();
  fireEvent.click(screen.getByRole('button', { name: 'Lưu mẫu công khai' }));
  await waitFor(() => expect(input).toBeDisabled());
  fireEvent.click(screen.getByRole('tab', { name: 'Theo cơ sở' }));
  expect(screen.getByRole('tab', { name: 'Theo phòng' })).toHaveAttribute('aria-selected', 'true');
  fixture.releaseSave();
  await waitFor(() => expect(input).toBeEnabled());
  fireEvent.click(screen.getByRole('tab', { name: 'Theo cơ sở' }));
  await screen.findByLabelText('Mô tả cơ sở');
});
it('reloads a stale template without discarding edits and rebases only on explicit choice', async () => {
  const fixture = show();
  await screen.findByLabelText('Chọn phòng A1');
  await selectOption('Lọc theo loại phòng', 'Loại Studio');
  const input = await screen.findByLabelText('Mô tả mẫu công khai');
  fireEvent.change(input, { target: { value: 'My template draft' } });
  fixture.stale();
  fireEvent.click(screen.getByRole('button', { name: 'Lưu mẫu công khai' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Tải lại mẫu để đối chiếu' }));
  await screen.findByText('Concurrent template');
  expect(input).toHaveValue('My template draft');
  expect(screen.getByRole('button', { name: 'Lưu mẫu công khai' })).toBeDisabled();
  fixture.allowSave();
  fireEvent.click(screen.getByRole('button', { name: 'Giữ chỉnh sửa của tôi và xem xét lưu lại' }));
  fireEvent.click(screen.getByRole('button', { name: 'Lưu mẫu công khai' }));
  await waitFor(() =>
    expect(mocks.request.mock.calls.filter(([, init]) => init?.method === 'PUT')).toHaveLength(2),
  );
  const versions = mocks.request.mock.calls
    .filter(([, init]) => init?.method === 'PUT')
    .map(([, init]) => JSON.parse(init.body).expectedVersion);
  expect(versions).toEqual([4, 5]);
  expect(input).toHaveValue('My template draft');
});
it('locks selection, filters, mode and outer navigation during delayed preview, then unlocks with matching results', async () => {
  const fixture = show(undefined, true);
  const picker = await screen.findByRole('combobox');
  fireEvent.mouseDown(picker);
  fireEvent.click(await screen.findByRole('option', { name: /Cơ sở A/ }));
  fireEvent.click(await screen.findByRole('tab', { name: 'Theo phòng' }));
  fireEvent.click(await screen.findByLabelText('Chọn phòng A1'));
  await selectOption('Loại phòng', 'Loại Studio');
  fixture.pauseBulk();
  fireEvent.click(screen.getByRole('button', { name: 'Xem trước thay đổi' }));
  await screen.findByText(/Đang xử lý hàng loạt/);
  expect(screen.getByLabelText('Chọn phòng A1')).toBeDisabled();
  expect(screen.getByLabelText('Chọn phòng B2')).toBeDisabled();
  expect(screen.getByLabelText('Chọn tối đa 100 phòng')).toBeDisabled();
  expect(screen.getByLabelText('Tìm số phòng')).toBeDisabled();
  for (const name of ['Lọc trạng thái', 'Lọc theo loại phòng', 'Cách áp dụng', 'Loại phòng'])
    expect(screen.getByRole('combobox', { name })).toHaveAttribute('aria-disabled', 'true');
  expect(screen.getByRole('checkbox', { name: 'Chỉ điền những trường còn trống' })).toBeDisabled();
  expect(screen.getByRole('checkbox', { name: 'Giá tham khảo' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Bỏ chọn tất cả' })).toBeDisabled();
  expect(screen.getByRole('tab', { name: 'Theo cơ sở' })).toBeDisabled();
  fireEvent.click(screen.getByRole('tab', { name: 'Theo cơ sở' }));
  fireEvent.mouseDown(picker);
  fireEvent.click(await screen.findByRole('option', { name: /Cơ sở B/ }));
  expect(screen.getByRole('tab', { name: 'Theo phòng' })).toHaveAttribute('aria-selected', 'true');
  expect(screen.getByLabelText('Chọn phòng A1')).toBeChecked();
  fixture.releaseBulk();
  const table = await screen.findByRole('table', { name: 'Xem trước thay đổi hàng loạt' });
  expect(within(table).getByText('A1')).toBeVisible();
  await waitFor(() => expect(screen.getByLabelText('Chọn phòng B2')).toBeEnabled());
  fireEvent.click(screen.getByLabelText('Chọn phòng B2'));
  expect(
    screen.queryByRole('table', { name: 'Xem trước thay đổi hàng loạt' }),
  ).not.toBeInTheDocument();
  expect(mocks.request.mock.calls.filter(([p]) => p.endsWith('/preview'))).toHaveLength(1);
});
it('locks template and manual bulk inputs during delayed apply and keeps the approved request intact', async () => {
  const fixture = show();
  await screen.findByLabelText('Chọn phòng A1');
  await selectOption('Lọc theo loại phòng', 'Loại Studio');
  await screen.findByLabelText('Mô tả mẫu công khai');
  fireEvent.click(screen.getByLabelText('Chọn phòng A1'));
  await selectOption('Cách áp dụng', 'Chỉnh sửa hàng loạt');
  fireEvent.change(screen.getByRole('textbox', { name: 'Mô tả phòng' }), {
    target: { value: 'Approved bulk description' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Xem trước thay đổi' }));
  const apply = await screen.findByRole('button', { name: 'Xác nhận áp dụng thay đổi' });
  await waitFor(() => expect(apply).toBeEnabled());
  fixture.pauseBulk();
  fireEvent.click(apply);
  await screen.findByText(/Đang xử lý hàng loạt/);
  for (const label of [
    'Mô tả phòng',
    'Tiện nghi (mỗi dòng một mục)',
    'Giá tham khảo mỗi phòng/tháng (VND)',
    'Mô tả mẫu công khai',
    'Tiện nghi mẫu công khai',
    'Giá mẫu công khai (VND)',
  ])
    expect(
      screen.getByRole(label === 'Giá tham khảo mỗi phòng/tháng (VND)' ? 'spinbutton' : 'textbox', {
        name: label,
      }),
    ).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Lưu mẫu công khai' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Xác nhận áp dụng thay đổi' })).toBeDisabled();
  expect(screen.getByRole('button', { name: /^Chỉnh sửa$/ })).toBeDisabled();
  fixture.releaseBulk();
  await screen.findByRole('table', { name: 'Kết quả xử lý từng phòng' });
  await waitFor(() => expect(screen.getByLabelText('Mô tả mẫu công khai')).toBeEnabled());
  const writes = mocks.request.mock.calls.filter(([p]) => p.endsWith('/apply'));
  expect(writes).toHaveLength(1);
  expect(JSON.parse(writes[0][1].body)).toMatchObject({
    mode: 'Manual',
    description: 'Approved bulk description',
    targets: [{ roomId: 'room-a', expectedVersion: 3 }],
    previewHash: 'synthetic-preview',
  });
  expect(screen.getByLabelText('Chọn phòng A1')).not.toBeChecked();
});
