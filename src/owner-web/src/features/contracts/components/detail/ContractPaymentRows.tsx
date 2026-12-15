import { Box, Stack, Typography } from '@mui/material';
import {
  advanceRentStatus,
  type AdvanceRentPeriod,
} from '../../../../../../../packages/client-core/src/advanceRent';
import { showAdvanceRentStatus } from '../../../../../../../packages/client-core/src/advanceRentPresentation';
import {
  displayContractDate,
  formatContractMoney,
} from '../../../../../../../packages/client-core/src/contracts';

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
    <Box
      sx={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'baseline',
        gap: '4px 16px',
        ...(total && { borderTop: 1, borderColor: 'divider', pt: 1.5 }),
      }}
    >
      <Typography
        variant="body2"
        color={total ? 'text.primary' : 'text.secondary'}
        sx={{ flex: '1 1 160px', fontWeight: total ? 700 : 400 }}
      >
        {label}
      </Typography>
      <Typography
        variant="body2"
        sx={{
          ml: 'auto',
          maxWidth: '100%',
          textAlign: 'right',
          fontWeight: total ? 700 : 600,
          fontVariantNumeric: 'tabular-nums',
        }}
      >
        {value}
      </Typography>
    </Box>
  );
}

export function RentPeriodList({
  periods,
  title = 'Chi tiết các kỳ tiền thuê',
}: {
  periods: AdvanceRentPeriod[];
  title?: string;
}) {
  if (!periods.length) return null;
  return (
    <Stack spacing={0.5} sx={{ pt: 1 }}>
      <Typography variant="subtitle2" component="h4">
        {title}
      </Typography>
      {periods.map((period, index) => (
        <Stack
          key={`${period.startDate}/${period.endDate}`}
          spacing={0.5}
          sx={{ py: 1.25, borderBottom: 1, borderColor: 'divider' }}
        >
          <ContractPaymentRow
            label={`Kỳ ${index + 1}`}
            value={formatContractMoney(period.amount)}
          />
          <Typography
            variant="body2"
            color="text.secondary"
            sx={{ fontVariantNumeric: 'tabular-nums' }}
          >
            {displayContractDate(period.startDate)} – {displayContractDate(period.endDate)}
          </Typography>
          {showAdvanceRentStatus(period.status) && (
            <Typography variant="caption" color="text.secondary">
              {advanceRentStatus(period.status)}
            </Typography>
          )}
        </Stack>
      ))}
    </Stack>
  );
}
