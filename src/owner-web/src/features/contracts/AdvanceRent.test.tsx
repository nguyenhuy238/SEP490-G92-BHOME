import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { MainDraftDetailPanel } from './components/drafts/MainDraftDetailPanel';
import type { MainDraftView } from '../../../../../packages/client-core/src/mainDrafts';
import type { AdvanceRentSummary } from '../../../../../packages/client-core/src/advanceRent';
import { AdvanceRentOverview } from './components/drafts/AdvanceRentOverview';
import { ContractTerms } from './components/detail/ContractTerms';
import { ContractActionDialog } from './components/detail/ContractActionDialog';
import {
  mutationKeys,
  type ContractClient,
  type ContractView,
} from '../../../../../packages/client-core/src/contracts';

const api = vi.hoisted(() => ({ get: vi.fn(), prepare: vi.fn(), save: vi.fn() }));
vi.mock('./hooks/useContractsApi', () => ({ useMainDraftApi: () => api }));
vi.mock('./components/drafts/MainDraftReleasePanel', () => ({ MainDraftReleasePanel: () => null }));

const summary: AdvanceRentSummary = {
  requestedPeriods: 1,
  paidPeriods: 0,
  registrationAllowed: true,
  maxPeriods: 3,
  mandatoryAmount: '6000000',
  optionalAmount: '0',
  totalAmount: '6000000',
  receivedAmount: '0',
  unusedAmount: '0',
  status: 'Registered',
  periods: [],
};
const draft: MainDraftView = {
  id: 'draft',
  status: 'Draft',
  version: 7,
  input: {
    roomId: 'room',
    representativeResidentId: 'resident',
    residentIds: ['resident'],
    startDate: '2026-11-01',
    endDate: '2027-01-31',
    notes: '',
    tenantPhone: '0900000001',
    tenantPlaceOfIssue: 'Nơi cấp kiểm thử',
    expectedVersion: 6,
  },
  preparation: {
    roomId: 'room',
    locationId: 'location',
    locationName: 'Cơ sở kiểm thử',
    roomNumber: '101',
    address: 'Địa chỉ kiểm thử',
    effectiveOn: '2026-11-01',
    residents: [],
    charges: [],
    securityDeposit: '3000000',
    paymentTerms: 'Chuyển khoản',
    ownerName: 'Owner thử',
    blockers: [],
    advanceRent: summary,
  },
};

it('separates amounts from period dates and hides only the Registered status', () => {
  render(
    <AdvanceRentOverview
      summary={{
        ...summary,
        periods: [
          {
            startDate: '2026-12-03',
            endDate: '2026-12-31',
            amount: '2300000',
            status: 'REGISTERED',
          },
          { startDate: '2027-01-01', endDate: '2027-01-03', amount: '2300000', status: 'PAID' },
        ],
      }}
      finance
    />,
  );
  expect(screen.getByText('Kỳ 1')).toBeVisible();
  expect(screen.getByText('03/12/2026 – 31/12/2026')).toBeVisible();
  expect(screen.getAllByText('2.300.000 ₫')).toHaveLength(2);
  expect(screen.queryByText('Đã đăng ký')).toBeNull();
  expect(screen.getByText('Đã thanh toán')).toBeVisible();
});

it('formats the saved payment clause without replacing surrounding contract terms', () => {
  render(
    <ContractTerms
      terms={
        'Điều khoản trước.\nThanh toán tiền thuê 1 kỳ: 03/12/2026–31/12/2026: 2300000 VNĐ. Khoản bắt buộc: 4600000 VNĐ; trả trước tự nguyện bổ sung: 0 VNĐ; tổng: 4600000 VNĐ. Điều khoản sau.'
      }
    />,
  );
  expect(screen.getByText('Thanh toán tiền thuê 1 kỳ')).toBeVisible();
  expect(screen.getByText('2.300.000 ₫')).toBeVisible();
  expect(screen.getByText('Điều khoản trước.')).toBeVisible();
  expect(screen.getByText('Điều khoản sau.')).toBeVisible();
});

beforeEach(() => {
  vi.resetAllMocks();
  api.get.mockResolvedValue(draft);
  api.prepare.mockImplementation(async (input: { rentPaymentPeriods: number }) => ({
    ...draft.preparation,
    advanceRent:
      input.rentPaymentPeriods === 3
        ? { ...summary, requestedPeriods: 3, optionalAmount: '6000000', totalAmount: '12000000' }
        : summary,
  }));
  api.save.mockImplementation(async (_id: string, input: MainDraftView['input']) => ({
    ...draft,
    version: 8,
    input,
  }));
});

