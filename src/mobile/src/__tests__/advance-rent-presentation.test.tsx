// @vitest-environment jsdom
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { AdvanceRentSummary } from '../../../../packages/client-core/src/advanceRent';
import { rentPaymentPeriodOptionLabel } from '../../../../packages/client-core/src/advanceRent';
import { splitAdvanceRentTerms } from '../../../../packages/client-core/src/advanceRentPresentation';

vi.mock('react-native', () => ({
  StyleSheet: { create: (styles: unknown) => styles },
  View: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('react-native-paper', () => ({
  Text: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
}));
import { AdvanceRentDetails } from '../features/contracts/main/AdvanceRentDetails';
import { AdvanceRentText } from '../features/contracts/main/AdvanceRentText';
import { ContractTerms } from '../features/contracts/main/ContractTerms';

afterEach(cleanup);
it('uses server version for V2 month options without renaming historical V1 options', () => {
  expect(rentPaymentPeriodOptionLabel(1, null)).toBe('1 kỳ');
  expect(rentPaymentPeriodOptionLabel(2, { rentPeriodVersion: 1 })).toBe('2 kỳ');
  expect(rentPaymentPeriodOptionLabel(1, { rentPeriodVersion: 2 })).toBe('1 tháng');
  expect(rentPaymentPeriodOptionLabel(2, { rentPeriodVersion: 2 })).toBe('2 tháng');
});
const summary: AdvanceRentSummary = {
  requestedPeriods: 2,
  paidPeriods: 0,
  registrationAllowed: true,
  maxPeriods: 2,
  mandatoryAmount: '4600000',
  optionalAmount: '2300000',
  totalAmount: '6900000',
  receivedAmount: '0',
  unusedAmount: '0',
  status: 'REGISTERED',
  periods: [
    { startDate: '2026-12-03', endDate: '2026-12-31', amount: '2300000', status: 'REGISTERED' },
    { startDate: '2027-01-01', endDate: '2027-01-03', amount: '2300000', status: 'Registered' },
  ],
};
const clause =
  'Thanh toán tiền thuê 2 kỳ: 03/12/2026–31/12/2026: 2300000 VNĐ; 01/01/2027–03/01/2027: 2300000 VNĐ. Khoản bắt buộc: 4600000 VNĐ; trả trước tự nguyện bổ sung: 2300000 VNĐ; tổng: 6900000 VNĐ.';

it.each([AdvanceRentDetails, AdvanceRentText])(
  'shows each period and amount separately without a Registered label',
  (Component) => {
    render(<Component summary={summary} />);
    expect(screen.getByText('Kỳ 1')).toBeTruthy();
    expect(screen.getByText('Kỳ 2')).toBeTruthy();
    expect(screen.getByText('03/12/2026 – 31/12/2026')).toBeTruthy();
    expect(screen.getByText('01/01/2027 – 03/01/2027')).toBeTruthy();
    expect(screen.getByText('Tổng thanh toán đăng ký').parentElement?.textContent).toContain(
      '6.900.000',
    );
    expect(screen.queryByText(/Đã đăng ký/)).toBeNull();
    expect(screen.getAllByText('2.300.000 ₫')).toHaveLength(3);
  },
);

it('retains backend payment states and keeps shared funded periods separate', () => {
  render(
    <AdvanceRentDetails
      summary={{ ...summary, roomPaidPeriods: [{ ...summary.periods[0], status: 'PAID' }] }}
    />,
  );
  expect(screen.getByText('Các kỳ đã thanh toán chung của phòng')).toBeTruthy();
  expect(screen.getByText('1 kỳ đã được thanh toán chung')).toBeTruthy();
  expect(screen.getByText('Đã thanh toán')).toBeTruthy();
  expect(screen.getByText('Số kỳ đã thanh toán đủ').parentElement?.textContent).toContain('0 kỳ');
});

it('renders the saved schedule as rows while preserving all surrounding clauses', () => {
  const terms = 'Điều khoản trước.\n' + clause + ' Điều khoản sau: không thay đổi.';
  render(<ContractTerms terms={terms} />);
  expect(screen.getByText('Thanh toán tiền thuê 2 kỳ')).toBeTruthy();
  expect(screen.getByText('Khoản bắt buộc').parentElement?.textContent).toContain('4.600.000');
  expect(screen.getByText('Tổng thanh toán').parentElement?.textContent).toContain('6.900.000');
  expect(screen.getByText('Điều khoản trước.')).toBeTruthy();
  expect(screen.getByText('Điều khoản sau: không thay đổi.')).toBeTruthy();
  expect(terms).toContain(clause);
});

it.each([
  clause.replace('2 kỳ:', '3 kỳ:'),
  clause.replace('tổng: 6900000 VNĐ.', 'tổng: chưa chốt.'),
  '<b>Điều khoản tự nhập</b> 2300000 VNĐ',
])('leaves unsupported or incomplete terms verbatim', (terms) => {
  expect(splitAdvanceRentTerms(terms)).toEqual([{ kind: 'text', text: terms }]);
});

it('does not invent periods for an empty schedule', () => {
  render(<AdvanceRentDetails summary={{ ...summary, periods: [] }} />);
  expect(screen.queryByText('Kỳ 1')).toBeNull();
  expect(screen.queryByText('Chi tiết các kỳ tiền thuê')).toBeNull();
});

it('renders V2 backend term totals and anniversary labels but keeps historical V1 display', () => {
  const v2: AdvanceRentSummary = {
    ...summary,
    rentPeriodVersion: 2,
    contractMonths: 6,
    totalBaseRent: '13800000',
    monthlyRent: '2300000',
    requiredDeposit: '2300000',
    holdingCredit: '0',
    outstandingDeposit: '2300000',
    initialRent: '2300000',
    periods: [
      { startDate: '2026-12-03', endDate: '2027-01-02', amount: '2300000', status: 'REGISTERED' },
    ],
  };
  const view = render(<AdvanceRentDetails summary={v2} agreement />);
  expect(
    screen.getByText('Các kỳ tiền thuê theo chu kỳ phòng (ngày kết thúc được tính)'),
  ).toBeTruthy();
  expect(screen.getByText('03/12/2026 – 02/01/2027')).toBeTruthy();
  expect(screen.getByText('Tổng tiền thuê toàn thời hạn').parentElement?.textContent).toContain(
    '13.800.000',
  );
  expect(screen.getByText('Thời hạn hợp đồng').parentElement?.textContent).toContain('6 tháng');
  expect(screen.getByText('Đơn giá thuê mỗi kỳ')).toBeTruthy();
  expect(screen.getByText(/không theo ngày đầu tháng/)).toBeTruthy();
  view.rerender(<AdvanceRentDetails summary={{ ...v2, rentPeriodVersion: undefined }} agreement />);
  expect(screen.getByText('Chi tiết các kỳ tiền thuê')).toBeTruthy();
  expect(screen.getByText('Giá thuê tháng')).toBeTruthy();
  expect(screen.queryByText('Tổng tiền thuê toàn thời hạn')).toBeNull();
  expect(screen.queryByText(/không theo ngày đầu tháng/)).toBeNull();
});
