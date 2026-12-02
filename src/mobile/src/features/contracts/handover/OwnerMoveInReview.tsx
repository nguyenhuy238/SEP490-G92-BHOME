import React, { useRef, useState } from 'react';
import { Checkbox, Text } from 'react-native-paper';
import { Action, Box, Heading, ui } from '../../../components/WorkspaceKit';
import { Input } from '../../../components/WorkflowControls';
import { QueryState } from '../../../components/WorkspaceQueryState';
import { useWorkspaceQuery } from '../../workspace/useWorkspaceQuery';
import { useSession } from '../../../lib/SessionProvider';
import { MobileApiError, type MobileApi } from '../../../lib/api';
import { ownerQueuePolicy } from '../../owner/ownerQueryPolicy';
import { randomUUID } from '../../../lib/randomUUID';
import {
  contractError,
  mutationKeys,
  type ContractClient,
  type ContractView,
  type PreviewDocument,
} from '../../../../../../packages/client-core/src/contracts';
import type { DrawnSignature } from '../../../../../../packages/client-core/src/signing';
import {
  moveInHandover,
  roomHandoverChecks,
  type MoveInDraft,
  type MoveInReinspectionItem,
} from '../../../services/moveInHandover';
import { SignaturePad } from '../signing/SignaturePad';
import { ContractEvidence } from '../ContractEvidence';
import { TenantMoveInHandoverSummary } from './TenantMoveInHandoverSummary';

export function ownerReinspectionChoices(draft: MoveInDraft) {
  const choices: { key: string; label: string; item: MoveInReinspectionItem }[] = [];
  if (draft.missing.includes('room_summary_evidence') || !draft.evidenceIds.length)
    choices.push({ key: 'Room', label: 'Hiện trạng chung', item: { kind: 'Room' } });
  for (const check of roomHandoverChecks) {
    if (draft.roomChecks?.find((item) => item.code === check.code)?.status !== 'Passed')
      choices.push({
        key: check.code,
        label: check.label,
        item: { kind: 'RoomCheck', code: check.code },
      });
  }
  if (draft.inspectedAssets) {
    for (const asset of draft.inspectedAssets)
      if (asset.condition !== 'Good' || asset.actualQuantity !== asset.expectedQuantity)
        choices.push({
          key: asset.id,
          label: asset.name,
          item: { kind: 'Asset', assetId: asset.id },
        });
  } else if (!draft.noAssetsConfirmed) {
    for (const asset of draft.assets)
      if (
        !asset.checked ||
        (asset.missingQuantity ?? 0) > 0 ||
        (asset.damagedQuantity ?? 0) > 0 ||
        (asset.wornQuantity ?? 0) > 0 ||
        (asset.configuredQuantity != null && asset.observedQuantity !== asset.configuredQuantity)
      )
        choices.push({
          key: asset.id,
          label: asset.name,
          item: { kind: 'Asset', assetId: asset.id },
        });
  }
  if (!draft.accessItems?.some((item) => item.type === 'RoomKey' && item.quantity > 0))
    choices.push({
      key: 'RoomKey',
      label: 'Chìa khóa phòng',
      item: { kind: 'Access', code: 'RoomKey' },
    });
  return choices;
}

export function ownerReadyAllowed(draft: MoveInDraft, status: string) {
  return (
    status === 'Active' &&
    draft.status === 'PendingOwnerReview' &&
    draft.ownerInkSigningSupported === true &&
    !draft.missing.length &&
    !draft.requests.some((request) => request.status === 'Pending')
  );
}

async function loadDraft(api: MobileApi, path: string, signal: AbortSignal) {
  try {
    return await api.request<MoveInDraft>(path, { signal });
  } catch (error) {
    if (error instanceof MobileApiError && error.status === 404) return null;
    throw error;
  }
}

