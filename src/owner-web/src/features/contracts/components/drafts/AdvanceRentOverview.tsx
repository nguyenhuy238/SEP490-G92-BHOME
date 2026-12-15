import { ContractPaymentRow, RentPeriodList } from '../detail/ContractPaymentRows';
import { showAdvanceRentStatus } from '../../../../../../../packages/client-core/src/advanceRentPresentation';
import { Link, Stack, Typography } from '@mui/material';
import {
  advanceRentStatus,
  conversionPaymentRows,
  advanceRentAgreement,
  rentPeriodTitle,
  rentPeriodMetadata,
  type AdvanceRentSummary,
} from '../../../../../../../packages/client-core/src/advanceRent';
import {
  displayContractDate,
  formatContractMoney,
} from '../../../../../../../packages/client-core/src/contracts';

export function AdvanceRentOverview({
  summary,
  agreement = false,
  finance = false,
}: {
  summary: AdvanceRentSummary;
  agreement?: boolean;
  finance?: boolean;
}) {
  const values = [
    ...conversionPaymentRows(summary).map(([label, value]) => [label, formatContractMoney(value)]),
    ...rentPeriodMetadata(summary).map(([label, value]) => [
      label,
      label === 'Tổng tiền thuê toàn thời hạn' ? formatContractMoney(value) : value,
    ]),
    ['Số kỳ đăng ký / đã thanh toán đủ', `${summary.requestedPeriods} / ${summary.paidPeriods} kỳ`],
    ['Khoản thanh toán bắt buộc', formatContractMoney(summary.mandatoryAmount)],
    ['Tiền thuê bổ sung tự nguyện', formatContractMoney(summary.optionalAmount)],
    ['Tổng thanh toán đăng ký', formatContractMoney(summary.totalAmount)],
    ...(finance
      ? [
          ['Tiền thuê đã nhận', formatContractMoney(summary.receivedAmount)],
          ['Tiền thuê chưa sử dụng', formatContractMoney(summary.unusedAmount)],
          ...(showAdvanceRentStatus(summary.status)
            ? [['Trạng thái', advanceRentStatus(summary.status)]]
            : []),
        ]
      : []),
  ];
  return (
    <Stack spacing={1}>
      {values.map(([label, value]) => (
        <ContractPaymentRow
          key={label}
          label={label}
          value={value}
          total={label === 'Tổng thanh toán đăng ký'}
        />
      ))}
      <RentPeriodList title={rentPeriodTitle(summary)} periods={summary.periods} />
      {!!summary.roomPaidPeriods?.length && (
        <Stack spacing={1}>
          <RentPeriodList
            title={
              summary.rentPeriodVersion === 2
                ? 'Các kỳ theo chu kỳ phòng đã thanh toán chung'
                : 'Các kỳ đã thanh toán chung của phòng'
            }
            periods={summary.roomPaidPeriods}
          />
          <Typography variant="body2" color="text.secondary">
            {summary.roomPaidPeriods.length} kỳ đã được thanh toán chung
          </Typography>
        </Stack>
      )}
      {finance && summary.sourcePaymentId && (
        <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
          Giao dịch nguồn: {summary.sourcePaymentId}
        </Typography>
      )}
      {finance && !!summary.allocations?.length && (
        <Stack spacing={1}>
          <Typography variant="subtitle2">Lịch sử phân bổ</Typography>
          {summary.allocations.map((allocation, index) => (
            <Stack key={index} spacing={0.5} sx={{ overflowWrap: 'anywhere' }}>
              <Typography variant="body2">
                {allocation.amount.startsWith('-') ? 'Đảo phân bổ' : 'Phân bổ'}:{' '}
                {allocation.amount.startsWith('-')
                  ? '−' + formatContractMoney(allocation.amount.slice(1))
                  : formatContractMoney(allocation.amount)}{' '}
                · {displayContractDate(allocation.periodStart)} –{' '}
                {displayContractDate(allocation.periodEnd)}
              </Typography>
              {allocation.invoiceId && (
                <Link
                  href={`/invoices?invoiceId=${encodeURIComponent(allocation.invoiceId)}`}
                  variant="body2"
                >
                  Hóa đơn {allocation.invoiceId}
                </Link>
              )}
              {allocation.settlementContractId && (
                <Typography variant="body2" color="text.secondary">
                  Quyết toán hợp đồng {allocation.settlementContractId}
                </Typography>
              )}
            </Stack>
          ))}
        </Stack>
      )}
      {agreement && (
        <Typography variant="body2" color="text.secondary">
          {advanceRentAgreement(summary)}
        </Typography>
      )}
    </Stack>
  );
}
