import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import {
  displayContractDate,
  formatContractMoney,
} from '../../../../../../packages/client-core/src/contracts';
import {
  advanceRentStatus,
  type AdvanceRentPeriod,
} from '../../../../../../packages/client-core/src/advanceRent';
import { showAdvanceRentStatus } from '../../../../../../packages/client-core/src/advanceRentPresentation';

export function ContractPaymentRow({
  label,
  value,
  total = false,
}: {
  label: string;
  value: string;
  total?: boolean;
}) {
  return (
    <View style={[styles.row, total && styles.total]}>
      <Text style={[styles.label, total && styles.strong]}>{label}</Text>
      <Text selectable style={[styles.amount, total && styles.strong]}>
        {value}
      </Text>
    </View>
  );
}

export function RentPeriodList({
  periods,
  title = 'Chi tiết các kỳ tiền thuê',
  showRegistered = false,
}: {
  periods: AdvanceRentPeriod[];
  title?: string;
  showRegistered?: boolean;
}) {
  if (!periods.length) return null;
  return (
    <View style={styles.list}>
      <Text accessibilityRole="header" style={styles.heading}>
        {title}
      </Text>
      {periods.map((period, index) => (
        <View key={`${period.startDate}/${period.endDate}`} style={styles.period}>
          <ContractPaymentRow
            label={`Kỳ ${index + 1}`}
            value={formatContractMoney(period.amount)}
          />
          <Text selectable style={styles.date}>
            {displayContractDate(period.startDate)} – {displayContractDate(period.endDate)}
          </Text>
          {(showAdvanceRentStatus(period.status) || (showRegistered && !!period.status)) && (
            <Text style={styles.status}>{advanceRentStatus(period.status)}</Text>
          )}
        </View>
      ))}
    </View>
  );
}

export const contractPaymentStyles = StyleSheet.create({
  content: { gap: 10 },
  note: { fontSize: 13, lineHeight: 20, color: '#526581' },
  terms: { fontSize: 14, lineHeight: 22, color: '#1F2937' },
  heading: { fontSize: 14, lineHeight: 20, fontWeight: '600', color: '#193653' },
});

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    columnGap: 12,
    rowGap: 4,
  },
  label: {
    flexBasis: 140,
    flexGrow: 1,
    flexShrink: 1,
    fontSize: 13,
    lineHeight: 20,
    color: '#526581',
  },
  amount: {
    marginLeft: 'auto',
    maxWidth: '100%',
    textAlign: 'right',
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '600',
    color: '#1F2937',
    fontVariant: ['tabular-nums'],
  },
  strong: { fontWeight: '700', color: '#193653' },
  total: { borderTopWidth: 1, borderTopColor: '#E2E8F0', paddingTop: 12 },
  list: { marginTop: 6 },
  heading: { ...contractPaymentStyles.heading, marginBottom: 4 },
  period: { paddingVertical: 10, gap: 4, borderBottomWidth: 1, borderBottomColor: '#E2E8F0' },
  date: { fontSize: 13, lineHeight: 20, color: '#526581', fontVariant: ['tabular-nums'] },
  status: { fontSize: 12, lineHeight: 18, color: '#526581' },
});
