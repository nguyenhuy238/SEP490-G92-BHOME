import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Typography } from '@mui/material';
import {
  mainInitialPaymentClient,
  isInitialPaymentUnavailable,
} from '../../../../../../../packages/client-core/src/mainInitialPayment';
import {
  contractError,
  type ContractClient,
} from '../../../../../../../packages/client-core/src/contracts';
import { ChartCard } from '../../../../components/common/PortalUI';
import { AdvanceRentOverview } from '../drafts/AdvanceRentOverview';

export function AdvanceRentPanel({ api, contractId }: { api: ContractClient; contractId: string }) {
  const payments = useMemo(
    () => mainInitialPaymentClient(api.transport, contractId),
    [api, contractId],
  );
  const query = useQuery({
    queryKey: ['contract-advance-rent', contractId],
    queryFn: ({ signal }) => payments.status(signal),
    refetchInterval: 30000,
    retry: false,
  });
  return (
    <ChartCard title="Tiền thuê trả trước">
      {query.isPending ? (
        <Typography role="status">Đang tải tiền thuê trả trước…</Typography>
      ) : query.error && !isInitialPaymentUnavailable(query.error) ? (
        <Alert severity="error">
          {contractError(query.error)} <Button onClick={() => void query.refetch()}>Tải lại</Button>
        </Alert>
      ) : query.data?.advanceRent ? (
        <AdvanceRentOverview summary={query.data.advanceRent} finance />
      ) : (
        <Typography color="text.secondary">Chưa có các kỳ tiền thuê trả trước.</Typography>
      )}
    </ChartCard>
  );
}
