// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
vi.mock('../features/contracts/ContractLoading', () => ({
  ContractLoading: ({ label }: { label: string }) => <div role="progressbar">{label}</div>,
}));
import {
  contractClient,
  type ContractRequest,
} from '../../../../packages/client-core/src/contracts';
vi.mock('react-native', () => ({
  Pressable: ({
    children,
    onPress,
    accessibilityLabel,
  }: {
    children: React.ReactNode;
    onPress: () => void;
    accessibilityLabel?: string;
  }) => (
    <button onClick={onPress} aria-label={accessibilityLabel}>
      {children}
    </button>
  ),
  StyleSheet: { create: (styles: unknown) => styles },
  View: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Image: ({ accessibilityLabel }: { accessibilityLabel: string }) => (
    <span>{accessibilityLabel}</span>
  ),
}));
vi.mock('react-native-paper', () => ({
  Icon: () => null,
  Text: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
  Button: ({
    children,
    onPress,
    disabled,
  }: {
    children: React.ReactNode;
    onPress: () => void;
    disabled?: boolean;
  }) => (
    <button disabled={disabled} onClick={onPress}>
      {children}
    </button>
  ),
}));
vi.mock('../components/WorkspaceKit', () => ({
  ui: {},
  Box: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Heading: ({ title }: { title: string }) => <h2>{title}</h2>,
}));
import { MainInitialPaymentCard } from '../features/contracts/main/MainInitialPaymentCard';
const request = vi.fn();
const paid = vi.fn();
const api = contractClient(request as ContractRequest);
beforeEach(() => {
  vi.clearAllMocks();
  request.mockImplementation(async (path: string) => ({
    contractId: 'main',
    availability: 'Available',
    signingComplete: true,
    charges: [
      { code: 'RENT', name: 'Tiền thuê tháng đầu', amount: '3000000' },
      { code: 'INTERNET', name: 'Internet', amount: '50000' },
    ],
    firstMonthRent: '3000000',
    requiredDeposit: '3000000',
    holdingCredit: '3000000',
    verifiedDeposit: '3000000',
    verifiedRentAndFees: '0',
    outstandingAmount: '3000000',
    outstandingDeposit: '0',
    outstandingRentAndFees: '3000000',
    meteredRates: [{ code: 'ELECTRICITY', name: 'Điện', rate: '3500', unit: 'kWh' }],
    paid: false,
    transferReference: 'BH12345678',
    qrImageDataUri: path.endsWith('/transfer-instructions') ? 'data:image/png;base64,TEST' : null,
  }));
});
afterEach(cleanup);
it('focuses settled payment on backend state and keeps financial details collapsed', async () => {
  const original = request.getMockImplementation()!;
  request.mockImplementation(async (path: string) => ({
    ...(await original(path)),
    paid: true,
    outstandingAmount: '0',
  }));
  render(<MainInitialPaymentCard api={api} contractId="main" onPaid={paid} focused />);
  await screen.findByText('Đã thanh toán đủ');
  expect(screen.getByText('0 ₫')).toBeTruthy();
  expect(screen.queryByText('Tiền cọc yêu cầu')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Tạo QR thanh toán' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Xem chi tiết thanh toán' }));
  expect(screen.getByText('Tiền cọc yêu cầu')).toBeTruthy();
  expect(screen.getByText('Tiền giữ chỗ chuyển thành tiền cọc')).toBeTruthy();
  expect(paid).toHaveBeenCalledOnce();
});
it('does not infer payment success from a zero balance in the focused view', async () => {
  const original = request.getMockImplementation()!;
  request.mockImplementation(async (path: string) => ({
    ...(await original(path)),
    paid: false,
    outstandingAmount: '0',
  }));
  render(<MainInitialPaymentCard api={api} contractId="main" onPaid={paid} focused />);
  await screen.findByText('Chờ xác nhận thanh toán');
  expect(screen.queryByText('Đã thanh toán đủ')).toBeNull();
  expect(paid).not.toHaveBeenCalled();
});
it('keeps the outstanding amount and transfer action visible for partial payment', async () => {
  render(<MainInitialPaymentCard api={api} contractId="main" onPaid={paid} focused />);
  await screen.findByText('Đã thanh toán một phần');
  expect(screen.getByText('Còn phải thanh toán')).toBeTruthy();
  expect(screen.getByText('Tiền thuê còn thiếu')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Tạo QR thanh toán' }));
  await screen.findByText('QR thanh toán ban đầu');
  expect(paid).not.toHaveBeenCalled();
});
it('separates household room prepayments from contract periods and preserves policy details', async () => {
  const original = request.getMockImplementation()!;
  request.mockImplementation(async (path: string) => ({
    ...(await original(path)),
    paid: true,
    outstandingAmount: '0',
    advanceRent: {
      requestedPeriods: 1,
      paidPeriods: 1,
      mandatoryAmount: '6000000',
      optionalAmount: '0',
      totalAmount: '6000000',
      receivedAmount: '6000000',
      unusedAmount: '0',
      periods: [
        { startDate: '2027-01-01', endDate: '2027-01-31', amount: '3000000', status: 'PAID' },
      ],
      roomPaidPeriods: [
        { startDate: '2027-02-01', endDate: '2027-02-28', amount: '3000000', status: 'AVAILABLE' },
      ],
    },
  }));
  render(<MainInitialPaymentCard api={api} contractId="main" onPaid={paid} focused />);
  await screen.findByText('1/1 tháng đã thanh toán');
  expect(screen.getByText('1 tháng đã thanh toán · 1 tháng chưa sử dụng')).toBeTruthy();
  expect(screen.queryByText('01/02/2027 – 28/02/2027')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Tháng đã thanh toán chung của phòng' }));
  expect(screen.getByText('01/02/2027 – 28/02/2027')).toBeTruthy();
  expect(screen.queryByText('01/01/2027 – 31/01/2027')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Quy định tiền thuê trả trước' }));
  expect(screen.getByText(/Tiền thuê trả trước dùng chung cho phòng/)).toBeTruthy();
  expect(request.mock.calls.some(([path]) => path.includes('/transfer-instructions'))).toBe(false);
});
it('counts down to an automatic backend status check and clears the countdown after payment', async () => {
  vi.useFakeTimers();
  try {
    const original = request.getMockImplementation()!;
    request.mockImplementationOnce(original).mockImplementation(async (path: string) => ({
      ...(await original(path)),
      paid: true,
      outstandingAmount: '0',
    }));
    render(<MainInitialPaymentCard api={api} contractId="main" onPaid={paid} />);
    await act(async () => {});
    expect(screen.getByText(/Kiểm tra lại sau 30s/)).toBeTruthy();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(29000);
    });
    expect(screen.getByText(/Kiểm tra lại sau 1s/)).toBeTruthy();
    expect(paid).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(paid).toHaveBeenCalledOnce();
    expect(screen.queryByText(/Đang chờ đối soát/)).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});
it('does not offer transfer instructions when SePay is disabled', async () => {
  const original = request.getMockImplementation()!;
  request.mockImplementation(async (path: string) => ({
    ...(await original(path)),
    availability: 'PaymentProviderDisabled',
    transferReference: null,
  }));
  render(<MainInitialPaymentCard api={api} contractId="main" onPaid={paid} />);
  await screen.findByText(/SePay đang tắt/);
  expect(screen.queryByText('Nội dung chuyển khoản')).toBeNull();
  expect(
    (screen.getByRole('button', { name: 'Tạo QR thanh toán' }) as HTMLButtonElement).disabled,
  ).toBe(true);
});
it('shows only deposit and first month rent from backend and generates one total QR', async () => {
  render(<MainInitialPaymentCard api={api} contractId="main" onPaid={paid} />);
  const button = await screen.findByRole('button', { name: 'Tạo QR thanh toán' });
  expect(screen.getByText('Trong đó có tiền giữ chỗ đã chuyển thành tiền cọc')).toBeTruthy();
  expect(screen.getAllByText(/3.000.000/).length).toBeGreaterThan(0);
  expect(screen.queryByText('Internet')).toBeNull();
  expect(screen.getByText('Tiền cọc còn thiếu')).toBeTruthy();
  expect(screen.getByText('Tiền thuê tháng đầu')).toBeTruthy();
  fireEvent.click(button);
  await screen.findByText('QR thanh toán ban đầu');
  expect(
    request.mock.calls.filter(([path]) => path.endsWith('/transfer-instructions')),
  ).toHaveLength(1);
  expect(paid).not.toHaveBeenCalled();
  expect(request.mock.calls.some(([path]) => path.includes('/activate'))).toBe(false);
});
it('only reports paid after the backend returns paid true', async () => {
  const original = request.getMockImplementation()!;
  request.mockImplementation(async (path: string) => ({
    ...(await original(path)),
    paid: true,
    outstandingAmount: '0',
    availability: 'Settled',
  }));
  render(<MainInitialPaymentCard api={api} contractId="main" onPaid={paid} />);
  await screen.findByText('Thanh toán đã được xác nhận. Tiếp tục bước kích hoạt hợp đồng.');
  expect(paid).toHaveBeenCalledOnce();
  expect(screen.queryByRole('button', { name: 'Tạo QR thanh toán' })).toBeNull();
});
it('keeps QR disabled when the receiving account is unavailable and preserves API errors', async () => {
  const original = request.getMockImplementation()!;
  request.mockImplementation(async (path: string) => ({
    ...(await original(path)),
    availability: 'ReceivingAccountUnavailable',
  }));
  render(<MainInitialPaymentCard api={api} contractId="main" onPaid={paid} />);
  await waitFor(() =>
    expect(
      (screen.getByRole('button', { name: 'Tạo QR thanh toán' }) as HTMLButtonElement).disabled,
    ).toBe(true),
  );
  expect(paid).not.toHaveBeenCalled();
});
it('shows registered rent periods and optional amount without inferring activation or payment', async () => {
  const original = request.getMockImplementation()!;
  request.mockImplementation(async (path: string) => ({
    ...(await original(path)),
    advanceRent: {
      requestedPeriods: 3,
      paidPeriods: 0,
      registrationAllowed: false,
      maxPeriods: 6,
      mandatoryAmount: '6000000',
      optionalAmount: '6000000',
      totalAmount: '12000000',
      receivedAmount: '0',
      unusedAmount: '0',
      status: 'Registered',
      periods: [
        { startDate: '2026-11-01', endDate: '2026-11-30', amount: '3000000', status: 'Registered' },
        { startDate: '2026-12-01', endDate: '2026-12-31', amount: '3000000', status: 'Registered' },
      ],
    },
  }));
  render(<MainInitialPaymentCard api={api} contractId="main" onPaid={paid} />);
  await screen.findByText('Tiền thuê bổ sung tự nguyện');
  expect(screen.getByText('3 tháng')).toBeTruthy();
  expect(screen.getByText('0 tháng')).toBeTruthy();
  expect(screen.getByText('01/12/2026 – 31/12/2026')).toBeTruthy();
  expect(screen.getByText(/Điện, nước và dịch vụ vẫn thanh toán hàng tháng/)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Tạo QR thanh toán' })).toBeTruthy();
  expect(paid).not.toHaveBeenCalled();
});
it('uses the backend closed checkout and actual paid period count after a partial optional payment', async () => {
  const original = request.getMockImplementation()!;
  request.mockImplementation(async (path: string) => ({
    ...(await original(path)),
    paid: true,
    outstandingAmount: '0',
    availability: 'Settled',
    advanceRent: {
      requestedPeriods: 4,
      paidPeriods: 2,
      registrationAllowed: false,
      maxPeriods: 6,
      mandatoryAmount: '6000000',
      optionalAmount: '9000000',
      totalAmount: '15000000',
      receivedAmount: '6000000',
      unusedAmount: '3000000',
      status: 'Closed',
      periods: [],
    },
  }));
  render(<MainInitialPaymentCard api={api} contractId="main" onPaid={paid} />);
  await screen.findByText('2 tháng');
  expect(screen.getByText('4 tháng')).toBeTruthy();
  expect(paid).toHaveBeenCalledOnce();
  expect(screen.queryByRole('button', { name: 'Tạo QR thanh toán' })).toBeNull();
});
it.each([
  [{ status: 403, code: 'forbidden' }, 'Bạn không có quyền thực hiện thao tác này.'],
  [
    { status: 409, code: 'shared_initial_payment_requires_review' },
    'Dữ liệu đã thay đổi hoặc chưa đủ điều kiện. Hãy tải lại trước khi thử lại.',
  ],
])('keeps unexpected shared checkout errors visible (%j)', async (error, expected) => {
  request.mockRejectedValue(error);
  render(<MainInitialPaymentCard api={api} contractId="main" onPaid={paid} roomCheckoutOnly />);
  await screen.findByText(expected as string);
  expect(paid).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: 'Tạo QR thanh toán' })).toBeNull();
});
it('hides a previously generated shared QR when the backend requires room payment review', async () => {
  vi.useFakeTimers();
  try {
    const original = request.getMockImplementation()!;
    let reviewRequired = false;
    request.mockImplementation(async (path: string) => {
      if (reviewRequired) throw { status: 409, code: 'shared_initial_payment_requires_review' };
      return original(path);
    });
    render(<MainInitialPaymentCard api={api} contractId="main" onPaid={paid} roomCheckoutOnly />);
    await act(async () => {});
    await act(async () =>
      fireEvent.click(screen.getByRole('button', { name: 'Tạo QR thanh toán' })),
    );
    expect(screen.getByText('QR thanh toán chung của phòng')).toBeTruthy();
    reviewRequired = true;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30000);
    });
    expect(screen.queryByText('QR thanh toán chung của phòng')).toBeNull();
    expect(screen.getByText(/Dữ liệu đã thay đổi hoặc chưa đủ điều kiện/)).toBeTruthy();
    expect(paid).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});
it('hides the previous QR when another shared checkout has the same amount but a new transfer reference', async () => {
  vi.useFakeTimers();
  try {
    const original = request.getMockImplementation()!;
    let reference = 'BH12345678';
    request.mockImplementation(async (path: string) => ({
      ...(await original(path)),
      transferReference: reference,
    }));
    render(<MainInitialPaymentCard api={api} contractId="main" onPaid={paid} roomCheckoutOnly />);
    await act(async () => {});
    await act(async () =>
      fireEvent.click(screen.getByRole('button', { name: 'Tạo QR thanh toán' })),
    );
    expect(screen.getByText('QR thanh toán chung của phòng')).toBeTruthy();
    reference = 'BH87654321';
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30000);
    });
    expect(screen.queryByText('QR thanh toán chung của phòng')).toBeNull();
    expect(screen.getByRole('button', { name: 'Tạo QR thanh toán' })).toBeTruthy();
    expect(paid).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});
