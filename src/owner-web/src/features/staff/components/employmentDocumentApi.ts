import { ownerError, type useOwnerAction } from '../../../hooks/useOwnerWorkspace';
import type { EmploymentDocument } from '../staffContracts';

export const maxEmploymentFiles = 10;
export const maxBytes = 10 * 1024 * 1024;
export type PendingEmploymentFile = { id: string; file: File };
type Request = ReturnType<typeof useOwnerAction>['request'];
export function employmentDocumentsPath(staffId: string, periodId: string) {
  return `/api/v1/staff/${encodeURIComponent(staffId)}/employments/${encodeURIComponent(periodId)}/documents`;
}
export function uploadEmploymentFile(
  request: Request,
  path: string,
  item: PendingEmploymentFile,
  sortOrder: number,
) {
  const body = new FormData();
  body.append('file', item.file);
  body.append('documentId', item.id);
  body.append('sortOrder', String(sortOrder));
  return request<EmploymentDocument>(path, { method: 'POST', body });
}
export function employmentFileError(error: unknown) {
  const code = (error as { problem?: { code?: string } })?.problem?.code;
  const messages: Record<string, string> = {
    employment_document_limit:
      'Kỳ hợp đồng đã đủ 10 tài liệu. Hãy ngừng sử dụng tài liệu tải nhầm trước khi thêm.',
    employment_document_too_large: 'Tệp vượt quá 10 MB.',
    employment_document_id_conflict:
      'Mã tải tài liệu đã được sử dụng với nội dung khác. Hãy kiểm tra danh sách.',
    employment_period_read_only: 'Kỳ hợp đồng đã kết thúc, chỉ có thể tra cứu.',
  };
  return messages[code ?? ''] ?? ownerError(error);
}
