import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from '@mui/material';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiError } from '../../../../../packages/client-core/src/api';
import { propertySetupClient } from '../../../../../packages/client-core/src/propertySetup';
import { theme } from '../../theme/theme';
import { RoomInventoryReviewPanel } from './RoomInventoryReviewPanel';

const state = vi.hoisted(() => ({ request: vi.fn(), roles: ['Owner'] }));
vi.mock('./usePropertySetupApi', () => ({
  usePropertySetupApi: () =>
    propertySetupClient(
      <T,>(path: string, init?: RequestInit) => state.request(path, init) as Promise<T>,
    ),
}));
vi.mock('../../../../../packages/client-core/src/auth', () => ({
  useAuth: () => ({ session: { userId: 'owner', roles: state.roles } }),
}));

type Evidence = { id: string; contentType: string; uploadedAt: string; uploadedBy: string };
type ReviewItem = {
  id: string;
  name: string;
  category: string;
  unit: string | null;
  quantity: number;
  checked: boolean;
  evidence: Evidence[];
  referenceUnitCost?: string | null;
  acquisitionUnitCost?: string | null;
};
type ReviewRoom = {
  roomId: string;
  roomNumber: string;
  desiredId: string | null;
  desiredVersion: number;
  stateToken: string;
  items: ReviewItem[];
  state: 'NotChecked' | 'PartiallyChecked' | 'Matched' | 'NeedsReview';
  checkedCount: number;
  totalCount: number;
  unlinkedAssetCount: number;
  blockedReason: string | null;
  reviewedAt: string | null;
  ownerInventoryConfirmed?: boolean;
};
type ReviewResponse = { rooms: ReviewRoom[] };
type ConfirmInput = {
  requestId: string;
  confirmed: true;
  rooms: {
    roomId: string;
    desiredId: string | null;
    desiredVersion: number;
    stateToken: string;
    items: { itemId: string; checked: boolean; evidenceIds: string[]; unitCost?: string | null }[];
  }[];
};

const room = (id: string, roomNumber: string, itemIds: string[]): ReviewRoom => ({
  roomId: id,
  roomNumber,
  desiredId: `desired-${id}`,
  desiredVersion: 3,
  stateToken: `hash-${id}`,
  items: itemIds.map((itemId, index) => ({
    id: itemId,
    name: index ? 'Đèn bàn' : 'Ghế',
    category: 'Nội thất',
    unit: 'Cái',
    quantity: index ? 2 : 4,
    checked: false,
    referenceUnitCost: index ? null : '1200000',
    evidence: [],
  })),
  state: 'NotChecked',
  checkedCount: 0,
  totalCount: itemIds.length,
  unlinkedAssetCount: 0,
  blockedReason: null,
  reviewedAt: null,
});
const fixture = (): ReviewResponse => ({
  rooms: [
    room('a', 'P.101', ['chair-a', 'lamp-a']),
    room('b', 'P.102', ['chair-b']),
    {
      ...room('c', 'P.103', []),
      desiredId: null,
      desiredVersion: 0,
      state: 'NeedsReview',
      blockedReason: 'no_asset_requirements',
    },
  ],
});
let result: ReviewResponse;
let writes: ConfirmInput[];
let uploads: { path: string; init?: RequestInit }[];
let failNextConfirm: boolean;
const originalMediaDevices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');

