import { templateOperationMessage } from '../../../contract-templates/ownerTemplateMessages';
import { TextField } from '../../../../components/common/ValidatedForm';
import { useMemo, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  FormControlLabel,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Stack,
  Typography,
} from '@mui/material';
import {
  actionPayload,
  businessToday,
  contractError,
  displayContractDate,
  holdingConversionPeriod,
  rentalTermEnd,
  type ContractAction,
  type ContractClient,
  type ContractView,
  type mutationKeys,
} from '../../../../../../../packages/client-core/src/contracts';
import { MoneyField } from '../../../../components/common/MoneyField';
import { mainDraftClient } from '../../../../../../../packages/client-core/src/mainDrafts';
import { useAdvanceRentQuote } from '../../hooks/useAdvanceRentQuote';
import { AdvanceRentOverview } from '../drafts/AdvanceRentOverview';
import {
  rentPaymentPeriodFieldLabel,
  rentPaymentPeriodOptionLabel,
} from '../../../../../../../packages/client-core/src/advanceRent';

export function ContractActionDialog({
  api,
  contract,
  action,
  keys,
  onClose,
  onSuccess,
  onConflict,
}: {
  api: ContractClient;
  contract: ContractView;
  action: ContractAction;
  keys: ReturnType<typeof mutationKeys>;
  actorId: string;
  onClose: () => void;
  onSuccess: (id?: string) => void;
  onConflict?: () => void;
}) {
  const [values, setValues] = useState<Record<string, string>>((): Record<string, string> => {
    if (action.operation !== 'holding-conversion') return {};
    const startDate = businessToday();
    return { startDate, endDate: rentalTermEnd(startDate, 6) };
  });
  let period = { startDate: '', endDate: '' };
  try {
    period = holdingConversionPeriod(values);
  } catch {
    /* Non-conversion actions have no rental period. */
  }
  const drafts = useMemo(() => mainDraftClient(api.transport), [api]);
  const quote = useAdvanceRentQuote(
    drafts,
    {
      contractId: contract.id,
      roomId: contract.roomId,
      representativeResidentId: contract.representativeResidentId,
      residentIds: contract.residentIds,
      ...period,
      rentPaymentPeriods: Number(values.rentPaymentPeriods ?? 1),
    },
    action.operation === 'holding-conversion',
  );
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const lock = useRef(false);
  const [conflicted, setConflicted] = useState(false);
  const conversionBlocked =
    action.operation === 'holding-conversion' &&
    (!period.startDate ||
      quote.loading ||
      !!quote.error ||
      !quote.summary ||
      !quote.preparation ||
      quote.preparation.blockers.length > 0);
  async function submit() {
    if (lock.current || conflicted || conversionBlocked) return;
    let body;
    try {
      body = actionPayload(action, values, contract);
    } catch (e) {
      setError((e as Error).message);
      return;
    }
    lock.current = true;
    setBusy(true);
    setError('');
    const scope = contract.id + '/' + action.operation;
    try {
      const result = await api.mutate<{ id?: string }>(
        contract.id,
        action.operation,
        body,
        keys.get(scope, body),
      );
      keys.confirmed(scope, body);
      onSuccess(
        ['renewals', 'holding-conversion'].includes(action.operation) ? result.id : undefined,
      );
    } catch (e) {
      setError(templateOperationMessage(e, 'runtime') ?? contractError(e));
      if (
        (e as { status?: number })?.status === 409 &&
        (action.operation.startsWith('move-out/') ||
          action.operation === 'expiry-move-out' ||
          action.operation === 'owner-move-out')
      ) {
        setConflicted(true);
        onConflict?.();
      }
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <Dialog open fullWidth maxWidth="sm" onClose={() => !busy && onClose()}>
      <DialogTitle>{action.label}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <Typography variant="caption" sx={{ overflowWrap: 'anywhere' }}>
            Hồ sơ phòng {contract.roomNumber || 'đang xem'}
          </Typography>
          {!!action.warning && <Alert severity="warning">{action.warning}</Alert>}
          {action.operation === 'owner-move-out' && (
            <Typography>Ngày đề nghị: {displayContractDate(businessToday())}</Typography>
          )}
          {action.operation === 'holding-conversion' && (
            <>
              <TextField
                select
                label="Kỳ thuê"
                value={values.termMonths ?? '6'}
                disabled={busy}
                onChange={(event) =>
                  setValues((before) => ({
                    ...before,
                    termMonths: event.target.value,
                    endDate: rentalTermEnd(period.startDate, Number(event.target.value) as 6 | 12),
                    rentPaymentPeriods: '1',
                  }))
                }
              >
                <MenuItem value="6">6 tháng</MenuItem>
                <MenuItem value="12">1 năm</MenuItem>
              </TextField>
              <Typography>
                {displayContractDate(period.startDate)} – {displayContractDate(period.endDate)}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                Ngày kết thúc được tính trong thời hạn thuê.
              </Typography>
              <TextField
                select
                label={rentPaymentPeriodFieldLabel(quote.summary)}
                value={values.rentPaymentPeriods ?? '1'}
                disabled={busy || quote.loading || !quote.summary?.registrationAllowed}
                onChange={(event) =>
                  setValues((previous) => ({ ...previous, rentPaymentPeriods: event.target.value }))
                }
              >
                {Array.from({ length: Math.max(1, quote.summary?.maxPeriods ?? 1) }, (_, index) => (
                  <MenuItem key={index + 1} value={String(index + 1)}>
                    {rentPaymentPeriodOptionLabel(index + 1, quote.summary)}
                  </MenuItem>
                ))}
              </TextField>
              {quote.loading && (
                <Typography role="status">Đang cập nhật số tháng trả trước…</Typography>
              )}
              {quote.error && <Alert severity="error">{quote.error}</Alert>}
              {!quote.loading && quote.summary && (
                <AdvanceRentOverview summary={quote.summary} agreement />
              )}
              <Typography variant="body2" color="text.secondary">
                Tiền giữ chỗ đã xác minh được áp dụng vào tiền cọc trên máy chủ.
              </Typography>
            </>
          )}
          {action.fields.map((field) =>
            field.type === 'money' ? (
              <MoneyField
                key={field.name}
                label={field.label}
                disabled={busy}
                value={values[field.name] ?? ''}
                maxRawLength={field.max ?? 18}
                slotProps={{ inputLabel: { shrink: true } }}
                onValueChange={(raw) =>
                  setValues((v) => ({
                    ...v,
                    [field.name]: raw,
                    humanConfirmed:
                      action.operation === 'holding-cancellation' ? '' : v.humanConfirmed,
                  }))
                }
              />
            ) : (
              <TextField
                key={field.name}
                label={field.label}
                type={
                  field.type === 'date'
                    ? 'date'
                    : field.type === 'schedule'
                      ? 'datetime-local'
                      : 'text'
                }
                multiline={field.type === 'multiline'}
                minRows={field.type === 'multiline' ? 3 : undefined}
                disabled={busy}
                value={values[field.name] ?? ''}
                slotProps={{
                  inputLabel: { shrink: true },
                  htmlInput: {
                    maxLength: field.max,
                  },
                }}
                onChange={(e) =>
                  setValues((v) => ({
                    ...v,
                    [field.name]: e.target.value,
                    humanConfirmed:
                      action.operation === 'holding-cancellation' ? '' : v.humanConfirmed,
                  }))
                }
              />
            ),
          )}
          {action.operation === 'holding-cancellation' && (
            <>
              <TextField
                select
                label="Nguyên nhân hủy giữ chỗ"
                value={values.cause ?? ''}
                disabled={busy}
                onChange={(e) =>
                  setValues((v) => ({ ...v, cause: e.target.value, humanConfirmed: '' }))
                }
              >
                <MenuItem value="0">Tenant tự nguyện hủy — mất cọc</MenuItem>
                <MenuItem value="1">Owner không cung cấp được phòng — phải hoàn cọc</MenuItem>
              </TextField>
              <FormControlLabel
                control={
                  <Checkbox
                    checked={values.humanConfirmed === 'true'}
                    disabled={busy || !['0', '1'].includes(values.cause)}
                    onChange={(_, checked) =>
                      setValues((v) => ({ ...v, humanConfirmed: checked ? 'true' : '' }))
                    }
                  />
                }
                label="Tôi đã đối chiếu nguyên nhân hủy, người yêu cầu và trách nhiệm xử lý cọc"
              />
            </>
          )}
          {!!error && <Alert severity="error">{error}</Alert>}
          {conflicted && (
            <Alert severity="warning">
              Đóng cửa sổ này và xem lại hồ sơ mới nhất trước khi xác nhận lại.
            </Alert>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button disabled={busy} onClick={onClose}>
          Đóng và tải lại
        </Button>
        <Button
          variant="contained"
          disabled={busy || conflicted || conversionBlocked}
          onClick={() => void submit()}
        >
          {busy
            ? 'Đang xử lý…'
            : action.operation === 'owner-move-out'
              ? 'Gửi yêu cầu trả phòng'
              : 'Xác nhận'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
