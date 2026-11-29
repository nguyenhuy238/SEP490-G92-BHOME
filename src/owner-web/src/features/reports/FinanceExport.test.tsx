import { expect, it } from 'vitest';
import { reportCsv, reportVietnameseCsv } from '../../services/financeExport';
import type {
  FinancialReport,
  FinanceTotals,
} from '../../../../../packages/client-core/src/finance';
import { formatFinanceMoney } from '../../../../../packages/client-core/src/finance';
it.each([
  ['-999999999999999999', '-999.999.999.999.999.999 ₫'],
  ['-12.5000', '-12,5 ₫'],
  ['-0.00', '0 ₫'],
  ['invalid', '—'],
  ['--100', '—'],
])('formats signed server decimal %s exactly', (value, expected) => {
  expect(formatFinanceMoney(value)).toBe(expected);
});
it('exports exact backend decimals, preserves unavailable values and neutralizes spreadsheet formulas', () => {
  const totals = {
    issued: '999999999999999999',
    approvedAdjustments: '-100',
    netOperatingCashFlow: null,
  } as FinanceTotals;
  const report: FinancialReport = {
    filter: { from: '2026-11-01', to: '2026-11-30' },
    snapshotAt: '2026-11-09T00:00:00Z',
    total: totals,
    locations: [{ locationId: 'id', locationName: '=SYNTHETIC()', totals }],
  } as FinancialReport;
  const csv = reportCsv(report);
  expect(csv).toContain('"999999999999999999"');
  expect(csv).toContain('"-100"');
  expect(csv).toContain('"\'=SYNTHETIC()"');
  expect(csv).not.toContain('NaN');
  expect(csv.endsWith(',""')).toBe(true);
});
it('exports settlement sources without converting decimal strings to JavaScript numbers', () => {
  const report = {
    filter: { from: '2026-11-01', to: '2026-11-30' },
    snapshotAt: '2026-11-11T00:00:00Z',
    total: {
      issued: '9007199254740993',
      approvedAdjustments: '0',
      verifiedCollections: '0',
      operatingExpenses: '0',
      operatingProfit: '9007199254740993',
      outstandingNow: '200000',
      initialInvestment: '0',
      netOperatingCashFlow: '0',
      totalRooms: 1,
      occupiedRooms: 0,
    },
    locations: [],
    capital: {
      initialInvestment: '0',
      netRecovery: null,
      remainingCapital: null,
      recoveryPercent: null,
      estimatedRemainingMonths: null,
      unavailableReason: 'initial_investment_required',
    },
    hasUnclassifiedRefunds: false,
    settlementSources: {
      approvedCharges: '9007199254740993',
      outstandingNow: '200000',
      verifiedBankCollections: '0',
      depositOffsetsApplied: '400000',
      holdingForfeitures: '100000',
    },
  };
  const csv = reportCsv(report);
  expect(csv).toContain('"settlementApprovedCharges"');
  expect(csv).toContain('"verifiedCollections"');
  expect(csv).toContain('"netOperatingCashFlow"');
  expect(csv).toContain('verifiedCollections=allocated verified receipts');
  expect(csv).toContain('"9007199254740993","200000","0","400000","100000"');
});

