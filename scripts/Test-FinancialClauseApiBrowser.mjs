import assert from 'node:assert/strict';
import process from 'node:process';
import { randomUUID } from 'node:crypto';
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
  await page.goto(config.web + '/contracts');
  // Exercise creation preparation against the actual API; saving the onboarding draft
  // is the API fixture step, since this wizard currently writes the direct Main flow.
  await page.getByRole('button', { name: 'Tạo hợp đồng thuê', exact: true }).click();
  let dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Tiếp theo', exact: true }).click();
  async function select(label, id) {
    await dialog.getByRole('combobox', { name: label, exact: true }).click();
    await page.locator(`[role="option"][data-value="${id}"]`).click();
  }
  await select('Cơ sở', config.location);
  await select('Phòng sẵn sàng', config.room);
  await dialog.getByRole('checkbox', { name: /TENANT B TỔNG HỢP/ }).check();
  await select('Người đại diện', config.resident);
  await dialog.getByRole('button', { name: 'Tiếp theo', exact: true }).click();
  await dialog.getByLabel('Ngày bắt đầu', { exact: true }).fill(config.start);
  await dialog.getByLabel('Ngày hết hạn', { exact: true }).fill(config.end);
  await dialog
    .getByLabel('Thông tin thanh toán ban đầu', { exact: true })
    .getByText('Được đáp ứng từ nguồn thanh toán chung', { exact: true })
    .waitFor();
  await page.screenshot({
    path: path.join(config.output, '01-creation-preparation.png'),
    fullPage: true,
  });
  await dialog.getByRole('button', { name: 'Đóng', exact: true }).click();
  const row = page.getByRole('row').filter({ hasText: 'TENANT B TỔNG HỢP' });
  await row.getByRole('button', { name: 'Chi tiết', exact: true }).click();
  let overview = page.getByLabel('Thông tin thanh toán ban đầu', { exact: true });
  await overview.getByText('Được đáp ứng từ nguồn thanh toán chung', { exact: true }).waitFor();
  assert.doesNotMatch(await overview.innerText(), /Đã thanh toán/);
  await overview.locator('summary').click();
  await page.screenshot({ path: path.join(config.output, '02-draft-detail.png'), fullPage: true });
  await page.getByRole('button', { name: 'Tạo và xem PDF đưa đi ký', exact: true }).click();
  await page
    .getByLabel('Tôi đã xem đúng PDF trên và xác nhận người đại diện', { exact: true })
    .waitFor();
  await page
    .getByLabel('Tôi đã xem đúng PDF trên và xác nhận người đại diện', { exact: true })
    .check();
  await page.screenshot({
    path: path.join(config.output, '03-signing-review.png'),
    fullPage: true,
  });
  await page.getByRole('button', { name: 'Xác nhận chuyển sang ký', exact: true }).click();
  await page.getByRole('button', { name: 'Mô phỏng ký', exact: true }).waitFor();
  await page.screenshot({ path: path.join(config.output, '04-released.png'), fullPage: true });
  async function action(label) {
    const button = page.getByRole('button', { name: label, exact: true });
    if (await button.count()) await button.click();
    else {
      await page.getByRole('button', { name: 'Thao tác khác', exact: true }).click();
      await page.getByRole('menuitem', { name: label, exact: true }).click();
    }
    const d = page.getByRole('dialog', { name: label, exact: true });
    await d.getByRole('button', { name: 'Xác nhận', exact: true }).click();
    await d.waitFor({ state: 'hidden' });
  }
  await action('Mô phỏng ký');
  await action('Kiểm tra kết quả ký');
  const tenantContext = await browser.newContext();
  const tenantRequest = tenantContext.request;
  const login = await tenantRequest.post(config.api + '/api/v1/auth/login', {
    data: { email: config.tenantEmail, password: config.password },
  });
  assert.equal(login.status(), 200);
  const tenant = (await login.json()).accessToken;
  const endpoint = config.api + '/api/v1/contracts/' + config.id;
  for (const operation of ['signing', 'signing/sync']) {
    const response = await tenantRequest.post(endpoint + '/' + operation, {
      headers: { Authorization: 'Bearer ' + tenant, 'Idempotency-Key': randomUUID() },
      data:
        operation === 'signing' ? { certificateId: '00000000-0000-0000-0000-000000000000' } : {},
    });
    assert.equal(response.ok(), true, await response.text());
    evidence.push({
      method: 'POST',
      path: new URL(endpoint + '/' + operation).pathname,
      status: response.status(),
      actor: 'synthetic Tenant B',
    });
  }
  await tenantContext.close();
  await page.goto(config.web + '/contracts?contractId=' + config.id);
  const checkout = page.waitForResponse(
    (r) => new URL(r.url()).pathname === '/api/v1/contracts/' + config.id + '/initial-payment',
  );
  await page.getByRole('tab', { name: 'Thanh toán', exact: true }).click();
  assert.equal((await checkout).status(), 200);
  await page.getByRole('button', { name: 'Tải lại trạng thái', exact: true }).click();
  await page.screenshot({
    path: path.join(config.output, '05-before-activation.png'),
    fullPage: true,
  });
  // Main activation is no longer offered as a button in the current Owner UI.
  // Exercise the authenticated Owner API fixture, then verify the UI reloads it.
  const ownerContext = await browser.newContext();
  const ownerLogin = await ownerContext.request.post(config.api + '/api/v1/auth/login', {
    data: { email: config.email, password: config.password },
  });
  assert.equal(ownerLogin.status(), 200);
  const ownerToken = (await ownerLogin.json()).accessToken;
  const activated = await ownerContext.request.post(endpoint + '/activate', {
    headers: { Authorization: 'Bearer ' + ownerToken, 'Idempotency-Key': randomUUID() },
    data: {},
  });
  assert.equal(activated.ok(), true, await activated.text());
  evidence.push({
    method: 'POST',
    path: new URL(endpoint + '/activate').pathname,
    status: activated.status(),
    actor: 'synthetic Owner',
  });
  await ownerContext.close();
  const refreshed = page.waitForResponse(
    (r) =>
      r.request().method() === 'GET' &&
      new URL(r.url()).pathname === '/api/v1/contracts/' + config.id &&
      r.ok(),
  );
  await page.getByRole('button', { name: 'Tải lại trạng thái', exact: true }).click();
  assert.equal((await (await refreshed).json()).status, 'Active');
  await page.getByRole('tab', { name: 'Hợp đồng', exact: true }).click();
  await page.getByRole('button', { name: 'Tài liệu và lịch sử', exact: true }).click();
  overview = page.getByLabel('Thông tin thanh toán ban đầu', { exact: true });
  assert.doesNotMatch(await overview.innerText(), /Đã thanh toán/);
  await page.screenshot({ path: path.join(config.output, '06-active.png'), fullPage: true });
  assert.deepEqual(errors, []);
  await fs.writeFile(
    path.join(config.output, 'api-evidence.json'),
    JSON.stringify(
      {
        apiMode: 'api',
        mockRoutes: false,
        fixture: 'disposable PostgreSQL; storage fake; simulated signing',
        creation: 'preparation form only; onboarding draft saved by API fixture',
        release: 'Owner Web click',
        activation: 'Authenticated Owner API fixture; Main UI has no manual activation button',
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
