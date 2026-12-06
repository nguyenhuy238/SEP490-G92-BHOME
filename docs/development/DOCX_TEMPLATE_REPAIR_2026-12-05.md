# Khắc phục nhận diện hợp đồng DOCX — 05/12/2026

## Phạm vi và truy vết

Yêu cầu trực tiếp của Owner trong phiên làm việc: nhận diện offline, không AI, không mapping thủ công, giữ nguyên file gốc và điều khoản; phân biệt lỗi/cảnh báo; kiểm chứng DOCX/PDF và 30 mẫu Phase 1. Owner xác nhận **“ngày thanh toán” là ngày đến hạn định kỳ**. Áp dụng BF-03/BF-04, UC-13..17, GBR-04 về hợp đồng/snapshot/chữ ký; liên quan BF-05/BF-06, UC-21..22 về lịch nghĩa vụ thanh toán. Không thay đổi kích hoạt, thanh toán thành công, quyền ký hoặc provider ký.

Nguồn đã kiểm tra: parser/logical paragraphs, recognizer, catalog/aliases, data adapter, validator, processor, PDF proof, management service/controller, Owner Web, MainDraftState, Room/RoomType, billing calendar resolver, native property/public metadata. Các báo cáo gốc có trong docs/reports; không tuyên bố đã kiểm chứng toàn bộ SRS. Chuẩn bắt buộc của mẫu tiếp tục theo catalog/policy hiện có và yêu cầu này; không suy diễn một quy định pháp lý mới.

Acceptance: nhiều trường độc lập cùng dòng; bảng nhãn/giá trị; ngày đến hạn đúng nghĩa và đúng cơ sở; cảnh báo diện tích không chặn xác nhận; lỗi bắt buộc vẫn chặn; nguồn thiếu vẫn chặn render trường bắt buộc; hash và điều khoản cố định được giữ; test âm về khác cơ sở, ngày thực trả, ngày giao cọc; preview/confirm và UI thật.

## File gốc và nguyên nhân

File: `C:/FPT/mauhopdong/02_dang_bang.docx`; bản regression giữ nguyên byte tại `tests/fixtures/contract-template-repair/02_dang_bang.docx`.

SHA-256: `4A687E89D6AD7DB25A30CE5A116E1A746D74CFE2A0EC1FB42CC0DE2D4F7B9104`.

Engine đánh số từ mảng `word/document.xml.Descendants(w:p)`, gồm cả đoạn trong ô bảng, trước khi chèn dòng ký; UI cộng 1:

- Index 42 / đoạn 43: **Diện tích (m²)**. Ô giá trị là đoạn 44, bảng 3/hàng 4/cột 2; nhãn ở cột 1; thuộc Điều 1.
- Index 51 / đoạn 52: **Hình thức thanh toán: …………………………; ngày thanh toán: …………**; thuộc Điều 2.

Ba lỗi ban đầu đã được tái hiện bằng DLL trước sửa còn lưu tại `.tools/readiness-tests/bin/BHome.IntegrationTests/debug/BHome.Api.dll`: thiếu Contract.PaymentTerms, unsupported đoạn 52 và unsupported ô bảng đoạn 43. Evidence: `.tools/template-repair/before/sample.json`.

Nguyên nhân cụ thể:

1. `UnsupportedDocxRegions` chặn ngày thanh toán trước bước tìm nhiều span, rồi bỏ qua cả đoạn. Do đó phần Hình thức thanh toán có nguồn hợp lệ cũng không được nhận diện. Không phải engine hoàn toàn chưa hỗ trợ nhiều trường hay bảng.
2. Catalog Room.Area chỉ cho Holding; Main bị chặn chủ động. RoomType.AreaM2 có tồn tại trong model, nhưng không phải diện tích đã thỏa thuận trong MainDraftState. Compact24 còn có diện tích SetupRoomDefaults và metadata công khai được chụp khi xuất bản; không được lấy dữ liệu tin đăng làm dữ liệu hợp đồng.
3. Report làm mất tên trường, severity, trích dẫn và vị trí; luôn báo blocking cho recognition issue. Service/UI dùng số lượng issue thay vì thuộc tính blocking nên không hỗ trợ cảnh báo thực sự.
4. Preview thư viện dùng nước metered mặc định, mâu thuẫn mẫu ghi đ/người/tháng. Đây là dữ liệu minh họa của preview, chưa phải chính sách của một Room.
5. Độ dài dữ liệu preview có thể đẩy dòng marker ký sang trang sau và tách khỏi heading. Giữ heading với dòng ký bằng keepNext, không bỏ PDF geometry proof.

