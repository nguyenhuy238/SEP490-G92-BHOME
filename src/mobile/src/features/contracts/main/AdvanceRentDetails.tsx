import React, { useState } from 'react';
import { Pressable, View } from 'react-native';
import { Icon, Text } from 'react-native-paper';
import { formatContractMoney } from '../../../../../../packages/client-core/src/contracts';
import {
  advanceRentAgreement,
  conversionPaymentRows,
  rentPeriodMetadata,
  rentPeriodTitle,
  type AdvanceRentSummary,
} from '../../../../../../packages/client-core/src/advanceRent';
import {
  ContractPaymentRow,
  RentPeriodList,
  contractPaymentStyles as styles,
} from './ContractPaymentRows';

export function AdvanceRentDetails({
  summary,
  agreement = false,
  compact = false,
}: {
  summary: AdvanceRentSummary;
  agreement?: boolean;
  compact?: boolean;
}) {
  const [calculationOpen, setCalculationOpen] = useState(false);
  const [periodsOpen, setPeriodsOpen] = useState(false);
  const [sharedOpen, setSharedOpen] = useState(false);
  if (compact) {
    const shared = summary.roomPaidPeriods ?? [];
    const unused = shared.filter((p) =>
      ['AVAILABLE', 'UNUSED'].includes(p.status.toUpperCase()),
    ).length;
    const disclosure = (label: string, open: boolean, toggle: () => void) => (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={toggle}
        accessibilityState={{ expanded: open }}
        style={{
          minHeight: 48,
          flexDirection: 'row',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 12,
          paddingVertical: 12,
        }}
      >
        <Text
          style={{ flex: 1, color: '#193653', fontSize: 14, lineHeight: 20, fontWeight: '600' }}
        >
          {label}
        </Text>
        <Icon source={open ? 'chevron-up' : 'chevron-down'} size={20} color="#193653" />
      </Pressable>
    );
    return (
      <View style={{ gap: 10 }}>
        <View style={{ borderTopWidth: 1, borderTopColor: '#E2E8F0' }}>
          {disclosure('Chi tiết tính tiền', calculationOpen, () =>
            setCalculationOpen(!calculationOpen),
          )}
          {calculationOpen && (
            <View style={{ gap: 10, paddingBottom: 12 }}>
              {conversionPaymentRows(summary)
                .slice(2)
                .map(([label, value]) => (
                  <ContractPaymentRow
                    key={label}
                    label={label}
                    value={formatContractMoney(value)}
                  />
                ))}
              {rentPeriodMetadata(summary).map(([label, value]) => (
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
                value={`${summary.requestedPeriods} tháng`}
              />
              <ContractPaymentRow
                label="Số tháng đã thanh toán đủ"
                value={`${summary.paidPeriods} tháng`}
              />
              <ContractPaymentRow
                label="Khoản thanh toán bắt buộc"
                value={formatContractMoney(summary.mandatoryAmount)}
              />
              <ContractPaymentRow
                label="Tiền thuê bổ sung tự nguyện"
                value={formatContractMoney(summary.optionalAmount)}
              />
              {agreement && <Text style={styles.note}>{advanceRentAgreement(summary)}</Text>}
            </View>
          )}
        </View>
        <View style={{ borderTopWidth: 1, borderTopColor: '#E2E8F0' }}>
          {disclosure('Chi tiết tháng tiền thuê của hợp đồng', periodsOpen, () =>
            setPeriodsOpen(!periodsOpen),
          )}
          <Text style={styles.note}>{summary.requestedPeriods} tháng đăng ký</Text>
          {periodsOpen && (
            <RentPeriodList
              periods={summary.periods}
              title="Các tháng của hợp đồng hiện tại"
              showRegistered
            />
          )}
        </View>
        <View style={{ borderTopWidth: 1, borderTopColor: '#E2E8F0' }}>
          {disclosure('Các tháng đã thanh toán chung của phòng', sharedOpen, () =>
            setSharedOpen(!sharedOpen),
          )}
          <Text style={styles.note}>
            {shared.length} tháng đã thanh toán chung
            {unused > 0 ? ` · ${unused} tháng chưa sử dụng` : ''}
          </Text>
          {sharedOpen &&
            (shared.length ? (
              <RentPeriodList periods={shared} title="Tiền thuê trả trước dùng chung" />
            ) : (
              <Text style={styles.note}>Chưa có tháng đã thanh toán chung.</Text>
            ))}
        </View>
      </View>
    );
  }
  return (
    <View style={styles.content}>
      {conversionPaymentRows(summary).map(([label, value]) => (
        <ContractPaymentRow key={label} label={label} value={formatContractMoney(value)} />
      ))}
      {rentPeriodMetadata(summary).map(([label, value]) => (
        <ContractPaymentRow
          key={label}
          label={label}
          value={label === 'Tổng tiền thuê toàn thời hạn' ? formatContractMoney(value) : value}
        />
      ))}
      <ContractPaymentRow label="Số tháng đăng ký" value={`${summary.requestedPeriods} tháng`} />
      <ContractPaymentRow
        label="Số tháng đã thanh toán đủ"
        value={`${summary.paidPeriods} tháng`}
      />
      <ContractPaymentRow
        label="Khoản thanh toán bắt buộc"
        value={formatContractMoney(summary.mandatoryAmount)}
      />
      <ContractPaymentRow
        label="Tiền thuê bổ sung tự nguyện"
        value={formatContractMoney(summary.optionalAmount)}
      />
      <ContractPaymentRow
        label="Tổng thanh toán đăng ký"
        value={formatContractMoney(summary.totalAmount)}
        total
      />
      <RentPeriodList title={rentPeriodTitle(summary)} periods={summary.periods} />
      {!!summary.roomPaidPeriods?.length && (
        <View style={styles.content}>
          <RentPeriodList
            title={
              summary.rentPeriodVersion === 2
                ? 'Các tháng theo chu kỳ phòng đã thanh toán chung'
                : 'Các tháng đã thanh toán chung của phòng'
            }
            periods={summary.roomPaidPeriods}
          />
          <Text style={styles.note}>
            {summary.roomPaidPeriods.length} tháng đã được thanh toán chung
          </Text>
        </View>
      )}
      {agreement && <Text style={styles.note}>{advanceRentAgreement(summary)}</Text>}
    </View>
  );
}
