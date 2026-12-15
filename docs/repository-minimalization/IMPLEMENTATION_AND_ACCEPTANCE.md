# Contract Template Engine — tổng hợp Tasks 1–6

Ngày 09/12/2026. Báo cáo tổng hợp; không phải phê duyệt triển khai.

Catalog có 41 field IDs; Main yêu cầu 24, Holding yêu cầu 22. Field Data Source Matrix và catalog gốc được giữ tại `../contract-template-field-audit/`. Kiến trúc/data flow, dữ liệu thiếu và giới hạn nhận diện nằm trong `CONTRACT_TEMPLATE_AUDIT_REPORT.md` cùng thư mục.

30 originals: 0/30 dùng ngay; A/B/C/D/E/F = 0/16/7/6/1/0. Không tính upload HTTP 200 là acceptance. Kết quả riêng từng original giữ tại `../contract-template-final-acceptance/ORIGINAL_30_TEMPLATES_RESULTS.csv`.

16/16 bản sửa thuộc cohort khác nhau: 01/03/10 có DB lifecycle lịch sử Task 5; 13 bản Task 6 chỉ template upload/preview/confirm. Xem `OWNER_REPAIR_RESULTS.csv`; automation không thay UAT người dùng độc lập.

Task 1 xác minh nguồn dữ liệu backend. Task 2 harden ordinary recognition, kinds, supported regions, label/context và signature/financial/runtime validation. Task 3 hướng dẫn Owner theo field, ví dụ sửa Word, phân biệt confirm với assignment và dữ liệu minh họa. Task 4 chạy corpus và phát hiện negative semantic control. Task 5 xử lý semantic mismatch mà không regenerate lịch sử; chi tiết và các lượt kiểm thử dưới đây. Task 6 chốt Single-Owner, 13 bản sửa bổ sung, private-file/role/Location scope; giữ riêng FINAL_SCOPE_ACCEPTANCE và FINAL_RELEASE_DECISION.

Single-Owner được chủ nghiệp vụ xác nhận; cross-Owner cùng deployment OUT OF SCOPE. ENGINE IMPLEMENTATION COMPLETE: YES trong supported scope. CAPSTONE DEMO READY: YES cho Testing có chuẩn bị. PRODUCTION RELEASE READY: NO — RB-02 audit DB/private storage lịch sử BLOCKED và RB-03 UAT độc lập NOT RUN. Không thay provider ký thật hoặc chứng minh ngân hàng thật bằng adapter Testing.

Evidence lịch sử, lỗi harness và các báo cáo gốc vẫn tồn tại trên đĩa và trong archive đã xác minh; cách truy xuất tại README.md. Không cộng các lượt regression lặp thành test mới.

## Chi tiết triển khai, semantic validation và regression Task 5

# Task 5 — xử lý semantic binding và hồi quy

Ngày 09/12/2026, nhánh `member/Long`. **TASK 5 Complete: YES trong phạm vi triển khai/kiểm thử và công khai các phần BLOCKED/NOT RUN; RELEASE READY: NO.** Không phát hành hoặc sửa dữ liệu lịch sử.

## Thay đổi

Đã đọc yêu cầu Task 5, AGENTS root/Owner Web, báo cáo Task 1–4, corpus và negative source. Traceability BF-03/BF-04, UC-13..19, GBR-01..04/18; tài chính BF-06/GBR-10. `TRACEABILITY_AND_PLAN.md` ghi phạm vi, thứ tự và negative acceptance trước sửa. Working tree có thay đổi Tasks 1–4; không revert các thay đổi đó.

