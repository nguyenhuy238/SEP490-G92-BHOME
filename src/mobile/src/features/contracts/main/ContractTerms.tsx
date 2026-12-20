import React from 'react';
import { View } from 'react-native';
import { Text } from 'react-native-paper';
import { formatContractMoney } from '../../../../../../packages/client-core/src/contracts';
import { splitAdvanceRentTerms } from '../../../../../../packages/client-core/src/advanceRentPresentation';
import {
  ContractPaymentRow,
  RentPeriodList,
  contractPaymentStyles as styles,
} from './ContractPaymentRows';

export function ContractTerms({
  terms,
  scheduleOnly = false,
}: {
  terms: string;
  scheduleOnly?: boolean;
}) {
  const blocks = splitAdvanceRentTerms(terms).filter(
    (block) => !scheduleOnly || block.kind === 'schedule',
  );
  if (!blocks.length) return null;
  return (
    <View style={styles.content}>
      {blocks.map((block, index) =>
        block.kind === 'text' ? (
          <Text selectable key={index} style={styles.terms}>
            {block.text}
          </Text>
        ) : (
          <View key={index} style={styles.content}>
            <RentPeriodList title={block.heading} periods={block.periods} />
            <ContractPaymentRow
              label="Khoản bắt buộc"
              value={formatContractMoney(block.mandatoryAmount)}
            />
            <ContractPaymentRow
              label="Trả trước tự nguyện bổ sung"
              value={formatContractMoney(block.optionalAmount)}
            />
            <ContractPaymentRow
              label="Tổng thanh toán"
              value={formatContractMoney(block.totalAmount)}
              total
            />
          </View>
        ),
      )}
    </View>
  );
}
