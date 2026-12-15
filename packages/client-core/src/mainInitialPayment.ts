import type { ContractRequest } from './contracts';
import type { AdvanceRentSummary } from './advanceRent';
export function isInitialPaymentUnavailable(error: unknown): boolean {
  const value = error as { status?: number; code?: string; problem?: { code?: string } } | null;
  return (
    value?.status === 409 &&
    (value.code ?? value.problem?.code) === 'initial_payment_not_enabled_for_contract'
  );
}
export interface MainInitialPayment {
  contractId: string;
  availability: string;
  signingComplete: boolean;
  charges: { code: string; name: string; amount: string }[];
  firstMonthRent: string;
  requiredDeposit: string;
  holdingCredit: string;
  verifiedDeposit: string;
  verifiedRentAndFees: string;
  outstandingAmount: string;
  outstandingDeposit?: string;
  outstandingRentAndFees?: string;
  meteredRates?: { code: string; name: string; unit: string; rate: string }[];
  paid: boolean;
  transferReference: string | null;
  bankIdentifier: string | null;
  accountNumber: string | null;
  accountHolder: string | null;
  qrImageDataUri: string | null;
  isDevelopmentDemo: boolean;
  advanceRent?: AdvanceRentSummary | null;
}
export function mainInitialPaymentClient(request: ContractRequest, id: string) {
  const root = `/api/v1/contracts/${encodeURIComponent(id)}/initial-payment`;
  return {
    status: (signal?: AbortSignal) => request<MainInitialPayment>(root, { signal }),
    qr: (signal?: AbortSignal) =>
      request<MainInitialPayment>(root + '/transfer-instructions', { method: 'POST', signal }),
  };
}
