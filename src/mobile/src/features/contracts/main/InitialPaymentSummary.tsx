import React, { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Icon, Text } from 'react-native-paper';
import type { MainInitialPayment } from '../../../../../../packages/client-core/src/mainInitialPayment';
import { formatContractMoney } from '../../../../../../packages/client-core/src/contracts';
import {
  advanceRentAgreement,
  conversionPaymentRows,
  rentPeriodMetadata,
  rentPeriodTitle,
} from '../../../../../../packages/client-core/src/advanceRent';
import { ContractPaymentRow, RentPeriodList } from './ContractPaymentRows';

export function PaymentDisclosure({
  title,
  summary,
  children,
}: {
  title: string;
  summary?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <View style={styles.section}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={title}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        style={styles.disclosure}
      >
        <View style={styles.grow}>
          <Text style={styles.disclosureTitle}>{title}</Text>
          {!!summary && <Text style={styles.note}>{summary}</Text>}
        </View>
        <Icon source={open ? 'chevron-up' : 'chevron-down'} size={20} color="#193653" />
      </Pressable>
      {open && <View style={styles.details}>{children}</View>}
    </View>
  );
}

// Presentation only: paid, remaining balances and funded counts come from the API.
export function InitialPaymentSummary({
  data,
  section = 'all',
}: {
  data: MainInitialPayment;
  section?: 'all' | 'status' | 'details';
}) {
  const plan = data.advanceRent;
  const shared = plan?.roomPaidPeriods ?? [];
  const unused = shared.filter((p) =>
    ['AVAILABLE', 'UNUSED'].includes(p.status.toUpperCase()),
  ).length;
  const partial = Number(data.verifiedDeposit) > 0 || Number(data.verifiedRentAndFees) > 0;
  const rows: [string, string | undefined][] = [
    ['Tiền cọc yêu cầu', data.requiredDeposit],
    ['Tiền cọc đã thanh toán', data.verifiedDeposit],
    ['Tiền cọc còn thiếu', data.outstandingDeposit],
    ['Tiền giữ chỗ chuyển thành tiền cọc', data.holdingCredit],
    ['Tiền thuê tháng đầu', data.firstMonthRent],
    ['Tiền thuê đã xác minh', data.verifiedRentAndFees],
    ['Tiền thuê còn thiếu', data.outstandingRentAndFees],
  ];
  return (
    <View style={styles.body}>
      {section !== 'details' && (
        <>
          <View accessibilityLiveRegion="polite" style={styles.status}>
            <Icon
              source={data.paid ? 'check-circle-outline' : 'clock-outline'}
              size={32}
              color={data.paid ? '#16804A' : '#9A5B0C'}
            />
            <View style={styles.grow}>
              <Text accessibilityRole="header" style={styles.title}>
                {data.paid
                  ? 'Đã thanh toán đủ'
                  : Number(data.outstandingAmount) === 0
                    ? 'Chờ xác nhận thanh toán'
                    : partial
                      ? 'Đã thanh toán một phần'
                      : 'Chờ thanh toán'}
              </Text>
              <Text style={styles.note}>Còn phải thanh toán</Text>
              <Text selectable style={styles.amount}>
                {formatContractMoney(data.outstandingAmount)}
              </Text>
            </View>
          </View>
          {data.paid ? (
            <View style={styles.details}>
              <ContractPaymentRow
                label="Tiền cọc đã xác minh / yêu cầu"
                value={
                  Number(data.verifiedDeposit) === Number(data.requiredDeposit)
                    ? formatContractMoney(data.requiredDeposit)
                    : `${formatContractMoney(data.verifiedDeposit)} / ${formatContractMoney(data.requiredDeposit)}`
                }
              />
              <Text style={styles.note}>
                Thanh toán đã được xác nhận. Tiếp tục bước kích hoạt hợp đồng.
              </Text>
            </View>
          ) : (
            <View style={styles.details}>
              {data.outstandingDeposit != null && Number(data.outstandingDeposit) > 0 && (
                <ContractPaymentRow
                  label="Tiền cọc còn thiếu"
                  value={formatContractMoney(data.outstandingDeposit)}
                />
              )}
              {data.outstandingRentAndFees != null && Number(data.outstandingRentAndFees) > 0 && (
                <ContractPaymentRow
                  label="Tiền thuê còn thiếu"
                  value={formatContractMoney(data.outstandingRentAndFees)}
                />
              )}
            </View>
          )}
        </>
      )}
      {section !== 'status' && (
        <>
          <PaymentDisclosure title="Xem chi tiết thanh toán">
            {rows
              .filter(([, value]) => value != null)
              .map(([label, value]) => (
                <ContractPaymentRow key={label} label={label} value={formatContractMoney(value!)} />
              ))}
            {plan && (
              <>
                {conversionPaymentRows(plan).map(([label, value]) => (
                  <ContractPaymentRow
                    key={label}
                    label={label}
                    value={formatContractMoney(value)}
                  />
                ))}
                {rentPeriodMetadata(plan).map(([label, value]) => (
                  <ContractPaymentRow
                    key={label}
                    label={label}
                    value={
                      label === 'Tổng tiền thuê toàn thời hạn' ? formatContractMoney(value) : value
                    }
                  />
                ))}
                <ContractPaymentRow
                  label="Số tháng đăng ký"
                  value={`${plan.requestedPeriods} tháng`}
                />
                <ContractPaymentRow
                  label="Số tháng đã thanh toán đủ"
                  value={`${plan.paidPeriods} tháng`}
                />
                <ContractPaymentRow
                  label="Khoản thanh toán bắt buộc"
                  value={formatContractMoney(plan.mandatoryAmount)}
                />
                <ContractPaymentRow
                  label="Tiền thuê bổ sung tự nguyện"
                  value={formatContractMoney(plan.optionalAmount)}
                />
                <ContractPaymentRow
                  label="Tổng thanh toán đăng ký"
                  value={formatContractMoney(plan.totalAmount)}
                />
                <ContractPaymentRow
                  label="Tiền trả trước đã nhận"
                  value={formatContractMoney(plan.receivedAmount)}
                />
                <ContractPaymentRow
                  label="Tiền trả trước chưa sử dụng"
                  value={formatContractMoney(plan.unusedAmount)}
                />
              </>
            )}
          </PaymentDisclosure>
          {plan && (
            <>
              <PaymentDisclosure
                title="Tháng tiền thuê của hợp đồng"
                summary={`${plan.paidPeriods}/${plan.requestedPeriods} tháng đã thanh toán`}
              >
                {plan.periods.length ? (
                  <RentPeriodList
                    periods={plan.periods}
                    title={rentPeriodTitle(plan)}
                    showRegistered
                  />
                ) : (
                  <Text style={styles.note}>Chưa có tháng tiền thuê trong yêu cầu này.</Text>
                )}
              </PaymentDisclosure>
              {shared.length > 0 && (
                <PaymentDisclosure
                  title="Tháng đã thanh toán chung của phòng"
                  summary={`${shared.length} tháng đã thanh toán${unused ? ` · ${unused} tháng chưa sử dụng` : ''}`}
                >
                  <RentPeriodList
                    periods={shared}
                    title="Tiền thuê trả trước dùng chung của phòng"
                    showRegistered
                  />
                </PaymentDisclosure>
              )}
              <PaymentDisclosure title="Quy định tiền thuê trả trước">
                <Text style={styles.note}>{advanceRentAgreement(plan)}</Text>
              </PaymentDisclosure>
            </>
          )}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: 12 },
  grow: { flex: 1, minWidth: 0 },
  status: { flexDirection: 'row', gap: 12, alignItems: 'flex-start', paddingVertical: 8 },
  title: { fontSize: 20, lineHeight: 27, fontWeight: '700', color: '#193653' },
  amount: {
    fontSize: 28,
    lineHeight: 36,
    fontWeight: '700',
    color: '#193653',
    fontVariant: ['tabular-nums'],
  },
  note: { fontSize: 14, lineHeight: 21, color: '#526581' },
  section: { borderTopWidth: 1, borderTopColor: '#E2E8F0' },
  disclosure: {
    flexDirection: 'row',
    gap: 12,
    alignItems: 'center',
    minHeight: 48,
    paddingVertical: 10,
  },
  disclosureTitle: { fontSize: 14, lineHeight: 20, fontWeight: '600', color: '#193653' },
  details: { gap: 10, paddingBottom: 8 },
});
