import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Link, MemoryRouter, Route, Routes, useNavigate } from 'react-router';
import { PortalProvider } from '../../app/PortalProvider';
import { PublicContentApiPage } from './PublicContentApiPage';

const mocks = vi.hoisted(() => ({
  request: vi.fn(),
  session: { userId: 'owner-a', sessionId: 'session-a', roles: ['Owner'] },
}));
vi.mock('../../../../../packages/client-core/src/auth', () => ({ useAuth: () => mocks }));
vi.mock('../meters/useMeterApi', () => ({ useMeterApi: () => ({ request: mocks.request }) }));
vi.mock('../../services/config', () => ({ isMockMode: false, apiBaseUrl: '' }));

const content = {
  locationId: 'location-a',
  version: 7,
  name: 'Cơ sở A',
  summary: 'Server summary',
  amenities: ['Wifi'],
  contactEmail: 'owner@example.invalid',
  photos: [],
  published: false,
  publishedAt: null,
};
const room = {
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
const roomType = {
  id: 'type-a',
  version: 4,
  status: 'Recorded',
  data: {
    name: 'Studio',
    description: 'Recorded default',
    defaults: { capacity: 2, amenities: ['Wifi'], referenceRent: 9000000 },
  },
};
const template = {
  locationId: 'location-a',
  roomTypeId: 'type-a',
  version: 4,
  publicOverride: { description: 'Server template', amenities: ['Wifi'], indicativePrice: null },
};
const writes = () => mocks.request.mock.calls.filter(([, init]) => !!init?.method);

function baseRequest(path: string, init?: RequestInit) {
  if (init?.method) throw new Error(`Unexpected write: ${init.method} ${path}`);
  if (path.startsWith('/api/v1/locations?'))
    return { items: [{ id: 'location-a', name: 'Cơ sở A' }], totalCount: 1 };
  if (path.endsWith('/room-defaults')) return [roomType];
  if (path.endsWith('/room-types/type-a')) return template;
  if (path.endsWith('/suggestions'))
    return { roomTypes: [], rooms: [{ roomId: 'room-a', roomTypeId: 'type-a' }] };
  if (path.endsWith('/rooms')) return [room];
  if (path.endsWith('/public-content/locations/location-a')) return content;
  throw new Error(`Unexpected GET: ${path}`);
}
function OtherRoute() {
  const navigate = useNavigate();
  return (
    <>
      <h1>Other route</h1>
      <button onClick={() => navigate(-1)}>Back to editor</button>
    </>
  );
}
function view() {
  return (
    <PortalProvider>
      <MemoryRouter initialEntries={['/public-content']}>
        <Link to="/other">Other route</Link>
        <Routes>
          <Route path="/public-content" element={<PublicContentApiPage />} />
          <Route path="/other" element={<OtherRoute />} />
        </Routes>
      </MemoryRouter>
    </PortalProvider>
  );
}
async function pickLocation() {
  fireEvent.mouseDown(await screen.findByRole('combobox'));
  fireEvent.click(await screen.findByRole('option', { name: /Cơ sở A/ }));
  await screen.findByLabelText('Mô tả cơ sở');
}
function refreshWarning() {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}
async function leaveAndReturn() {
  fireEvent.click(screen.getByRole('link', { name: 'Other route' }));
  await screen.findByRole('heading', { name: 'Other route' });
  fireEvent.click(screen.getByRole('button', { name: 'Back to editor' }));
}
beforeEach(() => {
  mocks.session = { userId: 'owner-a', sessionId: 'session-a', roles: ['Owner'] };
  mocks.request.mockImplementation(async (path, init) => baseRequest(path, init));
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

it('retains a blocked location draft across SPA Back and warns on refresh while away, but isolates another login', async () => {
  const rendered = render(view());
  await pickLocation();
  fireEvent.change(screen.getByLabelText('Email liên hệ'), { target: { value: 'invalid-email' } });
  fireEvent.change(screen.getByLabelText('Mô tả cơ sở'), {
    target: { value: 'Unsaved local text' },
  });
  expect(screen.getByRole('button', { name: 'Lưu bản nháp' })).toBeDisabled();
  fireEvent.click(screen.getByRole('link', { name: 'Other route' }));
  await screen.findByRole('heading', { name: 'Other route' });
  expect(refreshWarning()).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Back to editor' }));
  expect(await screen.findByLabelText('Mô tả cơ sở')).toHaveValue('Unsaved local text');
  expect(screen.getByLabelText('Email liên hệ')).toHaveValue('invalid-email');
  expect(writes()).toHaveLength(0);
  mocks.session = { ...mocks.session, sessionId: 'session-b' };
  rendered.rerender(view());
  await pickLocation();
  expect(screen.getByLabelText('Mô tả cơ sở')).toHaveValue('Server summary');
  expect(screen.getByLabelText('Email liên hệ')).toHaveValue('owner@example.invalid');
  expect(refreshWarning()).toBe(false);
  expect(writes()).toHaveLength(0);
});

it('retains the selected type, rooms and unsaved template on Back without restoring an approved preview', async () => {
  render(view());
  await pickLocation();
  fireEvent.click(screen.getByRole('tab', { name: 'Theo phòng' }));
  await screen.findByLabelText('Chọn phòng A1');
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Lọc theo loại phòng' }));
  fireEvent.click(await screen.findByRole('option', { name: 'Studio' }));
  const description = await screen.findByLabelText('Mô tả mẫu công khai');
  fireEvent.click(screen.getByLabelText('Chọn phòng A1'));
  fireEvent.change(description, { target: { value: 'Unsaved template' } });
  await leaveAndReturn();
  expect(await screen.findByLabelText('Mô tả mẫu công khai')).toHaveValue('Unsaved template');
  expect(screen.getByLabelText('Chọn phòng A1')).toBeChecked();
  expect(screen.getByRole('button', { name: 'Xem trước thay đổi' })).toBeDisabled();
  expect(
    screen.queryByRole('button', { name: 'Xác nhận áp dụng thay đổi' }),
  ).not.toBeInTheDocument();
  expect(writes()).toHaveLength(0);
});

it('retains uncertain upload bytes and the original key when leaving and returning to the editor', async () => {
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL() {
        return 'blob:synthetic';
      }
      static revokeObjectURL() {}
    },
  );
  let resolveFirst: (() => void) | undefined;
  let count = 0;
  const pending = new Promise<void>((resolve) => {
    resolveFirst = resolve;
  });
  const photo = { index: 8, url: 'approved-photo', contentType: 'image/png', length: 4 };
  mocks.request.mockImplementation(async (path, init) => {
    if (path.endsWith('/photos') && init?.method === 'PUT') {
      if (++count === 1) {
        await pending;
        throw { status: 503 };
      }
      return { ...content, version: 8, photos: [photo] };
    }
    if (path.endsWith('/photos/8')) return new Blob(['test'], { type: 'image/png' });
    if (path.endsWith('/locations/location-a') && count > 1)
      return { ...content, version: 8, photos: [photo] };
    return baseRequest(path, init);
  });
  render(view());
  await pickLocation();
  const leave = screen.getByRole('link', { name: 'Other route' });
  const file = new File(['test'], 'photo.png', { type: 'image/png' });
  fireEvent.change(screen.getByLabelText('Ảnh công khai mới'), { target: { files: [file] } });
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Xác nhận' }));
  await waitFor(() => expect(count).toBe(1));
  fireEvent.click(leave);
  await screen.findByRole('heading', { name: 'Other route' });
  await act(async () => resolveFirst?.());
  expect(refreshWarning()).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Back to editor' }));
  const retry = await screen.findByRole('button', { name: 'Thử lại ảnh photo.png' });
  await waitFor(() => expect(retry).toBeEnabled());
  fireEvent.click(retry);
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Xác nhận' }));
  await waitFor(() => expect(count).toBe(2));
  await waitFor(() => expect(document.querySelector('[role="dialog"]')).not.toBeInTheDocument());
  await screen.findByRole('button', { name: 'Xóa ảnh 9' });
  const uploads = writes().filter(([path]) => path.endsWith('/photos'));
  expect(uploads).toHaveLength(2);
  expect(uploads[0][1].body).toBe(file);
  expect(uploads[1][1].body).toBe(file);
  expect(uploads[1][1].headers['Idempotency-Key']).toBe(uploads[0][1].headers['Idempotency-Key']);
  expect(writes()).toHaveLength(2);
});