beforeEach(() => {
  state.roles = ['Owner'];
  result = fixture();
  writes = [];
  uploads = [];
  failNextConfirm = false;
  state.request.mockReset();
  state.request.mockImplementation(async (path: string, init?: RequestInit) => {
    if (path.endsWith('/setup-evidence')) {
      uploads.push({ path, init });
      return {
        objectKey: 'setup/location/evidence/synthetic',
        evidenceId: `evidence-${uploads.length}`,
      };
    }
    if (path.endsWith('/room-inventory-review/confirm') && init?.method === 'POST') {
      const input: ConfirmInput = JSON.parse(String(init.body));
      writes.push(input);
      if (failNextConfirm) {
        failNextConfirm = false;
        throw new Error('Network lost');
      }
      result = {
        rooms: result.rooms.map((current) => {
          const submitted = input.rooms.find((row) => row.roomId === current.roomId);
          if (!submitted) return current;
          const items = current.items.map((item) => {
            const confirmation = submitted.items.find((row) => row.itemId === item.id)!;
            return {
              ...item,
              checked: confirmation.checked,
              evidence: confirmation.evidenceIds.map((id) => ({
                id,
                contentType: 'image/png',
                uploadedAt: '2026-11-15T10:00:00Z',
                uploadedBy: 'owner',
              })),
            };
          });
          const checkedCount = items.filter((item) => item.checked).length;
          return {
            ...current,
            items,
            checkedCount,
            state: checkedCount === items.length ? 'Matched' : 'PartiallyChecked',
            ownerInventoryConfirmed: checkedCount === items.length && items.length > 0,
            stateToken: 'updated-state-token',
            reviewedAt: '2026-11-15T10:00:00Z',
          };
        }),
      };
      return result;
    }
    if (path.endsWith('/room-inventory-review')) return result;
    throw new Error(`Unexpected request: ${path}`);
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  if (originalMediaDevices) Object.defineProperty(navigator, 'mediaDevices', originalMediaDevices);
  else Reflect.deleteProperty(navigator, 'mediaDevices');
});

it('recovers a verified legacy withdrawal automatically before displaying editable room inventory', async () => {
  const client = propertySetupClient(
    <T,>(path: string, init?: RequestInit) => state.request(path, init) as Promise<T>,
  );
  const original = state.request.getMockImplementation()!;
  let repaired = false;
  const current = {
    rooms: [room('b', 'P.102', ['chair-b', 'retired'])],
    pendingWithdrawals: [{ incidentId: 'incident-old', version: 4 }],
  };
  const after = { rooms: [room('b', 'P.102', ['chair-b'])], pendingWithdrawals: [] };
  state.request.mockImplementation(async (path: string, init?: RequestInit) => {
    if (path.endsWith('/reconcile-withdrawal')) {
      expect(init?.method).toBe('POST');
      expect(JSON.parse(String(init?.body))).toEqual({ version: 4 });
      expect(init?.headers).toMatchObject({ 'Idempotency-Key': expect.any(String) });
      repaired = true;
      return { incidentId: 'incident-old' };
    }
    if (path.endsWith('/room-inventory-review')) return repaired ? after : current;
    return original(path, init);
  });
  const view = await client.roomInventoryReviewWithRecovery('location');
  expect(view.rooms[0]?.items.map((i) => i.id)).toEqual(['chair-b']);
  expect(
    state.request.mock.calls.filter(([path]) => path.endsWith('/reconcile-withdrawal')),
  ).toHaveLength(1);
});

function mount() {
  return render(
    <ThemeProvider theme={theme}>
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <RoomInventoryReviewPanel locationId="location" />
      </QueryClientProvider>
    </ThemeProvider>,
  );
}

it('allows Owner to confirm a matched room that only has previous Staff verification', async () => {
  result.rooms[0] = {
    ...result.rooms[0],
    state: 'Matched',
    checkedCount: 2,
    ownerInventoryConfirmed: false,
    items: result.rooms[0].items.map((item) => ({ ...item, checked: true })),
  };
  mount();
  expect(await screen.findByText('Chờ Owner xác nhận')).toBeInTheDocument();
  expect(screen.getByRole('checkbox', { name: 'Chọn phòng P.101' })).not.toBeDisabled();
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Trạng thái kiểm kê' }));
  fireEvent.click(screen.getByRole('option', { name: 'Chờ Owner xác nhận' }));
  expect(screen.getByText('P.101')).toBeInTheDocument();
  expect(screen.queryByText('P.102')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Kiểm kê P.101' }));
  const dialog = within(screen.getByRole('dialog'));
  expect(
    dialog.getAllByRole('checkbox', { name: 'Đã kiểm tra và đủ theo thiết lập · Ghế (P.101)' })[0],
  ).toBeChecked();
  expect(dialog.getByRole('button', { name: 'Xác nhận đã kiểm tra' })).toBeEnabled();
  fireEvent.click(dialog.getByRole('button', { name: 'Xác nhận đã kiểm tra' }));
  await waitFor(() => expect(writes).toHaveLength(1));
  expect(writes[0].rooms).toHaveLength(1);
  expect(writes[0].rooms[0].roomId).toBe('a');
  expect(await screen.findByText('Đã lưu xác nhận kiểm kê.')).toBeInTheDocument();
});

it('treats a legacy matched room with no explicit Owner confirmation flag as already matched', async () => {
  result.rooms[0] = {
    ...result.rooms[0],
    state: 'Matched',
    checkedCount: 2,
    items: result.rooms[0].items.map((item) => ({ ...item, checked: true })),
  };
  mount();
  expect(await screen.findByText('Đã kiểm kê đủ')).toBeInTheDocument();
  expect(screen.getByRole('checkbox', { name: 'Chọn phòng P.101' })).toBeDisabled();
  expect(writes).toHaveLength(0);
});

async function checkAndUpload(
  dialog: ReturnType<typeof within>,
  itemId: string,
  itemName: string,
  roomNumber: string,
  fileName: string,
) {
  fireEvent.click(
    dialog.getByLabelText(`Đã kiểm tra và đủ theo thiết lập · ${itemName} (${roomNumber})`),
  );
  const file = new File(['evidence'], fileName, { type: 'image/png' });
  fireEvent.change(dialog.getByLabelText(`Ảnh bằng chứng ${itemId}`), {
    target: { files: [file] },
  });
  await dialog.findByText(fileName);
}

it.each([
  { selected: false, button: 'Kiểm kê nhanh toàn cơ sở', roomIds: ['a', 'b'] },
  { selected: true, button: 'Kiểm kê nhanh 1 phòng đã chọn', roomIds: ['a'] },
])(
  'requires explicit attestation for $button without evidence',
  async ({ selected, button, roomIds }) => {
    mount();
    await screen.findByText('0/3 nhóm tài sản đã xác nhận');
    if (selected) fireEvent.click(screen.getByRole('checkbox', { name: 'Chọn phòng P.101' }));
    expect(writes).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: button }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText(selected ? 'P.101' : 'P.101, P.102')).toBeVisible();
    expect(dialog.queryByText(/P\.103/)).toBeNull();
    expect(dialog.queryByLabelText(/Ảnh bằng chứng/)).toBeNull();
    const submit = dialog.getByRole('button', { name: 'Xác nhận đã kiểm tra' });
    expect(submit).toBeDisabled();
    fireEvent.click(dialog.getByRole('checkbox', { name: /Tôi đã kiểm tra/ }));
    expect(writes).toHaveLength(0);
    fireEvent.click(submit);
    await screen.findByText(`${roomIds.length}/3 phòng đã kiểm kê đủ`);
    expect(writes).toHaveLength(1);
    expect(writes[0].rooms.map((room) => room.roomId)).toEqual(roomIds);
    expect(
      writes[0].rooms
        .flatMap((room) => room.items)
        .every((item) => item.checked && item.evidenceIds.length === 0),
    ).toBe(true);
    expect(uploads).toHaveLength(0);
  },
);

it('saves a room with only some groups confirmed', async () => {
  mount();
  fireEvent.click(await screen.findByRole('button', { name: 'Kiểm kê P.101' }));
  const dialog = within(screen.getByRole('dialog'));
  expect(dialog.getByText('0/2 nhóm đã kiểm tra')).toBeVisible();
  expect(dialog.getByRole('button', { name: 'Xác nhận đã kiểm tra' })).toBeEnabled();
  fireEvent.click(dialog.getByLabelText('Đã kiểm tra và đủ theo thiết lập · Ghế (P.101)'));
  fireEvent.click(dialog.getByRole('button', { name: 'Xác nhận đã kiểm tra' }));
  await screen.findByText('Đã lưu xác nhận kiểm kê.');
  expect(writes[0].rooms[0].items.map((item) => item.checked)).toEqual([true, false]);
  expect(writes[0].rooms[0].items.map((item) => item.evidenceIds)).toEqual([[], []]);
  expect(writes[0].rooms[0].items.map((item) => item.unitCost)).toEqual(['1200000', null]);
});

it('lets Owner override default per-unit acquisition cost without entering quantity or condition', async () => {
  mount();
  fireEvent.click(await screen.findByRole('button', { name: 'Kiểm kê P.101' }));
  const dialog = within(screen.getByRole('dialog'));
  const price = dialog.getByLabelText('Đơn giá mua (VNĐ) · Ghế (P.101)');
  expect(price).toHaveValue('1.200.000');
  expect(dialog.queryByRole('spinbutton')).not.toBeInTheDocument();
  fireEvent.click(dialog.getByLabelText('Đã kiểm tra và đủ theo thiết lập · Ghế (P.101)'));
  fireEvent.change(price, { target: { value: '3.000.000' } });
  fireEvent.click(dialog.getByRole('button', { name: 'Xác nhận đã kiểm tra' }));
  await screen.findByText('Đã lưu xác nhận kiểm kê.');
  expect(writes[0].rooms[0].items[0].unitCost).toBe('3000000');
  expect(writes[0].rooms[0].items[1].unitCost).toBeNull();
});

it('rejects more than five photos for one group before uploading', async () => {
  mount();
  fireEvent.click(await screen.findByRole('button', { name: 'Kiểm kê P.101' }));
  const dialog = within(screen.getByRole('dialog'));
  fireEvent.click(dialog.getByLabelText('Đã kiểm tra và đủ theo thiết lập · Ghế (P.101)'));
  fireEvent.change(dialog.getByLabelText('Ảnh bằng chứng chair-a'), {
    target: {
      files: Array.from(
        { length: 6 },
        (_, index) => new File(['evidence'], `photo-${index}.png`, { type: 'image/png' }),
      ),
    },
  });
  expect(await dialog.findByText('Mỗi nhóm tài sản chỉ được đính kèm tối đa 5 ảnh.')).toBeVisible();
  expect(uploads).toHaveLength(0);
});

function mockCamera(getUserMedia: ReturnType<typeof vi.fn>) {
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia },
  });
}

