import React from 'react';
import { Text } from 'react-native-paper';
import type { AdvanceRentSummary } from '../../../../../../packages/client-core/src/advanceRent';
import { Box, Heading, ui } from '../../../components/WorkspaceKit';
import { RentPeriodList } from './ContractPaymentRows';

export function TenantPrepaidRent({ summary }: { summary?: AdvanceRentSummary | null }) {
  const periods =
    summary?.periods.filter((period) =>
      ['INITIAL', 'AVAILABLE', 'USED', 'UNUSED', 'SHARED'].includes(period.status.toUpperCase()),
    ) ?? [];
  return (
    <Box>
      <Heading title="Tiền thuê đã trả trước" />
      {periods.length ? (
        <RentPeriodList periods={periods} title="Các kỳ đã thanh toán" />
      ) : (
        <Text style={ui.muted}>Chưa có kỳ tiền thuê trả trước đã xác nhận.</Text>
      )}
    </Box>
  );
}
