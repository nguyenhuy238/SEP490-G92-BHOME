// Isolated browser proof using the actual RN Web draft screen and synthetic API data.
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
const root = process.cwd();
const dir = path.join(root, '.tmp/initial-payment-browser');
await fs.mkdir(dir, { recursive: true });
const write = (name, text) => fs.writeFile(path.join(dir, name), text);
await write(
  'session.ts',
  `const api={request:async(p,i)=>{const r=await fetch(p,i);if(!r.ok)throw {status:r.status};return r.json()}};export const useSession=()=>({session:{roles:['Staff']},api});`,
);
await write(
  'router.ts',
  `export const router={setParams(){}};export const useLocalSearchParams=()=>({});`,
);
await write(
  'native.ts',
  `export const randomUUID=()=>crypto.randomUUID();export const isAvailableAsync=async()=>false;export const shareAsync=async()=>{};export class Directory{};export class File{};export const Paths={cache:''};export const uuid={v4:()=>crypto.randomUUID()};`,
);
await write('icons.tsx', `export default function Icon(){return null}`);
await write(
  'safe.tsx',
  `import React from'react';import{View}from'react-native';export const initialWindowMetrics={frame:{x:0,y:0,width:390,height:844},insets:{top:0,bottom:0,left:0,right:0}};export const SafeAreaProvider=View;export const SafeAreaView=View;export const useSafeAreaInsets=()=>({top:0,bottom:0,left:0,right:0});export const SafeAreaInsetsContext=React.createContext({top:0,bottom:0,left:0,right:0});`,
);
await write(
  'unused.tsx',
  `export const MainDraftSigningReview=()=>null;export const ContractPdfPreview=()=>null;`,
);
await write(
  'choice.tsx',
  `import React from'react';export const ChoiceField=({label,value,options,onChange,disabled})=><label style={{fontSize:14,color:'#193653',display:'grid',gap:8}}>{label}<select aria-label={label} value={value} disabled={disabled} onChange={e=>onChange(e.target.value)} style={{minHeight:48,fontSize:14,padding:8,border:'1px solid #64748b',borderRadius:8,background:'white'}}>{options.map(o=><option key={o.id} value={o.id}>{o.label}</option>)}</select></label>`,
);
await write(
  'index.html',
  '<html lang="vi"><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><script type="module" src="/entry.tsx"></script></html>',
);
const glyphs = JSON.parse(
  await fs.readFile(
    path.join(
      root,
      'node_modules/@expo/vector-icons/build/vendor/react-native-vector-icons/glyphmaps/MaterialCommunityIcons.json',
    ),
    'utf8',
  ),
);
await write(
  'entry.tsx',
  `import React from'react';import{createRoot}from'react-dom/client';import{PaperProvider}from'react-native-paper';import{MainInitialPaymentCard}from'../../src/mobile/src/features/contracts/main/MainInitialPaymentCard';import{contractClient}from'../../packages/client-core/src/contracts';import{theme}from'../../src/mobile/src/theme/theme';import './style.css';const icons=${JSON.stringify(glyphs)};const api=contractClient(async(p,i)=>(await fetch(p,i)).json());const paid=()=>{};createRoot(document.getElementById('root')).render(<PaperProvider theme={theme} settings={{icon:({name,color,size})=><span aria-hidden style={{fontFamily:'mdi',fontSize:size,color}}>{String.fromCodePoint(icons[name]||icons['circle-outline'])}</span>}}><header>BHOME · Thanh toán ban đầu · 6/7</header><main><MainInitialPaymentCard api={api} contractId="synthetic" onPaid={paid} focused={new URLSearchParams(location.search).get('baseline')!=='1'}/></main><aside><button style={{minHeight:48}}>Quay lại</button><button style={{minHeight:48}}>Kiểm tra kích hoạt</button></aside><nav>Trang chủ · Công việc · Phòng · Tài khoản</nav></PaperProvider>);`,
);
await write(
  'style.css',
  `@font-face{font-family:mdi;src:url('/@fs/${root.replaceAll('\\', '/')}/node_modules/@expo/vector-icons/build/vendor/react-native-vector-icons/Fonts/MaterialCommunityIcons.ttf')}html,body,#root{height:100%;margin:0}*{box-sizing:border-box}body{font-family:Arial;background:white}#root{display:flex;flex-direction:column}header{padding:18px 16px;color:#193653;border-bottom:1px solid #e2e8f0;font-weight:700}main{padding:16px;overflow:auto;flex:1;min-height:0}aside{flex-shrink:0}nav{padding:18px 8px;text-align:center;font-size:12px;border-top:1px solid #e2e8f0;color:#193653}header,main,aside,nav{width:100%;max-width:960px;margin-inline:auto}`,
);
await fs.appendFile(
  path.join(dir, 'style.css'),
  ['Regular', 'Medium', 'SemiBold', 'Bold']
    .map(
      (f) =>
        `@font-face{font-family:Inter-${f};src:url('/@fs/${root.replaceAll('\\', '/')}/src/mobile/assets/fonts/Inter-${f}.ttf')}`,
    )
    .join('\n'),
);
const req = createRequire(path.join(root, 'src/owner-web/package.json'));
const { createServer } = await import(pathToFileURL(req.resolve('vite')).href);
const { default: react } = await import(pathToFileURL(req.resolve('@vitejs/plugin-react')).href);
const server = await createServer({
  configFile: false,
  root: dir,
  plugins: [react()],
  server: { host: '127.0.0.1', port: 8199, strictPort: true, fs: { allow: [root] } },
  resolve: {
    extensions: ['.web.js', '.web.ts', '.web.tsx', '.js', '.ts', '.tsx', '.json'],
    dedupe: ['react', 'react-dom'],
    alias: [
      {
        find: /^react-native$/,
        replacement: path.join(root, 'node_modules/react-native-web/dist/index.js'),
      },
      { find: /.*\/lib\/SessionProvider$/, replacement: path.join(dir, 'session.ts') },
      { find: /.*\/components\/WorkflowControls$/, replacement: path.join(dir, 'choice.tsx') },
      { find: /^react-native-safe-area-context$/, replacement: path.join(dir, 'safe.tsx') },
      { find: /^@expo\/vector-icons.*$/, replacement: path.join(dir, 'icons.tsx') },
      { find: /^expo-router$/, replacement: path.join(dir, 'router.ts') },
      {
        find: /^expo$|^expo-crypto$|^expo-file-system$|^expo-sharing$|^expo-image-picker$|^expo-image-manipulator$/,
        replacement: path.join(dir, 'native.ts'),
      },
      {
        find: /.*\/MainDraftSigningReview$|.*\/signing\/ContractPdfPreview$/,
        replacement: path.join(dir, 'unused.tsx'),
      },
    ],
  },
  define: { global: 'globalThis', __DEV__: 'true', 'process.env.EXPO_PUBLIC_API_BASE_URL': '""' },
  optimizeDeps: {
    include: ['react', 'react-dom/client', 'react-native-web', 'react-native-paper'],
  },
});
await server.listen();
const browser = await chromium.launch({
  executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  headless: true,
});

