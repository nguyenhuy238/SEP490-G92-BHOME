// Presentation only. Codes come from the API; never infer amounts or fields from prose.
export const templateScopeNote =
  'BHOME hỗ trợ các thông tin theo phạm vi quản lý của hệ thống. Nội dung khác trong mẫu cần được bạn kiểm tra trước khi xác nhận.';

export function templateOperationMessage(error: unknown, stage: 'preview' | 'runtime') {
  const problem = error as { status?: number; code?: string; problem?: { code?: string } } | null;
  if (problem?.status && [401, 403, 404].includes(problem.status)) return undefined;
  const raw = problem?.code ?? problem?.problem?.code;
  const code = raw?.replace(/^contract_template_/, '');
  if (code === 'placeholder_semantic_mismatch' || code === 'recognition_data_unavailable')
    return 'Thông tin được điền trong mẫu không phù hợp với nhãn hoặc loại hợp đồng. Hãy kiểm tra file Word và dùng phiên bản phù hợp. BHOME giữ nguyên bản nháp và mẫu đã gắn; thay mẫu áp dụng cho cơ sở không tự thay mẫu của hợp đồng hiện có.';
  if (code === 'placeholder_data_required')
    return 'Mẫu yêu cầu thông tin mà hợp đồng này chưa có dữ liệu đã chốt. Hãy bổ sung dữ liệu tại bước nghiệp vụ tương ứng hoặc chọn phương án lập hợp đồng phù hợp. Không cần tải lại mẫu chỉ để bổ sung dữ liệu hợp đồng.';
  if (code === 'placeholder_data_would_be_omitted')
    return 'Hợp đồng có thông tin cần hiển thị nhưng mẫu chưa có vùng phù hợp. Hãy kiểm tra mẫu và phương án lập hợp đồng; BHOME giữ việc chặn để không bỏ sót thông tin. Thay mẫu áp dụng cho cơ sở không tự đổi mẫu của bản nháp đã tạo.';
  if (code === 'document_data_conflict')
    return stage === 'preview'
      ? 'Nội dung ghi sẵn trong mẫu chưa thể được kiểm tra an toàn. Hãy kiểm tra các giá trị và điều kiện trong file Word; các số tiền cố định cần nhất quán và có định dạng được hỗ trợ.'
      : 'Nội dung ghi sẵn trong mẫu không phù hợp với dữ liệu của hợp đồng này. Hãy đối chiếu điều kiện đã thỏa thuận và sử dụng phương án lập hợp đồng phù hợp. BHOME không đổi giá hoặc tiền cọc để khớp mẫu; thay mẫu áp dụng cho cơ sở không tự đổi mẫu của bản nháp đã tạo.';
  return undefined;
}
