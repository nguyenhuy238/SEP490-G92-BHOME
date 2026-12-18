import { ContractNotice } from '../ContractNotice';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { Button, Text } from 'react-native-paper';
import {
  contractError,
  formatContractMoney,
  type ContractClient,
} from '../../../../../../packages/client-core/src/contracts';
import {
  mainInitialPaymentClient,
  isInitialPaymentUnavailable,
  type MainInitialPayment,
} from '../../../../../../packages/client-core/src/mainInitialPayment';
import { ui } from '../../../components/WorkspaceKit';
import { ContractLoading } from '../ContractLoading';
import { HoldingInfoRow, HoldingSectionCard, HoldingStatusBadge } from '../holding/HoldingUi';
import { PaymentStatusCountdown, PAYMENT_STATUS_REFRESH_MS } from '../PaymentStatusCountdown';
import { AdvanceRentDetails } from './AdvanceRentDetails';
import { InitialPaymentSummary, PaymentDisclosure } from './InitialPaymentSummary';

function FlatPaymentSection({ title, children }: { title?: string; children: React.ReactNode }) {
  return (
    <View style={styles.flatSection}>
      {!!title && <Text style={styles.sectionTitle}>{title}</Text>}
      {children}
    </View>
  );
}

export function MainInitialPaymentCard({
  api,
  contractId,
  onPaid,
  roomCheckoutOnly = false,
  focused = false,
}: {
  api: ContractClient;
  contractId: string;
  onPaid: () => void;
  roomCheckoutOnly?: boolean;
  focused?: boolean;
}) {
  const service = useMemo(
    () => mainInitialPaymentClient(api.transport, contractId),
    [api, contractId],
  );
  const [data, setData] = useState<MainInitialPayment | null>(null);
  const [qr, setQr] = useState<MainInitialPayment | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [checkedAt, setCheckedAt] = useState(Date.now);
  const lock = useRef(false);
  useEffect(() => {
    const controller = new AbortController();
    let loading = false;
    async function load() {
      if (loading) return;
      loading = true;
      setCheckedAt(Date.now());
      try {
        const result = await service.status(controller.signal);
        if (!controller.signal.aborted) {
          setData(result);
          setError('');
          if (result.paid && !roomCheckoutOnly) onPaid();
        }
      } catch (e) {
        if (!controller.signal.aborted) {
          if (roomCheckoutOnly && isInitialPaymentUnavailable(e)) {
            setData(null);
            setQr(null);
            setError('');
          } else {
            setQr(null);
            setError(contractError(e));
          }
        }
      } finally {
        loading = false;
      }
    }
    void load();
    const timer = setInterval(() => void load(), PAYMENT_STATUS_REFRESH_MS);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [service, onPaid, roomCheckoutOnly]);
  async function generate() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await service.qr();
      setData(result);
      setQr(result);
      if (result.paid && !roomCheckoutOnly) onPaid();
    } catch (e) {
      setQr(null);
      setError(contractError(e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const currentQr =
    !error &&
    qr?.transferReference &&
    data &&
    data.transferReference === qr.transferReference &&
    qr.outstandingAmount === data.outstandingAmount
      ? qr
      : null;
  if (
    roomCheckoutOnly &&
    !error &&
    (!data ||
      (!data.advanceRent &&
        (!/^\d+(?:\.\d+)?$/.test(data.outstandingAmount) ||
          /^0+(?:\.0+)?$/.test(data.outstandingAmount))))
  )
    return null;
  if (!data && !error) return <ContractLoading compact label="Đang tải thông tin thanh toán…" />;
  const Section = focused ? FlatPaymentSection : HoldingSectionCard;
  const paymentDetails = data && (
    <View style={styles.amountBlock}>
      <HoldingInfoRow label="Tiền cọc yêu cầu" value={formatContractMoney(data.requiredDeposit)} />
      <HoldingInfoRow
        label="Tiền cọc đã thanh toán"
        value={formatContractMoney(data.verifiedDeposit)}
      />
      <HoldingInfoRow
        label="Tiền cọc còn thiếu"
        value={formatContractMoney(data.outstandingDeposit ?? '0')}
      />
      <HoldingInfoRow
        label="Tiền thuê tháng đầu"
        value={formatContractMoney(data.firstMonthRent)}
      />
      {data.advanceRent && <AdvanceRentDetails summary={data.advanceRent} agreement />}
      {Number(data.holdingCredit) > 0 && (
        <HoldingInfoRow
          label="Trong đó có tiền giữ chỗ đã chuyển thành tiền cọc"
          value={formatContractMoney(data.holdingCredit)}
        />
      )}
    </View>
  );
  return (
    <>
      <Section
        title={
          focused
            ? undefined
            : roomCheckoutOnly
              ? 'Thanh toán chung của phòng'
              : 'Thanh toán ban đầu'
        }
      >
        {data &&
          (focused ? (
            <>
              <InitialPaymentSummary data={data} section="status" />
              {!data.paid &&
                data.availability !== 'PaymentProviderDisabled' &&
                data.transferReference && <PaymentStatusCountdown checkedAt={checkedAt} />}
            </>
          ) : (
            <>
              <HoldingStatusBadge
                label={
                  data.paid
                    ? roomCheckoutOnly
                      ? 'Đã chốt yêu cầu thanh toán chung'
                      : 'Đã thanh toán đủ'
                    : 'Chờ thanh toán'
                }
                tone={data.paid ? 'success' : 'warning'}
              />
              {!data.paid &&
                data.availability !== 'PaymentProviderDisabled' &&
                data.transferReference && <PaymentStatusCountdown checkedAt={checkedAt} />}
              {roomCheckoutOnly ? (
                <PaymentDisclosure
                  title="Xem chi tiết thanh toán"
                  summary={
                    data.paid
                      ? undefined
                      : `Còn phải thanh toán: ${formatContractMoney(data.outstandingAmount)}`
                  }
                >
                  {paymentDetails}
                </PaymentDisclosure>
              ) : (
                <>
                  {paymentDetails}
                  <Text style={styles.note}>Tổng số tiền cần thanh toán</Text>
                  <Text selectable style={styles.amount}>
                    {formatContractMoney(data.outstandingAmount)}
                  </Text>
                </>
              )}
              {data.paid ? (
                <Text style={ui.green}>
                  {roomCheckoutOnly
                    ? 'Yêu cầu thanh toán chung đã được chốt. Không cần chuyển thêm theo mã này.'
                    : 'Thanh toán đã được xác nhận. Tiếp tục bước kích hoạt hợp đồng.'}
                </Text>
              ) : null}
            </>
          ))}
        {!!error && <ContractNotice message={error} />}
      </Section>
      {data && !data.paid && (
        <Section title="Thông tin chuyển khoản">
          {focused ? (
            <Text style={styles.note}>
              {data.isDevelopmentDemo ? 'SePay Test' : 'Chuyển khoản ngân hàng'}
            </Text>
          ) : (
            <HoldingStatusBadge
              label={data.isDevelopmentDemo ? 'SePay Test' : 'Chuyển khoản ngân hàng'}
              tone={data.isDevelopmentDemo ? 'warning' : 'neutral'}
            />
          )}
          {data.isDevelopmentDemo && <Text style={styles.note}>Không chuyển tiền thật.</Text>}
          {currentQr && (
            <>
              {currentQr.qrImageDataUri ? (
                <View style={[styles.qrFrame, focused && styles.flatQr]}>
                  <Image
                    accessibilityLabel={
                      roomCheckoutOnly ? 'QR thanh toán chung của phòng' : 'QR thanh toán ban đầu'
                    }
                    source={{ uri: currentQr.qrImageDataUri }}
                    resizeMode="contain"
                    style={styles.qrImage}
                  />
                </View>
              ) : (
                <Text style={styles.note}>
                  Chưa có ảnh QR. Dùng thông tin chuyển khoản bên dưới hoặc tải lại.
                </Text>
              )}
              <HoldingInfoRow label="Ngân hàng (BIN)" value={currentQr.bankIdentifier} />
              <HoldingInfoRow
                label={data.isDevelopmentDemo ? 'Số tài khoản Test' : 'Số tài khoản'}
                value={currentQr.accountNumber}
              />
              <HoldingInfoRow label="Chủ tài khoản" value={currentQr.accountHolder} />
              {!focused && (
                <HoldingInfoRow
                  label="Số tiền chuyển khoản"
                  value={formatContractMoney(currentQr.outstandingAmount)}
                />
              )}
              <View style={focused ? styles.flatReference : styles.transferReference}>
                <Text style={styles.note}>Nội dung chuyển khoản</Text>
                <Text selectable style={styles.referenceValue}>
                  {currentQr.transferReference}
                </Text>
              </View>
              <Text style={styles.note}>
                Chuyển đúng nội dung để hệ thống đối soát. Các tháng thuê bổ sung là tự nguyện; hệ
                thống chỉ ghi nhận các tháng được thanh toán đủ và xử lý phần dư theo quy trình hiện
                tại.
              </Text>
            </>
          )}
          {!data.signingComplete && (
            <Text style={styles.note}>Cần đủ chữ ký hai bên trước khi tạo QR thanh toán.</Text>
          )}
          {data.availability === 'ReceivingAccountUnavailable' && (
            <ContractNotice message="Tài khoản nhận tiền chưa sẵn sàng. Owner cần kiểm tra tài khoản và kết nối SePay." />
          )}
          {data.availability === 'PaymentProviderDisabled' && (
            <ContractNotice message="SePay đang tắt trong môi trường này. Hệ thống chưa thể cấp mã thanh toán hoặc QR." />
          )}
          {qr?.availability === 'PaymentCodeUnavailable' &&
            data.availability === 'PaymentCodeUnavailable' && (
              <ContractNotice message="Chưa cấp được mã đối soát. Hãy thử tạo QR lại trước khi chuyển khoản." />
            )}
          <Button
            mode={currentQr ? 'outlined' : 'contained'}
            loading={busy}
            contentStyle={styles.buttonContent}
            style={styles.button}
            disabled={
              busy ||
              !data.signingComplete ||
              data.availability === 'ReceivingAccountUnavailable' ||
              data.availability === 'PaymentProviderDisabled'
            }
            onPress={() => void generate()}
          >
            {currentQr ? 'Tải lại QR chuyển khoản' : 'Tạo QR thanh toán'}
          </Button>
        </Section>
      )}
      {focused && data && <InitialPaymentSummary data={data} section="details" />}
    </>
  );
}

const styles = StyleSheet.create({
  flatSection: { gap: 10, paddingTop: 12, backgroundColor: '#FFFFFF' },
  sectionTitle: {
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '600',
    color: '#193653',
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    paddingTop: 16,
  },
  flatQr: { backgroundColor: '#FFFFFF', borderRadius: 0, padding: 0 },
  flatReference: { gap: 4, paddingVertical: 8 },
  amountBlock: { gap: 4, paddingVertical: 6 },
  amount: { fontSize: 28, lineHeight: 36, fontWeight: '700', color: '#193653' },
  note: { fontSize: 12, lineHeight: 18, color: '#526581' },
  button: { borderRadius: 10 },
  buttonContent: { minHeight: 44 },
  qrFrame: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: 12,
    backgroundColor: '#F5F7FB',
    borderRadius: 12,
  },
  qrImage: { width: 240, height: 240, maxWidth: '100%' },
  transferReference: { backgroundColor: '#F2F6FB', borderRadius: 10, padding: 12, gap: 4 },
  referenceValue: { fontSize: 14, lineHeight: 21, fontWeight: '700', color: '#193653' },
});
