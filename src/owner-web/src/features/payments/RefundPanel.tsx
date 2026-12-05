import { ValidatedInput } from '../../components/common/ValidatedForm';
import { LocalSamplePhotoButton } from '../../components/common/LocalSamplePhotoButton';
import { TextField } from '../../components/common/ValidatedForm';
import { ConfirmActionButton } from '../../components/common/ConfirmActionButton';
import { MoneyField } from '../../components/common/MoneyField';
import { useRef, useState } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  FormControlLabel,
  LinearProgress,
  MenuItem,
  Paper,
  Stack,
  Typography,
} from '@mui/material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../../../../packages/client-core/src/auth';
import { formatContractMoney, vnd } from '../../../../../packages/client-core/src/contracts';
import { formatInstant } from '../../../../../packages/client-core/src/localization';
import {
  refundError,
  type Refund,
  type MoveOutRefundPetition,
} from '../../../../../packages/client-core/src/refunds';
import { useRefundApi } from './useRefundApi';
import { settlementBlocker } from '../../../../../packages/client-core/src/useContractLifecycle';
import { PrivateEvidenceViewer } from '../../components/common/PrivateEvidenceViewer';
type RefundPanelProps = {
  sourceId: string;
  sourceKind?: 'Receipt' | 'SecurityDeposit' | 'HoldingDeposit';
  onChanged?: () => void;
};
function validDestination(petition: MoveOutRefundPetition) {
  return (
    !!petition.id &&
    !!petition.proposalId &&
    Number.isSafeInteger(petition.version) &&
    petition.version >= 0 &&
    !!petition.beneficiaryResidentId &&
    !!petition.recipientBankName?.trim() &&
    !!petition.recipientAccountHolder?.trim() &&
    /^\d{1,34}$/.test(petition.recipientAccountNumber) &&
    /^[1-9]\d*(?:\.0+)?$/.test(petition.amount)
  );
}
function sameRefundAmount(left: string, right: string) {
  return (
    typeof left === 'string' &&
    typeof right === 'string' &&
    left.replace(/\.0+$/, '') === right.replace(/\.0+$/, '')
  );
}
function samePetitionBinding(
  left?: MoveOutRefundPetition | null,
  right?: MoveOutRefundPetition | null,
) {
  if (!left || !right) return !left && !right;
  return (
    validDestination(left) &&
    validDestination(right) &&
    left.id === right.id &&
    left.proposalId === right.proposalId &&
    left.version === right.version &&
    left.beneficiaryResidentId === right.beneficiaryResidentId &&
    left.recipientBankName === right.recipientBankName &&
    left.recipientAccountNumber === right.recipientAccountNumber &&
    left.recipientAccountHolder === right.recipientAccountHolder &&
    sameRefundAmount(left.amount, right.amount)
  );
}
function PetitionDestination({ petition }: { petition: MoveOutRefundPetition }) {
  return (
    <Paper variant="outlined" sx={{ p: 1.5 }}>
      <Stack spacing={0.5}>
        <Typography variant="subtitle2">Tài khoản nhận hoàn theo đơn đã duyệt</Typography>
        <Typography>Ngân hàng: {petition.recipientBankName}</Typography>
        <Typography>Số tài khoản: {petition.recipientAccountNumber}</Typography>
        <Typography>Chủ tài khoản: {petition.recipientAccountHolder}</Typography>
        <Typography>Số tiền theo đơn: {formatContractMoney(petition.amount)}</Typography>
      </Stack>
    </Paper>
  );
}
export function RefundPanel(props: RefundPanelProps) {
  return (
    <RefundPanelContent key={`${props.sourceKind ?? 'Receipt'}:${props.sourceId}`} {...props} />
  );
}
function RefundPanelContent({ sourceId, sourceKind = 'Receipt', onChanged }: RefundPanelProps) {
  const api = useRefundApi(),
    { session } = useAuth(),
    cache = useQueryClient();
  const source = useQuery({
    queryKey: ['refund-source', session?.userId, sourceKind, sourceId],
    queryFn: ({ signal }) =>
      sourceKind !== 'Receipt' ? api.depositSource(sourceId, signal) : api.source(sourceId, signal),
  });
  const [person, setPerson] = useState(''),
    [amount, setAmount] = useState(''),
    [reason, setReason] = useState('');
  const [reviewedSource, setReviewedSource] = useState<string | null>(null),
    [destinationSource, setDestinationSource] = useState<string | null>(null),
    [beneficiarySource, setBeneficiarySource] = useState<string | null>(null),
    [zeroDeductionSource, setZeroDeductionSource] = useState<string | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const signature = source.data
    ? JSON.stringify([
        sourceId,
        sourceKind,
        source.data.financialReference,
        source.data.availableAmount,
        source.data.refundedAmount,
        source.data.reservedAmount,
        source.data.depositDeductions?.id,
        source.data.approvedDepositOffsets,
        source.data.maintenanceDeductions,
        source.data.beneficiaries.map((p) => p.id),
        source.data.externalBeneficiary?.attestationId,
        source.data.requests.map((r) => [r.id, r.version, r.executionIntent?.key]),
        source.data.moveOutPetition,
      ])
    : '';
  const checked = !!signature && reviewedSource === signature;
  const hasOffsets = [source.data?.approvedDepositOffsets, source.data?.maintenanceDeductions].some(
    (value) => !!value && !/^0(?:\.0+)?$/.test(value),
  );
  const depositConfirmed =
    sourceKind === 'Receipt' ||
    (beneficiarySource === signature && zeroDeductionSource === signature);
  const blocked = (source.data?.blockers?.length ?? 0) > 0;
  const petition = sourceKind === 'SecurityDeposit' ? source.data?.moveOutPetition : null;
  const destinationMatches =
    !petition ||
    (validDestination(petition) &&
      person === petition.beneficiaryResidentId &&
      sameRefundAmount(amount, petition.amount) &&
      destinationSource === signature);
  const key = useRef({ signature: '', value: crypto.randomUUID() }),
    lock = useRef(false);
  const changed = () => {
    key.current = { signature, value: crypto.randomUUID() };
    setReviewedSource(null);
    setBeneficiarySource(null);
    setZeroDeductionSource(null);
    setDestinationSource(null);
  };
  async function reload() {
    await Promise.all(
      [
        ['refund-source'],
        ['invoice-payment'],
        ['financial-report'],
        ['finance-ledger-sources'],
        ['tenant-refund-requests'],
        ['owner-move-out-completion-summary'],
      ].map((queryKey) => cache.invalidateQueries({ queryKey })),
    );
    onChanged?.();
  }
  async function create() {
    if (
      lock.current ||
      !checked ||
      !depositConfirmed ||
      blocked ||
      !destinationMatches ||
      source.isFetching
    )
      return;
    let value: string;
    try {
      value = vnd(amount, true);
    } catch {
      setError('Nhập số nguyên VND dương.');
      return;
    }
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      if (key.current.signature !== signature)
        key.current = { signature, value: crypto.randomUUID() };
      const body = {
        beneficiaryResidentId: person.startsWith('external:') ? null : person,
        ...(person.startsWith('external:')
          ? { externalPayerAttestationId: person.slice('external:'.length) }
          : {}),
        amount: value,
        reason,
        humanConfirmed: checked,
      };
      if (sourceKind !== 'Receipt') {
        if (!source.data?.financialReference) throw { code: 'refund_source_changed' };
        await api.createDeposit(
          sourceId,
          {
            refund: body,
            expectedFinancialReference: source.data.financialReference,
            beneficiaryVerified: beneficiarySource === signature,
            noDeductionsConfirmed:
              !source.data.depositDeductions && !hasOffsets && zeroDeductionSource === signature,
            ...(source.data.depositDeductions
              ? {
                  expectedDeductionPlanId: source.data.depositDeductions.id,
                  deductionsConfirmed: zeroDeductionSource === signature,
                }
              : hasOffsets
                ? { deductionsConfirmed: zeroDeductionSource === signature }
                : {}),
          },
          key.current.value,
        );
      } else await api.create(sourceId, body, key.current.value);
      changed();
      setAmount('');
      setReason('');
      await reload();
    } catch (e) {
      setError(refundError(e));
      if ((e as { status?: number })?.status === 409) {
        setReviewedSource(null);
        setBeneficiarySource(null);
        setZeroDeductionSource(null);
        setDestinationSource(null);
        await reload();
      }
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <Stack spacing={2}>
      <Typography variant="h6">
        {sourceKind === 'HoldingDeposit'
          ? 'Hoàn cọc giữ chỗ do không cung cấp được phòng'
          : sourceKind === 'SecurityDeposit'
            ? hasOffsets
              ? 'Hoàn phần cọc còn lại sau cấn trừ'
              : source.data?.depositDeductions
                ? 'Hoàn cọc theo quyết định khấu trừ'
                : 'Hoàn cọc không khấu trừ'
            : 'Hoàn tiền thừa từ giao dịch'}
      </Typography>
      <Alert severity="info">
        Owner tự thực hiện chuyển khoản hoàn bên ngoài. BHOME chỉ ghi nhận sau khi Owner đối chiếu
        sao kê; không tự chuyển tiền.
      </Alert>
      {source.isFetching && <LinearProgress />}
      {(error || source.error) && (
        <Alert severity="error">{error || refundError(source.error)}</Alert>
      )}
      <Button onClick={() => void source.refetch()}>Tải lại nguồn hoàn tiền</Button>
      {source.data && !source.error && (
        <>
          {source.data.isDevelopmentDemo && (
            <Alert severity="warning">
              Dữ liệu tổng hợp Development/Testing. Không chuyển tiền thật.
            </Alert>
          )}
          <Typography>
            {sourceKind !== 'Receipt' ? 'Cọc đã xác minh' : 'Tiền thừa ban đầu'}:{' '}
            {sourceKind !== 'Receipt'
              ? source.data.verifiedDepositAmount == null
                ? 'Chờ đối chiếu'
                : formatContractMoney(source.data.verifiedDepositAmount)
              : formatContractMoney(source.data.excessAmount)}{' '}
            · Đã hoàn: {formatContractMoney(source.data.refundedAmount)} · Đang giữ chỗ:{' '}
            {formatContractMoney(source.data.reservedAmount)}
          </Typography>
          <Typography>
            Còn có thể lập yêu cầu:{' '}
            {source.data.availableAmount === null
              ? 'Chờ đối chiếu'
              : formatContractMoney(source.data.availableAmount)}
          </Typography>
          {source.data.blockers?.map((b) => (
            <Alert severity="warning" key={b}>
              {settlementBlocker(b)}
            </Alert>
          ))}
          {petition &&
            (validDestination(petition) ? (
              <PetitionDestination petition={petition} />
            ) : (
              <Alert severity="error">
                Thông tin tài khoản theo đơn hoàn cọc chưa hợp lệ. Tải lại để đối chiếu.
              </Alert>
            ))}
          {source.data.depositDeductions && (
            <Paper variant="outlined" sx={{ p: 2 }}>
              <Typography>
                Khấu trừ đã duyệt phiên bản {source.data.depositDeductions.version}:{' '}
                {formatContractMoney(source.data.depositDeductions.total)}
              </Typography>
              {source.data.depositDeductions.items.map((item, index) => (
                <Typography key={index}>
                  {item.description}: {formatContractMoney(item.amount)}
                </Typography>
              ))}
            </Paper>
          )}
          {sourceKind !== 'Receipt' && (
            <Alert severity="info">
              {sourceKind === 'SecurityDeposit'
                ? 'Owner đối chiếu thỏa thuận hợp đồng và xác nhận người nhận phần cọc còn lại. Danh sách không tự chọn người đại diện hoặc người đã nộp cọc.'
                : 'Danh sách là người ở đủ điều kiện, không xác định ai đã nộp cọc. Owner phải đối chiếu bằng chứng nộp cọc trước khi chọn người nhận.'}
            </Alert>
          )}
          {source.data.beneficiaries.length === 0 && !source.data.externalBeneficiary ? (
            <Alert severity="warning">
              {sourceKind === 'SecurityDeposit'
                ? 'Chưa có người nhận đủ điều kiện trong danh sách. Owner cần làm rõ người nhận theo thỏa thuận hợp đồng.'
                : 'Chưa có người nhận hoàn đủ điều kiện. Cần xác minh nguồn và người nhận trước khi lập yêu cầu hoàn.'}
            </Alert>
          ) : (
            <>
              <TextField
                select
                label="Người nhận hoàn đã xác minh"
                value={person}
                disabled={busy}
                onChange={(e) => {
                  setPerson(e.target.value);
                  changed();
                }}
              >
                <MenuItem value="">Chọn người nhận hoàn đã xác minh</MenuItem>
                {source.data.beneficiaries.map((p) => (
                  <MenuItem key={p.id} value={p.id}>
                    {p.label}
                  </MenuItem>
                ))}
                {source.data.externalBeneficiary && (
                  <MenuItem value={`external:${source.data.externalBeneficiary.attestationId}`}>
                    {source.data.externalBeneficiary.label} · Người nhận bên ngoài đã xác minh
                  </MenuItem>
                )}
              </TextField>
              <MoneyField
                label="Số tiền yêu cầu hoàn (VND)"
                value={amount}
                disabled={busy}
                onValueChange={(raw) => {
                  setAmount(raw);
                  changed();
                }}
              />
              <TextField
                label="Lý do yêu cầu hoàn"
                value={reason}
                disabled={busy}
                onChange={(e) => {
                  setReason(e.target.value);
                  changed();
                }}
              />
              <FormControlLabel
                control={
                  <Checkbox
                    checked={checked}
                    disabled={busy}
                    onChange={(e) => setReviewedSource(e.target.checked ? signature : null)}
                  />
                }
                label={
                  sourceKind === 'SecurityDeposit'
                    ? 'Tôi xác nhận nguồn tiền và người nhận hoàn theo thỏa thuận hợp đồng'
                    : 'Tôi xác nhận nguồn tiền và người nhận hoàn theo bằng chứng'
                }
              />
              {petition && validDestination(petition) && (
                <FormControlLabel
                  control={
                    <Checkbox
                      checked={destinationSource === signature}
                      disabled={
                        busy ||
                        person !== petition.beneficiaryResidentId ||
                        !sameRefundAmount(amount, petition.amount)
                      }
                      onChange={(e) => setDestinationSource(e.target.checked ? signature : null)}
                    />
                  }
                  label="Tôi đã đối chiếu đúng ngân hàng, số tài khoản, chủ tài khoản và số tiền theo đơn đã duyệt"
                />
              )}
              {sourceKind !== 'Receipt' && (
                <>
                  <FormControlLabel
                    control={
                      <Checkbox
                        checked={beneficiarySource === signature}
                        disabled={busy}
                        onChange={(e) => setBeneficiarySource(e.target.checked ? signature : null)}
                      />
                    }
                    label={
                      sourceKind === 'SecurityDeposit'
                        ? 'Tôi đã đối chiếu thỏa thuận hợp đồng và xác nhận người nhận hoàn cọc'
                        : 'Tôi đã đối chiếu bằng chứng nộp cọc và xác minh người nhận là người nộp'
                    }
                  />
                  <FormControlLabel
                    control={
                      <Checkbox
                        checked={zeroDeductionSource === signature}
                        disabled={busy}
                        onChange={(e) =>
                          setZeroDeductionSource(e.target.checked ? signature : null)
                        }
                      />
                    }
                    label={
                      hasOffsets
                        ? source.data.maintenanceDeductions &&
                          !/^0(?:\.0+)?$/.test(source.data.maintenanceDeductions)
                          ? 'Tôi đã đối chiếu các khoản cấn trừ và bồi thường đã duyệt, xác nhận chỉ hoàn phần cọc còn lại'
                          : `Tôi đã đối chiếu ${formatContractMoney(source.data.approvedDepositOffsets ?? '0')} cấn trừ đã duyệt và chỉ hoàn phần cọc còn lại`
                        : source.data.depositDeductions
                          ? 'Tôi đã đọc quyết định khấu trừ đã duyệt và xác nhận chỉ hoàn phần còn lại'
                          : 'Tôi xác nhận hoàn cọc không khấu trừ, không còn phí hoặc nghĩa vụ chờ xử lý'
                    }
                  />
                </>
              )}
              <ConfirmActionButton
                title="Tạo yêu cầu hoàn tiền"
                description={`${source.data.beneficiaries.find((p) => p.id === person)?.label ?? source.data.externalBeneficiary?.label ?? 'Người nhận đã xác minh'} · ${amount ? formatContractMoney(amount) : 'Chưa có số tiền'} · ${reason}. Bước này tạo yêu cầu; tiền chưa được chuyển cho người nhận.`}
                confirmationKey={JSON.stringify([source.data, person, amount, reason, checked])}
                disabled={
                  busy ||
                  source.isFetching ||
                  !checked ||
                  !depositConfirmed ||
                  !destinationMatches ||
                  blocked ||
                  !(
                    source.data.beneficiaries.some((p) => p.id === person) ||
                    (sourceKind === 'Receipt' &&
                      source.data.externalBeneficiary &&
                      person === `external:${source.data.externalBeneficiary.attestationId}`)
                  ) ||
                  !amount ||
                  !reason.trim() ||
                  source.data.availableAmount === null ||
                  /^0(?:\.0+)?$/.test(source.data.availableAmount)
                }
                onConfirm={create}
              >
                Lập yêu cầu hoàn tiền
              </ConfirmActionButton>
            </>
          )}
          {source.data.requests.map((row) => (
            <RefundItem
              key={JSON.stringify([
                row.id,
                row.version,
                row.executionIntent?.key,
                source.data.financialReference,
                row.moveOutPetition?.id,
                row.moveOutPetition?.version,
                petition?.id,
                petition?.version,
              ])}
              row={row}
              saved={reload}
              blocked={
                blocked || source.isFetching || !samePetitionBinding(row.moveOutPetition, petition)
              }
            />
          ))}
        </>
      )}
    </Stack>
  );
}
const status: Record<string, string> = {
  REQUESTED: 'Chờ duyệt',
  APPROVED: 'Đã duyệt, chờ ghi nhận hoàn',
  REJECTED: 'Đã từ chối',
  COMPLETED: 'Đã ghi nhận hoàn',
};
function RefundItem({
  row,
  saved,
  blocked,
}: {
  row: Refund;
  saved: () => Promise<void>;
  blocked: boolean;
}) {
  const api = useRefundApi();
  const [reason, setReason] = useState(row.executionIntent?.reason ?? ''),
    [checked, setChecked] = useState(false),
    [destinationConfirmed, setDestinationConfirmed] = useState(false);
  const petition = row.moveOutPetition;
  const destinationValid =
    !petition ||
    (validDestination(petition) &&
      petition.beneficiaryResidentId === row.beneficiaryResidentId &&
      sameRefundAmount(row.amount, petition.amount));
  const destinationReady = destinationValid && (!petition || destinationConfirmed);
  const [reference, setReference] = useState(row.executionIntent?.externalReference ?? ''),
    [date, setDate] = useState('');
  const [file, setFile] = useState<File | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const lock = useRef(false),
    key = useRef(row.executionIntent?.key ?? crypto.randomUUID());
  const changed = () => {
    if (!row.executionIntent) key.current = crypto.randomUUID();
    setChecked(false);
    setDestinationConfirmed(false);
  };
  async function perform(approve?: boolean) {
    if (lock.current || !checked || ((blocked || !destinationReady) && approve !== false)) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      if (row.status === 'REQUESTED')
        await api.decide(
          row.id,
          {
            expectedVersion: row.version,
            approve: approve === true,
            reason,
            humanConfirmed: checked,
          },
          key.current,
        );
      else {
        if (
          !file ||
          !['image/png', 'image/jpeg'].includes(file.type) ||
          file.size === 0 ||
          file.size > 5 * 1024 * 1024
        )
          throw new Error('file');
        if (row.executionIntent) {
          const bytes = new Uint8Array(await file.arrayBuffer());
          try {
            const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)))
              .map((b) => b.toString(16).padStart(2, '0'))
              .join('')
              .toUpperCase();
            if (
              hash !== row.executionIntent.sha256 ||
              file.size !== row.executionIntent.length ||
              file.type !== row.executionIntent.contentType
            )
              throw new Error('file');
          } finally {
            bytes.fill(0);
          }
        }
        await api.execute(
          row.id,
          {
            expectedVersion: row.version,
            executedAt: row.executionIntent?.executedAt ?? new Date(date + '+07:00').toISOString(),
            externalReference: reference,
            reason,
            humanConfirmed: checked,
          },
          file,
          key.current,
        );
      }
      setChecked(false);
      await saved();
    } catch (e) {
      setError(
        e instanceof Error && e.message === 'file'
          ? 'Chọn đúng ảnh PNG/JPEG tối đa 5 MB; khi phục hồi phải dùng ảnh đã gửi.'
          : refundError(e),
      );
      await saved();
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      <Stack spacing={1}>
        <Typography>
          {status[row.status]} · {formatContractMoney(row.amount)} · {row.beneficiaryLabel}
        </Typography>
        <Typography>Lý do yêu cầu: {row.reason}</Typography>
        {petition &&
          (destinationValid ? (
            <PetitionDestination petition={petition} />
          ) : (
            <Alert severity="error">
              Tài khoản theo đơn hoàn không khớp khoản hoàn đã phân loại. Cần đối chiếu lại.
            </Alert>
          ))}
        {row.history.map((event, index) => (
          <Typography key={index} variant="body2">
            {formatInstant(event.at)} · {event.reason}
          </Typography>
        ))}
        {row.externalReference && <Typography>Tham chiếu hoàn: {row.externalReference}</Typography>}
        {row.status === 'COMPLETED' && (
          <PrivateEvidenceViewer
            label="Chứng từ hoàn tiền"
            filename="chung-tu-hoan"
            fetchBlob={(signal) => api.evidence(row.id, signal)}
            fetchImageVariant={(signal, variant) => api.evidence(row.id, signal, variant)}
            errorMessage={refundError}
          />
        )}
        {row.executionIntent && (
          <Alert severity="warning">
            Chưa hoàn tất lưu chứng từ. Dùng đúng ảnh đã gửi và thông tin đang chờ để phục hồi.
          </Alert>
        )}
        {(row.status === 'REQUESTED' || row.status === 'APPROVED') && (
          <>
            <TextField
              label="Lý do quyết định / xác minh hoàn"
              disabled={busy || !!row.executionIntent}
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                changed();
              }}
            />
            {row.status === 'APPROVED' && (
              <>
                <TextField
                  label="Tham chiếu giao dịch hoàn trên sao kê"
                  disabled={busy || !!row.executionIntent}
                  value={reference}
                  onChange={(e) => {
                    setReference(e.target.value);
                    changed();
                  }}
                />
                {row.executionIntent ? (
                  <Typography>
                    Giao dịch đã khai: {formatInstant(row.executionIntent.executedAt)}
                  </Typography>
                ) : (
                  <TextField
                    label="Thời gian hoàn thực tế (giờ Việt Nam)"
                    type="datetime-local"
                    value={date}
                    disabled={busy}
                    slotProps={{ inputLabel: { shrink: true }, htmlInput: { step: 0.001 } }}
                    onChange={(e) => {
                      setDate(e.target.value);
                      changed();
                    }}
                  />
                )}
                <Typography variant="body2">
                  Chứng từ PNG/JPEG tối đa 5 MB. Không tải giấy tờ tùy thân hoặc thông tin đăng
                  nhập.
                </Typography>
                <ValidatedInput
                  type="file"
                  accept="image/png,image/jpeg"
                  aria-label="Chứng từ giao dịch hoàn"
                  disabled={busy}
                  onChange={(e) => {
                    setFile(e.target.files?.[0] ?? null);
                    changed();
                  }}
                />
                <LocalSamplePhotoButton
                  disabled={busy}
                  onSelect={(file) => {
                    setFile(file);
                    changed();
                  }}
                />
              </>
            )}
            <FormControlLabel
              control={
                <Checkbox
                  checked={checked}
                  disabled={busy}
                  onChange={(e) => setChecked(e.target.checked)}
                />
              }
              label={
                row.status === 'REQUESTED'
                  ? 'Tôi đã kiểm tra nguồn, số tiền và người nhận trước khi quyết định'
                  : 'Tôi đã đối chiếu sao kê, xác minh giao dịch hoàn thực sự hoàn tất đúng người nhận'
              }
            />
            {petition && destinationValid && (
              <FormControlLabel
                control={
                  <Checkbox
                    checked={destinationConfirmed}
                    disabled={busy}
                    onChange={(e) => setDestinationConfirmed(e.target.checked)}
                  />
                }
                label="Tôi đã kiểm tra đúng tài khoản nhận hoàn theo đơn đã duyệt"
              />
            )}
            {row.status === 'REQUESTED' ? (
              <Stack direction="row" spacing={1}>
                <ConfirmActionButton
                  title="Duyệt yêu cầu hoàn tiền"
                  description={`${row.beneficiaryLabel} · ${formatContractMoney(row.amount)} · ${reason}. Owner cần chuyển khoản bên ngoài và lưu chứng từ để hoàn tất.`}
                  confirmationKey={JSON.stringify([row, reason, checked])}
                  disabled={busy || blocked || !destinationReady || !checked || !reason.trim()}
                  onConfirm={() => perform(true)}
                >
                  Duyệt yêu cầu hoàn
                </ConfirmActionButton>
                <ConfirmActionButton
                  title="Từ chối hoàn tiền"
                  description={`${row.beneficiaryLabel} · ${formatContractMoney(row.amount)}. Lý do từ chối hoàn: ${reason}`}
                  confirmationKey={JSON.stringify([row, reason, checked])}
                  disabled={busy || !checked || !reason.trim()}
                  onConfirm={() => perform(false)}
                >
                  Từ chối hoàn
                </ConfirmActionButton>
              </Stack>
            ) : (
              <ConfirmActionButton
                title="Ghi nhận đã chuyển tiền hoàn"
                description={`${row.beneficiaryLabel} · ${formatContractMoney(row.amount)} · tham chiếu ${reference} · ${date} (giờ Việt Nam). Chỉ xác nhận sau khi đã chuyển tiền thực tế và kiểm tra ảnh chứng từ.`}
                confirmationKey={JSON.stringify([
                  row,
                  reason,
                  checked,
                  reference,
                  date,
                  file?.name,
                  file?.size,
                ])}
                disabled={
                  busy ||
                  blocked ||
                  !destinationReady ||
                  !checked ||
                  !reason.trim() ||
                  !reference ||
                  !file ||
                  (!date && !row.executionIntent)
                }
                onConfirm={() => perform()}
              >
                Ghi nhận giao dịch hoàn đã thực hiện
              </ConfirmActionButton>
            )}
          </>
        )}
        {error && <Alert severity="error">{error}</Alert>}
      </Stack>
    </Paper>
  );
}