RB-01 được tái hiện lại trước sửa bằng đúng bytes/SHA256 Task 4. Sau sửa, `ContextualDocxFields.Find` cung cấp các nhãn đã chọn cho cùng logic ordinary recognition và semantic validation; `SemanticContexts` dùng đúng party/table contexts của recognizer. `DocxSemanticCompatibility` chỉ đối chiếu token ngay trong vùng giá trị được nhãn xác định hoặc ô kế bên theo cấu trúc được hỗ trợ. Ưu tiên alias dài, party, ContractKind; không fallback từ nơi cấp sang số CCCD. Unknown context không bị suy đoán. Không đọc dữ liệu kinh doanh để đoán mapping.

`DocxTemplateValidator` gọi semantic validator cho body/header/footer liên kết. Vì processor luôn validate trước thay token, runtime và regenerate/release đi qua cùng gate. `ContractTemplateManagementService` kiểm lại cached preview generation trước trả hash, confirm và assignment; validation download bổ sung kết quả semantic hiện tại mà không ghi lại validation/history. `DynamicMainTemplateBinding` giữ binding và chuyển mã lỗi phù hợp. Download tài liệu đã tạo vẫn theo quyền/hash, không gọi lại processor để sửa lịch sử.

Recognizer vẫn thu các field hợp lệ nếu lỗi preflight chỉ là semantic, để Owner thấy checklist đầy đủ thay vì một danh sách thiếu field giả. Nếu lỗi cấu trúc/syntax thì vẫn dừng; invalid source không được persist bản normalize sửa một phần. `TemplateRecognitionReport` giữ nhãn, vị trí, source excerpt và hướng dẫn từ metadata hiện có. UI Task 3 tái dùng, thêm nhãn “Thông tin không phù hợp” và runtime message; không thêm modal/route.

Tương thích địa điểm ký dùng địa chỉ Location theo chính sách đã có và Main standard được bảo toàn. Date Day/Month/Year/YearAfter20, alias và nhiều trường cùng dòng không bị đổi nghĩa. Các nhãn/alias/cấu trúc không được nhận diện đủ chắc không được chứng nhận semantic đúng. Bảng merge/phức tạp không tự suy đoán quan hệ.

## File sửa

- Backend: `ContextualDocxFields.cs`, `DocxTemplateRecognitionEngine.cs`, `DocxTemplateValidator.cs`, mới `DocxSemanticCompatibility.cs`, `TemplateRecognitionReport.cs`, `ContractTemplateGuidance.cs`, `ContractTemplateManagementService.cs`, `DynamicMainTemplateBinding.cs`.
- Owner Web: `validationResultModel.ts`, `ownerTemplateMessages.ts`, bổ sung `OwnerTemplateGuidance.test.tsx`.
- Test: mới `TemplateSemanticCompatibilityTests.cs`, `TemplateSemanticInventoryTests.cs`, `Task5OwnerRepairedWorkflowTests.cs`; bổ sung các helper Task 4 để redirect output, kiểm historical boundary, pinned legacy, exact-copy lifecycle và browser thật. Test cũ `HistoricalNormalizedWrongBindingIsNotAutomaticallyRewritten` đổi expectation từ tái hiện lỗi sang chặn lỗi theo yêu cầu Task 5, vẫn assert source hash không đổi.
- Công cụ: `Audit-ContractTemplateInventory.sql` READ ONLY, `Test-Task5RuntimeGuidance.mjs`, `Report-ContractTemplateTask5.py`; báo cáo/evidence trong thư mục này.

## Kết quả đã thực thi