it('captures a JPEG, previews it, and uploads evidence only to the selected asset on acceptance', async () => {
  const stop = vi.fn();
  const getUserMedia = vi.fn().mockResolvedValue({ getTracks: () => [{ stop }] });
  mockCamera(getUserMedia);
  const drawImage = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage,
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(
    'data:image/jpeg;base64,/9j/2Q==',
  );
  mount();
  fireEvent.click(await screen.findByRole('button', { name: 'Kiểm kê P.101' }));
  const inventory = within(screen.getByRole('dialog'));
  fireEvent.click(inventory.getByLabelText('Đã kiểm tra và đủ theo thiết lập · Ghế (P.101)'));
  fireEvent.click(inventory.getByRole('button', { name: 'Chụp ảnh · Ghế (P.101)' }));
  const camera = within(
    await screen.findByRole('dialog', { name: 'Chụp ảnh bằng chứng · Ghế (P.101)' }),
  );
  await waitFor(() =>
    expect(getUserMedia).toHaveBeenCalledWith({
      audio: false,
      video: { facingMode: { ideal: 'environment' } },
    }),
  );
  const video = camera.getByLabelText('Camera trực tiếp');
  await waitFor(() => expect((video as HTMLVideoElement).srcObject).toBeTruthy());
  Object.defineProperties(video, { videoWidth: { value: 1920 }, videoHeight: { value: 1080 } });
  fireEvent.canPlay(video);
  fireEvent.click(camera.getByRole('button', { name: 'Chụp ảnh' }));
  expect(await camera.findByAltText('Ảnh vừa chụp')).toBeVisible();
  expect(drawImage).toHaveBeenCalledWith(video, 0, 0, 1600, 900);
  expect(stop).toHaveBeenCalledTimes(1);
  expect(uploads).toHaveLength(0);
  fireEvent.click(camera.getByRole('button', { name: 'Sử dụng ảnh' }));
  await inventory.findByText(/camera-.*\.jpg/);
  expect(uploads).toHaveLength(1);
  fireEvent.click(inventory.getByRole('button', { name: 'Xác nhận đã kiểm tra' }));
  await waitFor(() => expect(writes).toHaveLength(1));
  expect(writes[0].rooms[0].items.map((item) => item.evidenceIds)).toEqual([['evidence-1'], []]);
});