it('defaults to one period and submits the selected number with the current draft version', async () => {
  render(<MainDraftDetailPanel id="draft" onChanged={vi.fn()} />);
  const select = await screen.findByRole('combobox', { name: 'Số kỳ tiền thuê thanh toán' });
  await waitFor(() => expect(select).not.toHaveAttribute('aria-disabled', 'true'));
  expect(select).toHaveTextContent('1 kỳ');
  fireEvent.mouseDown(select);
  expect(screen.queryByRole('option', { name: '4 kỳ' })).toBeNull();
  fireEvent.click(screen.getByRole('option', { name: '3 kỳ' }));
  await waitFor(() =>
    expect(api.prepare).toHaveBeenLastCalledWith(
      expect.objectContaining({
        contractId: 'draft',
        startDate: '2026-11-01',
        endDate: '2027-01-31',
        rentPaymentPeriods: 3,
      }),
      expect.any(AbortSignal),
    ),
  );
  await screen.findByText('12.000.000 ₫');
  expect(screen.getByText(/Các kỳ bổ sung là tự nguyện/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Lưu nháp' }));
  await waitFor(() =>
    expect(api.save).toHaveBeenCalledWith(
      'draft',
      expect.objectContaining({ rentPaymentPeriods: 3, expectedVersion: 7 }),
      expect.any(String),
    ),
  );
});

it('shows the actual shared paid dates before signing while preventing another advance batch', async () => {
  api.prepare.mockResolvedValue({
    ...draft.preparation,
    advanceRent: {
      ...summary,
      registrationAllowed: false,
      maxPeriods: 1,
      roomPaidPeriods: [
        { startDate: '2026-11-01', endDate: '2026-11-30', amount: '3000000', status: 'INITIAL' },
        { startDate: '2026-12-01', endDate: '2026-12-31', amount: '3000000', status: 'AVAILABLE' },
      ],
    },
  });
  render(<MainDraftDetailPanel id="draft" onChanged={vi.fn()} />);
  await waitFor(() =>
    expect(screen.getByRole('combobox', { name: 'Số kỳ tiền thuê thanh toán' })).toHaveAttribute(
      'aria-disabled',
      'true',
    ),
  );
  await screen.findByText('Các kỳ đã thanh toán chung của phòng');
  expect(screen.getByText('2 kỳ đã được thanh toán chung')).toBeVisible();
  expect(screen.getByText('01/12/2026 – 31/12/2026')).toBeVisible();
  expect(screen.getByText('Số kỳ đăng ký / đã thanh toán đủ').parentElement).toHaveTextContent(
    '1 / 0 kỳ',
  );
  expect(screen.getByText('Khoản thanh toán bắt buộc').parentElement).toHaveTextContent(
    '6.000.000',
  );
  expect(api.save).not.toHaveBeenCalled();
});
it('retains positive and reversed allocation history for the Owner', () => {
  render(
    <AdvanceRentOverview
      summary={{
        ...summary,
        sourcePaymentId: 'source-receipt',
        allocations: [
          {
            invoiceId: 'invoice',
            amount: '3000000',
            periodStart: '2026-12-01',
            periodEnd: '2026-12-31',
          },
          {
            invoiceId: 'invoice',
            amount: '-3000000',
            periodStart: '2026-12-01',
            periodEnd: '2026-12-31',
          },
        ],
      }}
      finance
    />,
  );
  expect(screen.getByText('Giao dịch nguồn: source-receipt')).toBeVisible();
  expect(screen.getByText(/Đảo phân bổ: −3.000.000/)).toBeVisible();
  expect(screen.getAllByRole('link', { name: 'Hóa đơn invoice' })).toHaveLength(2);
});
it('registers extra rent periods during Holding conversion using a quote with verified Holding credit', async () => {
  const transport = vi.fn().mockImplementation(async (path: string) => ({
    ...draft.preparation,
    advanceRent: {
      ...summary,
      requestedPeriods: Number(
        new URL(path, 'https://example.invalid').searchParams.get('rentPaymentPeriods') ?? 1,
      ),
      mandatoryAmount: '3000000',
      monthlyRent: '3000000',
      requiredDeposit: '3000000',
      holdingCredit: '500000',
      outstandingDeposit: '2500000',
      initialRent: '3000000',
    },
  }));
  const mutate = vi.fn().mockResolvedValue({ id: 'main' });
  render(
    <ContractActionDialog
      api={{ transport, mutate } as unknown as ContractClient}
      contract={
        {
          id: 'holding',
          kind: 'Holding',
          roomId: 'room',
          residentIds: ['resident'],
          representativeResidentId: 'resident',
          startDate: '2026-11-01',
          endDate: '2027-01-31',
        } as ContractView
      }
      action={{
        operation: 'holding-conversion',
        label: 'Chuyển sang MAIN',
        fields: [
          { name: 'startDate', label: 'Ngày bắt đầu thuê', type: 'date' },
          { name: 'endDate', label: 'Ngày kết thúc thuê', type: 'date' },
        ],
        warning: '',
      }}
      keys={mutationKeys(() => 'key')}
      actorId="owner"
      onClose={vi.fn()}
      onSuccess={vi.fn()}
    />,
  );
  fireEvent.change(screen.getByLabelText('Ngày bắt đầu thuê'), { target: { value: '2026-12-10' } });
  fireEvent.change(screen.getByLabelText('Ngày kết thúc thuê'), {
    target: { value: '2027-06-10' },
  });
  const choice = screen.getByRole('combobox', { name: 'Số kỳ tiền thuê thanh toán' });
  await waitFor(() => expect(choice).not.toHaveAttribute('aria-disabled', 'true'));
  expect(transport.mock.calls[0][0]).toContain('contractId=holding');
  expect(transport.mock.calls[0][0]).toContain('effectiveOn=2026-12-10');
  expect(transport.mock.calls[0][0]).toContain('endDate=2027-06-10');
  expect(screen.getByText('Tiền cọc chính thức').parentElement).toHaveTextContent('3.000.000');
  expect(screen.getByText('Đã thanh toán giữ chỗ').parentElement).toHaveTextContent('500.000');
  expect(screen.getByText('Tiền cọc còn thiếu').parentElement).toHaveTextContent('2.500.000');
  expect(screen.getByText('Khoản thanh toán bắt buộc').parentElement).toHaveTextContent(
    '3.000.000',
  );
  fireEvent.mouseDown(choice);
  fireEvent.click(screen.getByRole('option', { name: '3 kỳ' }));
  await waitFor(() => expect(choice).not.toHaveAttribute('aria-disabled', 'true'));
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận' }));
  await waitFor(() =>
    expect(mutate).toHaveBeenCalledWith(
      'holding',
      'holding-conversion',
      {
        requireInitialPayment: true,
        rentPaymentPeriods: 3,
        startDate: '2026-12-10',
        endDate: '2027-06-10',
      },
      'key',
    ),
  );
});
