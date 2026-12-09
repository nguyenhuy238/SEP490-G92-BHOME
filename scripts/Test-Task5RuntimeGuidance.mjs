import assert from 'node:assert/strict';
import process from 'node:process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL, URL } from 'node:url';
import { chromium } from 'playwright-core';
const config = JSON.parse(await fs.readFile(process.argv[2], 'utf8'));
const require = createRequire(path.join(config.root, 'src/owner-web/package.json'));
process.env.VITE_API_BASE_URL = config.api;
process.env.VITE_API_MODE = 'api';
const { createServer } = await import(pathToFileURL(require.resolve('vite')).href);
const server = await createServer({
  root: path.join(config.root, 'src/owner-web'),
  configFile: path.join(config.root, 'src/owner-web/vite.config.ts'),
  server: { host: '127.0.0.1', port: Number(new URL(config.web).port), strictPort: true },
});
let browser;
const evidence = [];
const errors = [];
try {
  await server.listen();
  browser = await chromium.launch({
    executablePath: process.env.BHOME_TEST_BROWSER,
    headless: true,
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } });
  page.setDefaultTimeout(60000);
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('response', (r) => {
    if (new URL(r.url()).pathname.startsWith('/api/v1/'))
      evidence.push({
        method: r.request().method(),
        path: new URL(r.url()).pathname,
        status: r.status(),
      });
  });
  await page.goto(config.web + '/login');
  await page.locator('#login-identifier').fill(config.email);
  await page.locator('#login-password').fill(config.password);
  await page.locator('button[type=submit]').click();
  await page.waitForURL('**/dashboard');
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
    JSON.stringify({ passed: false, errors, requests: evidence }, null, 2),
  );
  throw e;
} finally {
  await browser?.close();
  await server.close();
}
