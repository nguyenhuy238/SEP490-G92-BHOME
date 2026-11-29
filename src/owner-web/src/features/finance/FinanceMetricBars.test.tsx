import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { FinanceMetricBars } from './FinanceMetricBars';
import { financeBarScale } from './financeBarScale';

it('uses a common zero-based axis and symmetric scale for signed values', () => {
  expect(financeBarScale([96_000_000, 0, null])).toMatchObject({
    maximum: 100_000_000,
    signed: false,
    ticks: [0, 25_000_000, 50_000_000, 75_000_000, 100_000_000],
    unit: 'triệu đồng',
  });
  expect(financeBarScale([-12_000, 4_000])).toMatchObject({
    maximum: 20_000,
    signed: true,
    ticks: [-20_000, -10_000, 0, 10_000, 20_000],
    unit: 'nghìn đồng',
  });
  expect(financeBarScale([null, 0])).toMatchObject({ maximum: 0, ticks: [0] });
});
it('exposes exact amounts and keyboard chart targets, without plotting unknown amounts', () => {
  const { container } = render(
    <FinanceMetricBars
      label="Kiểm thử"
      items={[
        { label: 'Lỗ', amount: '-9007199254740993' },
        { label: 'Không phát sinh', amount: '0' },
        { label: 'Chưa đủ số liệu', amount: null },
      ]}
    />,
  );
  expect(screen.getByRole('img', { name: 'Lỗ: -9.007.199.254.740.993 ₫' })).toHaveAttribute(
    'tabindex',
    '0',
  );
  expect(screen.getByRole('img', { name: 'Không phát sinh: 0 ₫' })).toBeVisible();
  expect(screen.getByText('Chưa xác định')).toBeVisible();
  expect(container.querySelectorAll('[data-finance-bar]')).toHaveLength(2);
  expect(container.querySelector('[data-finance-axis]')).toBeInTheDocument();
});
