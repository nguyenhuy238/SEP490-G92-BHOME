import React, { useMemo, useRef, useState } from 'react';
import { Button, Checkbox, Dialog, Portal, Text } from 'react-native-paper';
import {
  adjustmentClient,
  adjustmentError,
  type Adjustment,
} from '../../../../../packages/client-core/src/adjustments';
import {
  formatContractMoney,
  mutationKeys,
  vnd,
} from '../../../../../packages/client-core/src/contracts';
import {
  paymentClient,
  paymentError,
  type BankTransfer,
  type DebtInvoice,
  type InvoicePayment,
} from '../../../../../packages/client-core/src/payments';
import type { Page } from '../../../../../packages/client-core/src/invoices';
import { useSession } from '../../lib/SessionProvider';
import { randomUUID } from '../../lib/randomUUID';
import { Action, Box, Heading, ui } from '../../components/WorkspaceKit';
import { ChoiceField, Input } from '../../components/WorkflowControls';
import { QueryState, Pagination } from '../../components/WorkspaceQueryState';
import { useWorkspaceQuery } from '../workspace/useWorkspaceQuery';

function useFinancialMutation(
  message: (error: unknown) => string,
  onChanged: () => void,
  reviewToken = 'initial',
) {
  const { session } = useSession();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [reviewAt, setReviewAt] = useState<string | null>(null),
    [committed, setCommitted] = useState(false);
  const review = reviewAt === reviewToken;
  const lock = useRef(false);
  const [keys] = useState(() => mutationKeys(randomUUID));
  async function run(scope: string, body: unknown, work: (key: string) => Promise<unknown>) {
    if (lock.current || review || committed || !session?.roles.includes('Owner')) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      await work(keys.get(scope, body));
      keys.confirmed(scope, body);
      setCommitted(true);
      onChanged();
    } catch (e) {
      setError(message(e));
      setReviewAt(reviewToken);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return { busy, error, review, committed, run };
}

function Confirmation({
  title,
  detail,
  open,
  busy,
  blocked = false,
  close,
  confirm,
}: {
  title: string;
  detail: string;
  open: boolean;
  busy: boolean;
  blocked?: boolean;
  close: () => void;
  confirm: () => void;
}) {
  return (
    <Portal>
      <Dialog
        visible={open}
        onDismiss={() => {
          if (!busy) close();
        }}
      >
        <Dialog.Title>{title}</Dialog.Title>
        <Dialog.Content>
          <Text>{detail}</Text>
        </Dialog.Content>
        <Dialog.Actions>
          <Button disabled={busy} onPress={close}>
            Quay lại
          </Button>
          <Button disabled={busy || blocked} onPress={confirm}>
            Xác nhận quyết định
          </Button>
        </Dialog.Actions>
      </Dialog>
    </Portal>
  );
}

export function OwnerAdjustmentDecision({
  item,
  onChanged,
  fresh = true,
  reviewToken = 'initial',
}: {
  item: Adjustment;
  onChanged: () => void;
  fresh?: boolean;
  reviewToken?: string;
}) {
  const { api, session } = useSession();
  const service = useMemo(() => (api ? adjustmentClient(api.request.bind(api)) : null), [api]);
  const mutation = useFinancialMutation(adjustmentError, onChanged, reviewToken);
  const [amount, setAmount] = useState(item.proposedAmount ?? ''),
    [reason, setReason] = useState(''),
    [code, setCode] = useState(item.chargeCode ?? '');
  const [checkedAt, setCheckedAt] = useState<string | null>(null),
    [decision, setDecision] = useState<boolean | null>(null),
    [validation, setValidation] = useState('');
  if (
    !service ||
    !session?.roles.includes('Owner') ||
    item.status !== 'Pending' ||
    !item.currentInvoice
  )
    return null;
  const identity = JSON.stringify([
    item.id,
    item.version,
    item.currentInvoice.version,
    item.currentFinancialVersion,
    reviewToken,
  ]);
  const checked = checkedAt === identity;
  const snapshotValid =
    item.version === 1 &&
    item.currentInvoice.id === item.invoiceId &&
    Number.isSafeInteger(item.currentInvoice.version) &&
    item.currentInvoice.version >= 1 &&
    Number.isSafeInteger(item.currentFinancialVersion) &&
    item.currentFinancialVersion >= 0 &&
    item.financials?.financialVersion === item.currentFinancialVersion &&
    ['Draft', 'Final'].includes(item.currentInvoice.status);
  const blocked =
    !fresh || !snapshotValid || mutation.busy || mutation.review || mutation.committed;
  const reasonValid = !!reason.trim() && reason.trim().length <= 2000;
  const chargeValid =
    (!item.chargeCode || item.chargeCode === code) &&
    (code
      ? item.currentInvoice.lines.some((line) => line.chargeCode === code)
      : item.currentInvoice.status === 'Final');
  const approvalValid = chargeValid && item.invoiceStatus === item.currentInvoice.status;
  function decide() {
    if (!service || decision === null || !checked || blocked || (decision && !approvalValid))
      return;
    const approve = decision;
    try {
      if (!reason.trim() || reason.trim().length > 2000) throw new Error();
      const input = {
        expectedVersion: item.version,
        expectedInvoiceVersion: item.currentInvoice.version,
        expectedFinancialVersion: item.currentFinancialVersion,
        correctedAmount: decision ? vnd(amount) : null,
        chargeCode: code || null,
        reason: reason.trim(),
        humanConfirmed: true,
      };
      setValidation('');
      void mutation.run(`adjustment/${item.id}/${decision}`, input, (key) =>
        service.decide(item.id, approve, input, key),
      );
      setDecision(null);
    } catch {
      setValidation('Nhập số nguyên VND hợp lệ, lý do tối đa 2.000 ký tự và kiểm tra khoản phí.');
    }
  }
  return (
    <Box>
      <Heading title="Quyết định điều chỉnh" />
      <Text>
        {item.currentInvoice.status === 'Draft'
          ? 'Sửa khoản phí trong bản nháp; không thay chỉ số hoặc biểu giá nguồn.'
          : 'Điều chỉnh được lưu riêng; giữ nguyên hóa đơn đã phát hành.'}
      </Text>
      <Text>Tiền thừa phát sinh (nếu có) được máy chủ ghi nhận để đối soát trên Owner Web.</Text>
      {!snapshotValid && (
        <Text style={ui.red}>
          Dữ liệu hóa đơn chưa đầy đủ hoặc không khớp yêu cầu. Hãy tải lại.
        </Text>
      )}
      {!approvalValid && (
        <Text style={ui.muted}>Khoản phí hoặc trạng thái hóa đơn chưa phù hợp để phê duyệt.</Text>
      )}
      <ChoiceField
        label="Khoản phí xem xét"
        value={code}
        disabled={blocked || !!item.chargeCode}
        options={[
          {
            id: '',
            label: item.currentInvoice.status === 'Draft' ? 'Chọn khoản phí' : 'Toàn hóa đơn',
          },
          ...item.currentInvoice.lines.map((line) => ({ id: line.chargeCode, label: line.name })),
        ]}
        onChange={(value) => {
          setCode(value);
          setCheckedAt(null);
        }}
      />
      <Input
        label="Giá trị sau điều chỉnh (VND)"
        value={amount}
        disabled={blocked}
        onChange={(value) => {
          setAmount(value);
          setCheckedAt(null);
        }}
      />
      <Input
        label="Lý do quyết định"
        value={reason}
        disabled={blocked}
        onChange={(value) => {
          setReason(value);
          setCheckedAt(null);
        }}
      />
      <Checkbox.Item
        mode="android"
        label="Tôi đã kiểm tra hóa đơn, số dư và bằng chứng"
        status={checked ? 'checked' : 'unchecked'}
        disabled={blocked}
        onPress={() => setCheckedAt(checked ? null : identity)}
      />
      {!!(validation || mutation.error) && (
        <Text accessibilityRole="alert" style={ui.red}>
          {validation || mutation.error}
        </Text>
      )}
      {mutation.review && (
        <Text>Tải lại yêu cầu và kiểm tra trạng thái trước khi quyết định tiếp.</Text>
      )}
      <Action
        disabled={blocked || !checked || !reasonValid || !amount || !approvalValid}
        onPress={() => setDecision(true)}
      >
        Phê duyệt
      </Action>
      <Action
        secondary
        disabled={blocked || !checked || !reasonValid}
        onPress={() => setDecision(false)}
      >
        Từ chối
      </Action>
      <Confirmation
        title={decision ? 'Phê duyệt điều chỉnh?' : 'Từ chối điều chỉnh?'}
        detail={`${item.locationName} · Phòng ${item.roomNumber} · ${decision ? `Giá trị mới: ${amount} VND` : 'Giữ nguyên nghĩa vụ hiện tại'} · ${reason}`}
        open={decision !== null}
        busy={mutation.busy}
        blocked={blocked || !checked || !reasonValid || (decision === true && !approvalValid)}
        close={() => setDecision(null)}
        confirm={decide}
      />
    </Box>
  );
}

export function OwnerPaymentDecision({
  item,
  onChanged,
}: {
  item: BankTransfer;
  onChanged: () => void;
}) {
  const { api, session } = useSession();
  if (!api || !session?.roles.includes('Owner') || item.status !== 'PendingReview') return null;
  return <PaymentDecisionForm key={item.id} item={item} onChanged={onChanged} />;
}

function PaymentDecisionForm({ item, onChanged }: { item: BankTransfer; onChanged: () => void }) {
  const { api } = useSession();
  const service = useMemo(() => paymentClient(api!.request.bind(api!)), [api]);
  const mutation = useFinancialMutation(paymentError, onChanged);
  const [invoiceId, setInvoiceId] = useState(item.proposedInvoiceId ?? ''),
    [reason, setReason] = useState('');
  const [page, setPage] = useState(1),
    [checked, setChecked] = useState(false),
    [decision, setDecision] = useState<'allocate' | 'reject' | null>(null);
  const invoices = useWorkspaceQuery<Page<DebtInvoice>>(
    `/api/v1/payment-invoices?page=${page}&pageSize=20`,
  );
  const invoice = useWorkspaceQuery<InvoicePayment>(
    invoiceId ? `/api/v1/invoices/${encodeURIComponent(invoiceId)}/payment` : null,
  );
  const ready =
    !!invoice.data && invoice.data.paymentStatus === 'Unpaid' && !invoice.error && !invoice.loading;
  const blocked = mutation.busy || mutation.review || mutation.committed;
  function perform() {
    if (blocked || !checked || !decision) return;
    if (decision === 'allocate' && ready && invoiceId) {
      const body = { invoiceId, paidByUserId: null };
      void mutation.run(`payment/${item.id}/allocate`, body, (key) =>
        service.allocate(item.id, invoiceId, null, key),
      );
    } else if (decision === 'reject' && reason.trim() && reason.trim().length <= 2000) {
      void mutation.run(`payment/${item.id}/reject`, { reason: reason.trim() }, (key) =>
        service.reject(item.id, reason.trim(), key),
      );
    }
    setDecision(null);
  }
  return (
    <Box>
      <Heading title="Đối chiếu và quyết định" />
      <QueryState {...invoices} />
      <ChoiceField
        label="Hóa đơn nhận tiền"
        value={invoiceId}
        disabled={blocked}
        options={[
          { id: '', label: 'Chọn hóa đơn' },
          ...(item.proposedInvoiceId &&
          !invoices.data?.items.some((value) => value.invoiceId === item.proposedInvoiceId)
            ? [{ id: item.proposedInvoiceId, label: 'Hóa đơn do máy chủ gợi ý' }]
            : []),
          ...(invoices.data?.items ?? []).map((value) => ({
            id: value.invoiceId,
            label: `${value.locationName} · Phòng ${value.roomNumber} · ${value.billingPeriod.slice(0, 7)} · ${formatContractMoney(value.outstandingAmount)}`,
          })),
        ]}
        onChange={(value) => {
          setInvoiceId(value);
          setChecked(false);
        }}
      />
      {invoices.data && (
        <Pagination
          page={page}
          total={invoices.data.totalCount}
          loading={invoices.loading || blocked}
          onChange={setPage}
        />
      )}
      {!!invoiceId && (
        <>
          {invoice.loading && <Text>Đang đối chiếu hóa đơn…</Text>}
          {!!invoice.error && <Text style={ui.red}>{invoice.error}</Text>}
          {invoice.data && (
            <Text>
              Phải thu: {formatContractMoney(invoice.data.payableAmount)} · Đã trả:{' '}
              {formatContractMoney(invoice.data.paidAmount)} · Còn nợ:{' '}
              {formatContractMoney(invoice.data.outstandingAmount)}
            </Text>
          )}
        </>
      )}
      <Input
        label="Lý do không phân bổ"
        value={reason}
        disabled={blocked}
        onChange={(value) => {
          setReason(value);
          setChecked(false);
        }}
      />
      <Checkbox.Item
        mode="android"
        label="Tôi đã đối chiếu giao dịch và hóa đơn theo sao kê"
        status={checked ? 'checked' : 'unchecked'}
        disabled={blocked}
        onPress={() => setChecked((value) => !value)}
      />
      {!!mutation.error && (
        <Text accessibilityRole="alert" style={ui.red}>
          {mutation.error}
        </Text>
      )}
      {mutation.review && <Text>Tải lại giao dịch để kiểm tra kết quả trước khi gửi tiếp.</Text>}
      <Action disabled={blocked || !checked || !ready} onPress={() => setDecision('allocate')}>
        Phân bổ vào hóa đơn
      </Action>
      <Action
        secondary
        disabled={blocked || !checked || !reason.trim() || reason.trim().length > 2000}
        onPress={() => setDecision('reject')}
      >
        Không phân bổ giao dịch
      </Action>
      <Confirmation
        title={decision === 'allocate' ? 'Xác nhận phân bổ?' : 'Không phân bổ giao dịch?'}
        detail={`${formatContractMoney(item.amount)} · ${item.bankReference} · ${decision === 'allocate' ? 'Máy chủ sẽ kiểm tra số tiền, tham chiếu và hóa đơn.' : reason}`}
        open={decision !== null}
        busy={mutation.busy}
        close={() => setDecision(null)}
        confirm={perform}
      />
    </Box>
  );
}
