/* global document, innerWidth */
import fs from 'node:fs/promises';
import process from 'node:process';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';

const root = process.cwd(),
  web = path.join(root, 'src/owner-web');
const require = createRequire(path.join(web, 'package.json'));
const { createServer } = await import(pathToFileURL(require.resolve('vite')).href);
const output = path.join(
  root,
  'docs/contract-template-hardening/conditional-financial-clause/ui-evidence',
);
await fs.mkdir(output, { recursive: true });
const entry = path.join(web, '.financial-clause-review.tsx');
await fs.writeFile(
  entry,
  `import React from 'react';import {createRoot} from 'react-dom/client';import {ThemeProvider,CssBaseline,Box} from '@mui/material';import {theme} from './src/theme/theme';import {MainInitialFinancialOverview} from './src/features/contracts/components/drafts/MainInitialFinancialOverview';createRoot(document.getElementById('root')!).render(<ThemeProvider theme={theme}><CssBaseline/><Box sx={{p:3,maxWidth:720,mx:'auto',bgcolor:'background.paper'}}><MainInitialFinancialOverview value={{kind:'SharedSatisfied',status:'Được đáp ứng từ nguồn thanh toán chung',monthlyRent:'3000000',contractDeposit:'3000000',sharedCoverage:'6000000',holdingCredit:'0',outstanding:'0',clause:'Nghĩa vụ tiền đặt cọc và tiền thuê ban đầu của phòng đã được đáp ứng từ nguồn thanh toán chung hợp lệ. Bên thuê không phải thanh toán bổ sung các khoản này tại thời điểm lập tài liệu. Không xác lập quyền nhận hoàn tiền cọc của người khác.'}}/></Box></ThemeProvider>);`,
);
const server = await createServer({
  root: web,
  configFile: path.join(web, 'vite.config.ts'),
  server: { host: '127.0.0.1', port: 5198, strictPort: true },
  plugins: [
    {
      name: 'financial-review',
      configureServer(s) {
        s.middlewares.use('/__financial-review', async (_req, res, next) => {
          try {
            res.setHeader('Content-Type', 'text/html');
            res.end(
              await s.transformIndexHtml(
                '/__financial-review',
                '<html><head><meta name="viewport" content="width=device-width,initial-scale=1"/></head><body><div id="root"></div><script type="module" src="/.financial-clause-review.tsx"></script></body></html>',
              ),
            );
          } catch (e) {
            next(e);
          }
        });
      },
    },
  ],
});
let browser;
const errors = [];
try {
  await server.listen();
  browser = await chromium.launch({
    executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    headless: true,
  });
  const page = await browser.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('http://127.0.0.1:5198/__financial-review');
    await page.getByText('Thông tin thanh toán ban đầu', { exact: true }).waitFor();
    await page.getByText('Điều khoản sẽ có trong hợp đồng', { exact: true }).click();
    assert.equal(await page.getByRole('checkbox').count(), 0);
    assert.equal(await page.getByRole('textbox').count(), 0);
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
      false,
    );
    await page.screenshot({ path: path.join(output, `${width}.png`), fullPage: true });
  }
  assert.deepEqual(errors, []);
  await fs.writeFile(
    path.join(output, 'result.json'),
    JSON.stringify(
      { syntheticPresentationOnly: true, realApi: false, widths: [1440, 390], errors },
      null,
      2,
    ),
  );
} finally {
  await browser?.close();
  await server.close();
  await fs.rm(entry, { force: true });
}