## Nguồn dữ liệu và quy tắc mới

- Điều kiện/hình thức/phương thức/cách thức thanh toán: nguồn hiện hữu `MainContractSettings.PaymentTerms`, đã được bảo vệ trong binding dữ liệu template. Đây vẫn là văn bản điều kiện đã cấu hình, chưa tạo enum phương thức ngân hàng riêng hoặc suy diễn từ payment status.
- Ngày đến hạn định kỳ/ngày thanh toán: `BillingAutomationSchedules.ResolveCalendarAsync` cho đúng Location và tháng bắt đầu thuê; lưu DueDay, DueMonthOffset, Version, LocationId và EffectiveOn vào `MainDraftState.PaymentSchedule` khi save draft. Không đọc lịch live khi render. Kiểm tra cơ sở, ngày hiệu lực và phạm vi; thiếu snapshot thì renderer báo thiếu dữ liệu, không fallback sang PaymentDeadlineAt/ActivatedAt/paid-at.
- Chu kỳ/kỳ thanh toán: `MainDraftState.Input.RentPaymentPeriods`; giữ độc lập với ngày đến hạn và điều kiện thanh toán.
- Thời hạn/hạn thanh toán chưa rõ nghĩa, ngày thực tế thanh toán, ngày giao cọc, bàn giao và diện tích ban công: vẫn ERROR, không mượn ngày định kỳ hoặc diện tích phòng.
- Diện tích phòng/diện tích sử dụng/(m²)/(m2): nhận diện thành Room.Area. Với Main chưa có diện tích chốt trong snapshot: WARNING, renderer ghi **Chưa cung cấp**, không thêm đơn vị, không ghi 0; Holding tiếp tục nguồn cũ. Không thêm cột DB.
- Điều kiện thanh toán cố định có nhãn rõ: không bắt placeholder riêng. Khi render phải khớp điều kiện backend sau chuẩn hóa dấu/chữ/khoảng trắng; mâu thuẫn vẫn bị chặn và không sửa điều khoản. Hỗ trợ hiện tại là câu có nhãn dạng `Hình thức thanh toán: ...` và các alias; không tuyên bố hiểu mọi câu pháp lý tự do.
- Required: identity/date/room/rent/deposit/utilities/signature và các trường theo catalog/policy hiện hành vẫn giữ. PaymentDueDay và RentPaymentPeriods không bắt mọi mẫu có vùng hiển thị, nhưng đã tham chiếu thì phải có nguồn. Area là optional. Mọi blank không rõ ngoài các trường được xác định optional vẫn ERROR.

Snapshot mới là thuộc tính JSON nullable, bỏ qua khi null. Test kiểm tra bytes JSON của draft cũ không đổi; không backfill mẫu/hợp đồng đã Confirmed. Upload version mới mới áp dụng nhận diện mới. Không migration schema DB trong task này.

## Kết quả và bằng chứng

Mẫu bảng: trước sửa **3 lỗi chặn**; sau sửa **0 ERROR, 1 WARNING diện tích**. Đoạn 52 nhận riêng điều kiện và ngày đến hạn. API thực thi upload → preview → xem preview → confirm thành công, giữ nguyên download original/hash. Trường ngày thực tế thanh toán vẫn Draft; preview/confirm trả 409. Staff đọc recognition trả 403. Trình duyệt thật trên fixture PostgreSQL và storage test: desktop 1440, tablet 768, không lỗi JavaScript hoặc tràn ngang.

Đã chạy:

- Infrastructure ContractSigning: **179 PASS, 0 FAIL, 0 skip**, sau bổ sung các test mới; lần chạy cuối cho thay đổi mô tả vị trí: **20 PASS, 0 FAIL, 0 skip**, ghi riêng trong `.tools/template-repair/final-location-tests.log`.
- PDF/backend adapter: **8 PASS** trong `render-final.log`; trước đó bộ API/browser + adapter/PDF contextual **7 PASS** trong `api-final.log`. Có overlap, không cộng để tuyên bố số test duy nhất.
- Owner Web: **5 PASS** (RecognitionSummary và ContractTemplatesPage), typecheck PASS, production build PASS với biến môi trường Staging chỉ cho build. Lần build đầu từ cấu hình loopback bị guard từ chối; không deploy. Build có cảnh báo chunk >500 kB.
- Impeccable mechanical detect: `[]`.
- 30 bản gốc: chạy collector API/DB/MinIO thật, preview/confirm thực và browser controls; collector PASS không có nghĩa 30 mẫu đều đủ điều kiện dùng. SHA-256 **30/30 không đổi**.

