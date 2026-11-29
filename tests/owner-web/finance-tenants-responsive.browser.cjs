// Isolated browser smoke for an API-mode build; no real network or database writes.
/* global document:readonly, window:readonly */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require('playwright-core');

const dist = path.resolve(__dirname, '../../src/owner-web/dist');
const location = { id: 'loc-1', label: 'Cơ sở kiểm thử', name: 'Cơ sở kiểm thử' };
const secondLocation = {
  id: 'loc-2',
  label: 'Cơ sở Ánh Dương, Tây Hồ',
  name: 'Cơ sở Ánh Dương, Tây Hồ',
};
const firstRoom = {
  id: 'room-1',
  label: 'Phòng P101',
  roomNumber: 'P101',
  locationId: location.id,
};
const secondRoom = {
  id: 'room-2',
  label: 'Phòng P202',
  roomNumber: 'P202',
  locationId: secondLocation.id,
};
const capital = {
  initialInvestment: '200000000',
  netRecovery: '80000000',
  remainingCapital: '120000000',
  recoveryPercent: '40',
  estimatedRemainingMonths: '3',
  unavailableReason: null,
};
const management = {
  revenue: '100000000',
  actualBusinessCollections: '96000000',
  currentOutstanding: '4000000',
  overdueInvoiceOutstanding: '1000000',
  priorPeriodCollections: '0',
  depositReceipts: '0',
  operatingPaymentsConfirmed: '28000000',
  operatingUnpaidConfirmed: '2000000',
  operatingUnknownPaymentAmount: '0',
  operatingCashFlow: '68000000',
  operatingMarginPercent: '70',
  depreciation: '1000000',
  profitAfterDepreciation: '69000000',
  investmentPaymentsConfirmed: '0',
  netCashAfterInvestment: '68000000',
  collectionRatePercent: '96',
  expenseCategories: [{ category: 'Bảo trì', amount: '30000000' }],
  cashCapital: capital,
  currentOccupancyPercent: '60',
};
const total = {
  issued: '100000000',
  approvedAdjustments: '0',
  verifiedCollections: '96000000',
  operatingExpenses: '30000000',
  operatingProfit: '70000000',
  outstandingNow: '4000000',
  initialInvestment: '200000000',
  netOperatingCashFlow: '68000000',
  totalRooms: 20,
  occupiedRooms: 12,
  management,
};
const report = (filter) => ({
  filter,
  snapshotAt: '2026-11-28T00:00:00Z',
  total,
  capital,
  hasUnclassifiedRefunds: false,
  locations: [{ locationId: location.id, locationName: location.name, totals: total }],
  trend: ['09', '10'].map((month) => ({
    from: '2026-' + month + '-01',
    to: '2026-' + month + '-30',
    isComplete: true,
    revenue: management.revenue,
    operatingExpenses: total.operatingExpenses,
    operatingProfit: total.operatingProfit,
    actualBusinessCollections: management.actualBusinessCollections,
    operatingPaymentsConfirmed: management.operatingPaymentsConfirmed,
  })),
});
// Dedicated export acceptance fixture: distinct locations, exact server decimal strings.
// Production financial calculation is not involved.
const secondTotals = {
  ...total,
  issued: '9007199254740993',
  operatingExpenses: '9007199254740994',
  operatingProfit: '-1',
  totalRooms: 1,
  occupiedRooms: 0,
  management: {
    ...management,
    revenue: '9007199254740993',
    actualBusinessCollections: '1234567890123456.1234',
    currentOutstanding: '0',
    operatingPaymentsConfirmed: '0',
    expenseCategories: [{ category: 'Sửa chữa, "điện" — tầng 2', amount: '9007199254740994' }],
  },
};
const chainTotals = {
  ...total,
  issued: '9007199354740993',
  operatingExpenses: '9007199284740994',
  operatingProfit: '69999999',
  totalRooms: 21,
  management: {
    ...management,
    revenue: '9007199354740993',
    actualBusinessCollections: '1234567986123456.1234',
    expenseCategories: [
      ...management.expenseCategories,
      ...secondTotals.management.expenseCategories,
    ],
  },
};
const exportReport = (filter) => {
  const locations = [
    { locationId: location.id, locationName: location.name, totals: total },
    { locationId: secondLocation.id, locationName: secondLocation.name, totals: secondTotals },
  ].filter((item) => !filter.locationId || item.locationId === filter.locationId);
  return {
    ...report(filter),
    locations,
    total: filter.locationId ? locations[0].totals : chainTotals,
    trend: [],
  };
};
const assumptions = {
  monthlyRent: '3000000',
  occupancyPercent: '80',
  collectionPercent: '90',
  monthlyUtilityServiceCost: '0',
  monthlyStaffCost: '1000000',
  monthlyMaintenanceCost: '0',
  monthlyOtherCost: '0',
  monthlyServiceRevenue: '0',
  additionalInvestment: '0',
  monthlyDepreciation: null,
  operatingPaymentPercent: '100',
  costIncreasePercent: '0',
};
const tenancy = {
  contractId: 'contract-1',
  status: 'Active',
  role: 'Representative',
  residenceFrom: '2026-11-01',
  residenceTo: null,
  contractKind: 'MAIN',
  actualResidenceFrom: '2026-11-02',
  roomId: 'room-1',
  roomNumber: 'P101',
  locationName: location.name,
};
const resident = {
  id: 'resident-1',
  locationId: location.id,
  roomId: 'room-1',
  roomNumber: 'P101',
  displayLabel: 'Khách thuê kiểm thử',
  residentType: 'Representative',
  verificationStatus: 'Verified',
  confirmedAt: '2026-11-28T00:00:00Z',
  tenantUserId: 'tenant-1',
  contactEmail: 'synthetic@example.invalid',
  contactPhone: null,
  version: 'a'.repeat(64),
  locationName: location.name,
  accountName: 'Người thuê mẫu',
  accountIsActive: true,
  residenceStatus: 'Residing',
  relevantTenancy: tenancy,
  tenancies: [tenancy],
};
const holding = {
  ...resident,
  id: 'resident-2',
  displayLabel: 'Người giữ chỗ mẫu',
  accountName: null,
  tenantUserId: null,
  accountIsActive: null,
  residenceStatus: 'NotApplicable',
  relevantTenancy: { ...tenancy, contractKind: 'HOLDING', actualResidenceFrom: null },
};
const expense = {
  id: 'expense-1',
  locationId: location.id,
  roomId: null,
  expenseType: 'OPERATING',
  category: 'Bảo trì',
  amount: '500000',
  occurredOn: '2026-11-01',
  note: 'Dữ liệu kiểm thử',
  version: 1,
  canEdit: true,
};
const token = {
  accessToken: 'synthetic-ui-token',
  userId: 'owner-test',
  roles: ['Owner'],
  sessionId: 'ui-test',
};
const pageOf = (items) => ({
  items,
  totalCount: items.length,
  total: items.length,
  page: 1,
  pageSize: 20,
});
const mime = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
};
const server = http.createServer((req, res) => {
  const requested = path.resolve(dist, '.' + new URL(req.url, 'http://localhost').pathname);
  const file =
    requested.startsWith(dist + path.sep) &&
    fs.existsSync(requested) &&
    fs.statSync(requested).isFile()
      ? requested
      : path.join(dist, 'index.html');
  res.setHeader('Content-Type', mime[path.extname(file)] || 'application/octet-stream');
  fs.createReadStream(file).pipe(res);
});
async function run() {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  let browser;
  try {
    browser = await chromium.launch({
      executablePath:
        process.env.BHOME_BROWSER_EXECUTABLE ||
        'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
      headless: true,
    });
    const context = await browser.newContext();
    const errors = [];
    const created = [];
    let residentFailure = true;
    let reportMode = 'normal';
    let currentRoute = '';
    let expenseFailure = false;
    let scenarioFailure = false;
    let savedScenario;
    const reportsOnly = process.env.BHOME_REPORTS_ONLY === '1';
    const tenantsOnly = process.env.BHOME_TENANTS_ONLY === '1';
    const exportAcceptance = process.env.BHOME_EXPORT_ACCEPTANCE_ONLY === '1';
    const tenantFilterAcceptance = process.env.BHOME_TENANT_FILTER_ACCEPTANCE_ONLY === '1';
    const reportRequests = [];
    const residentRequests = [];
    const evidence = process.env.BHOME_UI_EVIDENCE;
    if (evidence) fs.mkdirSync(evidence, { recursive: true });
    await context.route('**/*', async (route) => {
      const u = new URL(route.request().url());
      const method = route.request().method();
      if (u.origin === origin && !u.pathname.startsWith('/api/')) return route.continue();
      if (!u.pathname.startsWith('/api/')) return route.abort();
      const headers = {
        'access-control-allow-origin': origin,
        'access-control-allow-credentials': 'true',
        'access-control-allow-methods': 'GET, POST, OPTIONS',
        'access-control-allow-headers': '*',
      };
      // Credentialed preflight must list the request headers explicitly.
      headers['access-control-allow-headers'] =
        route.request().headers()['access-control-request-headers'] ||
        'authorization,content-type,x-bhome-client';
      if (method === 'OPTIONS') return route.fulfill({ status: 204, headers });
      const filter = Object.fromEntries(u.searchParams);
      let body;
      switch (u.pathname) {
        case '/api/v1/auth/refresh':
          body = token;
          break;
        case '/api/v1/financial-reports':
          if (exportAcceptance) {
            body = exportReport(filter);
            reportRequests.push(body);
            break;
          }
          body = report(filter);
          if (currentRoute === '/reports') {
            if (reportMode === 'error')
              return route.fulfill({
                status: 503,
                headers,
                json: { title: 'Synthetic report unavailable' },
              });
            if (filter.from?.slice(0, 7) === filter.to?.slice(0, 7)) {
              body.trend = [{ ...body.trend[0], from: filter.from, to: filter.to }];
            }
            const longName = 'Cơ sở kiểm thử với tên dài — Khu nhà trọ phía Đông thành phố';
            body.locations = [{ ...body.locations[0], locationName: longName }];
            if (reportMode === 'zero' || reportMode === 'missing') {
              const missing = reportMode === 'missing';
              const m = {
                ...management,
                revenue: missing ? null : '0',
                actualBusinessCollections: '0',
                currentOutstanding: '0',
                overdueInvoiceOutstanding: '0',
                operatingPaymentsConfirmed: missing ? null : '0',
                operatingCashFlow: missing ? null : '0',
                netCashAfterInvestment: missing ? null : '0',
                collectionRatePercent: null,
                currentOccupancyPercent: '0',
                cashCapital: {
                  ...capital,
                  initialInvestment: '0',
                  netRecovery: missing ? null : '0',
                  remainingCapital: '0',
                  recoveryPercent: null,
                  estimatedRemainingMonths: null,
                  unavailableReason: 'initial_investment_required',
                },
              };
              body.total = {
                ...total,
                operatingExpenses: '0',
                operatingProfit: '0',
                occupiedRooms: 0,
                management: m,
              };
              body.locations = [{ ...body.locations[0], totals: body.total }];
              body.trend = body.trend.map((point) => ({
                ...point,
                revenue: m.revenue,
                operatingExpenses: '0',
                operatingProfit: '0',
                actualBusinessCollections: '0',
                operatingPaymentsConfirmed: m.operatingPaymentsConfirmed,
              }));
            }
            if (reportMode === 'negative') {
              body.total = { ...total, operatingProfit: '-9007199254740993' };
              body.locations = [{ ...body.locations[0], totals: body.total }];
              body.trend = body.trend.map((point) => ({
                ...point,
                operatingProfit: body.total.operatingProfit,
              }));
            }
          }
          break;
        case '/api/v1/capture/locations':
          body = exportAcceptance ? [location, secondLocation] : [location];
          break;
        case '/api/v1/capture/locations/loc-1/rooms':
          body = [firstRoom];
          break;
        case '/api/v1/capture/locations/loc-2/rooms':
          body = [secondRoom];
          break;
        case '/api/v1/locations':
          body = pageOf(tenantFilterAcceptance ? [location, secondLocation] : [location]);
          break;
        case '/api/v1/locations/loc-1':
          body = location;
          break;
        case '/api/v1/locations/loc-2':
          body = secondLocation;
          break;
        case '/api/v1/rooms':
          body = pageOf(filter.locationId === secondLocation.id ? [secondRoom] : [firstRoom]);
          break;
        case '/api/v1/expenses':
          if (method === 'POST') {
            const input = route.request().postDataJSON();
            created.push({ input, key: route.request().headers()['idempotency-key'] });
            body = { ...expense, ...input, id: 'expense-new-' + created.length };
          } else {
            if (expenseFailure)
              return route.fulfill({
                status: 503,
                headers,
                json: { title: 'Synthetic expense unavailable' },
              });
            body = {
              ...pageOf(
                filter.expenseType === 'INITIAL_INVESTMENT'
                  ? []
                  : [{ ...expense, id: 'expense-' + (filter.page || '1') }],
              ),
              page: Number(filter.page || 1),
              total: filter.expenseType === 'INITIAL_INVESTMENT' ? 0 : 120,
            };
          }
          break;
        case '/api/v1/expenses/expense-1':
        case '/api/v1/expenses/expense-2':
          body = { ...expense, id: u.pathname.split('/').at(-1) };
          break;
        case '/api/v1/expenses/reference-choices':
          body = { rooms: [], assets: [], workOrders: [], truncated: false };
          break;
        case '/api/v1/residents':
          if (tenantFilterAcceptance) {
            residentRequests.push(filter);
            const pending = {
              ...holding,
              locationId: secondLocation.id,
              locationName: secondLocation.name,
              roomId: secondRoom.id,
              roomNumber: secondRoom.roomNumber,
              verificationStatus: 'Pending',
              contactEmail: null,
              tenancies: [],
            };
            const rows = [{ ...resident, contactEmail: null, tenancies: [] }, pending].filter(
              (row) =>
                (!filter.locationId || row.locationId === filter.locationId) &&
                (!filter.roomId || row.roomId === filter.roomId) &&
                (filter.verificationStatus === undefined ||
                  filter.verificationStatus ===
                    (row.verificationStatus === 'Verified' ? '1' : '0')),
            );
            body = {
              ...pageOf(
                filter.locationId
                  ? rows
                  : Number(filter.page) === 2
                    ? [pending]
                    : [rows[0]].filter(Boolean),
              ),
              totalCount: filter.locationId ? rows.length : 21,
              page: Number(filter.page || 1),
            };
            break;
          }
          if (filter.search === 'empty') {
            await new Promise((resolve) => setTimeout(resolve, 500));
            body = pageOf([]);
          } else if (filter.search === 'failure' && residentFailure) {
            return route.fulfill({
              status: 503,
              headers,
              json: { title: 'Synthetic unavailable' },
            });
          } else {
            body = filter.roomId
              ? pageOf([resident])
              : {
                  ...pageOf(Number(filter.page) === 2 ? [holding] : [resident]),
                  totalCount: 21,
                  page: Number(filter.page || 1),
                };
          }
          break;
        case '/api/v1/residents/resident-1':
          body = resident;
          break;
        case '/api/v1/contracts/preparation/accounts':
          body = [];
          break;
        case '/api/v1/financial-scenarios':
          if (method === 'POST') {
            assert.ok(savedScenario);
            body = { ...savedScenario, id: 'scenario-1', input: route.request().postDataJSON() };
            savedScenario = body;
          } else
            body = savedScenario?.id
              ? [
                  {
                    id: savedScenario.id,
                    name: savedScenario.input.name,
                    forecastMonths: savedScenario.input.forecastMonths,
                  },
                ]
              : [];
          break;
        case '/api/v1/financial-scenarios/scenario-1':
          body = savedScenario;
          break;
        case '/api/v1/financial-scenarios/defaults':
          body = {
            ...assumptions,
            baseline: filter,
            snapshotAt: '2026-11-28T00:00:00Z',
            limitations: [],
          };
          break;
        case '/api/v1/financial-scenarios/analyze': {
          if (scenarioFailure)
            return route.fulfill({
              status: 503,
              headers,
              json: { title: 'Synthetic scenario unavailable' },
            });
          const input = route.request().postDataJSON();
          body = {
            id: null,
            input,
            baseline: report(input.baseline),
            calculationVersion: 'synthetic-test',
            result: {
              monthlyRevenue: '2400000',
              monthlyCollections: '2160000',
              monthlyOperatingExpenses: '1000000',
              monthlyProfit: '1400000',
              monthlyNetCashFlow: '1160000',
              forecastNetCashFlow: '13920000',
              remainingCapitalAtEnd: null,
              estimatedRemainingMonths: null,
              monthlyProfitDifference: '-1000000',
              unavailableReason: 'initial_investment_required',
            },
          };
          savedScenario = { ...body, id: savedScenario?.id ?? null };
          break;
        }
        default:
          return route.fulfill({
            status: 404,
            headers,
            json: { title: 'Endpoint not included in isolated UI fixture' },
          });
      }
      return route.fulfill({ headers, json: body });
    });
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    async function checkViewport(label) {
      const dimensions = await page.evaluate(() => ({
        viewport: document.documentElement.clientWidth,
        content: document.documentElement.scrollWidth,
      }));
      assert.ok(
        dimensions.content <= dimensions.viewport + 2,
        label + ': horizontal overflow ' + JSON.stringify(dimensions),
      );
    }
    async function chart() {
      // Legend icons also use recharts-surface; check the actual plot, after layout settles.
      await page.waitForFunction(() =>
        [...document.querySelectorAll('svg.recharts-surface')].some((svg) => {
          const rect = svg.getBoundingClientRect();
          return (
            rect.width > 50 && rect.height > 50 && svg.querySelector('.recharts-cartesian-grid')
          );
        }),
      );
    }
    for (const viewport of [
      { width: 1440, height: 900 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(viewport);
      residentFailure = true;
      for (const [url, title] of [
        ['/finance', 'Tài chính & Hóa đơn'],
        ['/reports', 'Báo cáo kinh doanh'],
        ['/expenses', 'Chi phí & đầu tư'],
        ['/what-if', 'Thử kịch bản tài chính'],
        ['/tenants', 'Khách thuê và người ở'],
      ]) {
        if (reportsOnly && url !== '/reports') continue;
        if (tenantsOnly && url !== '/tenants') continue;
        if (
          (exportAcceptance || tenantFilterAcceptance) &&
          !(
            (exportAcceptance && url === '/reports') ||
            (tenantFilterAcceptance && url === '/tenants')
          )
        )
          continue;
        currentRoute = url;
        reportMode = 'normal';
        await page.goto(origin + url);
        await page.getByRole('heading', { name: title, exact: true, level: 1 }).waitFor();
        if (url === '/reports' && exportAcceptance) {
          const exportFile = async (name, expected) => {
            const pending = page.waitForEvent('download');
            await page.getByRole('button', { name: 'Xuất báo cáo' }).click();
            const download = await pending;
            assert.equal(download.suggestedFilename(), 'bao-cao-kinh-doanh-tieng-viet.csv');
            const csv = fs.readFileSync(await download.path(), 'utf8');
            assert.equal(csv.charCodeAt(0), 0xfeff);
            assert.ok(csv.includes('VND: 1.234.567.'), 'Exact large decimal must be exported');
            if (evidence) {
              const stem = path.join(evidence, viewport.width + '-' + name);
              await download.saveAs(stem + '.csv');
              fs.writeFileSync(stem + '.json', JSON.stringify(expected, null, 2));
            }
          };
          await page.getByText('Phạm vi: Toàn chuỗi', { exact: true }).waitFor();
          const chain = reportRequests.at(-1);
          assert.equal(chain.locations.length, 2);
          await exportFile('multi-location', chain);
          await page.getByRole('combobox', { name: 'Cơ sở', exact: true }).click();
          await page.getByRole('option', { name: secondLocation.label, exact: true }).click();
          await page.getByText('Phạm vi: ' + secondLocation.label, { exact: true }).waitFor();
          await page.getByRole('button', { name: 'Bộ lọc chi tiết' }).click();
          await page.getByRole('combobox', { name: 'Phòng', exact: true }).click();
          await page.getByRole('option', { name: secondRoom.label, exact: true }).click();
          await page.getByLabel('Từ ngày').fill('2026-10-03');
          await page.getByLabel('Đến ngày').fill('2026-10-27');
          await page.getByRole('button', { name: 'Xem báo cáo', exact: true }).click();
          await page
            .getByText('Phạm vi: ' + secondLocation.label + ' · ' + secondRoom.label, {
              exact: true,
            })
            .waitFor();
          const scoped = reportRequests.at(-1);
          assert.equal(scoped.filter.locationId, secondLocation.id);
          assert.equal(scoped.filter.roomId, secondRoom.id);
          assert.equal(scoped.filter.from, '2026-10-03');
          assert.equal(scoped.filter.to, '2026-10-27');
          // Pending edits must never contaminate the file or its scope.
          await page.getByLabel('Từ ngày').fill('2026-10-04');
          await page.getByText(/Đang xem kỳ cũ/).waitFor();
          await exportFile('scoped-room', scoped);
          await checkViewport('export scope ' + viewport.width);
          console.log(
            'PASS',
            viewport.width + 'x' + viewport.height,
            'multi-location and applied room export',
          );
          continue;
        }
        if (url === '/tenants' && tenantFilterAcceptance) {
          await page.getByText(resident.displayLabel, { exact: true }).waitFor();
          await page.getByRole('button', { name: 'Trang sau' }).click();
          await page.getByText(holding.displayLabel, { exact: true }).waitFor();
          const choose = async (label, option) => {
            await page.getByRole('combobox', { name: label, exact: true }).click();
            await page.getByRole('option', { name: option, exact: true }).click();
          };
          await choose('Cơ sở', secondLocation.name);
          await page.waitForFunction(
            () => !document.querySelector('input[aria-label="Phòng"]')?.disabled,
          );
          await choose('Phòng', secondRoom.roomNumber);
          await choose('Xác minh định danh', 'Chờ xác minh');
          await page.getByText(holding.displayLabel, { exact: true }).waitFor();
          await page.waitForFunction(
            () => !document.querySelector('[role="status"][aria-label="Đang tải dữ liệu"]'),
          );
          assert.equal(residentRequests.at(-1).locationId, secondLocation.id);
          assert.equal(residentRequests.at(-1).roomId, secondRoom.id);
          assert.equal(residentRequests.at(-1).verificationStatus, '0');
          assert.equal(residentRequests.at(-1).page, '1');
          assert.equal(residentRequests.at(-1).pageSize, '20');
          await choose('Xác minh định danh', 'Đã xác minh');
          await page.getByText('Không có dữ liệu phù hợp với bộ lọc.').waitFor();
          await choose('Cơ sở', location.name);
          await page.getByText(resident.displayLabel, { exact: true }).waitFor();
          assert.equal(residentRequests.at(-1).locationId, location.id);
          assert.equal(residentRequests.at(-1).roomId, undefined);
          assert.equal(residentRequests.at(-1).page, '1');
          await checkViewport('tenant filters ' + viewport.width);
          console.log(
            'PASS',
            viewport.width + 'x' + viewport.height,
            'tenant location/room/verification filter reset',
          );
          continue;
        }
        if (url === '/finance') {
          await page.getByText('96.000.000 ₫', { exact: true }).waitFor();
          const financialChart = page.getByRole('group', { name: 'Tài chính tháng này (VND)' });
          assert.equal(await financialChart.locator('[data-finance-bar]').count(), 4);
          await page.getByRole('link', { name: 'Xem công nợ' }).waitFor();
          const workflow = page.getByRole('button', { name: 'Quy trình thu tiền thường gặp' });
          assert.equal(await workflow.getAttribute('aria-expanded'), 'false');
          await workflow.focus();
          await page.keyboard.press('Enter');
          assert.equal(await workflow.getAttribute('aria-expanded'), 'true');
          await workflow.click();
        }
        if (url === '/reports') {
          await page.getByText('Xu hướng kinh doanh', { exact: true }).waitFor();
          await chart();
          const trend = page.getByRole('img', { name: /Xu hướng doanh thu/ });
          await trend.locator('.recharts-bar-rectangle').first().hover();
          await trend
            .locator('.recharts-tooltip-wrapper')
            .getByText(/100\.000\.000 ₫/)
            .waitFor();
          {
            const summary = page.getByRole('region', { name: 'Tóm tắt kinh doanh' });
            await summary
              .getByRole('region', { name: 'Kết quả kinh doanh' })
              .getByText('100.000.000 ₫', { exact: true })
              .waitFor();
            await summary
              .getByRole('region', { name: 'Thu chi & công nợ' })
              .getByText('96.000.000 ₫', { exact: true })
              .waitFor();
            assert.equal(await summary.locator('[data-finance-axis]').count(), 2);
            const revenueBar = summary.getByRole('img', {
              name: 'Doanh thu: 100.000.000 ₫',
              exact: true,
            });
            await revenueBar.focus();
            await page
              .getByRole('tooltip')
              .filter({ hasText: 'Doanh thu: 100.000.000 ₫' })
              .waitFor();
            await page.keyboard.press('Tab');
            assert.equal(await trend.locator('.recharts-bar-rectangle').count(), 3);
            await page.getByRole('button', { name: 'Bộ lọc chi tiết' }).click();
            const previous = await page.getByText(/Kỳ báo cáo đã tải:/).innerText();
            await page.getByLabel('Từ ngày').fill('2026-01-01');
            await page.getByText(/Đang xem kỳ cũ/).waitFor();
            assert.equal(await page.getByText(/Kỳ báo cáo đã tải:/).innerText(), previous);
            await page.getByRole('button', { name: 'Ẩn bộ lọc chi tiết' }).click();
            const download = page.waitForEvent('download');
            await page.getByRole('button', { name: 'Xuất báo cáo' }).click();
            const file = await download;
            assert.equal(file.suggestedFilename(), 'bao-cao-kinh-doanh-tieng-viet.csv');
            const csv = fs.readFileSync(await file.path(), 'utf8');
            assert.equal(csv.charCodeAt(0), 0xfeff);
            assert.ok(csv.includes('"Nhóm chỉ tiêu","Chỉ tiêu","Phạm vi"'));
            assert.ok(csv.includes('"Doanh thu","Tổng · Toàn chuỗi"'));
            assert.ok(csv.includes('"VND: 100.000.000"'));
            assert.ok(csv.includes('Cơ sở kiểm thử với tên dài'));
            assert.ok(
              !csv.includes('"01/01/2026"'),
              'Pending filter must not leak into exported period',
            );
            if (evidence)
              await file.saveAs(
                path.join(evidence, viewport.width + '-bao-cao-kinh-doanh-tieng-viet.csv'),
              );
          }
          await page.getByRole('button', { name: '6 tháng gần nhất' }).click();
          await page.getByText('Xu hướng kinh doanh', { exact: true }).waitFor();
          await page.getByRole('tab', { name: 'Thu chi thực tế' }).click();
          const exact = page.getByRole('button', { name: 'Xem số liệu chính xác' });
          await exact.focus();
          await page.keyboard.press('Enter');
          await page.getByRole('table', { name: 'Số liệu xu hướng thu chi chính xác' }).waitFor();
          {
            await page.getByRole('button', { name: 'Ẩn số liệu chính xác' }).click();
            await page.getByRole('tab', { name: 'Kết quả kinh doanh' }).click();
            await page.getByRole('button', { name: 'Xem chi tiết báo cáo' }).click();
            await page.getByRole('button', { name: /Đối chiếu chi tiết số liệu/ }).waitFor();
            const technical = page.waitForEvent('download');
            await page.getByRole('button', { name: 'Tải CSV đối chiếu kỹ thuật' }).click();
            assert.equal((await technical).suggestedFilename(), 'bao-cao-kinh-doanh.csv');
            await page.getByRole('button', { name: 'Xem chi tiết báo cáo' }).click();
            await checkViewport('reports populated');
            if (evidence) {
              await page.evaluate(() => window.scrollTo(0, 0));
              await page.screenshot({
                path: path.join(evidence, viewport.width + '-reports-populated.png'),
                fullPage: true,
                animations: 'disabled',
              });
            }
            for (const mode of ['zero', 'missing', 'negative', 'error']) {
              reportMode = mode;
              await page.reload();
              if (mode === 'error') {
                await page.getByRole('button', { name: 'Thử lại' }).waitFor({ timeout: 15000 });
                assert.equal(
                  await page.getByRole('region', { name: 'Tóm tắt kinh doanh' }).count(),
                  0,
                );
                reportMode = 'normal';
                await page.getByRole('button', { name: 'Thử lại' }).click();
                await page.getByRole('region', { name: 'Tóm tắt kinh doanh' }).waitFor();
                continue;
              }
              if (mode === 'negative') {
                await page
                  .getByRole('region', { name: 'Tóm tắt kinh doanh' })
                  .getByText('-9.007.199.254.740.993 ₫', { exact: true })
                  .waitFor();
                await chart();
                await checkViewport('reports negative');
                const pending = page.waitForEvent('download');
                await page.getByRole('button', { name: 'Xuất báo cáo' }).click();
                const loss = await pending;
                assert.ok(
                  fs
                    .readFileSync(await loss.path(), 'utf8')
                    .includes('"VND: -9.007.199.254.740.993"'),
                );
                if (evidence)
                  await loss.saveAs(path.join(evidence, viewport.width + '-bao-cao-lo.csv'));
                continue;
              }
              await page
                .getByText(
                  mode === 'zero' ? 'Không phát sinh trong kỳ' : 'Chưa đủ số liệu xu hướng',
                  { exact: true },
                )
                .waitFor();
              assert.equal(await page.locator('svg.recharts-surface').count(), 0);
              const summary = page.getByRole('region', { name: 'Tóm tắt kinh doanh' });
              assert.equal(
                await summary.getByText('0 ₫', { exact: true }).count(),
                mode === 'zero' ? 6 : 4,
              );
              assert.equal(
                await summary.getByText('Chưa xác định', { exact: true }).count(),
                mode === 'zero' ? 0 : 2,
              );
              await checkViewport('reports ' + mode);
              const pending = page.waitForEvent('download');
              await page.getByRole('button', { name: 'Xuất báo cáo' }).click();
              const file = await pending;
              const csv = fs.readFileSync(await file.path(), 'utf8');
              assert.ok(csv.includes('"VND: 0"'));
              if (mode === 'missing')
                assert.ok(
                  csv.includes('"Doanh thu","Tổng · Toàn chuỗi"') &&
                    csv.includes('"Chưa xác định"'),
                );
              if (evidence)
                await file.saveAs(
                  path.join(evidence, viewport.width + '-bao-cao-' + mode + '.csv'),
                );
              if (evidence)
                await page.screenshot({
                  path: path.join(evidence, viewport.width + '-reports-' + mode + '.png'),
                  fullPage: true,
                  animations: 'disabled',
                });
            }
          }
        }
        if (url === '/expenses') {
          await page.getByText('200.000.000 ₫', { exact: true }).waitFor();
          const costChart = page.getByRole('group', { name: 'Chi phí theo danh mục' });
          await costChart.getByText('30.000.000 ₫', { exact: true }).waitFor();
          await page.getByRole('tab', { name: 'Đầu tư ban đầu' }).click();
          await page
            .getByText(/Không tìm thấy khoản chi|Chưa có khoản chi/)
            .first()
            .waitFor();
          await page.getByText('200.000.000 ₫', { exact: true }).waitFor();
          await page.getByRole('tab', { name: 'Chi phí vận hành' }).click();
          await page.getByRole('button', { name: 'Ghi khoản chi' }).click();
          const dialog = page.getByRole('dialog');
          await dialog.getByLabel(/Danh mục khoản chi/).fill('Kiểm thử');
          await dialog.getByLabel(/Số tiền \(VND\)/).fill('123456');
          await dialog.getByLabel(/Nội dung \/ tham chiếu chứng từ/).fill('Chứng từ mẫu');
          await dialog.getByRole('button', { name: 'Lưu khoản chi' }).click();
          await page.getByText('Đã lưu khoản chi.', { exact: true }).waitFor();
          assert.equal(created.at(-1).input.amount, '123456');
          assert.ok(created.at(-1).key, 'Create expense sends idempotency key');
          await dialog.waitFor({ state: 'hidden' });
          await page.getByRole('button', { name: 'Trang sau' }).click();
          await page.getByText(/Trang 2 ·/).waitFor();
          await page
            .getByRole('button', { name: 'Chi tiết / chỉnh sửa' })
            .filter({ visible: true })
            .click();
          await page
            .getByRole('dialog')
            .getByLabel(/Danh mục khoản chi/)
            .waitFor();
          await page.getByRole('dialog').getByRole('button', { name: 'Đóng', exact: true }).click();
          await page.getByRole('dialog').waitFor({ state: 'hidden' });
          expenseFailure = true;
          await page.reload();
          await page.getByRole('button', { name: 'Thử lại' }).waitFor({ timeout: 15000 });
          expenseFailure = false;
          await page.getByRole('button', { name: 'Thử lại' }).click();
          await page.getByText('200.000.000 ₫', { exact: true }).waitFor();
        }
        if (url === '/what-if') {
          await page.getByLabel('Tên kịch bản').fill('Kịch bản kiểm thử');
          await page.getByRole('button', { name: 'Lấy số liệu thực tế' }).click();
          await page.getByLabel(/Giá thuê giả định/).waitFor();
          await page.waitForFunction(() =>
            Array.from(document.querySelectorAll('input')).some((i) => i.value === '3.000.000'),
          );
          await page.getByRole('button', { name: 'Phân tích', exact: true }).click();
          await page.getByText('3. Kết quả dự kiến', { exact: true }).waitFor();
          await page
            .getByRole('group', { name: 'Doanh thu, chi phí, lợi nhuận dự kiến theo tháng' })
            .getByText('2.400.000 ₫', { exact: true })
            .waitFor();
          await page
            .getByRole('group', { name: 'Tác động dự kiến' })
            .getByText('-1.000.000 ₫', { exact: true })
            .waitFor();
          if (evidence)
            await page.screenshot({
              path: path.join(evidence, viewport.width + '-what-if-result.png'),
              fullPage: true,
            });
          await page.getByRole('slider', { name: 'Điều chỉnh nhanh mức lấp đầy' }).focus();
          await page.keyboard.press('ArrowRight');
          await page.getByText('3. Kết quả dự kiến', { exact: true }).waitFor({ state: 'hidden' });
          assert.ok(await page.getByRole('button', { name: 'Lưu kịch bản' }).isDisabled());
          await page.getByRole('button', { name: 'Đặt lại giả định' }).click();
          await page.getByText('3. Kết quả dự kiến', { exact: true }).waitFor({ state: 'hidden' });
          assert.ok(await page.getByRole('button', { name: 'Lưu kịch bản' }).isDisabled());
          scenarioFailure = true;
          await page.getByRole('button', { name: 'Phân tích', exact: true }).click();
          await page.getByText(/Không thể tải hoặc lưu dữ liệu tài chính/).waitFor();
          scenarioFailure = false;
          await page.getByRole('button', { name: 'Phân tích', exact: true }).click();
          await page.getByText('3. Kết quả dự kiến', { exact: true }).waitFor();
          await page.getByRole('button', { name: 'Lưu kịch bản' }).click();
          await page.getByText('Đã lưu kịch bản và ảnh chụp dữ liệu nền.').waitFor();
          await page.getByRole('button', { name: /Kịch bản đã lưu/ }).click();
          await page.getByRole('button', { name: 'So sánh Kịch bản kiểm thử' }).click();
          await page.getByRole('group', { name: 'So sánh lợi nhuận tháng' }).waitFor();
        }
        if (url === '/tenants') {
          await page.getByText(resident.displayLabel, { exact: true }).waitFor();
          await page.getByText(location.name, { exact: true }).first().waitFor();
          await page.getByText('Đang lưu trú', { exact: true }).waitFor();
          await page.getByText(resident.accountName, { exact: true }).waitFor();
          await page.getByText('Đang hoạt động', { exact: true }).waitFor();
          assert.equal(await page.getByText(resident.contactEmail, { exact: false }).count(), 0);
          const detail = page.getByRole('button', { name: 'Xem chi tiết' }).first();
          await detail.focus();
          await page.keyboard.press('Enter');
          const drawer = page.getByRole('dialog', { name: 'Hồ sơ khách thuê' });
          await drawer.getByText('Đang hiệu lực', { exact: true }).waitFor();
          await drawer.getByText('P101 · Cơ sở kiểm thử', { exact: true }).waitFor();
          await checkViewport('drawer ' + viewport.width);
          if (evidence)
            await page.screenshot({
              path: path.join(evidence, viewport.width + '-tenant-drawer.png'),
            });
          await page.keyboard.press('Escape');
          await drawer.waitFor({ state: 'hidden' });
          await page.getByRole('button', { name: 'Trang sau' }).click();
          await page.getByText(holding.displayLabel, { exact: true }).waitFor();
          await page.getByText('Không áp dụng', { exact: true }).waitFor();
          await page.getByText('Chưa liên kết', { exact: true }).waitFor();
          const search = page.getByLabel('Tìm tên hoặc phòng');
          await search.fill('empty');
          await page.getByRole('status', { name: 'Đang tải dữ liệu' }).waitFor();
          await page.getByText('Không có dữ liệu phù hợp với bộ lọc.').waitFor();
          await search.fill('failure');
          await page.getByRole('button', { name: 'Thử lại' }).waitFor({ timeout: 15000 });
          residentFailure = false;
          await page.getByRole('button', { name: 'Thử lại' }).click();
          await page.getByText(resident.displayLabel, { exact: true }).waitFor();
          await page.getByRole('button', { name: 'Xóa bộ lọc' }).click();
          await page.getByText(resident.displayLabel, { exact: true }).waitFor();
        }
        await checkViewport(url + ' ' + viewport.width);
        if (evidence) {
          await page.evaluate(() => window.scrollTo(0, 0));
          await page.screenshot({
            path: path.join(evidence, viewport.width + '-' + url.slice(1) + '.png'),
            fullPage: true,
          });
        }
        console.log('PASS', viewport.width + 'x' + viewport.height, url);
      }
    }
    assert.deepEqual(errors, [], 'Uncaught page errors');
  } finally {
    if (browser) await browser.close();
    server.close();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
