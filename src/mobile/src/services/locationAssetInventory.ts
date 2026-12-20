import { guid } from '../../../../packages/client-core/src/contracts';
import type { MobileApi } from '../lib/api';

export interface LocationAssetInventoryItem {
  id: string;
  roomId: string | null;
  roomNumber: string | null;
  assetId: string | null;
  name: string;
  quantity: number;
  verifiedQuantity?: number | null;
  recheckOfHandoverContractId?: string | null;
  requiresDirectRecheck?: boolean;
  commonArea: string | null;
  checked: boolean;
  /** Staff's factual observation; Unassessed is retained for legacy snapshots. */
  condition?: 'Unassessed' | 'Intact' | 'Missing' | 'Damaged' | 'NotAccessible';
  inherited: boolean;
  sourceHandoverContractId: string | null;
  note: string | null;
  incidentId: string | null;
  incidentRecheckRequired?: boolean;
  recheckedIncidentId?: string | null;
  incidentStatus?: string | null;
  recheckEvidenceIds?: string[] | null;
  /** Read-only provenance of a matching check carried from the prior Staff's task. */
  priorStaffTaskId?: string | null;
  priorStaffUserId?: string | null;
}

export interface LocationAssetScopeRemoval {
  previousItem: LocationAssetInventoryItem;
  confirmedBy?: string | null;
  confirmedAt?: string | null;
  ownerApproved?: boolean;
}

export interface LocationAssetInventory {
  taskId: string;
  locationId: string;
  assignmentId: string;
  status: string;
  version: number;
  totalCount: number;
  checkedCount: number;
  items: LocationAssetInventoryItem[];
  /** Not checklist items: rooms still awaiting Owner's original inventory confirmation. */
  pendingOwnerRooms?: string[] | null;
  pendingOwnerCommonAssets?: boolean;
  canUpdateObservations?: boolean;
  scopeRemovals?: LocationAssetScopeRemoval[] | null;
  previousScopeQuantities?: LocationAssetInventoryItem[] | null;
}

export interface LocationAssetInventoryReconcilePreview {
  taskId: string;
  version: number;
  currentCount: number;
  ownerConfirmedCount: number;
  removedCount: number;
  addedCount: number;
  preservedChecks: number;
  canApply: boolean;
  blockedReason: string | null;
}

export function inventoryCanUpdateObservations(view: LocationAssetInventory | null | undefined) {
  return (
    !!view &&
    (view.status === 'InProgress' || view.status === 'PendingVerification') &&
    (view.canUpdateObservations ?? view.status === 'InProgress')
  );
}

export function inventoryReady(view: LocationAssetInventory | null): boolean {
  return (
    !!view &&
    view.status === 'InProgress' &&
    view.totalCount > 0 &&
    !view.pendingOwnerRooms?.length &&
    !view.pendingOwnerCommonAssets &&
    !view.scopeRemovals?.some(
      (entry) => !entry.ownerApproved && (!entry.confirmedBy || !entry.confirmedAt),
    ) &&
    Array.isArray(view.items) &&
    view.items.length === view.totalCount &&
    view.checkedCount === view.totalCount &&
    view.items.every((item) => {
      if (!item.checked || item.incidentRecheckRequired) return false;
      const condition = item.condition ?? 'Unassessed';
      if (condition === 'Missing' || condition === 'Damaged')
        return !!item.note?.trim() && !!item.incidentId;
      if (condition === 'NotAccessible') return !!item.note?.trim();
      return true;
    })
  );
}

export function inventoryGroups(items: LocationAssetInventoryItem[]) {
  const groups = new Map<string, { title: string; items: LocationAssetInventoryItem[] }>();
  for (const item of items) {
    const key = item.roomId ? `room:${item.roomId}` : `common:${item.commonArea ?? ''}`;
    if (!groups.has(key)) {
      groups.set(key, {
        title: item.roomId
          ? `Phòng ${item.roomNumber || 'chưa rõ số'}`
          : `Khu vực chung${item.commonArea ? ` · ${item.commonArea}` : ''}`,
        items: [],
      });
    }
    groups.get(key)!.items.push(item);
  }
  return [...groups.entries()]
    .sort(([a, av], [b, bv]) => {
      if (a.startsWith('room:') !== b.startsWith('room:')) return a.startsWith('room:') ? -1 : 1;
      return av.title.localeCompare(bv.title, 'vi', { numeric: true });
    })
    .map(([, value]) => value);
}

export function locationAssetInventoryClient(api: MobileApi) {
  const path = (taskId: string) =>
    `/api/v1/operational-tasks/${guid(taskId)}/location-asset-inventory`;
  return {
    get: (taskId: string, signal?: AbortSignal) =>
      api.request<LocationAssetInventory>(path(taskId), { signal }),
    reconcilePreview: (taskId: string, signal?: AbortSignal) =>
      api.request<LocationAssetInventoryReconcilePreview>(`${path(taskId)}/reconcile-preview`, {
        signal,
      }),
    reconcile: (taskId: string, version: number, key: string) =>
      api.request<LocationAssetInventory>(`${path(taskId)}/reconcile`, {
        method: 'POST',
        headers: { 'Idempotency-Key': guid(key) },
        body: JSON.stringify({ version, confirmed: true }),
      }),
    quickConfirm: (taskId: string, version: number, roomId: string | null, key: string) =>
      api.request<LocationAssetInventory>(`${path(taskId)}/quick-confirm`, {
        method: 'POST',
        headers: { 'Idempotency-Key': guid(key) },
        body: JSON.stringify({ version, confirmed: true, roomId }),
      }),
    beginRecheck: (taskId: string, itemId: string, version: number, key: string) =>
      api.request<LocationAssetInventory>(`${path(taskId)}/items/${guid(itemId)}/recheck`, {
        method: 'POST',
        headers: { 'Idempotency-Key': guid(key) },
        body: JSON.stringify({ version }),
      }),
    updateItem: (
      taskId: string,
      itemId: string,
      input: {
        version: number;
        checked: boolean;
        condition: NonNullable<LocationAssetInventoryItem['condition']>;
        note: string | null;
        incidentId: string | null;
        verifiedQuantity?: number | null;
        recheckEvidenceIds?: string[];
        confirmRemoval?: boolean;
      },
      key: string,
    ) =>
      api.request<LocationAssetInventory>(`${path(taskId)}/items/${guid(itemId)}`, {
        method: 'PUT',
        headers: { 'Idempotency-Key': guid(key) },
        body: JSON.stringify(input),
      }),
  };
}