export function OwnerMoveInReview({
  api,
  contract,
  onChanged,
  legacyFallback,
}: {
  api: ContractClient;
  contract: ContractView;
  onChanged: () => void;
  legacyFallback?: React.ReactNode;
}) {
  const { session } = useSession();
  const allowed = !!session?.roles.includes('Owner') && contract.kind === 'Main';
  const root = '/api/v1/contracts/' + contract.id + '/handover';
  const query = useWorkspaceQuery<MoveInDraft | null>(allowed ? root + '/draft' : null, {
    cache: ownerQueuePolicy,
    load: loadDraft,
  });
  const draft = query.error || query.data?.contractId !== contract.id ? null : query.data;
  const documents = useWorkspaceQuery<PreviewDocument[]>(
    allowed && draft?.status === 'Confirmed' ? root + '/documents' : null,
    { cache: ownerQueuePolicy },
  );
  if (!allowed) return null;
  if (!query.loading && !query.error && !draft)
    return <>{legacyFallback ?? <Text>Chưa có biên bản bàn giao.</Text>}</>;
  return (
    <>
      <QueryState {...query} />
      {draft && (
        <OwnerMoveInActions
          key={session?.userId + ':' + contract.id + ':' + contract.status + ':' + draft.version}
          api={api}
          contract={contract}
          draft={draft}
          documents={documents.data ?? []}
          documentsError={documents.error}
          documentsLoading={documents.loading}
          fetching={query.fetching || query.stale}
          onChanged={() => {
            query.reload();
            documents.reload();
            onChanged();
          }}
        />
      )}
    </>
  );
}

