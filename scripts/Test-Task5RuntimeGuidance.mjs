import assert from 'node:assert/strict';
import process from 'node:process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL, URL } from 'node:url';
import { chromium } from 'playwright-core';
const config = JSON.parse(await fs.readFile(process.argv[2], 'utf8'));
assert.equal(new URL(config.api).hostname, '127.0.0.1');
const require = createRequire(path.join(config.root, 'src/owner-web/package.json'));
<<<<<<< HEAD
// Serve an isolated bundle: dev dependency optimization/HMR can interrupt login.
=======
// Match the financial-clause browser harness: build first, then serve an isolated
// preview. Dev-server dependency optimization/HMR can reload the login route.
>>>>>>> fdb898bc407d62dd3941007e51291ebd1eda2496
process.env.VITE_API_BASE_URL = 'https://api.example.com';
process.env.VITE_API_MODE = 'api';
const { build, preview } = await import(pathToFileURL(require.resolve('vite')).href);
await fs.mkdir(config.output, { recursive: true });
const buildDir = await fs.mkdtemp(
  path.join(config.root, 'src/owner-web/node_modules/.vite-task5-runtime-'),
);
const webConfig = {
  root: path.join(config.root, 'src/owner-web'),
  configFile: path.join(config.root, 'src/owner-web/vite.config.ts'),
  define: { 'import.meta.env.DEV': 'true' },
  build: { outDir: buildDir, emptyOutDir: false },
  preview: {
    host: '127.0.0.1',
    port: Number(new URL(config.web).port),
    strictPort: true,
    proxy: { '/api': { target: config.api, changeOrigin: true } },
  },
};
let browser, page, server;
let stage = 'build';
const evidence = [];
const errors = [];
const assetFailures = [];
try {
  await build(webConfig);
  server = await preview(webConfig);
  stage = 'login';
  browser = await chromium.launch({
    executablePath: process.env.BHOME_TEST_BROWSER,
    headless: true,
  });
  page = await browser.newPage({ viewport: { width: 1440, height: 1100 } });
  page.setDefaultTimeout(60000);
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('response', (r) => {
    if (r.status() >= 400 && /\.(?:[cm]?js|css)$/.test(new URL(r.url()).pathname))
      assetFailures.push({ status: r.status(), pathname: new URL(r.url()).pathname });
    if (new URL(r.url()).pathname.startsWith('/api/v1/'))
      evidence.push({
        method: r.request().method(),
        path: new URL(r.url()).pathname,
        status: r.status(),
      });
  });
  page.on('requestfailed', (request) => {
    const pathname = new URL(request.url()).pathname;
    if (/\.(?:[cm]?js|css)$/.test(pathname))
      assetFailures.push({ error: request.failure()?.errorText, pathname });
  });
  await page.goto(config.web + '/login');
  await page.locator('#login-identifier').fill(config.email);
  await page.locator('#login-password').fill(config.password);
  await page.locator('button[type=submit]').click();
  await page.waitForURL('**/dashboard');
  stage = 'missing-calendar';
  await page.goto(config.web + '/contracts?locationId=' + encodeURIComponent(config.location));
  const row = page.getByRole('row').filter({ hasText: 'NGƯỜI KIỂM THỬ' });
  // The Single-Owner CI fixture legitimately contains drafts from earlier cases.
  // Scope through the real Location filter, then prove this is the intended draft.
  await row.getByRole('button', { name: 'Chi tiết', exact: true }).click();
  await page.waitForURL((url) => url.searchParams.get('contractId') === config.id);
  await page.getByRole('button', { name: 'Xem trước hợp đồng', exact: true }).waitFor();
  const failure = page.waitForResponse(
    (r) => ['POST', 'PUT'].includes(r.request().method()) && r.status() === 409,
  );
  await page.getByRole('button', { name: 'Xem trước hợp đồng', exact: true }).click();
  const rejected = await failure;
  const problem = await rejected.json();
  assert.equal(problem.code, 'contract_template_placeholder_data_required');
  await page.getByText(/Mẫu yêu cầu thông tin mà hợp đồng này chưa có dữ liệu đã chốt/).waitFor();
  assert.equal(await page.getByLabel('Ngày bắt đầu', { exact: true }).inputValue(), config.start);
  assert.equal(await page.getByLabel('Ngày kết thúc', { exact: true }).inputValue(), config.end);
  await page.waitForFunction(() =>
    [...document.querySelectorAll('button')].some(
      (b) => b.textContent.trim() === 'Lưu nháp' && !b.disabled,
    ),
  );
  await page.screenshot({
    path: path.join(config.output, 'runtime-preserved-fields.png'),
    fullPage: true,
  });
  await page
    .getByText(/Mẫu yêu cầu thông tin mà hợp đồng này chưa có dữ liệu đã chốt/)
    .scrollIntoViewIfNeeded();
  await page.screenshot({
    path: path.join(config.output, 'runtime-missing-calendar.png'),
    fullPage: true,
  });
  for (const width of [768]) {
    await page.setViewportSize({ width, height: 1000 });
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
      false,
    );
    await page.screenshot({
      path: path.join(config.output, `runtime-missing-calendar-${width}.png`),
      fullPage: true,
    });
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(assetFailures, []);
  await fs.writeFile(
    path.join(config.output, 'api-evidence.json'),
    JSON.stringify(
      {
        passed: true,
        realApi: true,
        copy: '01',
        missingCapturedCalendar: true,
        syntheticHistoricalSnapshot: true,
        code: problem.code,
        formPreserved: true,
        errors,
        assetFailures,
        requests: evidence,
      },
      null,
      2,
    ),
  );
} catch (e) {
  if (browser) {
    const pages = browser.contexts().flatMap((c) => c.pages());
    await pages[0]?.screenshot({ path: path.join(config.output, 'failure.png'), fullPage: true });
  }
  await fs.writeFile(
    path.join(config.output, 'api-evidence.json'),
    JSON.stringify(
      {
        passed: false,
        stage,
        pathname: page ? new URL(page.url()).pathname : null,
        errors,
<<<<<<< HEAD
        assetFailures,
=======
>>>>>>> fdb898bc407d62dd3941007e51291ebd1eda2496
        requests: evidence,
      },
      null,
      2,
    ),
  );
  throw e;
} finally {
  await browser?.close();
  if (server)
    await new Promise((resolve, reject) => {
      server.httpServer.close((error) => (error ? reject(error) : resolve()));
      server.httpServer.closeAllConnections();
    });
  await fs.rm(buildDir, { recursive: true, force: true });
}
