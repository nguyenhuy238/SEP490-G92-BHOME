import { Stack, Typography } from '@mui/material';
import {
  type MainFinancialSummary,
  formatDraftMoney,
} from '../../../../../../../packages/client-core/src/mainDrafts';
import { ContractPaymentRow } from '../detail/ContractPaymentRows';

export function MainInitialFinancialOverview({
  value,
  stale = false,
}: {
  value: MainFinancialSummary;
  stale?: boolean;
}) {
  return (
    <Stack spacing={1} aria-label="Thông tin thanh toán ban đầu">
      <Typography variant="subtitle2">Thông tin thanh toán ban đầu</Typography>
      <Typography variant="body2" color="text.secondary">
        Số liệu dùng để lập tài liệu, không thay thế số dư thanh toán hiện tại.
      </Typography>
      <ContractPaymentRow
        label="Giá thuê phòng mỗi tháng"
        value={formatDraftMoney(value.monthlyRent)}
      />
      <ContractPaymentRow
        label="Giá trị tiền đặt cọc theo hợp đồng"
        value={formatDraftMoney(value.contractDeposit)}
      />
      {value.sharedCoverage !== null && (
        <ContractPaymentRow
          label="Được đáp ứng từ nguồn chung"
          value={formatDraftMoney(value.sharedCoverage)}
        />
      )}
      <ContractPaymentRow
        label="Cấn trừ tiền giữ chỗ"
        value={formatDraftMoney(value.holdingCredit)}
      />
      <ContractPaymentRow
        label="Nghĩa vụ bắt buộc còn lại"
        value={
          value.outstanding === null
            ? 'Đối chiếu theo đơn thanh toán liên quan'
            : formatDraftMoney(value.outstanding)
        }
        total
      />
      <Typography>{value.status}</Typography>
      {stale && (
        <Typography color="warning.main">
          Lưu lại bản nháp để cập nhật nghĩa vụ tài chính theo thay đổi vừa nhập.
        </Typography>
      )}
      <details>
        <summary>Điều khoản sẽ có trong hợp đồng</summary>
        <Typography variant="body2" sx={{ mt: 1 }}>
          {value.clause}
        </Typography>
      </details>
    </Stack>
  );
}
