import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import { ContentRecord } from './PublicContentApiPage';
const mocks = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('../meters/useMeterApi', () => ({ useMeterApi: () => ({ request: mocks.request }) }));
vi.mock('../../../../../packages/client-core/src/auth', () => ({
  useAuth: () => ({ session: { userId: 'owner', roles: ['Owner'] } }),
}));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});
const baseContent = {
  locationId: 'location',
  name: 'Synthetic location',
  address: 'Synthetic address',
  summary: 'Approved summary',
  amenities: ['Wifi'],
  contactPhone: null,
  contactEmail: 'public@example.invalid',
  photos: [],
  published: true,
  publishedAt: '2026-11-22T00:00:00Z',
};
function editor() {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <ContentRecord target="locations" id="location" />
    </QueryClientProvider>,
  );
}

it('allows republishing a saved published draft and marks preview as private', async () => {
  mocks.request.mockResolvedValue(baseContent);
  editor();
  expect(await screen.findByRole('button', { name: 'Đăng lên website' })).toBeEnabled();
  fireEvent.click(screen.getByRole('button', { name: 'Xem trước nội dung' }));
  expect(screen.getByText('Bản xem trước — Chưa công khai')).toBeVisible();
  expect(
    within(screen.getByRole('region', { name: 'Bản xem trước' })).getByText('Approved summary'),
  ).toBeVisible();
  expect(
    mocks.request.mock.calls.every(([path]) => path.startsWith('/api/v1/public-content/')),
  ).toBe(true);
  fireEvent.change(screen.getByLabelText('Mô tả cơ sở'), {
    target: { value: 'Unsaved draft' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Đăng lên website' }));
  expect(mocks.request.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Xác nhận' }));
  await waitFor(() =>
    expect(
      mocks.request.mock.calls.some(
        ([path, init]) => path.endsWith('/publish') && init?.method === 'POST',
      ),
    ).toBe(true),
  );
  expect(
    mocks.request.mock.calls
      .filter(([, init]) => ['PUT', 'POST'].includes(init?.method))
      .map(([, init]) => init.method),
  ).toEqual(['PUT', 'POST']);
});

it('validates contact email and retains text after a failed save for retry', async () => {
  mocks.request.mockImplementation(async (_, init) => {
    if (init?.method === 'PUT') throw { status: 503 };
    return baseContent;
  });
  editor();
  fireEvent.change(await screen.findByLabelText('Email liên hệ'), {
    target: { value: 'invalid' },
  });
  expect(screen.getByRole('button', { name: 'Lưu bản nháp' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Email liên hệ'), {
    target: { value: 'next@example.invalid' },
  });
  fireEvent.change(screen.getByLabelText('Mô tả cơ sở'), {
    target: { value: 'Retained draft' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Lưu bản nháp' }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Xác nhận' }));
  await waitFor(() =>
    expect(mocks.request.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(true),
  );
  expect(screen.getByLabelText('Mô tả cơ sở')).toHaveValue('Retained draft');
  expect(screen.getByRole('dialog')).toBeVisible();
});

it('preserves unsaved drafts when selecting another record and returning', async () => {
  mocks.request.mockImplementation(async (path) => ({
    ...baseContent,
    locationId: path.endsWith('/other') ? 'other' : 'location',
    name: path.endsWith('/other') ? 'Other location' : baseContent.name,
  }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const drafts = new Map();
  const view = (id: string) => (
    <QueryClientProvider client={client}>
      <ContentRecord key={id} target="locations" id={id} drafts={drafts} />
    </QueryClientProvider>
  );
  const rendered = render(view('location'));
  fireEvent.change(await screen.findByLabelText('Mô tả cơ sở'), {
    target: { value: 'Keep my draft' },
  });
  rendered.rerender(view('other'));
  await screen.findByText('Other location');
  rendered.rerender(view('location'));
  expect(await screen.findByLabelText('Mô tả cơ sở')).toHaveValue('Keep my draft');
});

it('uploads only validated images and confirms deletion using stable server indices', async () => {
  const OriginalURL = URL;
  vi.stubGlobal(
    'URL',
    class extends OriginalURL {
      static createObjectURL() {
        return 'blob:synthetic';
      }
      static revokeObjectURL() {}
    },
  );
  let content = {
    ...baseContent,
    version: 7,
    photos: [] as { index: number; url: string; contentType: string; length: number }[],
  };
  mocks.request.mockImplementation(async (path, init) => {
    if (init?.method === 'PUT' && path.endsWith('/photos'))
      content = {
        ...content,
        version: 8,
        photos: [{ index: 8, url: 'approved-photo', contentType: 'image/png', length: 4 }],
      };
    if (init?.method === 'DELETE') content = { ...content, photos: [] };
    if (!init?.method && path.endsWith('/photos/8')) return new Blob(['test']);
    return content;
  });
  editor();
  await screen.findByLabelText('Mô tả cơ sở');
  fireEvent.change(screen.getByLabelText('Ảnh công khai mới'), {
    target: { files: [new File(['test'], 'photo.png', { type: 'image/png' })] },
  });
  expect(mocks.request.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false);
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Xác nhận' }));
  await waitFor(() => expect(document.querySelector('[role="dialog"]')).not.toBeInTheDocument());
  await screen.findByRole('button', { name: 'Xóa ảnh 9' });
  fireEvent.click(screen.getByRole('button', { name: 'Xóa ảnh 9' }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Xác nhận' }));
  await waitFor(() =>
    expect(
      mocks.request.mock.calls.some(
        ([path, init]) => path.endsWith('/photos/8?expectedVersion=8') && init?.method === 'DELETE',
      ),
    ).toBe(true),
  );
});

it('retries only the failed file with the same idempotency key and bytes', async () => {
  const OriginalURL = URL;
  vi.stubGlobal(
    'URL',
    class extends OriginalURL {
      static createObjectURL() {
        return 'blob:synthetic';
      }
      static revokeObjectURL() {}
    },
  );
  let uploaded = false;
  let failedOnce = false;
  mocks.request.mockImplementation(async (path, init) => {
    if (init?.method === 'PUT' && path.endsWith('/photos')) {
      if (init.body.name === 'photo.png' && !failedOnce) {
        failedOnce = true;
        throw { status: 503 };
      }
      uploaded = true;
    }
    if (path.endsWith('/photos/12')) return new Blob(['test']);
    return {
      ...baseContent,
      photos: uploaded
        ? [{ index: 12, url: 'approved-photo', contentType: 'image/png', length: 4 }]
        : [],
    };
  });
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <ContentRecord target="locations" id="location" drafts={new Map()} />
    </QueryClientProvider>,
  );
  await screen.findByLabelText('Mô tả cơ sở');
  fireEvent.change(screen.getByLabelText('Ảnh công khai mới'), {
    target: {
      files: [
        new File(['test'], 'photo.png', { type: 'image/png' }),
        new File(['ok'], 'second.png', { type: 'image/png' }),
      ],
    },
  });
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Xác nhận' }));
  await waitFor(() => expect(document.querySelector('[role="dialog"]')).not.toBeInTheDocument());
  expect(screen.getByText(/Có ảnh chưa được máy chủ xác nhận/)).toBeVisible();
  const retry = screen.getByRole('button', { name: 'Thử lại ảnh photo.png' });
  await waitFor(() => expect(retry).toBeEnabled());
  fireEvent.click(retry);
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Xác nhận' }));
  await waitFor(() => expect(document.querySelector('[role="dialog"]')).not.toBeInTheDocument());
  await screen.findByRole('button', { name: 'Xóa ảnh 13' });
  await waitFor(() =>
    expect(mocks.request.mock.calls.filter(([, init]) => init?.method === 'PUT')).toHaveLength(3),
  );
  const writes = mocks.request.mock.calls
    .filter(([, init]) => init?.method === 'PUT')
    .map(([, init]) => init);
  expect(writes.map((init) => init.body.name)).toEqual(['photo.png', 'second.png', 'photo.png']);
  expect(writes[0].headers['Idempotency-Key']).toBe(writes[2].headers['Idempotency-Key']);
  expect(writes[0].headers['Idempotency-Key']).not.toBe(writes[1].headers['Idempotency-Key']);
  expect(writes[0].body).toBe(writes[2].body);
});
it('debounces draft edits and sends the loaded version without publishing', async () => {
  let content = { ...baseContent, version: 7 };
  mocks.request.mockImplementation(async (_, init) => {
    if (init?.method === 'PUT') {
      const body = JSON.parse(init.body);
      content = { ...content, summary: body.summary, version: 8 };
    }
    return content;
  });
  editor();
  const input = await screen.findByLabelText('Mô tả cơ sở');
  fireEvent.change(input, { target: { value: 'First edit' } });
  fireEvent.change(input, { target: { value: 'Latest edit' } });
  await waitFor(
    () =>
      expect(mocks.request.mock.calls.filter(([, init]) => init?.method === 'PUT')).toHaveLength(1),
    { timeout: 3000 },
  );
  const write = mocks.request.mock.calls.find(([, init]) => init?.method === 'PUT')!;
  expect(JSON.parse(write[1].body)).toMatchObject({ summary: 'Latest edit', expectedVersion: 7 });
  expect(mocks.request.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
});
it('saves only the public whitelist and requires saving edits before publishing', async () => {
  const content = {
    locationId: 'location',
    name: 'Synthetic location',
    address: 'Synthetic address',
    summary: 'Original summary',
    amenities: ['Wifi'],
    contactPhone: null,
    contactEmail: null,
    photos: [],
    published: false,
    publishedAt: null,
  };
  mocks.request.mockResolvedValue(content);
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <ContentRecord target="locations" id="location" />
    </QueryClientProvider>,
  );
  fireEvent.change(await screen.findByLabelText('Mô tả cơ sở'), {
    target: { value: 'Approved public summary' },
  });
  expect(screen.getByRole('button', { name: 'Đăng lên website' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Lưu bản nháp' }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Xác nhận' }));
  await waitFor(() =>
    expect(mocks.request.mock.calls.filter(([, init]) => init?.method === 'PUT')).toHaveLength(1),
  );
  const write = mocks.request.mock.calls.find(([, init]) => init?.method === 'PUT')!;
  expect(write[0]).toBe('/api/v1/public-content/locations/location');
  expect(JSON.parse(write[1].body)).toEqual({
    summary: 'Approved public summary',
    amenities: ['Wifi'],
    contactPhone: null,
    contactEmail: null,
  });
});
it('retries failed content loading without showing a stale editor', async () => {
  mocks.request.mockRejectedValueOnce({ status: 503 }).mockResolvedValue({
    locationId: 'location',
    name: 'Synthetic location',
    summary: 'Approved summary',
    contactEmail: 'public@example.invalid',
    amenities: [],
    photos: [],
    published: false,
    publishedAt: null,
  });
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <ContentRecord target="locations" id="location" />
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Thử tải lại nội dung' }));
  await screen.findByLabelText('Mô tả cơ sở');
  expect(screen.getByText('Chưa xuất bản')).toBeInTheDocument();
});
it('requires confirmation and refreshes the server publication state after publishing and removal', async () => {
  let content = {
    locationId: 'location',
    name: 'Synthetic location',
    summary: 'Approved summary',
    version: 7,
    contactEmail: 'public@example.invalid',
    amenities: [],
    photos: [],
    published: false,
    publishedAt: null as string | null,
  };
  mocks.request.mockImplementation(async (path, init) => {
    if (init?.method === 'POST')
      content = {
        ...content,
        version: content.version + 1,
        published: path.includes('/publish?'),
        publishedAt: path.includes('/publish?') ? '2026-11-10T00:00:00Z' : null,
      };
    return content;
  });
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <ContentRecord target="locations" id="location" />
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Đăng lên website' }));
  expect(mocks.request.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Xác nhận' }));
  await screen.findByText('Đã xuất bản');
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  fireEvent.click(screen.getByRole('button', { name: 'Ẩn khỏi website' }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Xác nhận' }));
  await screen.findByText('Chưa xuất bản');
  expect(
    mocks.request.mock.calls.filter(([, init]) => init?.method === 'POST').map(([p]) => p),
  ).toEqual([
    '/api/v1/public-content/locations/location/publish?expectedVersion=7',
    '/api/v1/public-content/locations/location/unpublish?expectedVersion=8',
  ]);
});
it('retains saved fields after a publish failure and retries publication using the saved version', async () => {
  let content = { ...baseContent, version: 7 };
  let attempts = 0;
  mocks.request.mockImplementation(async (path, init) => {
    if (init?.method === 'PUT') {
      const body = JSON.parse(init.body);
      expect(body.expectedVersion).toBe(7);
      content = { ...content, summary: body.summary, version: 8 };
    }
    if (init?.method === 'POST' && path.includes('/publish')) {
      expect(path).toContain('expectedVersion=8');
      if (++attempts === 1) throw { status: 503 };
      content = { ...content, version: 9 };
    }
    return content;
  });
  editor();
  fireEvent.change(await screen.findByLabelText('Mô tả cơ sở'), {
    target: { value: 'Retained after publish failure' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Đăng lên website' }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Xác nhận' }));
  await waitFor(() => expect(attempts).toBe(1));
  expect(screen.getByLabelText('Mô tả cơ sở')).toHaveValue('Retained after publish failure');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Xác nhận' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận' }));
  await waitFor(() => expect(attempts).toBe(2));
  expect(mocks.request.mock.calls.filter(([, init]) => init?.method === 'PUT')).toHaveLength(1);
});
it('retries photo reuse after a timeout with the same request key and source index', async () => {
  const photo = { index: 8, url: 'source-photo', contentType: 'image/png', length: 4 };
  const target = {
    ...baseContent,
    roomId: 'target',
    roomNumber: 'A1',
    description: 'Customized room',
    version: 7,
  };
  const source = { ...target, roomId: 'source', roomNumber: 'B2', photos: [photo] };
  let attempts = 0;
  mocks.request.mockImplementation(async (path, init) => {
    if (path.endsWith('/suggestions'))
      return {
        roomTypes: [],
        rooms: [
          { roomId: 'target', roomNumber: 'A1', amenities: [] },
          { roomId: 'source', roomNumber: 'B2', amenities: [] },
        ],
      };
    if (path.endsWith('/photos/reuse') && init?.method === 'POST') {
      if (++attempts === 1) throw { status: 503 };
      return { ...target, version: 8, photos: [photo] };
    }
    if (path.endsWith('/photos/8')) return new Blob(['test'], { type: 'image/png' });
    if (path.endsWith('/rooms/source')) return source;
    if (path.endsWith('/rooms/target'))
      return attempts > 1 ? { ...target, version: 8, photos: [photo] } : target;
    return baseContent;
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ContentRecord target="rooms" id="target" />
    </QueryClientProvider>,
  );
  fireEvent.mouseDown(await screen.findByRole('combobox', { name: 'Phòng nguồn ảnh' }));
  fireEvent.click(await screen.findByRole('option', { name: 'B2' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Chọn ảnh nguồn 9' }));
  fireEvent.click(screen.getByRole('button', { name: 'Thêm ảnh nguồn vào bản nháp' }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Xác nhận' }));
  await waitFor(() => expect(attempts).toBe(1));
  await waitFor(() =>
    expect(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Xác nhận' }),
    ).toBeEnabled(),
  );
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Xác nhận' }));
  await waitFor(() => expect(attempts).toBe(2));
  const writes = mocks.request.mock.calls
    .filter(([p, init]) => p.endsWith('/photos/reuse') && init?.method === 'POST')
    .map(([, init]) => JSON.parse(init.body));
  expect(writes[0]).toMatchObject({
    sourceRoomId: 'source',
    sourcePhotoIndex: 8,
    expectedVersion: 7,
    requestKey: expect.stringMatching(/^[0-9a-f-]{36}$/i),
  });
  expect(writes[1]).toEqual(writes[0]);
  expect(screen.getByLabelText('Mô tả phòng')).toHaveValue('Customized room');
});
it('keeps local draft fields on refetch with a newer server version and blocks automatic overwrite', async () => {
  let content = { ...baseContent, version: 7 };
  mocks.request.mockImplementation(async () => content);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ContentRecord target="locations" id="location" drafts={new Map()} />
    </QueryClientProvider>,
  );
  fireEvent.change(await screen.findByLabelText('Mô tả cơ sở'), {
    target: { value: 'My unsaved draft' },
  });
  content = { ...content, version: 8, summary: 'Concurrent server edit' };
  await client.invalidateQueries({ queryKey: ['owner-workspace'] });
  await screen.findByText('Dùng bản nháp của tôi');
  expect(screen.getByLabelText('Mô tả cơ sở')).toHaveValue('My unsaved draft');
  expect(screen.getByText('Concurrent server edit')).toBeVisible();
  expect(mocks.request.mock.calls.filter(([, init]) => init?.method === 'PUT')).toHaveLength(0);
});
it('keeps the record editor and draft mounted on a failed refetch and blocks writes until reload', async () => {
  let fail = false;
  mocks.request.mockImplementation(async (_, init) => {
    if (init?.method === 'PUT') throw new Error('unexpected write');
    if (fail) throw { status: 503 };
    return { ...baseContent, version: 7 };
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ContentRecord target="locations" id="location" />
    </QueryClientProvider>,
  );
  const input = await screen.findByLabelText('Mô tả cơ sở');
  fireEvent.change(input, { target: { value: 'Keep across failed refetch' } });
  fail = true;
  await client.invalidateQueries({ queryKey: ['owner-workspace'] });
  await screen.findByText(/Chưa tải lại được nội dung mới nhất/);
  expect(screen.getByLabelText('Mô tả cơ sở')).toBe(input);
  expect(input).toHaveValue('Keep across failed refetch');
  expect(screen.getByRole('button', { name: 'Lưu bản nháp' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Đăng lên website' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Ẩn khỏi website' })).toBeDisabled();
  expect(mocks.request.mock.calls.filter(([, init]) => init?.method === 'PUT')).toHaveLength(0);
  fail = false;
  fireEvent.click(screen.getByRole('button', { name: 'Thử tải lại nội dung' }));
  await waitFor(() =>
    expect(screen.queryByText(/Chưa tải lại được nội dung mới nhất/)).not.toBeInTheDocument(),
  );
  expect(input).toHaveValue('Keep across failed refetch');
});
