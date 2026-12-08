import { useEffect, useState } from 'react';
import { contractError } from './contracts';
import { mainDraftMessages, type mainDraftClient, type MainDraftPreparation } from './mainDrafts';
import type { AdvanceRentSummary } from './advanceRent';

export function useAdvanceRentQuote(
  api: ReturnType<typeof mainDraftClient>,
  input: {
    roomId: string;
    representativeResidentId: string;
    residentIds: string[];
    startDate: string;
    endDate: string;
    rentPaymentPeriods?: number;
    contractId?: string;
  },
  enabled = true,
) {
  const {
    roomId,
    representativeResidentId,
    startDate,
    endDate,
    rentPaymentPeriods = 1,
    contractId,
  } = input;
  const residentKey = (input.residentIds ?? []).join(',');
  const valid =
    enabled &&
    !!roomId &&
    !!representativeResidentId &&
    !!residentKey &&
    /^\d{4}-\d{2}-\d{2}$/.test(startDate) &&
    /^\d{4}-\d{2}-\d{2}$/.test(endDate) &&
    endDate > startDate;
  const key = JSON.stringify([
    roomId,
    representativeResidentId,
    residentKey,
    startDate,
    endDate,
    rentPaymentPeriods,
    contractId,
  ]);
  const [state, setState] = useState<{
    key: string;
    summary: AdvanceRentSummary | null;
    preparation: MainDraftPreparation | null;
    loading: boolean;
    error: string;
  }>({ key: '', summary: null, preparation: null, loading: false, error: '' });
  useEffect(() => {
    if (!valid) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void api
        .prepare(
          {
            roomId,
            representativeResidentId,
            residentIds: residentKey.split(','),
            startDate,
            endDate,
            rentPaymentPeriods,
            contractId,
          },
          controller.signal,
        )
        .then((result) => {
          if (!controller.signal.aborted)
            setState({
              key,
              summary: result.advanceRent ?? null,
              preparation: result,
              loading: false,
              error: '',
            });
        })
        .catch((e) => {
          if (!controller.signal.aborted) {
            const code = (e as { code?: string }).code;
            setState({
              key,
              summary: null,
              preparation: null,
              loading: false,
              error: code && mainDraftMessages[code] ? mainDraftMessages[code] : contractError(e),
            });
          }
        });
    }, 300);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [
    api,
    roomId,
    representativeResidentId,
    residentKey,
    startDate,
    endDate,
    rentPaymentPeriods,
    contractId,
    enabled,
    valid,
    key,
  ]);
  return !valid
    ? { summary: null, preparation: null, loading: false, error: '' }
    : state.key === key
      ? state
      : { summary: null, preparation: null, loading: true, error: '' };
}
