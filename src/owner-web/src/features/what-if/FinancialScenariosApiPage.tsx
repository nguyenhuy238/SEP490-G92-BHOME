import { TextField, ValidatedForm } from '../../components/common/ValidatedForm';
import { useEffect, useRef, useState } from 'react';
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Alert,
  Box,
  Button,
  LinearProgress,
  Paper,
  Slider,
  Stack,
  Typography,
} from '@mui/material';
import { ChevronDown } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../../../../packages/client-core/src/auth';
import {
  financeError,
  formatFinanceMoney,
  type ScenarioInput,
  type ScenarioView,
} from '../../../../../packages/client-core/src/finance';
import { ChartCard, PageHeader } from '../../components/common/PortalUI';
import { OptionPicker } from '../../components/common/OptionPicker';
import { MoneyField } from '../../components/common/MoneyField';
import { displayContractDate } from '../../../../../packages/client-core/src/contracts';
import { formatInstant } from '../../../../../packages/client-core/src/localization';
import { useFinanceApi } from '../expenses/useFinanceApi';
import { OwnerTable } from '../../components/common/OwnerWorkspace';
import { downloadFinance } from '../../services/financeExport';
import { financeMonthPeriod } from '../finance/monthPeriods';
import { useFinanceSearch } from '../finance/financeScope';
import { managementMoney } from '../finance/managementMoney';
import { FinanceMetricBars } from '../finance/FinanceMetricBars';

