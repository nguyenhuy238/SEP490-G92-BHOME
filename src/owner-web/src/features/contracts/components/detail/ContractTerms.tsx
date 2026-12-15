import { Stack, Typography } from '@mui/material';
import { splitAdvanceRentTerms } from '../../../../../../../packages/client-core/src/advanceRentPresentation';
import { formatContractMoney } from '../../../../../../../packages/client-core/src/contracts';
import { ContractPaymentRow, RentPeriodList } from './ContractPaymentRows';

export function ContractTerms({ terms }: { terms: string }) {
  return (
    <Stack spacing={1.5}>
      {splitAdvanceRentTerms(terms).map((block, index) =>
        block.kind === 'text' ? (
          <Typography
            key={index}
            variant="body2"
            sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', lineHeight: 1.7 }}
          >
            {block.text}
          </Typography>
        ) : (
          <Stack key={index} spacing={1}>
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
          </Stack>
        ),
      )}
    </Stack>
  );
}
