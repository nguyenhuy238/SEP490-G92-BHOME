import React, { useEffect, useRef, useState } from 'react';
import { Checkbox, Text } from 'react-native-paper';
import { useSession } from '../../lib/SessionProvider';
import { Action, Box, Heading, ui } from '../../components/WorkspaceKit';
import { ChoiceField, Input } from '../../components/WorkflowControls';
import { ContractEvidence } from '../contracts/ContractEvidence';
import { randomUUID } from '../../lib/randomUUID';
import { moveInHandover, type MoveInDraft } from '../../services/moveInHandover';
import {
  contractError,
  formatContractMoney,
  mutationKeys,
  previewEarlyTerminationCharges,
  type ContractClient,
  type FinalInspection,
  type MoveOut,
  type MoveOutProposalPreview,
  type MoveOutProposalCharge,
  type SettlementSummary,
  type ContractView,
} from '../../../../../packages/client-core/src/contracts';
import {
  moveOutCompletionReady,
  type ForcedSettlement,
} from '../../../../../packages/client-core/src/moveOutCompletion';
import { colors } from '../../theme/theme';

type Source = MoveOutProposalPreview['items'][number] & {
  kind: MoveOutProposalCharge['kind'];
  chargeable: boolean;
  baselineEvidenceIds?: string[];
};
type Preview = Omit<MoveOutProposalPreview, 'items'> & {
  forcedSettlement?: ForcedSettlement | null;
  inspectionId: string;
  inspectionVersion: number | string;
  baselineContractId?: string | null;
  items: Source[];
};
type Draft = { amount: string; reason: string };
type Body = {
  expectedReference: string;
  inspectionId: string;
  inspectionVersion: number;
  items: MoveOutProposalCharge[];
  note: string | null;
  earlyTerminationDepositReturn?: string;
};
const operation = 'move-out/receivables/proposal';
const statuses: Record<Preview['status'], string> = {
  None: 'Chưa gửi đề xuất',
  PendingTenant: 'Chờ khách thuê phản hồi',
  Disputed: 'Khách thuê yêu cầu xem xét lại',
  Outdated: 'Dữ liệu đã thay đổi',
  Accepted: 'Khách thuê đã đồng ý',
  Issued: 'Đã phát hành phí',
};
const keyOf = (item: Pick<Source, 'kind' | 'assetId' | 'roomCheckCode' | 'accessType'>) =>
  [item.kind, item.assetId ?? item.roomCheckCode ?? item.accessType ?? ''].join(':');
function integer(value: string | null | undefined): bigint | null {
  return typeof value === 'string' && /^(0|[1-9]\d*)(?:\.0+)?$/.test(value)
    ? BigInt(value.split('.')[0]!)
    : null;
}
const money = (value: string | null | undefined) =>
  integer(value) === null ? 'Chưa xác minh' : formatContractMoney(integer(value)!.toString());
function validSource(item: Source) {
  return (
    (item.kind === 'Asset' && !!item.assetId && !item.roomCheckCode && !item.accessType) ||
    (item.kind === 'RoomCheck' && !!item.roomCheckCode && !item.assetId && !item.accessType) ||
    (item.kind === 'Access' &&
      item.accessType === 'RoomKey' &&
      !item.assetId &&
      !item.roomCheckCode)
  );
}
function openingPhotos(
  source: Source,
  inspection: FinalInspection,
  openingDraft: MoveInDraft | null,
) {
  const fromDraft =
    source.kind === 'RoomCheck'
      ? openingDraft?.roomChecks?.find((item) => item.code === source.roomCheckCode)?.evidenceIds
      : source.kind === 'Asset'
        ? openingDraft?.assets?.find((item) => item.id === source.assetId)?.evidenceIds
        : openingDraft?.keyEvidenceIds;
  if (fromDraft?.length) return { ids: fromDraft, draft: true };
  const fallback =
    source.kind === 'RoomCheck'
      ? inspection.baseline?.roomChecks?.find((item) => item.code === source.roomCheckCode)
          ?.evidenceIds
      : source.kind === 'Asset'
        ? inspection.baseline?.assets?.find((item) => item.id === source.assetId)?.evidenceIds
        : inspection.baseline?.keyEvidenceIds;
  return {
    ids: source.baselineEvidenceIds?.length ? source.baselineEvidenceIds : (fallback ?? []),
    draft: false,
  };
}
// Preview DTO serializes numbers as strings, including the inspection version.
// Accept only an exact, canonical positive integer; never coerce malformed values.
function matchesInspectionVersion(value: unknown, version: number) {
  return (
    Number.isSafeInteger(version) && version > 0 && (value === version || value === String(version))
  );
}
function isReady(moveOut: MoveOut, inspection?: FinalInspection) {
  return (
    !!inspection?.id &&
    inspection.version > 0 &&
    inspection.ownerDecision !== 'Reinspection' &&
    ['Inspected', 'PendingSettlement', 'Settled', 'Completed'].includes(moveOut.status)
  );
}

