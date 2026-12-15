# Lỗi tải mẫu hợp đồng trên Staging ngày 03/12/2026

## Phạm vi và truy vết

Yêu cầu sửa `GET /api/v1/contract-templates?type=Main` trả 503 và kiểm tra CI/CD.
BF-03/04, UC-14/15, GBR-01/02/04/13/18; NFR vận hành và tính toàn vẹn tài liệu.
Nguồn đối chiếu: AGENTS.md, tài liệu Phase 3/6 của mẫu hợp đồng,
`ContractTemplatesController`, `ContractTemplateManagementService`, hai migration
`20261201000100_ContractTemplateManagement`, `20261202000100_MainTemplateBindings`,
workflow CI và release hiện có. Không thay đổi quy tắc ký, thanh toán hoặc kích hoạt.

## Nguyên nhân đã xác nhận

Ngày 03/12/2026, kiểm tra metadata chỉ đọc trên database Staging
`bhome_compact24_dev_f723d9c0ff6acd3c4cce870df1e72989` trả NULL cho cả bốn bảng
`bhome_templates.templates`, `versions`, `assignments`, `main_bindings`.
Database này được bootstrap bằng SQL, không có bảng EF migration history.
Không được chạy lại toàn bộ EF baseline hoặc thêm history giả.

Ứng dụng Staging đang chạy commit `b2e2aaea5e329f3e84b57ca1f626a1dee40bf1f8`,
[CI 47135360035](https://github.com/nguyenhuy238/SEP490-G92-BHOME/actions/runs/47135360035)
đã SUCCESS. [CI 47131763045](https://github.com/nguyenhuy238/SEP490-G92-BHOME/actions/runs/47131763045)
của `member/Long` cũng SUCCESS. Đây là trạng thái đọc từ GitHub, không phải kết quả
của những thay đổi local trong phiên sửa này.

Danh sách mẫu truy vấn schema mở rộng còn thiếu; exception handler ánh xạ missing
table thành 503 `database_schema_incompatible`. Guard release chỉ kiểm checksum
`BHOME_24_TABLES.sql`, nên không phát hiện thiếu schema `bhome_templates`.
CI integration tự áp migration vào PostgreSQL riêng, vì vậy CI xanh không chứng minh
database Staging đã được nâng cấp. Dòng browser extension `runtime.lastError` trong
ảnh không phải bằng chứng nguyên nhân của HTTP 503 này.

## Thay đổi và tiêu chí nghiệm thu

- `deploy/vps/contract-template-preflight.sql`: SELECT chỉ đọc kiểm đủ cột của bốn
  bảng và ba trigger bảo vệ phiên bản, assignment, binding; trigger phải hoạt động
  và trỏ đến đúng hàm trong schema mẫu.
- `deploy/vps/deploy-release.sh`: lấy preflight từ đúng SHA release, kiểm đúng
  database Staging/Production bằng transaction mặc định chỉ đọc. Thiếu artifact,
  lỗi psql hoặc kết quả khác `t` đều chặn trước backup, pull image và thay container.
  Không tự chạy migration; giữ nguyên checksum guard cho 24 bảng public.
- Integration test chạy migration trước/sau, thiếu extension, chỉ có migration đầu,
  thiếu cột, trigger bị tắt và schema đầy đủ. Preflight phải chạy được trong
  transaction READ ONLY, không DDL hoặc tạo history.
- Test deployment chạy chính đoạn Bash trên Linux: hai môi trường, schema không
  hoàn chỉnh, kết quả sai định dạng, lỗi database và thiếu artifact.

Guard tại VPS là script root-owned đã cài riêng. Sửa source này chưa cập nhật script
đang chạy; cần rollout bản script đã review theo quy trình operator hiện có.

## Gói SQL chuẩn bị, chưa áp lên Staging

Gói local `.tools/contract-template-staging-repair/` chứa `apply.sql`, `review.json`,
`verification.json`. SQL lấy đúng nội dung hai migration từ commit đang triển khai,
đã đối chiếu với source local. Có transaction, timeout, kiểm đúng tên database và
từ chối nếu schema đã tồn tại. Chỉ tạo extension; không sửa public business rows,
không chèn EF migration history và không chạy baseline.

SHA-256 của `apply.sql`:
`95dade6bd4d795697082a3ff2bb72afea2d1c2f33d54bdafd6c0e75f9e70df29`.

Sau khi được duyệt riêng: giữ khóa release chung/Staging, xác minh target và hash,
backup private, restore thử riêng, áp gói SQL bằng operator, chạy lại preflight,
kiểm tra Owner list Main/Holding và assignment; đối chiếu dữ liệu trước/sau.
Không áp Production. Không tự bật dynamic rendering hoặc legal approval flags.
Chưa thực hiện các thao tác thay đổi Staging này.

## Kiểm chứng đã thực thi

- `dotnet test tests/backend/BHome.IntegrationTests/BHome.IntegrationTests.csproj -c Release --no-restore --filter 'FullyQualifiedName~TemplateReleasePreflight|FullyQualifiedName~ContractTemplateSchemaKeepsVersions|FullyQualifiedName~SnapshotMatchesRuntime'`: PASS 4, skip 0; có build API/test project.
- `scripts/Test-Compact24Isolated.ps1 -Configuration Release -Filter 'FullyQualifiedName~OrdinaryWordUploadAndNewVersionUseRecognizedDocument|FullyQualifiedName~TemplateManagementHttpPreviewVersionsAssignmentsAndConflicts'`: PASS 2, skip 0. PostgreSQL riêng, PDF thật qua converter local, object storage tổng hợp; kiểm quyền Staff/Tenant và xung đột assignment.
- Infrastructure unit tests với filter `ContextualRecognition`, `DynamicSignatureAnchor`, `DynamicDocxEngine`, `DocxTemplateRecognition`: PASS 91, skip 0.
- `npm run test --workspace ./src/owner-web -- --run src/features/contract-templates`: PASS 4.
- `python3 -m unittest discover -s tests/deployment -p 'test_*.py' -v` trong container Linux: PASS 117, không skip test case. Bao gồm bốn regression test preflight mới.
- `npm run lint`, `npm run format:check`, `dotnet format src/backend/BHome.sln --verify-no-changes --no-restore --include tests/backend/BHome.IntegrationTests/Compact24/Compact24MigrationBaselineTests.cs`, `bash -n deploy/vps/deploy-release.sh`, `git diff --check`: PASS.
- Gói SQL trên PostgreSQL 16 disposable không network: PASS nâng cấp, chặn sai database, chặn áp lặp, preflight trước/sau; public schema và dữ liệu Owner tổng hợp không đổi.
- `postman request` tới endpoint Staging không token: 401 `authentication_required` như dự kiến; đây chỉ là probe, không có assertion collection và không chứng minh Owner list đã hoạt động.

Log/TRX của phiên sửa nằm trong `.tools/template-*.log` và
`.tools/template-repair-results/`, không commit dữ liệu môi trường.
Lượt build đầu của test mới báo thiếu namespace extension `GetDbTransaction`;
đã bổ sung using và chạy lại thành công. Lần gọi image kiểm tra Linux đầu sai
entrypoint, đã sửa và chạy trọn suite thành công. Không bỏ test hay nới guard.

Chưa chạy lại toàn bộ CI trên GitHub cho diff này, chưa publish/push/merge, chưa áp
migration hay rollout guard trên VPS. Chưa nghiệm thu Owner UI trên Staging sau sửa.
