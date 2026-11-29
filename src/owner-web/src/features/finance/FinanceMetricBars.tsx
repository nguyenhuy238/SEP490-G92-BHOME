import { Box, Stack, Tooltip, Typography } from '@mui/material';
import { managementMoney } from './managementMoney';
import { financeBarScale } from './financeBarScale';

export type FinanceMetric = {
  label: string;
  amount: string | null | undefined;
  tone?: 'primary' | 'success' | 'warning' | 'error';
  hint?: string;
};

function chartNumber(amount: FinanceMetric['amount']) {
  return amount == null || !/^-?\d+(?:\.\d+)?$/.test(amount) || !Number.isFinite(Number(amount))
    ? null
    : Number(amount);
}
export function FinanceMetricBars({ items, label }: { items: FinanceMetric[]; label: string }) {
  const values = items.map(({ amount }) => chartNumber(amount));
  const { maximum, signed, ticks, divisor, unit } = financeBarScale(values);
  const known = values.some((v) => v != null);
  const zeroPosition = signed ? 50 : 0;
  const position = (v: number) =>
    maximum ? zeroPosition + (v / maximum) * (signed ? 50 : 100) : 0;
  const columns = { xs: 'minmax(0,1fr)', sm: 'minmax(0, 1fr) minmax(0, 1.3fr)' };
  const axisLabel = (v: number) => {
    const scaled = v / divisor;
    return Math.abs(scaled) >= 10000
      ? scaled.toExponential(1)
      : scaled.toLocaleString('vi-VN', { maximumFractionDigits: 4 });
  };
  return (
    <Stack role="group" aria-label={label} spacing={1} sx={{ minWidth: 0 }}>
      {items.map((item, i) => {
        const v = values[i];
        const color = v != null && v < 0 ? 'error.main' : (item.tone || 'primary') + '.main';
        const amount = managementMoney(item.amount);
        return (
          <Box
            key={i}
            sx={{
              minWidth: 0,
              display: 'grid',
              gridTemplateColumns: columns,
              alignItems: 'center',
              columnGap: 1.5,
              rowGap: 0.5,
            }}
          >
            <Box sx={{ minWidth: 0 }}>
              <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
                {item.label}
              </Typography>
              <Typography
                variant="body1"
                sx={{
                  fontWeight: 750,
                  fontVariantNumeric: 'tabular-nums',
                  overflowWrap: 'anywhere',
                  color: v != null && v !== 0 ? color : 'text.primary',
                }}
              >
                {amount}
              </Typography>
              {item.hint && (
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                  {item.hint}
                </Typography>
              )}
            </Box>
            {v != null ? (
              <Tooltip title={item.label + ': ' + amount} arrow>
                <Box
                  role="img"
                  tabIndex={0}
                  aria-label={item.label + ': ' + amount}
                  data-finance-bar=""
                  sx={{
                    position: 'relative',
                    minWidth: 0,
                    height: 36,
                    borderBottom: 1,
                    borderColor: 'divider',
                    '&:focus-visible': {
                      outline: '2px solid',
                      outlineColor: 'primary.main',
                      outlineOffset: 2,
                    },
                  }}
                >
                  {ticks.map((tick) => (
                    <Box
                      key={tick}
                      aria-hidden="true"
                      sx={{
                        position: 'absolute',
                        left: position(tick) + '%',
                        top: 0,
                        bottom: 0,
                        borderLeft: 1,
                        borderColor: tick === 0 ? 'text.secondary' : 'divider',
                      }}
                    />
                  ))}
                  {v === 0 ? (
                    <Box
                      aria-hidden="true"
                      sx={{
                        position: 'absolute',
                        left: zeroPosition + '%',
                        top: '50%',
                        width: 7,
                        height: 7,
                        transform: 'translate(-50%, -50%)',
                        borderRadius: '50%',
                        border: 2,
                        borderColor: color,
                        bgcolor: 'background.paper',
                      }}
                    />
                  ) : (
                    <Box
                      aria-hidden="true"
                      sx={{
                        position: 'absolute',
                        left: Math.min(zeroPosition, position(v)) + '%',
                        width: Math.abs(position(v) - zeroPosition) + '%',
                        top: 8,
                        bottom: 8,
                        bgcolor: color,
                        borderRadius: 0.5,
                      }}
                    />
                  )}
                </Box>
              </Tooltip>
            ) : (
              <Box
                sx={{ minWidth: 0, height: 36, borderBottom: 1, borderColor: 'divider' }}
                aria-hidden="true"
              />
            )}
          </Box>
        );
      })}
      {known && (
        <Box sx={{ display: 'grid', gridTemplateColumns: columns, columnGap: 1.5 }}>
          <Box sx={{ display: { xs: 'none', sm: 'block' } }} />
          <Box sx={{ minWidth: 0 }}>
            <Box aria-hidden="true" data-finance-axis="" sx={{ position: 'relative', height: 20 }}>
              {ticks.map((v, i) => (
                <Typography
                  key={v}
                  variant="caption"
                  color="text.secondary"
                  sx={{
                    position: 'absolute',
                    left: position(v) + '%',
                    transform:
                      i === 0
                        ? 'none'
                        : i === ticks.length - 1
                          ? 'translateX(-100%)'
                          : 'translateX(-50%)',
                    whiteSpace: 'nowrap',
                    fontSize: { xs: 10, md: 11 },
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  {axisLabel(v)}
                </Typography>
              ))}
            </Box>
            <Typography
              variant="caption"
              color="text.secondary"
              sx={{ display: 'block', textAlign: 'right' }}
            >
              Đơn vị: {unit}
            </Typography>
          </Box>
        </Box>
      )}
      {maximum === 0 && (
        <Typography variant="caption" color="text.secondary">
          {values.some((v) => v == null) || !items.length ? 'Chưa đủ dữ liệu' : 'Không phát sinh'}
        </Typography>
      )}
    </Stack>
  );
}