export function OwnerMoveOutDecisions({
  api,
  id,
  moveOut,
  inspection,
  summary,
  initialPaymentRequired,
  onChanged,
}: {
  api: ContractClient;
  id: string;
  moveOut: MoveOut;
  inspection?: FinalInspection;
  summary?: SettlementSummary | null;
  initialPaymentRequired?: boolean;
  onChanged: () => void;
}) {
  const { session } = useSession();
  const userId = session?.userId;
  const allowed = !!session?.roles.includes('Owner') && isReady(moveOut, inspection);
  const [revision, setRevision] = useState(0);
  const [keys] = useState(() => mutationKeys(randomUUID));
  const [result, setResult] = useState<{
    api: ContractClient;
    id: string;
    revision: number;
    inspectionId: string;
    version: number;
    userId: string | undefined;
    view: Preview | null;
    openingDraft: MoveInDraft | null;
    evidenceError: string;
    error: string;
  } | null>(null);
  const inspectionId = inspection?.id ?? '';
  const version = inspection?.version ?? 0;
  useEffect(() => {
    if (!allowed) return;
    const controller = new AbortController();
    const request = { api, id, revision, inspectionId, version, userId };
    void Promise.allSettled([
      api.transport<Preview>('/api/v1/contracts/' + encodeURIComponent(id) + '/' + operation, {
        signal: controller.signal,
      }),
      moveInHandover(api).get(id, controller.signal),
    ]).then(([preview, draft]) => {
      if (controller.signal.aborted) return;
      setResult({
        ...request,
        view: preview.status === 'fulfilled' ? preview.value : null,
        error: preview.status === 'rejected' ? contractError(preview.reason) : '',
        openingDraft:
          draft.status === 'fulfilled' && draft.value?.contractId === id ? draft.value : null,
        evidenceError:
          draft.status === 'rejected' && (draft.reason as { status?: number })?.status !== 404
            ? contractError(draft.reason)
            : '',
      });
    });
    return () => controller.abort();
  }, [allowed, api, id, revision, inspectionId, version, userId]);
  if (!allowed || !inspection) return null;
  const current =
    result?.api === api &&
    result.id === id &&
    result.revision === revision &&
    result.inspectionId === inspectionId &&
    result.version === version &&
    result.userId === userId
      ? result
      : null;
  const view = current?.view;
  const matches =
    view?.contractId === id &&
    view.inspectionId === inspectionId &&
    matchesInspectionVersion(view.inspectionVersion, version) &&
    !!view.reference &&
    !!view.forced === !!moveOut.isForced &&
    Array.isArray(view.items);
  return (
    <Box>
      <Heading
        title={moveOut.isForced ? 'Quyết toán trả phòng bắt buộc' : 'Đề xuất quyết toán trả phòng'}
      />
      {!current && <Text>Đang tải dữ liệu phí từ máy chủ…</Text>}
      {!!current?.error && (
        <Text accessibilityRole="alert" style={ui.red}>
          {current.error}
        </Text>
      )}
      {!!view && !matches && (
        <Text accessibilityRole="alert" style={ui.red}>
          Dữ liệu kiểm kê đã thay đổi hoặc không đủ điều kiện. Tải lại để đối chiếu.
        </Text>
      )}
      {view && matches ? (
        <ProposalForm
          key={
            userId +
            ':' +
            view.reference +
            ':' +
            (view.latestProposal?.id ?? '') +
            ':' +
            view.status
          }
          api={api}
          id={id}
          view={view}
          moveOut={moveOut}
          inspection={inspection}
          openingDraft={current.openingDraft}
          evidenceError={current.evidenceError}
          keys={keys}
          refresh={() => setRevision((n) => n + 1)}
          onChanged={() => {
            if (moveOut.isForced) setRevision((n) => n + 1);
            onChanged();
          }}
        />
      ) : (
        <Action secondary disabled={!current} onPress={() => setRevision((n) => n + 1)}>
          Tải lại dữ liệu phí
        </Action>
      )}
      {view &&
        matches &&
        summary &&
        moveOutCompletionReady(id, moveOut, inspection, view, summary, initialPaymentRequired) && (
          <CompletionForm
            key={JSON.stringify([
              userId,
              id,
              moveOut.version,
              inspection.id,
              inspection.version,
              view.reference,
              view.latestProposal?.id,
              view.forcedSettlement?.reference,
              summary.reference,
            ])}
            api={api}
            id={id}
            inspection={inspection}
            summary={summary}
            forced={!!moveOut.isForced}
            keys={keys}
            onChanged={() => {
              setRevision((n) => n + 1);
              onChanged();
            }}
          />
        )}
      {view &&
        matches &&
        view.latestProposal?.tenantFeedback?.confirmed === true &&
        summary?.resolved === false &&
        moveOut.status !== 'Completed' && (
          <Text>Chưa thể hoàn tất trả phòng: còn nghĩa vụ tài chính cần xử lý.</Text>
        )}
    </Box>
  );
}

