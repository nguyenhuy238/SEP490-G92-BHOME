import type { FinancialReport } from '../../../../packages/client-core/src/finance';
import { formatFinanceMoney } from '../../../../packages/client-core/src/finance';
import { displayContractDate } from '../../../../packages/client-core/src/contracts';
import { formatInstant } from '../../../../packages/client-core/src/localization';
import { downloadBlob } from '../utils/downloadBlob';
// Preserve backend decimal strings and make text safe to open in a spreadsheet.
export function reportCsv(report: FinancialReport) {
  const rows: unknown[][] = [
    [
      'from',
      'to',
      'snapshotAt',
      'locationId',
      'locationName',
      'issued',
      'approvedAdjustments',
      'verifiedCollections',
      'operatingExpenses',
      'operatingProfit',
      'outstandingNow',
      'initialInvestment',
      'netOperatingCashFlow',
      'settlementApprovedCharges',
      'settlementOutstandingNow',
      'settlementVerifiedBankCollections',
      'depositOffsetsApplied',
      'holdingForfeitures',
      'managementRevenue',
      'actualBusinessCollections',
      'currentOutstanding',
      'overdueInvoiceOutstanding',
      'priorPeriodCollections',
      'depositReceipts',
      'initialRentAndFeeCollections',
      'advanceCollections',
      'operatingPaymentsConfirmed',
      'operatingUnpaidConfirmed',
      'operatingUnknownPaymentAmount',
      'operatingCashFlow',
      'operatingMarginPercent',
      'depreciation',
      'profitAfterDepreciation',
      'investmentPaymentsConfirmed',
      'netCashAfterInvestment',
      'collectionRatePercent',
      'periodOutstanding',
      'investmentInPeriod',
      'assetDisposalReceipts',
      'cumulativeOperatingCashFlow',
      'cashCapitalNetRecovery',
      'cashCapitalRemaining',
      'cashCapitalRecoveryPercent',
      'cashCapitalEstimatedRemainingMonths',
      'cashCapitalUnavailableReason',
      'totalRooms',
      'occupiedRooms',
      'currentOccupancyPercent',
      'operatingCostPerRoom',
      'legacyMetricMeaning',
      'expenseCategories',
      'cashFlowUnavailableReason',
      'monthlyTrend',
      'trendUnavailableReason',
    ],
  ];
  const append = (
    id: string,
    name: string,
    t: FinancialReport['total'],
    source?: FinancialReport['settlementSources'],
  ) =>
    rows.push([
      report.filter.from,
      report.filter.to,
      report.snapshotAt,
      id,
      name,
      t.issued,
      t.approvedAdjustments,
      t.verifiedCollections,
      t.operatingExpenses,
      t.operatingProfit,
      t.outstandingNow,
      t.initialInvestment,
      t.netOperatingCashFlow,
      source?.approvedCharges,
      source?.outstandingNow,
      source?.verifiedBankCollections,
      source?.depositOffsetsApplied,
      source?.holdingForfeitures,
      t.management?.revenue,
      t.management?.actualBusinessCollections,
      t.management?.currentOutstanding,
      t.management?.overdueInvoiceOutstanding,
      t.management?.priorPeriodCollections,
      t.management?.depositReceipts,
      t.management?.initialRentAndFeeCollections,
      t.management?.advanceCollections,
      t.management?.operatingPaymentsConfirmed,
      t.management?.operatingUnpaidConfirmed,
      t.management?.operatingUnknownPaymentAmount,
      t.management?.operatingCashFlow,
      t.management?.operatingMarginPercent,
      t.management?.depreciation,
      t.management?.profitAfterDepreciation,
      t.management?.investmentPaymentsConfirmed,
      t.management?.netCashAfterInvestment,
      t.management?.collectionRatePercent,
      t.management?.periodOutstanding,
      t.management?.investmentInPeriod,
      t.management?.assetDisposalReceipts,
      t.management?.cumulativeOperatingCashFlow,
      t.management?.cashCapital?.netRecovery,
      t.management?.cashCapital?.remainingCapital,
      t.management?.cashCapital?.recoveryPercent,
      t.management?.cashCapital?.estimatedRemainingMonths,
      t.management?.cashCapital?.unavailableReason,
      t.totalRooms,
      t.occupiedRooms,
      t.management?.currentOccupancyPercent,
      t.management?.operatingCostPerRoom,
      'verifiedCollections=allocated verified receipts; netOperatingCashFlow=allocated receipts minus accrued OPEX; use actualBusinessCollections and operatingCashFlow for actual cash',
      t.management ? JSON.stringify(t.management.expenseCategories ?? []) : null,
      t.management?.cashFlowUnavailableReason,
      id ? null : report.trend == null ? null : JSON.stringify(report.trend),
      id ? null : report.trendUnavailableReason,
    ]);
  append('', 'TOTAL', report.total, report.settlementSources);
  for (const location of report.locations)
    append(location.locationId, location.locationName, location.totals, location.settlementSources);
  return (
    '\uFEFF' +
    rows
      .map((row) =>
        row
          .map((value) => {
            let text = value == null ? '' : String(value);
            if (/^[=+@\t\r-]/.test(text) && !/^-?\d+(\.\d+)?$/.test(text)) text = "'" + text;
            return '"' + text.replaceAll('"', '""') + '"';
          })
          .join(','),
      )
      .join('\r\n')
  );
}
export function downloadFinance(content: string, name: string, type: string) {
  downloadBlob(new Blob([content], { type }), name);
}

