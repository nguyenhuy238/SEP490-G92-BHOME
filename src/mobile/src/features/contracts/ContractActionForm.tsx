import { ContractNotice } from './ContractNotice';
import { getFieldErrors } from '../../../../../packages/client-core/src/api';
import { useFeedbackState } from '../../lib/useFeedbackState';
import React, { useMemo, useRef, useState } from 'react';
import { Checkbox, HelperText, Text } from 'react-native-paper';
import {
  actionPayload,
  businessToday,
  contractError,
  displayContractDate,
  formatContractMoney,
  holdingConversionPeriod,
  rentalTermEnd,
  earlyTerminationDate,
  validTerminationDepositReturn,
  type TerminationReview,
  type ContractAction,
  type ContractClient,
  type ContractView,
  type mutationKeys,
} from '../../../../../packages/client-core/src/contracts';
import { Action, Box, Heading } from '../../components/WorkspaceKit';
import { IdentityDateField } from '../../components/IdentityDateField';
import { ChoiceField, Input } from '../../components/WorkflowControls';
import { mainDraftClient } from '../../../../../packages/client-core/src/mainDrafts';
import { useAdvanceRentQuote } from '../../../../../packages/client-core/src/useAdvanceRentQuote';
import { AdvanceRentText } from './main/AdvanceRentText';
import { RentalTermField } from './main/RentalTermField';
import {
  rentPaymentPeriodFieldLabel,
  rentPaymentPeriodOptionLabel,
} from '../../../../../packages/client-core/src/advanceRent';

