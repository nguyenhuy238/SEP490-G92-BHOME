// Browser acceptance test with independent, synthetic API interception.
// Prerequisite: build owner-web and public-web with VITE_API_BASE_URL=https://api.example.com.
// This script never connects to a BHome API, database or object store.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { chromium } from 'playwright-core';

const evidence = resolve(process.argv[2] ?? '.tools/fe09-final-evidence/browser');
await mkdir(evidence, { recursive: true });
const servers = [];
const mime = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};
async function serve(folder) {
  const root = resolve(folder);
  await access(resolve(root, 'index.html'));
  const server = createServer(async (req, res) => {
    const path = new URL(req.url, 'http://127.0.0.1').pathname;
    const file = resolve(root, '.' + path);
    if (!file.startsWith(root + sep) && file !== root) {
      res.writeHead(403).end();
      return;
    }
    const target = extname(file) ? file : resolve(root, 'index.html');
    try {
      const bytes = await readFile(target);
      res.writeHead(200, { 'content-type': mime[extname(target)] ?? 'application/octet-stream' });
      res.end(bytes);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  servers.push(server);
  return 'http://127.0.0.1:' + server.address().port;
}
const id = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const locationId = id(1);
const typeId = id(2);
const location = {
  id: locationId,
  locationId,
  name: 'Cơ sở kiểm thử FE09',
  address: 'Địa chỉ tổng hợp',
  summary: 'Cơ sở thử nghiệm',
  contactPhone: '0900000000',
  contactEmail: 'demo@example.invalid',
  amenities: ['Wifi'],
  photos: [],
  published: true,
  publicationStatus: 'Published',
  version: 3,
  isActive: true,
};
const roomType = {
  id: typeId,
  name: 'Studio kiểm thử',
  version: 4,
  description: 'Mô tả cấu hình nghiệp vụ',
  capacity: 2,
  areaM2: 25,
  amenities: ['Wifi'],
  referenceRent: 9900000,
};
const defaults = {
  id: typeId,
  version: 4,
  status: 'Recorded',
  data: {
    name: roomType.name,
    description: roomType.description,
    defaults: { capacity: 2, area: 25, amenities: ['Wifi'], referenceRent: 9900000 },
  },
};
const custom = 'Mô tả riêng của phòng P.102';
const templateDescription = 'Studio mẫu công khai kiểm thử';
const rooms = Array.from({ length: 16 }, (_, i) => ({
  roomId: id(100 + i),
  locationId,
  roomNumber: 'P.' + (101 + i),
  floor: '1',
  capacity: 2,
  vacancy: 'Available',
  version: 1,
  description: i === 1 ? custom : '',
  amenities: i === 1 ? ['Rèm riêng'] : [],
  indicativePrice: null,
  photos: [],
  published: false,
  publicationStatus: 'Draft',
  publishedAt: null,
}));
const original = rooms[0];
const target = rooms[1];
// Synthetic illustrated room; no real property or occupant image.
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAKAAAABkCAIAAACO1KzYAAABpklEQVR42u3dvS7FYBzAYaWNxHTEDVjMbsFisRgsNnEDDGyEECMDk9VmMVgsFrdgZWESgzjTSeSNxFDE0pNDP5y2zzM1Eacfv/xLeQ/R3dPzCM016hIIjMAIjMAIjMD8FGd9YHpqshYn8PDyqqIJNsHlS5Ik3QghuO4mmAonePnkJv+eLjbmi3q187U55UwwAguMwAiMwAiMwAgsMAIjMAIjMALTX9zy85/pvNflUO+7YyYYgQWmSaKs9wen66K/l0IOpxBCznXRvgbjFk19H5PSRerFLptdOrrO+VKWzZpgBHaLbrD1g9104+pwp3bHfLy9Z4IRWGAERmB8F/2PFjb3TTACIzACIzACI7DACIzACEzJBvpZdLGL3CyZM8FUO8GF8GeiTTAVTrD/hWCCERiBERiBEVhgGig63Vpt4Wlfdsfre/CLnTcTjMAC0wDtem/S2W3va7NX47N4/NxYmZ0wwW7RCIzACIzACIzn4GyDPDhmPDf/5dOHYUcm2C0agREYgREYgRFYYARGYASmbLFL0Ed5v12obEcm2C0agREYgRGY3/oALFxIs0rQbaYAAAAASUVORK5CYII=',
  'base64',
);
const photo = (room, index) => ({
  index,
  contentType: 'image/png',
  length: png.length,
  url: '/api/v1/public/rooms/' + room.roomId + '/photos/' + index,
});
original.photos = [photo(original, 0)];
const published = new Map();
const reference = new Map([[original.roomId + ':0', 'synthetic-public-photo']]);
const reuseRequests = new Map();
const trace = [];
const pageErrors = [];
const assertions = [];
let template = null;
let previewRequest;
let applyRequest;
let reuseAttempt = 0;
let bulkClicks = 0;
let roomListUnavailable = false;
const effectiveRent = (room) => (room.roomId === target.roomId ? 3200000 : 3000000);
const roomById = (value) => rooms.find((room) => room.roomId === value);
const clone = (value) => structuredClone(value);
const publish = (room) => {
  room.version++;
  room.published = true;
  room.publicationStatus = 'Published';
  room.publishedAt = '2026-12-01T05:00:00Z';
  published.set(room.roomId, clone(room));
};
function preview(input) {
  const rows = input.targets.map(({ roomId, expectedVersion }) => {
    const room = roomById(roomId);
    const changes = [];
    let issue = null;
    if (!room || room.version !== expectedVersion) issue = 'stale_version';
    else if (input.mode === 'Publish') {
      if (!room.description) issue = 'public_room_incomplete';
      else
        changes.push({
          field: 'published',
          oldValue: '',
          newValue: 'Đăng lên website',
          conflict: false,
        });
    } else if (input.mode === 'RoomDefaults') {
      const values = {
        description: template?.description ?? roomType.description,
        amenities: template?.amenities ?? roomType.amenities,
        indicativePrice: template?.indicativePrice ?? effectiveRent(room),
      };
      for (const field of input.fields) {
        const old = room[field];
        const next = values[field];
        const filled = Array.isArray(old) ? old.length > 0 : old !== null && old !== '';
        if ((input.fillEmptyOnly && filled) || JSON.stringify(old) === JSON.stringify(next))
          continue;
        changes.push({
          field,
          oldValue: Array.isArray(old) ? old.join(', ') : String(old ?? ''),
          newValue: Array.isArray(next) ? next.join(', ') : String(next ?? ''),
          conflict: filled,
        });
      }
    } else throw new Error('Unsupported fixture bulk mode ' + input.mode);
    return {
      roomId,
      roomNumber: room?.roomNumber ?? '',
      currentVersion: room?.version ?? 0,
      status: issue ? 'Conflict' : changes.length ? 'Ready' : 'Skipped',
      issue,
      changes,
    };
  });
  const hash = createHash('sha256').update(JSON.stringify(rows)).digest('hex');
  return { previewHash: hash, rooms: rows };
}
function apply(input) {
  const result = preview(input);
  assert.equal(input.previewHash, result.previewHash, 'Apply must use the actual preview');
  for (const row of result.rooms) {
    if (row.status !== 'Ready') continue;
    const room = roomById(row.roomId);
    if (input.mode === 'Publish') publish(room);
    else {
      for (const change of row.changes) {
        room[change.field] =
          change.field === 'amenities'
            ? change.newValue.split(', ')
            : change.field === 'indicativePrice'
              ? Number(change.newValue)
              : change.newValue;
      }
      room.version++;
    }
    row.status = 'Applied';
  }
  return { rooms: result.rooms };
}
function check(label, test) {
  assert.ok(test, label);
  assertions.push(label);
}
let browser;
try {
  const ownerUrl = await serve('src/owner-web/dist');
  const guestUrl = await serve('src/public-web/dist');
  const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
  const executablePath =
    process.env.BHOME_CHROMIUM_EXECUTABLE ??
    (await access(edge).then(
      () => edge,
      () => undefined,
    ));
  browser = await chromium.launch({ headless: true, executablePath });
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const guestContext = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const fixtureRoute = async (route, anonymous = false) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    if (url.origin === ownerUrl || url.origin === guestUrl) return route.continue();
    if (url.hostname !== 'api.example.com' || !path.startsWith('/api/')) return route.abort();
    const headers = {
      'access-control-allow-origin': request.headers().origin ?? ownerUrl,
      'access-control-allow-credentials': 'true',
      'access-control-allow-headers': 'authorization, content-type, idempotency-key',
      'access-control-allow-methods': 'GET, POST, PUT, DELETE, OPTIONS',
    };
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const json = (value, status = 200) => route.fulfill({ status, json: value, headers });
    if (anonymous && (!path.startsWith('/api/v1/public/') || method !== 'GET'))
      return json({}, 403);
    const version = (room) => Number(url.searchParams.get('expectedVersion')) === room.version;
    if (method !== 'GET')
      trace.push({ method, path, query: url.search, body: request.postDataJSON?.() });
    if (path.includes('/refresh'))
      return json({
        accessToken: 'synthetic-browser-fixture',
        userId: 'synthetic-owner',
        roles: ['Owner'],
      });
    if (path.endsWith('/unread-count')) return json({ count: 0 });
    if (path.endsWith('/bulk/preview')) {
      previewRequest = request.postDataJSON();
      return json(preview(previewRequest));
    }
    if (path.endsWith('/bulk/apply')) {
      applyRequest = request.postDataJSON();
      return json(apply(applyRequest));
    }
    if (path.endsWith('/suggestions'))
      return json({
        locationId,
        name: location.name,
        address: location.address,
        roomTypes: [{ ...roomType, publicOverride: template }],
        rooms: rooms.map((room) => ({
          roomId: room.roomId,
          roomNumber: room.roomNumber,
          roomTypeId: typeId,
          roomType: roomType.name,
          capacity: 2,
          areaM2: 25,
          vacancy: room.vacancy,
          amenities: ['Wifi'],
          assets: [],
          referenceRent: 9900000,
          effectiveRent: effectiveRent(room),
        })),
      });
    if (path.endsWith('/room-types/' + typeId)) {
      if (method === 'PUT') {
        const { expectedVersion, ...input } = request.postDataJSON();
        assert.equal(expectedVersion, location.version);
        template = input;
        location.version++;
      }
      return json({
        locationId,
        roomTypeId: typeId,
        version: location.version,
        publicOverride: template,
      });
    }
    if (path.endsWith('/room-defaults')) return json([defaults]);
    if (path === '/api/v1/public-content/locations/' + locationId + '/rooms')
      return roomListUnavailable ? json({ code: 'temporarily_unavailable' }, 503) : json(rooms);
    if (
      path === '/api/v1/public-content/locations/' + locationId ||
      path === '/api/v1/locations/' + locationId
    )
      return json(location);
    const managed = /^\/api\/v1\/public-content\/rooms\/([^/]+)(?:\/(.*))?$/.exec(path);
    if (managed) {
      const room = roomById(managed[1]);
      if (!room) return json({}, 404);
      const action = managed[2];
      if (method === 'PUT' && !action) {
        const { expectedVersion, ...input } = request.postDataJSON();
        if (room.version !== expectedVersion)
          return json({ code: 'stale_public_content_version' }, 409);
        Object.assign(room, input, { version: room.version + 1 });
        return json(room);
      }
      if (method === 'POST' && action === 'photos/reuse') {
        reuseAttempt++;
        const input = request.postDataJSON();
        const previous = reuseRequests.get(input.requestKey);
        if (previous) {
          assert.deepEqual(input, previous, 'Uncertain retry must reuse the same intent');
          return json(room);
        }
        assert.equal(input.expectedVersion, room.version);
        assert.equal(input.sourceRoomId, original.roomId);
        assert.equal(input.sourcePhotoIndex, 0);
        reuseRequests.set(input.requestKey, input);
        room.photos.push(photo(room, 0));
        room.version++;
        reference.set(room.roomId + ':0', reference.get(original.roomId + ':0'));
        // Emulate a committed command whose HTTP response was lost.
        return route.abort('failed');
      }
      if (method === 'DELETE' && action?.startsWith('photos/')) {
        assert.ok(version(room), 'Delete must be version-guarded');
        const index = Number(action.split('/')[1]);
        room.photos = room.photos.filter((item) => item.index !== index);
        room.version++;
        return route.fulfill({ status: 204, headers });
      }
      if (method === 'POST' && action === 'publish') {
        assert.ok(version(room), 'Publish must use the current version');
        publish(room);
        return json(room);
      }
      if (method === 'POST' && action === 'unpublish') {
        assert.ok(version(room), 'Unpublish must use the current version');
        room.version++;
        room.published = false;
        room.publicationStatus = 'Hidden';
        room.publishedAt = null;
        published.delete(room.roomId);
        return json(room);
      }
      if (method === 'GET' && action?.startsWith('photos/'))
        return route.fulfill({ body: png, contentType: 'image/png', headers });
      return json(room);
    }
    if (path === '/api/v1/public/locations') return json([location]);
    if (path === '/api/v1/public/locations/' + locationId) return json(location);
    if (path === '/api/v1/public/locations/' + locationId + '/rooms')
      return json([...published.values()]);
    if (path === '/api/v1/public/rooms') {
      const items = [...published.values()].filter(
        (room) => !url.searchParams.get('q') || room.roomNumber.includes(url.searchParams.get('q')),
      );
      return json({ items, total: items.length, page: 1, pageSize: 12 });
    }
    const guest = /^\/api\/v1\/public\/rooms\/([^/]+)(?:\/photos\/(\d+))?$/.exec(path);
    if (guest) {
      const snapshot = published.get(guest[1]);
      if (!snapshot) return json({}, 404);
      if (guest[2] !== undefined)
        return snapshot.photos.some((item) => item.index === Number(guest[2]))
          ? route.fulfill({ body: png, contentType: 'image/png', headers })
          : json({}, 404);
      return json(snapshot);
    }
    if (path.endsWith('/locations'))
      return json({ items: [location], totalCount: 1, page: 1, pageSize: 20 });
    if (path.includes('notifications')) return json([]);
    return json({ items: [], totalCount: 0, page: 1, pageSize: 20 });
  };
  await context.route('**/*', (route) => fixtureRoute(route));
  await guestContext.route('**/*', (route) => fixtureRoute(route, true));
  const owner = await context.newPage();
  const guest = await guestContext.newPage();
  for (const page of [owner, guest]) {
    page.setDefaultTimeout(25000);
    page.on('pageerror', (error) => pageErrors.push(error.message));
  }
  const screenshot = (page, name, fullPage = true) =>
    page.screenshot({ path: resolve(evidence, name + '.png'), fullPage });
  const loadedGuestPhoto = async (name) => {
    const image = guest.getByRole('img', { name });
    await image.waitFor();
    await image.evaluate(async (element) => {
      await element.decode();
      if (!element.naturalWidth) throw new Error('Public image did not load');
    });
  };
  const select = async (label, option) => {
    await owner.getByRole('combobox', { name: label, exact: true }).click();
    await owner.getByRole('option', { name: option, exact: true }).click();
  };
  const confirm = async () => {
    await owner.getByRole('dialog').getByRole('button', { name: 'Xác nhận', exact: true }).click();
  };
  const edit = async (room) => {
    await owner
      .getByRole('row')
      .filter({ hasText: 'Phòng ' + room.roomNumber })
      .getByRole('button', { name: 'Chỉnh sửa', exact: true })
      .click();
    await owner.getByRole('textbox', { name: 'Mô tả phòng', exact: true }).waitFor();
  };
  const close = async () => {
    await owner.getByRole('button', { name: 'Đóng chỉnh sửa phòng' }).click();
    await owner
      .getByRole('textbox', { name: 'Mô tả phòng', exact: true })
      .waitFor({ state: 'hidden' });
  };
  await owner.goto(ownerUrl + '/public-content');
  await owner.getByRole('combobox', { name: /Cơ sở/ }).click();
  await owner.getByRole('option', { name: location.name }).click();
  // Use the real sidebar and browser Back, not a new page/document. An invalid
  // contact field prevents autosave, so the unsaved draft must stay local.
  const localSummary = 'Nội dung cơ sở chưa lưu khi chuyển trang';
  const emailInput = owner.getByRole('textbox', { name: 'Email liên hệ', exact: true });
  const summaryInput = owner.getByRole('textbox', { name: 'Mô tả cơ sở', exact: true });
  const writesBeforeNavigation = trace.filter((entry) =>
    entry.path.includes('/public-content/'),
  ).length;
  await emailInput.fill('invalid-email');
  await summaryInput.fill(localSummary);
  await owner.locator('a[href="/locations"]').first().click();
  await owner.waitForURL('**/locations');
  check(
    'Unsaved location draft warns before document unload while on another route',
    await owner.evaluate(() => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    }),
  );
  await owner.goBack();
  await owner.waitForURL('**/public-content');
  await summaryInput.waitFor();
  check(
    'Browser Back restores unsaved location fields without an API mutation',
    (await summaryInput.inputValue()) === localSummary &&
      (await emailInput.inputValue()) === 'invalid-email' &&
      (await owner.getByRole('button', { name: 'Lưu bản nháp', exact: true }).isDisabled()) &&
      trace.filter((entry) => entry.path.includes('/public-content/')).length ===
        writesBeforeNavigation,
  );
  await screenshot(owner, 'owner-spa-restored-draft');
  // Restore the fixture baseline before exercising the original 16-room flow.
  await summaryInput.fill(location.summary);
  await emailInput.fill(location.contactEmail);
  roomListUnavailable = true;
  await owner.getByRole('tab', { name: 'Theo phòng' }).click();
  await owner.getByText('Chưa tải được danh sách phòng. Tải lại để xem dữ liệu.').waitFor();
  await owner.getByText('Không thể tải danh sách phòng.').waitFor();
  check(
    'Initial room-list failure renders unknown metrics instead of an empty property',
    (await owner.getByText('Chưa có phòng tại cơ sở.', { exact: true }).count()) === 0 &&
      (await owner
        .getByText('Tổng số phòng', { exact: true })
        .locator('..')
        .getByText('—', { exact: true })
        .count()) === 1 &&
      (await owner.getByRole('button', { name: 'Xem trước thay đổi' }).isDisabled()) &&
      (await owner.getByLabel('Chọn tối đa 100 phòng').isDisabled()),
  );
  await screenshot(owner, 'owner-room-list-initial-error');
  roomListUnavailable = false;
  await owner.getByRole('button', { name: 'Tải lại danh sách', exact: true }).click();
  await owner.getByLabel('Chọn phòng P.101').waitFor();
  await screenshot(owner, 'owner-desktop-before');
  await select('Lọc theo loại phòng', roomType.name);
  await owner.getByLabel('Mô tả mẫu công khai').fill(templateDescription);
  await owner.getByLabel('Tiện nghi mẫu công khai').fill('Wifi\nĐiều hòa');
  await owner.getByRole('button', { name: 'Lưu mẫu công khai' }).click();
  await owner.getByText(/Đã lưu mẫu công khai/).waitFor();
  check(
    'Template saved without publishing',
    template.description === templateDescription && published.size === 0,
  );
  // Reopen to check the persisted fixture is read from the API, not just local state.
  await select('Lọc theo loại phòng', 'Tất cả loại phòng');
  await select('Lọc theo loại phòng', roomType.name);
  await owner.getByLabel('Mô tả mẫu công khai').waitFor();
  check(
    'Template reloaded',
    (await owner.getByLabel('Mô tả mẫu công khai').inputValue()) === templateDescription,
  );
  await owner.getByRole('button', { name: 'Chuẩn bị áp dụng mẫu cho phòng cùng loại' }).click();
  bulkClicks++;
  await owner.getByRole('button', { name: 'Xem trước thay đổi' }).click();
  bulkClicks++;
  await owner.getByRole('table', { name: 'Xem trước thay đổi hàng loạt' }).waitFor();
  check(
    'Preview contains 16 selected rooms',
    previewRequest.targets.length === 16 && previewRequest.fillEmptyOnly,
  );
  check('Preview has no writes', rooms.filter((room) => room.version !== 1).length === 0);
  await owner.getByRole('button', { name: 'Xác nhận áp dụng thay đổi' }).click();
  bulkClicks++;
  await owner.getByText(/Đã áp dụng 16 phòng/).waitFor();
  check(
    'Applied 16 exact targets',
    applyRequest.targets.length === 16 && rooms.every((room) => room.version === 2),
  );
  check(
    'Custom room content preserved',
    target.description === custom && target.amenities.join() === 'Rèm riêng',
  );
  check(
    'Per-room effective rent used, legacy defaults not used',
    target.indicativePrice === 3200000 && original.indicativePrice === 3000000,
  );
  check('Bulk edit does not publish', published.size === 0);
  await screenshot(owner, 'owner-bulk-result');
  await guest.goto(guestUrl + '/rooms/' + target.roomId);
  await guest.getByText('Thông tin không tồn tại hoặc chưa được công bố.').waitFor();
  await edit(target);
  await owner.getByRole('combobox', { name: 'Phòng nguồn ảnh', exact: true }).click();
  await owner.getByRole('option', { name: original.roomNumber, exact: true }).click();
  await owner.getByRole('button', { name: 'Chọn ảnh nguồn 1' }).click();
  await owner.getByRole('button', { name: 'Thêm ảnh nguồn vào bản nháp' }).click();
  await confirm();
  // Wait for lost response, then explicitly retry the still-open intent.
  await owner.getByRole('dialog').getByRole('button', { name: 'Xác nhận', exact: true }).waitFor();
  await owner.getByRole('dialog').getByRole('button', { name: 'Xác nhận', exact: true }).click();
  await owner.getByRole('button', { name: 'Xóa ảnh 1' }).waitFor();
  check(
    'Shared photo retry was deduplicated',
    reuseAttempt >= 2 && reuseRequests.size === 1 && target.photos.length === 1,
  );
  check(
    'Shared photo reference matches original',
    reference.get(target.roomId + ':0') === reference.get(original.roomId + ':0'),
  );
  await owner.getByRole('button', { name: 'Xóa ảnh 1' }).scrollIntoViewIfNeeded();
  await screenshot(owner, 'owner-shared-photo-desktop', false);
  await owner.setViewportSize({ width: 390, height: 844 });
  await owner.getByRole('button', { name: 'Xóa ảnh 1' }).scrollIntoViewIfNeeded();
  await screenshot(owner, 'owner-shared-photo-mobile', false);
  check(
    'Owner mobile has no document overflow',
    await owner.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
  );
  await close();
  await owner.setViewportSize({ width: 1366, height: 900 });
  await owner.getByLabel('Chọn tối đa 100 phòng').check();
  await select('Cách áp dụng', 'Đăng lên website');
  await owner.getByRole('button', { name: 'Xem trước thay đổi' }).click();
  await owner.getByRole('button', { name: 'Xác nhận đăng lên website' }).click();
  await owner.getByText(/Đã áp dụng 16 phòng/).waitFor();
  check('Explicit publish creates 16 snapshots', published.size === 16);
  await guest.reload();
  await guest.getByRole('heading', { name: 'Phòng P.102', exact: true }).waitFor();
  await guest.getByText(custom, { exact: true }).waitFor();
  await loadedGuestPhoto('Phòng P.102 — ảnh 1');
  await screenshot(guest, 'guest-published-desktop');
  await guest.setViewportSize({ width: 390, height: 844 });
  await screenshot(guest, 'guest-published-mobile');
  check(
    'Guest mobile has no document overflow',
    await guest.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
  );
  await edit(original);
  await owner.getByRole('button', { name: 'Xóa ảnh 1' }).click();
  await confirm();
  await owner.getByRole('button', { name: 'Xóa ảnh 1' }).waitFor({ state: 'hidden' });
  check(
    'Draft removal does not modify published snapshot',
    original.photos.length === 0 && published.get(original.roomId).photos.length === 1,
  );
  await guest.goto(guestUrl + '/rooms/' + original.roomId);
  await loadedGuestPhoto('Phòng P.101 — ảnh 1');
  await owner.getByRole('button', { name: 'Đăng lên website', exact: true }).click();
  await confirm();
  await owner
    .getByRole('dialog', { name: 'Xuất bản thông tin đã duyệt' })
    .waitFor({ state: 'hidden' });
  check(
    'Republish removes only source snapshot reference',
    published.get(original.roomId).photos.length === 0 &&
      published.get(target.roomId).photos.length === 1,
  );
  await guest.reload();
  await guest.getByText('Chưa có ảnh được công bố.').waitFor();
  await guest.goto(guestUrl + '/rooms/' + target.roomId);
  await loadedGuestPhoto('Phòng P.102 — ảnh 1');
  await close();
  await guest.goto(guestUrl + '/rooms?q=P.102');
  await guest.getByRole('link', { name: 'Phòng P.102', exact: true }).waitFor();
  check(
    'Guest filtering preserves URL and scope',
    new URL(guest.url()).searchParams.get('q') === 'P.102' &&
      (await guest.getByRole('link', { name: 'Phòng P.101', exact: true }).count()) === 0,
  );
  await screenshot(guest, 'guest-search-mobile');
  // Simulate an independent Owner changing the same record after our editor loaded.
  await edit(original);
  const draftInput = owner.getByRole('textbox', { name: 'Mô tả phòng', exact: true });
  const localDraft = 'Bản nháp của tôi khi có xung đột';
  const concurrentDraft = 'Nội dung máy chủ vừa cập nhật';
  const oldVersion = original.version;
  const oldSnapshot = clone(published.get(original.roomId));
  const writesBeforeConflict = trace.length;
  original.description = concurrentDraft;
  original.version++;
  await draftInput.fill(localDraft);
  await owner.getByRole('button', { name: 'Lưu bản nháp', exact: true }).click();
  await confirm();
  await owner
    .getByRole('dialog')
    .getByText(/Nội dung đã được cập nhật ở phiên bản khác/)
    .waitFor();
  check(
    'Stale draft save rejected without overwriting concurrent content',
    original.description === concurrentDraft &&
      original.version === oldVersion + 1 &&
      trace
        .slice(writesBeforeConflict)
        .filter((entry) => entry.method === 'PUT' && entry.path.endsWith(original.roomId))
        .length === 1,
  );
  await owner.getByRole('dialog').getByRole('button', { name: 'Hủy', exact: true }).click();
  await owner
    .getByRole('dialog', { name: 'Lưu bản nháp', exact: true })
    .waitFor({ state: 'hidden' });
  await owner.getByRole('button', { name: 'Tải lại danh sách ảnh và trạng thái' }).click();
  await owner.getByRole('button', { name: 'Dùng bản nháp của tôi' }).waitFor();
  await owner.getByText(concurrentDraft, { exact: true }).waitFor();
  check(
    'Reload shows concurrent server content and preserves local draft',
    (await draftInput.inputValue()) === localDraft,
  );
  check(
    'Stale draft cannot be saved before explicit rebase',
    await owner.getByRole('button', { name: 'Lưu bản nháp', exact: true }).isDisabled(),
  );
  await screenshot(owner, 'owner-stale-draft');
  await owner.getByRole('button', { name: 'Dùng bản nháp của tôi' }).click();
  await owner.getByRole('button', { name: 'Lưu bản nháp', exact: true }).click();
  await confirm();
  await owner
    .getByRole('dialog', { name: 'Lưu bản nháp', exact: true })
    .waitFor({ state: 'hidden' });
  const conflictWrites = trace
    .slice(writesBeforeConflict)
    .filter((entry) => entry.method === 'PUT' && entry.path.endsWith(original.roomId));
  check(
    'Explicit rebase retries with fresh version and retained fields',
    conflictWrites.length === 2 &&
      conflictWrites[0].body.expectedVersion === oldVersion &&
      conflictWrites[1].body.expectedVersion === oldVersion + 1 &&
      conflictWrites[1].body.description === localDraft &&
      original.description === localDraft,
  );
  check(
    'Rebased draft does not change published snapshot',
    JSON.stringify(published.get(original.roomId)) === JSON.stringify(oldSnapshot),
  );
  await owner.getByRole('button', { name: 'Ẩn khỏi website', exact: true }).click();
  await confirm();
  await owner
    .getByRole('dialog', { name: 'Gỡ thông tin khỏi website', exact: true })
    .waitFor({ state: 'hidden' });
  check(
    'Versioned unpublish hides only selected room and preserves its draft',
    !published.has(original.roomId) &&
      published.size === 15 &&
      original.description === localDraft &&
      original.publicationStatus === 'Hidden',
  );
  await guest.goto(guestUrl + '/rooms/' + original.roomId);
  await guest.getByText('Thông tin không tồn tại hoặc chưa được công bố.').waitFor();
  await screenshot(guest, 'guest-unpublished-room');
  await guest.goto(guestUrl + '/rooms?q=P.101');
  check(
    'Unpublished room is absent from Guest search',
    (await guest.getByRole('link', { name: 'Phòng P.101', exact: true }).count()) === 0,
  );
  await guest.goto(guestUrl + '/rooms/' + target.roomId);
  await loadedGuestPhoto('Phòng P.102 — ảnh 1');
  check(
    'Other published room retains the shared image after unpublish',
    published.get(target.roomId).photos.length === 1 && reference.has(target.roomId + ':0'),
  );
  await screenshot(guest, 'guest-shared-photo-after-unpublish');
  await close();
  // Cached data may be displayed after a failed refetch, but its approval
  // cannot be applied. Recovery must send the newly read target version.
  const targetSelection = owner.getByLabel('Chọn phòng P.102', { exact: true });
  await targetSelection.check();
  await select('Cách áp dụng', 'Đăng lên website');
  const previewButton = owner.getByRole('button', { name: 'Xem trước thay đổi', exact: true });
  const applyButton = owner.getByRole('button', { name: 'Xác nhận đăng lên website', exact: true });
  const reloadList = owner.getByRole('button', { name: 'Tải lại danh sách', exact: true });
  await previewButton.click();
  await applyButton.waitFor();
  const writesBeforeStale = trace.length;
  roomListUnavailable = true;
  await reloadList.click();
  await owner.getByText(/Danh sách đang hiển thị dữ liệu lần tải trước/).waitFor();
  check(
    'Cached failed refetch keeps selection and blocks stale preview/apply without POST',
    (await targetSelection.isChecked()) &&
      (await previewButton.isDisabled()) &&
      (await applyButton.count()) === 0 &&
      trace.length === writesBeforeStale,
  );
  await screenshot(owner, 'owner-room-list-stale-error');
  target.version++;
  roomListUnavailable = false;
  await reloadList.click();
  await previewButton.click();
  await applyButton.waitFor();
  check(
    'Room-list retry previews the newly fetched version without applying it',
    previewRequest.targets.length === 1 &&
      previewRequest.targets[0].roomId === target.roomId &&
      previewRequest.targets[0].expectedVersion === target.version &&
      trace.slice(writesBeforeStale).filter((entry) => entry.path.endsWith('/bulk/apply'))
        .length === 0,
  );
  await owner.getByRole('button', { name: 'Bỏ chọn tất cả', exact: true }).click();
  check('No uncaught browser errors', pageErrors.length === 0);
  const result = {
    status: 'PASS',
    fixtureOnly: true,
    bulkClicksAfterTypeSelected: bulkClicks,
    rooms: 16,
    assertions,
    pageErrors,
    trace,
  };
  await writeFile(resolve(evidence, 'workflow-result.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ ...result, trace: trace.length }, null, 2));
} catch (error) {
  await writeFile(
    resolve(evidence, 'workflow-result.json'),
    JSON.stringify(
      { status: 'FAIL', fixtureOnly: true, assertions, pageErrors, error: String(error), trace },
      null,
      2,
    ),
  );
  throw error;
} finally {
  await browser?.close();
  for (const server of servers) await new Promise((done) => server.close(done));
}
