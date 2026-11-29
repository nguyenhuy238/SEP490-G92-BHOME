import { Alert, Box, Paper, Stack, Typography } from '@mui/material';
import type {
  FinanceTotals,
  FinancialReport,
} from '../../../../../packages/client-core/src/finance';
import { managementMoney } from '../finance/managementMoney';
import { FinanceMetricBars } from '../finance/FinanceMetricBars';
import { compareDecimal } from '../finance/compareDecimal';

type Amount = string | null | undefined;
type Metric = {
  label: string;
  amount: Amount;
  hint?: string;
  tone?: 'success.main' | 'warning.dark' | 'error.main';
};
function sign(amount: Amount) {
  return amount == null ? null : compareDecimal(amount, '0');
}
function comparisonHint(row: NonNullable<FinancialReport['comparison']>['revenue']) {
  const direction = sign(row.change);
  return direction === 0
    ? 'Không đổi so với kỳ trước'
    : direction == null
      ? undefined
      : (direction > 0 ? 'Tăng ' : 'Giảm ') +
        managementMoney(row.change.replace(/^-/, '')) +
        ' so với kỳ trước';
}
function MetricGroup({ title, items }: { title: string; items: Metric[] }) {
  return (
    <Paper
      component="section"
      variant="outlined"
      aria-label={title}
      sx={{ minWidth: 0, p: { xs: 1.5, md: 2 } }}
    >
      <Typography variant="subtitle1" sx={{ fontWeight: 700, mb: 1.5 }}>
        {title}
      </Typography>
      <FinanceMetricBars
        label={title + ' (VND)'}
        items={items.map((item) => ({
          ...item,
          tone:
            item.tone === 'success.main'
              ? 'success'
              : item.tone === 'warning.dark'
                ? 'warning'
                : item.tone === 'error.main'
                  ? 'error'
                  : 'primary',
        }))}
      />
    </Paper>
  );
}
export function BusinessFinanceOverview({
  totals,
  comparison,
}: {
  totals: FinanceTotals;
  comparison?: FinancialReport['comparison'];
}) {
  const value = totals.management;
  if (!value) return null;
  return (
    <Stack component="section" aria-label="Tóm tắt kinh doanh" spacing={1.5}>
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: { xs: 'minmax(0,1fr)', md: 'repeat(2,minmax(0,1fr))' },
          gap: 1.5,
        }}
      >
        <MetricGroup
          title="Kết quả kinh doanh"
          items={[
            { label: 'Doanh thu', amount: value.revenue, hint: 'Không gồm tiền cọc' },
            {
              label: 'Chi phí vận hành',
              amount: totals.operatingExpenses,
              hint: comparison ? comparisonHint(comparison.operatingExpenses) : undefined,
              tone: 'warning.dark',
            },
            {
              label: 'Lợi nhuận vận hành',
              amount: totals.operatingProfit,
              hint: 'Trước khấu hao',
              tone:
                sign(totals.operatingProfit) === -1
                  ? 'error.main'
                  : sign(totals.operatingProfit) === 1
                    ? 'success.main'
                    : undefined,
            },
          ]}
        />
        <MetricGroup
          title="Thu chi & công nợ"
          items={[
            {
              label: 'Thực thu kinh doanh',
              amount: value.actualBusinessCollections,
              tone:
                sign(value.actualBusinessCollections) === 1
                  ? 'success.main'
                  : sign(value.actualBusinessCollections) === -1
                    ? 'error.main'
                    : undefined,
            },
            {
              label: 'Đã chi vận hành',
              amount: value.operatingPaymentsConfirmed,
              tone: 'warning.dark',
            },
            {
              label: 'Còn phải thu',
              amount: value.currentOutstanding,
              tone: sign(value.currentOutstanding) === 1 ? 'warning.dark' : undefined,
            },
          ]}
        />
      </Box>
      {value.cashFlowUnavailableReason && (
        <Alert severity="warning">
          {value.cashFlowUnavailableReason === 'refund_classification_required'
            ? 'Dòng tiền chưa xác định: còn khoản hoàn tiền cần phân loại.'
            : value.cashFlowUnavailableReason === 'expense_payment_history_required'
              ? 'Dòng tiền chưa xác định: thiếu lịch sử xác nhận chi tiền.'
              : 'Chưa đủ dữ liệu xác định dòng tiền.'}
        </Alert>
      )}
    </Stack>
  );
}