it('handles denied camera permission and retains file upload', async () => {
  mockCamera(vi.fn().mockRejectedValue(new DOMException('denied', 'NotAllowedError')));
  mount();
  fireEvent.click(await screen.findByRole('button', { name: 'Kiểm kê P.101' }));
  const inventory = within(screen.getByRole('dialog'));
  fireEvent.click(inventory.getByLabelText('Đã kiểm tra và đủ theo thiết lập · Ghế (P.101)'));
  fireEvent.click(inventory.getByRole('button', { name: 'Chụp ảnh · Ghế (P.101)' }));
  const camera = within(
    await screen.findByRole('dialog', { name: 'Chụp ảnh bằng chứng · Ghế (P.101)' }),
  );
  expect(await camera.findByText(/Chưa được cấp quyền camera/)).toBeVisible();
  expect(camera.getByRole('button', { name: 'Chụp ảnh' })).toBeDisabled();
  fireEvent.click(camera.getByRole('button', { name: 'Hủy chụp' }));
  const file = new File(['evidence'], 'fallback.png', { type: 'image/png' });
  fireEvent.change(inventory.getByLabelText('Ảnh bằng chứng chair-a'), {
    target: { files: [file] },
  });
  expect(await inventory.findByText('fallback.png')).toBeVisible();
  expect(uploads).toHaveLength(1);
});

