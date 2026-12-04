import React, { useEffect, useRef, useState } from 'react';
import { Image, Modal, ScrollView, StyleSheet, View } from 'react-native';
import { IconButton, Text } from 'react-native-paper';
import { formatContractMoney } from '../../../../../../packages/client-core/src/contracts';
import { Action, Pill } from '../../../components/WorkspaceKit';
import { useSettlementPayment } from '../../tenant/billing/useSettlementPayment';
import { colors as c } from '../../../theme/theme';

/** Server-issued settlement payment. No navigation or transfer request until opened. */
export function TenantMoveOutExcessPayment({
  contractId,
  chargeId,
  name,
  onPaid,
}: {
  contractId: string;
  chargeId: string;
  payableAmount: string;
  name?: string;
  onPaid?: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Action onPress={() => setOpen(true)}>
        {name ? `Xem khoản thanh toán · ${name}` : 'Xem khoản thanh toán'}
      </Action>
      {open && (
        <SettlementPaymentModal
          key={`${contractId}:${chargeId}`}
          contractId={contractId}
          chargeId={chargeId}
          onClose={() => setOpen(false)}
          onPaid={onPaid}
        />
      )}
    </>
  );
}

function SettlementPaymentModal({
  contractId,
  chargeId,
  onClose,
  onPaid,
}: {
  contractId: string;
  chargeId: string;
  onClose: () => void;
  onPaid?: () => void;
}) {
  const { data, paid: confirmedPaid, loading, error, retry } = useSettlementPayment(contractId, chargeId);
  const notified = useRef(false);
  useEffect(() => {
    if (confirmedPaid && !notified.current) {
      notified.current = true;
      onPaid?.();
    }
  }, [confirmedPaid, onPaid]);
  const usable = !!data && ['Available', 'InstructionsOnly'].includes(data.availability) &&
    !!data.accountNumber && !!data.transferReference;
  const verified = !!data && !error;
  const status = confirmedPaid ? 'Đã thanh toán' : verified ? 'Chờ thanh toán' : 'Đang xác minh';
  return (
    <Modal transparent visible animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.card} accessibilityViewIsModal>
          <View style={styles.header}>
            <Text style={styles.title}>Thanh toán trả phòng</Text>
            <Pill tone={confirmedPaid ? 'green' : verified ? 'amber' : 'neutral'}>{status}</Pill>
            <IconButton
              icon="close"
              accessibilityLabel="Đóng thanh toán"
              onPress={onClose}
              style={{ margin: 0 }}
            />
          </View>
          <ScrollView style={styles.scroll} contentContainerStyle={styles.body}>
            {confirmedPaid ? (
              <Text style={styles.paid}>
                Đã thanh toán thành công. Không cần chuyển khoản thêm.
              </Text>
            ) : (
              <>
                {verified && data && (
                  <View style={styles.amountBox}>
                    <Text style={styles.label}>Còn phải thanh toán</Text>
                    <Text style={styles.amount}>{formatContractMoney(data.outstandingAmount)}</Text>
                  </View>
                )}
                {usable && data ? (
                  <>
                    {data.isDevelopmentDemo && (
                      <Text style={styles.error}>Dữ liệu thử nghiệm; không chuyển tiền thật.</Text>
                    )}
                    {data.qrImageDataUri?.startsWith('data:image/png;base64,') && (
                      <View style={styles.qrBox}>
                        <Image
                          accessibilityLabel="Mã QR thanh toán trả phòng"
                          source={{ uri: data.qrImageDataUri }}
                          style={styles.qr}
                          resizeMode="contain"
                        />
                      </View>
                    )}
                    <Text style={styles.subtitle}>Thông tin chuyển khoản thủ công</Text>
                    <Info label="Ngân hàng" value={data.bankIdentifier ?? ''} />
                    <Info label="Số tài khoản" value={data.accountNumber ?? ''} />
                    <Info label="Chủ tài khoản" value={data.accountHolder ?? ''} />
                    <Info label="Số tiền" value={formatContractMoney(data.outstandingAmount)} />
                    <Info label="Nội dung chuyển khoản" value={data.transferReference} />
                    <Text style={styles.label}>
                      Chuyển khoản đúng số tiền và nội dung. Trạng thái tự cập nhật khi máy chủ xác
                      nhận.
                    </Text>
                  </>
                ) : error ? (
                  <>
                    <Text style={styles.error}>
                      Chưa xác minh được thông tin thanh toán. Vui lòng thử lại.
                    </Text>
                    <Action
                      secondary
                      onPress={retry}
                    >
                      Thử lại
                    </Action>
                  </>
                ) : loading ? (
                  <Text style={styles.label}>Đang kiểm tra thanh toán…</Text>
                ) : (
                  <>
                    <Text style={styles.label}>
                      Chưa có thông tin chuyển khoản hợp lệ. Vui lòng kiểm tra lại hoặc liên hệ chủ
                      trọ.
                    </Text>
                    <Action
                      secondary
                      onPress={retry}
                    >
                      Kiểm tra lại
                    </Action>
                  </>
                )}
              </>
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.info}>
      <Text style={styles.label}>{label}</Text>
      <Text selectable style={styles.value}>
        {value}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,22,55,0.48)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 12,
  },
  card: {
    width: '100%',
    maxWidth: 440,
    maxHeight: '92%',
    backgroundColor: c.white,
    borderRadius: 16,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingLeft: 14,
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: c.border,
  },
  title: { flex: 1, fontSize: 14, fontWeight: '700', color: c.navy },
  scroll: { flexGrow: 0, flexShrink: 1 },
  body: { padding: 16, gap: 12 },
  amountBox: { alignItems: 'center', gap: 4 },
  amount: { fontSize: 25, fontWeight: '700', color: c.navy },
  qrBox: { alignItems: 'center', backgroundColor: c.white, padding: 8 },
  qr: { width: 210, height: 210, maxWidth: '100%' },
  subtitle: { fontWeight: '700', color: c.navy },
  info: { gap: 3, paddingBottom: 8, borderBottomWidth: 1, borderBottomColor: c.border },
  label: { fontSize: 12, color: c.muted },
  value: { fontSize: 14, fontWeight: '600', color: c.ink },
  paid: { color: c.green, textAlign: 'center', paddingVertical: 16 },
  error: { color: c.red, fontSize: 13 },
});
