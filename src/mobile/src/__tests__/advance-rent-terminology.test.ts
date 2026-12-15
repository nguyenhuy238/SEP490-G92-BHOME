import { expect, it } from 'vitest';
import {
  rentPaymentPeriodFieldLabel,
  rentPaymentPeriodOptionLabel,
} from '../../../../packages/client-core/src/advanceRent';

it('uses the approved advance-month label on every contract form', () => {
  for (const summary of [undefined, null, { rentPeriodVersion: 1 }, { rentPeriodVersion: 2 }])
    expect(rentPaymentPeriodFieldLabel(summary)).toBe('Số tháng trả trước');
});
it('keeps actual period units for historical V1 snapshots and monthly units for V2', () => {
  expect(rentPaymentPeriodOptionLabel(3, { rentPeriodVersion: 1 })).toBe('3 kỳ');
  expect(rentPaymentPeriodOptionLabel(3, { rentPeriodVersion: 2 })).toBe('3 tháng');
});