it('stops a camera stream that resolves after cancellation and does not upload', async () => {
  const stop = vi.fn();
  let resolveStream!: (stream: { getTracks: () => { stop: () => void }[] }) => void;
  mockCamera(
    vi.fn().mockReturnValue(
      new Promise((resolve) => {
        resolveStream = resolve;
      }),
    ),
  );
  mount();
  fireEvent.click(await screen.findByRole('button', { name: 'Kiểm kê P.101' }));
  const inventory = within(screen.getByRole('dialog'));
  fireEvent.click(inventory.getByLabelText('Đã kiểm tra và đủ theo thiết lập · Ghế (P.101)'));
  fireEvent.click(inventory.getByRole('button', { name: 'Chụp ảnh · Ghế (P.101)' }));
  const camera = within(
    await screen.findByRole('dialog', { name: 'Chụp ảnh bằng chứng · Ghế (P.101)' }),
  );
  fireEvent.click(camera.getByRole('button', { name: 'Hủy chụp' }));
  resolveStream({ getTracks: () => [{ stop }] });
  await waitFor(() => expect(stop).toHaveBeenCalledTimes(1));
  expect(uploads).toHaveLength(0);
});

it('retries an uncertain confirmation with the same request ID and exact evidence payload', async () => {
  failNextConfirm = true;
  mount();
  fireEvent.click(await screen.findByRole('button', { name: 'Kiểm kê P.101' }));
  const dialog = within(screen.getByRole('dialog'));
  await checkAndUpload(dialog, 'chair-a', 'Ghế', 'P.101', 'chair.png');
  await checkAndUpload(dialog, 'lamp-a', 'Đèn bàn', 'P.101', 'lamp.png');
  fireEvent.click(dialog.getByRole('button', { name: 'Xác nhận đã kiểm tra' }));
  await dialog.findByRole('alert');
  await waitFor(() =>
    expect(dialog.getByRole('button', { name: 'Xác nhận đã kiểm tra' })).toBeEnabled(),
  );
  fireEvent.click(dialog.getByRole('button', { name: 'Xác nhận đã kiểm tra' }));
  await screen.findByText('1/3 phòng đã kiểm kê đủ');
  expect(writes).toHaveLength(2);
  expect(writes[0]).toEqual(writes[1]);
});

it('shows a business 409 without offering a stale inventory reload', async () => {
  result.rooms[0] = {
    ...result.rooms[0],
    state: 'Matched',
    checkedCount: 2,
    ownerInventoryConfirmed: false,
    items: result.rooms[0].items.map((item) => ({ ...item, checked: true })),
  };
  state.request.mockImplementation(async (path: string, init?: RequestInit) => {
    if (path.endsWith('/room-inventory-review/confirm') && init?.method === 'POST')
      throw new ApiError(409, { code: 'asset_acquisition_price_locked' });
    if (path.endsWith('/room-inventory-review')) return result;
    throw new Error(`Unexpected request: ${path}`);
  });
  mount();
  fireEvent.click(await screen.findByRole('button', { name: 'Kiểm kê P.101' }));
  const dialog = within(screen.getByRole('dialog'));
  fireEvent.click(dialog.getByRole('button', { name: 'Xác nhận đã kiểm tra' }));

  expect(await dialog.findByText(/Giá mua của tài sản đã được ghi nhận/)).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Bỏ bản nhập & tải bản mới' })).toBeNull();
});

it('does not expose Owner confirmation to Staff', async () => {
  state.roles = ['Staff'];
  mount();
  expect(await screen.findByText('Chỉ Owner được xác nhận kiểm kê theo thiết lập.')).toBeVisible();
  expect(state.request).not.toHaveBeenCalled();
});
