import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import {
  ActivityIndicator,
  Button,
  Checkbox,
  Text,
  TextInput,
  TouchableRipple,
} from 'react-native-paper';
import { Pill, Row, ui } from '../components/WorkspaceKit';
import { ChoiceField } from '../components/WorkflowControls';
import { IncidentEvidencePicker } from '../components/IncidentEvidencePicker';
import { operationalTasks } from '../services/operationalTasks';
import type { IncidentPhoto } from '../services/incidents';
import { useWorkspace } from '../features/workspace/WorkspaceProvider';
import { useCachedWorkspaceQuery } from '../features/workspace/useCachedWorkspaceQuery';
import { errorMessage, MobileApiError } from '../lib/api';
import { queryPolicies } from '../lib/queryPolicies';
import { randomUUID } from '../lib/randomUUID';
import { useSession } from '../lib/SessionProvider';
import { showSuccess } from '../lib/toast';
import {
  inventoryCanUpdateObservations,
  inventoryGroups,
  inventoryReady,
  locationAssetInventoryClient,
  type LocationAssetInventory,
  type LocationAssetInventoryItem,
} from '../services/locationAssetInventory';
import { colors as c } from '../theme/theme';

const issueOptions = [
  { id: '', label: 'Chọn vấn đề phát hiện' },
  { id: 'Missing', label: 'Thiếu tài sản' },
  { id: 'Damaged', label: 'Tài sản hư hỏng' },
  { id: 'NotAccessible', label: 'Không thể tiếp cận để kiểm tra' },
];
const conditionLabels: Record<string, string> = {
  Unassessed: 'Chưa kiểm tra',
  Intact: 'Đủ và nguyên vẹn',
  Missing: 'Thiếu tài sản',
  Damaged: 'Tài sản hư hỏng',
  NotAccessible: 'Không thể kiểm tra',
};
type InventoryFilter = 'all' | 'pending' | 'checked';

