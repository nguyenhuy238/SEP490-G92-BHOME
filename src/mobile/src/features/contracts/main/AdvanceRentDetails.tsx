import React from 'react';
import { View } from 'react-native';
import { Text } from 'react-native-paper';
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
}: {
  summary: AdvanceRentSummary;
  agreement?: boolean;
}) {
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
      <ContractPaymentRow label="Số kỳ đăng ký" value={`${summary.requestedPeriods} kỳ`} />
      <ContractPaymentRow label="Số kỳ đã thanh toán đủ" value={`${summary.paidPeriods} kỳ`} />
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
                ? 'Các kỳ theo chu kỳ phòng đã thanh toán chung'
                : 'Các kỳ đã thanh toán chung của phòng'
            }
            periods={summary.roomPaidPeriods}
          />
          <Text style={styles.note}>
            {summary.roomPaidPeriods.length} kỳ đã được thanh toán chung
          </Text>
        </View>
      )}
      {agreement && <Text style={styles.note}>{advanceRentAgreement(summary)}</Text>}
    </View>
  );
}
