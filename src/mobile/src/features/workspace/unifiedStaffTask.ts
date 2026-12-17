import type { MobileApi } from '../../lib/api';
import type { WorkOrder } from '../../services/incidents';
import {
  isEmbeddedInitialMeterTask,
  isEmbeddedMoveInInventory,
  isMainMoveInWork,
  isMainMoveOutWork,
  type OperationalTask,
  type TaskPage,
} from '../../services/operationalTasks';

export type StaffTaskStatus = OperationalTask['status'];
export type UnifiedStaffTask =
  | { source: 'operational'; task: OperationalTask; key: string; status: StaffTaskStatus }
  | { source: 'repair'; task: WorkOrder; key: string; status: StaffTaskStatus };

export const workStatusMap: Record<WorkOrder['status'], StaffTaskStatus> = {
  Assigned: 'Assigned',
  InProgress: 'InProgress',
  PendingApproval: 'PendingVerification',
  PendingVerification: 'PendingVerification',
  Verified: 'Completed',
  Cancelled: 'Cancelled',
};
export const workStatusLabels: Record<WorkOrder['status'], string> = {
  Assigned: 'Cần làm',
  InProgress: 'Đang xử lý',
  PendingApproval: 'Chờ duyệt phương án',
  PendingVerification: 'Chờ nghiệm thu',
  Verified: 'Đã nghiệm thu',
  Cancelled: 'Đã hủy',
};

export function operationalTaskPath(locationId: string, status: string) {
  return (
    '/api/v1/operational-tasks?page=1&pageSize=100&locationId=' +
    encodeURIComponent(locationId) +
    '&category=Operational' +
    (status ? '&status=' + status : '')
  );
}
export function repairTaskPath(locationId: string, status: string) {
  const workStatus =
    status === 'Completed'
      ? 'Verified'
      : status === 'PendingVerification'
        ? 'PendingApproval'
        : status;
  return (
    '/api/v1/work-orders?page=1&pageSize=100&locationId=' +
    encodeURIComponent(locationId) +
    (workStatus ? '&workOrderStatus=' + workStatus : '')
  );
}

// Each source is paged independently by the server. Only then can the combined
// visible records be sorted and paged accurately (including post-scope filtering).
// Fail explicitly rather than silently presenting a partial source as complete.
async function readAll<T extends { id: string }>(
  api: MobileApi,
  path: string,
  signal: AbortSignal,
): Promise<T[]> {
  const [root, query] = path.split('?');
  const params = new URLSearchParams(query);
  const items = new Map<string, T>();
  for (let page = 1; page <= 100; page++) {
    if (signal.aborted) throw new Error('Đã hủy tải danh sách.');
    params.set('page', String(page));
    const result = await api.request<TaskPage<T>>(root + '?' + params.toString(), { signal });
    if (
      !Array.isArray(result.items) ||
      result.page !== page ||
      !Number.isSafeInteger(result.pageSize) ||
      result.pageSize < 1 ||
      result.pageSize > 100 ||
      !Number.isSafeInteger(result.totalCount) ||
      result.totalCount < 0
    ) {
      throw new Error('Máy chủ trả phân trang công việc không hợp lệ.');
    }
    for (const item of result.items) {
      if (!item.id) throw new Error('Công việc không có mã hợp lệ.');
      items.set(item.id, item);
    }
    if (page * result.pageSize >= result.totalCount) return [...items.values()];
    if (!result.items.length) throw new Error('Danh sách công việc đã thay đổi. Hãy tải lại.');
  }
  throw new Error('Danh sách quá lớn. Hãy chọn trạng thái cụ thể để tải lại.');
}
export function loadOperationalTasks(api: MobileApi, path: string, signal: AbortSignal) {
  return readAll<OperationalTask>(api, path, signal);
}
export async function loadRepairTasks(api: MobileApi, path: string, signal: AbortSignal) {
  const params = new URLSearchParams(path.split('?')[1]);
  if (params.get('workOrderStatus') !== 'PendingApproval')
    return readAll<WorkOrder>(api, path, signal);
  params.set('workOrderStatus', 'PendingVerification');
  const [approval, verification] = await Promise.all([
    readAll<WorkOrder>(api, path, signal),
    readAll<WorkOrder>(api, '/api/v1/work-orders?' + params.toString(), signal),
  ]);
  return [...new Map([...approval, ...verification].map((work) => [work.id, work])).values()];
}

export function unifyStaffTasks(
  operational: OperationalTask[],
  repairs: WorkOrder[],
  locationId: string,
  actor: string,
  status: string,
): UnifiedStaffTask[] {
  if (!locationId || !actor) return [];
  const items: UnifiedStaffTask[] = [];
  for (const task of operational) {
    if (
      task.locationId !== locationId ||
      task.currentResponsibleStaffUserId !== actor ||
      isEmbeddedMoveInInventory(task) ||
      isEmbeddedInitialMeterTask(task) ||
      isMainMoveInWork(task) ||
      isMainMoveOutWork(task)
    )
      continue;
    items.push({ source: 'operational', task, key: 'operational:' + task.id, status: task.status });
  }
  for (const task of repairs) {
    if (
      task.locationId !== locationId ||
      task.assignedStaffId !== actor ||
      !workStatusMap[task.status]
    )
      continue;
    items.push({
      source: 'repair',
      task,
      key: 'repair:' + task.id,
      status: workStatusMap[task.status],
    });
  }
  const rank: Record<StaffTaskStatus, number> = {
    InProgress: 0,
    Assigned: 1,
    PendingVerification: 2,
    Completed: 3,
    Cancelled: 4,
  };
  const date = (item: UnifiedStaffTask) => {
    const value = item.source === 'repair' ? item.task.targetCompletionAt : item.task.dueAt;
    const time = value ? Date.parse(value) : NaN;
    return Number.isFinite(time) ? time : Number.MAX_SAFE_INTEGER;
  };
  const active = (item: UnifiedStaffTask) =>
    item.status !== 'Completed' && item.status !== 'Cancelled';
  const overdue = (item: UnifiedStaffTask) => (active(item) && item.task.isOverdue ? 0 : 1);
  return [...new Map(items.map((item) => [item.key, item])).values()]
    .filter((item) => !status || item.status === status)
    .sort(
      (a, b) =>
        overdue(a) - overdue(b) ||
        rank[a.status] - rank[b.status] ||
        date(a) - date(b) ||
        a.key.localeCompare(b.key, 'en', { numeric: true }),
    );
}