Đối chiếu khả năng sử dụng đầy đủ mẫu gốc: trước **0/30 eligible**, sau **0/30 eligible**. Phân loại acceptance nghiêm ngặt: **PASS 0; FAIL/không đủ điều kiện 26; NEEDS BUSINESS DECISION 4** (05 nhà nguyên căn, 06 căn hộ, 07 nhiều người thuê, 24 người bảo lãnh). Trong nhóm 26 có fixture file giả, ZIP hỏng, scan và thiếu dữ liệu cần được từ chối đúng thiết kế; không xem việc từ chối an toàn là lỗi engine mới. Các lỗi mandatory/source khác vẫn giữ, nên không ép tăng tỷ lệ eligible. Kết quả từng file, số trường trước/sau, lỗi, upload/preview/confirm nằm trong `.tools/template-repair/comparison.json`; raw API evidence tại `docs/contract-template-hardening/docx-repair/evidence/`. Hai thư mục evidence được ignore theo cấu hình repository hiện có.

Tái tạo đối chiếu: chạy `TemplateRepairCorpusTests` với `BHOME_TEMPLATE_REPAIR_EVIDENCE` trỏ thư mục after; chạy `Phase1SuppliedCorpusRealApiEvidence` với `BHOME_TEMPLATE_QA_PHASE=docx-repair` và admin PostgreSQL loopback cho DB disposable; sau đó `python scripts/Report-ContractTemplateRepair.py`. Không in credentials.

## Files thay đổi trong task

Backend:

- `DTOs/Contracts/MainDraftContracts.cs`, `DTOs/Contracts/ContractTemplateContracts.cs`.
- `Repositories/Contracts/MainDraftData.cs`, `Services/Contracts/MainDraftService.cs`, `Services/Contracts/ContractTemplateManagementService.cs`.
- `Integrations/Contracts/TemplateEngine/ContractPlaceholderCatalog.cs`, `ContractPlaceholderAliases.cs`, `ContractTemplateData.cs`, `DocxPlaceholderProcessor.cs`, `DocxTemplateRecognitionEngine.cs`, `UnsupportedDocxRegions.cs`, `DocumentRecognitionPolicy.cs`, `StaticContractFacts.cs`, `TemplateRecognitionReport.cs`.

Frontend:

- `src/owner-web/src/features/contract-templates/templateApi.ts`, `RecognitionSummary.tsx`, `RecognitionSummary.test.tsx`, `ContractTemplatesPage.tsx`.

Tests/tooling:

- `tests/backend/BHome.Infrastructure.UnitTests/ContractSigning/TemplateRepairCorpusTests.cs`.
- `tests/backend/BHome.IntegrationTests/Contracts/TableTemplateRepairTests.cs`.
- `tests/backend/BHome.IntegrationTests/Compact24/TableTemplateRepairHttpTests.cs`, `ContractTemplatePhase1Tests.cs` (chỉ thêm destination evidence mới).
- `tests/fixtures/contract-template-repair/02_dang_bang.docx` (bản copy nguyên gốc).
- `scripts/Test-ContractTemplateRepairBrowser.mjs`, `scripts/Report-ContractTemplateRepair.py`, tài liệu này.

Nhiều file đã có thay đổi trước phiên này; không coi toàn bộ diff của chúng là thay đổi task này. Không commit/push/merge.

## Tài liệu render và giới hạn

`.tools/template-repair/rendered/02_dang_bang-filled.docx` và `02_dang_bang-filled.pdf`: dữ liệu hoàn toàn tổng hợp từ cùng DTO/provider/snapshot backend, không lấy PII thật. PDF qua proof hai lần convert và metadata vùng ký; DOCX review bỏ marker ký nội bộ. `render_docx.py` chạy trong converter container với pdf2image dùng riêng cho QA, không thêm dependency ứng dụng. Kiểm tra PNG từng trang của PDF cuối và DOCX review.

Chưa chứng minh mọi định dạng DOCX tùy ý được hỗ trợ. Các trường hợp ngoài subset và các quyết định nghiệp vụ khác trong 30 mẫu vẫn giữ chặn. Chưa chạy toàn bộ solution/E2E hợp đồng và chưa thay API đang chạy bằng bản build mới. Cần restart backend bằng source mới và upload một version mới để dùng kết quả nhận diện mới; version đã xác nhận giữ nguyên.

Task sửa lỗi cụ thể có bằng chứng thực thi; không tuyên bố toàn bộ 30 mẫu đạt yêu cầu phát hành.