// Parse the actual CSV rather than checking unrelated substrings.
function parseCsv(csv: string) {
  const rows: string[][] = [];
  let row: string[] = [],
    cell = '',
    quoted = false;
  const input = csv.replace(/^\uFEFF/, '');
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (ch === '"' && quoted && input[i + 1] === '"') {
      cell += '"';
      i++;
    } else if (ch === '"') quoted = !quoted;
    else if (ch === ',' && !quoted) {
      row.push(cell);
      cell = '';
    } else if (ch === '\r' && input[i + 1] === '\n' && !quoted) {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      i++;
    } else cell += ch;
  }
  row.push(cell);
  rows.push(row);
  return rows;
}
it('exports Vietnamese readable exact data by applied period and scope including Unicode, zero, loss and missing values', () => {
  const totals = {
    issued: '9007199254740993',
    approvedAdjustments: '-100',
    operatingExpenses: '0',
    operatingProfit: '-9007199254740993',
    initialInvestment: '0',
    totalRooms: 6,
    occupiedRooms: 0,
    management: {
      revenue: '9007199254740993',
      actualBusinessCollections: '123456789012345678.1234',
      operatingPaymentsConfirmed: null,
      currentOutstanding: '0',
      collectionRatePercent: null,
      expenseCategories: [{ category: 'Sửa chữa, "điện"\r\nTầng 2', amount: '-123.4567' }],
    },
  } as unknown as FinanceTotals;
  const report = {
    filter: { from: '2026-10-01', to: '2026-10-31', locationId: 'loc-1', roomId: 'room-1' },
    snapshotAt: '2026-11-01T00:00:00Z',
    total: totals,
    locations: [
      { locationId: 'loc-1', locationName: 'Cơ sở Ánh Dương', totals },
      {
        locationId: 'loc-2',
        locationName: ' =SYNTHETIC()',
        totals: { ...totals, operatingExpenses: '12' },
      },
    ],
    trend: [
      {
        from: '2026-10-01',
        to: '2026-10-31',
        isComplete: true,
        revenue: '9007199254740993',
        operatingProfit: '-9007199254740993',
        operatingExpenses: '0',
        actualBusinessCollections: '0',
        operatingPaymentsConfirmed: null,
      },
    ],
  } as unknown as FinancialReport;
  const csv = reportVietnameseCsv(report, 'Cơ sở Ánh Dương · Phòng P01');
  expect(csv.charCodeAt(0)).toBe(0xfeff);
  const [head, ...rows] = parseCsv(csv);
  expect(head).toEqual([
    'Nhóm chỉ tiêu',
    'Chỉ tiêu',
    'Phạm vi',
    'Từ ngày',
    'Đến ngày',
    'Giá trị',
    'Ghi chú',
  ]);
  expect(rows.every((r) => r.length === 7)).toBe(true);
  const scope = 'Tổng · Cơ sở Ánh Dương · Phòng P01';
  const value = (label: string, group?: string) =>
    rows.find((r) => r[1] === label && r[2] === scope && (!group || r[0] === group))?.[5];
  expect(value('Doanh thu')).toBe('VND: 9.007.199.254.740.993');
  expect(value('Lợi nhuận vận hành')).toBe('VND: -9.007.199.254.740.993');
  expect(value('Thực thu kinh doanh')).toBe('VND: 123.456.789.012.345.678,1234');
  expect(value('Đã chi vận hành')).toBe('Chưa xác định');
  expect(value('Còn phải thu')).toBe('VND: 0');
  expect(value('Tỷ lệ thu tiền')).toBe('Chưa xác định');
  expect(value('Sửa chữa, "điện"\r\nTầng 2')).toBe('VND: -123,4567');
  expect(rows.find((r) => r[1] === 'Mã phòng')?.[5]).toBe('room-1');
  expect(rows.find((r) => r[2] === scope)?.slice(3, 5)).toEqual(['01/10/2026', '31/10/2026']);
  expect(
    rows.some(
      (r) =>
        r[2] === "' =SYNTHETIC() · Phòng đã chọn" &&
        r[1] === 'Chi phí vận hành' &&
        r[5] === 'VND: 12',
    ),
  ).toBe(true);
  expect(rows.find((r) => r[0] === 'Xu hướng theo tháng' && r[1] === 'Đã chi vận hành')?.[5]).toBe(
    'Chưa xác định',
  );
});
it('exports a report with no management data or trend without inventing zero', () => {
  const report = {
    filter: { from: '2026-11-01', to: '2026-11-30' },
    total: { operatingExpenses: '0', operatingProfit: '0' },
    locations: [],
    trend: [],
  } as unknown as FinancialReport;
  const rows = parseCsv(reportVietnameseCsv(report));
  expect(rows.find((r) => r[0] === 'Kết quả kinh doanh' && r[1] === 'Doanh thu')?.[5]).toBe(
    'Chưa xác định',
  );
  expect(rows.find((r) => r[0] === 'Kết quả kinh doanh' && r[1] === 'Chi phí vận hành')?.[5]).toBe(
    'VND: 0',
  );
  expect(rows.find((r) => r[0] === 'Xu hướng theo tháng')?.[5]).toBe('Chưa có dữ liệu');
});
