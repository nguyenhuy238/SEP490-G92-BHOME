import type { PreviewDocument as ContractDocumentView } from './contracts';
import { formatBillingDecimal } from './invoices';
import type { AdvanceRentSummary } from './advanceRent';
export function formatDraftMoney(value: string): string {
  const amount = formatBillingDecimal(value);
  return amount === '—' ? amount : amount + ' ₫';
}
export interface MainDraftInput {
  roomId: string;
  representativeResidentId: string;
  residentIds: string[];
  startDate: string;
  endDate: string;
  notes: string;
  tenantPhone: string;
  tenantPlaceOfIssue: string;
  tenantEmail?: string | null;
  expectedVersion: number;
  rentPaymentPeriods?: number;
}
export interface MainFinancialSummary {
  kind: string;
  status: string;
  monthlyRent: string;
  contractDeposit: string;
  sharedCoverage: string | null;
  holdingCredit: string;
  outstanding: string | null;
  clause: string;
}
export interface MainDraftPreparation {
  roomId: string;
  locationId: string;
  locationName: string;
  roomNumber: string;
  address: string;
  effectiveOn: string;
  residents: {
    id: string;
    fullName: string;
    maskedCitizenNumber: string;
    dateOfIssue: string | null;
    representative: boolean;
    phone?: string | null;
    dateOfBirth?: string | null;
    relationship?: string | null;
    email?: string | null;
  }[];
  charges: { id: string; name: string; chargeCode: string; rate: string; version: number }[];
  personFees?: {
    policyId: string;
    name: string;
    minimumChargeAge: number | null;
    payingCount: number;
    exemptNames: string[];
    monthlyAmount: string;
  }[];
  securityDeposit: string | null;
  paymentTerms: string | null;
  ownerName: string | null;
  blockers: string[];
  advanceRent?: AdvanceRentSummary | null;
  holdingConversion?: {
    requiredDeposit: string;
    eligibleCredit: string;
    remainingDeposit: string;
  } | null;
  initialFinancialSummary?: MainFinancialSummary | null;
}
export interface MainDraftView {
  contractCode?: string | null;
  id: string;
  status: string;
  version: number;
  input: MainDraftInput;
  preparation: MainDraftPreparation;
  appendices?: MainDraftAppendix[] | null;
}
export interface MainDraftAppendix {
  fileId: string;
  name: string;
  sourceHash: string;
  fileHash: string;
  pageCount: number;
  length: number;
}
export interface MainDraftAppendixChange {
  version: number;
  appendices: MainDraftAppendix[];
}
export interface MainDraftFiles {
  docx: ContractDocumentView;
  pdf: ContractDocumentView | null;
  previewError: string | null;
}
export interface DraftPreviewPage {
  number: number;
  width: number;
  height: number;
}
export interface DraftPreviewInfo {
  fileId: string;
  pages: DraftPreviewPage[];
}
export interface MainDraftReleaseInput {
  tenantUserId: string | null;
  expectedVersion: number;
  reviewedFileId: string;
  humanReviewed: boolean;
  emailSigning?: boolean;
}
export interface MainContractSettings {
  ownerSignerId: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  paymentTerms: string;
  additionalTerms: string;
  version: number;
  owner: {
    fullName: string;
    dateOfBirth: string;
    citizenNumber: string;
    dateOfIssue: string;
    placeOfIssue: string;
    address: string;
    phone: string;
  };
}
export type MainDraftRequest = <T>(
  path: string,
  init?: RequestInit,
  type?: 'json' | 'blob' | 'bytes',
) => Promise<T>;
const base = '/api/v1/contracts/main-drafts';
export function mainDraftClient(request: MainDraftRequest) {
  return {
    prepare(
      input: Pick<
        MainDraftInput,
        'roomId' | 'representativeResidentId' | 'residentIds' | 'startDate'
      > &
        Pick<MainDraftInput, 'rentPaymentPeriods'> & { endDate?: string; contractId?: string },
      signal?: AbortSignal,
    ) {
      const query = new URLSearchParams({
        roomId: input.roomId,
        representativeResidentId: input.representativeResidentId,
        effectiveOn: input.startDate,
      });
      if (input.endDate) query.set('endDate', input.endDate);
      if (input.contractId) query.set('contractId', input.contractId);
      if (input.rentPaymentPeriods != null)
        query.set('rentPaymentPeriods', String(input.rentPaymentPeriods));
      input.residentIds.forEach((id) => query.append('residentIds', id));
      return request<MainDraftPreparation>(`${base}/preparation?${query}`, { signal });
    },
    get: (id: string, signal?: AbortSignal) => request<MainDraftView>(`${base}/${id}`, { signal }),
    save: (id: string | null, input: MainDraftInput, key: string, signal?: AbortSignal) =>
      request<MainDraftView>(id ? `${base}/${id}` : base, {
        method: id ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
        body: JSON.stringify(input),
        signal,
      }),
    generate: (id: string, signal?: AbortSignal) =>
      request<MainDraftFiles>(`${base}/${id}/documents`, { method: 'POST', signal }),
    addAppendix: (id: string, expectedVersion: number, file: File, key: string) => {
      const body = new FormData();
      body.append('expectedVersion', String(expectedVersion));
      body.append('file', file);
      return request<MainDraftAppendixChange>(`${base}/${id}/appendices`, {
        method: 'POST',
        headers: { 'Idempotency-Key': key },
        body,
      });
    },
    removeAppendix: (id: string, fileId: string, expectedVersion: number, key: string) =>
      request<MainDraftAppendixChange>(
        `${base}/${id}/appendices/${fileId}?expectedVersion=${expectedVersion}`,
        { method: 'DELETE', headers: { 'Idempotency-Key': key } },
      ),
    appendixFile: (id: string, fileId: string, expectedVersion: number) =>
      request<Uint8Array<ArrayBuffer>>(
        `${base}/${id}/appendices/${fileId}?expectedVersion=${expectedVersion}`,
        {},
        'bytes',
      ),
    signingReview: (id: string, signal?: AbortSignal) =>
      request<ContractDocumentView>(`${base}/${id}/signing-review`, { method: 'POST', signal }),
    release: (id: string, input: MainDraftReleaseInput, key: string) =>
      request<{ id: string }>(`${base}/${id}/release`, {
        method: 'POST',
        headers: { 'Idempotency-Key': key },
        body: JSON.stringify(input),
      }),
    file: (id: string, fileId: string, signal?: AbortSignal) =>
      request<Uint8Array<ArrayBuffer>>(`${base}/${id}/documents/${fileId}`, { signal }, 'bytes'),
    previewInfo: (id: string, fileId: string, signal?: AbortSignal) =>
      request<DraftPreviewInfo>(`${base}/${id}/documents/${fileId}/preview`, { signal }),
    previewPage: (id: string, fileId: string, page: number, signal?: AbortSignal) =>
      request<Uint8Array<ArrayBuffer>>(
        `${base}/${id}/documents/${fileId}/pages/${page}`,
        { signal },
        'bytes',
      ),
    settings: (signal?: AbortSignal) =>
      request<MainContractSettings | null>(`${base}/settings`, { signal }),
    setSettings: (input: Omit<MainContractSettings, 'version'> & { expectedVersion: number }) =>
      request<void>(`${base}/settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      }),
  };
}
export const mainDraftMessages: Record<string, string> = {
  advance_rent_period_already_paid:
    'Một kỳ đã được thanh toán theo nghĩa vụ chung của phòng. Hãy tải lại các kỳ hợp lệ trước khi đăng ký.',
  advance_rent_amount_out_of_range:
    'Tổng tiền thuê trả trước vượt giới hạn được hỗ trợ. Hãy chọn ít kỳ hơn.',
  advance_rent_terms_immutable:
    'Thỏa thuận đã ràng buộc hoặc đã có thanh toán. Không thể sửa các kỳ trả trước.',
  advance_rent_runtime_unavailable:
    'Máy chủ chưa hỗ trợ đăng ký trả trước nhiều kỳ. Hãy thử lại sau.',
  advance_rent_periods_invalid: 'Chọn số kỳ tiền thuê nguyên trong giới hạn hợp đồng.',
  advance_rent_contract_end_exceeded: 'Các kỳ trả trước không được vượt ngày kết thúc hợp đồng.',
  advance_rent_batch_open: 'Phòng đang có đợt trả trước chưa xử lý xong. Không thể đăng ký thêm.',
  room_capacity_exceeded:
    'Số người ở vượt sức chứa của phòng. Hãy bớt người ở hoặc chọn phòng khác.',
  verified_contract_signer_required:
    'Hồ sơ bên thuê không khớp hợp đồng. Hãy tải lại hoặc kiểm tra hồ sơ đại diện.',
  verified_residents_with_email_required:
    'Hồ sơ bên thuê cần email đã xác nhận trước khi gửi lời mời ký.',
  verified_tenant_account_required:
    'Tài khoản liên kết chưa đủ điều kiện ký. Hãy kiểm tra hồ sơ bên thuê.',
  contract_document_integrity_failed:
    'Không xác minh được tệp hợp đồng. Hãy tạo lại PDF; nếu còn lỗi, kiểm tra kho tài liệu.',
  draft_document_missing: 'Tệp hợp đồng không còn trong kho tài liệu. Hãy tạo lại PDF.',
  draft_download_invalid: 'Tệp tải về không hợp lệ. Hãy tạo lại tài liệu rồi thử lại.',
  draft_preview_pdf_required: 'Chọn bản PDF để xem trước. DOCX vẫn có thể mở bên ngoài.',
  draft_preview_invalid_pdf: 'Bản PDF không hợp lệ. Hãy tạo lại tài liệu.',
  draft_preview_page_limit: 'Tài liệu quá dài để xem trong app. Hãy mở bản PDF bên ngoài.',
  draft_preview_page_invalid: 'Trang tài liệu không còn khả dụng. Hãy tải lại bản xem trước.',
  draft_preview_renderer_unavailable:
    'Máy chủ chưa có bộ hiển thị trang PDF. Bạn vẫn có thể tải PDF.',
  draft_preview_render_failed: 'Chưa hiển thị được trang PDF. Hãy thử lại hoặc mở PDF bên ngoài.',
  draft_preview_timeout: 'Hiển thị tài liệu mất nhiều thời gian. Hãy thử lại.',
  main_draft_signing_template_not_approved:
    'Mẫu này chỉ được phép kiểm thử. Chưa có mẫu hợp đồng được duyệt cho production.',
  main_draft_release_confirmation_required:
    'Owner cần xác nhận đã xem đúng PDF và người đại diện trước khi chuyển sang ký. Người ở mới không cần tài khoản để ký qua OTP.',
  individual_representatives_require_separate_contracts:
    'Chọn đúng người đại diện và thành viên gia đình. Các người thuê đại diện độc lập cần lập hợp đồng riêng.',
  draft_template_changed_save_again: 'Mẫu hợp đồng đã đổi. Lưu lại bản nháp rồi tạo tài liệu mới.',
  unsupported_contract_charge_unit:
    'Đơn vị tính phí chưa tương thích mẫu hợp đồng. Owner cần kiểm tra biểu phí.',
  confirmed_identity_required:
    'Hồ sơ định danh chưa đủ thông tin hợp lệ. Cần bổ sung và xác nhận thông tin, bao gồm ngày sinh của từng người ở.',
  owner_contract_settings_required:
    'Owner cần cấu hình thông tin bên cho thuê, tiền cọc và chính sách thanh toán tại cơ sở.',
  tenant_issue_date_and_address_required:
    'Hồ sơ đại diện thiếu Ngày cấp hoặc địa chỉ thường trú đã xác nhận. Cần hoàn thiện theo quy trình hồ sơ.',
  missing_policy_rent: 'Chưa có giá thuê hiệu lực tại ngày bắt đầu.',
  missing_policy_electricity: 'Chưa có giá điện hiệu lực tại ngày bắt đầu.',
  missing_policy_water: 'Chưa có giá nước hiệu lực tại ngày bắt đầu.',
  room_not_available: 'Phòng chưa đủ điều kiện lập hợp đồng.',
  room_inventory_confirmation_required:
    'Owner chưa hoàn tất kiểm kê tài sản của phòng. Hãy kiểm kê và xác nhận trước khi tạo hợp đồng.',
  location_address_required: 'Owner cần bổ sung địa chỉ cơ sở.',
  draft_version_or_status_changed:
    'Bản nháp đã thay đổi hoặc không còn ở trạng thái Draft. Hãy tải lại.',
  draft_configuration_changed_save_again:
    'Cấu hình đã thay đổi. Tải lại giá và lưu nháp trước khi tạo tài liệu.',
  rent_periods_save_again:
    'Kỳ tiền thuê đã được tính lại theo thời hạn thuê. Lưu lại bản nháp và tạo lại tài liệu trước khi ký.',
  contract_pdf_converter_unavailable:
    'Máy chủ chưa cấu hình LibreOffice để tạo PDF. Bản nháp đã được giữ lại.',
  contract_pdf_conversion_failed:
    'Chuyển DOCX sang PDF chưa thành công. Bản nháp vẫn được giữ lại.',
  contract_pdf_conversion_timeout: 'Tạo PDF quá thời gian chờ. Bản nháp vẫn được giữ lại.',
  draft_document_outdated: 'Tài liệu thuộc phiên bản cũ. Hãy tạo lại bản xem trước.',
  draft_appendix_invalid_pdf: 'Phụ lục phải là PDF hợp lệ, không được mã hóa.',
  draft_appendix_invalid_name: 'Tên tệp phụ lục không hợp lệ.',
  draft_appendix_limit:
    'Phụ lục vượt giới hạn: tối đa 3 tệp, 5 trang mỗi tệp, tổng 10 trang và 5 MiB.',
  draft_appendix_duplicate: 'Phụ lục này đã được thêm vào hợp đồng.',
  draft_appendix_bundle_limit: 'PDF hợp đồng kèm phụ lục vượt 20 trang hoặc 10 MiB.',
};
