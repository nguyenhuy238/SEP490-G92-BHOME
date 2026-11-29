import { render, screen, within, fireEvent } from '@testing-library/react';
import { expect, it } from 'vitest';
import type {
  FinancialReport,
  FinanceTotals,
} from '../../../../../packages/client-core/src/finance';
import { ReportVisualOverview } from './ReportVisualOverview';

const total: FinanceTotals = {
  issued: '0',
  approvedAdjustments: '0',
  verifiedCollections: '0',
  operatingExpenses: '100000000',
  operatingProfit: '-9007199254740993',
  outstandingNow: '0',
  initialInvestment: '0',
  netOperatingCashFlow: null,
  totalRooms: 6,
  occupiedRooms: 0,
  management: {
    revenue: '0',
    actualBusinessCollections: '0',
    currentOutstanding: '0',
    overdueInvoiceOutstanding: '0',
    priorPeriodCollections: '0',
    depositReceipts: '0',
    operatingPaymentsConfirmed: null,
    operatingUnpaidConfirmed: '0',
    operatingUnknownPaymentAmount: '0',
    operatingCashFlow: null,
    operatingMarginPercent: null,
    depreciation: null,
    profitAfterDepreciation: null,
    investmentPaymentsConfirmed: null,
    netCashAfterInvestment: null,
    collectionRatePercent: null,
    expenseCategories: [],
    currentOccupancyPercent: '0',
    cashCapital: {
      initialInvestment: '0',
      netRecovery: null,
      remainingCapital: null,
      recoveryPercent: null,
      estimatedRemainingMonths: null,
      unavailableReason: 'initial_investment_required',
    },
  },
};
const report: FinancialReport = {
  filter: { from: '2026-10-01', to: '2026-10-31' },
  snapshotAt: '2026-11-01T00:00:00Z',
  total,
  capital: total.management!.cashCapital!,
  hasUnclassifiedRefunds: false,
  locations: [{ locationId: 'a', locationName: 'Cơ sở kiểm thử tên rất dài', totals: total }],
  trend: [],
};
it('renders exact values with no invented rates or capital forecast', () => {
  render(<ReportVisualOverview report={report} />);
  const cash = screen.getByRole('group', { name: 'Dòng tiền thực tế' });
  expect(within(cash).getByText('Chưa xác định')).toBeVisible();
  expect(screen.queryByRole('progressbar', { name: 'Tỷ lệ thu tiền' })).not.toBeInTheDocument();
  expect(screen.queryByRole('progressbar', { name: 'Tỷ lệ thu hồi vốn' })).not.toBeInTheDocument();
  expect(screen.getByRole('progressbar', { name: 'Toàn phạm vi' })).toHaveAttribute(
    'aria-valuenow',
    '0',
  );
  expect(screen.getByText('Chưa có vốn đầu tư để tính tỷ lệ thu hồi.')).toBeVisible();
  expect(screen.queryByText('Dòng tiền sau đầu tư')).not.toBeInTheDocument();
  expect(screen.queryByText(/Ước tính còn/)).not.toBeInTheDocument();
  const locations = screen.getByRole('group', { name: 'So sánh hiệu quả cơ sở' });
  expect(within(locations).getByText('Cơ sở kiểm thử tên rất dài')).toBeVisible();
  expect(within(locations).getByText('-9.007.199.254.740.993 ₫')).toBeVisible();
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Chỉ tiêu' }));
  fireEvent.click(screen.getByRole('option', { name: 'Doanh thu' }));
  expect(within(locations).getByText('0 ₫')).toBeVisible();
  expect(within(locations).getByText('Không phát sinh')).toBeVisible();
});
