import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const config = JSON.parse(await fs.readFile(process.argv[2], 'utf8'));
assert.equal(new URL(config.api).hostname, '127.0.0.1');
const require = createRequire(path.join(config.root, 'src/owner-web/package.json'));
// Use the same isolated build/preview harness as the other template browser test.
// Dependency optimization and HMR must not reload the page during assertions.
process.env.VITE_API_BASE_URL = 'https://api.example.com';
process.env.VITE_API_MODE = 'api';
const { build, preview } = await import(pathToFileURL(require.resolve('vite')).href);
await fs.mkdir(config.output, { recursive: true });
const buildDir = await fs.mkdtemp(
  path.join(config.root, 'src/owner-web/node_modules/.vite-template-repair-'),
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
const errors = [];
const assetFailures = [];
const navigations = [];
try {
  await build(webConfig);
  server = await preview(webConfig);
  stage = 'login';
  browser = await chromium.launch({
    channel: 'chromium',
    executablePath: process.env.BHOME_TEST_BROWSER,
    headless: true,
  });
  page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.setDefaultTimeout(60000);
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame())
      navigations.push({ stage, pathname: new URL(frame.url()).pathname });
  });
  page.on('response', (response) => {
    const pathname = new URL(response.url()).pathname;
    if (response.status() >= 400 && /\.(?:[cm]?js|tsx?)$/.test(pathname))
      assetFailures.push({ status: response.status(), pathname });
  });
  await page.goto(config.web + '/login');
  await page.locator('#login-identifier').fill(config.email);
  await page.locator('#login-password').fill(config.password);
  await page.locator('button[type=submit]').click();
  await page.waitForURL('**/dashboard');
  stage = 'template-list';
  await page.goto(config.web + '/configuration/contract-templates');
  const row = page
    .getByRole('row')
    .filter({ has: page.getByText('Mẫu bảng tổng hợp kiểm thử', { exact: true }) });
  await row.getByRole('button', { name: 'Chi tiết' }).click();
  stage = 'template-warning';
  const dialog = page.getByRole('dialog');
  await dialog.getByText('Xem chi tiết kiểm tra', { exact: true }).waitFor();
  await dialog
    .getByRole('region', { name: 'Cảnh báo', exact: true })
    .getByText('Diện tích phòng — Lưu ý', { exact: true })
    .waitFor();
  await dialog
    .getByRole('region', { name: 'Cảnh báo', exact: true })
    .getByText(/Diện tích \(m²\)/)
    .first()
    .waitFor();
  assert.match(await dialog.innerText(), /Điều 1.*Bảng/s);
  for (const [name, width] of [
    ['desktop', 1440],
    ['tablet', 768],
  ]) {
    stage = name;
    await page.setViewportSize({ width, height: 1000 });
    await page.screenshot({ path: path.join(config.output, name + '.png'), fullPage: true });
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
      false,
    );
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(assetFailures, []);
  await fs.writeFile(
    path.join(config.output, 'browser.json'),
    JSON.stringify(
      { Passed: true, Viewports: [1440, 768], Errors: errors, AssetFailures: assetFailures },
      null,
      2,
    ),
  );
} catch (error) {
  await fs.writeFile(
    path.join(config.output, 'browser-failure.json'),
    JSON.stringify(
      {
        stage,
        pathname: page ? new URL(page.url()).pathname : null,
        errors,
        assetFailures,
        navigations,
      },
      null,
      2,
    ),
  );
  if (page && !page.isClosed())
    await page.screenshot({ path: path.join(config.output, 'failure.png'), fullPage: true });
  throw error;
} finally {
  await browser?.close();
  if (server)
    await new Promise((resolve, reject) => {
      server.httpServer.close((error) => (error ? reject(error) : resolve()));
      server.httpServer.closeAllConnections();
    });
  await fs.rm(buildDir, { recursive: true, force: true });
}
