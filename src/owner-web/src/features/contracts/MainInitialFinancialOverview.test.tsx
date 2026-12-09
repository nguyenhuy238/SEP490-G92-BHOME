import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MainInitialFinancialOverview } from './components/drafts/MainInitialFinancialOverview';

describe('Main initial financial overview', () => {
  it('shows backend room values and zero additional duty without claiming personal payment', () => {
    render(
      <MainInitialFinancialOverview
        value={{
          kind: 'SharedSatisfied',
          status: 'Được đáp ứng từ nguồn thanh toán chung',
          monthlyRent: '3000000',
          contractDeposit: '3000000',
          sharedCoverage: '6000000',
          holdingCredit: '0',
          outstanding: '0',
          clause: 'Bên thuê không phải thanh toán bổ sung.',
        }}
      />,
    );
    expect(screen.getByText('Được đáp ứng từ nguồn thanh toán chung')).toBeInTheDocument();
    expect(screen.getByText('Giá trị tiền đặt cọc theo hợp đồng')).toBeInTheDocument();
    expect(screen.queryByText('Đã thanh toán')).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });
  it('keeps unknown balances unknown and flags unsaved draft values', () => {
    render(
      <MainInitialFinancialOverview
        stale
        value={{
          kind: 'Legacy',
          status: 'Đối chiếu nguồn hợp đồng cũ',
          monthlyRent: '3000000',
          contractDeposit: '3000000',
          sharedCoverage: null,
          holdingCredit: '0',
          outstanding: null,
          clause: 'Không xác nhận giao dịch.',
        }}
      />,
    );
    expect(screen.getByText('Đối chiếu theo đơn thanh toán liên quan')).toBeInTheDocument();
    expect(screen.getByText(/Lưu lại bản nháp/)).toBeInTheDocument();
    expect(screen.queryByText('Được đáp ứng từ nguồn chung')).not.toBeInTheDocument();
  });
});
