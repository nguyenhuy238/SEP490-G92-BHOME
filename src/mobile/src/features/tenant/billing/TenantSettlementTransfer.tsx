import React, { useEffect, useRef, useState } from 'react';
import { Image } from 'react-native';
import { Text } from 'react-native-paper';
import { formatContractMoney } from '../../../../../../packages/client-core/src/contracts';
import { Action, Box, ui } from '../../../components/WorkspaceKit';
import { sameAmount } from './paymentPresentation';
import { useSettlementPayment } from './useSettlementPayment';

export function TenantSettlementTransfer({
  contractId,
  chargeId,
  changed,
  autoOpen = false,
  expectedOutstanding,
  balanceVerified = true,
}: {
  contractId: string;
  chargeId: string;
  changed: () => void;
  autoOpen?: boolean;
  /** Verified balance from this receivable's authenticated detail, not a quote. */
  expectedOutstanding?: string;
  balanceVerified?: boolean;
}) {
  const [open, setOpen] = useState(autoOpen);
  if (!open)
    return (
      <Action secondary onPress={() => setOpen(true)}>
        Xem thông tin chuyển khoản cho khoản phải thu
      </Action>
    );
  return (
    <TransferContent
      key={`${contractId}:${chargeId}`}
      contractId={contractId}
      chargeId={chargeId}
      changed={changed}
      expectedOutstanding={expectedOutstanding}
      balanceVerified={balanceVerified}
      close={() => setOpen(false)}
    />
  );
}

function TransferContent({
  contractId,
  chargeId,
  changed,
  expectedOutstanding,
  balanceVerified,
  close,
}: {
  contractId: string;
  chargeId: string;
  changed: () => void;
  expectedOutstanding?: string;
  balanceVerified: boolean;
  close: () => void;
}) {
  const query = useSettlementPayment(contractId, chargeId);
  const data = query.data;
  const transferMatchesBalance =
    !!data &&
    (expectedOutstanding === undefined || sameAmount(expectedOutstanding, data.outstandingAmount));
  // Refresh the full detail only on a payment event or verification failure.
  // Keep this component mounted during the refresh so a routine poll never
  // destroys and recreates the transfer request.
  const lastRefresh = useRef('');
  useEffect(() => {
    if (query.loading) return;
    const event = query.paid
      ? 'paid'
      : query.error
        ? 'error'
        : data && !transferMatchesBalance
          ? `balance:${data.outstandingAmount}`
          : '';
    if (event && event !== lastRefresh.current) changed();
    lastRefresh.current = event;
  }, [query.paid, query.error, query.loading, data, transferMatchesBalance, changed]);
  if (!balanceVerified) return null;
  return (
    <Box>
      {query.loading && <Text>Đang tải thông tin chuyển khoản…</Text>}
      {query.error && (
        <Text style={ui.red}>Chưa xác minh được thông tin thanh toán. Vui lòng thử lại.</Text>
      )}
      {data?.availability === 'ReceivingAccountUnavailable' && (
        <Text>
          Owner chưa cấu hình tài khoản nhận tiền phù hợp. Chờ Owner cập nhật trước khi chuyển
          khoản.
        </Text>
      )}
      {query.paid && <Text>Máy chủ xác nhận khoản phải thu đã được thanh toán đủ.</Text>}
      {data?.availability === 'TenantConfirmationRequired' && (
        <Text>Vui lòng xác nhận đề xuất quyết toán trước khi nhận mã chuyển khoản.</Text>
      )}
      {data?.availability === 'OwnerFinalCloseRequired' && (
        <Text>
          Owner đang chốt các khoản phải thu và tiền cọc. Mã QR sẽ được cấp sau khi máy chủ xác minh
          số cần thanh toán.
        </Text>
      )}
      {data?.availability === 'DepositAllocationRequired' && (
        <Text>Cần hoàn tất cấn trừ tiền cọc trước khi cấp mã thanh toán để tránh thu dư.</Text>
      )}
      {data?.availability === 'OwnerFinancialReviewRequired' && (
        <Text>Owner cần đối chiếu lại khoản phải thu trước khi hệ thống cấp mã thanh toán.</Text>
      )}
      {data?.availability === 'AutomaticPaymentUnavailable' && (
        <Text>
          Thanh toán tự động SePay chưa được cấu hình. Vui lòng đợi Owner kích hoạt trước khi chuyển
          khoản; hệ thống chưa cấp QR thanh toán cho khoản này.
        </Text>
      )}
      {data &&
        ['Available', 'InstructionsOnly'].includes(data.availability) &&
        !transferMatchesBalance && (
          <Text>
            Số dư khoản phải thu vừa thay đổi. Hãy cập nhật trước khi chuyển khoản để tránh thanh
            toán sai số tiền.
          </Text>
        )}
      {data &&
        transferMatchesBalance &&
        !!data.accountNumber &&
        !!data.transferReference &&
        ['Available', 'InstructionsOnly'].includes(data.availability) && (
          <>
            {data.isDevelopmentDemo && (
              <Text style={ui.red}>Dữ liệu thử nghiệm; không chuyển tiền thật.</Text>
            )}
            <Text>Số còn phải trả: {formatContractMoney(data.outstandingAmount)}</Text>
            <Text selectable>Ngân hàng: {data.bankIdentifier}</Text>
            <Text selectable>
              Tài khoản: {data.accountNumber} · {data.accountHolder}
            </Text>
            <Text selectable>Nội dung chuyển khoản: {data.transferReference}</Text>
            {data.qrImageDataUri?.startsWith('data:image/png;base64,') && (
              <Image
                accessibilityLabel="Mã chuyển khoản khoản phải thu"
                source={{ uri: data.qrImageDataUri }}
                style={{ width: 220, height: 220 }}
              />
            )}
            <Text>
              Chuyển khoản đúng nội dung. Thanh toán chỉ được ghi nhận sau khi máy chủ xác minh giao
              dịch; ảnh chụp hoặc mở mã QR chưa xác nhận thanh toán.
            </Text>
            <Text>Trạng thái thanh toán được tự động kiểm tra trong lúc hiển thị mã QR.</Text>
          </>
        )}
      <Action
        secondary
        disabled={query.loading}
        onPress={() => {
          query.retry();
          changed();
        }}
      >
        Kiểm tra lại trạng thái khoản phải thu
      </Action>
      <Action secondary onPress={close}>
        Ẩn thông tin chuyển khoản
      </Action>
    </Box>
  );
}
