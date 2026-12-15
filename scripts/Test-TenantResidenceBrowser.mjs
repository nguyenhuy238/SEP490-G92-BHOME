// Real React Native Web screen; isolated, synthetic API responses, no account or live backend.
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { execFileSync } from 'node:child_process';

const root = process.cwd();
const dir = path.join(root, '.tmp/tenant-residence-browser');
await fs.mkdir(dir, { recursive: true });
const stage = process.env.BHOME_RESIDENCE_VISUAL_STAGE || 'after';
const output = path.join(dir, stage);
await fs.mkdir(output, { recursive: true });
const req = createRequire(path.join(root, 'src/owner-web/package.json'));
const { createServer } = await import(pathToFileURL(req.resolve('vite')).href);
const { default: react } = await import(pathToFileURL(req.resolve('@vitejs/plugin-react')).href);
await fs.writeFile(
  path.join(dir, 'session.ts'),
  `export const useSession=()=>({session:{roles:['Tenant'],userId:'synthetic-tenant'},api:{request:async(path,init,type)=>{const r=await fetch(path,init);if(!r.ok)throw {status:r.status};return type==='bytes'?new Uint8Array(await r.arrayBuffer()):r.json()}}});`,
);
await fs.writeFile(
  path.join(dir, 'router.ts'),
  `import {useEffect} from 'react';export const useLocalSearchParams=()=>({});export const useFocusEffect=(cb)=>useEffect(cb,[cb]);`,
);
await fs.writeFile(
  path.join(dir, 'native.ts'),
  `export const uuid={v4:()=>crypto.randomUUID()};export const randomUUID=()=>crypto.randomUUID();export const manipulateAsync=()=>{throw Error('Native image manipulation unavailable in browser proof')};export const SaveFormat={JPEG:'jpeg'};export const requestCameraPermissionsAsync=async()=>({granted:true});export const launchImageLibraryAsync=()=>new Promise(resolve=>{const input=document.createElement('input');input.type='file';input.multiple=true;input.accept='image/*';input.onchange=()=>resolve({canceled:false,assets:[...input.files].map(file=>({file,uri:URL.createObjectURL(file),mimeType:file.type}))});input.click()});export const launchCameraAsync=launchImageLibraryAsync;`,
);
await fs.writeFile(path.join(dir, 'icons.tsx'), `export default function Icon(){return null}`);
await fs.writeFile(
  path.join(dir, 'choice.tsx'),
  `import React from'react';import{RadioButton}from'react-native-paper';export const ChoiceField=({value,options,onChange})=><RadioButton.Group value={value} onValueChange={onChange}>{options.map(o=><RadioButton.Item key={o.id} value={o.id} label={o.label}/>)}</RadioButton.Group>`,
);
const originalPath = path.join(root, 'src/mobile/src/features/tenant/TenantResidenceScreen.tsx');
if (stage === 'before') {
  const baseline = execFileSync(
    'git',
    ['show', 'HEAD:src/mobile/src/features/tenant/TenantResidenceScreen.tsx'],
    { encoding: 'utf8' },
  ).replace(
    /from ['"](\.[^'"]+)['"]/g,
    (_, p) => `from '${path.resolve(path.dirname(originalPath), p).replaceAll('\\', '/')}'`,
  );
  await fs.writeFile(path.join(dir, 'baseline.tsx'), baseline);
}
await fs.writeFile(
  path.join(dir, 'safe.tsx'),
  `import React from 'react';import{View}from'react-native';export const initialWindowMetrics={frame:{x:0,y:0,width:390,height:900},insets:{top:0,bottom:0,left:0,right:0}};export const SafeAreaInsetsContext=React.createContext({top:0,bottom:0,left:0,right:0});export const SafeAreaProvider=({children})=><View style={{flex:1}}>{children}</View>;export const SafeAreaView=View;export const useSafeAreaInsets=()=>({top:0,bottom:0,left:0,right:0});export const useSafeAreaFrame=()=>({x:0,y:0,width:innerWidth,height:innerHeight});`,
);
await fs.writeFile(
  path.join(dir, 'index.html'),
  '<html lang="vi"><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><script type="module" src="/entry.tsx"></script></html>',
);
const glyphFile = path.join(
  root,
  'node_modules/@expo/vector-icons/build/vendor/react-native-vector-icons/glyphmaps/MaterialCommunityIcons.json',
);
const glyphs = JSON.parse(await fs.readFile(glyphFile, 'utf8'));
await fs.writeFile(
  path.join(dir, 'entry.tsx'),
  `import React from 'react';import{createRoot}from'react-dom/client';import{PaperProvider}from'react-native-paper';import{SafeAreaProvider}from'react-native-safe-area-context';import{TenantResidenceScreen}from'../../src/mobile/src/features/tenant/TenantResidenceScreen';import{theme}from'../../src/mobile/src/theme/theme';import './style.css';const glyphs=${JSON.stringify(glyphs)};createRoot(document.getElementById('root')!).render(<SafeAreaProvider><PaperProvider theme={theme} settings={{icon:({name,color,size})=><span aria-hidden style={{fontFamily:'mdi',fontSize:size,color}}>{String.fromCodePoint(glyphs[name]||glyphs['circle-outline'])}</span>}}><header>BHOME <span>Không gian của bạn</span></header><main><TenantResidenceScreen/></main><nav aria-label="Điều hướng chính"><span>Trang chủ</span><span>Phòng của tôi</span><span>Thông báo</span><span>Tài khoản</span></nav></PaperProvider></SafeAreaProvider>);`,
);
await fs.writeFile(
  path.join(dir, 'style.css'),
  `@font-face{font-family:mdi;src:url('/@fs/${root.replaceAll('\\', '/')}/node_modules/@expo/vector-icons/build/vendor/react-native-vector-icons/Fonts/MaterialCommunityIcons.ttf')}html,body,#root{height:100%;margin:0}*{box-sizing:border-box}body{background:#f9f9ff;font-family:Arial}header{height:64px;padding:20px 16px;color:#172b4d;background:white;font-weight:700;border-bottom:1px solid #e2e8f0}header span{float:right;font-size:12px;font-weight:400}main{padding:16px;flex:1;min-height:0;overflow:auto}nav{height:64px;flex-shrink:0;display:flex;justify-content:space-around;align-items:center;background:white;border-top:1px solid #e2e8f0;font-size:12px;color:#172b4d}#root>div{height:100%;display:flex;flex-direction:column}`,
);
await fs.appendFile(
  path.join(dir, 'style.css'),
  ['Regular', 'Medium', 'SemiBold', 'Bold']
    .map(
      (face) =>
        `@font-face{font-family:Inter-${face};src:url('/@fs/${root.replaceAll('\\', '/')}/src/mobile/assets/fonts/Inter-${face}.ttf')}`,
    )
    .join('\n'),
);
const server = await createServer({
  configFile: false,
  root: dir,
  plugins: [react()],
  server: { host: '127.0.0.1', port: 8197, strictPort: true, fs: { allow: [root] } },
  resolve: {
    extensions: ['.web.js', '.web.ts', '.web.tsx', '.js', '.ts', '.tsx', '.json'],
    dedupe: ['react', 'react-dom'],
    alias: [
      {
        find: /^react-native$/,
        replacement: path.join(root, 'node_modules/react-native-web/dist/index.js'),
      },
      ...(stage === 'before'
        ? [
            {
              find: /.*\/features\/tenant\/TenantResidenceScreen$/,
              replacement: path.join(dir, 'baseline.tsx'),
            },
          ]
        : []),
      { find: /.*\/components\/WorkflowControls$/, replacement: path.join(dir, 'choice.tsx') },
      { find: /^react-native-safe-area-context$/, replacement: path.join(dir, 'safe.tsx') },
      { find: /^@expo\/vector-icons.*$/, replacement: path.join(dir, 'icons.tsx') },
      { find: /.*\/lib\/SessionProvider$/, replacement: path.join(dir, 'session.ts') },
      { find: /^expo-router$/, replacement: path.join(dir, 'router.ts') },
      {
        find: /^expo$|^expo-crypto$|^expo-file-system$|^expo-image-manipulator$|^expo-image-picker$/,
        replacement: path.join(dir, 'native.ts'),
      },
    ],
  },
  define: {
    global: 'globalThis',
    __DEV__: 'true',
    'process.env.EXPO_PUBLIC_API_BASE_URL': '""',
    'process.env.EXPO_PUBLIC_DEV_SAMPLE_PHOTOS': '"false"',
  },
  optimizeDeps: {
    include: ['react', 'react-dom/client', 'react-native-web', 'react-native-paper'],
  },
});
await server.listen();
const browser = await chromium.launch({
  executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  headless: true,
});
const failures = [];
const contract = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  resident = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const task = {
  contractId: contract,
  residentId: resident,
  locationId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  roomId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  roomNumber: 'P.101',
  locationName: 'Cơ sở minh họa BHome',
  residentLabel: 'Nguyễn Người Thuê (dữ liệu tổng hợp)',
  residentRole: 'Representative',
  tenantUserId: 'synthetic-tenant',
  residenceFrom: '2026-11-01',
  actualResidenceFrom: '2026-11-01',
  status: 'InProgress',
  hasEvidence: false,
  evidence: [],
  resultAt: null,
  ownerConfirmed: false,
  ownerConfirmedAt: null,
  reference: 'synthetic-reference',
  history: [],
  registrationRequired: true,
};
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => failures.push(e.message));
  let rows = [structuredClone(task)];
  let failedWrite = false,
    writes = [];
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jh3sAAAAASUVORK5CYII=',
    'base64',
  );
  await page.route('**/api/v1/residence-tasks**', (route) => {
    const url = new URL(route.request().url());
    const member = rows.find((t) => url.pathname.includes('/' + t.residentId));
    if (url.pathname.endsWith('/evidence')) {
      if (route.request().method() === 'GET')
        return route.fulfill({ contentType: 'image/png', body: png });
      writes.push({ kind: 'upload' });
      member.hasEvidence = true;
      member.evidence = [
        ...(member.evidence || []),
        {
          id: crypto.randomUUID(),
          contentType: 'image/png',
          length: png.length,
          uploadedAt: '2026-11-12T02:30:00Z',
        },
      ];
      return route.fulfill({ json: member });
    }
    if (route.request().method() === 'PUT') {
      const body = route.request().postDataJSON();
      writes.push(body);
      if (failedWrite) return route.fulfill({ status: 503, json: { code: 'unavailable' } });
      Object.assign(member, body);
      return route.fulfill({ json: member });
    }
    const pageNumber = Number(url.searchParams.get('page') || 1);
    const scoped = url.searchParams.get('contractId')
      ? rows.filter((t) => t.contractId === url.searchParams.get('contractId'))
      : rows;
    return route.fulfill({
      json: member || {
        items: scoped.slice((pageNumber - 1) * 20, pageNumber * 20),
        page: pageNumber,
        pageSize: 20,
        totalCount: scoped.length,
      },
    });
  });
  for (const width of [320, 360, 390, 414, 430, 768, 1024, 1280, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('http://127.0.0.1:8197');
    await page.getByText('Nguyễn Người Thuê (dữ liệu tổng hợp)', { exact: true }).first().waitFor();
    await page.screenshot({ path: path.join(output, `individual-${width}.png`), fullPage: true });
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      `overflow ${width}`,
    );
  }
  if (stage === 'after') {
    await page.getByRole('radio', { name: 'Đã có kết quả đăng ký', exact: true }).click();
    await page.getByRole('button', { name: 'Gửi kết quả cho chủ nhà', exact: true }).click();
    await page.getByText('Nhập ngày có kết quả thực tế.', { exact: true }).waitFor();
    assert.equal(writes.length, 0);
    await page.getByRole('button', { name: 'Xem hướng dẫn', exact: true }).click();
    await page.getByRole('button', { name: 'Đã hiểu', exact: true }).click();
    const invalidChoice = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Chọn ảnh', exact: true }).click();
    await (
      await invalidChoice
    ).setFiles({ name: 'invalid.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg/>') });
    await page.getByText('Chỉ nhận ảnh JPG hoặc PNG.', { exact: true }).waitFor();
    assert.equal(writes.length, 0);
    const choose = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Chọn ảnh', exact: true }).click();
    await (await choose).setFiles({ name: 'synthetic.png', mimeType: 'image/png', buffer: png });
    await page.getByRole('button', { name: 'Xem ảnh đã chọn 1', exact: true }).click();
    await page.getByRole('button', { name: 'Đóng ảnh minh chứng', exact: true }).click();
    await page.getByRole('button', { name: 'Xóa ảnh 1', exact: true }).click();
    const chooseAgain = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Chọn ảnh', exact: true }).click();
    await (
      await chooseAgain
    ).setFiles([
      { name: 'synthetic-1.png', mimeType: 'image/png', buffer: png },
      { name: 'synthetic-2.png', mimeType: 'image/png', buffer: png },
    ]);
    await page.getByRole('button', { name: 'Lưu ảnh minh chứng', exact: true }).click();
    await page
      .getByText('Đã lưu ảnh minh chứng cho các thành viên được chọn.', { exact: true })
      .waitFor();
    assert.equal(writes.filter((w) => w.kind === 'upload').length, 2);
    await page
      .getByRole('textbox', { name: 'Ngày có kết quả (dd/MM/yyyy)', exact: true })
      .fill('12/11/2026');
    await page
      .getByRole('textbox', { name: 'Giờ có kết quả (HH:mm, giờ Việt Nam)', exact: true })
      .fill('09:30');
    await page.getByRole('button', { name: 'Thông tin bổ sung', exact: true }).click();
    await page
      .getByRole('textbox', { name: 'Ghi chú (không bắt buộc)', exact: true })
      .fill('Nội dung giữ lại khi lỗi');
    failedWrite = true;
    await page.getByRole('button', { name: 'Gửi kết quả cho chủ nhà', exact: true }).click();
    await page
      .getByText(/Chưa xác nhận được kết quả từ máy chủ/)
      .first()
      .waitFor();
    assert.equal(
      await page
        .getByRole('textbox', { name: 'Ghi chú (không bắt buộc)', exact: true })
        .inputValue(),
      'Nội dung giữ lại khi lỗi',
    );
    assert.equal(writes.at(-1).resultAt, '2026-11-12T02:30:00.000Z');
    failedWrite = false;
    await page.getByRole('button', { name: 'Kiểm tra dữ liệu mới', exact: true }).click();
    await page.getByRole('checkbox', { name: 'Tôi đã đối chiếu dữ liệu mới', exact: true }).click();
    await page.getByRole('button', { name: 'Gửi kết quả cho chủ nhà', exact: true }).click();
    await page.getByText('Chờ chủ nhà xác nhận', { exact: true }).waitFor();
    assert.equal(
      await page
        .getByRole('textbox', { name: 'Giờ có kết quả (HH:mm, giờ Việt Nam)', exact: true })
        .count(),
      0,
    );
    for (const state of [
      'Pending',
      'Awaiting',
      'Confirmed',
      'Household',
      'HouseholdConfirmed',
      'NotRequired',
      'Unknown',
    ]) {
      rows = [
        {
          ...task,
          status:
            state === 'Pending'
              ? 'Pending'
              : state === 'Unknown'
                ? 'FutureState'
                : state === 'Awaiting' || state === 'Confirmed' || state === 'HouseholdConfirmed'
                  ? 'Completed'
                  : 'InProgress',
          ownerConfirmed: state === 'Confirmed' || state === 'HouseholdConfirmed',
          hasEvidence:
            state === 'Awaiting' || state === 'Confirmed' || state === 'HouseholdConfirmed',
          registrationRequired: state !== 'NotRequired',
          resultAt: state === 'Awaiting' || state === 'Confirmed' ? '2026-11-12T02:30:00Z' : null,
        },
      ];
      if (state === 'Household' || state === 'HouseholdConfirmed')
        rows.push({
          ...task,
          residentId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
          residentRole: 'CoOccupant',
          residentLabel: 'Thành viên cùng ở có họ tên rất dài để kiểm tra xuống dòng tự nhiên',
          status: 'Completed',
          ownerConfirmed: true,
        });
      for (const width of [390, 1280]) {
        await page.setViewportSize({ width, height: 900 });
        await page.goto('http://127.0.0.1:8197');
        await page
          .getByText('Nguyễn Người Thuê (dữ liệu tổng hợp)', { exact: true })
          .first()
          .waitFor();
        await page.screenshot({ path: path.join(output, `${state}-${width}.png`), fullPage: true });
        if (state === 'Household') {
          await page.getByRole('radio', { name: 'Đã có kết quả đăng ký', exact: true }).click();
          await page.getByText('Đã chọn 1/2 thành viên', { exact: true }).waitFor();
          await page
            .getByRole('button', { name: 'Xem trạng thái từng thành viên', exact: true })
            .click();
          await page.screenshot({
            path: path.join(output, `household-form-${width}.png`),
            fullPage: true,
          });
        }
        assert.ok(
          await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
          `${state} overflow`,
        );
      }
    }
    rows = [];
    rows = Array.from({ length: 23 }, (_, i) => ({
      ...task,
      residentId: i === 0 ? resident : `${String(i).padStart(8, '0')}-eeee-4eee-8eee-eeeeeeeeeeee`,
      residentRole: i === 0 ? 'Representative' : 'CoOccupant',
      residentLabel: i === 0 ? task.residentLabel : `Thành viên minh họa ${i}`,
      ownerConfirmed: i > 0,
      status: i > 0 ? 'Completed' : 'InProgress',
    }));
    await page.goto('http://127.0.0.1:8197');
    await page.getByText('22/23 thành viên đã được chủ nhà xác nhận', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Xem trạng thái từng thành viên', exact: true }).click();
    await page
      .getByRole('button', { name: 'Xem hồ sơ Thành viên minh họa 22', exact: true })
      .click();
    await page.getByText('Thành viên minh họa 22', { exact: true }).first().waitFor();
    await page.screenshot({
      path: path.join(output, 'paginated-household-1280.png'),
      fullPage: true,
    });
    rows = [];
    await page.goto('http://127.0.0.1:8197');
    await page.getByText('Chưa có hồ sơ theo dõi tạm trú.', { exact: true }).waitFor();
    await page.screenshot({ path: path.join(output, 'empty-1280.png'), fullPage: true });
  }
  assert.deepEqual(failures, []);
  await fs.writeFile(
    path.join(output, 'result.json'),
    JSON.stringify(
      { stage, widths: [320, 360, 390, 414, 430, 768, 1024, 1280, 1440], errors: failures },
      null,
      2,
    ),
  );
  console.log(`PASS ${stage}: responsive screen captures at ${output}`);
} finally {
  await browser.close();
  await server.close();
}