export function ContractActionForm({
  api,
  action,
  contract,
  keys,
  onCancel,
  onSuccess,
  onConflict,
  expectedVersion,
  terminationReview,
}: {
  api: ContractClient;
  action: ContractAction;
  contract: ContractView;
  keys: ReturnType<typeof mutationKeys>;
  onCancel?: () => void;
  onSuccess: (id?: string) => void;
  onConflict?: () => void;
  expectedVersion?: number;
  terminationReview?: TerminationReview | null;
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
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const firstInvalidField = action.fields.find((field) => fieldErrors[field.name])?.name;
  const update = (name: string, value: string) => {
    setValues((before) => ({ ...before, [name]: value }));
    if (name === 'startDate' || name === 'endDate')
      setValues((before) => ({ ...before, rentPaymentPeriods: '1' }));
    setFieldErrors((before) => ({ ...before, [name]: '' }));
    setChecked(false);
  };
  const [error, setError] = useFeedbackState('warning', false),
    [busy, setBusy] = useState(false),
    [checked, setChecked] = useState(false);
  const earlyTermination = action.operation === 'termination-requests';
  const ownerReturn = action.operation === 'owner-move-out';
  const forcedReturn = ownerReturn || action.operation === 'forced-move-out';
  const decision = ['move-out/approve', 'move-out/reject'].includes(action.operation);
  const chooseDeposit =
    action.operation === 'move-out/approve' && terminationReview?.canChooseDepositReturn === true;
  const [depositReturn, setDepositReturn] = useState(
    terminationReview?.approvedEarlyTerminationDepositReturn?.split('.')[0] ?? '0',
  );
  const validDeposit =
    !chooseDeposit ||
    validTerminationDepositReturn(depositReturn, terminationReview?.availableDeposit);
  const [conflicted, setConflicted] = useState(false);
  const [dateTouched, setDateTouched] = useState(false);
  const proposedDate = values.proposedDate ?? '';
  let dateError = '';
  if (earlyTermination) {
    try {
      earlyTerminationDate(proposedDate, contract);
    } catch (e) {
      dateError = (e as Error).message.replace('dd/MM/yyyy', 'dd-MM-yyyy');
    }
  }
  const showDateError = !!dateError && (dateTouched || proposedDate.length === 10);
  const lock = useRef(false);
  async function submit() {
    if (
      lock.current ||
      conflicted ||
      (!ownerReturn && !checked) ||
      dateError ||
      !validDeposit ||
      (decision && (!Number.isSafeInteger(expectedVersion) || expectedVersion! < 0)) ||
      (action.operation === 'holding-conversion' &&
        (!period.startDate ||
          quote.loading ||
          !!quote.error ||
          !quote.summary ||
          !quote.preparation ||
          quote.preparation.blockers.length > 0))
    )
      return;
    let body;
    try {
      body = actionPayload(
        action,
        action.operation === 'holding-cancellation'
          ? { ...values, humanConfirmed: String(checked) }
          : values,
        contract,
      );
      if (action.operation === 'move-out/reject') body = { ...body, expectedVersion };
      if (action.operation === 'move-out/approve')
        body = chooseDeposit ? { earlyTerminationDepositReturn: depositReturn } : {};
    } catch (e) {
      const message = (e as Error).message;
      setError(earlyTermination ? message.replace('dd/MM/yyyy', 'dd-MM-yyyy') : message);
      return;
    }
    lock.current = true;
    setFieldErrors({});
    setBusy(true);
    setError('');
    const operation =
      action.operation === 'move-out/approve'
        ? action.operation + '?expectedVersion=' + expectedVersion
        : action.operation;
    const scope = contract.id + '/' + operation;
    try {
      const result = await api.mutate<{ id?: string; status?: string }>(
        contract.id,
        operation,
        body,
        keys.get(scope, body),
      );
      if ((forcedReturn || decision) && !result?.id)
        throw new Error('Máy chủ chưa trả mã hồ sơ trả phòng. Hãy tải lại để kiểm tra.');
      keys.confirmed(scope, body);
      onSuccess(
        ['renewals', 'holding-conversion'].includes(action.operation) ? result.id : undefined,
      );
    } catch (e) {
      setFieldErrors(getFieldErrors(e));
      setError(contractError(e));
      if ((forcedReturn || decision) && (e as { status?: number })?.status === 409) {
        setConflicted(true);
        onConflict?.();
      }
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <Box>
      <Heading title={action.label} />
      {!!action.warning && <Text>{action.warning}</Text>}
      {chooseDeposit && (
        <>
          <Text>
            Trả phòng trước hạn mặc định mất cọc. Số tiền đồng ý trả lại sẽ được cấn trừ phí khi
            quyết toán, chưa phải số tiền chuyển cho khách thuê.
          </Text>
          <Input
            label="Số tiền cọc muốn trả lại (₫)"
            money
            value={depositReturn}
            disabled={busy}
            onChange={(value) => {
              setDepositReturn(value);
              setChecked(false);
            }}
          />
          {!validDeposit && (
            <HelperText type="error">
              Nhập số tiền từ 0 đến cọc còn khả dụng đã xác minh.
            </HelperText>
          )}
          <Text>
            Cọc còn khả dụng:{' '}
            {terminationReview?.availableDeposit != null
              ? formatContractMoney(terminationReview.availableDeposit)
              : 'Chưa xác minh'}
          </Text>
        </>
      )}
      {forcedReturn && <Text>Ngày đề nghị: {displayContractDate(businessToday())}</Text>}
      {action.operation === 'holding-conversion' && (
        <>
          <RentalTermField
            startDate={period.startDate}
            endDate={period.endDate}
            disabled={busy}
            onChange={(value) => update('endDate', value)}
          />
          <ChoiceField
            label={rentPaymentPeriodFieldLabel(quote.summary)}
            value={values.rentPaymentPeriods ?? '1'}
            options={Array.from(
              { length: Math.max(1, quote.summary?.maxPeriods ?? 1) },
              (_, index) => ({
                id: String(index + 1),
                label: rentPaymentPeriodOptionLabel(index + 1, quote.summary),
              }),
            )}
            disabled={busy || quote.loading || !quote.summary?.registrationAllowed}
            onChange={(value) => update('rentPaymentPeriods', value)}
          />
          {quote.loading && <Text>Đang cập nhật số tháng trả trước…</Text>}
          {quote.error && <ContractNotice message={quote.error} />}
          {!quote.loading && quote.summary && <AdvanceRentText summary={quote.summary} />}
        </>
      )}
      {action.operation === 'holding-cancellation' && (
        <ChoiceField
          label="Nguyên nhân hủy giữ chỗ"
          value={values.cause ?? ''}
          error={fieldErrors.cause}
          options={[
            { id: '0', label: 'Người thuê tự nguyện hủy' },
            { id: '1', label: 'Owner không cung cấp được phòng' },
          ]}
          disabled={busy}
          onChange={(cause) => {
            update('cause', cause);
          }}
        />
      )}
      {action.fields.map((f) =>
        earlyTermination && f.name === 'proposedDate' ? (
          <React.Fragment key={f.name}>
            <IdentityDateField
              label={f.label}
              accessibilityLabel={f.label}
              value={values[f.name] ?? ''}
              disabled={busy}
              hyphenated
              compactCalendar
              calendarDate={businessToday()}
              error={showDateError || !!fieldErrors[f.name]}
              onBlur={() => setDateTouched(true)}
              onChange={(v) => {
                update(f.name, v);
              }}
            />
            {(showDateError || !!fieldErrors[f.name]) && (
              <HelperText type="error" accessibilityRole="alert">
                {showDateError ? dateError : fieldErrors[f.name]}
              </HelperText>
            )}
          </React.Fragment>
        ) : (
          <Input
            key={f.name}
            error={fieldErrors[f.name]}
            focusOnError={firstInvalidField === f.name}
            label={
              f.label +
              (f.type === 'date'
                ? ' (dd/MM/yyyy)'
                : f.type === 'schedule'
                  ? ' (yyyy-MM-ddTHH:mm, giờ Việt Nam)'
                  : '')
            }
            value={values[f.name] ?? ''}
            money={f.type === 'money'}
            multiline={f.type === 'multiline'}
            disabled={busy}
            onChange={(v) => {
              update(f.name, v);
            }}
          />
        ),
      )}
      {!ownerReturn && (
        <Checkbox.Item
          mode="android"
          label="Tôi đã kiểm tra nội dung và xác nhận thao tác"
          disabled={busy}
          status={checked ? 'checked' : 'unchecked'}
          onPress={() => setChecked((v) => !v)}
        />
      )}
      {!!error && <ContractNotice message={error} />}
      <Action
        disabled={
          busy ||
          conflicted ||
          (!ownerReturn && !checked) ||
          !!dateError ||
          !validDeposit ||
          (decision && (!Number.isSafeInteger(expectedVersion) || expectedVersion! < 0)) ||
          (action.operation === 'holding-conversion' &&
            (!period.startDate ||
              quote.loading ||
              !!quote.error ||
              !quote.summary ||
              !quote.preparation ||
              quote.preparation.blockers.length > 0))
        }
        onPress={() => void submit()}
      >
        {busy
          ? 'Đang xử lý…'
          : forcedReturn
            ? 'Gửi yêu cầu trả phòng'
            : action.operation === 'termination-requests'
              ? 'Gửi yêu cầu'
              : 'Xác nhận'}
      </Action>
      {onCancel && (
        <Action secondary disabled={busy} onPress={onCancel}>
          Đóng và tải lại
        </Action>
      )}
    </Box>
  );
}