function CompletionForm({
  api,
  id,
  inspection,
  summary,
  forced,
  keys,
  onChanged,
}: {
  api: ContractClient;
  id: string;
  inspection: FinalInspection;
  summary: SettlementSummary;
  forced: boolean;
  keys: ReturnType<typeof mutationKeys>;
  onChanged: () => void;
}) {
  const [disposition, setDisposition] = useState('');
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const lock = useRef(false);
  const valid = summary.otherActiveContracts || ['Available', 'Unavailable'].includes(disposition);
  async function complete() {
    if (lock.current || done || !checked || !valid) return;
    lock.current = true;
    setBusy(true);
    setError('');
    const body = {
      actualEndDate: inspection.observed.date,
      roomDisposition: summary.otherActiveContracts ? null : disposition,
    };
    const scope = id + '/move-out/complete';
    try {
      const result = await api.mutate<ContractView>(
        id,
        'move-out/complete',
        body,
        keys.get(scope, body),
      );
      if (result?.status !== 'Terminated' || result.id !== id)
        throw new Error('Máy chủ chưa xác nhận kết thúc hợp đồng.');
      keys.confirmed(scope, body);
      setDone(true);
      onChanged();
    } catch (cause) {
      setError(contractError(cause));
      setChecked(false);
      if ((cause as { status?: number })?.status === 409) onChanged();
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <Box>
      <Heading title="Hoàn tất trả phòng" />
      <Text>Ngày kết thúc thực tế: {inspection.observed.date}</Text>
      {forced && (
        <Text>
          Các khoản còn nợ và cọc còn lại vẫn được theo dõi; hoàn tất không xác nhận đã thanh toán
          hoặc hoàn tiền.
        </Text>
      )}
      {summary.otherActiveContracts ? (
        <Text>Phòng còn người thuê khác; máy chủ giữ trạng thái Đang thuê.</Text>
      ) : (
        <ChoiceField
          label="Trạng thái phòng sau trả phòng"
          value={disposition}
          options={[
            { id: 'Available', label: 'Có thể cho thuê lại' },
            { id: 'Unavailable', label: 'Chưa cho thuê · cần bảo trì / kiểm tra' },
          ]}
          disabled={busy || done}
          onChange={(value) => {
            setDisposition(value);
            setChecked(false);
          }}
        />
      )}
      <Checkbox.Item
        mode="android"
        label="Tôi xác nhận hoàn tất trả phòng và kết thúc hợp đồng"
        status={checked ? 'checked' : 'unchecked'}
        disabled={busy || done}
        onPress={() => setChecked((value) => !value)}
      />
      {!!error && (
        <Text accessibilityRole="alert" style={ui.red}>
          {error}
        </Text>
      )}
      <Action disabled={busy || done || !checked || !valid} onPress={() => void complete()}>
        Hoàn tất trả phòng
      </Action>
    </Box>
  );
}

function ProposalForm({
  api,
  id,
  view,
  moveOut,
  inspection,
  openingDraft,
  evidenceError,
  keys,
  refresh,
  onChanged,
}: {
  api: ContractClient;
  id: string;
  view: Preview;
  moveOut: MoveOut;
  inspection: FinalInspection;
  openingDraft: MoveInDraft | null;
  evidenceError: string;
  keys: ReturnType<typeof mutationKeys>;
  refresh: () => void;
  onChanged: () => void;
}) {
  const { session } = useSession();
  const [charges, setCharges] = useState<Record<string, Draft>>(() =>
    Object.fromEntries(
      (view.forcedSettlement?.forcedItems ?? view.latestProposal?.items ?? []).map((item) => [
        keyOf(item),
        {
          amount: integer(item.amount)?.toString() ?? item.amount,
          reason: item.reason,
        },
      ]),
    ),
  );
  const [note, setNote] = useState(
    view.forcedSettlement?.forcedReason ?? view.latestProposal?.note ?? '',
  );
  const [depositReturn, setDepositReturn] = useState(
    view.status === 'Outdated'
      ? '0'
      : (integer(
          view.latestProposal?.earlyTerminationDepositReturn ??
            view.approvedEarlyTerminationDepositReturn,
        )?.toString() ?? '0'),
  );
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);
  const [stale, setStale] = useState(false);
  const lock = useRef(false);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const proposal = view.latestProposal;
  const forced = view.forced === true;
  const earlyTermination = view.tenantEarlyTermination === true && !forced;
  const forcedSettlement = forced ? view.forcedSettlement : null;
  const mutationOperation = forced ? 'move-out/receivables/forced-close' : operation;
  const settlement = proposal?.issuedSettlement ?? proposal?.tenantFeedback?.settlement;
  const editable =
    session?.roles.includes('Owner') &&
    moveOut.status === 'Inspected' &&
    (forced ? !forcedSettlement && proposal === null : !moveOut.isForced) &&
    ['None', 'Disputed', 'Outdated'].includes(view.status) &&
    proposal?.tenantFeedback?.confirmed !== true &&
    !sent &&
    !stale;
  const sources = view.items.filter((item) => item.chargeable === true && validSource(item));
  const sourceKeys = new Set(sources.map(keyOf));
  const entries: MoveOutProposalCharge[] = [];
  let valid =
    view.items.every((item) => !item.chargeable || validSource(item)) &&
    sourceKeys.size === sources.length &&
    note.trim().length <= 2000;
  for (const item of sources) {
    const draft = charges[keyOf(item)] ?? { amount: '', reason: '' };
    const value = draft.amount === '' ? 0n : integer(draft.amount);
    if (value === null || value >= 1000000000000000000n) {
      valid = false;
      continue;
    }
    if (value === 0n) continue;
    if (!draft.reason.trim() || draft.reason.trim().length > 2000) valid = false;
    entries.push({
      kind: item.kind,
      ...(item.kind === 'Asset' ? { assetId: item.assetId } : {}),
      ...(item.kind === 'RoomCheck' ? { roomCheckCode: item.roomCheckCode } : {}),
      ...(item.kind === 'Access' ? { accessType: item.accessType } : {}),
      amount: value.toString(),
      reason: draft.reason.trim(),
    });
  }
  // A prior charge that is no longer eligible must be explicitly dropped by Owner.
  const removed = Object.entries(charges).filter(
    ([key, draft]) => !sourceKeys.has(key) && !!draft.amount && draft.amount !== '0',
  );
  const rawAutomatic = forcedSettlement
    ? forcedSettlement.forcedAutomaticCharges
    : editable
      ? view.automaticCharges
      : (proposal?.automaticCharges ?? view.automaticCharges);
  const deposit = integer(
    editable ? view.availableDeposit : (proposal?.availableDeposit ?? view.availableDeposit),
  );
  const returned = integer(depositReturn);
  const adjusted =
    earlyTermination && editable && Array.isArray(rawAutomatic)
      ? previewEarlyTerminationCharges(rawAutomatic, deposit, returned)
      : rawAutomatic;
  const automatic = adjusted ?? rawAutomatic;
  const autoReady =
    adjusted !== null &&
    Array.isArray(automatic) &&
    automatic.every(
      (item) =>
        integer(item.amount) !== null &&
        integer(item.prepaidRentApplied ?? '0') !== null &&
        integer(item.prepaidRentApplied ?? '0')! <= integer(item.amount)! &&
        Array.isArray(item.missingInputs) &&
        !item.missingInputs.length,
    );
  const outstanding = integer(
    editable
      ? view.existingOutstanding
      : (proposal?.existingOutstanding ?? view.existingOutstanding),
  );
  const forcedAmounts =
    forcedSettlement?.forcedItems && forcedSettlement.forcedAutomaticCharges
      ? [...forcedSettlement.forcedItems, ...forcedSettlement.forcedAutomaticCharges].map((item) =>
          integer(item.amount),
        )
      : null;
  const total = forcedSettlement
    ? forcedAmounts && forcedAmounts.every((amount) => amount !== null)
      ? forcedAmounts.reduce<bigint>((sum, amount) => sum + (amount ?? 0n), 0n)
      : null
    : editable
      ? autoReady && valid && !removed.length
        ? entries.reduce((sum, item) => sum + BigInt(item.amount), 0n) +
          automatic!.reduce((sum, item) => sum + integer(item.amount)!, 0n)
        : null
      : integer(proposal?.totalCharges);
  const balance =
    deposit === null || outstanding === null || total === null
      ? null
      : deposit -
        total -
        outstanding +
        (automatic?.reduce(
          (sum, item) => sum + (integer(item.prepaidRentApplied ?? '0') ?? 0n),
          0n,
        ) ?? 0n);
  const canSend =
    editable &&
    valid &&
    autoReady &&
    deposit !== null &&
    outstanding !== null &&
    integer(view.verifiedDeposit) !== null &&
    removed.length === 0 &&
    entries.length <= 250 &&
    !evidenceError &&
    checked &&
    !busy;
  function edit(key: string, patch: Partial<Draft>) {
    setCharges((previous) => ({
      ...previous,
      [key]: { ...(previous[key] ?? { amount: '', reason: '' }), ...patch },
    }));
    setChecked(false);
  }
  async function send() {
    if (!canSend || lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    const body: Body = {
      expectedReference: view.reference,
      inspectionId: inspection.id,
      inspectionVersion: inspection.version,
      items: entries,
      note: note.trim() || null,
      ...(earlyTermination && returned !== null
        ? { earlyTerminationDepositReturn: returned.toString() }
        : {}),
    };
    try {
      await api.mutate(id, mutationOperation, body, keys.get(mutationOperation, body));
      keys.confirmed(mutationOperation, body);
      if (active.current) {
        setSent(true);
        setChecked(false);
        onChanged();
      }
    } catch (cause) {
      if (active.current) {
        setError(contractError(cause));
        setChecked(false);
        // Conflict or uncertain result requires a new server read before another send.
        setStale(true);
      }
    } finally {
      lock.current = false;
      if (active.current) setBusy(false);
    }
  }
  return (
    <>
      <Text>
        {forced
          ? forcedSettlement
            ? 'Owner đã xác nhận quyết toán'
            : 'Chờ Owner xác nhận quyết toán'
          : (statuses[view.status] ?? 'Chưa xác định trạng thái')}
      </Text>
      {!!evidenceError && (
        <Text style={ui.red}>
          Không tải được ảnh bàn giao: {evidenceError}. Tải lại trước khi gửi.
        </Text>
      )}
      {inspection.observed?.electricity?.id && (
        <ContractEvidence
          api={api}
          contractId={id}
          readingId={inspection.observed.electricity.id}
          finalMeterReading
          label="Ảnh công tơ điện chốt"
        />
      )}
      {inspection.observed?.water?.id && (
        <ContractEvidence
          api={api}
          contractId={id}
          readingId={inspection.observed.water.id}
          finalMeterReading
          label="Ảnh công tơ nước chốt"
        />
      )}
      {!!proposal?.tenantFeedback?.reason && (
        <Text>Phản hồi khách thuê: {proposal.tenantFeedback.reason}</Text>
      )}
      {view.items.map((item) => {
        const key = keyOf(item);
        const draft = charges[key] ?? { amount: '', reason: '' };
        const opening = openingPhotos(item, inspection, openingDraft);
        const dispute = proposal?.tenantFeedback?.disputedItems?.find(
          (entry) => keyOf(entry) === key,
        );
        return (
          <Box key={key}>
            <Heading title={item.label} />
            <Text>Khi nhận phòng: {item.baseline ?? 'Chưa có dữ liệu'}</Text>
            <Text>Khi trả phòng: {item.observed ?? 'Chưa có dữ liệu'}</Text>
            {opening.ids.map((evidenceId, index) => (
              <ContractEvidence
                key={'baseline:' + evidenceId}
                api={api}
                contractId={
                  opening.draft
                    ? id
                    : view.baselineContractId || inspection.baselineContractId || id
                }
                evidenceId={evidenceId}
                handover={!opening.draft}
                draftHandoverEvidence={opening.draft}
                label={'Ảnh nhận phòng ' + (index + 1)}
              />
            ))}
            {(item.evidenceIds ?? []).map((evidenceId, index) => (
              <ContractEvidence
                key={'observed:' + evidenceId}
                api={api}
                contractId={id}
                evidenceId={evidenceId}
                label={'Ảnh trả phòng ' + (index + 1)}
              />
            ))}
            {!!dispute && <Text style={ui.red}>Yêu cầu xem xét: {dispute.reason}</Text>}
            {editable && sourceKeys.has(key) ? (
              <>
                <Input
                  label={'Phí · ' + item.label}
                  money
                  value={draft.amount}
                  disabled={busy}
                  onChange={(amount) => edit(key, { amount })}
                />
                <Input
                  label={'Lý do · ' + item.label}
                  multiline
                  value={draft.reason}
                  disabled={busy}
                  onChange={(reason) => edit(key, { reason })}
                />
              </>
            ) : (
              <Text>
                {draft.amount ? money(draft.amount) : 'Không có khoản phí đã ghi nhận'}
                {draft.reason ? ' · ' + draft.reason : ''}
              </Text>
            )}
          </Box>
        );
      })}
      {editable &&
        removed.map(([key, draft]) => (
          <Box key={key}>
            <Text style={ui.red}>
              Khoản phí cũ không còn đủ điều kiện: {money(draft.amount)} · {draft.reason}
            </Text>
            <Action secondary disabled={busy} onPress={() => edit(key, { amount: '', reason: '' })}>
              Bỏ khoản phí không còn hợp lệ
            </Action>
          </Box>
        ))}
      {earlyTermination && (
        <Box style={{ backgroundColor: colors.amberSoft, borderColor: colors.amber }}>
          <Text style={{ color: colors.amber, fontWeight: '700' }}>
            Hợp đồng chấm dứt trước hạn
          </Text>
          <Text>
            Owner chọn số tiền cọc đồng ý trả lại trước khi cấn trừ phí. Phần còn lại bị giữ do trả
            phòng trước hạn. Tiền dư được hoàn theo quy trình hiện có.
          </Text>
          {editable ? (
            <>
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
              {adjusted === null ? (
                <Text style={ui.red}>Nhập số tiền từ 0 đến cọc còn khả dụng.</Text>
              ) : (
                <Text>
                  Cọc giữ lại:{' '}
                  {deposit !== null && returned !== null
                    ? money((deposit - returned).toString())
                    : 'Chưa xác minh'}
                </Text>
              )}
              <Action
                secondary
                disabled={busy}
                onPress={() => {
                  setDepositReturn('0');
                  setChecked(false);
                }}
              >
                Không trả lại
              </Action>
              <Action
                secondary
                disabled={busy || deposit === null}
                onPress={() => {
                  setDepositReturn(deposit?.toString() ?? '0');
                  setChecked(false);
                }}
              >
                Trả lại toàn bộ
              </Action>
            </>
          ) : (
            <Text>
              Cọc Owner đồng ý trả lại: {money(proposal?.earlyTerminationDepositReturn ?? '0')}
            </Text>
          )}
        </Box>
      )}
      <Heading title="Khoản phí tự động từ máy chủ" />
      {!Array.isArray(automatic) && <Text style={ui.red}>Chưa có dữ liệu phí tự động.</Text>}
      {automatic?.map((item) => (
        <Box key={item.kind + ':' + item.code}>
          <Text>
            {item.name}: {money(item.amount)}
          </Text>
          {integer(item.prepaidRentApplied ?? '0')! > 0n && (
            <Text>Tiền thuê đã trả trước: −{money(item.prepaidRentApplied)}</Text>
          )}
          {item.missingInputs.map((input) => (
            <Text key={input} style={ui.red}>
              Thiếu dữ liệu: {input}
            </Text>
          ))}
        </Box>
      ))}
      <Text>
        Cọc đã xác minh:{' '}
        {money(
          editable ? view.verifiedDeposit : (proposal?.verifiedDeposit ?? view.verifiedDeposit),
        )}
      </Text>
      <Text>Cọc khả dụng: {deposit === null ? 'Chưa xác minh' : money(deposit.toString())}</Text>
      <Text>
        Nghĩa vụ còn nợ: {outstanding === null ? 'Chưa xác minh' : money(outstanding.toString())}
      </Text>
      <Text>Tổng phí: {total === null ? 'Chưa xác minh' : money(total.toString())}</Text>
      {!forcedSettlement && (
        <Text>
          Chênh lệch dự kiến:{' '}
          {balance === null
            ? 'Chưa xác minh'
            : (balance < 0n ? '−' : '') + money((balance < 0n ? -balance : balance).toString())}
        </Text>
      )}
      {settlement && (
        <Box>
          <Text>
            Kết quả máy chủ:{' '}
            {
              {
                Payable: 'Có khoản phải thu',
                RefundEligible: 'Có khoản đủ điều kiện hoàn',
                Settled: 'Đã quyết toán',
                PendingOwnerReview: 'Chờ đối chiếu',
              }[settlement.status]
            }
          </Text>
          <Text>
            Phải thu: {money(settlement.payableAmount)} · Đủ điều kiện hoàn:{' '}
            {money(settlement.refundAmount)}
          </Text>
        </Box>
      )}
      {forcedSettlement && (
        <Box>
          <Text>
            Tại thời điểm xác nhận, còn phải thu: {money(forcedSettlement.outstandingAmount)}
          </Text>
          <Text>
            Cọc còn lại tại thời điểm xác nhận: {money(forcedSettlement.remainingDeposit)}
          </Text>
          <Text>Các số dư vẫn được theo dõi, chưa xác nhận thanh toán hoặc hoàn tiền.</Text>
        </Box>
      )}
      {editable ? (
        <>
          <Text>
            {forced
              ? 'Để trống hoặc nhập 0 nếu không thu phí. Owner xác nhận quyết toán không cần khách thuê phản hồi. Các khoản còn nợ và cọc còn lại vẫn được theo dõi.'
              : 'Để trống hoặc nhập 0 nếu không thu phí. Khách thuê sẽ phản hồi đề xuất; máy chủ xử lý quyết toán sau khi đủ điều kiện.'}
          </Text>
          <Input
            label={forced ? 'Ghi chú quyết toán' : 'Ghi chú đề xuất'}
            multiline
            value={note}
            disabled={busy}
            onChange={(value) => {
              setNote(value);
              setChecked(false);
            }}
          />
          <Checkbox.Item
            mode="android"
            label="Tôi đã đối chiếu biên bản, bằng chứng và toàn bộ khoản phí"
            status={checked ? 'checked' : 'unchecked'}
            disabled={busy}
            onPress={() => setChecked((value) => !value)}
          />
          <Action disabled={!canSend} onPress={() => void send()}>
            {forced ? 'Xác nhận quyết toán bắt buộc' : 'Gửi đề xuất quyết toán'}
          </Action>
        </>
      ) : (
        !!note && <Text>Ghi chú: {note}</Text>
      )}
      {!!error && (
        <Text accessibilityRole="alert" style={ui.red}>
          {error} Tải lại dữ liệu trước khi gửi lại.
        </Text>
      )}
      {sent && (
        <Text>
          {forced
            ? 'Máy chủ đã ghi nhận quyết toán bắt buộc.'
            : 'Máy chủ đã ghi nhận đề xuất quyết toán.'}
        </Text>
      )}
      <Action secondary disabled={busy} onPress={refresh}>
        Tải lại dữ liệu phí
      </Action>
    </>
  );
}
