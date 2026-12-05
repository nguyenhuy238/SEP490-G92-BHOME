import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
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
try {
  await server.listen();
  browser = await chromium.launch({
    executablePath: process.env.BHOME_TEST_BROWSER,
    headless: true,
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.setDefaultTimeout(60000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(config.web + '/login');
  await page.locator('#login-identifier').fill(config.email);
  await page.locator('#login-password').fill(config.password);
  await page.locator('button[type=submit]').click();
  await page.waitForURL('**/dashboard');
  await page.goto(config.web + '/configuration/contract-templates');
  const row = page
    .getByRole('row')
    .filter({ has: page.getByText('Mẫu bảng tổng hợp kiểm thử', { exact: true }) });
  await row.getByRole('button', { name: 'Xem / xác nhận' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByText('Diện tích phòng · Cảnh báo', { exact: true }).waitFor();
  assert.equal(await dialog.getByText('“Diện tích (m²)”', { exact: true }).count(), 1);
  assert.match(await dialog.innerText(), /Điều 1.*Bảng/s);
  for (const [name, width] of [
    ['desktop', 1440],
    ['tablet', 768],
  ]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.screenshot({ path: path.join(config.output, name + '.png'), fullPage: true });
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
      false,
    );
  }
  assert.deepEqual(errors, []);
  await fs.writeFile(
    path.join(config.output, 'browser.json'),
    JSON.stringify({ Passed: true, Viewports: [1440, 768], Errors: errors }, null, 2),
  );
} finally {
  await browser?.close();
  await server.close();
}
