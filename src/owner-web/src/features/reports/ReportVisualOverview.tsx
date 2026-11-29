import { Box, LinearProgress, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';
import type { FinancialReport } from '../../../../../packages/client-core/src/finance';
import { ChartCard } from '../../components/common/PortalUI';
import { managementMoney } from '../finance/managementMoney';
import { FinanceMetricBars } from '../finance/FinanceMetricBars';
import { FinancialTrendChart } from './FinancialTrendChart';

function PercentMeter({
  value,
  label,
  children,
}: {
  value: number | string | null | undefined;
  label: string;
  children?: React.ReactNode;
}) {
  const n = value == null || value === '' ? null : Number(value);
  const valid = n != null && Number.isFinite(n);
  return (
    <Stack spacing={0.5} sx={{ minWidth: 0 }}>
      <Box
        sx={{
          display: 'flex',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          alignItems: 'baseline',
          gap: 1,
        }}
      >
        <Typography variant="body2" sx={{ overflowWrap: 'anywhere', flex: '1 1 120px' }}>
          {label}
        </Typography>
        <Typography variant="body2" sx={{ fontWeight: 750 }}>
          {valid ? n.toLocaleString('vi-VN', { maximumFractionDigits: 2 }) + '%' : 'Chưa xác định'}
        </Typography>
      </Box>
      {children}
      {valid && (
        <LinearProgress
          variant="determinate"
          value={Math.max(0, Math.min(100, n))}
          aria-label={label}
          aria-valuetext={n.toLocaleString('vi-VN', { maximumFractionDigits: 2 }) + '%'}
          sx={{ height: 10, borderRadius: 2, bgcolor: 'action.hover' }}
        />
      )}
    </Stack>
  );
}
const capitalReasons: Record<string, string> = {
  initial_investment_required: 'Chưa có vốn đầu tư để tính tỷ lệ thu hồi.',
  investment_basis_required: 'Chưa đủ nguyên giá tài sản.',
  full_month_baseline_required: 'Cần kỳ gồm các tháng đã kết thúc.',
  positive_cash_flow_required: 'Dòng tiền chưa dương.',
  refund_classification_required: 'Cần phân loại khoản hoàn tiền.',
};

export function ReportVisualOverview({ report }: { report: FinancialReport }) {
  const [metric, setMetric] = useState<'profit' | 'revenue' | 'expense'>('profit');
  const m = report.total.management;
  const capital = m?.cashCapital;
  if (!m) return null;
  const locations = report.locations;
  return (
    <Stack spacing={2}>
      <ChartCard title="Xu hướng kinh doanh">
        <FinancialTrendChart
          points={report.trend}
          unavailableReason={report.trendUnavailableReason}
          collapseTable
        />
      </ChartCard>
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: { xs: 'minmax(0,1fr)', md: 'repeat(2,minmax(0,1fr))' },
          gap: 2,
        }}
      >
        <ChartCard title="Tình hình thu tiền">
          <Stack spacing={1.5}>
            <PercentMeter value={m.collectionRatePercent} label="Tỷ lệ thu tiền" />
            <FinanceMetricBars
              label="Các khoản thu và công nợ"
              items={[
                { label: 'Công nợ hiện tại', amount: m.currentOutstanding, tone: 'warning' },
                { label: 'Nợ quá hạn', amount: m.overdueInvoiceOutstanding, tone: 'error' },
              ]}
            />
            <Typography variant="caption" color="text.secondary">
              Nợ quá hạn thuộc công nợ, không cộng hai khoản.
            </Typography>
          </Stack>
        </ChartCard>
        <ChartCard title="Dòng tiền">
          <Stack spacing={1.5}>
            <FinanceMetricBars
              label="Dòng tiền thực tế"
              items={[
                { label: 'Dòng tiền vận hành', amount: m.operatingCashFlow, tone: 'success' },
                ...(m.netCashAfterInvestment != null
                  ? [
                      {
                        label: 'Dòng tiền sau đầu tư',
                        amount: m.netCashAfterInvestment,
                        tone: 'primary' as const,
                      },
                    ]
                  : []),
              ]}
            />
          </Stack>
        </ChartCard>
        <ChartCard title="Lấp đầy hiện tại">
          <Stack spacing={1.5}>
            <Typography variant="h5" sx={{ fontWeight: 750 }}>
              {report.total.occupiedRooms ?? '—'}/{report.total.totalRooms ?? '—'} phòng
            </Typography>
            <PercentMeter value={m.currentOccupancyPercent} label="Toàn phạm vi" />
            {!!locations.length && (
              <Box sx={{ display: 'grid', gap: 1.25, maxHeight: 280, overflowY: 'auto' }}>
                {locations.map((l) => (
                  <PercentMeter
                    key={l.locationId}
                    value={l.totals.management?.currentOccupancyPercent}
                    label={l.locationName}
                  >
                    <Typography variant="caption" color="text.secondary">
                      {l.totals.occupiedRooms ?? '—'}/{l.totals.totalRooms ?? '—'} phòng
                    </Typography>
                  </PercentMeter>
                ))}
              </Box>
            )}
            {report.historicalOccupancy?.status === 'Complete' && (
              <PercentMeter
                value={report.historicalOccupancy.occupancyRate}
                label="Lấp đầy theo kỳ"
              />
            )}
          </Stack>
        </ChartCard>
        <ChartCard title="Thu hồi vốn">
          <Stack spacing={1.5}>
            <PercentMeter value={capital?.recoveryPercent} label="Tỷ lệ thu hồi vốn" />
            <FinanceMetricBars
              label="Tiến độ thu hồi vốn"
              items={[
                { label: 'Vốn đầu tư', amount: capital?.initialInvestment },
                { label: 'Đã thu hồi', amount: capital?.netRecovery, tone: 'success' },
                { label: 'Vốn còn lại', amount: capital?.remainingCapital, tone: 'warning' },
              ]}
            />
            {capital?.estimatedRemainingMonths != null && !capital.unavailableReason ? (
              <Typography variant="body2">
                Ước tính còn <strong>{capital.estimatedRemainingMonths} tháng</strong>
              </Typography>
            ) : (
              <Typography variant="caption" color="text.secondary">
                {capitalReasons[capital?.unavailableReason ?? ''] ??
                  'Chưa đủ dữ liệu ước tính hoàn vốn.'}
              </Typography>
            )}
          </Stack>
        </ChartCard>
      </Box>
      {!!locations.length && (
        <ChartCard
          title="Hiệu quả từng cơ sở"
          action={
            <TextField
              select
              size="small"
              label="Chỉ tiêu"
              value={metric}
              onChange={(e) => setMetric(e.target.value as typeof metric)}
              sx={{ minWidth: 180, maxWidth: '100%' }}
            >
              <MenuItem value="profit">Lợi nhuận vận hành</MenuItem>
              <MenuItem value="revenue">Doanh thu</MenuItem>
              <MenuItem value="expense">Chi phí vận hành</MenuItem>
            </TextField>
          }
        >
          <Box sx={{ maxHeight: 440, overflowY: 'auto' }}>
            <FinanceMetricBars
              label="So sánh hiệu quả cơ sở"
              items={locations.map((l) => ({
                label: l.locationName,
                amount:
                  metric === 'profit'
                    ? l.totals.operatingProfit
                    : metric === 'revenue'
                      ? l.totals.management?.revenue
                      : l.totals.operatingExpenses,
              }))}
            />
          </Box>
        </ChartCard>
      )}
      {m.operatingUnknownPaymentAmount != null && Number(m.operatingUnknownPaymentAmount) > 0 && (
        <Typography variant="body2" color="warning.dark">
          Chi phí chưa rõ tình trạng chi: {managementMoney(m.operatingUnknownPaymentAmount)}
        </Typography>
      )}
    </Stack>
  );
}
