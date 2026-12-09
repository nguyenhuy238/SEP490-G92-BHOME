import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright-core';
const config = JSON.parse(await fs.readFile(process.argv[2], 'utf8'));
assert.equal(new URL(config.api).hostname, '127.0.0.1');
const req = createRequire(path.join(config.root, 'src/owner-web/package.json'));
const { build, preview } = await import(pathToFileURL(req.resolve('vite')).href);
// Keep deploy URL validation intact; the isolated preview proxies to the fixture.
process.env.VITE_API_BASE_URL = 'https://api.example.com';
process.env.VITE_API_MODE = 'api';
await fs.mkdir(config.output, { recursive: true });
// A built bundle cannot be interrupted by development dependency/HMR reloads.
// Each fixture owns its output, including when other browser tests run concurrently.
const buildDir = await fs.mkdtemp(
  path.join(config.root, 'src/owner-web/node_modules/.vite-template-browser-'),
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
const shots = path.join(config.output, 'screenshots');
await fs.mkdir(shots, { recursive: true });
let browser, page, activePage, web;
let stage = 'owner-login';
const errors = [];
const assetFailures = [];
const navigations = [];
function observe(target) {
  target.on('framenavigated', (frame) => {
    if (frame === target.mainFrame())
      navigations.push({ stage, pathname: new URL(frame.url()).pathname });
  });
  target.on('pageerror', (e) => errors.push(e.message));
  target.on('response', (response) => {
    const pathname = new URL(response.url()).pathname;
    if (response.status() >= 400 && /\.(?:[cm]?js|tsx?)$/.test(pathname))
      assetFailures.push({ status: response.status(), pathname });
  });
}
try {
  await build(webConfig);
  web = await preview(webConfig);
  browser = await chromium.launch({
    // The headless shell does not load the native PDF iframe used by this workflow.
    channel: 'chromium',
    executablePath:
      process.env.BHOME_TEST_BROWSER ??
      (process.platform === 'win32'
        ? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
        : undefined),
    headless: true,
  });
  page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
  page.setDefaultTimeout(120000);
  activePage = page;
  observe(page);
  await page.goto(config.web);
  await page.locator('#login-identifier').fill(config.email);
  await page.locator('#login-password').fill(config.password);
  const loginResult = page.waitForResponse(
    (r) => r.url().endsWith('/api/v1/auth/login') && r.request().method() === 'POST',
  );
  await page.locator('button[type=submit]').click();
  const token = (await (await loginResult).json()).accessToken;
  const headers = { Authorization: 'Bearer ' + token };
  await page.waitForURL('**/dashboard');
  stage = 'owner-template-workflow';
  await page.getByRole('link', { name: 'Cấu hình hợp đồng', exact: true }).click();
  await page.getByRole('tab', { name: 'Mẫu hợp đồng', exact: true }).click();
  const shot = async (name) => {
    await page.waitForFunction(() => !document.querySelector('[role=progressbar]'));
    await page.screenshot({ path: path.join(shots, name), fullPage: true });
  };
  const loaded = async () => {
    await page.getByRole('button', { name: 'Thêm mẫu', exact: true }).waitFor({ state: 'visible' });
    await page.waitForFunction(() => !document.querySelector('[role=progressbar]'));
  };
  stage = 'holding-template-navigation';
  await page.goto(config.web + '/configuration/holding-contracts');
  const holdingTemplatesLink = page.getByRole('link', { name: 'Tải và quản lý mẫu giữ chỗ' });
  await holdingTemplatesLink.waitFor({ state: 'visible' });
  await shot('00-holding-settings-desktop.png');
  await page.setViewportSize({ width: 390, height: 844 });
  await shot('00-holding-settings-mobile.png');
  await page.setViewportSize({ width: 1440, height: 1000 });
  await holdingTemplatesLink.click();
  await loaded();
  assert.equal(new URL(page.url()).searchParams.get('type'), 'Holding');
  assert.equal(
    await page
      .getByRole('tab', { name: 'Hợp đồng giữ chỗ', exact: true })
      .getAttribute('aria-selected'),
    'true',
  );
  await shot('00-holding-template-direct-link.png');
  await page.getByRole('tab', { name: 'Hợp đồng chính thức', exact: true }).click();
  stage = 'owner-template-workflow';
  await loaded();
  await shot('01-template-library-main.png');
  for (const kind of ['Main', 'Holding']) {
    if (kind === 'Holding') {
      await page.getByRole('tab', { name: 'Hợp đồng giữ chỗ', exact: true }).click();
      await loaded();
      await shot('02-template-library-holding.png');
    }
    await page.getByRole('button', { name: 'Xem mẫu', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog.locator('iframe').waitFor();
    await shot('03-default-pdf-preview.png');
    assert((await dialog.locator('iframe').getAttribute('src')).includes('toolbar=1'));
    assert.equal(await dialog.getByRole('button', { name: 'Trang sau', exact: true }).count(), 0);
    const pdfDownload = page.waitForEvent('download');
    await dialog.getByRole('button', { name: 'Tải PDF', exact: true }).click();
    const pdfPath = path.join(config.output, `default-${kind}.pdf`);
    await (await pdfDownload).saveAs(pdfPath);
    assert.equal((await fs.readFile(pdfPath)).subarray(0, 5).toString(), '%PDF-');
    await dialog.getByRole('button', { name: 'Quay lại', exact: true }).click();
    assert.deepEqual(
      await (
        await page.request.get(config.api + '/api/v1/contract-templates?type=' + kind, { headers })
      ).json(),
      [],
    );
    const downloaded = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Tải Word', exact: true }).click();
    const file = await downloaded;
    const original = path.join(config.output, kind + '.docx');
    await file.saveAs(original);
    const source = path.join(config.output, kind + '-edited.docx');
    execFileSync('python', [
      '-c',
      "import zipfile,sys,xml.etree.ElementTree as E; z=zipfile.ZipFile(sys.argv[1]); x=E.fromstring(z.read('word/document.xml')); w='{http://schemas.openxmlformats.org/wordprocessingml/2006/main}'; p=E.Element(w+'p'); E.SubElement(E.SubElement(p,w+'r'),w+'t').text='Synthetic Owner content edit'; x.find(w+'body').insert(0,p); o=zipfile.ZipFile(sys.argv[2],'w',zipfile.ZIP_DEFLATED); [(o.writestr(i.filename,E.tostring(x,encoding='utf-8',xml_declaration=True) if i.filename=='word/document.xml' else z.read(i.filename))) for i in z.infolist()]; o.close()",
      original,
      source,
    ]);
    await page.getByRole('button', { name: 'Thêm mẫu', exact: true }).click();
    await dialog.getByLabel('Tên mẫu').fill('Mẫu kiểm thử ' + kind);
    await dialog.locator('input[type=file]').setInputFiles(source);
    await shot('04-upload-template.png');
    if (kind === 'Main')
      assert.equal(
        (
          await page.request.post(config.api + '/api/v1/test/template-preview-failure', {
            headers,
            data: true,
          })
        ).ok(),
        true,
      );
    const failedPreview =
      kind === 'Main'
        ? page.waitForResponse(
            (r) =>
              r.url().includes('/api/v1/contract-templates/versions/') &&
              r.url().endsWith('/preview') &&
              r.request().method() === 'POST',
          )
        : undefined;
    await dialog.getByRole('button', { name: 'Tải lên và kiểm tra' }).click();
    if (kind === 'Main') {
      assert.equal((await failedPreview).status(), 503);
      await dialog.getByRole('button', { name: 'Tạo / thử lại PDF xem trước' }).waitFor();
      await page.waitForFunction(() => !document.querySelector('[role=progressbar]'));
      assert.equal(await dialog.locator('iframe').count(), 0);
      assert.equal(
        (
          await page.request.post(config.api + '/api/v1/test/template-preview-failure', {
            headers,
            data: false,
          })
        ).ok(),
        true,
      );
      const recoveredPreview = page.waitForResponse(
        (r) =>
          r.url().includes('/api/v1/contract-templates/versions/') &&
          r.url().endsWith('/preview') &&
          r.request().method() === 'POST',
      );
      // Removing the progress/error content changes the dialog's position.
      // Activate the explicitly focused retry button without a stale pointer target.
      const retry = dialog.getByRole('button', { name: 'Tạo / thử lại PDF xem trước' });
      await retry.focus();
      await retry.press('Space');
      const recovered = await recoveredPreview;
      const problemCode = recovered.ok() ? undefined : (await recovered.json()).code;
      assert.equal(recovered.status(), 200, problemCode);
    }
    await dialog.getByRole('button', { name: 'Xem trước hợp đồng', exact: true }).waitFor();
    await shot('05-validation-result.png');
    await dialog.getByRole('button', { name: 'Xem trước hợp đồng', exact: true }).click();
    await dialog.locator('iframe').waitFor();
    await shot('06-custom-pdf-preview.png');
    // The PDF iframe can exist before onLoad enables this button. Click waits for
    // actionability; pressing Enter could activate the still-focused Close button.
    await dialog.getByRole('button', { name: 'Tiếp tục xác nhận' }).click();
    assert.equal(
      await dialog.getByRole('button', { name: 'Xác nhận mẫu', exact: true }).isEnabled(),
      false,
    );
    await dialog.getByRole('checkbox').nth(0).check();
    await dialog.getByRole('checkbox').nth(1).check();
    if ((await dialog.getByRole('checkbox', { name: /chấp nhận các cảnh báo/ }).count()) > 0) {
      assert.equal(
        await dialog.getByRole('button', { name: 'Xác nhận mẫu', exact: true }).isEnabled(),
        false,
      );
      await dialog.getByRole('checkbox', { name: /chấp nhận các cảnh báo/ }).check();
    }
    await shot('07-confirm-template.png');
    await dialog.getByRole('button', { name: 'Xác nhận mẫu', exact: true }).click();
    await dialog.getByRole('button', { name: 'Hoàn tất', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    await page.getByRole('tab', { name: 'Cấu hình theo cơ sở' }).click();
    await page.getByRole('button', { name: 'Thay đổi mẫu', exact: true }).first().click();
    const select = page.getByRole('combobox').first();
    await select.click();
    await page
      .getByRole('option', { name: 'Mẫu kiểm thử ' + kind + ' · Phiên bản 1', exact: true })
      .click();
    await page.getByRole('button', { name: 'Áp dụng', exact: true }).first().click();
    await page.getByText('Đã cập nhật mẫu hợp đồng cho cơ sở.').waitFor();
    await shot('09-location-assignment.png');
    await page.reload();
    await loaded();
    if (kind === 'Holding') {
      await page.getByRole('tab', { name: 'Hợp đồng giữ chỗ', exact: true }).click();
      await loaded();
    }
    await page.getByRole('tab', { name: 'Cấu hình theo cơ sở' }).click();
    await page
      .getByRole('row')
      .filter({ hasText: 'Mẫu kiểm thử ' + kind })
      .getByText('v1', { exact: true })
      .first()
      .waitFor();
    await page.getByRole('tab', { name: 'Thư viện mẫu' }).click();
    const row = page
      .getByRole('row')
      .filter({ hasText: 'Mẫu kiểm thử ' + kind })
      .first();
    await row
      .getByRole('button', { name: 'Thao tác mẫu Mẫu kiểm thử ' + kind, exact: true })
      .click();
    await page.getByRole('menuitem', { name: 'Thêm phiên bản', exact: true }).click();
    await dialog.locator('input[type=file]').setInputFiles(source);
    await dialog.getByRole('button', { name: 'Tải lên và kiểm tra' }).click();
    await dialog.getByRole('button', { name: 'Xem trước hợp đồng', exact: true }).click();
    await dialog.locator('iframe').waitFor();
    await dialog.getByRole('button', { name: 'Tiếp tục xác nhận' }).click();
    await dialog.getByRole('checkbox').nth(0).check();
    await dialog.getByRole('checkbox').nth(1).check();
    if ((await dialog.getByRole('checkbox', { name: /chấp nhận các cảnh báo/ }).count()) > 0) {
      await dialog.getByRole('checkbox', { name: /chấp nhận các cảnh báo/ }).check();
    }
    await dialog.getByRole('button', { name: 'Xác nhận mẫu', exact: true }).click();
    await dialog.getByRole('button', { name: 'Hoàn tất', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    await page
      .getByRole('button', { name: 'Thao tác mẫu Mẫu kiểm thử ' + kind, exact: true })
      .click();
    await page.getByRole('menuitem', { name: 'Lịch sử phiên bản', exact: true }).click();
    await shot('08-version-history.png');
    await dialog.getByRole('button', { name: 'Chi tiết', exact: true }).nth(1).click();
    await dialog.getByRole('button', { name: 'Xem trước hợp đồng', exact: true }).click();
    await dialog.locator('iframe').waitFor();
    await dialog.getByRole('button', { name: 'Quay lại', exact: true }).click();
    await dialog.getByRole('button', { name: 'Đóng', exact: true }).click();
    const current = await (
      await page.request.get(
        `${config.api}/api/v1/contract-templates/locations/${config.locationId}/${kind}`,
        { headers },
      )
    ).json();
    assert.equal(current.isDefault, false);
    const library = (
      await (
        await page.request.get(config.api + '/api/v1/contract-templates?type=' + kind, { headers })
      ).json()
    ).find((x) => x.name === 'Mẫu kiểm thử ' + kind);
    assert.equal(current.templateVersionId, library.versions.find((x) => x.versionNumber === 1).id);
    await page.getByRole('tab', { name: 'Cấu hình theo cơ sở' }).click();
    await page.getByRole('button', { name: 'Thay đổi mẫu', exact: true }).first().click();
    assert.equal(
      await dialog.getByRole('button', { name: 'Áp dụng', exact: true }).isEnabled(),
      false,
    );
    await page.getByRole('combobox').click();
    await page
      .getByRole('option', { name: 'Mẫu kiểm thử ' + kind + ' · Phiên bản 2', exact: true })
      .click();
    assert.equal(
      (
        await page.request.put(
          `${config.api}/api/v1/contract-templates/locations/${config.locationId}/${kind}`,
          {
            headers,
            data: {
              templateVersionId: current.templateVersionId,
              expectedRevision: current.revision,
            },
          },
        )
      ).ok(),
      true,
    );
    await dialog.getByRole('button', { name: 'Áp dụng', exact: true }).click();
    await dialog
      .getByText(
        'Cấu hình đã được thay đổi. Dữ liệu mới nhất đã được tải lại; hãy chọn và xác nhận lại.',
      )
      .waitFor();
    assert.equal(
      await dialog.getByRole('button', { name: 'Áp dụng', exact: true }).isEnabled(),
      false,
    );
    await page.getByRole('combobox').click();
    await page
      .getByRole('option', { name: 'Mẫu kiểm thử ' + kind + ' · Phiên bản 2', exact: true })
      .click();
    await dialog.getByRole('button', { name: 'Áp dụng', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(
      (
        await (
          await page.request.get(
            `${config.api}/api/v1/contract-templates/locations/${config.locationId}/${kind}`,
            { headers },
          )
        ).json()
      ).templateVersionId,
      library.versions.find((x) => x.versionNumber === 2).id,
    );
    await page.getByRole('button', { name: 'Thay đổi mẫu', exact: true }).first().click();
    await page.getByRole('combobox').click();
    await page.getByRole('option', { name: 'Mẫu mặc định BHOME', exact: true }).click();
    await dialog.getByRole('button', { name: 'Áp dụng', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(
      (
        await (
          await page.request.get(
            `${config.api}/api/v1/contract-templates/locations/${config.locationId}/${kind}`,
            { headers },
          )
        ).json()
      ).isDefault,
      true,
    );
    await page.getByRole('tab', { name: 'Thư viện mẫu' }).click();
    await page
      .getByRole('button', { name: 'Thao tác mẫu Mẫu kiểm thử ' + kind, exact: true })
      .click();
    await page.getByRole('menuitem', { name: 'Lưu trữ', exact: true }).click();
    await dialog.getByRole('button', { name: 'Lưu trữ', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    await page
      .getByRole('row')
      .filter({ hasText: 'Mẫu kiểm thử ' + kind })
      .getByText('Đã lưu trữ', { exact: true })
      .waitFor();
    await page
      .getByRole('button', { name: 'Thao tác mẫu Mẫu kiểm thử ' + kind, exact: true })
      .click();
    await page.getByRole('menuitem', { name: 'Xóa', exact: true }).click();
    await dialog.getByRole('button', { name: 'Xóa phiên bản', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    const remaining = await (
      await page.request.get(config.api + '/api/v1/contract-templates?type=' + kind, { headers })
    ).json();
    assert.deepEqual(
      remaining.find((x) => x.id === library.id).versions.map((v) => v.versionNumber),
      [1],
    );
  }
  await page.setViewportSize({ width: 1366, height: 768 });
  await shot('11-laptop-layout.png');
  await page.getByRole('button', { name: 'Thêm mẫu', exact: true }).click();
  await page.getByRole('dialog').getByLabel('Tên mẫu').fill('Mẫu lỗi');
  await page
    .getByRole('dialog')
    .locator('input[type=file]')
    .setInputFiles({ name: 'wrong.txt', mimeType: 'text/plain', buffer: Buffer.from('invalid') });
  await page.getByText('Chọn file DOCX không quá 5 MB.').first().waitFor();
  await shot('10-validation-error.png');

  const dialog = page.getByRole('dialog');
  const bad = path.join(config.output, 'missing.docx');
  execFileSync('python', [
    '-c',
    "import zipfile,sys; z=zipfile.ZipFile(sys.argv[1]); o=zipfile.ZipFile(sys.argv[2],'w',zipfile.ZIP_DEFLATED); xml=b'<w:document xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\"><w:body><w:p><w:r><w:t>Synthetic invalid document without required information</w:t></w:r></w:p></w:body></w:document>'; [(o.writestr(i.filename,xml if i.filename=='word/document.xml' else z.read(i.filename))) for i in z.infolist()]; o.close()",
    path.join(config.output, 'Holding.docx'),
    bad,
  ]);
  await dialog.locator('input[type=file]').setInputFiles(bad);
  await dialog.getByRole('button', { name: 'Tải lên và kiểm tra' }).click();
  await dialog.getByText('Mẫu hợp đồng cần chỉnh sửa.', { exact: true }).waitFor();
  await shot('10-validation-error.png');
  assert.equal(await dialog.getByRole('button', { name: 'Tiếp tục xác nhận' }).count(), 0);
  await dialog.getByRole('button', { name: 'Tải lên mẫu đã sửa', exact: true }).click();
  assert.equal(
    await dialog.getByRole('button', { name: 'Tải lên và kiểm tra' }).isEnabled(),
    false,
  );
  await dialog
    .locator('input[type=file]')
    .setInputFiles(path.join(config.output, 'Holding-edited.docx'));
  await dialog.getByRole('button', { name: 'Tải lên và kiểm tra' }).click();
  await dialog.getByRole('button', { name: 'Xem trước hợp đồng', exact: true }).click();
  await dialog.locator('iframe').waitFor();
  await dialog.getByRole('button', { name: 'Tiếp tục xác nhận' }).click();
  await dialog.getByRole('checkbox').nth(0).check();
  await dialog.getByRole('checkbox').nth(1).check();
  await dialog.getByRole('button', { name: 'Xác nhận mẫu', exact: true }).click();
  await dialog.getByRole('button', { name: 'Hoàn tất', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  const correctedLibrary = (
    await (
      await page.request.get(config.api + '/api/v1/contract-templates?type=Holding', { headers })
    ).json()
  ).find((item) => item.name === 'Mẫu lỗi');
  assert.equal(correctedLibrary.versions.find((v) => v.versionNumber === 1).status, 'Draft');
  assert.equal(correctedLibrary.versions.find((v) => v.versionNumber === 2).status, 'Confirmed');
  for (const email of [config.staffEmail, config.tenantEmail]) {
    stage = email === config.staffEmail ? 'staff-access-denied' : 'tenant-access-denied';
    const context = await browser.newContext();
    context.setDefaultTimeout(120000);
    const denied = await context.newPage();
    activePage = denied;
    observe(denied);
    await denied.goto(config.web + '/configuration/contract-templates');
    await denied.locator('#login-identifier').fill(email);
    await denied.locator('#login-password').fill(config.password);
    const deniedLogin = denied.waitForResponse(
      (r) => r.url().endsWith('/api/v1/auth/login') && r.request().method() === 'POST',
    );
    const deniedLogout = denied.waitForResponse(
      (r) => r.url().endsWith('/api/v1/auth/logout') && r.request().method() === 'POST',
    );
    await denied.locator('button[type=submit]').click();
    assert.equal((await deniedLogin).status(), 200);
    // Session changes deliberately remount the portal's private-data scope.
    // Assert durable revocation/login state rather than transient component text.
    assert.equal((await deniedLogout).status(), 204);
    await denied.locator('#login-identifier').waitFor({ state: 'visible' });
    assert.equal(new URL(denied.url()).pathname, '/login');
    assert.equal(await denied.getByRole('button', { name: 'Thêm mẫu', exact: true }).count(), 0);
    await context.close();
    activePage = page;
    const apiContext = await browser.newContext();
    const login = await apiContext.request.post(config.api + '/api/v1/auth/login', {
      data: { email, password: config.password },
    });
    assert.equal(login.ok(), true);
    const auth = await login.json();
    assert.equal(
      (
        await apiContext.request.get(config.api + '/api/v1/contract-templates', {
          headers: { Authorization: 'Bearer ' + auth.accessToken },
        })
      ).status(),
      403,
    );
    await apiContext.close();
  }
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth),
    false,
  );
  assert.deepEqual(errors, []);
  assert.deepEqual(assetFailures, []);
  await fs.writeFile(
    path.join(config.output, 'browser-result.json'),
    JSON.stringify(
      {
        passed: true,
        errors,
        screenshots: (await fs.readdir(shots)).filter((name) => /^\d\d-/.test(name)),
      },
      null,
      2,
    ),
  );
} catch (error) {
  const failed = activePage && !activePage.isClosed() ? activePage : page;
  await fs.writeFile(
    path.join(config.output, 'browser-failure.json'),
    JSON.stringify(
      {
        stage,
        pathname: failed ? new URL(failed.url()).pathname : null,
        errors,
        assetFailures,
        navigations,
      },
      null,
      2,
    ),
  );
  await failed?.screenshot({ path: path.join(shots, 'failure.png'), fullPage: true });
  throw error;
} finally {
  await browser?.close();
  if (web)
    await new Promise((resolve, reject) => {
      web.httpServer.close((error) => (error ? reject(error) : resolve()));
      web.httpServer.closeAllConnections();
    });
  await fs.rm(buildDir, { recursive: true, force: true });
}