// Human-readable export. Keep reportCsv unchanged for consumers of its technical schema.
// Money is deliberately text with a VND prefix: Excel otherwise rounds long decimal strings.
type MetricRow = [
  group: string,
  label: string,
  value: string | number | null | undefined,
  unit?: 'VND' | '%' | 'phòng' | 'ngày-phòng' | 'tháng',
  note?: string,
];
const reasonsVi: Record<string, string> = {
  initial_investment_required: 'Chưa có vốn đầu tư',
  investment_basis_required: 'Chưa đủ nguyên giá tài sản',
  full_month_baseline_required: 'Cần kỳ gồm các tháng đã kết thúc',
  positive_cash_flow_required: 'Dòng tiền chưa dương',
  refund_classification_required: 'Cần phân loại hoàn tiền',
  expense_payment_history_required: 'Thiếu lịch sử xác nhận thực chi',
  period_too_long: 'Kỳ quá dài',
  Complete: 'Đầy đủ',
  LocationRequired: 'Cần chọn cơ sở',
  RoomFilterUnsupported: 'Không hỗ trợ lọc theo phòng',
  PeriodUnsupported: 'Kỳ không được hỗ trợ',
  FuturePeriod: 'Kỳ có ngày tương lai',
  InsufficientData: 'Chưa đủ lịch sử',
};
const dateVi = (value: string | null | undefined) =>
  value ? displayContractDate(value) : 'Chưa xác định';
const reasonVi = (value: string | null | undefined) =>
  value == null
    ? 'Không có ghi chú'
    : (reasonsVi[value] ?? 'Chưa xác định nguyên nhân (mã: ' + value + ')');
