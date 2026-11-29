import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, expect, it, vi } from 'vitest';
import { FinancialScenariosApiPage } from './FinancialScenariosApiPage';
import { financeMonthPeriod } from '../finance/monthPeriods';
const mock = vi.hoisted(() => ({
  locations: vi.fn(),
  scenarios: vi.fn(),
  scenario: vi.fn(),
  analyzeScenario: vi.fn(),
  saveScenario: vi.fn(),
  scenarioDefaults: vi.fn(),
}));
vi.mock('../expenses/useFinanceApi', () => ({ useFinanceApi: () => mock }));
vi.mock('../../../../../packages/client-core/src/auth', () => ({
  useAuth: () => ({ session: { userId: 'owner' } }),
}));
const input = {
  name: 'Kịch bản tổng hợp',
  baseline: { from: '2026-11-01', to: '2026-11-30' },
  forecastMonths: 12,
  assumptions: {
    monthlyRent: '3000000',
    occupancyPercent: '80',
    collectionPercent: '90',
    monthlyUtilityServiceCost: '0',
    monthlyStaffCost: '0',
    monthlyMaintenanceCost: '0',
    monthlyOtherCost: '0',
    monthlyServiceRevenue: '0',
    additionalInvestment: '0',
    monthlyDepreciation: null,
    operatingPaymentPercent: '100',
    costIncreasePercent: '0',
  },
};
const result = {
  id: null,
  input,
  baseline: { snapshotAt: '2026-11-05T00:00:00Z' },
  result: {
    monthlyRevenue: '2400000',
    monthlyCollections: '2160000',
    monthlyOperatingExpenses: '0',
    monthlyProfit: '2400000',
    monthlyNetCashFlow: '2160000',
    forecastNetCashFlow: '25920000',
    remainingCapitalAtEnd: null,
    estimatedRemainingMonths: null,
    monthlyProfitDifference: '2400000',
    unavailableReason: 'initial_investment_required',
  },
  calculationVersion: 'management-constant-v1',
};
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(window.matchMedia).mockImplementation((query) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
  mock.locations.mockResolvedValue([]);
  mock.scenarios.mockResolvedValue([]);
  mock.analyzeScenario.mockResolvedValue(result);
});
function mount() {
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <FinancialScenariosApiPage />
    </QueryClientProvider>,
  );
}
function openOtherAssumptions() {
  const toggle = screen.getByRole('button', { name: 'Các khoản thu, chi khác' });
  if (toggle.getAttribute('aria-expanded') === 'false') fireEvent.click(toggle);
}
function fill() {
  openOtherAssumptions();
  fireEvent.change(screen.getByLabelText(/Tên kịch bản/), { target: { value: input.name } });
  fireEvent.click(screen.getByRole('button', { name: /Kỳ dữ liệu nền/ }));
  fireEvent.change(screen.getByLabelText(/Dữ liệu nền từ/), {
    target: { value: input.baseline.from },
  });
  fireEvent.change(screen.getByLabelText(/Dữ liệu nền đến/), {
    target: { value: input.baseline.to },
  });
  const labels = [
    /Giá thuê giả định/,
    /Tỷ lệ lấp đầy/,
    /Tỷ lệ thu tiền/,
    /Điện nước/,
    /Chi phí nhân viên/,
    /Bảo trì/,
    /Chi phí khác/,
  ];
  Object.values(input.assumptions)
    .slice(0, 7)
    .forEach((value, index) =>
      fireEvent.change(screen.getByLabelText(labels[index]), { target: { value } }),
    );
  fireEvent.change(screen.getByLabelText(/Doanh thu dịch vụ mỗi tháng/), {
    target: { value: '0' },
  });
  fireEvent.change(screen.getByLabelText(/Đầu tư bổ sung một lần/), { target: { value: '0' } });
  fireEvent.change(screen.getByLabelText(/Tỷ lệ thực chi dự kiến/), { target: { value: '100' } });
  fireEvent.submit(screen.getByRole('button', { name: 'Phân tích' }).closest('form')!);
}
it('starts with three common assumptions and keeps secondary amounts out of the form', () => {
  mount();
  for (const label of [/Giá thuê giả định/, /Tỷ lệ lấp đầy/, /Chi phí nhân viên/])
    expect(screen.getByLabelText(label)).toBeVisible();
  expect(screen.queryByLabelText(/Tỷ lệ thu tiền/)).not.toBeInTheDocument();
  expect(screen.queryByLabelText(/Điện nước/)).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Các khoản thu, chi khác' })).toHaveAttribute(
    'aria-expanded',
    'false',
  );
  expect(mock.analyzeScenario).not.toHaveBeenCalled();
});