- Unit mới cuối: **222 passed / 0 failed / 0 skipped**, gồm bộ 195 Task 2 và phần bổ sung/recorder Task 5. Hai recorder audit Task 1 thêm vào filter: 195 ca cũ + 2 recorder bổ sung + 25 ca semantic = 222 xUnit cases. 18 ca negative có 10 ca mỗi ca kiểm ba layout (38 lượt kiểm source), 7 ca positive; không gọi 38 layout assertions là 38 xUnit tests. **65/65 label probes**, **27/27 audit assertions** nằm trong cùng lượt, không cộng vào test count. `evidence/final-probes/` và TRX `contract-template-task5-unit-verified`.
- Integration lifecycle: **23/0/0** ở `contract-template-task5-lifecycle-retry`, gồm đúng 01/03/10 → Active, Main A/B version binding, Holding conversion/custom/expiry, shared/ordinary/household/partial/legacy/renewal financial clauses và source-departure gates, permission/version/assignment và legacy negative boundary. Signing adapter Development mô phỏng; payment callback tổng hợp được backend xác minh. Không gọi đó là ký pháp lý hoặc giao dịch ngân hàng thật.
- HTTP corpus/static: lượt đầu **3/0/0**. 30 originals đúng SHA256, acceptance/error counts không đổi Task 4: **A/B/C/D/E/F = 0/16/7/6/1/0**, không mẫu gốc dùng ngay; không yêu cầu 30/30 được nhận. Hai chuẩn Main/Holding vẫn preview/confirm/runtime PDF. Static rent/deposit conflict vẫn bị runtime chặn; giá cố định khớp vẫn qua. Lượt cuối **5/0/0** (`contract-template-task5-final-http`) chạy lại corpus/static/semantic boundary, pinned legacy và permission/version/assignment; browser pipeline cùng followup sửa ba bản đều complete, không ghi JavaScript error.
- UI component hồi quy: **105/0/0**, `evidence/ui-tests-final.json`. Typecheck PASS; lint 0 lỗi, một warning sẵn có `ContractsNavigation.test.tsx:138`. Owner Web Vite build thật chạy trong browser harness; có warning bundle >500kB. Detector impeccable **0 finding**, không đổi layout.
- Runtime Owner UI cuối: **2/0/0** tích hợp bổ sung (`contract-template-task5-runtime-verified`), gồm semantic boundary/validation download và copy 01 runtime guidance. Fixture tổng hợp tạo bản nháp có sẵn rồi pin đúng version copy01 trước capture dữ liệu, calendar chưa được cấu hình; không sửa binding đã có hoặc tắt immutable trigger. UI “Xem trước hợp đồng” gọi save thật, capture dữ liệu backend thật và nhận 409 `contract_template_placeholder_data_required`; thông báo tiếng Việt hiển thị và hai ngày đang nhập giữ nguyên, desktop/768px không overflow, không JavaScript error. `evidence/ui-runtime-verified/missing-calendar-ui/api-evidence.json` và lượt xác nhận **1/0/0** ở `evidence/ui-runtime-capture-confirmation/` (ảnh riêng thông báo ở trên, dữ liệu nhập ở dưới, 768px). Không cộng ca lặp này thành test mới. Đây là fixture lịch sử tổng hợp, không khẳng định mô hình tạo mới thông thường cho phép bỏ qua calendar.
- Live template UI: backend/API thật, PostgreSQL16/MinIO private disposable, converter thật, Edge. Upload controls, negative hướng dẫn, standard PDF/confirm/assignment, download nguyên bản; desktop/768px, không HTTP mocking. Browser JSON lưu errors/stage và ảnh. Phiên sửa 01/03/10 tiếp tục được tự động hóa qua upload version mới, không phải Word UAT độc lập.
- Pinned historical contract fixture: `ProcessContractAsync` và documents endpoint từ chối semantic mismatch/409; source/hash/binding giữ nguyên. Confirmed/Archived old-template fixture vẫn tải file/PDF đã có nguyên byte. Đây là dữ liệu giả mới tạo trong test DB, không phải production inventory.
- Audit tool self-check: **1/0/0**, xác định safe trong phạm vi, mismatch, integrity error và missing file bằng bốn fixture tổng hợp. Không tính như audit lịch sử thật.

`FINAL_REGRESSION_RESULTS.csv` và `SEMANTIC_VALIDATION_MATRIX.csv` lưu từng lượt/test, expected/actual/environment/evidence; `TASK_5_METRICS.json` giữ mẫu số/scope. Không cộng các lượt lặp vào pass rate chung. Không thay bằng chứng Task 4; output mới được redirect. `git diff --check` không có lỗi whitespace (có cảnh báo chuyển CRLF sẵn có).

