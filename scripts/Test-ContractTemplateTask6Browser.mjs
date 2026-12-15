import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { execFileSync } from 'node:child_process';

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
const results = [],
  errors = [];
const previewBodies = new Map(),
  previewResults = new Map();
const save = async () =>
  fs.writeFile(
    path.join(config.output, 'browser-task4.json'),
    JSON.stringify(
      { realApi: true, realOwnerWeb: true, syntheticData: true, results, errors, stage },
      null,
      2,
    ),
  );
async function screenshot(name) {
  await page.screenshot({ path: path.join(config.output, 'ui-' + name + '.png'), fullPage: true });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
}
async function waitReady() {
  await page.waitForFunction(() => !document.querySelector('[role="progressbar"]'));
}
try {
  await build(webConfig);
  server = await preview(webConfig);
  browser = await chromium.launch({
    channel: 'chromium',
    executablePath:
      process.env.BHOME_TEST_BROWSER ??
      (process.platform === 'win32'
        ? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
        : undefined),
    headless: true,
  });
  page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
  page.setDefaultTimeout(60000);
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('response', (r) => {
    if (r.request().method() === 'POST' && r.url().endsWith('/preview'))
      previewResults.set(r.url(), { status: r.status(), body: r.text() });
    if (
      r.request().method() === 'GET' &&
      r.url().includes('/versions/') &&
      r.url().endsWith('/preview') &&
      r.status() === 200
    )
      previewBodies.set(r.url(), r.body());
  });
  stage = 'login';
  await page.goto(config.web + '/login');
  await Promise.race([
    page.locator('#login-identifier').waitFor(),
    page.getByRole('link', { name: 'Đăng nhập lại', exact: true }).waitFor(),
  ]);
  if (await page.getByRole('link', { name: 'Đăng nhập lại', exact: true }).isVisible())
    await page.getByRole('link', { name: 'Đăng nhập lại', exact: true }).click();
  await page.locator('#login-identifier').fill(config.email);
  await page.locator('#login-password').fill(config.password);
  await page.locator('button[type=submit]').click();
  await page.waitForURL('**/dashboard');
  stage = 'library';
  await page.goto(config.web + '/configuration/contract-templates');
  await waitReady();
  await screenshot('library');
  const followup = true;
  const plan = JSON.parse(
    await fs.readFile(
      path.join(config.root, 'docs/contract-template-task6/evidence/repair-plan.json'),
      'utf8',
    ),
  );
  const selectedCases = process.env.BHOME_TASK6_CASES?.split(',');
  const cases = plan
    .filter((c) => !selectedCases || selectedCases.includes(c.case))
    .map((c) => ['Main', c.file]);
  for (const [kind, name] of cases) {
    stage = 'upload-' + name;
    await page
      .getByRole('tab', {
        name: kind === 'Main' ? 'Hợp đồng chính thức' : 'Hợp đồng giữ chỗ',
        exact: true,
      })
      .click();
    await waitReady();
    const add = page.getByRole('button', { name: 'Thêm mẫu', exact: true });
    await add.waitFor();
    await add.click();
    let dialog = page.getByRole('dialog');
    if (name === 'main-standard-v1.docx') {
      await dialog.getByRole('button', { name: 'Thông tin BHOME hỗ trợ', exact: true }).click();
      await page.getByText('Thông tin bắt buộc', { exact: true }).waitFor();
      await screenshot('supported-information');
      await page.getByRole('button', { name: 'Đóng hướng dẫn', exact: true }).click();
    }
    await dialog.getByRole('textbox', { name: /Tên mẫu/ }).fill('Task4 Owner ' + name);
    const source =
      name === 'task5-negative.docx'
        ? path.join(
            config.root,
            'docs/contract-template-final-acceptance/evidence/negative-semantic-source.docx',
          )
        : name.includes('standard-v1')
          ? path.join(
              config.root,
              'src/backend/BHome.Api/Integrations/Contracts/TemplateEngine/Templates',
              name,
            )
          : path.join(config.root, 'tests/fixtures/contract-template-phase1/originals', name);
    await dialog.locator('input[type=file]').setInputFiles(source);
    const uploaded = page.waitForResponse(
      (r) =>
        r.url().endsWith('/api/v1/contract-templates/' + kind) && r.request().method() === 'POST',
    );
    const ownerChecklist = followup
      ? page.waitForResponse(
          (r) => r.url().includes('/checklist') && r.request().method() === 'GET',
        )
      : undefined;
    await dialog.getByRole('button', { name: 'Tải lên và kiểm tra', exact: true }).click();
    const response = await uploaded;
    const library = await response.json();
    await dialog
      .getByText('Xem chi tiết kiểm tra', { exact: true })
      .waitFor()
      .catch(() => {});
    await waitReady();
    const text = await dialog.innerText();
    await screenshot(name);
    if (name === 'task5-negative.docx') {
      assert.match(text, /Nơi cấp CCCD người thuê/);
      assert.match(text, /Chưa hỗ trợ/);
      assert.equal(
        await dialog.getByRole('button', { name: 'Xem trước hợp đồng', exact: true }).count(),
        0,
      );
      await page.setViewportSize({ width: 768, height: 1000 });
      await screenshot('negative-768');
      await page.setViewportSize({ width: 1440, height: 1000 });
    }
    results.push({
      name,
      kind,
      upload: response.status(),
      libraryId: library.id,
      versionId: library.versions?.[0]?.id,
      visibleText: text,
    });
    await save();
    if (await dialog.getByRole('button', { name: 'Sao chép ví dụ', exact: true }).count()) {
      await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
      await dialog.getByRole('button', { name: 'Sao chép ví dụ', exact: true }).first().click();
      const copied = await page.evaluate(() => navigator.clipboard.readText());
      assert(copied.length > 0);
      results.push({ check: 'copy-example', name, copied });
    }
    if (await dialog.getByRole('button', { name: 'Tải Word gốc', exact: true }).count()) {
      const pending = page.waitForEvent('download');
      await dialog.getByRole('button', { name: 'Tải Word gốc', exact: true }).click();
      const download = await pending;
      const downloaded = await fs.readFile(await download.path());
      const original = await fs.readFile(source);
      assert(downloaded.equals(original));
      results.push({ check: 'original-word-download-preserved', name });
    }
    if (followup) {
      const started = Date.now();
      const checklistResponse = await ownerChecklist;
      assert.equal(checklistResponse.status(), 200);
      const checklist = await checklistResponse.json();
      const copy = path.join(config.output, name.slice(0, 2) + '-guided-copy.docx'),
        guidance = copy + '.guidance.json';
      await fs.writeFile(guidance, JSON.stringify(checklist, null, 2));
      try {
        execFileSync(
          'python',
          [
            path.join(config.root, 'scripts/Prepare-Task6GuidedOwnerCopy.py'),
            source,
            guidance,
            copy,
          ],
          { stdio: 'pipe' },
        );
      } catch (error) {
        results.push({
          check: 'guided-copy-repair',
          name,
          attempts: 0,
          confirm: null,
          method: 'automated UI-guided copy/paste equivalent',
          manualWordSession: 'NOT RUN',
          reason: String(error.stderr ?? error),
        });
        await dialog.getByRole('button', { name: 'Đóng', exact: true }).click();
        await save();
        continue;
      }
      await dialog.getByRole('button', { name: 'Tải lên mẫu đã sửa', exact: true }).click();
      await dialog.locator('input[type=file]').setInputFiles(copy);
      const request = page.waitForResponse(
        (r) =>
          r.url().endsWith(`/contract-templates/${library.id}/versions`) &&
          r.request().method() === 'POST',
      );
      await dialog.getByRole('button', { name: 'Tải lên và kiểm tra', exact: true }).click();
      const repairedResponse = await request;
      const repaired = await repairedResponse.json();
      await waitReady();
      await screenshot('repaired-' + name);
      const result = {
        check: 'guided-copy-repair',
        name,
        manualWordSession: 'NOT RUN',
        method: 'automated UI-guided copy/paste equivalent',
        attempts: 1,
        version: repaired.versionNumber,
        upload: repairedResponse.status(),
        confirm: null,
        visibleText: await dialog.innerText(),
      };
      if (await dialog.getByRole('button', { name: 'Xem trước hợp đồng', exact: true }).count()) {
        await page.waitForFunction(() =>
          [...document.querySelectorAll('[role="dialog"] button')].some(
            (b) => b.textContent.trim() === 'Đóng' && !b.disabled,
          ),
        );
        const previewEntry = [...previewResults].find(([url]) =>
          url.endsWith('/versions/' + repaired.id + '/preview'),
        )?.[1];
        assert(previewEntry, 'Automatic real preview request must be recorded');
        result.previewHttp = previewEntry.status;
        if (previewEntry.status !== 200) {
          result.previewError = await previewEntry.body;
          result.visibleText = await dialog.innerText();
          results.push(result);
          await screenshot('preview-blocked-' + name);
          await dialog.getByRole('button', { name: 'Đóng', exact: true }).click();
          await save();
          continue;
        }
        await dialog.getByRole('button', { name: 'Xem trước hợp đồng', exact: true }).click();
        await page.getByTitle('PDF xem trước mẫu hợp đồng').waitFor();
        await screenshot('repaired-pdf-' + name);
        const pdfKey = [...previewBodies.keys()].find((k) =>
          k.endsWith('/versions/' + repaired.id + '/preview'),
        );
        assert(pdfKey, 'Actual authenticated Owner Web preview response must exist');
        await fs.writeFile(
          path.join(config.output, name.slice(0, 2) + '-preview.pdf'),
          await previewBodies.get(pdfKey),
        );
        await page.getByRole('button', { name: 'Tiếp tục xác nhận', exact: true }).click();
        dialog = page.getByRole('dialog');
        await dialog.getByRole('checkbox').first().check();
        await dialog.getByRole('checkbox').last().check();
        const confirmation = page.waitForResponse(
          (r) => r.url().includes('/confirm') && r.request().method() === 'POST',
        );
        await dialog.getByRole('button', { name: 'Xác nhận mẫu', exact: true }).click();
        result.confirm = (await confirmation).status();
        await page.getByRole('button', { name: 'Hoàn tất', exact: true }).click();
      } else await dialog.getByRole('button', { name: 'Đóng', exact: true }).click();
      result.automationMilliseconds = Date.now() - started;
      results.push(result);
      await save();
    } else if (name.includes('standard-v1')) {
      await dialog.getByRole('button', { name: 'Xem trước hợp đồng', exact: true }).click();
      await page.getByTitle('PDF xem trước mẫu hợp đồng').waitFor();
      await page.waitForTimeout(1500);
      await screenshot('preview-' + kind);
      await page.getByRole('button', { name: 'Tiếp tục xác nhận', exact: true }).click();
      dialog = page.getByRole('dialog');
      assert(await dialog.getByRole('button', { name: 'Xác nhận mẫu', exact: true }).isDisabled());
      await dialog.getByRole('checkbox').first().check();
      await dialog.getByRole('checkbox').last().check();
      const confirmation = page.waitForResponse(
        (r) => r.url().includes('/confirm') && r.request().method() === 'POST',
      );
      await dialog.getByRole('button', { name: 'Xác nhận mẫu', exact: true }).click();
      const confirmed = await confirmation;
      assert.equal(confirmed.status(), 200);
      results.push({ check: 'review-and-confirm', kind, status: confirmed.status() });
      await page.getByRole('button', { name: 'Cấu hình theo cơ sở', exact: true }).click();
      await waitReady();
      await screenshot('locations-' + kind);
      await page.getByRole('button', { name: 'Thay đổi mẫu', exact: true }).first().click();
      dialog = page.getByRole('dialog');
      await dialog.getByRole('combobox', { name: 'Mẫu mới', exact: true }).click();
      await page
        .getByRole('option')
        .filter({ hasText: 'Task4 Owner ' + name })
        .click();
      const assignment = page.waitForResponse(
        (r) => r.url().includes('/locations/') && ['PUT', 'DELETE'].includes(r.request().method()),
      );
      await dialog.getByRole('button', { name: 'Áp dụng', exact: true }).click();
      const assigned = await assignment;
      assert.equal(assigned.status(), 200);
      results.push({ check: 'explicit-location-assignment', kind, status: assigned.status() });
      await page.getByRole('tab', { name: 'Thư viện mẫu', exact: true }).click();
    } else {
      assert.equal(
        await dialog.getByRole('button', { name: 'Tiếp tục xác nhận', exact: true }).count(),
        0,
      );
      await dialog.getByRole('button', { name: 'Đóng', exact: true }).click();
    }
    await save();
  }
  stage = 'complete';
  assert.deepEqual(errors, []);
  await save();
} catch (error) {
  await save();
  await fs.writeFile(
    path.join(config.output, 'browser-task4-failure.json'),
    JSON.stringify({ stage, error: String(error), errors }, null, 2),
  );
  if (page) await screenshot('failure').catch(() => {});
  throw error;
} finally {
  await browser?.close();
  if (server)
    await new Promise((resolve) => {
      server.httpServer.close(resolve);
      server.httpServer.closeAllConnections();
    });
  await fs.rm(buildDir, { recursive: true, force: true });
}