const initial: ScenarioInput = {
  name: '',
  baseline: financeMonthPeriod(-1),
  forecastMonths: 12,
  assumptions: {
    monthlyRent: '',
    occupancyPercent: '',
    collectionPercent: '',
    monthlyUtilityServiceCost: '',
    monthlyStaffCost: '',
    monthlyMaintenanceCost: '',
    monthlyOtherCost: '',
    monthlyServiceRevenue: '',
    additionalInvestment: '0',
    monthlyDepreciation: null,
    operatingPaymentPercent: '',
    costIncreasePercent: '0',
  },
};
export function FinancialScenariosApiPage() {
  const api = useFinanceApi(),
    cache = useQueryClient();
  const { session } = useAuth();
  const actor = session?.userId;
  const initialLocation = useFinanceSearch().get('locationId');
  const [input, setInput] = useState<ScenarioInput>(() => ({
      ...initial,
      baseline: { ...financeMonthPeriod(-1), locationId: initialLocation || undefined },
    })),
    [page, setPage] = useState(1);
  const [baselineOpen, setBaselineOpen] = useState(false);
  const [additionalOpen, setAdditionalOpen] = useState(false);
  const [view, setView] = useState<ScenarioView | null>(null),
    [comparison, setComparison] = useState<ScenarioView | null>(null);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [success, setSuccess] = useState('');
  const key = useRef(crypto.randomUUID()),
    lock = useRef(false);
  const resultRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!view || !resultRef.current) return;
    resultRef.current.focus({ preventScroll: true });
    resultRef.current.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  }, [view]);
  const locations = useQuery({
    queryKey: ['finance-locations', actor],
    queryFn: ({ signal }) => api.locations(signal),
  });
  const saved = useQuery({
    queryKey: ['financial-scenarios', actor, page],
    queryFn: ({ signal }) => api.scenarios(page, signal),
  });
  const defaults = useQuery({
    queryKey: ['scenario-defaults', actor, input.baseline],
    queryFn: ({ signal }) => api.scenarioDefaults(input.baseline, signal),
    enabled: false,
  });
  const defaultsMatch =
    !!defaults.data &&
    defaults.data.baseline.from === input.baseline.from &&
    defaults.data.baseline.to === input.baseline.to &&
    (defaults.data.baseline.locationId ?? null) === (input.baseline.locationId ?? null);
  async function restoreDefaults() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await defaults.refetch();
      if (result.isError || !result.data) throw result.error;
      const { baseline } = result.data;
      const values = {
        monthlyRent: result.data.monthlyRent,
        occupancyPercent: result.data.occupancyPercent,
        collectionPercent: result.data.collectionPercent,
        monthlyUtilityServiceCost: result.data.monthlyUtilityServiceCost,
        monthlyStaffCost: result.data.monthlyStaffCost,
        monthlyMaintenanceCost: result.data.monthlyMaintenanceCost,
        monthlyOtherCost: result.data.monthlyOtherCost,
        monthlyDepreciation: result.data.monthlyDepreciation,
        monthlyServiceRevenue: result.data.monthlyServiceRevenue,
        operatingPaymentPercent: result.data.operatingPaymentPercent,
      };
      change({
        ...input,
        baseline,
        assumptions: {
          ...initial.assumptions,
          ...Object.fromEntries(
            Object.entries(values).map(([field, value]) => [
              field,
              value ?? (field === 'monthlyDepreciation' ? null : ''),
            ]),
          ),
        },
      });
    } catch (e) {
      setError(financeError(e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  function change(value: ScenarioInput) {
    setInput(value);
    setView(null);
    setSuccess('');
    key.current = crypto.randomUUID();
  }
  function resetAssumptions() {
    if (defaultsMatch) {
      void restoreDefaults();
    } else {
      change({ ...input, assumptions: { ...initial.assumptions } });
      setError('');
    }
  }
  async function run(action: 'analyze' | 'save') {
    if (lock.current) return;
    const invalidFields = fields.filter(
      ([field]) =>
        field !== 'monthlyDepreciation' && !/^\d+([.]\d+)?$/.test(input.assumptions[field] ?? ''),
    );
    if (invalidFields.length) {
      setAdditionalOpen(true);
      setError(
        'Kiểm tra các khoản chưa đủ dữ liệu: ' +
          invalidFields.map(([, label]) => label).join(', ') +
          '. Nhập 0 nếu không phát sinh.',
      );
      return;
    }
    lock.current = true;
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      const result =
        action === 'analyze'
          ? await api.analyzeScenario({
              ...input,
              assumptions: {
                ...input.assumptions,
                monthlyDepreciation: input.assumptions.monthlyDepreciation || null,
              },
            })
          : await api.saveScenario(
              {
                ...input,
                assumptions: {
                  ...input.assumptions,
                  monthlyDepreciation: input.assumptions.monthlyDepreciation || null,
                },
              },
              key.current,
            );
      setView(result);
      if (action === 'save') {
        await cache.invalidateQueries({ queryKey: ['financial-scenarios', actor] });
        setSuccess('Đã lưu kịch bản và ảnh chụp dữ liệu nền.');
      }
    } catch (e) {
      setError(financeError(e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function load(id: string, compare = false) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      const result = await api.scenario(id);
      if (compare) setComparison(result);
      else {
        setView(result);
        setInput(result.input);
        key.current = crypto.randomUUID();
      }
    } catch (e) {
      setError(financeError(e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const fields = [
    ['monthlyRent', 'Giá thuê giả định / phòng / tháng (VND)'],
    ['occupancyPercent', 'Tỷ lệ lấp đầy (%)'],
    ['collectionPercent', 'Tỷ lệ thu tiền dự kiến (%)'],
    ['monthlyServiceRevenue', 'Doanh thu dịch vụ mỗi tháng (VND)'],
    ['monthlyUtilityServiceCost', 'Điện nước / dịch vụ mỗi tháng (VND)'],
    ['monthlyStaffCost', 'Chi phí nhân viên mỗi tháng (VND)'],
    ['monthlyMaintenanceCost', 'Bảo trì mỗi tháng (VND)'],
    ['monthlyOtherCost', 'Chi phí khác mỗi tháng (VND)'],
    ['additionalInvestment', 'Đầu tư bổ sung một lần (VND)'],
    ['monthlyDepreciation', 'Khấu hao mỗi tháng (VND, nếu biết)'],
    ['operatingPaymentPercent', 'Tỷ lệ thực chi dự kiến (%)'],
    ['costIncreasePercent', 'Tỷ lệ tăng chi phí (%)'],
  ] as const;
  const mainFields = new Set(['monthlyRent', 'occupancyPercent', 'monthlyStaffCost']);
  const occupancy = input.assumptions.occupancyPercent;
  function assumptionField([field, label]: (typeof fields)[number]) {
    return !field.endsWith('Percent') ? (
      <MoneyField
        key={field}
        required={field !== 'monthlyDepreciation'}
        label={label}
        disabled={busy}
        value={input.assumptions[field] ?? ''}
        maxRawLength={24}
        onValueChange={(raw) =>
          change({ ...input, assumptions: { ...input.assumptions, [field]: raw } })
        }
      />
    ) : (
      <TextField
        key={field}
        required
        label={label}
        disabled={busy}
        value={input.assumptions[field] ?? ''}
        slotProps={{
          htmlInput: { inputMode: 'decimal', pattern: '[0-9]+([.][0-9]+)?', maxLength: 24 },
        }}
        onChange={(e) =>
          change({ ...input, assumptions: { ...input.assumptions, [field]: e.target.value } })
        }
      />
    );
  }
  return (
    <>
      <PageHeader title="Thử kịch bản tài chính" />
      {(busy || locations.isPending || saved.isPending) && <LinearProgress />}
      {(error || locations.error || saved.error) && (
        <Alert
          severity="error"
          action={
            (locations.error || saved.error) && (
              <Button
                onClick={() => {
                  void locations.refetch();
                  void saved.refetch();
                }}
              >
                Thử tải lại
              </Button>
            )
          }
        >
          {error || financeError(locations.error || saved.error)}
        </Alert>
      )}
      {success && <Alert severity="success">{success}</Alert>}
      <Paper variant="outlined" sx={{ p: { xs: 1.5, md: 2.5 }, my: 1.5, minWidth: 0 }}>
        <ValidatedForm
          onSubmit={(e) => {
            e.preventDefault();
            void run('analyze');
          }}
        >
          <Stack spacing={1.5}>
            <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
              1. Chọn dữ liệu nền
            </Typography>
            <Typography variant="caption" color="text.secondary">
              Không thay đổi dữ liệu thật.
            </Typography>
            <Box
              sx={{
                display: 'grid',
                gridTemplateColumns: { xs: '1fr', md: 'repeat(3,minmax(0,1fr))' },
                gap: 1.5,
              }}
            >
              <TextField
                required
                label="Tên kịch bản"
                disabled={busy}
                value={input.name}
                slotProps={{ htmlInput: { maxLength: 150 } }}
                onChange={(e) => change({ ...input, name: e.target.value })}
              />
              <OptionPicker
                label="Cơ sở"
                disabled={busy}
                value={input.baseline.locationId || ''}
                options={locations.data ?? []}
                loading={locations.isPending}
                error={!!locations.error}
                emptyLabel="Toàn chuỗi"
                change={(id) =>
                  change({ ...input, baseline: { ...input.baseline, locationId: id || undefined } })
                }
              />
              <TextField
                required
                type="number"
                label="Số tháng dự báo"
                disabled={busy}
                value={input.forecastMonths}
                slotProps={{ htmlInput: { min: 1, max: 32767, step: 1 } }}
                onChange={(e) => change({ ...input, forecastMonths: Number(e.target.value) })}
              />
            </Box>
            <Accordion
              variant="outlined"
              disableGutters
              expanded={baselineOpen}
              onChange={(_, open) => {
                if (!open && (!input.baseline.from || !input.baseline.to)) return;
                setBaselineOpen(open);
              }}
            >
              <AccordionSummary expandIcon={<ChevronDown size={18} />}>
                <Typography variant="body2" sx={{ fontWeight: 650 }}>
                  Kỳ dữ liệu nền: {displayContractDate(input.baseline.from)} –{' '}
                  {displayContractDate(input.baseline.to)}
                </Typography>
              </AccordionSummary>
              <AccordionDetails>
                <Stack
                  direction={{ xs: 'column', sm: 'row' }}
                  useFlexGap
                  spacing={1}
                  sx={{ flexWrap: 'wrap' }}
                >
                  <TextField
                    required
                    type="date"
                    label="Dữ liệu nền từ ngày"
                    disabled={busy}
                    value={input.baseline.from}
                    slotProps={{ inputLabel: { shrink: true } }}
                    onChange={(e) =>
                      change({ ...input, baseline: { ...input.baseline, from: e.target.value } })
                    }
                  />
                  <TextField
                    required
                    type="date"
                    label="Dữ liệu nền đến ngày"
                    disabled={busy}
                    value={input.baseline.to}
                    slotProps={{
                      inputLabel: { shrink: true },
                      htmlInput: { min: input.baseline.from },
                    }}
                    onChange={(e) =>
                      change({ ...input, baseline: { ...input.baseline, to: e.target.value } })
                    }
                  />
                  <Button
                    size="small"
                    variant="outlined"
                    disabled={busy}
                    onClick={() => {
                      const month = financeMonthPeriod(-1);
                      change({ ...input, baseline: { ...input.baseline, ...month } });
                    }}
                    sx={{
                      alignSelf: 'center',
                      minHeight: { xs: 44, sm: 36 },
                      whiteSpace: 'nowrap',
                      flexShrink: 0,
                    }}
                  >
                    Chọn tháng trước
                  </Button>
                </Stack>
              </AccordionDetails>
            </Accordion>
            <Button
              variant="contained"
              disabled={busy}
              onClick={() => void restoreDefaults()}
              sx={{ alignSelf: 'flex-start' }}
            >
              Lấy số liệu thực tế
            </Button>
            {defaultsMatch && defaults.data && (
              <Box>
                {!!defaults.data.limitations.length && (
                  <Alert severity="warning" sx={{ mb: 1 }}>
                    {defaults.data.limitations.map((item) => (
                      <Typography key={item} variant="body2">
                        {item}
                      </Typography>
                    ))}
                  </Alert>
                )}
                <Accordion variant="outlined" disableGutters>
                  <AccordionSummary expandIcon={<ChevronDown size={18} />}>
                    Nguồn số liệu đang dùng
                  </AccordionSummary>
                  <AccordionDetails>
                    <Typography variant="body2">
                      Dữ liệu nền tải lúc {formatInstant(defaults.data.snapshotAt)}.
                    </Typography>
                    {defaults.data.obligations && (
                      <Typography variant="body2">
                        Nghĩa vụ từ {displayContractDate(defaults.data.obligations.from)} đến{' '}
                        {displayContractDate(defaults.data.obligations.to)}: định kỳ{' '}
                        {managementMoney(defaults.data.obligations.recurringDue)} (
                        {defaults.data.obligations.recurringCount} khoản); lương hợp đồng{' '}
                        {managementMoney(defaults.data.obligations.contractualSalary)} (
                        {defaults.data.obligations.staffCount} nhân viên).
                        {defaults.data.obligations.unresolvedStaffCount > 0 &&
                          ' Cần xác nhận thêm ' +
                            defaults.data.obligations.unresolvedStaffCount +
                            ' nhân viên.'}
                      </Typography>
                    )}
                    {defaults.data.obligations?.rentCoverage && (
                      <Typography variant="body2">
                        Phòng có hợp đồng trong tháng dự báo:{' '}
                        {defaults.data.obligations.rentCoverage.contractedRooms}/
                        {defaults.data.obligations.rentCoverage.rooms}; ngày phòng có hợp đồng:{' '}
                        {defaults.data.obligations.rentCoverage.occupiedRoomDays}/
                        {defaults.data.obligations.rentCoverage.possibleRoomDays}.
                        {defaults.data.obligations.rentCoverage.unresolvedRooms > 0 &&
                          ' Cần xác nhận giá thuê của ' +
                            defaults.data.obligations.rentCoverage.unresolvedRooms +
                            ' phòng.'}
                      </Typography>
                    )}
                  </AccordionDetails>
                </Accordion>
              </Box>
            )}
            <Stack
              direction="row"
              sx={{
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: 1,
              }}
            >
              <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
                2. Giả định
              </Typography>
              <Button size="small" disabled={busy} onClick={resetAssumptions}>
                Đặt lại giả định
              </Button>
            </Stack>
            <Box
              sx={{
                display: 'grid',
                gridTemplateColumns: { xs: '1fr', md: 'repeat(3,minmax(0,1fr))' },
                gap: 1.5,
              }}
            >
              {fields.filter(([field]) => mainFields.has(field)).map(assumptionField)}
            </Box>
            <Box sx={{ bgcolor: 'action.hover', p: 1.5, borderRadius: 1.5 }}>
              <Typography variant="body2" color="text.secondary">
                Điều chỉnh nhanh mức lấp đầy
              </Typography>
              <Slider
                aria-label="Điều chỉnh nhanh mức lấp đầy"
                min={0}
                max={100}
                step={1}
                value={
                  occupancy !== '' && Number.isFinite(Number(occupancy))
                    ? Math.max(0, Math.min(100, Number(occupancy)))
                    : 0
                }
                disabled={busy}
                onChange={(_, value) => {
                  if (typeof value === 'number')
                    change({
                      ...input,
                      assumptions: { ...input.assumptions, occupancyPercent: String(value) },
                    });
                }}
                valueLabelDisplay="auto"
                valueLabelFormat={(value) => value + '%'}
                marks={[
                  { value: 0, label: '0%' },
                  { value: 50, label: '50%' },
                  { value: 100, label: '100%' },
                ]}
              />
              {occupancy === '' && (
                <Typography variant="caption" color="text.secondary">
                  Chưa nhập tỷ lệ.
                </Typography>
              )}
            </Box>
            <Accordion
              variant="outlined"
              disableGutters
              expanded={additionalOpen}
              onChange={(_, open) => setAdditionalOpen(open)}
              slotProps={{ transition: { unmountOnExit: true } }}
            >
              <AccordionSummary expandIcon={<ChevronDown size={18} />}>
                <Typography variant="subtitle2">Các khoản thu, chi khác</Typography>
              </AccordionSummary>
              <AccordionDetails>
                <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
                  Tổng chi phí mỗi tháng trong phạm vi đã chọn.
                </Typography>
                <Box
                  sx={{
                    display: 'grid',
                    gridTemplateColumns: { xs: '1fr', sm: 'repeat(2,minmax(0,1fr))' },
                    gap: 1.5,
                  }}
                >
                  {fields.filter(([field]) => !mainFields.has(field)).map(assumptionField)}
                </Box>
              </AccordionDetails>
            </Accordion>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
              <Button type="submit" variant="contained" disabled={busy}>
                Phân tích
              </Button>
              <Button
                disabled={busy || !view || !!view.id}
                onClick={() => void run('save')}
                variant="outlined"
              >
                Lưu kịch bản
              </Button>
            </Stack>
            <Typography variant="body2" color="text.secondary" aria-live="polite">
              {!view ? 'Phân tích trước khi lưu.' : view.id ? 'Đã lưu.' : 'Chưa lưu kết quả.'}
            </Typography>
          </Stack>
        </ValidatedForm>
      </Paper>
      {view && (
        <Box ref={resultRef} tabIndex={-1} sx={{ mt: 3, scrollMarginTop: 90, outline: 'none' }}>
          <Typography variant="h6" sx={{ mb: 1 }}>
            3. Kết quả dự kiến
          </Typography>
          <Result title={view.input.name} value={view} />
        </Box>
      )}
      {view && (
        <Button
          onClick={() =>
            downloadFinance(
              JSON.stringify({ current: view, comparison }, null, 2),
              'kich-ban-va-du-lieu-nen.json',
              'application/json',
            )
          }
        >
          Tải kịch bản
        </Button>
      )}
      {view && comparison && (
        <>
          <Typography variant="h6">So sánh kịch bản</Typography>
          {JSON.stringify(view.input.baseline) !== JSON.stringify(comparison.input.baseline) && (
            <Alert severity="warning">
              Hai kịch bản dùng phạm vi hoặc kỳ dữ liệu nền khác nhau. Kiểm tra giả định trước khi
              so sánh.
            </Alert>
          )}
          <OwnerTable
            rows={[
              {
                label: 'Lợi nhuận tháng',
                current: view.result.monthlyProfit,
                other: comparison.result.monthlyProfit,
              },
              {
                label: 'Dòng tiền tháng',
                current: view.result.monthlyNetCashFlow,
                other: comparison.result.monthlyNetCashFlow,
              },
              {
                label: 'Vốn còn lại cuối dự báo',
                current: view.result.remainingCapitalAtEnd,
                other: comparison.result.remainingCapitalAtEnd,
              },
            ]}
            id={(r) => r.label}
            columns={[
              { label: 'Chỉ tiêu', render: (r) => r.label },
              {
                label: `Đang xem: ${view.input.name}`,
                render: (r) =>
                  r.current == null ? 'Chưa xác định' : formatFinanceMoney(r.current),
              },
              {
                label: `Đối chiếu: ${comparison.input.name}`,
                render: (r) => (r.other == null ? 'Chưa xác định' : formatFinanceMoney(r.other)),
              },
            ]}
          />
          <ChartCard title="So sánh lợi nhuận tháng">
            <FinanceMetricBars
              label="So sánh lợi nhuận tháng"
              items={[
                {
                  label: 'Đang xem: ' + view.input.name,
                  amount: view.result.monthlyProfit,
                  tone: 'primary',
                },
                {
                  label: 'Đối chiếu: ' + comparison.input.name,
                  amount: comparison.result.monthlyProfit,
                  tone: 'success',
                },
              ]}
            />
          </ChartCard>
        </>
      )}
      {comparison && (
        <Box sx={{ my: 2 }}>
          <Button onClick={() => setComparison(null)}>Bỏ so sánh</Button>
          <Accordion
            variant="outlined"
            disableGutters
            slotProps={{ transition: { unmountOnExit: true } }}
          >
            <AccordionSummary expandIcon={<ChevronDown size={18} />}>
              Chi tiết kịch bản đối chiếu
            </AccordionSummary>
            <AccordionDetails>
              <Result title={`So sánh: ${comparison.input.name}`} value={comparison} />
            </AccordionDetails>
          </Accordion>
        </Box>
      )}
      <Accordion variant="outlined" disableGutters sx={{ mt: 1.5 }}>
        <AccordionSummary expandIcon={<ChevronDown size={18} />}>
          <Typography variant="subtitle1" sx={{ fontWeight: 750 }}>
            Kịch bản đã lưu{saved.data ? ` (${saved.data.length})` : ''}
          </Typography>
        </AccordionSummary>
        <AccordionDetails>
          {!saved.error && !saved.isPending && saved.data?.length === 0 && (
            <Alert
              severity="info"
              action={
                page > 1 ? <Button onClick={() => setPage(1)}>Về trang đầu</Button> : undefined
              }
            >
              {page > 1 ? 'Không có kịch bản ở trang này.' : 'Chưa có kịch bản đã lưu.'}
            </Alert>
          )}
          {!saved.error &&
            saved.data?.map((s) => (
              <Paper key={s.id} variant="outlined" sx={{ p: 1.5, my: 1, minWidth: 0 }}>
                <Stack
                  direction={{ xs: 'column', sm: 'row' }}
                  useFlexGap
                  spacing={1}
                  sx={{ alignItems: { sm: 'center' }, justifyContent: 'space-between' }}
                >
                  <Box sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                    <Typography sx={{ fontWeight: 650 }}>{s.name}</Typography>
                    <Typography variant="caption" color="text.secondary">
                      {s.forecastMonths} tháng
                    </Typography>
                  </Box>
                  <Stack direction="row" useFlexGap spacing={1} sx={{ flexWrap: 'wrap' }}>
                    <Button
                      disabled={busy}
                      aria-label={`Xem ${s.name}`}
                      onClick={() => void load(s.id)}
                    >
                      Xem
                    </Button>
                    <Button
                      disabled={busy || !view}
                      aria-label={`So sánh ${s.name}`}
                      onClick={() => void load(s.id, true)}
                    >
                      So sánh
                    </Button>
                  </Stack>
                </Stack>
              </Paper>
            ))}
          <Stack
            direction="row"
            useFlexGap
            spacing={1}
            sx={{ flexWrap: 'wrap', alignItems: 'center' }}
          >
            <Button disabled={page === 1 || saved.isFetching} onClick={() => setPage((v) => v - 1)}>
              Trang trước
            </Button>
            <Typography>Trang {page}</Typography>
            <Button
              disabled={!saved.data || saved.data.length < 25 || saved.isFetching}
              onClick={() => setPage((v) => v + 1)}
            >
              Trang sau
            </Button>
          </Stack>
        </AccordionDetails>
      </Accordion>
    </>
  );
}
function Result({ title, value }: { title: string; value: ScenarioView }) {
  const r = value.result;
  const warnings: Record<string, string> = {
    outstanding_debt: 'Còn công nợ tại thời điểm lập kịch bản; không mặc định sẽ thu đủ.',
    incomplete_cash_history:
      'Dữ liệu thực thu hoặc thực chi chưa đủ để xác định dòng tiền lịch sử.',
    missing_depreciation: 'Chưa xác định khấu hao dự kiến; lợi nhuận sau khấu hao chưa xác định.',
    higher_operating_cost: 'Chi phí vận hành dự kiến cao hơn bình quân kỳ nền.',
    lower_operating_profit: 'Lợi nhuận vận hành dự kiến thấp hơn bình quân kỳ nền.',
    cash_shortfall_risk:
      'Dòng tiền vận hành không dương hoặc dòng tiền sau đầu tư âm; cần xem lại khả năng tài trợ.',
  };
  const mainFigures = [
    ['Tiền thu dự kiến / tháng', r.monthlyCollections],
    ['Lợi nhuận / tháng', r.monthlyProfit],
    ['Dòng tiền / tháng', r.monthlyNetCashFlow],
  ] as const;
  const otherFigures = [
    ['Doanh thu dự kiến / tháng', r.monthlyRevenue],
    ['OPEX / tháng', r.monthlyOperatingExpenses],
    ['Dòng tiền cả kỳ dự báo', r.forecastNetCashFlow],
    ['Vốn chưa thu hồi cuối dự báo', r.remainingCapitalAtEnd],
    ['Chênh lệch lợi nhuận tháng so với nền', r.monthlyProfitDifference],
    ['Lợi nhuận sau khấu hao / tháng', r.monthlyProfitAfterDepreciation],
    ['Thực chi vận hành dự kiến / tháng', r.monthlyOperatingPayments],
    ['Dòng tiền dự báo sau đầu tư', r.forecastCashAfterInvestment],
  ] as const;
  return (
    <Paper
      variant="outlined"
      sx={{ p: { xs: 1.5, md: 2 }, my: 2, minWidth: 0, overflowWrap: 'anywhere' }}
    >
      <Typography variant="h2" component="h2">
        {title}
      </Typography>
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: { xs: 'minmax(0,1fr)', md: 'repeat(3,minmax(0,1fr))' },
          gap: 1.5,
          my: 1.5,
        }}
      >
        {mainFigures.map(([label, amount]) => (
          <Box
            key={label}
            role="group"
            aria-label={label}
            sx={{
              bgcolor: 'action.hover',
              p: 1.5,
              borderRadius: 1.5,
              fontVariantNumeric: 'tabular-nums',
              overflowWrap: 'anywhere',
              fontWeight: 650,
            }}
          >
            <Typography variant="caption" color="text.secondary">
              {label}
            </Typography>
            <Typography
              variant="h5"
              component="p"
              sx={{
                fontWeight: 700,
                color: amount != null && Number(amount) < 0 ? 'error.dark' : 'text.primary',
              }}
            >
              {managementMoney(amount)}
            </Typography>
          </Box>
        ))}
      </Box>
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: { xs: 'minmax(0,1fr)', lg: 'repeat(2,minmax(0,1fr))' },
          gap: 1.5,
        }}
      >
        <ChartCard title="Kết quả theo tháng">
          <FinanceMetricBars
            label="Doanh thu, chi phí, lợi nhuận dự kiến theo tháng"
            items={[
              { label: 'Doanh thu', amount: r.monthlyRevenue },
              { label: 'Chi phí vận hành', amount: r.monthlyOperatingExpenses, tone: 'warning' },
              { label: 'Lợi nhuận', amount: r.monthlyProfit, tone: 'success' },
            ]}
          />
        </ChartCard>
        <ChartCard
          title="Tác động tài chính"
          subtitle={value.input.forecastMonths + ' tháng dự báo'}
        >
          <FinanceMetricBars
            label="Tác động dự kiến"
            items={[
              { label: 'Chênh lệch LN/tháng', amount: r.monthlyProfitDifference, tone: 'success' },
              { label: 'Dòng tiền cả kỳ', amount: r.forecastNetCashFlow },
              { label: 'Sau đầu tư cả kỳ', amount: r.forecastCashAfterInvestment },
            ]}
          />
          {r.estimatedRemainingMonths != null && !r.unavailableReason && (
            <Typography variant="body2" sx={{ mt: 1 }}>
              Thời gian hoàn vốn còn lại: <strong>{r.estimatedRemainingMonths + ' tháng'}</strong>
            </Typography>
          )}
        </ChartCard>
      </Box>
      {r.unavailableReason && (
        <Alert severity="info">
          {r.unavailableReason === 'investment_basis_required'
            ? 'Thiếu nguyên giá tài sản. Bổ sung giá mua để dự báo hoàn vốn.'
            : 'Chưa đủ dữ liệu ước tính hoàn vốn.'}
        </Alert>
      )}
      {!!r.warnings?.length && (
        <Alert severity="warning" sx={{ mt: 1 }}>
          <Typography variant="subtitle2">Các rủi ro cần xem xét</Typography>
          {Array.from(new Set(r.warnings)).map((code) => (
            <Typography key={code} variant="body2">
              {warnings[code] ?? 'Có cảnh báo từ máy chủ: ' + code}
            </Typography>
          ))}
        </Alert>
      )}
      <Accordion variant="outlined" disableGutters sx={{ mt: 1.5 }}>
        <AccordionSummary expandIcon={<ChevronDown size={18} />}>
          <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
            Xem đầy đủ kết quả và dữ liệu nền
          </Typography>
        </AccordionSummary>
        <AccordionDetails>
          {value.baseline.total && (
            <Stack spacing={0.5} sx={{ mb: 1.5 }}>
              <Typography variant="subtitle2">
                Dữ liệu thực tế trong kỳ nền {displayContractDate(value.input.baseline.from)} –{' '}
                {displayContractDate(value.input.baseline.to)}
              </Typography>
              <Typography>
                Phát hành kỳ nền: {formatFinanceMoney(value.baseline.total.issued)}
              </Typography>
              <Typography>
                {value.baseline.total.management
                  ? 'Thực thu kinh doanh kỳ nền: '
                  : 'Tiền phân bổ xác minh kỳ nền (dữ liệu cũ): '}
                {value.baseline.total.management
                  ? managementMoney(value.baseline.total.management.actualBusinessCollections)
                  : formatFinanceMoney(value.baseline.total.verifiedCollections)}
              </Typography>
              <Typography>
                Lợi nhuận kỳ nền: {formatFinanceMoney(value.baseline.total.operatingProfit)}
              </Typography>
            </Stack>
          )}
          <Stack spacing={0.75}>
            {otherFigures.map(([label, amount]) => (
              <Typography key={label} sx={{ fontVariantNumeric: 'tabular-nums' }}>
                {label}: {managementMoney(amount)}
              </Typography>
            ))}
            <Typography>
              Biên lợi nhuận:{' '}
              {r.monthlyMarginPercent == null ? 'Chưa xác định' : r.monthlyMarginPercent + '%'}
            </Typography>
            <Typography>
              Ước tính số tháng hoàn vốn còn lại: {r.estimatedRemainingMonths ?? 'Chưa xác định'}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              Ảnh chụp dữ liệu nền: {formatInstant(value.baseline.snapshotAt)} · Mô hình{' '}
              {value.calculationVersion}
            </Typography>
          </Stack>
        </AccordionDetails>
      </Accordion>
    </Paper>
  );
}
