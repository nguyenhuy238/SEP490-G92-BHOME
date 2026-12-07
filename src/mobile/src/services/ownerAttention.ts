import type { WorkspaceScreen } from '../features/workspace/navigation';
import { MobileApiError, type MobileApi } from '../lib/api';

export type AttentionCategory =
  'emergency' | 'incident' | 'maintenance' | 'task' | 'contract' | 'adjustment';
export interface AttentionSource {
  category: AttentionCategory;
  path: string;
  status: string;
  title: string;
  screen: WorkspaceScreen;
  parameter: string;
  action: string;
  section?: 'signing' | 'handover' | 'lifecycle';
}
// Existing server-filtered states, including quick invoice-adjustment review.
export const attentionSources: readonly AttentionSource[] = [
  {
    category: 'emergency',
    path: '/incidents?severity=Emergency&status=Submitted',
    status: 'Khẩn cấp · Mới báo',
    title: 'Sự cố khẩn cấp',
    screen: 'incident-detail',
    parameter: 'incidentId',
    action: 'Xem cảnh báo',
  },
  {
    category: 'emergency',
    path: '/incidents?severity=Emergency&status=InProgress',
    status: 'Khẩn cấp · Đang xử lý',
    title: 'Sự cố khẩn cấp',
    screen: 'incident-detail',
    parameter: 'incidentId',
    action: 'Xem cảnh báo',
  },
  {
    category: 'maintenance',
    path: '/work-orders?workOrderStatus=PendingVerification',
    status: 'Chờ nghiệm thu sửa chữa',
    title: 'Kết quả sửa chữa',
    screen: 'maintenance-detail',
    parameter: 'workOrderId',
    action: 'Kiểm tra kết quả',
  },
  {
    category: 'task',
    path: '/operational-tasks?status=PendingVerification',
    status: 'Chờ kiểm tra kết quả',
    title: 'Công việc vận hành',
    screen: 'task-detail',
    parameter: 'taskId',
    action: 'Kiểm tra kết quả',
  },
  {
    category: 'maintenance',
    path: '/work-orders?workOrderStatus=PendingApproval',
    status: 'Chờ duyệt phương án',
    title: 'Phương án sửa chữa',
    screen: 'maintenance-detail',
    parameter: 'workOrderId',
    action: 'Xem phương án',
  },
  {
    category: 'contract',
    path: '/contracts?status=Draft',
    status: 'Chờ duyệt để ký',
    title: 'Hợp đồng nháp',
    screen: 'signing',
    parameter: 'contractId',
    action: 'Xem và duyệt hợp đồng',
  },
  {
    category: 'contract',
    path: '/contracts?status=PendingSigning',
    status: 'Đang hoàn tất chữ ký',
    title: 'Hợp đồng',
    screen: 'signing',
    parameter: 'contractId',
    action: 'Xem tiến độ ký',
  },
  {
    category: 'contract',
    path: '/contracts?status=PendingActivation',
    status: 'Chờ xác nhận kích hoạt',
    title: 'Hợp đồng',
    screen: 'signing',
    parameter: 'contractId',
    action: 'Kiểm tra hợp đồng',
  },
  {
    category: 'incident',
    path: '/incidents?severity=Normal&status=Submitted',
    status: 'Chờ tiếp nhận sự cố',
    title: 'Sự cố mới',
    screen: 'incident-detail',
    parameter: 'incidentId',
    action: 'Xem báo cáo',
  },
  {
    category: 'contract',
    path: '/contracts/handovers?stage=Owner',
    status: 'Chờ Owner xử lý bàn giao',
    title: 'Bàn giao nhận phòng',
    screen: 'signing',
    parameter: 'contractId',
    section: 'handover',
    action: 'Xem và xử lý bàn giao',
  },
  {
    category: 'contract',
    path: '/contracts/move-out-inbox?stage=Owner',
    status: 'Chờ Owner xử lý trả phòng',
    title: 'Trả phòng',
    screen: 'signing',
    parameter: 'contractId',
    section: 'lifecycle',
    action: 'Xem và xử lý trả phòng',
  },
  {
    category: 'adjustment',
    path: '/invoice-adjustments?status=Pending',
    status: 'Chờ duyệt điều chỉnh',
    title: 'Điều chỉnh hóa đơn',
    screen: 'owner-adjustment-detail',
    parameter: 'adjustmentId',
    action: 'Xem và quyết định điều chỉnh',
  },
];
export interface AttentionRecord {
  id: string;
  kind?: string;
  title?: string;
  description?: string;
  expectedOutcome?: string;
  locationId?: string;
  locationName?: string;
  roomId?: string | null;
  roomNumber?: string;
  dueAt?: string | null;
  targetCompletionAt?: string;
  createdAt?: string;
  isOverdue?: boolean;
  estimatedCost?: number | null;
}
export interface AttentionPage {
  items: AttentionRecord[];
  totalCount: number;
}

export async function loadOwnerPage<T extends AttentionRecord>(
  api: MobileApi,
  path: string,
  signal: AbortSignal,
): Promise<{ items: T[]; totalCount: number }> {
  const response = await api.request<{
    items: (T & { contractId?: string })[];
    totalCount: number;
  }>(path, { signal });
  const inbox = /^\/api\/v1\/contracts\/(handovers|move-out-inbox)\?/.test(path);
  const page =
    response && Array.isArray(response.items) && inbox
      ? {
          ...response,
          items: response.items.map((item) => item && { ...item, id: item.contractId }),
        }
      : response;
  if (
    !page ||
    !Array.isArray(page.items) ||
    !Number.isSafeInteger(page.totalCount) ||
    page.totalCount < page.items.length ||
    !page.items.every((item) => item && typeof item.id === 'string' && !!item.id)
  )
    throw new MobileApiError(502, 'invalid_response', path);
  return page as { items: T[]; totalCount: number };
}
export const attentionPageSize = 6;
export function attentionTitle(item: AttentionRecord, source: AttentionSource) {
  return (
    item.title ||
    item.description ||
    item.expectedOutcome ||
    (item.roomNumber
      ? `${source.section === 'handover' || source.section === 'lifecycle' || source.category === 'adjustment' ? source.title : 'Hợp đồng'} phòng ${item.roomNumber}`
      : source.title)
  );
}
