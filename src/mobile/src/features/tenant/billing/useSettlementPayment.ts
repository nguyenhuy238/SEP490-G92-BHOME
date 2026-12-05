import { useEffect, useRef, useState } from 'react';
import type {
  SettlementPaymentStatus,
  SettlementTransferInstructions,
} from '../../../../../../packages/client-core/src/contracts';
import { useSession } from '../../../lib/SessionProvider';
import { positiveAmount, sameAmount } from './paymentPresentation';

type PaymentView = {
  data: SettlementTransferInstructions | null;
  paid: boolean;
  loading: boolean;
  error: boolean;
};
const initial: PaymentView = { data: null, paid: false, loading: true, error: false };

/** No QR data survives a change of account, obligation or a failed verification. */
export function useSettlementPayment(contractId: string, chargeId: string) {
  const { api, session } = useSession();
  const userId = session?.userId;
  const allowed = !!session?.roles.includes('Tenant');
  const [snapshot, setSnapshot] = useState<{
    api: typeof api;
    userId: typeof userId;
    contractId: string;
    chargeId: string;
    view: PaymentView;
  } | null>(null);
  const retryRef = useRef<() => void>(() => {});
  useEffect(() => {
    if (!api || !userId || !allowed || !contractId || !chargeId) return;
    const controller = new AbortController();
    const signal = controller.signal;
    const root = `/api/v1/contracts/${encodeURIComponent(contractId)}/move-out/receivables/${encodeURIComponent(chargeId)}`;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let running = false;
    let latest: SettlementTransferInstructions | null = null;
    let paid = false;
    const validIdentity = (response: { contractId: string; receivableId: string }) =>
      response.contractId === contractId && response.receivableId === chargeId;
    const publish = (view: PaymentView) => {
      if (!signal.aborted) setSnapshot({ api, userId, contractId, chargeId, view });
    };
    const markPaid = () => {
      latest = null;
      paid = true;
      publish({ data: null, paid: true, loading: false, error: false });
    };
    async function instructions(expected?: string) {
      const data = await api!.request<SettlementTransferInstructions>(
        `${root}/transfer-instructions`,
        { signal },
      );
      if (signal.aborted) return;
      if (!data || !validIdentity(data) || typeof data.outstandingAmount !== 'string')
        throw new Error('Invalid payment identity or balance');
      if (data.availability === 'Settled' && sameAmount(data.outstandingAmount, '0')) {
        markPaid();
        return;
      }
      if (!positiveAmount(data.outstandingAmount) || data.availability === 'Settled')
        throw new Error('Invalid payment balance');
      if (expected !== undefined && !sameAmount(expected, data.outstandingAmount))
        throw new Error('Changed payment balance');
      latest = data;
      publish({ data, paid: false, loading: false, error: false });
    }
    async function run(refreshInstructions: boolean) {
      if (signal.aborted || running || paid) return;
      running = true;
      let accessLost = false;
      clearTimeout(timer);
      try {
        if (refreshInstructions || !latest) {
          latest = null;
          publish(initial);
          await instructions();
        } else {
          const status = await api!.request<SettlementPaymentStatus>(`${root}/payment-status`, {
            signal,
          });
          if (signal.aborted) return;
          if (!status || !validIdentity(status) || typeof status.outstandingAmount !== 'string')
            throw new Error('Invalid payment identity or balance');
          if (status.status === 'Paid' && sameAmount(status.outstandingAmount, '0')) {
            markPaid();
          } else if (
            !['Unpaid', 'PartiallyPaid'].includes(status.status) ||
            !positiveAmount(status.outstandingAmount)
          ) {
            throw new Error('Invalid payment balance');
          } else if (!sameAmount(status.outstandingAmount, latest.outstandingAmount)) {
            latest = null;
            publish(initial);
            await instructions(status.outstandingAmount);
          }
        }
      } catch (cause) {
        accessLost = [401, 403, 404].includes((cause as { status?: number })?.status ?? 0);
        latest = null;
        publish({ data: null, paid: false, loading: false, error: true });
      } finally {
        running = false;
        if (!signal.aborted && !paid && !accessLost)
          timer = setTimeout(() => void run(false), 5000);
      }
    }
    retryRef.current = () => {
      void run(true);
    };
    void run(true);
    return () => {
      controller.abort();
      clearTimeout(timer);
      retryRef.current = () => {};
    };
  }, [api, userId, allowed, contractId, chargeId]);
  const view =
    allowed &&
    api &&
    userId &&
    snapshot?.api === api &&
    snapshot.userId === userId &&
    snapshot.contractId === contractId &&
    snapshot.chargeId === chargeId
      ? snapshot.view
      : initial;
  return { ...view, retry: () => retryRef.current() };
}