it('reveals missing secondary inputs rather than submitting guessed zero costs', async () => {
  mount();
  fireEvent.change(screen.getByLabelText(/Tên kịch bản/), {
    target: { value: 'Kịch bản kiểm tra' },
  });
  fireEvent.change(screen.getByLabelText(/Giá thuê giả định/), { target: { value: '3000000' } });
  fireEvent.change(screen.getByLabelText(/Tỷ lệ lấp đầy/), { target: { value: '80' } });
  fireEvent.change(screen.getByLabelText(/Chi phí nhân viên/), { target: { value: '1000000' } });
  fireEvent.submit(screen.getByRole('button', { name: 'Phân tích' }).closest('form')!);
  expect(await screen.findByText(/Kiểm tra các khoản chưa đủ dữ liệu/)).toBeVisible();
  expect(screen.getByLabelText(/Điện nước/)).toHaveValue('');
  expect(screen.getByRole('button', { name: 'Các khoản thu, chi khác' })).toHaveAttribute(
    'aria-expanded',
    'true',
  );
  expect(mock.analyzeScenario).not.toHaveBeenCalled();
});

it('analyzes server defaults while secondary inputs stay collapsed', async () => {
  const baseline = financeMonthPeriod(-1);
  mock.scenarioDefaults.mockResolvedValue({
    baseline,
    snapshotAt: '2026-11-26T00:00:00Z',
    ...input.assumptions,
    limitations: [],
  });
  mount();
  fireEvent.change(screen.getByLabelText(/Tên kịch bản/), { target: { value: input.name } });
  fireEvent.click(screen.getByRole('button', { name: 'Lấy số liệu thực tế' }));
  await waitFor(() => expect(screen.getByLabelText(/Giá thuê giả định/)).toHaveValue('3.000.000'));
  expect(screen.queryByLabelText(/Điện nước/)).not.toBeInTheDocument();
  fireEvent.submit(screen.getByRole('button', { name: 'Phân tích' }).closest('form')!);
  await waitFor(() => expect(mock.analyzeScenario).toHaveBeenCalledWith({ ...input, baseline }));
});
it('analyzes explicit assumptions and preserves a save key across uncertain errors', async () => {
  mock.saveScenario.mockRejectedValue({ status: 503 });
  mount();
  fill();
  expect(
    within(await screen.findByRole('group', { name: 'Tiền thu dự kiến / tháng' })).getByText(
      '2.160.000 ₫',
    ),
  ).toBeVisible();
  expect(mock.analyzeScenario).toHaveBeenCalledWith(input);
  fireEvent.click(screen.getByRole('button', { name: 'Lưu kịch bản' }));
  await screen.findByText('Không thể tải hoặc lưu dữ liệu tài chính. Vui lòng thử lại.');
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Lưu kịch bản' })).not.toBeDisabled(),
  );
  mock.saveScenario.mockResolvedValue({ ...result, id: 'saved' });
  fireEvent.click(screen.getByRole('button', { name: 'Lưu kịch bản' }));
  await screen.findByText('Đã lưu kịch bản và ảnh chụp dữ liệu nền.');
  expect(mock.saveScenario.mock.calls[0][1]).toBe(mock.saveScenario.mock.calls[1][1]);
  expect(screen.getByRole('button', { name: 'Lưu kịch bản' })).toBeDisabled();
});
it('loads saved snapshots for review and comparison without replaying analysis', async () => {
  mock.scenarios.mockResolvedValue([{ id: 'saved', name: 'Đã lưu', forecastMonths: 12 }]);
  mock.scenario.mockResolvedValue({ ...result, id: 'saved' });
  mount();
  fireEvent.click(await screen.findByRole('button', { name: /Kịch bản đã lưu/ }));
  fireEvent.click(await screen.findByRole('button', { name: 'Xem Đã lưu' }));
  expect(
    within(await screen.findByRole('group', { name: 'Tiền thu dự kiến / tháng' })).getByText(
      '2.160.000 ₫',
    ),
  ).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'So sánh Đã lưu' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Chi tiết kịch bản đối chiếu' }));
  await screen.findByText('So sánh: Kịch bản tổng hợp');
  expect(mock.analyzeScenario).not.toHaveBeenCalled();
  expect(mock.scenario).toHaveBeenCalledTimes(2);
});
it('shows negative forecasts and the full baseline period without recalculating actual records', async () => {
  mock.analyzeScenario.mockResolvedValue({
    ...result,
    baseline: {
      ...result.baseline,
      total: { issued: '1000', verifiedCollections: '900', operatingProfit: '-500' },
    },
    result: {
      ...result.result,
      monthlyProfitDifference: '-999999999999999999',
      monthlyProfit: '-200',
    },
  });
  mount();
  fill();
  expect(
    within(await screen.findByRole('group', { name: 'Lợi nhuận / tháng' })).getByText('-200 ₫'),
  ).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Xem đầy đủ kết quả và dữ liệu nền' }));
  expect(
    screen.getByText('Chênh lệch lợi nhuận tháng so với nền: -999.999.999.999.999.999 ₫'),
  ).toBeInTheDocument();
  expect(screen.getByText('Lợi nhuận kỳ nền: -500 ₫')).toBeInTheDocument();
  expect(
    screen.getByText('Dữ liệu thực tế trong kỳ nền 01/11/2026 – 30/11/2026'),
  ).toBeInTheDocument();
  expect(mock.saveScenario).not.toHaveBeenCalled();
});
it('sets a completed baseline month with one explicit click without analyzing or saving', () => {
  mount();
  fireEvent.click(screen.getByRole('button', { name: /Kỳ dữ liệu nền/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Chọn tháng trước' }));
  const period = financeMonthPeriod(-1);
  expect(screen.getByLabelText(/Dữ liệu nền từ/)).toHaveValue(period.from);
  expect(screen.getByLabelText(/Dữ liệu nền đến/)).toHaveValue(period.to);
  expect(mock.analyzeScenario).not.toHaveBeenCalled();
  expect(mock.saveScenario).not.toHaveBeenCalled();
});
it('teaches the Analyze then Save flow and hides outdated results when assumptions change', async () => {
  mount();
  expect(screen.getByText(/Phân tích trước khi lưu/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Lưu kịch bản' })).toBeDisabled();
  fill();
  await screen.findByText(/Chưa lưu kết quả/);
  expect(screen.getByRole('button', { name: 'Lưu kịch bản' })).not.toBeDisabled();
  fireEvent.change(screen.getByLabelText(/Giá thuê giả định/), { target: { value: '3500000' } });
  expect(screen.queryByText(/Chưa lưu kết quả/)).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Lưu kịch bản' })).toBeDisabled();
  expect(mock.saveScenario).not.toHaveBeenCalled();
});

it('restores server defaults with future obligations without inventing an unresolved salary', async () => {
  const period = financeMonthPeriod(-1);
  mock.scenarioDefaults.mockResolvedValue({
    baseline: period,
    snapshotAt: '2026-11-25T00:00:00Z',
    monthlyRent: '3000000',
    occupancyPercent: '80',
    collectionPercent: '90',
    monthlyUtilityServiceCost: '100000',
    monthlyStaffCost: null,
    monthlyMaintenanceCost: '200000',
    monthlyOtherCost: '300000',
    monthlyDepreciation: null,
    monthlyServiceRevenue: '250000',
    operatingPaymentPercent: '93.33',
    limitations: ['Chưa xác định phân bổ lương'],
    obligations: {
      from: '2026-12-01',
      to: '2026-12-31',
      recurringDue: '300000',
      contractualSalary: null,
      recurringCount: 1,
      staffCount: 1,
      unresolvedStaffCount: 1,
    },
  });
  mount();
  fireEvent.click(screen.getByRole('button', { name: 'Lấy số liệu thực tế' }));
  expect(await screen.findByText(/Cần xác nhận thêm 1 nhân viên/)).toBeInTheDocument();
  expect(screen.getByLabelText(/Chi phí nhân viên/)).toHaveValue('');
  openOtherAssumptions();
  expect(screen.getByLabelText(/Chi phí khác/)).toHaveValue('300.000');
  expect(screen.getByLabelText(/Doanh thu dịch vụ mỗi tháng/)).toHaveValue('250.000');
  expect(screen.getByLabelText(/Tỷ lệ thực chi dự kiến/)).toHaveValue('93.33');
  expect(mock.scenarioDefaults).toHaveBeenCalledWith(
    { ...period, locationId: undefined },
    expect.any(AbortSignal),
  );
  expect(mock.analyzeScenario).not.toHaveBeenCalled();
  expect(mock.saveScenario).not.toHaveBeenCalled();
});

it('resets edited assumptions to the selected server baseline and invalidates the result', async () => {
  const baseline = financeMonthPeriod(-1);
  mock.scenarioDefaults.mockResolvedValue({
    baseline,
    snapshotAt: '2026-11-26T00:00:00Z',
    ...input.assumptions,
    limitations: [],
  });
  mount();
  fireEvent.change(screen.getByLabelText(/Tên kịch bản/), { target: { value: input.name } });
  fireEvent.click(screen.getByRole('button', { name: 'Lấy số liệu thực tế' }));
  await waitFor(() => expect(screen.getByLabelText(/Giá thuê giả định/)).toHaveValue('3.000.000'));
  fireEvent.change(screen.getByLabelText(/Giá thuê giả định/), { target: { value: '3500000' } });
  fireEvent.submit(screen.getByRole('button', { name: 'Phân tích' }).closest('form')!);
  await screen.findByRole('group', { name: 'Lợi nhuận / tháng' });
  fireEvent.click(screen.getByRole('button', { name: 'Đặt lại giả định' }));
  await waitFor(() => expect(screen.getByLabelText(/Giá thuê giả định/)).toHaveValue('3.000.000'));
  expect(screen.queryByRole('group', { name: 'Lợi nhuận / tháng' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Lưu kịch bản' })).toBeDisabled();
});
