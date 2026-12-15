// Isolated browser proof using the actual RN Web draft screen and synthetic API data.
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
const root = process.cwd();
const dir = path.join(root, '.tmp/lease-payment-browser');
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
  `import React,{useCallback,useState,useMemo}from'react';import{createRoot}from'react-dom/client';import{PaperProvider}from'react-native-paper';import{MainDraftScreen}from'../../src/mobile/src/features/contracts/main/MainDraftScreen';import{WorkspaceFooterContext}from'../../src/mobile/src/components/WorkspaceFooter';import{theme}from'../../src/mobile/src/theme/theme';import './style.css';const glyphs=${JSON.stringify(glyphs)};function App(){const[footer,setFooter]=useState(null);const screen=useMemo(()=><MainDraftScreen roomId="room" representativeResidentId="resident" residentIds={['resident']} persistRoute={false} onCancel={()=>{}} onList={()=>{}} onPrevious={()=>{}}/>,[]);const register=useCallback(c=>{setFooter(c);return()=>setFooter(null)},[]);return <PaperProvider theme={theme} settings={{icon:({name,color,size})=><span aria-hidden style={{fontFamily:'mdi',fontSize:size,color}}>{String.fromCodePoint(glyphs[name]||glyphs['circle-outline'])}</span>}}><header>BHOME · Cơ sở minh họa</header><main><WorkspaceFooterContext.Provider value={register}>{screen}</WorkspaceFooterContext.Provider></main><aside>{footer}</aside><nav>Trang chủ · Công việc · Phòng · Tài khoản</nav></PaperProvider>}createRoot(document.getElementById('root')).render(<App/>);`,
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
  server: { host: '127.0.0.1', port: 8198, strictPort: true, fs: { allow: [root] } },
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
const period = (i, status = 'REGISTERED') => ({
  startDate: `2027-${String(i + 1).padStart(2, '0')}-01`,
  endDate: `2027-${String(i + 1).padStart(2, '0')}-28`,
  amount: '3200000',
  status,
});
let preparation = {
  roomId: 'room',
  locationId: 'location',
  locationName: 'Cơ sở minh họa có tên dài để kiểm tra xuống dòng trên điện thoại',
  roomNumber: 'P.101',
  address: 'Địa chỉ minh họa',
  effectiveOn: '2026-12-12',
  residents: [
    {
      id: 'resident',
      fullName: 'Nguyễn Người Thuê Minh Họa Có Họ Tên Dài',
      representative: true,
      phone: '0900000000',
    },
  ],
  charges: [{ id: 'rent', chargeCode: 'RENT', name: 'Tiền thuê', rate: '3200000', version: 1 }],
  securityDeposit: '6400000',
  paymentTerms: 'Chuyển khoản',
  ownerName: 'Chủ nhà minh họa',
  blockers: [],
  advanceRent: {
    requestedPeriods: 1,
    paidPeriods: 0,
    registrationAllowed: true,
    maxPeriods: 12,
    mandatoryAmount: '9600000',
    optionalAmount: '0',
    totalAmount: '9600000',
    receivedAmount: '0',
    unusedAmount: '0',
    status: 'REGISTERED',
    monthlyRent: '3200000',
    requiredDeposit: '6400000',
    holdingCredit: '0',
    outstandingDeposit: '6400000',
    initialRent: '3200000',
    periods: [period(0)],
    roomPaidPeriods: [],
  },
};
const errors = [];
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/api/v1/**', (r) => r.fulfill({ json: preparation }));
  for (const width of [320, 360, 375, 390, 414, 430, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('http://127.0.0.1:8198');
    await page.getByText('Thông tin thanh toán', { exact: true }).waitFor();
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
      false,
      `overflow ${width}`,
    );
    assert.equal(await page.getByText('Đã thanh toán giữ chỗ', { exact: true }).count(), 0);
    await page.screenshot({ path: path.join(dir, `lease-${width}.png`), fullPage: true });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  preparation = {
    ...preparation,
    advanceRent: {
      ...preparation.advanceRent,
      registrationAllowed: false,
      totalAmount: '0',
      mandatoryAmount: '0',
      roomPaidPeriods: [period(0, 'INITIAL'), period(1, 'AVAILABLE')],
      periods: Array.from({ length: 12 }, (_, i) => period(i)),
    },
  };
  await page.reload();
  await page
    .getByText('Không phát sinh khoản thanh toán trong lần đăng ký này.', { exact: true })
    .waitFor();
  await page.getByRole('button', { name: 'Chi tiết tính tiền', exact: true }).click();
  await page.getByText('Đã thanh toán giữ chỗ', { exact: true }).waitFor();
  await page
    .getByRole('button', { name: 'Các kỳ đã thanh toán chung của phòng', exact: true })
    .click();
  await page.getByText('2 kỳ đã thanh toán chung · 1 kỳ chưa sử dụng', { exact: true }).waitFor();
  await page
    .getByRole('button', { name: 'Chi tiết kỳ tiền thuê của hợp đồng', exact: true })
    .click();
  await page.getByText('Kỳ 12', { exact: true }).waitFor();
  await page.locator('main').evaluate((el) => (el.scrollTop = el.scrollHeight));
  const footer = await page.locator('aside').boundingBox(),
    nav = await page.locator('nav').boundingBox();
  assert.ok(footer.y + footer.height <= nav.y + 1);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await page.screenshot({ path: path.join(dir, 'lease-expanded-390.png'), fullPage: true });
  assert.deepEqual(errors, []);
  await fs.writeFile(
    path.join(dir, 'result.json'),
    JSON.stringify(
      {
        widths: [320, 360, 375, 390, 414, 430, 768, 1024, 1440],
        errors,
        scenarios: [
          'new',
          'blocked-registration',
          'zero-total',
          'shared-periods',
          '12-periods',
          'long-names',
        ],
      },
      null,
      2,
    ),
  );
  console.log(`PASS: lease payment browser proof at ${dir}`);
} finally {
  await browser.close();
  await server.close();
}
