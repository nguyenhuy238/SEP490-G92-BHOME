// Browser checks use Task 2's recorded backend fixtures and synthetic transport.
// No real account, personal data, template version or assignment is modified.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const root = process.cwd(),
  owner = path.join(root, 'src/owner-web');
const feature = path.join(owner, 'src/features/contract-templates');
const drafts = path.join(owner, 'src/features/contracts/components/drafts');
const output = path.join(root, 'docs/contract-template-task3/screenshots');
const guidanceOnly = process.env.BHOME_TASK3_GUIDANCE_ONLY === '1';
const require = createRequire(path.join(owner, 'package.json'));
const { createServer } = await import(pathToFileURL(require.resolve('vite')).href);
const { default: react } = await import(
  pathToFileURL(require.resolve('@vitejs/plugin-react')).href
);
const evidence = path.join(root, 'docs/contract-template-task2/evidence');
const { probes, checklists, catalog } = JSON.parse(
  await fs.readFile(
    path.join(root, 'tests/fixtures/contract-template-guidance/backend-cases.json'),
    'utf8',
  ),
);
const standards = Object.fromEntries(
  ['Main', 'Holding'].map((kind) => [
    kind,
    {
      contractType: kind,
      introduction: '',
      fields: catalog.flatMap((f) =>
        f.standard
          .filter((s) => s.kind === kind)
          .map((s) =>
            Object.fromEntries(
              Object.entries(s.field).map(([key, value]) => [
                key[0].toLowerCase() + key.slice(1),
                value,
              ]),
            ),
          ),
      ),
    },
  ]),
);
const versions = Object.fromEntries(
  probes.map((p) => [
    p.Id,
    {
      id: p.Id,
      templateId: 'library',
      originalFileName: p.Id + '-source.docx',
      versionNumber: 2,
      status: checklists[p.Id].status,
      validation: p.issues,
      sha256: p.originalHash,
      previewHash: null,
      createdAt: '2026-12-09T00:00:00Z',
    },
  ]),
);
const files = [],
  captures = [],
  browserChecks = [],
  errors = [];
