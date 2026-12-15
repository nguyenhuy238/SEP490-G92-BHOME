// Isolated visual regression harness. All records are synthetic; no account or server is used.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const root = process.cwd();
const owner = path.join(root, 'src/owner-web');
const feature = path.join(owner, 'src/features/contract-templates');
const output = path.join(root, 'docs/contract-template-ux/screenshots');
const req = createRequire(path.join(owner, 'package.json'));
const { createServer } = await import(pathToFileURL(req.resolve('vite')).href);
const { default: react } = await import(pathToFileURL(req.resolve('@vitejs/plugin-react')).href);
const files = [];
async function temporary(name, content) {
  const target = path.join(feature, name);
  await fs.writeFile(target, content, 'utf8');
  files.push(target);
}
const baseline = (name) =>
  execFileSync('git', ['show', `HEAD:src/owner-web/src/features/contract-templates/${name}`], {
    encoding: 'utf8',
  });
let server, browser;
const errors = [];
const captures = [];
try {
  await fs.mkdir(output, { recursive: true });
  await temporary(
    '__UxBefore.tsx',
    baseline('ContractTemplatesPage.tsx').replace(
      "'./TemplateChecklistView'",
      "'./__UxChecklistBefore'",
    ),
  );
  await temporary('__UxChecklistBefore.tsx', baseline('TemplateChecklistView.tsx'));
  await temporary(
    '__UxHarness.tsx',
    `
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { ThemeProvider, CssBaseline, Box } from '@mui/material';
import { theme } from '../../theme/theme';
import Before from './__UxBefore';
import After from './ContractTemplatesPage';
const params = new URLSearchParams(location.search);
const Page = params.get('before') === 'true' ? Before : After;
createRoot(document.getElementById('root')!).render(<ThemeProvider theme={theme}><CssBaseline /><Box sx={{ p: 3 }}><Box sx={{ mb: 2, color: 'text.secondary', fontSize: 12 }}>BHOME · Kiểm thử giao diện độc lập · Dữ liệu giả lập</Box><MemoryRouter initialEntries={['/?type=' + (params.get('kind') || 'Main')]}><Page /></MemoryRouter></Box></ThemeProvider>);
`,
  );
  const mock = `
const params = new URLSearchParams(location.search);
const invalid = params.get('invalid') === 'true';
const base = { templateId: 'library', status: 'Confirmed', sha256: 'synthetic-template', previewHash: 'synthetic-preview', createdAt: '2026-12-09T00:00:00Z', validation: [] };
const versions = [{ ...base, id: 'old', versionNumber: 1 }, { ...base, id: 'latest', versionNumber: 2, status: 'Draft', validation: invalid ? [{ code: 'missing', message: 'Thiếu thời điểm bàn giao', blocking: true }] : [] }];
const fields = ['Bên cho thuê','Bên thuê','Phòng thuê','Thời gian hợp đồng','Tài chính','Điều khoản','Chữ ký','Thông tin bổ sung'].map((group, i) => ({ fieldId: 'field'+i, name: i === 3 ? 'Thời điểm bàn giao' : group, group, state: invalid && i === 3 ? 'MissingRequired' : 'TemplateValidated', required: true, detected: true, templateValidated: !(invalid && i === 3), issues: invalid && i === 3 ? [{ name: 'Thời điểm bàn giao', blocking: true, explanation: 'Thiếu thời điểm bàn giao.', location: 'Mục bàn giao', resolution: 'Bổ sung thời điểm bàn giao rồi tải lại file Word.' }] : [], guidance: { reason: 'Thiếu thông tin thời điểm bàn giao.', instruction: 'Vui lòng bổ sung mục Thời điểm bàn giao trong file Word rồi tải lại.', example: 'Thời điểm bàn giao: …/…/…' } }));
function pdf() {
  const bodies = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 6 0 R >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 7 0 R >>', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  for (const label of ['SYNTHETIC CONTRACT PREVIEW - PAGE 1', 'SYNTHETIC CONTRACT PREVIEW - PAGE 2']) { const data = 'BT /F1 16 Tf 50 750 Td ('+label+') Tj ET'; bodies.push('<< /Length '+data.length+' >>\\nstream\\n'+data+'\\nendstream'); }
  let value = '%PDF-1.4\\n'; const offsets = [0];
  bodies.forEach((body,i) => { offsets.push(value.length); value += (i+1)+' 0 obj\\n'+body+'\\nendobj\\n'; });
  const xref = value.length; value += 'xref\\n0 8\\n0000000000 65535 f \\n'+offsets.slice(1).map((offset) => String(offset).padStart(10,'0')+' 00000 n \\n').join('')+'trailer\\n<< /Size 8 /Root 1 0 R >>\\nstartxref\\n'+xref+'\\n%%EOF';
  return new Blob([value], { type: 'application/pdf' });
}
const client = {};
export const useAuth = () => ({ client });
export const infrastructureError = () => undefined;
export const getUserFriendlyMessage = (e) => e.message;
export const createApiClient = () => request;
async function request(url, options = {}, format) {
  await new Promise((resolve) => setTimeout(resolve, 20));
  if (format === 'blob') return pdf();
  if (url.includes('/locations?page')) return { items: [{ id: 'location', name: 'Cơ sở kiểm thử An Bình', isActive: true }] };
  if (url.includes('/runtime-status')) return { mainEnabled: true, holdingEnabled: true };
  if (url.includes('/recognition')) return [];
  if (url.includes('/checklist')) return { fileName: 'mau-kiem-thu.docx', contractType: params.get('kind') || 'Main', status: 'Draft', canPreview: !invalid, canConfirm: !invalid, requiredPassed: invalid ? 7 : 8, requiredTotal: 8, errorCount: invalid ? 1 : 0, warningCount: 0, fields, documentIssues: [] };
  if (url.includes('/locations/')) return { isDefault: false, templateVersionId: 'old', revision: 3 };
  if (url.includes('/preview')) return { templateHash: 'synthetic-template', previewHash: 'synthetic-preview' };
  if (url.includes('/confirm')) return { ...versions[1], status: 'Confirmed' };
  if (url.includes('?type=')) return [{ id: 'library', name: 'Mẫu hợp đồng kiểm thử', versions }];
  return {};
}
`;
  server = await createServer({
    root: owner,
    configFile: false,
    plugins: [
      {
        name: 'ux-isolation',
        enforce: 'pre',
        resolveId(source) {
          if (source.endsWith('/client-core/src/auth') || source.endsWith('/client-core/src/api'))
            return '\0ux-mock';
        },
        load(id) {
          if (id === '\0ux-mock') return mock;
        },
        configureServer(app) {
          app.middlewares.use('/__ux', async (req, res) => {
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            res.end(
              await app.transformIndexHtml(
                req.url,
                '<html><head><meta charset="utf-8" /></head><body><div id="root"></div><script type="module" src="/src/features/contract-templates/__UxHarness.tsx"></script></body></html>',
              ),
            );
          });
        },
      },
      react(),
    ],
    resolve: { dedupe: ['react', 'react-dom', '@emotion/react', '@emotion/styled'] },
    server: { host: '127.0.0.1', port: 5189, strictPort: true },
  });
  await server.listen();
  browser = await chromium.launch({
    channel: 'chromium',
    executablePath:
      process.env.BHOME_TEST_BROWSER ??
      'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    headless: true,
  });
  const page = await browser.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  async function shot(name, after) {
    await page.waitForFunction(() => !document.querySelector('[role="progressbar"]'));
    await page.waitForTimeout(name.endsWith('-pdf') ? 4000 : 250);
    await page.screenshot({
      path: path.join(output, name + '.png'),
      fullPage: true,
      animations: 'disabled',
    });
    const metrics = await page.evaluate(() => ({
      overflow: document.documentElement.scrollWidth > innerWidth,
      dialogs: [...document.querySelectorAll('[role="dialog"]')].map((d) => {
        const r = d.getBoundingClientRect();
        return {
          width: r.width,
          height: r.height,
          bounded: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight,
        };
      }),
    }));
    if (after) {
      assert.equal(metrics.overflow, false, name + ': document overflow');
      assert(
        metrics.dialogs.every((d) => d.bounded),
        name + ': dialog outside viewport',
      );
    }
    captures.push({ name, ...metrics });
  }

  for (const width of [1920, 1440, 1366, 768]) {
    await page.setViewportSize({ width, height: width === 768 ? 1024 : 900 });
    for (const before of [true, false]) {
      const prefix = (before ? 'before' : 'after') + '-' + width;
      const go = async (invalid = false) => {
        await page.goto('http://127.0.0.1:5189/__ux?before=' + before + '&invalid=' + invalid);
        await page.getByText('Mẫu hợp đồng kiểm thử', { exact: true }).first().waitFor();
        await page.waitForFunction(() => !document.querySelector('[role=progressbar]'));
      };
      await go();
      await shot(prefix + '-library', !before);
      await page.getByRole('button', { name: 'Thêm mẫu', exact: true }).click();
      await shot(prefix + '-upload', !before);
      await go(true);
      await page
        .getByRole('button', { name: before ? 'Xem / xác nhận' : 'Chi tiết', exact: true })
        .last()
        .click();
      await page
        .getByText('Thiếu thông tin thời điểm bàn giao.', { exact: true })
        .first()
        .waitFor();
      await shot(prefix + '-invalid', !before);
      await go();
      await page
        .getByRole('button', { name: before ? 'Xem / xác nhận' : 'Chi tiết', exact: true })
        .last()
        .click();
      await page.waitForFunction(() => !document.querySelector('[role="progressbar"]'));
      await shot(prefix + '-valid', !before);
      if (!before)
        await page.getByRole('button', { name: 'Xem trước hợp đồng', exact: true }).click();
      await page.getByTitle('PDF xem trước mẫu hợp đồng').waitFor();
      await shot(prefix + '-pdf', !before);
      await page.getByRole('button', { name: 'Tiếp tục xác nhận', exact: true }).click();
      await page.getByRole('checkbox').first().waitFor();
      await shot(prefix + '-confirm', !before);
      await go();
      await page.getByRole('tab', { name: 'Cấu hình theo cơ sở', exact: true }).click();
      await shot(prefix + '-locations', !before);
      if (!before) {
        await page.getByRole('button', { name: 'Thay đổi mẫu', exact: true }).click();
        await shot(prefix + '-assignment', true);
      }
    }
  }
  assert.deepEqual(errors, []);
  await fs.writeFile(
    path.join(output, 'results.json'),
    JSON.stringify(
      { source: 'isolated components, synthetic API fixtures; not backend E2E', captures, errors },
      null,
      2,
    ),
  );
  console.log(JSON.stringify({ screenshots: captures.length, errors }));
} finally {
  await browser?.close();
  await server?.close();
  for (const file of files) await fs.unlink(file);
}
