import React, { useRef, useState } from 'react';
import { Checkbox, Text } from 'react-native-paper';
import { Action, Box, Heading, Pill, ui } from '../components/WorkspaceKit';
import { Input } from '../components/WorkflowControls';
import { QueryState } from '../components/WorkspaceQueryState';
import { useWorkspaceQuery } from '../features/workspace/useWorkspaceQuery';
import { useWorkspace } from '../features/workspace/WorkspaceProvider';
import { useSession } from '../lib/SessionProvider';
import { errorMessage } from '../lib/api';
import { queryPolicies } from '../lib/queryPolicies';
import { randomUUID } from '../lib/randomUUID';
import {
  inventoryGroups,
  locationAssetInventoryClient,
  type LocationAssetInventory,
  type LocationAssetInventoryItem,
  type LocationAssetInventoryReconcilePreview,
} from '../services/locationAssetInventory';
import {
  locationAssetHandoverClient,
  loadLocationAssetHandoverReport,
  type LocationAssetHandoverReport,
} from '../services/locationAssetHandover';
import type { OperationalTask } from '../services/operationalTasks';
import { LocationAssetHandoverSigning } from './LocationAssetHandoverSigning';

export function ownerInventoryException(item: LocationAssetInventoryItem) {
  const actual =
    item.verifiedQuantity != null &&
    Number.isInteger(item.verifiedQuantity) &&
    item.verifiedQuantity >= 0 &&
    item.verifiedQuantity <= item.quantity
      ? item.verifiedQuantity
      : item.inherited || item.condition === 'Intact' || item.quantity === 0
        ? item.quantity
        : null;
  return (
    !!item.incidentRecheckRequired ||
    (!!item.incidentId && item.incidentStatus !== 'Resolved') ||
    (item.checked &&
      (['Missing', 'Damaged', 'NotAccessible'].includes(item.condition ?? '') ||
        (actual != null && actual < item.quantity)))
  );
}

export function ownerInventoryReady(view: LocationAssetInventory, version: number) {
  return (
    view.version === version &&
    view.status === 'PendingVerification' &&
    Array.isArray(view.items) &&
    view.items.length === view.totalCount &&
    view.items.every((item) => item.checked) &&
    view.checkedCount ===
      view.items.filter((item) => item.checked && !item.incidentRecheckRequired).length &&
    !view.pendingOwnerRooms?.length &&
    !view.pendingOwnerCommonAssets
  );
}