function OwnerMoveInActions({
  api,
  contract,
  draft,
  documents,
  documentsError,
  documentsLoading,
  fetching,
  onChanged,
}: {
  api: ContractClient;
  contract: ContractView;
  draft: MoveInDraft;
  documents: PreviewDocument[];
  documentsError: string;
  documentsLoading: boolean;
  fetching: boolean;
  onChanged: () => void;
}) {
  const { session } = useSession();
  const [checked, setChecked] = useState(false);
  const [ink, setInk] = useState<DrawnSignature | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [reason, setReason] = useState('');
  const [decisionReason, setDecisionReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [keys] = useState(() => mutationKeys(randomUUID));
  const choices = ownerReinspectionChoices(draft);
  const ready = ownerReadyAllowed(draft, contract.status);
  const canReinspect = contract.status === 'Active' && draft.status === 'PendingOwnerReview';
  const pending = draft.requests.filter((item) => item.status === 'Pending');
  async function submit(
    operation: 'ready' | 'reinspection' | 'decision',
    requestId = '',
    accepted = false,
  ) {
    if (
      !session?.roles.includes('Owner') ||
      lock.current ||
      fetching ||
      contract.status !== 'Active' ||
      draft.contractId !== contract.id
    )
      return;
    const client = moveInHandover(api);
    const items = choices.filter((item) => selected.includes(item.key)).map((item) => item.item);
    if (operation === 'ready' && (!ready || !checked || !ink)) return;
    if (
      operation === 'reinspection' &&
      (!canReinspect ||
        !items.length ||
        items.length > 30 ||
        !reason.trim() ||
        reason.trim().length > 2000)
    )
      return;
    if (
      operation === 'decision' &&
      (draft.status !== 'ChangesRequested' ||
        !pending.some((item) => item.id === requestId) ||
        !decisionReason.trim() ||
        decisionReason.trim().length > 2000)
    )
      return;
    const scope = contract.id + '/' + operation + '/' + requestId;
    const body = {
      version: draft.version,
      ...(operation === 'ready'
        ? { ink }
        : operation === 'reinspection'
          ? { items, reason: reason.trim() }
          : { requestId, accepted, reason: decisionReason.trim() }),
    };
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      const key = keys.get(scope, body);
      if (operation === 'ready') await client.readyOwner(contract.id, draft.version, ink!, key);
      else if (operation === 'reinspection')
        await client.reinspection(contract.id, draft.version, items, reason, key);
      else
        await client.decideCorrection(
          contract.id,
          requestId,
          draft.version,
          accepted,
          decisionReason,
          key,
        );
      keys.confirmed(scope, body);
      setChecked(false);
      setInk(null);
      setSelected([]);
    } catch (cause) {
      setError(contractError(cause));
      setChecked(false);
    } finally {
      onChanged();
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <>
      <TenantMoveInHandoverSummary
        api={api}
        contractId={contract.id}
        draft={draft}
        documents={documents}
        documentsError={documentsError}
        documentsLoading={documentsLoading}
      />
      {!!error && (
        <Text accessibilityRole="alert" style={ui.red}>
          {error}
        </Text>
      )}
      {canReinspect && (
        <Box>
          <Heading title="Kiểm tra và ký biên bản" />
          <ContractEvidence
            api={api}
            contractId={contract.id}
            draftHandoverPdf
            label="Xem PDF bàn giao"
          />
          {!!draft.missing.length && (
            <Text style={ui.red}>
              Biên bản còn thiếu {draft.missing.length} điều kiện. Cần hoàn thiện trước khi ký.
            </Text>
          )}
          {!draft.ownerInkSigningSupported && (
            <Text>Backend chưa hỗ trợ chữ ký tay của Owner.</Text>
          )}
          {!!choices.length && (
            <Text style={ui.red}>
              Có hạng mục cần xem xét. Nếu ký, các kết quả thực tế vẫn được giữ nguyên trong biên
              bản.
            </Text>
          )}
          {ready && (
            <>
              <SignaturePad
                height={150}
                onChange={(value) => {
                  setInk(value);
                  setChecked(false);
                }}
                disabled={busy || fetching}
              />
              <Checkbox.Item
                mode="android"
                label="Tôi đã kiểm tra PDF và đồng ý ký với hiện trạng ghi nhận, kể cả các mục có vấn đề"
                status={checked ? 'checked' : 'unchecked'}
                disabled={busy || fetching}
                onPress={() => setChecked(!checked)}
              />
              <Action
                disabled={busy || fetching || !checked || !ink}
                onPress={() => void submit('ready')}
              >
                Ký và duyệt biên bản bàn giao
              </Action>
            </>
          )}
          {!!choices.length && (
            <>
              <Heading title="Yêu cầu kiểm tra lại" />
              {choices.map((item) => (
                <Checkbox.Item
                  key={item.key}
                  mode="android"
                  label={item.label}
                  status={selected.includes(item.key) ? 'checked' : 'unchecked'}
                  disabled={busy || fetching}
                  onPress={() =>
                    setSelected(
                      selected.includes(item.key)
                        ? selected.filter((key) => key !== item.key)
                        : [...selected, item.key],
                    )
                  }
                />
              ))}
              <Input
                label="Lý do kiểm tra lại"
                value={reason}
                onChange={setReason}
                multiline
                disabled={busy}
              />
              <Action
                secondary
                disabled={
                  busy ||
                  fetching ||
                  !selected.length ||
                  selected.length > 30 ||
                  !reason.trim() ||
                  reason.trim().length > 2000
                }
                onPress={() => void submit('reinspection')}
              >
                Gửi yêu cầu kiểm tra lại
              </Action>
            </>
          )}
        </Box>
      )}
      {draft.status === 'ChangesRequested' &&
        contract.status === 'Active' &&
        pending.map((request) => (
          <Box key={request.id}>
            <Heading title="Yêu cầu chỉnh sửa của khách thuê" />
            <Text>{request.reason}</Text>
            <Input
              label="Lý do quyết định"
              value={decisionReason}
              onChange={setDecisionReason}
              multiline
              disabled={busy}
            />
            <Action
              disabled={
                busy || fetching || !decisionReason.trim() || decisionReason.trim().length > 2000
              }
              onPress={() => void submit('decision', request.id, true)}
            >
              Chấp thuận chỉnh sửa
            </Action>
            <Action
              secondary
              disabled={
                busy || fetching || !decisionReason.trim() || decisionReason.trim().length > 2000
              }
              onPress={() => void submit('decision', request.id, false)}
            >
              Từ chối chỉnh sửa
            </Action>
          </Box>
        ))}
    </>
  );
}