function localizedValue(value: MetricRow[2], unit: MetricRow[3]) {
  if (value == null || value === '') return 'Chưa xác định';
  if (unit === 'VND') {
    const money = formatFinanceMoney(String(value));
    // The server usually returns at most four fraction digits. Never silently lose a supplied decimal.
    const exact =
      money === '—' && /^-?\d+(\.\d+)?$/.test(String(value))
        ? String(value).replace('.', ',') + ' ₫'
        : money;
    return exact === '—' ? 'Chưa xác định' : 'VND: ' + exact.replace(/ ₫$/, '');
  }
  return unit ? String(value).replace('.', ',') + (unit === '%' ? '%' : ' ' + unit) : String(value);
}
export function reportVietnameseCsv(report: FinancialReport, scopeName?: string) {
  const filter = report.filter;
  const scope =
    scopeName ||
    (filter.locationId
      ? (report.locations.find((l) => l.locationId === filter.locationId)?.locationName ??
          'Cơ sở đã chọn') + (filter.roomId ? ' · Phòng đã chọn' : '')
      : 'Toàn chuỗi');
  const rows: string[][] = [
    ['Nhóm chỉ tiêu', 'Chỉ tiêu', 'Phạm vi', 'Từ ngày', 'Đến ngày', 'Giá trị', 'Ghi chú'],
  ];
  const add = (row: MetricRow, name = scope, from = filter.from, to = filter.to) => {
    const [group, label, value, unit, note] = row;
    rows.push([
      group,
      label,
      name,
      dateVi(from),
      dateVi(to),
      localizedValue(value, unit),
      note ?? '',
    ]);
  };
  add(['Thông tin báo cáo', 'Báo cáo kinh doanh', scope]);
  add([
    'Thông tin báo cáo',
    'Cập nhật số liệu',
    report.snapshotAt ? formatInstant(report.snapshotAt) : null,
  ]);
  add(['Thông tin báo cáo', 'Mã cơ sở', filter.locationId ?? 'Tất cả']);
  add(['Thông tin báo cáo', 'Mã phòng', filter.roomId ?? 'Tất cả']);
  const totals = (
    t: FinancialReport['total'],
    name: string,
    source?: FinancialReport['settlementSources'],
  ) => {
    const m = t.management;
    const c = m?.cashCapital;
    const data: MetricRow[] = [
      ['Kết quả kinh doanh', 'Doanh thu', m?.revenue, 'VND', 'Không gồm tiền cọc'],
      ['Kết quả kinh doanh', 'Chi phí vận hành', t.operatingExpenses, 'VND', 'Chi phí ghi nhận'],
      ['Kết quả kinh doanh', 'Lợi nhuận vận hành', t.operatingProfit, 'VND', 'Trước khấu hao'],
      ['Thu chi và công nợ', 'Thực thu kinh doanh', m?.actualBusinessCollections, 'VND'],
      ['Thu chi và công nợ', 'Đã chi vận hành', m?.operatingPaymentsConfirmed, 'VND'],
      [
        'Thu chi và công nợ',
        'Còn phải thu',
        m?.currentOutstanding,
        'VND',
        'Công nợ tại thời điểm báo cáo',
      ],
      [
        'Thu chi và công nợ',
        'Nợ quá hạn',
        m?.overdueInvoiceOutstanding,
        'VND',
        'Thuộc công nợ hiện tại',
      ],
      ['Thu chi và công nợ', 'Tỷ lệ thu tiền', m?.collectionRatePercent, '%'],
      ['Thu chi và công nợ', 'Công nợ trong kỳ', m?.periodOutstanding, 'VND'],
      ['Thu chi và công nợ', 'Thu khoản của kỳ trước', m?.priorPeriodCollections, 'VND'],
      ['Thu chi và công nợ', 'Chi phí chưa thanh toán', m?.operatingUnpaidConfirmed, 'VND'],
      [
        'Thu chi và công nợ',
        'Chi phí chưa rõ tình trạng chi',
        m?.operatingUnknownPaymentAmount,
        'VND',
      ],
      ['Dòng tiền', 'Dòng tiền vận hành', m?.operatingCashFlow, 'VND'],
      ['Dòng tiền', 'Dòng tiền sau đầu tư', m?.netCashAfterInvestment, 'VND'],
      ['Dòng tiền', 'Dòng tiền vận hành lũy kế', m?.cumulativeOperatingCashFlow, 'VND'],
      ['Dòng tiền', 'Thực chi đầu tư', m?.investmentPaymentsConfirmed, 'VND'],
      ['Dòng tiền', 'Thu thanh lý tài sản', m?.assetDisposalReceipts, 'VND'],
      ['Dòng tiền', 'Lý do chưa xác định', reasonVi(m?.cashFlowUnavailableReason)],
      ['Kết quả kinh doanh', 'Tỷ suất lợi nhuận vận hành', m?.operatingMarginPercent, '%'],
      ['Kết quả kinh doanh', 'Khấu hao', m?.depreciation, 'VND'],
      ['Kết quả kinh doanh', 'Lợi nhuận sau khấu hao', m?.profitAfterDepreciation, 'VND'],
      ['Thu hồi vốn', 'Vốn đầu tư ban đầu lũy kế', t.initialInvestment, 'VND'],
      ['Thu hồi vốn', 'Vốn đầu tư làm cơ sở thu hồi', c?.initialInvestment, 'VND'],
      ['Thu hồi vốn', 'Đầu tư trong kỳ', m?.investmentInPeriod, 'VND'],
      ['Thu hồi vốn', 'Đã thu hồi', c?.netRecovery, 'VND'],
      ['Thu hồi vốn', 'Vốn còn lại', c?.remainingCapital, 'VND'],
      ['Thu hồi vốn', 'Tỷ lệ thu hồi vốn', c?.recoveryPercent, '%'],
      ['Thu hồi vốn', 'Ước tính thời gian hoàn vốn còn lại', c?.estimatedRemainingMonths, 'tháng'],
      ['Thu hồi vốn', 'Lý do chưa xác định', reasonVi(c?.unavailableReason)],
      ['Lấp đầy hiện tại', 'Tổng số phòng', t.totalRooms, 'phòng'],
      ['Lấp đầy hiện tại', 'Số phòng đang có người ở', t.occupiedRooms, 'phòng'],
      ['Lấp đầy hiện tại', 'Tỷ lệ lấp đầy hiện tại', m?.currentOccupancyPercent, '%'],
      ['Lấp đầy hiện tại', 'Chi phí vận hành trên phòng', m?.operatingCostPerRoom, 'VND'],
      [
        'Tiền cọc và khoản thu riêng',
        'Tiền cọc đã thu',
        m?.depositReceipts,
        'VND',
        'Không tính vào doanh thu',
      ],
      [
        'Tiền cọc và khoản thu riêng',
        'Thu tiền thuê và phí ban đầu',
        m?.initialRentAndFeeCollections,
        'VND',
      ],
      ['Tiền cọc và khoản thu riêng', 'Tiền thu trước', m?.advanceCollections, 'VND'],
      ['Đối chiếu nguồn', 'Hóa đơn / khoản phải thu', t.issued, 'VND'],
      ['Đối chiếu nguồn', 'Điều chỉnh đã duyệt', t.approvedAdjustments, 'VND'],
      [
        'Đối chiếu nguồn',
        'Tiền phân bổ xác minh',
        t.verifiedCollections,
        'VND',
        'Không đồng nhất với thực thu',
      ],
      ['Đối chiếu nguồn', 'Nợ hiện tại trong kỳ', t.outstandingNow, 'VND', 'Chỉ tiêu đối chiếu'],
      [
        'Đối chiếu nguồn',
        'Tiền phân bổ trừ chi phí ghi nhận',
        t.netOperatingCashFlow,
        'VND',
        'Chỉ tiêu cũ; không phải dòng tiền thực',
      ],
      ['Đối chiếu trả phòng', 'Khoản thu đã duyệt', source?.approvedCharges, 'VND'],
      ['Đối chiếu trả phòng', 'Công nợ hiện tại', source?.outstandingNow, 'VND'],
      [
        'Đối chiếu trả phòng',
        'Tiền chuyển khoản đã xác minh',
        source?.verifiedBankCollections,
        'VND',
      ],
      [
        'Đối chiếu trả phòng',
        'Bù trừ cọc',
        source?.depositOffsetsApplied,
        'VND',
        'Không phải tiền chuyển khoản mới',
      ],
      ['Đối chiếu trả phòng', 'Cọc giữ chỗ bị khấu trừ', source?.holdingForfeitures, 'VND'],
    ];
    for (const row of data) add(row, name);
    for (const category of m?.expenseCategories ?? [])
      add(['Cơ cấu chi phí', category.category, category.amount, 'VND'], name);
  };
  totals(report.total, 'Tổng · ' + scope, report.settlementSources);
  add([
    'Tiền cọc và khoản thu riêng',
    'Hoàn gốc cọc đã xác minh trong kỳ',
    report.verifiedDepositReturns,
    'VND',
  ]);
  add([
    'Tiền cọc và khoản thu riêng',
    'Còn khoản hoàn tiền chưa phân loại',
    report.hasUnclassifiedRefunds == null ? null : report.hasUnclassifiedRefunds ? 'Có' : 'Không',
  ]);
  const receipt = report.receiptReconciliation;
  if (receipt) {
    add(['Đối chiếu ngân hàng', 'Tiền ngân hàng đã xác minh', receipt.verifiedBankReceipts, 'VND']);
    add(['Đối chiếu ngân hàng', 'Tiền chưa phân bổ', receipt.unallocatedAtReview, 'VND']);
    add(['Đối chiếu ngân hàng', 'Hoàn tiền thừa trong kỳ', receipt.excessRefundedInPeriod, 'VND']);
  }
  for (const l of report.locations) {
    const name = l.locationName + (filter.roomId ? ' · Phòng đã chọn' : '');
    add(['Thông tin cơ sở', 'Mã cơ sở', l.locationId], name);
    totals(l.totals, name, l.settlementSources);
  }
  const history = report.historicalOccupancy;
  if (history) {
    add(
      ['Lấp đầy theo kỳ', 'Trạng thái dữ liệu', reasonVi(history.status)],
      scope,
      history.from ?? filter.from,
      history.to ?? filter.to,
    );
    add(
      ['Lấp đầy theo kỳ', 'Ngày-phòng có người ở', history.occupiedRoomDays, 'ngày-phòng'],
      scope,
      history.from ?? filter.from,
      history.to ?? filter.to,
    );
    add(
      ['Lấp đầy theo kỳ', 'Ngày-phòng có thể cho thuê', history.rentableRoomDays, 'ngày-phòng'],
      scope,
      history.from ?? filter.from,
      history.to ?? filter.to,
    );
    add(
      ['Lấp đầy theo kỳ', 'Tỷ lệ lấp đầy', history.occupancyRate, '%'],
      scope,
      history.from ?? filter.from,
      history.to ?? filter.to,
    );
  }
  if (report.trend?.length)
    for (const t of report.trend) {
      const note = t.isComplete ? 'Tháng đầy đủ' : 'Kỳ chưa trọn tháng';
      for (const [label, amount] of [
        ['Doanh thu', t.revenue],
        ['Chi phí vận hành', t.operatingExpenses],
        ['Lợi nhuận vận hành', t.operatingProfit],
        ['Thực thu kinh doanh', t.actualBusinessCollections],
        ['Đã chi vận hành', t.operatingPaymentsConfirmed],
      ] as const)
        add(['Xu hướng theo tháng', label, amount, 'VND', note], scope, t.from, t.to);
    }
  else
    add([
      'Xu hướng theo tháng',
      'Trạng thái dữ liệu',
      report.trendUnavailableReason
        ? reasonVi(report.trendUnavailableReason)
        : report.trend == null
          ? 'Chưa xác định'
          : 'Chưa có dữ liệu',
    ]);
  const comparison = report.comparison;
  if (comparison) {
    const entries = [
      ['Doanh thu', comparison.revenue],
      ['Chi phí vận hành', comparison.operatingExpenses],
      ['Lợi nhuận vận hành', comparison.operatingProfit],
      ...(comparison.expenseCategories ?? []).map((c) => [c.category, c] as const),
    ] as const;
    for (const [name, v] of entries) {
      add(
        ['So sánh kỳ trước', name + ' – kỳ trước', v.previous, 'VND'],
        scope,
        comparison.previousFrom,
        comparison.previousTo,
      );
      add(
        ['So sánh kỳ trước', name + ' – kỳ hiện tại', v.current, 'VND'],
        scope,
        comparison.currentFrom,
        comparison.currentTo,
      );
      add(
        ['So sánh kỳ trước', name + ' – chênh lệch', v.change, 'VND'],
        scope,
        comparison.currentFrom,
        comparison.currentTo,
      );
      add(
        ['So sánh kỳ trước', name + ' – tỷ lệ thay đổi', v.changePercent, '%'],
        scope,
        comparison.currentFrom,
        comparison.currentTo,
      );
    }
  }
  return (
    '\uFEFF' +
    rows
      .map((row) =>
        row
          .map((cell) => {
            // Guard formula injection from names/categories, even after whitespace.
            const safe =
              /^[\s\uFEFF]*[=+@-]/.test(cell) &&
              !/^-\d[\d.,]* (?:₫|phòng|ngày-phòng|tháng)$/.test(cell) &&
              !/^-\d[\d.,]*%$/.test(cell)
                ? "'" + cell
                : cell;
            return '"' + safe.replaceAll('"', '""') + '"';
          })
          .join(','),
      )
      .join('\r\n')
  );
}