export function OwnerLocationAssetReview({
  task,
  onChanged,
}: {
  task: OperationalTask;
  onChanged: () => void;
}) {
  const { api, session } = useSession();
  const { go, role, preview } = useWorkspace();
  const owner = role === 'Owner' && !preview && !!session?.roles.includes('Owner');
  const path = '/api/v1/operational-tasks/' + task.id;
  const inventory = useWorkspaceQuery<LocationAssetInventory>(
    owner ? path + '/location-asset-inventory' : null,
    { cache: queryPolicies.tasks },
  );
  const report = useWorkspaceQuery<LocationAssetHandoverReport | null>(
    owner ? path + '/location-asset-handover' : null,
    { cache: queryPolicies.tasks, load: loadLocationAssetHandoverReport, notifyError: false },
  );
  const reconcileEligible = owner && ['Assigned', 'InProgress'].includes(task.status);
  const reconciliation = useWorkspaceQuery<LocationAssetInventoryReconcilePreview>(
    reconcileEligible ? path + '/location-asset-inventory/reconcile-preview' : null,
  );
  const [reconcileConfirmation, setReconcileConfirmation] = useState('');
  const reconcileKey = useRef<{ signature: string; key: string } | null>(null);
  const [review, setReview] = useState<string | null>(null);
  const [selection, setSelection] = useState<{ version: number; ids: string[] }>({
    version: -1,
    ids: [],
  });
  const [reason, setReason] = useState('');
  const [exception, setException] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [section, setSection] = useState<'auto' | 'inventory' | 'handover'>('auto');
  const lock = useRef(false);
  const data =
    inventory.error ||
    inventory.data?.taskId !== task.id ||
    inventory.data?.locationId !== task.locationId
      ? null
      : inventory.data;
  const ready = !!data && ownerInventoryReady(data, task.version);
  const fresh =
    !inventory.loading &&
    !inventory.fetching &&
    !report.loading &&
    !report.fetching &&
    !report.error &&
    !inventory.error &&
    data?.taskId === task.id &&
    data?.locationId === task.locationId &&
    (!report.data ||
      (report.data.taskId === task.id && report.data.locationId === task.locationId)) &&
    data?.version === task.version;
  const pending = task.status === 'PendingVerification' && fresh;
  const reportInScope =
    !report.error && report.data?.taskId === task.id && report.data.locationId === task.locationId;
  const hasDocument = reportInScope && report.data?.status !== 'Superseded';
  const showDocument = !!hasDocument && section !== 'inventory';
  const scope = reconciliation.data;
  const scopeSignature = scope ? JSON.stringify(scope) : '';
  const canReconcile =
    reconcileEligible &&
    fresh &&
    !inventory.stale &&
    data?.status === task.status &&
    !reconciliation.loading &&
    !reconciliation.error &&
    scope?.taskId === task.id &&
    scope.version === task.version &&
    scope.canApply === true &&
    scope.currentCount === data?.totalCount &&
    scopeSignature === reconcileConfirmation;
  async function reconcile() {
    if (!api || !canReconcile || !scope || lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    if (reconcileKey.current?.signature !== scopeSignature)
      reconcileKey.current = { signature: scopeSignature, key: randomUUID() };
    try {
      await locationAssetInventoryClient(api).reconcile(
        task.id,
        scope.version,
        reconcileKey.current.key,
      );
      reconcileKey.current = null;
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setReconcileConfirmation('');
      setReview(null);
      setSelection({ version: -1, ids: [] });
      reconciliation.reload();
      inventory.reload();
      report.reload();
      onChanged();
      lock.current = false;
      setBusy(false);
    }
  }
  const needsApproval = pending && (!report.data || report.data.status === 'Superseded');
  const canRework = pending && !report.data?.staffSignature;
  const selected = selection.version === task.version ? selection.ids : [];
  const exceptionRequired =
    !!data && (data.items.length === 0 || data.items.some(ownerInventoryException));
  const reviewIdentity = data
    ? JSON.stringify([data, report.data?.status, report.data?.revision, exception.trim()])
    : '';
  const selectionValid =
    !!selected.length &&
    selected.length <= 1000 &&
    selected.every((id) => data?.items.some((item) => item.id === id));
  const canApprove =
    needsApproval &&
    ready &&
    review === reviewIdentity &&
    (!exceptionRequired || exception.trim().length >= 10) &&
    exception.trim().length <= 2000;
  async function submit(kind: 'approve' | 'rework') {
    if (!api || !owner || lock.current) return;
    if (
      kind === 'approve'
        ? !canApprove
        : !canRework || !selectionValid || reason.trim().length < 10 || reason.trim().length > 2000
    )
      return;
    lock.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const client = locationAssetHandoverClient(api);
      const [currentInventory, currentReport] = await Promise.all([
        locationAssetInventoryClient(api).get(task.id),
        loadLocationAssetHandoverReport(
          api,
          path + '/location-asset-handover',
          new AbortController().signal,
        ),
      ]);
      if (
        JSON.stringify(currentInventory) !== JSON.stringify(data) ||
        JSON.stringify(currentReport) !== JSON.stringify(report.data)
      )
        throw new Error('Kết quả bàn giao đã thay đổi. Hãy tải lại và đối chiếu.');
      if (kind === 'approve') {
        const result = await client.approve(task.id, task.version, exception.trim() || null);
        if (
          result?.taskId !== task.id ||
          result.locationId !== task.locationId ||
          result.taskVersion !== task.version ||
          result.status !== 'PendingOwnerSignature'
        )
          throw new Error('Máy chủ chưa xác nhận biên bản. Hãy tải lại để kiểm tra.');
        setNotice('Đã duyệt kiểm kê. Mở bản PDF và ký xác nhận.');
        setSection('handover');
      } else {
        const result = await client.rework(task.id, task.version, selected, reason.trim());
        if (
          !result ||
          typeof result !== 'object' ||
          !('taskId' in result) ||
          result.taskId !== task.id ||
          !('version' in result) ||
          result.version !== task.version + 1 ||
          !('status' in result) ||
          result.status !== 'InProgress'
        )
          throw new Error('Máy chủ chưa xác nhận yêu cầu kiểm tra lại. Hãy tải lại để kiểm tra.');
        setNotice('Đã gửi yêu cầu kiểm tra lại cho Staff.');
        setSection('inventory');
      }
      setReview(null);
      setSelection({ version: -1, ids: [] });
      setReason('');
      setException('');
    } catch (cause) {
      setError(
        cause instanceof Error && cause.message.startsWith('Kết quả bàn giao đã thay đổi')
          ? cause.message
          : errorMessage(cause),
      );
      setReview(null);
      setSelection({ version: -1, ids: [] });
    } finally {
      inventory.reload();
      report.reload();
      onChanged();
      lock.current = false;
      setBusy(false);
    }
  }
  if (!owner) return null;
  return (
    <>
      <Heading title="Kiểm kê tài sản" />
      <Action
        secondary
        disabled={busy || inventory.fetching || report.fetching}
        onPress={() => {
          setReview(null);
          setSelection({ version: -1, ids: [] });
          setReconcileConfirmation('');
          inventory.reload();
          report.reload();
          if (reconcileEligible) reconciliation.reload();
          onChanged();
        }}
      >
        Tải lại kết quả bàn giao
      </Action>
      {!!notice && <Text style={ui.green}>{notice}</Text>}
      {inventory.data && !data && (
        <Text style={ui.red}>Kết quả kiểm kê không khớp công việc hoặc cơ sở.</Text>
      )}
      <QueryState {...inventory} />
      <QueryState {...report} />
      {hasDocument && (
        <Action
          secondary
          disabled={busy}
          onPress={() => {
            setReview(null);
            setSelection({ version: -1, ids: [] });
            setSection(showDocument ? 'inventory' : 'handover');
          }}
        >
          {showDocument ? 'Xem kết quả kiểm kê' : 'Mở biên bản và ký'}
        </Action>
      )}
      {!!error && (
        <Text accessibilityRole="alert" style={ui.red}>
          {error}
        </Text>
      )}
      {showDocument ? (
        <LocationAssetHandoverSigning
          taskId={task.id}
          taskStatus={task.status}
          taskVersion={task.version}
          onTaskRefresh={onChanged}
        />
      ) : (
        <>
          {reconcileEligible && (
            <Box>
              <Heading title="Đồng bộ phạm vi kiểm kê" />
              <Action
                secondary
                disabled={busy || reconciliation.loading}
                onPress={() => {
                  setReconcileConfirmation('');
                  reconciliation.reload();
                  inventory.reload();
                  report.reload();
                  onChanged();
                }}
              >
                Tải lại phạm vi kiểm kê
              </Action>
              <QueryState {...reconciliation} />
              {scope && (
                <>
                  <Text>Phạm vi hiện tại: {scope.currentCount} mục</Text>
                  <Text>Owner đã xác nhận: {scope.ownerConfirmedCount} mục</Text>
                  <Text>
                    Thêm {scope.addedCount} · Bỏ {scope.removedCount} · Giữ {scope.preservedChecks}{' '}
                    mục đã ghi nhận
                  </Text>
                  {!scope.canApply ? (
                    <Text style={ui.red}>
                      {scope.blockedReason === 'location_asset_inventory_staff_work_conflict'
                        ? 'Phạm vi thay đổi xung đột với kết quả Staff đã ghi nhận.'
                        : scope.blockedReason ===
                            'location_asset_inventory_owner_confirmation_required'
                          ? 'Owner cần xác nhận kiểm kê ban đầu.'
                          : 'Chưa thể đồng bộ phạm vi kiểm kê.'}
                    </Text>
                  ) : (
                    <>
                      <Checkbox.Item
                        mode="android"
                        label="Tôi xác nhận đồng bộ phạm vi kiểm kê"
                        status={reconcileConfirmation === scopeSignature ? 'checked' : 'unchecked'}
                        disabled={
                          busy ||
                          !fresh ||
                          inventory.stale ||
                          scope.version !== task.version ||
                          scope.taskId !== task.id
                        }
                        onPress={() =>
                          setReconcileConfirmation(
                            reconcileConfirmation === scopeSignature ? '' : scopeSignature,
                          )
                        }
                      />
                      <Action disabled={busy || !canReconcile} onPress={() => void reconcile()}>
                        Đồng bộ kiểm kê
                      </Action>
                    </>
                  )}
                </>
              )}
            </Box>
          )}
          {data && (
            <>
              <Text>
                Đã kiểm tra {data.checkedCount}/{data.totalCount} mục
              </Text>
              {!!data.pendingOwnerRooms?.length && (
                <Text style={ui.red}>
                  {data.pendingOwnerRooms.length} phòng chưa được Owner xác nhận kiểm kê ban đầu.
                </Text>
              )}
              {data.pendingOwnerCommonAssets && (
                <Text style={ui.red}>Tài sản chung chưa được Owner xác nhận.</Text>
              )}
              {(!!data.pendingOwnerRooms?.length || data.pendingOwnerCommonAssets) && (
                <Action
                  secondary
                  onPress={() => go('owner-inventory', { locationId: task.locationId })}
                >
                  Xác nhận kiểm kê ban đầu tại cơ sở
                </Action>
              )}
              {inventoryGroups(data.items).map((group) => (
                <Box key={group.title}>
                  <Heading title={group.title} />
                  {group.items.map((item) => (
                    <React.Fragment key={item.id}>
                      <Text>
                        {item.name} · Thực tế{' '}
                        {item.verifiedQuantity ??
                          (item.checked && (item.inherited || item.condition === 'Intact')
                            ? item.quantity
                            : '—')}
                        /{item.quantity}
                      </Text>
                      <Pill
                        tone={
                          ownerInventoryException(item) ? 'red' : item.checked ? 'green' : 'neutral'
                        }
                      >
                        {item.incidentRecheckRequired
                          ? 'Chờ kiểm kê lại'
                          : {
                              Intact: 'Nguyên vẹn',
                              Missing: 'Thiếu',
                              Damaged: 'Hư hỏng',
                              NotAccessible: 'Không tiếp cận được',
                              Unassessed: 'Chưa đánh giá',
                            }[item.condition ?? 'Unassessed']}
                      </Pill>
                      {item.inherited && <Text style={ui.muted}>Kế thừa biên bản trước</Text>}
                      {!!item.note && <Text>{item.note}</Text>}
                      {!!item.incidentId && (
                        <Action
                          secondary
                          onPress={() => go('incident-detail', { incidentId: item.incidentId! })}
                        >
                          Xem sự cố liên kết
                        </Action>
                      )}
                      {canRework && (
                        <Checkbox.Item
                          mode="android"
                          label={'Kiểm tra lại ' + item.name}
                          status={selected.includes(item.id) ? 'checked' : 'unchecked'}
                          disabled={busy}
                          onPress={() =>
                            setSelection({
                              version: task.version,
                              ids: selected.includes(item.id)
                                ? selected.filter((id) => id !== item.id)
                                : [...selected, item.id],
                            })
                          }
                        />
                      )}
                    </React.Fragment>
                  ))}
                </Box>
              ))}
            </>
          )}
          {needsApproval && (
            <Box>
              <Heading title="Duyệt kiểm kê và lập biên bản" />
              {!ready && (
                <Text style={ui.red}>
                  Chưa đủ điều kiện duyệt kiểm kê. Tải lại sau khi nhân viên hoàn thành.
                </Text>
              )}
              {exceptionRequired && (
                <Input
                  label="Quyết định ngoại lệ"
                  value={exception}
                  onChange={(value) => {
                    setException(value);
                    setReview(null);
                  }}
                  multiline
                  disabled={busy}
                />
              )}
              <Checkbox.Item
                mode="android"
                label="Tôi đã đối chiếu kết quả kiểm kê"
                status={review === reviewIdentity ? 'checked' : 'unchecked'}
                disabled={busy || !ready}
                onPress={() => setReview(review === reviewIdentity ? null : reviewIdentity)}
              />
              <Action disabled={busy || !canApprove} onPress={() => void submit('approve')}>
                Duyệt và lập biên bản
              </Action>
            </Box>
          )}
          {canRework && selected.length > 0 && (
            <Box>
              <Input
                label="Lý do kiểm tra lại (tối thiểu 10 ký tự)"
                value={reason}
                onChange={setReason}
                multiline
                disabled={busy}
              />
              <Action
                disabled={
                  busy ||
                  !selectionValid ||
                  reason.trim().length < 10 ||
                  reason.trim().length > 2000
                }
                onPress={() => void submit('rework')}
              >
                Gửi yêu cầu kiểm tra lại ({selected.length})
              </Action>
            </Box>
          )}
        </>
      )}
    </>
  );
}