const period = (i, status = 'PAID') => ({
  startDate: '2027-01-01',
  endDate: '2027-01-31',
  amount: '3200000',
  status,
});
let data = {
  contractId: 'synthetic',
  availability: 'Settled',
  signingComplete: true,
  paid: true,
  requiredDeposit: '6400000',
  holdingCredit: '3200000',
  verifiedDeposit: '6400000',
  firstMonthRent: '3200000',
  verifiedRentAndFees: '9600000',
  outstandingDeposit: '0',
  outstandingRentAndFees: '0',
  outstandingAmount: '0',
  transferReference: 'SYNTHETIC',
  charges: [],
  meteredRates: [],
  advanceRent: {
    requestedPeriods: 3,
    paidPeriods: 3,
    mandatoryAmount: '9600000',
    optionalAmount: '6400000',
    totalAmount: '16000000',
    receivedAmount: '16000000',
    unusedAmount: '6400000',
    periods: [period(0), period(1), period(2)],
    roomPaidPeriods: [period(0, 'INITIAL'), period(1, 'AVAILABLE')],
    registrationAllowed: false,
    maxPeriods: 3,
    status: 'PAID',
  },
};
const errors = [];
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/api/v1/**', (r) => r.fulfill({ json: data }));
  const widths = [320, 360, 375, 390, 414, 430, 768, 1024, 1440];
  let baseline, after;
  for (const width of widths) {
    await page.setViewportSize({ width, height: 844 });
    if (width === 390) {
      await page.goto('http://127.0.0.1:8199?baseline=1');
      await page.getByText('Đã thanh toán đủ', { exact: true }).waitFor();
      baseline = await page.locator('main').evaluate((e) => {
        const children = [...e.children];
        return (
          Math.max(...children.map((c) => c.getBoundingClientRect().bottom)) -
          Math.min(...children.map((c) => c.getBoundingClientRect().top))
        );
      });
      await page.screenshot({ path: path.join(dir, 'before-390.png'), fullPage: true });
    }
    await page.goto('http://127.0.0.1:8199');
    await page.getByText('Đã thanh toán đủ', { exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Tạo QR thanh toán' }).count(), 0);
    assert.equal(await page.getByText('Tiền cọc yêu cầu', { exact: true }).count(), 0);
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
      false,
    );
    if (width === 390)
      after = await page.locator('main').evaluate((e) => {
        const children = [...e.children];
        return (
          Math.max(...children.map((c) => c.getBoundingClientRect().bottom)) -
          Math.min(...children.map((c) => c.getBoundingClientRect().top))
        );
      });
    await page.screenshot({ path: path.join(dir, `paid-${width}.png`), fullPage: true });
  }
  await page.getByRole('button', { name: 'Xem chi tiết thanh toán', exact: true }).click();
  await page.getByText('Tiền cọc yêu cầu', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Quy định tiền thuê trả trước', exact: true }).click();
  for (const partial of [false, true]) {
    data = {
      ...data,
      paid: false,
      availability: 'Available',
      verifiedDeposit: partial ? '3200000' : '0',
      verifiedRentAndFees: '0',
      outstandingDeposit: '3200000',
      outstandingRentAndFees: '3200000',
      outstandingAmount: '6400000',
      qrImageDataUri:
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jh3sAAAAASUVORK5CYII=',
    };
    await page.setViewportSize({ width: 320, height: 844 });
    await page.reload();
    await page
      .getByText(partial ? 'Đã thanh toán một phần' : 'Chờ thanh toán', { exact: true })
      .waitFor();
    await page.getByRole('button', { name: 'Tạo QR thanh toán', exact: true }).click();
    await page.getByLabel('QR thanh toán ban đầu').waitFor();
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
      false,
    );
    await page.screenshot({
      path: path.join(dir, partial ? 'partial-320.png' : 'unpaid-320.png'),
      fullPage: true,
    });
  }
  assert.deepEqual(errors, []);
  const reduction = 1 - after / baseline;
  assert.ok(reduction >= 0.5, `reduction ${reduction}`);
  await fs.writeFile(
    path.join(dir, 'result.json'),
    JSON.stringify({ widths, baseline, after, reduction, errors }, null, 2),
  );
  console.log({ baseline, after, reduction });
} finally {
  await browser.close();
  await server.close();
}
