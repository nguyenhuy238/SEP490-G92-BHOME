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

export const advanceRentTerms =
  'Tiền thuê trả trước dùng chung cho phòng và tiếp tục được sử dụng khi một người thuê rời phòng. ' +
  'Chỉ quyết toán các kỳ chưa sử dụng khi đợt thuê của cả phòng kết thúc; Owner xác minh người có quyền nhận hoàn từ giao dịch nguồn. ' +
  'Điện, nước và dịch vụ vẫn thanh toán hàng tháng. Các kỳ bổ sung là tự nguyện, không phải điều kiện kích hoạt hợp đồng.';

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