async function temporary(directory, name, content) {
  const file = path.join(directory, name);
  await fs.writeFile(file, content);
  files.push(file);
}
async function before(name) {
  return fs.readFile(path.join(root, 'docs/contract-template-task3/evidence/before', name), 'utf8');
}
let server, browser;
try {
  await fs.mkdir(output, { recursive: true });
  await temporary(
    feature,
    '__Task3BeforePage.tsx',
    (await before('ContractTemplatesPage.tsx')).replace(
      "'./TemplateChecklistView'",
      "'./__Task3BeforeChecklist'",
    ),
  );
  await temporary(
    feature,
    '__Task3BeforeChecklist.tsx',
    (await before('TemplateChecklistView.tsx')).replace(
      "'./validationResultModel'",
      "'./__Task3BeforeModel'",
    ),
  );
  await temporary(feature, '__Task3BeforeModel.ts', await before('validationResultModel.ts'));
  await temporary(drafts, '__Task3BeforeDraft.tsx', await before('MainDraftDetailPanel.tsx'));
  await temporary(
    feature,
    '__Task3Harness.tsx',
    `
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { ThemeProvider, CssBaseline, Box, Typography } from '@mui/material';
import { theme } from '../../theme/theme';
import Before from './__Task3BeforePage';
import After from './ContractTemplatesPage';
import { MainDraftDetailPanel as BeforeDraft } from '../contracts/components/drafts/__Task3BeforeDraft';
import { MainDraftDetailPanel as AfterDraft } from '../contracts/components/drafts/MainDraftDetailPanel';
const params = new URLSearchParams(location.search), isBefore = params.get('before') === 'true';
const Page = isBefore ? Before : After, Draft = isBefore ? BeforeDraft : AfterDraft;
createRoot(document.getElementById('root')!).render(<ThemeProvider theme={theme}><CssBaseline/><Box sx={{ p: 3 }}><Typography variant="caption" color="text.secondary">BHOME · Kiểm thử giao diện · Dữ liệu tổng hợp</Typography><MemoryRouter initialEntries={['/?type=' + (params.get('kind') || 'Main')]}>{params.has('runtime') ? <Box sx={{ maxWidth: 900, mx: 'auto' }}><Draft id="synthetic-draft" onChanged={() => {}} /></Box> : <Page/>}</MemoryRouter></Box></ThemeProvider>);
`,
  );
  const mock = `
export * from ${JSON.stringify(path.join(root, 'packages/client-core/src/api.ts').replaceAll('\\', '/'))};
const params = new URLSearchParams(location.search), caseId = params.get('case') || 'TC-27';
const checklists = ${JSON.stringify(checklists)}, versions = ${JSON.stringify(versions)}, standards = ${JSON.stringify(standards)};
const client = {}, fixture = checklists[caseId];
const draft = { id:'synthetic-draft', version:3, status:'Draft', input:{ startDate:'2026-12-01',endDate:'2027-12-01',tenantPhone:'0900000000',tenantPlaceOfIssue:'',notes:'Ghi chú đang soạn' }, preparation:{locationName:'Cơ sở tổng hợp',roomNumber:'P-01',residents:[],charges:[],securityDeposit:'3000000'} };
export const useAuth = () => ({client});
export const createApiClient = () => request;
export const useAdvanceRentQuote = () => ({ loading:false, summary:null });
export const MainDraftReleasePanel = () => null;
const draftApi = { get: async () => structuredClone(draft), save: async () => { throw {code: 'contract_template_' + (params.get('runtime') || 'placeholder_data_required'),status:409}; } };
export const useMainDraftApi = () => draftApi;
export const useContractsApi = () => ({});
let previewed = false, failOnce = params.has('retry');
async function request(url, options = {}, format) {
  window.__task3Requests ??= []; window.__task3Requests.push({url,method:options.method||'GET'});
  await new Promise(r => setTimeout(r,20));
  if (format === 'blob') { if (url.includes('preview')) previewed = true; return new Blob([await (await fetch('/__task3-pdf')).arrayBuffer()],{type:'application/pdf'}); }
  if (url.includes('/locations?page')) return {items:[{id:'location',name:'Cơ sở tổng hợp An Bình',isActive:true}]};
  if (url.includes('/runtime-status')) return {mainEnabled:true,holdingEnabled:true};
  if (url.includes('/standards/')) return standards[url.split('/').at(-1)];
  if (url.includes('/recognition')) return [];
  if (url.includes('/checklist')) return {...fixture,canConfirm:fixture.canPreview&&previewed};
  if (url.includes('/locations/')) return {isDefault:false,templateVersionId:'historical-version',revision:3};
  if (url.includes('/preview')) {if(failOnce){failOnce=false;throw {code:'service_unavailable',status:503};}return {templateHash:'synthetic-template',previewHash:'synthetic-preview'};}
  if (url.includes('/confirm')) return {...versions[caseId],status:'Confirmed'};
  if (url.includes('?type=')) return [{id:'library',name:'Mẫu hợp đồng tổng hợp',versions:[versions[caseId],{...versions[caseId],id:'historical-version',versionNumber:1,status:'Confirmed',validation:[]}]}];
  return {};
}
`;
  server = await createServer({
    root: owner,
    configFile: false,
    plugins: [
      {
        name: 'task3-isolation',
        enforce: 'pre',
        resolveId(source) {
          if (
            source.endsWith('/client-core/src/auth') ||
            source.endsWith('/client-core/src/api') ||
            source.endsWith('/hooks/useContractsApi') ||
            source.endsWith('/hooks/useAdvanceRentQuote') ||
            source === './MainDraftReleasePanel'
          )
            return '\0task3-mock';
        },
        load(id) {
          if (id === '\0task3-mock') return mock;
        },
        configureServer(app) {
          app.middlewares.use('/__task3-pdf', async (_req, res) => {
            res.setHeader('Content-Type', 'application/pdf');
            res.end(await fs.readFile(path.join(evidence, 'TC-27-library-preview.pdf')));
          });
          app.middlewares.use('/__task3', async (req, res) => {
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            res.end(
              await app.transformIndexHtml(
                req.url,
                '<html><head><meta charset="utf-8"/></head><body><div id="root"></div><script type="module" src="/src/features/contract-templates/__Task3Harness.tsx"></script></body></html>',
              ),
            );
          });
        },
      },
      react(),
    ],
    resolve: { dedupe: ['react', 'react-dom', '@emotion/react', '@emotion/styled'] },
    server: { host: '127.0.0.1', port: 5191, strictPort: true },
  });
  await server.listen();
  browser = await chromium.launch({
    executablePath:
      process.env.BHOME_TEST_BROWSER ||
      'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    headless: true,
  });
  const page = await browser.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  async function shot(name, after) {
    await page.waitForFunction(() => !document.querySelector('[role="progressbar"]'));
    await page.waitForTimeout(200);
    const metrics = await page.evaluate(() => ({
      overflow: document.documentElement.scrollWidth > innerWidth,
      dialogs: [...document.querySelectorAll('[role="dialog"]')]
        .filter((d) => d.getAttribute('aria-hidden') !== 'true')
        .map((d) => {
          const r = d.getBoundingClientRect();
          return {
            bounded: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight,
            scrollRegions: [...d.querySelectorAll('*')].filter(
              (e) =>
                ['auto', 'scroll'].includes(getComputedStyle(e).overflowY) &&
                e.scrollHeight > e.clientHeight + 1,
            ).length,
          };
        }),
    }));
    if (after) {
      assert.equal(metrics.overflow, false, name + ': page overflow');
      assert(
        metrics.dialogs.every((d) => d.bounded),
        name + ': dialog bounds',
      );
      assert(
        metrics.dialogs.every((d) => d.scrollRegions <= 1),
        name + ': multiple scroll regions',
      );
    }
    await page.screenshot({
      path: path.join(output, name + '.png'),
      fullPage: true,
      animations: 'disabled',
    });
    captures.push({ name, ...metrics });
  }
  async function go(before, id = 'TC-27', extra = '') {
    await page.goto(
      `http://127.0.0.1:5191/__task3?before=${before}&kind=${checklists[id].contractType}&case=${id}${extra}`,
    );
    await page.getByText('Mẫu hợp đồng tổng hợp', { exact: true }).first().waitFor();
  }
  for (const width of [1366, 1440, 1920, 768]) {
    await page.setViewportSize({ width, height: width === 768 ? 1024 : 900 });
    for (const before of [true, false]) {
      const prefix = `${before ? 'before' : 'after'}-${width}`;
      await go(before);
      await shot(prefix + '-library', !before);
      await page.getByRole('button', { name: 'Thêm mẫu', exact: true }).click();
      await shot(prefix + '-upload', !before);
      await page
        .getByRole('button', {
          name: before ? 'Hướng dẫn định dạng' : 'Thông tin BHOME hỗ trợ',
          exact: true,
        })
        .click();
      await page.getByRole('button', { name: 'Đóng hướng dẫn' }).waitFor();
      await shot(prefix + '-guidance', !before);
      if (guidanceOnly) continue;
      for (const [id, label] of [
        ['TC-03', 'missing'],
        ['TC-26', 'unsupported-holding'],
        ['TC-16', 'multiple'],
      ]) {
        await go(before, id);
        await page.getByRole('button', { name: 'Chi tiết', exact: true }).first().click();
        await page.getByText('Mẫu hợp đồng cần chỉnh sửa.').waitFor();
        await shot(prefix + '-' + label, !before);
        if (!before) {
          assert.equal(
            await page.getByRole('button', { name: 'Tiếp tục xác nhận', exact: true }).count(),
            0,
          );
          browserChecks.push({ name: prefix + '-' + label + '-blocks-confirm', status: 'PASS' });
        }
      }
      await go(before);
      await page.getByRole('button', { name: 'Chi tiết', exact: true }).first().click();
      await page.getByRole('button', { name: 'Xem trước hợp đồng', exact: true }).click();
      await page.getByTitle('PDF xem trước mẫu hợp đồng').waitFor();
      await page.waitForTimeout(1200);
      await shot(prefix + '-pdf', !before);
      await page.getByRole('button', { name: 'Tiếp tục xác nhận', exact: true }).click();
      await page.getByRole('checkbox').first().waitFor();
      await shot(prefix + '-confirm', !before);
      if (!before) {
        assert(await page.getByRole('button', { name: 'Xác nhận mẫu', exact: true }).isDisabled());
        await page.getByRole('checkbox').first().check();
        await page.getByRole('checkbox').last().check();
        assert(await page.getByRole('button', { name: 'Xác nhận mẫu', exact: true }).isEnabled());
        browserChecks.push({ name: prefix + '-two-confirmations', status: 'PASS' });
      }
      await go(before, 'TC-02');
      await page.getByRole('tab', { name: 'Cấu hình theo cơ sở', exact: true }).click();
      await page.getByText('Cơ sở tổng hợp An Bình', { exact: true }).waitFor();
      await shot(prefix + '-locations-holding', !before);
      await page.goto(
        `http://127.0.0.1:5191/__task3?before=${before}&runtime=document_data_conflict`,
      );
      const notes = page.getByRole('textbox', { name: 'Ghi chú', exact: true });
      await notes.fill('Nội dung đang chỉnh sửa');
      await page.getByRole('button', { name: 'Lưu nháp', exact: true }).click();
      await page.getByRole('alert').first().waitFor();
      await shot(prefix + '-runtime', !before);
      if (!before) {
        assert.equal(await notes.inputValue(), 'Nội dung đang chỉnh sửa');
        browserChecks.push({ name: prefix + '-runtime-draft-retained', status: 'PASS' });
      }
    }
  }
  await page.setViewportSize({ width: 1366, height: 900 });
  await go(false, 'TC-27', '&retry=true');
  await page.getByRole('button', { name: 'Chi tiết', exact: true }).first().click();
  await page.getByRole('alert').last().waitFor();
  await page.getByRole('button', { name: 'Tạo / thử lại PDF xem trước', exact: true }).click();
  await page.getByRole('button', { name: 'Xem trước hợp đồng', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Xem trước hợp đồng', exact: true }).click();
  await page.getByTitle('PDF xem trước mẫu hợp đồng').waitFor();
  browserChecks.push({ name: 'preview-retry', status: 'PASS' });
  await page.keyboard.press('Tab');
  assert(await page.evaluate(() => document.activeElement !== document.body));
  browserChecks.push({ name: 'keyboard-focus', status: 'PASS' });
  assert.deepEqual(errors, []);
} finally {
  await fs.mkdir(output, { recursive: true });
  await fs.writeFile(
    path.join(output, guidanceOnly ? 'results-confirmation.json' : 'results.json'),
    JSON.stringify(
      {
        source:
          'isolated React pages; Task 2 recorded fixtures; synthetic transport; not backend E2E',
        captures,
        browserChecks,
        errors,
      },
      null,
      2,
    ),
  );
  await browser?.close();
  await server?.close();
  for (const file of files) await fs.unlink(file);
}
console.log(JSON.stringify({ screenshots: captures.length, checks: browserChecks.length, errors }));