## Lỗi trung gian và giới hạn

Lượt unit trước sửa 11 fail/6 pass chứng minh thiếu gate. Lượt đầu sau sửa phát hiện Main standard dùng Location.Address ở địa điểm ký và test cũ vẫn mong tái hiện bug; đã bảo toàn policy cũ và cập nhật regression đúng nhiệm vụ. Các lượt filter từng phần 152/186/214/221 không phải bộ final 222.

Lượt UI component đầu 86/1 do assertion tìm nguyên văn category trong dòng có cả tên field; sửa selector, không sửa UI để chiều test. Helper mới có lỗi import EF/local variable trùng tên và build từng bị khóa bởi testhost chạy song song; ghi nhận là lỗi harness/build, không phải pass hoặc production defect. Các lượt runtime UI ban đầu dùng wizard tạo Contract trực tiếp thay vì onboarding MainDraft nên chưa chạm calendar gate; snapshot thiếu dữ liệu cũng được UI save capture lại từ lịch hiện có. Những thất bại đó giữ nguyên TRX/ảnh, không tuyên bố là lỗi production. Lượt cuối đạt sau sửa selector dùng “Ngày kết thúc” của MainDraftDetailPanel (khác wizard “Ngày hết hạn”); cả 409 và hướng dẫn đã xuất hiện ở lượt trước nhưng assertion sai nhãn nên vẫn giữ fail. Scope cuối được mô tả ở mục kết quả, không dùng số unit thay thế. Bộ semantic cuối bổ sung ca token YearAfter20 của ngày kết thúc đặt trong biểu thức ngày bắt đầu; prefix 20 không được làm checker bỏ qua token sai.

RB-02 BLOCKED vì chưa có target lịch sử được cấp quyền; có runbook/tool, không tuyên bố tất cả lịch sử an toàn. Word UAT độc lập NOT RUN; có `OWNER_UAT_GUIDE.md`, không báo thời gian người thật bằng automation. RB-04 có căn cứ kiến trúc Single-Owner nhưng không có cross-Owner PASS hoặc tự coi đã nghiệm thu multi-Owner. Chi tiết `REMAINING_RELEASE_BLOCKERS.md`.

## Trạng thái bàn giao

- RB-01 Semantic mismatch fixed: **YES, trong phạm vi nhãn/context xác định**.
- Semantic negative/positive: PASS bộ hồi quy đã nêu; exact Task4 control bị chặn. Không có False PASS mới quan sát sau sửa; **không chứng nhận mọi ngôn ngữ/bố cục**.
- Runtime protection for legacy templates: **YES** trong fixture Confirmed/Archived và contract pinned; không tự sửa tài liệu/binding.
- RB-02 Historical inventory: **BLOCKED / NOT AUDITED**.
- RB-03 Owner acceptance: ba bản sửa accepted và full DB lifecycle **3/3**; UAT Word độc lập **NOT RUN**; runtime UI **PASS** với fixture có sẵn/capture thiếu calendar đã mô tả.
- RB-04 Cross-Owner permission: **Single-Owner có căn cứ; cần xác nhận phạm vi nghiệm thu, không báo PASS hai Owner**.
- Original ready: **0/30**, phân nhóm không đổi. Owner-repaired accepted: **3/3**.
- New False FAIL confirmed: **0** trong oracle đã chạy; overall unknown-document accuracy không được suy ra 100%.
- Required policy changed: **NO** (catalog41/Main24/Holding22). Database schema changed: **NO**. Signature safety weakened: **NO**. Historical documents modified: **NO**.
- Payment/signing/activation/handover business logic changed: **NO**; backend document validation hardening: **YES**.
- Remaining release blockers: legacy inventory, UAT độc lập và xác nhận phạm vi quyền; **RELEASE READY: NO**.
