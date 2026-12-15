export interface AdvanceRentPeriod {
  startDate: string;
  endDate: string;
  amount: string;
  status: string;
}

export interface AdvanceRentSummary {
  requestedPeriods: number;
  paidPeriods: number;
  registrationAllowed: boolean;
  maxPeriods: number;
  mandatoryAmount: string;
  optionalAmount: string;
  totalAmount: string;
  receivedAmount: string;
  unusedAmount: string;
  status: string;
  periods: AdvanceRentPeriod[];
  /** Sanitized periods already funded for the current shared Room tenancy. */
  roomPaidPeriods?: AdvanceRentPeriod[];
  monthlyRent?: string | null;
  requiredDeposit?: string | null;
  holdingCredit?: string | null;
  outstandingDeposit?: string | null;
  initialRent?: string | null;
  /** Missing on signed V1 snapshots; only explicit 2 enables anniversary labels. */
  rentPeriodVersion?: number | null;
  /** Backend-calculated legal term and rent total, not the initial payment amount. */
  contractMonths?: number | null;
  totalBaseRent?: string | null;
  /** Returned only to an authorized Owner. */
  sourcePaymentId?: string | null;
  allocations?: {
    invoiceId: string | null;
    settlementContractId?: string | null;
    amount: string;
    periodStart: string;
    periodEnd: string;
  }[];
}

export function conversionPaymentRows(summary: AdvanceRentSummary): [string, string][] {
  const fields: [string, string | null | undefined][] = [
    [
      summary.rentPeriodVersion === 2 ? 'Đơn giá thuê mỗi kỳ' : 'Giá thuê tháng',
      summary.monthlyRent,
    ],
    ['Tiền cọc chính thức', summary.requiredDeposit],
    ['Đã thanh toán giữ chỗ', summary.holdingCredit],
    ['Tiền cọc còn thiếu', summary.outstandingDeposit],
    ['Tiền thuê kỳ đầu', summary.initialRent],
  ];
  return fields.every(([, value]) => value != null)
    ? fields.map(([label, value]) => [label, value!])
    : [];
}

export const advanceRentTerms =
  'Tiền thuê trả trước dùng chung cho phòng và tiếp tục được sử dụng khi một người thuê rời phòng. ' +
  'Chỉ quyết toán các kỳ chưa sử dụng khi đợt thuê của cả phòng kết thúc; Owner xác minh người có quyền nhận hoàn từ giao dịch nguồn. ' +
  'Điện, nước và dịch vụ vẫn thanh toán hàng tháng. Các kỳ bổ sung là tự nguyện, không phải điều kiện kích hoạt hợp đồng.';

export function rentPeriodTitle(summary: AdvanceRentSummary): string {
  return summary.rentPeriodVersion === 2
    ? 'Các kỳ tiền thuê theo chu kỳ phòng (ngày kết thúc được tính)'
    : 'Chi tiết các kỳ tiền thuê';
}

export function advanceRentAgreement(summary: AdvanceRentSummary): string {
  return summary.rentPeriodVersion === 2
    ? advanceRentTerms +
        ' Kỳ tiền thuê theo ngày kỷ niệm chu kỳ phòng, không theo ngày đầu tháng. Ngày kết thúc kỳ đã được tính trong thời gian thuê.'
    : advanceRentTerms;
}

export function rentPeriodMetadata(summary: AdvanceRentSummary): [string, string][] {
  if (summary.rentPeriodVersion !== 2) return [];
  return [
    ...(summary.contractMonths != null
      ? [['Thời hạn hợp đồng', `${summary.contractMonths} tháng`] as [string, string]]
      : []),
    ...(summary.totalBaseRent != null
      ? [['Tổng tiền thuê toàn thời hạn', summary.totalBaseRent] as [string, string]]
      : []),
  ];
}

/** Monthly rent-cycle labels apply only to an explicit V2 quote; preserve signed V1 UI. */
export function rentPaymentPeriodOptionLabel(
  count: number,
  summary?: Pick<AdvanceRentSummary, 'rentPeriodVersion'> | null,
): string {
  return `${count} ${summary?.rentPeriodVersion === 2 ? 'tháng' : 'kỳ'}`;
}

export function rentPaymentPeriodFieldLabel(
  _summary?: Pick<AdvanceRentSummary, 'rentPeriodVersion'> | null,
): string {
  // Keep callers compatible; only the caption is independent of snapshot version.
  void _summary;
  return 'Số tháng trả trước';
}

export function advanceRentStatus(status: string): string {
  return (
    {
      REGISTERED: 'Đã đăng ký',
      PENDING: 'Chờ thanh toán',
      PAID: 'Đã thanh toán',
      FUNDED: 'Đã chốt thanh toán',
      EXHAUSTED: 'Đã sử dụng hết',
      INITIAL: 'Đã thanh toán kỳ đầu',
      COVERED: 'Đã thanh toán theo nghĩa vụ chung',
      SHARED: 'Đã được bao phủ theo nghĩa vụ chung',
      AVAILABLE: 'Chưa sử dụng',
      UNUSED: 'Chưa sử dụng',
      USED: 'Đã sử dụng',
      APPLIED: 'Đã sử dụng',
      CLOSED: 'Đã chốt thanh toán',
      SETTLED: 'Đã quyết toán',
      RELEASED: 'Đã đưa vào quyết toán',
      CANCELLED: 'Đã hủy đăng ký',
      SETTLEMENTPENDING: 'Chờ quyết toán',
      REFUNDED: 'Đã hoàn tiền',
    }[status.toUpperCase()] ?? status
  );
}
