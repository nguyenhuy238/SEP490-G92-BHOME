import { useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Collapse,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tab,
  Tabs,
  Typography,
  useTheme,
} from '@mui/material';
import {
  CartesianGrid,
  Legend,
  Bar,
  BarChart,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { FinancialTrendPoint } from '../../../../../packages/client-core/src/finance';
import { displayContractDate } from '../../../../../packages/client-core/src/contracts';
import { managementMoney } from '../finance/managementMoney';

const business = [
  { key: 'revenue', label: 'Doanh thu' },
  { key: 'operatingExpenses', label: 'Chi phí vận hành' },
  { key: 'operatingProfit', label: 'Lợi nhuận vận hành' },
] as const;
const cash = [
  { key: 'actualBusinessCollections', label: 'Tiền kinh doanh thực thu' },
  { key: 'operatingPaymentsConfirmed', label: 'Tiền vận hành đã chi xác nhận' },
] as const;

export function FinancialTrendChart({
  points,
  unavailableReason,
  collapseTable = false,
}: {
  points?: FinancialTrendPoint[] | null;
  unavailableReason?: string | null;
  collapseTable?: boolean;
}) {
  const [mode, setMode] = useState('business');
  const [tableOpen, setTableOpen] = useState(false);
  const theme = useTheme();
  if (unavailableReason)
    return (
      <Alert severity="info">
        {unavailableReason === 'period_too_long'
          ? 'Chọn khoảng không quá 120 tháng để xem xu hướng theo tháng.'
          : 'Máy chủ chưa đủ dữ liệu để dựng xu hướng trong kỳ này.'}
      </Alert>
    );
  if (points == null)
    return (
      <Alert severity="info">
        Máy chủ chưa cung cấp dữ liệu xu hướng theo tháng cho báo cáo này.
      </Alert>
    );
  if (points.length === 0)
    return (
      <Typography color="text.secondary">Chưa có dữ liệu xu hướng trong kỳ đã chọn.</Typography>
    );
  const metrics = mode === 'business' ? business : cash;
  // Only chart geometry uses scaled Numbers. Labels, tooltips and tables preserve server decimals.
  const data = points.map((point) => ({
    name: point.from.slice(5, 7) + '/' + point.from.slice(0, 4),
    exact: point,
    ...Object.fromEntries(
      metrics.map(({ key }) => [key, point[key] == null ? null : Number(point[key]) / 1_000_000]),
    ),
  }));
  const colors = [
    theme.palette.primary.main,
    theme.palette.warning.dark,
    theme.palette.success.main,
  ];
  const amounts = points.flatMap((point) => metrics.map(({ key }) => point[key]));
  const hasUnknown = amounts.some((amount) => amount == null);
  const hasActivity = amounts.some((amount) => amount != null && Number(amount) !== 0);
  const hasLoss = mode === 'business' && points.some((point) => Number(point.operatingProfit) < 0);
  const notes = [
    hasActivity ? 'Triệu đồng' : '',
    points.some((point) => !point.isComplete) ? 'Kỳ chưa trọn tháng: xem chi tiết' : '',
    mode === 'cash' ? 'Không gồm cọc, đầu tư và khoản chi chưa xác nhận' : '',
    hasLoss ? 'Lỗ: cột đỏ dưới mốc 0' : '',
  ].filter(Boolean);
  return (
    <Stack spacing={1.5} sx={{ minWidth: 0 }}>
      {!collapseTable && <Typography variant="h3">Xu hướng theo tháng</Typography>}
      <Tabs
        value={mode}
        onChange={(_, value: string) => setMode(value)}
        variant="scrollable"
        scrollButtons="auto"
        aria-label="Chọn chỉ tiêu xu hướng"
      >
        <Tab value="business" label="Kết quả kinh doanh" />
        <Tab value="cash" label="Thu chi thực tế" />
      </Tabs>
      {!!notes.length && (
        <Typography variant="caption" color="text.secondary">
          {notes.join(' · ')}
        </Typography>
      )}
      {!hasActivity ? (
        <Box
          role="status"
          sx={{ py: 2, px: 1.5, borderRadius: 1, bgcolor: 'action.hover', textAlign: 'center' }}
        >
          <Typography variant="body2" sx={{ fontWeight: 600 }}>
            {hasUnknown ? 'Chưa đủ số liệu xu hướng' : 'Không phát sinh trong kỳ'}
          </Typography>
          {hasUnknown && amounts.some((amount) => amount != null) && (
            <Typography variant="caption" color="text.secondary">
              Các chỉ tiêu đã xác định đều bằng 0 ₫.
            </Typography>
          )}
        </Box>
      ) : (
        <Box
          tabIndex={points.length > 4 ? 0 : undefined}
          aria-label={points.length > 4 ? 'Cuộn để xem các tháng' : undefined}
          sx={{ width: '100%', minWidth: 0, overflowX: 'auto' }}
        >
          <Box
            sx={{
              width: '100%',
              height: { xs: 210, md: 240 },
              minWidth: Math.max(0, points.length * 72),
            }}
            role="img"
            aria-label={
              mode === 'business'
                ? 'Xu hướng doanh thu, chi phí và lợi nhuận theo tháng; số liệu chi tiết trong bảng bên dưới'
                : 'Xu hướng tiền thực thu và thực chi vận hành theo tháng; số liệu chi tiết trong bảng bên dưới'
            }
          >
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={data}
                margin={{ left: 0, right: 12, top: 12, bottom: 8 }}
                barGap={3}
                barCategoryGap="20%"
              >
                <CartesianGrid stroke={theme.palette.divider} vertical={false} />
                <XAxis dataKey="name" tickLine={false} axisLine={false} minTickGap={24} />
                <YAxis
                  width={55}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(value: number) =>
                    value.toLocaleString('vi-VN', { maximumFractionDigits: 1 })
                  }
                />
                <ReferenceLine y={0} stroke={theme.palette.divider} />
                <Tooltip
                  cursor={{ fill: theme.palette.action.hover }}
                  content={({ active, payload }) => {
                    const point = payload?.[0]?.payload?.exact as FinancialTrendPoint | undefined;
                    if (!active || !point) return null;
                    return (
                      <Box
                        sx={{
                          bgcolor: 'background.paper',
                          border: 1,
                          borderColor: 'divider',
                          p: 1.5,
                        }}
                      >
                        <Typography variant="body2">
                          {displayContractDate(point.from)} – {displayContractDate(point.to)}
                        </Typography>
                        {metrics.map(({ key, label }) => (
                          <Typography variant="body2" key={key}>
                            {label}: {managementMoney(point[key])}
                          </Typography>
                        ))}
                      </Box>
                    );
                  }}
                />
                <Legend />
                {metrics.map(({ key, label }, index) => (
                  <Bar
                    key={key}
                    dataKey={key}
                    name={label}
                    fill={colors[index]}
                    maxBarSize={40}
                    isAnimationActive={false}
                  >
                    {data.map((row) => (
                      <Cell
                        key={row.name}
                        fill={
                          key === 'operatingProfit' && Number(row.exact[key]) < 0
                            ? theme.palette.error.main
                            : colors[index]
                        }
                      />
                    ))}
                  </Bar>
                ))}
              </BarChart>
            </ResponsiveContainer>
          </Box>
        </Box>
      )}
      {hasActivity && hasUnknown && (
        <Typography variant="caption" color="text.secondary">
          Có chỉ tiêu chưa xác định · xem số liệu chính xác.
        </Typography>
      )}
      {collapseTable && (
        <Button
          size="small"
          aria-expanded={tableOpen}
          onClick={() => setTableOpen((open) => !open)}
          sx={{ alignSelf: 'flex-start' }}
        >
          {tableOpen ? 'Ẩn số liệu chính xác' : 'Xem số liệu chính xác'}
        </Button>
      )}
      <Collapse in={!collapseTable || tableOpen} unmountOnExit>
        <TableContainer sx={{ maxWidth: '100%', overflowX: 'auto' }}>
          <Table
            size="small"
            aria-label={
              mode === 'business'
                ? 'Số liệu xu hướng kinh doanh chính xác'
                : 'Số liệu xu hướng thu chi chính xác'
            }
          >
            <TableHead>
              <TableRow>
                <TableCell>Kỳ ghi nhận</TableCell>
                {metrics.map(({ key, label }) => (
                  <TableCell key={key} align="right">
                    {label} (đ)
                  </TableCell>
                ))}
              </TableRow>
            </TableHead>
            <TableBody>
              {points.map((point) => (
                <TableRow key={point.from}>
                  <TableCell sx={{ minWidth: 160 }}>
                    {displayContractDate(point.from)} – {displayContractDate(point.to)}
                    {!point.isComplete && (
                      <Typography variant="caption" component="div" color="text.secondary">
                        Kỳ chưa trọn tháng
                      </Typography>
                    )}
                  </TableCell>
                  {metrics.map(({ key }) => (
                    <TableCell
                      key={key}
                      align="right"
                      sx={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}
                    >
                      {managementMoney(point[key])}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      </Collapse>
    </Stack>
  );
}
