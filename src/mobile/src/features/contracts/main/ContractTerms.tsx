import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Button, Text } from 'react-native-paper';
import { formatContractMoney } from '../../../../../../packages/client-core/src/contracts';
import { splitAdvanceRentTerms } from '../../../../../../packages/client-core/src/advanceRentPresentation';
import {
  ContractPaymentRow,
  RentPeriodList,
  contractPaymentStyles as styles,
} from './ContractPaymentRows';

function ClausePreview({ text }: { text: string }) {
  const [expanded, setExpanded] = React.useState(false);
  const excerpt = Array.from(text.split('\n').slice(0, 4).join('\n')).slice(0, 145).join('');
  const boundary = excerpt.lastIndexOf(' ');
  const summary = boundary > 100 ? excerpt.slice(0, boundary) : excerpt;
  return (
    <View>
      <Text selectable style={styles.terms}>
        {expanded ? text : summary.trimEnd() + '…'}
      </Text>
      <Button
        accessibilityState={{ expanded }}
        icon={expanded ? 'chevron-up' : 'chevron-down'}
        onPress={() => setExpanded((value) => !value)}
        textColor="#1052cf"
        style={preview.toggle}
        contentStyle={preview.touch}
      >
        {expanded ? 'Thu gọn' : 'Xem đầy đủ điều khoản'}
      </Button>
    </View>
  );
}

const preview = StyleSheet.create({
  toggle: { alignSelf: 'flex-start', marginLeft: -10 },
  touch: { minHeight: 44 },
  schedule: { borderTopColor: '#e2e8f0', borderTopWidth: 1, paddingTop: 8 },
});

export function ContractTerms({
  terms,
  collapsible = false,
}: {
  terms: string;
  collapsible?: boolean;
}) {
  return (
    <View style={styles.content}>
      {splitAdvanceRentTerms(terms).map((block, index) =>
        block.kind === 'text' ? (
          collapsible && (block.text.length > 150 || block.text.split('\n').length > 4) ? (
            <ClausePreview key={index} text={block.text} />
          ) : (
            <Text selectable key={index} style={styles.terms}>
              {block.text}
            </Text>
          )
        ) : (
          <View key={index} style={[styles.content, collapsible && preview.schedule]}>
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