export function LocationAssetInventoryProgressSummary({
  taskId,
  taskStatus,
  onOpenInventory,
}: {
  taskId: string;
  taskStatus: string;
  onOpenInventory: () => void;
}) {
  const query = useCachedWorkspaceQuery<LocationAssetInventory>(
    `/api/v1/operational-tasks/${taskId}/location-asset-inventory`,
    queryPolicies.tasks,
  );
  const reload = query.reload;
  const data = query.data;
  const dataStatus = data?.status;
  const items = Array.isArray(data?.items) ? data.items : [];
  const incompletePayload = !!data && data.totalCount !== items.length;
  const pendingOwnerRooms = Array.isArray(data?.pendingOwnerRooms) ? data.pendingOwnerRooms : [];
  const pendingOwnerCommonAssets = !!data?.pendingOwnerCommonAssets;
  const inheritedCount = items.filter((item) => item.inherited).length;
  const priorStaffCount = items.filter(
    (item) => !item.inherited && (item.priorStaffTaskId || item.priorStaffUserId),
  ).length;
  const directCount = items.length - inheritedCount - priorStaffCount;
  const progress = data?.totalCount
    ? Math.min(100, Math.max(0, (100 * data.checkedCount) / data.totalCount))
    : 0;

  useEffect(() => {
    if (dataStatus && dataStatus !== taskStatus) reload();
  }, [dataStatus, reload, taskStatus]);

  return (
    <View style={[ui.card, styles.progressSummary]}>
      <View style={styles.progressSummaryHeader}>
        <View style={ui.grow}>
          <Text variant="titleMedium" style={styles.title}>
            Tiến độ kiểm kê
          </Text>
        </View>
      </View>
      {query.loading && !data && (
        <View style={styles.progressLoading}>
          <ActivityIndicator size="small" />
          <Text variant="bodySmall" style={ui.muted}>
            Đang tải tiến độ kiểm kê…
          </Text>
        </View>
      )}
      {!!query.error && (
        <View style={styles.progressError}>
          <Text accessibilityRole="alert" variant="bodySmall" style={ui.red}>
            {query.error}
          </Text>
          <Button compact mode="text" icon="refresh" onPress={query.reload}>
            Tải lại tiến độ
          </Button>
        </View>
      )}
      {data && (
        <>
          <Text variant="titleMedium" style={styles.progressCount}>
            Đã kiểm tra {data.checkedCount.toLocaleString('vi-VN')}/
            {data.totalCount.toLocaleString('vi-VN')} mục tài sản
          </Text>
          <View
            accessibilityRole="progressbar"
            accessibilityLabel={`Đã kiểm tra ${data.checkedCount}/${data.totalCount} tài sản`}
            accessibilityValue={{
              min: 0,
              max: Math.max(1, data.totalCount),
              now: Math.min(Math.max(0, data.checkedCount), data.totalCount),
            }}
            style={styles.progressTrack}
          >
            <View style={[styles.progressFill, { width: `${progress}%` }]} />
          </View>
          {!incompletePayload ? (
            (priorStaffCount > 0 || inheritedCount > 0) && (
              <View style={styles.progressSources}>
                {directCount > 0 && (
                  <Text variant="bodySmall" style={ui.muted}>
                    {directCount.toLocaleString('vi-VN')} mục cần kiểm tra trực tiếp
                  </Text>
                )}
                {priorStaffCount > 0 && (
                  <Text variant="bodySmall" style={ui.muted}>
                    {priorStaffCount.toLocaleString('vi-VN')} kế thừa từ Staff trước
                  </Text>
                )}
                {inheritedCount > 0 && (
                  <Text variant="bodySmall" style={ui.muted}>
                    {inheritedCount.toLocaleString('vi-VN')} kế thừa từ Tenant
                  </Text>
                )}
              </View>
            )
          ) : (
            <Text accessibilityRole="alert" variant="bodySmall" style={ui.red}>
              Chưa tải đầy đủ checklist: nhận được {items.length}/{data.totalCount} mục tài sản. Hãy
              tải lại trong tab Kiểm kê.
            </Text>
          )}
          {(pendingOwnerRooms.length > 0 || pendingOwnerCommonAssets) && (
            <View style={styles.progressNotice}>
              <Text variant="labelMedium" style={styles.progressNoticeTitle}>
                Chờ Owner hoàn tất kiểm kê ban đầu
              </Text>
              <Text variant="bodySmall" style={styles.progressNoticeText}>
                {[
                  pendingOwnerRooms.length > 0
                    ? `${pendingOwnerRooms.length} phòng chưa được Owner xác nhận`
                    : '',
                  pendingOwnerCommonAssets ? 'Tài sản khu vực chung chưa được xác nhận' : '',
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
            </View>
          )}
          {data.totalCount === 0 && !pendingOwnerRooms.length && !pendingOwnerCommonAssets && (
            <Text variant="bodySmall" style={ui.muted}>
              Chưa có tài sản được Owner xác nhận để kiểm kê.
            </Text>
          )}
        </>
      )}
      <Button
        mode="outlined"
        icon="clipboard-list-outline"
        onPress={onOpenInventory}
        contentStyle={{ minHeight: 40 }}
      >
        Mở danh sách kiểm kê
      </Button>
    </View>
  );
}

export function LocationAssetInventoryChecklist({
  taskId,
  taskStatus,
  editable,
  onTaskRefresh,
  hideReload = false,
}: {
  taskId: string;
  taskStatus: string;
  editable: boolean;
  onTaskRefresh: () => void;
  hideReload?: boolean;
}) {
  const { api } = useSession();
  const { go } = useWorkspace();
  const query = useCachedWorkspaceQuery<LocationAssetInventory>(
    `/api/v1/operational-tasks/${taskId}/location-asset-inventory`,
    queryPolicies.tasks,
  );
  const data = query.data;
  const loadedItems = useMemo(() => (Array.isArray(data?.items) ? data.items : []), [data]);
  const groups = useMemo(() => inventoryGroups(loadedItems), [loadedItems]);
  const incompletePayload = !!data && data.totalCount !== loadedItems.length;
  const pendingOwnerRooms = useMemo(
    () => (Array.isArray(data?.pendingOwnerRooms) ? data.pendingOwnerRooms : []),
    [data],
  );
  const pendingOwnerCommonAssets = !!data?.pendingOwnerCommonAssets;
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [selectedGroup, setSelectedGroup] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<InventoryFilter>('all');
  const [issueModes, setIssueModes] = useState<Record<string, boolean>>({});
  const [recheckModes, setRecheckModes] = useState<Record<string, boolean>>({});
  const [recheckPhotos, setRecheckPhotos] = useState<Record<string, IncidentPhoto[]>>({});
  const recheckUploads = useRef(new Map<string, string>());
  const recheckKeys = useRef(new Map<string, string>());
  // Render the first room immediately. Do not depend on nested horizontal
  // ScrollView measurement inside WorkspaceShell's vertical ScrollView.
  const visibleGroups = useMemo(() => {
    const term = search.trim().toLocaleLowerCase('vi');
    return groups
      .map((group) => ({
        ...group,
        visibleItems: group.items.filter((item) => {
          const condition = item.condition ?? 'Unassessed';
          const pending =
            !item.checked ||
            item.incidentRecheckRequired ||
            ((condition === 'Missing' || condition === 'Damaged') && !item.incidentId) ||
            (condition === 'NotAccessible' && !item.note?.trim());
          const statusMatches =
            filter === 'all' || (filter === 'pending' ? pending : item.checked && !pending);
          const searchMatches =
            !term ||
            group.title.toLocaleLowerCase('vi').includes(term) ||
            item.name.toLocaleLowerCase('vi').includes(term);
          return statusMatches && searchMatches;
        }),
      }))
      .filter((group) => group.visibleItems.length > 0);
  }, [groups, filter, search]);
  const activeGroup =
    selectedGroup === ''
      ? null
      : (visibleGroups.find((group) => group.title === selectedGroup) ?? visibleGroups[0]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [conditions, setConditions] = useState<Record<string, string>>({});
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [quickScope, setQuickScope] = useState<{
    roomId: string | null;
    version: number;
    count: number;
  } | null>(null);
  const [quickConfirmed, setQuickConfirmed] = useState(false);
  const quickKey = useRef<{ signature: string; key: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [error, setError] = useState('');
  const reload = query.reload;
  const setInventory = query.setData;
  const hasData = data !== undefined && data !== null;
  const dataStatus = data?.status;
  useEffect(() => {
    if (hasData && dataStatus !== taskStatus) reload();
  }, [hasData, dataStatus, reload, taskStatus]);

  const quickItems = loadedItems.filter(
    (item) =>
      !item.checked &&
      !item.inherited &&
      (item.condition ?? 'Unassessed') === 'Unassessed' &&
      !item.note?.trim() &&
      !item.incidentId &&
      item.verifiedQuantity == null &&
      !item.priorStaffTaskId &&
      !item.priorStaffUserId &&
      !item.recheckOfHandoverContractId &&
      !item.requiresDirectRecheck &&
      !item.incidentRecheckRequired &&
      (item.roomId
        ? !pendingOwnerRooms.includes(item.roomNumber ?? '')
        : !pendingOwnerCommonAssets),
  );
  const hasDraft =
    Object.values(issueModes).some(Boolean) || Object.values(recheckModes).some(Boolean);
  const canQuick =
    editable &&
    inventoryCanUpdateObservations(data) &&
    data?.status === 'InProgress' &&
    !incompletePayload &&
    !hasDraft &&
    !busy &&
    !query.fetching;
  function openQuick(roomId: string | null) {
    if (!canQuick || !data) return;
    const count = quickItems.filter((item) => !roomId || item.roomId === roomId).length;
    if (!count) return;
    setQuickConfirmed(false);
    setQuickScope({ roomId, version: data.version, count });
  }
  async function confirmQuick() {
    if (!api || !data || !quickScope || !quickConfirmed || !canQuick || pending.current) return;
    if (quickScope.version !== data.version) {
      setQuickScope(null);
      setError('Kiểm kê đã thay đổi. Hãy kiểm tra lại danh sách trước khi xác nhận nhanh.');
      return;
    }
    const signature = JSON.stringify([taskId, quickScope.roomId, quickScope.version]);
    if (quickKey.current?.signature !== signature)
      quickKey.current = { signature, key: randomUUID() };
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      const saved = await locationAssetInventoryClient(api).quickConfirm(
        taskId,
        quickScope.version,
        quickScope.roomId,
        quickKey.current.key,
      );
      setInventory(saved);
      setQuickScope(null);
      setQuickConfirmed(false);
      quickKey.current = null;
      onTaskRefresh();
      showSuccess('Đã lưu kiểm kê nhanh. Các kết quả trước đó được giữ nguyên.');
    } catch (failure) {
      setError(
        failure instanceof MobileApiError && failure.status === 404 && !failure.code
          ? 'Máy chủ chưa nhận thao tác kiểm kê nhanh. Hãy kiểm tra phiên bản Backend và tải lại công việc.'
          : errorMessage(failure),
      );
      setQuickScope(null);
      setQuickConfirmed(false);
      reload();
      onTaskRefresh();
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  async function beginRecheck(item: LocationAssetInventoryItem) {
    if (!api || !editable || !data || !item.incidentRecheckRequired || pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      const signature = `begin:${item.id}:${data.version}`;
      const key = recheckKeys.current.get(signature) ?? randomUUID();
      recheckKeys.current.set(signature, key);
      const saved = await locationAssetInventoryClient(api).beginRecheck(
        taskId,
        item.id,
        data.version,
        key,
      );
      setInventory(saved);
      setRecheckModes((previous) => ({ ...previous, [item.id]: true }));
      setConditions((previous) => ({ ...previous, [item.id]: '' }));
      setQuantities((previous) => ({ ...previous, [item.id]: '' }));
      setNotes((previous) => ({ ...previous, [item.id]: '' }));
      onTaskRefresh();
    } catch (failure) {
      setError(errorMessage(failure));
      reload();
      onTaskRefresh();
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  async function saveRecheck(
    item: LocationAssetInventoryItem,
    condition: 'Intact' | 'NotAccessible',
    quantity: number | null,
  ) {
    if (
      !api ||
      !editable ||
      !data ||
      data.status !== 'InProgress' ||
      !item.incidentRecheckRequired ||
      pending.current
    )
      return;
    const note = (notes[item.id] ?? '').trim();
    if (condition === 'Intact' ? quantity !== item.quantity : !note) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      const client = locationAssetInventoryClient(api);
      const evidenceIds: string[] = [];
      for (const photo of recheckPhotos[item.id] ?? []) {
        const photoKey = `${item.id}:${photo.id}`;
        let id = recheckUploads.current.get(photoKey);
        if (!id) {
          const uploaded = await operationalTasks(api).upload(
            taskId,
            photo.bytes,
            photo.id,
            photo.contentType,
          );
          id = uploaded.id;
          recheckUploads.current.set(photoKey, id);
        }
        evidenceIds.push(id);
      }
      const latest = evidenceIds.length ? await client.get(taskId) : data;
      const current = latest.items.find((entry) => entry.id === item.id);
      if (
        !current?.incidentRecheckRequired ||
        current.incidentId !== item.incidentId ||
        current.quantity !== item.quantity ||
        latest.status !== 'InProgress'
      )
        throw new Error('Mục kiểm kê đã thay đổi. Hãy tải lại và kiểm tra trước khi lưu.');
      const input = {
        version: latest.version,
        checked: true,
        condition,
        note: note || 'Đã kiểm kê lại và xác nhận đủ, nguyên vẹn.',
        incidentId: item.incidentId,
        ...(quantity === null ? {} : { verifiedQuantity: quantity }),
        recheckEvidenceIds: evidenceIds,
      };
      const signature = JSON.stringify([item.id, input]);
      const key = recheckKeys.current.get(signature) ?? randomUUID();
      recheckKeys.current.set(signature, key);
      const saved = await client.updateItem(taskId, item.id, input, key);
      setInventory(saved);
      setRecheckModes((previous) => ({ ...previous, [item.id]: false }));
      setRecheckPhotos((previous) => ({ ...previous, [item.id]: [] }));
      onTaskRefresh();
      showSuccess('Đã lưu kết quả kiểm kê lại.');
    } catch (failure) {
      setError(errorMessage(failure));
      reload();
      onTaskRefresh();
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  const save = useCallback(
    async (item: LocationAssetInventoryItem, checked: boolean, condition: string) => {
      if (
        !api ||
        !editable ||
        !data ||
        !inventoryCanUpdateObservations(data) ||
        item.inherited ||
        pending.current
      )
        return;
      pending.current = true;
      setBusy(true);
      setError('');
      const note = (notes[item.id] ?? item.note ?? '').trim();
      if (checked && condition === 'Unassessed') {
        setError('Chọn hiện trạng thực tế trước khi lưu kết quả kiểm tra.');
        pending.current = false;
        setBusy(false);
        return;
      }
      if (checked && ['Missing', 'Damaged', 'NotAccessible'].includes(condition) && !note) {
        setError(
          'Ghi chú hiện trạng là bắt buộc đối với tài sản thiếu, hỏng hoặc không thể kiểm tra.',
        );
        pending.current = false;
        setBusy(false);
        return;
      }
      try {
        // The versioned PUT is the authoritative stale-write guard on the server.
        // The returned snapshot includes the authoritative task status and version.
        const saved = await locationAssetInventoryClient(api).updateItem(
          taskId,
          item.id,
          {
            version: data.version,
            checked,
            condition: checked
              ? (condition as NonNullable<LocationAssetInventoryItem['condition']>)
              : 'Unassessed',
            note: note || null,
            incidentId: item.incidentId,
          },
          randomUUID(),
        );
        setNotes((previous) => {
          const next = { ...previous };
          delete next[item.id];
          return next;
        });
        setConditions((previous) => {
          const next = { ...previous };
          delete next[item.id];
          return next;
        });
        setIssueModes((previous) => {
          const next = { ...previous };
          delete next[item.id];
          return next;
        });
        setInventory(saved);
        onTaskRefresh();
        showSuccess(
          saved.status === 'PendingVerification'
            ? 'Đã hoàn tất kiểm kê. Chờ Owner đối soát và lập biên bản.'
            : 'Đã lưu xác nhận kiểm kê.',
        );
      } catch (failure) {
        setError(
          failure instanceof Error && failure.message.startsWith('Kiểm kê đã thay đổi')
            ? failure.message
            : errorMessage(failure),
        );
        reload();
        onTaskRefresh();
      } finally {
        pending.current = false;
        setBusy(false);
      }
    },
    [api, data, editable, notes, taskId, reload, setInventory, onTaskRefresh],
  );

  const reportIssue = useCallback(
    (
      item: LocationAssetInventoryItem,
      groupTitle: string,
      condition: 'Missing' | 'Damaged',
      note: string,
      verifiedQuantity?: number,
    ) => {
      if (
        !editable ||
        !data ||
        !note.trim() ||
        (!inventoryCanUpdateObservations(data) &&
          !(item.incidentRecheckRequired && data.status === 'InProgress'))
      )
        return;
      setIssueModes((previous) => ({ ...previous, [item.id]: false }));
      go('report-incident', {
        inventoryTaskId: taskId,
        locationAssetInventoryItemId: item.id,
        locationId: data.locationId,
        inventoryCondition: condition,
        ...(item.incidentId && (item.incidentRecheckRequired || item.incidentStatus === 'Resolved')
          ? { inventoryRecheckIncidentId: item.incidentId }
          : {}),
        ...(verifiedQuantity === undefined
          ? {}
          : { inventoryVerifiedQuantity: String(verifiedQuantity) }),
        ...(item.roomId ? { roomId: item.roomId } : {}),
        ...(item.commonArea ? { commonArea: item.commonArea } : {}),
        ...(item.assetId ? { assetId: item.assetId } : {}),
        description: `Kiểm kê cơ sở: ${groupTitle}, ${item.name}. ${note.trim()}`.slice(0, 8000),
      });
    },
    [data, editable, go, taskId],
  );

  const unlinkedIssueCount = loadedItems.filter(
    (item) =>
      item.checked && ['Missing', 'Damaged'].includes(item.condition ?? '') && !item.incidentId,
  ).length;
  const pendingRecheckCount = loadedItems.filter((item) => item.incidentRecheckRequired).length;

  return (
    <View style={[ui.card, styles.root]}>
      {!hideReload && (
        <Row spread>
          <Text variant="titleMedium" style={styles.title}>
            Kiểm kê tài sản
          </Text>
          <Button
            compact
            icon="refresh"
            onPress={() => {
              reload();
              onTaskRefresh();
            }}
            disabled={busy || query.fetching}
          >
            Tải lại
          </Button>
        </Row>
      )}
      {query.loading && <ActivityIndicator accessibilityLabel="Đang tải danh sách kiểm kê" />}
      {!!query.error && (
        <View style={styles.notice}>
          <Text accessibilityRole="alert" style={ui.red}>
            {query.error}
          </Text>
          <Button compact onPress={reload} disabled={busy || query.fetching}>
            Thử lại
          </Button>
        </View>
      )}
      {!!error && (
        <Text accessibilityRole="alert" style={ui.red}>
          {error}
        </Text>
      )}
      {data && (
        <>
          {(data.scopeRemovals ?? []).map((entry) => (
            <View key={entry.previousItem.id} style={styles.progressNotice}>
              <Text variant="labelLarge" style={styles.title}>
                {entry.previousItem.name} ·{' '}
                {entry.previousItem.roomNumber || entry.previousItem.commonArea}
              </Text>
              <Text variant="bodySmall" style={ui.muted}>
                {entry.ownerApproved || (entry.confirmedBy && entry.confirmedAt)
                  ? 'Owner đã loại tài sản khỏi danh mục bàn giao. Tiếp tục kiểm kê các tài sản còn lại.'
                  : 'Chờ Owner đồng bộ quyết định loại bỏ. Không kiểm kê lại tài sản này.'}
              </Text>
            </View>
          ))}
          {(data.previousScopeQuantities ?? [])
            .filter((previous) =>
              data.items.some((item) => item.id === previous.id && !item.checked),
            )
            .map((previous, index) => (
              <View key={`${previous.id}-${index}`} style={styles.progressNotice}>
                <Text variant="labelLarge" style={styles.title}>
                  {previous.name} · {previous.roomNumber || previous.commonArea}
                </Text>
                <Text variant="bodySmall" style={ui.muted}>
                  Owner đã điều chỉnh số lượng: {previous.quantity} →{' '}
                  {data.items.find((item) => item.id === previous.id)?.quantity}. Kiểm tra lại theo
                  số lượng mới.
                </Text>
              </View>
            ))}
          {pendingRecheckCount > 0 && (
            <View style={styles.progressNotice}>
              <Text variant="labelLarge" style={styles.title}>
                {pendingRecheckCount} tài sản chờ kiểm kê lại
              </Text>
              <Text variant="bodySmall" style={ui.muted}>
                Sự cố đã được xử lý. Kiểm tra thực tế từng tài sản trước khi bàn giao; kết quả cũ
                vẫn được lưu.
              </Text>
            </View>
          )}
          {editable && data.status === 'InProgress' && quickItems.length > 0 && (
            <Button mode="contained" disabled={!canQuick} onPress={() => openQuick(null)}>
              Kiểm kê nhanh toàn cơ sở ({quickItems.length})
            </Button>
          )}
          {quickScope && (
            <View style={styles.notice}>
              <Text variant="titleSmall">Xác nhận kiểm kê nhanh {quickScope.count} mục</Text>
              <Text style={ui.muted}>
                Chỉ xác nhận mục chưa kiểm tra đủ điều kiện. Kết quả thiếu, hỏng, ghi chú và mục
                kiểm tra lại được giữ nguyên.
              </Text>
              <Checkbox.Item
                mode="android"
                label="Tôi đã kiểm tra thực tế và xác nhận các mục này đầy đủ."
                status={quickConfirmed ? 'checked' : 'unchecked'}
                disabled={busy}
                onPress={() => setQuickConfirmed(!quickConfirmed)}
              />
              <Button
                mode="contained"
                disabled={!quickConfirmed || !canQuick}
                loading={busy}
                onPress={() => void confirmQuick()}
              >
                Xác nhận kiểm kê nhanh
              </Button>
              <Button disabled={busy} onPress={() => setQuickScope(null)}>
                Hủy
              </Button>
            </View>
          )}
          <View style={styles.tools}>
            <TextInput
              mode="outlined"
              dense
              value={search}
              onChangeText={setSearch}
              placeholder="Tìm phòng hoặc tài sản"
              accessibilityLabel="Tìm phòng hoặc tài sản"
              style={styles.search}
            />
            <View style={styles.filters}>
              {(
                [
                  ['all', 'Tất cả'],
                  ['pending', 'Cần xử lý'],
                  ['checked', 'Đã kiểm tra'],
                ] as const
              ).map(([value, label]) => (
                <TouchableRipple
                  key={value}
                  accessibilityRole="button"
                  accessibilityState={{ selected: filter === value }}
                  onPress={() => {
                    setFilter(value);
                    setSelectedGroup(null);
                  }}
                  style={[styles.filter, filter === value && styles.filterSelected]}
                >
                  <Text
                    variant="labelMedium"
                    style={{ color: filter === value ? c.white : c.primary }}
                  >
                    {label}
                  </Text>
                </TouchableRipple>
              ))}
            </View>
          </View>
          {incompletePayload && (
            <View style={styles.notice}>
              <Text accessibilityRole="alert" variant="bodyMedium" style={ui.red}>
                Chưa tải đầy đủ checklist: nhận được {loadedItems.length}/{data.totalCount} mục tài
                sản. Vui lòng tải lại; nếu vẫn thiếu, báo Owner kiểm tra dữ liệu công việc.
              </Text>
              <Button compact icon="refresh" onPress={reload} disabled={busy || query.loading}>
                Tải lại checklist
              </Button>
            </View>
          )}
          {(pendingOwnerRooms.length > 0 || pendingOwnerCommonAssets) && (
            <View style={styles.progressNotice}>
              <Text variant="labelLarge" style={styles.title}>
                Chờ Owner hoàn tất kiểm kê ban đầu
              </Text>
              <Text
                accessibilityRole={data.totalCount === 0 ? 'alert' : undefined}
                variant="bodySmall"
                style={ui.muted}
              >
                {data.totalCount > 0
                  ? 'Vẫn kiểm tra được các mục đã xác nhận; chưa thể gửi nghiệm thu.'
                  : 'Owner chưa xác nhận tài sản để kiểm kê; chưa thể lập biên bản bàn giao.'}
              </Text>
              {pendingOwnerRooms.map((room, index) => (
                <Text key={`${room}:${index}`} variant="bodySmall" style={ui.muted}>
                  Phòng {room} · Còn tài sản chờ Owner xác nhận
                </Text>
              ))}
              {pendingOwnerCommonAssets && (
                <Text variant="bodySmall" style={ui.muted}>
                  Tài sản khu vực chung · Còn tài sản chờ Owner xác nhận
                </Text>
              )}
            </View>
          )}
          {data.status === 'Assigned' && (
            <Text style={ui.muted}>
              Nhấn “Bắt đầu kiểm kê” để mở thao tác xác nhận từng tài sản.
            </Text>
          )}
          {data.totalCount === 0 && !pendingOwnerRooms.length && !pendingOwnerCommonAssets && (
            <View style={styles.notice}>
              <Text accessibilityRole="alert" style={ui.red}>
                Chưa có tài sản được Owner xác nhận để kiểm kê. Liên hệ Owner kiểm tra danh mục cơ
                sở.
              </Text>
            </View>
          )}
          {visibleGroups.map((group) => (
            <View key={group.title} style={styles.group}>
              <TouchableRipple
                accessibilityRole="button"
                accessibilityLabel={`Xem kiểm kê ${group.title}`}
                accessibilityState={{ expanded: activeGroup?.title === group.title }}
                onPress={() => {
                  setSelectedGroup(activeGroup?.title === group.title ? '' : group.title);
                  setExpandedId(null);
                }}
                style={styles.groupHeader}
              >
                <View style={styles.groupHeaderInner}>
                  <View style={ui.grow}>
                    <Text variant="titleSmall" style={styles.title}>
                      {group.title}
                    </Text>
                    <Text variant="labelSmall" style={ui.muted}>
                      Đã kiểm tra{' '}
                      {
                        group.items.filter((item) => item.checked && !item.incidentRecheckRequired)
                          .length
                      }
                      /{group.items.length}
                      {group.items.some((item) => item.inherited)
                        ? ` · ${group.items.filter((item) => item.inherited).length} kế thừa Tenant`
                        : ''}
                    </Text>
                  </View>
                  <Text variant="labelSmall" style={styles.title}>
                    {activeGroup?.title === group.title ? 'Thu gọn' : 'Xem tài sản'}
                  </Text>
                </View>
              </TouchableRipple>
              {activeGroup?.title === group.title &&
                group.items[0]?.roomId &&
                quickItems.some((item) => item.roomId === group.items[0].roomId) &&
                editable &&
                data.status === 'InProgress' && (
                  <Button
                    mode="outlined"
                    disabled={!canQuick}
                    onPress={() => openQuick(group.items[0].roomId)}
                  >
                    Kiểm kê nhanh phòng
                  </Button>
                )}
              {activeGroup?.title === group.title &&
                group.visibleItems.map((item) => {
                  const expanded = expandedId === item.id;
                  const dirtyNote = notes[item.id] ?? item.note ?? '';
                  const dirtyCondition = conditions[item.id] ?? '';
                  const issueMode = !!issueModes[item.id];
                  const recheckMode = !!recheckModes[item.id] && !!item.incidentRecheckRequired;
                  const itemCondition = item.condition ?? 'Unassessed';
                  const actualText =
                    quantities[item.id] ??
                    String(
                      item.condition === dirtyCondition && item.verifiedQuantity != null
                        ? item.verifiedQuantity
                        : dirtyCondition === 'Missing'
                          ? 0
                          : item.quantity,
                    );
                  const actualQuantity = /^\d+$/.test(actualText) ? Number(actualText) : -1;
                  const quantityValid =
                    Number.isSafeInteger(actualQuantity) &&
                    actualQuantity >= 0 &&
                    actualQuantity <= item.quantity &&
                    (dirtyCondition === 'Missing'
                      ? actualQuantity < item.quantity
                      : actualQuantity > 0);
                  const itemEditable =
                    editable &&
                    inventoryCanUpdateObservations(data) &&
                    !item.incidentRecheckRequired;
                  const recheckEditable =
                    editable &&
                    !item.inherited &&
                    item.incidentRecheckRequired &&
                    ['InProgress', 'PendingVerification'].includes(data.status);
                  const label = conditionLabels[dirtyCondition] ?? 'Chưa ghi nhận hiện trạng';
                  return (
                    <View key={item.id} style={styles.item}>
                      <TouchableRipple
                        accessibilityRole="button"
                        accessibilityLabel={`Chi tiết kiểm kê: ${item.name}`}
                        onPress={() => setExpandedId(expanded ? null : item.id)}
                      >
                        <View style={styles.itemHeading}>
                          <View style={ui.grow}>
                            <Text variant="bodyMedium" style={styles.title}>
                              {item.name}
                            </Text>
                            <Text variant="bodySmall" style={ui.muted}>
                              {item.quantity > 0
                                ? `Số lượng: ${item.quantity}`
                                : 'Owner đã xác nhận không có tài sản'}
                            </Text>
                            {item.verifiedQuantity != null && (
                              <Text variant="bodySmall" style={ui.muted}>
                                {item.incidentRecheckRequired ? 'Thực tế lần trước' : 'Thực tế'}:{' '}
                                {item.verifiedQuantity}
                              </Text>
                            )}
                          </View>
                          <View style={styles.itemStatus}>
                            <Pill
                              tone={
                                item.incidentRecheckRequired
                                  ? 'amber'
                                  : item.checked
                                    ? !item.inherited &&
                                      itemCondition !== 'Unassessed' &&
                                      itemCondition !== 'Intact' &&
                                      !item.priorStaffTaskId
                                      ? 'amber'
                                      : 'green'
                                    : 'neutral'
                              }
                            >
                              {item.incidentRecheckRequired
                                ? 'Chờ kiểm kê lại'
                                : item.inherited
                                  ? 'Kế thừa Tenant'
                                  : item.priorStaffTaskId && item.checked
                                    ? 'Giữ kết quả Staff trước'
                                    : item.checked
                                      ? itemCondition !== 'Unassessed'
                                        ? (conditionLabels[itemCondition] ?? 'Đã kiểm tra')
                                        : 'Đã kiểm tra'
                                      : 'Chưa kiểm tra'}
                            </Pill>
                            {!item.incidentRecheckRequired &&
                              item.checked &&
                              !item.inherited &&
                              item.priorStaffTaskId &&
                              itemCondition !== 'Unassessed' && (
                                <Pill tone={itemCondition === 'Intact' ? 'green' : 'amber'}>
                                  {conditionLabels[itemCondition] ?? label}
                                </Pill>
                              )}
                          </View>
                        </View>
                      </TouchableRipple>
                      {expanded && (
                        <View style={styles.detail}>
                          {!!item.priorStaffTaskId && (
                            <Text style={ui.muted}>
                              Thông tin được tiếp nhận từ đợt kiểm kê của nhân viên trước. Lịch sử
                              gốc vẫn được lưu; bạn có thể đánh dấu cần kiểm tra lại nếu kết quả
                              thực tế thay đổi.
                            </Text>
                          )}
                          {item.inherited ? (
                            <>
                              <Text style={ui.muted}>
                                Đã đối chiếu đúng tài sản trong biên bản bàn giao Tenant còn hiệu
                                lực. Mục này giữ nguyên thông tin và xác nhận gốc. Nếu phát hiện
                                thiếu hoặc hỏng, hãy tạo báo cáo sự cố riêng.
                              </Text>
                              {item.incidentId ? (
                                <Button
                                  compact
                                  onPress={() =>
                                    go('incident-detail', { incidentId: item.incidentId! })
                                  }
                                >
                                  Xem báo cáo sự cố đã liên kết
                                </Button>
                              ) : itemEditable ? (
                                <View style={styles.itemActions}>
                                  <Button
                                    mode="outlined"
                                    disabled={busy}
                                    onPress={() =>
                                      reportIssue(
                                        item,
                                        group.title,
                                        'Missing',
                                        'Phát hiện thiếu tài sản trong lần kiểm tra hiện tại.',
                                      )
                                    }
                                  >
                                    Báo thiếu
                                  </Button>
                                  <Button
                                    mode="outlined"
                                    disabled={busy}
                                    onPress={() =>
                                      reportIssue(
                                        item,
                                        group.title,
                                        'Damaged',
                                        'Phát hiện tài sản hư hỏng trong lần kiểm tra hiện tại.',
                                      )
                                    }
                                  >
                                    Báo hỏng
                                  </Button>
                                </View>
                              ) : null}
                            </>
                          ) : (
                            <>
                              {item.note && !issueMode && !recheckMode && (
                                <Text variant="bodySmall" style={ui.muted}>
                                  {item.incidentRecheckRequired ? 'Ghi nhận lần trước' : 'Ghi nhận'}
                                  : {item.note}
                                </Text>
                              )}
                              {item.incidentId && (
                                <Button
                                  compact
                                  onPress={() =>
                                    go('incident-detail', { incidentId: item.incidentId! })
                                  }
                                >
                                  {item.incidentStatus === 'Resolved'
                                    ? 'Xem kết quả xử lý sự cố'
                                    : 'Xem báo cáo sự cố đã liên kết'}
                                </Button>
                              )}
                              {item.recheckedIncidentId &&
                                item.recheckedIncidentId !== item.incidentId && (
                                  <Button
                                    compact
                                    onPress={() =>
                                      go('incident-detail', {
                                        incidentId: item.recheckedIncidentId!,
                                      })
                                    }
                                  >
                                    Xem sự cố trước khi kiểm kê lại
                                  </Button>
                                )}
                              {item.incidentRecheckRequired && (
                                <Text variant="bodySmall" style={ui.green}>
                                  Sự cố đã xử lý thành công. Cần kiểm tra lại tình trạng và số lượng
                                  thực tế.
                                </Text>
                              )}
                              {recheckEditable && !recheckMode && (
                                <Button
                                  mode="contained"
                                  disabled={busy || query.fetching}
                                  loading={busy}
                                  onPress={() => void beginRecheck(item)}
                                >
                                  Kiểm kê lại tài sản
                                </Button>
                              )}
                              {recheckEditable && recheckMode && data.status === 'InProgress' && (
                                <>
                                  <ChoiceField
                                    label="Tình trạng sau kiểm kê lại"
                                    value={dirtyCondition}
                                    options={[
                                      { id: '', label: 'Chọn tình trạng thực tế' },
                                      { id: 'Intact', label: 'Đầy đủ, hoạt động tốt' },
                                      ...issueOptions.slice(1),
                                    ]}
                                    disabled={busy}
                                    onChange={(value) => {
                                      setConditions((previous) => ({
                                        ...previous,
                                        [item.id]: value,
                                      }));
                                      setQuantities((previous) => ({ ...previous, [item.id]: '' }));
                                    }}
                                  />
                                  {!!dirtyCondition && dirtyCondition !== 'NotAccessible' && (
                                    <TextInput
                                      mode="outlined"
                                      label="Số lượng thực tế sau kiểm kê lại"
                                      keyboardType="number-pad"
                                      value={actualText}
                                      disabled={busy}
                                      onChangeText={(value) =>
                                        setQuantities((previous) => ({
                                          ...previous,
                                          [item.id]: value,
                                        }))
                                      }
                                    />
                                  )}
                                  {!!dirtyCondition && (
                                    <TextInput
                                      mode="outlined"
                                      label="Ghi chú kiểm kê lại"
                                      multiline
                                      maxLength={2000}
                                      value={notes[item.id] ?? ''}
                                      disabled={busy}
                                      onChangeText={(value) =>
                                        setNotes((previous) => ({ ...previous, [item.id]: value }))
                                      }
                                    />
                                  )}
                                  {(dirtyCondition === 'Intact' ||
                                    dirtyCondition === 'NotAccessible') && (
                                    <>
                                      <Text variant="bodySmall" style={ui.muted}>
                                        Ảnh minh chứng kiểm kê lại (không bắt buộc)
                                      </Text>
                                      <IncidentEvidencePicker
                                        value={recheckPhotos[item.id] ?? []}
                                        disabled={busy}
                                        onChange={(photos) =>
                                          setRecheckPhotos((previous) => ({
                                            ...previous,
                                            [item.id]: photos,
                                          }))
                                        }
                                      />
                                      <Button
                                        mode="contained"
                                        loading={busy}
                                        disabled={
                                          busy ||
                                          (dirtyCondition === 'Intact'
                                            ? actualQuantity !== item.quantity || !actualText.trim()
                                            : !(notes[item.id] ?? '').trim())
                                        }
                                        onPress={() =>
                                          void saveRecheck(
                                            item,
                                            dirtyCondition,
                                            dirtyCondition === 'Intact' ? actualQuantity : null,
                                          )
                                        }
                                      >
                                        Lưu kết quả kiểm kê lại
                                      </Button>
                                    </>
                                  )}
                                  {(dirtyCondition === 'Missing' ||
                                    dirtyCondition === 'Damaged') && (
                                    <Button
                                      mode="contained"
                                      disabled={
                                        busy || !quantityValid || !(notes[item.id] ?? '').trim()
                                      }
                                      onPress={() =>
                                        reportIssue(
                                          item,
                                          group.title,
                                          dirtyCondition,
                                          notes[item.id] ?? '',
                                          actualQuantity,
                                        )
                                      }
                                    >
                                      Tạo báo cáo sự cố mới
                                    </Button>
                                  )}
                                  <Button
                                    compact
                                    disabled={busy}
                                    onPress={() =>
                                      setRecheckModes((previous) => ({
                                        ...previous,
                                        [item.id]: false,
                                      }))
                                    }
                                  >
                                    Đóng kiểm kê lại
                                  </Button>
                                </>
                              )}
                              {itemEditable && !issueMode && (
                                <View style={styles.itemActions}>
                                  {!item.checked && (
                                    <Button
                                      mode="contained"
                                      disabled={busy}
                                      loading={busy}
                                      onPress={() => void save(item, true, 'Intact')}
                                    >
                                      Xác nhận đủ
                                    </Button>
                                  )}
                                  {(!item.incidentId || item.incidentStatus === 'Resolved') && (
                                    <Button
                                      mode="outlined"
                                      disabled={busy}
                                      onPress={() => {
                                        setNotes((previous) => ({ ...previous, [item.id]: '' }));
                                        setIssueModes((previous) => ({
                                          ...previous,
                                          [item.id]: true,
                                        }));
                                        setConditions((previous) => ({
                                          ...previous,
                                          [item.id]: [
                                            'Missing',
                                            'Damaged',
                                            'NotAccessible',
                                          ].includes(itemCondition)
                                            ? itemCondition
                                            : '',
                                        }));
                                      }}
                                    >
                                      Báo vấn đề
                                    </Button>
                                  )}
                                  {item.checked &&
                                    (item.priorStaffTaskId ||
                                      itemCondition === 'NotAccessible') && (
                                      <Button
                                        compact
                                        disabled={busy}
                                        onPress={() => void save(item, false, 'Unassessed')}
                                      >
                                        Kiểm tra lại
                                      </Button>
                                    )}
                                </View>
                              )}
                              {issueMode && itemEditable && (
                                <>
                                  <ChoiceField
                                    label="Vấn đề phát hiện"
                                    value={dirtyCondition}
                                    options={issueOptions}
                                    disabled={busy}
                                    onChange={(value) => {
                                      setConditions((previous) => ({
                                        ...previous,
                                        [item.id]: value,
                                      }));
                                      setQuantities((previous) => ({
                                        ...previous,
                                        [item.id]: String(
                                          item.condition === value && item.verifiedQuantity != null
                                            ? item.verifiedQuantity
                                            : value === 'Missing'
                                              ? 0
                                              : item.quantity,
                                        ),
                                      }));
                                    }}
                                  />
                                  {['Missing', 'Damaged'].includes(dirtyCondition) && (
                                    <TextInput
                                      mode="outlined"
                                      label="Số lượng thực tế có mặt"
                                      keyboardType="number-pad"
                                      value={actualText}
                                      error={!quantityValid}
                                      onChangeText={(value) =>
                                        setQuantities((previous) => ({
                                          ...previous,
                                          [item.id]: value,
                                        }))
                                      }
                                      disabled={busy}
                                    />
                                  )}
                                  <TextInput
                                    mode="outlined"
                                    label="Mô tả hiện trạng *"
                                    accessibilityLabel={`Mô tả hiện trạng ${item.name}`}
                                    multiline
                                    maxLength={2000}
                                    value={dirtyNote}
                                    onChangeText={(value) =>
                                      setNotes((previous) => ({ ...previous, [item.id]: value }))
                                    }
                                    disabled={busy}
                                  />
                                  <View style={styles.itemActions}>
                                    {dirtyCondition === 'Missing' ||
                                    dirtyCondition === 'Damaged' ? (
                                      <Button
                                        mode="contained"
                                        disabled={busy || !dirtyNote.trim() || !quantityValid}
                                        onPress={() =>
                                          reportIssue(
                                            item,
                                            group.title,
                                            dirtyCondition,
                                            dirtyNote,
                                            actualQuantity,
                                          )
                                        }
                                      >
                                        Tạo báo cáo sự cố
                                      </Button>
                                    ) : dirtyCondition === 'NotAccessible' ? (
                                      <Button
                                        mode="contained"
                                        disabled={busy || !dirtyNote.trim()}
                                        loading={busy}
                                        onPress={() => void save(item, true, 'NotAccessible')}
                                      >
                                        Lưu vướng mắc
                                      </Button>
                                    ) : (
                                      <Text variant="bodySmall" style={ui.muted}>
                                        Chọn loại vấn đề để tiếp tục.
                                      </Text>
                                    )}
                                    <Button
                                      compact
                                      disabled={busy}
                                      onPress={() => {
                                        setIssueModes((previous) => ({
                                          ...previous,
                                          [item.id]: false,
                                        }));
                                        setNotes((previous) => {
                                          const next = { ...previous };
                                          delete next[item.id];
                                          return next;
                                        });
                                        setConditions((previous) => {
                                          const next = { ...previous };
                                          delete next[item.id];
                                          return next;
                                        });
                                        setQuantities((previous) => {
                                          const next = { ...previous };
                                          delete next[item.id];
                                          return next;
                                        });
                                      }}
                                    >
                                      Hủy
                                    </Button>
                                  </View>
                                </>
                              )}
                              {item.checked &&
                                ['Missing', 'Damaged'].includes(itemCondition) &&
                                !item.incidentId &&
                                !issueMode && (
                                  <View style={styles.notice}>
                                    <Text variant="bodySmall" style={styles.issueNotice}>
                                      Cần có báo cáo sự cố liên kết trước khi hoàn tất kiểm kê.
                                    </Text>
                                    <Button
                                      mode="outlined"
                                      disabled={busy || !item.note?.trim()}
                                      onPress={() =>
                                        reportIssue(
                                          item,
                                          group.title,
                                          itemCondition as 'Missing' | 'Damaged',
                                          item.note ?? '',
                                          item.verifiedQuantity ?? undefined,
                                        )
                                      }
                                    >
                                      Tạo báo cáo sự cố
                                    </Button>
                                  </View>
                                )}
                            </>
                          )}
                        </View>
                      )}
                    </View>
                  );
                })}
            </View>
          ))}
          {!visibleGroups.length && loadedItems.length > 0 && (
            <Text variant="bodySmall" style={ui.muted}>
              Không có tài sản phù hợp với bộ lọc. Hãy đổi bộ lọc hoặc từ khóa tìm kiếm.
            </Text>
          )}
          {data.status === 'InProgress' && inventoryReady(data) && (
            <Text style={ui.muted}>
              Đã kiểm tra đủ. Hệ thống đang tự động chuyển công việc sang chờ Owner kiểm tra.
            </Text>
          )}
          {data.status === 'PendingVerification' && (
            <Text style={ui.green}>
              {data.canUpdateObservations
                ? 'Đã hoàn tất kiểm kê. Bạn vẫn có thể báo vấn đề trước khi Owner duyệt và lập biên bản.'
                : 'Đã hoàn tất kiểm kê. Chờ Owner đối soát và lập biên bản bàn giao.'}
            </Text>
          )}
          {unlinkedIssueCount > 0 && (
            <View style={styles.notice}>
              <Text style={styles.issueNotice}>
                Còn {unlinkedIssueCount} mục thiếu/hư hỏng chưa có báo cáo sự cố liên kết.
              </Text>
            </View>
          )}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  // This section lives inside the WorkspaceShell vertical ScrollView. Never
  // let the checklist's measured height collapse: otherwise its rows may paint
  // over the following handover / evidence / history cards on React Native Web.
  root: { width: '100%', flexShrink: 0, gap: 8, overflow: 'visible', padding: 10 },
  progressSummary: { width: '100%', flexShrink: 0, padding: 12, gap: 8 },
  progressSummaryHeader: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  progressLoading: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 32 },
  progressError: { gap: 2 },
  progressCount: { color: c.primary },
  progressSources: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 14, rowGap: 4 },
  progressNotice: { backgroundColor: c.amberSoft, borderRadius: 8, padding: 10, gap: 3 },
  progressNoticeTitle: { color: c.amber },
  progressNoticeText: { color: c.ink },
  progressTrack: {
    width: '100%',
    height: 6,
    minHeight: 6,
    maxHeight: 6,
    borderRadius: 3,
    overflow: 'hidden',
    backgroundColor: c.tint,
    flexShrink: 0,
  },
  progressFill: { height: 6, borderRadius: 3, backgroundColor: c.blue },
  title: { color: c.primary },
  notice: { gap: 4, padding: 10, borderWidth: 1, borderColor: c.border, borderRadius: 8 },
  tools: { gap: 8 },
  search: { backgroundColor: c.white },
  filters: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  filter: {
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    minHeight: 44,
    justifyContent: 'center',
  },
  filterSelected: { backgroundColor: c.primary, borderColor: c.primary },
  issueNotice: { color: c.red },
  group: { borderWidth: 1, borderColor: c.border, borderRadius: 12, overflow: 'hidden' },
  groupHeader: { backgroundColor: c.soft },
  groupHeaderInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 12,
    minHeight: 48,
  },
  item: { borderTopWidth: 1, borderColor: c.border, overflow: 'hidden' },
  itemHeading: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 12, minHeight: 48 },
  itemStatus: { maxWidth: '48%', alignItems: 'flex-start', gap: 4, flexShrink: 1 },
  detail: { gap: 8, padding: 12, backgroundColor: c.white },
  itemActions: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
});
