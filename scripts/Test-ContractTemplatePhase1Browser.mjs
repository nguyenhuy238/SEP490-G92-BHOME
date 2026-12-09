import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

// No request interception: this uses the disposable real API/DB/MinIO fixture.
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
let browser, page;
try {
  await server.listen();
  browser = await chromium.launch({
    channel: 'chromium',
    executablePath:
      process.env.BHOME_TEST_BROWSER ??
      (process.platform === 'win32'
        ? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
        : undefined),
    headless: true,
  });
  page = await browser.newPage({ viewport: { width: 1500, height: 1000 } });
  page.setDefaultTimeout(60000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(config.web + '/login');
  await Promise.race([
    page.locator('#login-identifier').waitFor(),
    page.getByRole('link', { name: 'Đăng nhập lại', exact: true }).waitFor(),
  ]);
  if (await page.getByRole('link', { name: 'Đăng nhập lại', exact: true }).isVisible())
    await page.getByRole('link', { name: 'Đăng nhập lại', exact: true }).click();
  try {
    await page.locator('#login-identifier').fill(config.email, { timeout: 15000 });
  } catch (error) {
    await fs.writeFile(
      path.join(config.output, 'browser-debug.json'),
      JSON.stringify(
        { url: page.url(), text: await page.locator('body').innerText(), errors },
        null,
        2,
      ),
    );
    throw error;
  }
  await page.locator('#login-password').fill(config.password);
  await page.locator('button[type=submit]').click();
  await page.waitForURL('**/dashboard');
  await page.goto(config.web + '/configuration/contract-templates');
  await page.getByRole('button', { name: 'Thêm mẫu', exact: true }).waitFor();
  const names = [
    'main-standard-v1.docx',
    '21_Thieu_ben_thue.docx',
    '19_Thoi_diem_ban_giao.docx',
    '30_Truong_de_nham.docx',
    '27_File_gia_DOCX.docx',
  ];
  const results = [];
  for (const name of names) {
    await page.getByRole('button', { name: 'Thêm mẫu', exact: true }).click();
    const dialog = page.getByRole('dialog');
    const textboxes = dialog.getByRole('textbox');
    await textboxes.first().fill('Phase1 browser ' + name);
    const file =
      name === 'main-standard-v1.docx'
        ? path.join(
            config.root,
            'src/backend/BHome.Api/Integrations/Contracts/TemplateEngine/Templates',
            name,
          )
        : path.join(config.root, 'tests/fixtures/contract-template-phase1/originals', name);
    await dialog.locator('input[type=file]').setInputFiles(file);
    // UI uses the production upload action and displays its actual recognition response.
    const upload = page.waitForResponse(
      (r) => r.url().includes('/api/v1/contract-templates/Main') && r.request().method() === 'POST',
    );
    await dialog
      .getByRole('button', { name: /Tải lên|Tải mẫu|Tiếp tục|Kiểm tra/ })
      .last()
      .click();
    const response = await upload;
    await dialog.getByRole('button', { name: 'Đóng', exact: true }).click({ trial: true });
    if (name === 'main-standard-v1.docx') {
      await dialog.getByRole('button', { name: 'Xem trước hợp đồng', exact: true }).click();
      await page.getByTitle('PDF xem trước mẫu hợp đồng').waitFor();
      await page.getByRole('button', { name: 'Quay lại', exact: true }).click();
    } else
      assert.equal(
        await dialog.getByRole('button', { name: 'Tiếp tục xác nhận', exact: true }).count(),
        0,
      );
    await page.screenshot({
      path: path.join(config.output, 'ui-' + name + '.png'),
      fullPage: true,
    });
    results.push({ name, status: response.status(), visibleText: await dialog.innerText() });
    await fs.writeFile(
      path.join(config.output, 'browser-results.json'),
      JSON.stringify({ realApi: true, results, errors }, null, 2),
    );
    await dialog.getByRole('button', { name: 'Đóng', exact: true }).click();
  }
  assert.deepEqual(errors, []);
  await fs.writeFile(
    path.join(config.output, 'browser-results.json'),
    JSON.stringify({ realApi: true, results, errors }, null, 2),
  );
} catch (error) {
  if (page)
    await fs.writeFile(
      path.join(config.output, 'browser-failure.json'),
      JSON.stringify(
        { url: page.url(), text: await page.locator('body').innerText(), error: String(error) },
        null,
        2,
      ),
    );
  throw error;
} finally {
  await browser?.close();
  await server.close();
}
