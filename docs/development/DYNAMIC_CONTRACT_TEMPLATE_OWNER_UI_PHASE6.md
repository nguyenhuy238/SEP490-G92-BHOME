# Owner Contract Template UI — Phase 6

## Phạm vi đã triển khai

Route Owner-only `/configuration/contract-templates`, mục **Mẫu hợp đồng** trong thư viện cấu hình Owner Web. Route nằm trong ProtectedRoute hiện có; backend API vẫn Authorize Owner. Không thay đổi Mobile, payment, signing, activation, tài liệu lịch sử hoặc các cờ production.

Giao diện dùng React/MUI và API client có JWT/refresh hiện có. Hai khu vực Thư viện mẫu và Cấu hình theo cơ sở; mỗi khu vực có tab Main/Holding. Danh sách thư viện hiển thị từng phiên bản, ngày tạo, lifecycle tiếng Việt, download DOCX, preview/confirm, thêm version và dialog archive. Có mẫu BHOME, catalog lấy từ API và copy placeholder.

Wizard upload → kiểm tra/preview → xác nhận: giới hạn DOCX 5 MB, chống double-submit, thông báo lỗi validation, upload lại thành version mới, preview retry, native PDF iframe với toolbar trình duyệt và download. Hai consent checkbox mặc định false. Frontend giữ đúng templateHash/previewHash của PDF vừa tải, reset trạng thái xem/consent khi đổi version; confirm chỉ bật sau PDF load. Preview có deadline 120 giây. Đây không phải chứng cứ rằng người dùng đã đọc từng trang; backend vẫn kiểm tra việc lấy preview và consent hash.

Cấu hình cơ sở đang hoạt động: chọn default hoặc version Confirmed đúng loại; assignment/reset dùng revision backend. 409 tải lại dữ liệu và yêu cầu chọn/xác nhận lại. Không tự ghi đè. Các Location được đọc theo các trang API thay vì chỉ trang đầu.

Endpoint metadata tối thiểu mới `GET /api/v1/contract-templates/runtime-status` trả `mainEnabled` và `holdingEnabled`, tính từ hai cờ Enabled/legal-approved tương ứng. Chỉ đọc và Owner-only. Xác nhận mẫu trong UI không sửa deployment configuration. UI có cảnh báo khi dynamic renderer chưa bật.

## File

- Thêm `src/owner-web/src/features/contract-templates/templateApi.ts`, `ContractTemplatesPage.tsx`, `templateApi.test.tsx`.
- Sửa router.tsx và AppShell.tsx để nối route/navigation.
- Sửa ContractTemplatesController.cs để cung cấp runtime-status.
- Sửa ContractTemplateHttpTests.cs để kiểm tra metadata tắt và Staff/Tenant bị từ chối.
- Báo cáo này. Giữ nguyên thay đổi có từ trước trong HoldingContractFlow.tsx.

## Kiểm tra đã thực hiện

- Frontend typecheck: PASS.
- Frontend lint: không có error; còn một warning có từ trước trong ContractsNavigation.test.tsx, không liên quan feature này.
- Frontend build: PASS với origin Staging truyền qua environment của tiến trình build; không deploy. Vite cảnh báo chunk chung >500 KB. Lượt đầu bị validation chặn do origin loopback của môi trường local; không hạ guard, build lại bằng cấu hình release hợp lệ.
- API client tests: 3 Passed; kiểm tra multipart tạo version, consent/hash và revision assignment/reset. Đây là unit test với boundary giả lập, không phải UI end-to-end.
- Route guard tests hiện có: 5 Passed. Chưa có browser test xác minh click route mới với tài khoản Staff/Tenant.
- Backend solution build: PASS, 0 warning/error.
- Mechanical UI detector: không có finding trên file page.
- Backend HTTP regression `phase6-api.trx`: **1 Passed, 0 Failed, 0 Skipped**. Scenario dùng PostgreSQL test/LibreOffice thật cho Main và Holding, kèm assertions metadata mặc định tắt, Staff/Tenant bị từ chối; không phải browser UI test.

## Trạng thái trước finalization (đã được cập nhật ở phần cuối)

Chưa chạy toàn bộ thao tác Owner trong browser với API test thật và chưa có screenshot thực tế. Node hiện không có module Playwright; không được coi đây là blocker không thể giải quyết. Chưa xác minh trực quan desktop/mobile, keyboard và native PDF viewer. Kết quả unit/backend HTTP không thay thế kiểm thử đó.

Default trong màn cấu hình hiện cho tải DOCX để xem; chưa có PDF preview default trực tiếp trên UI. Progress upload dùng trạng thái indeterminate, chưa có phần trăm bytes. Version list là lịch sử đầy đủ, chưa tách thành màn detail riêng. Chưa dùng lại PrivateEvidenceViewer: iframe PDF dùng native browser toolbar, URL blob được thu hồi khi thay/đóng vòng đời component. Các lựa chọn này cần được hoàn thiện/kiểm tra trước khi chốt UX.

**Phase 6 completed: NO. Phase 7 readiness: NO.** Đây là implementation ban đầu đã build, chưa phải kết quả UI được xác minh end-to-end. Không bật feature flag, không migrate production, không xóa container/volume, không commit/push.

## Finalization — Browser E2E ngày 02/12/2026

Phần này thay thế kết luận NO ở trên. Đã dùng `playwright-core` có sẵn trong repo, Node 22 và Edge thật. Không cần thêm dependency browser. Owner Web chạy bằng Vite, request đi qua LoopbackBrowserApiBridge tới ASP.NET test host với authentication/authorization thật, PostgreSQL database riêng và bucket MinIO riêng. LibreOffice dùng image hiện có. Không dùng route mock hoặc response API giả để xác nhận thành công.

### PDF mẫu chuẩn và UI đã hoàn thiện

- Thêm endpoint Owner-only `GET /api/v1/contract-templates/defaults/{type}/preview`, dùng validator, synthetic values, processor và PDF proof hiện có. Endpoint chỉ render, không tạo template/version/assignment hoặc hợp đồng. Browser xác minh thư viện vẫn rỗng sau khi xem default Main/Holding.
- Owner xem default PDF mà không upload DOCX. Có chuyển trang, nhập số trang, zoom, download, loading/error/retry; native PDF toolbar vẫn có đầy đủ các trang.
- Bổ sung nút xem PDF mẫu chuẩn vào thư viện và cấu hình cơ sở; sửa tiêu đề dialog default, giảm chiều cao viewer ở bước consent và cho toolbar wrap để vừa laptop.
- Đổi loại Main/Holding xóa dữ liệu hiển thị cũ và giữ loading trước khi nhận dữ liệu mới, tránh hiển thị lựa chọn của loại cũ trong lúc chuyển tab.
- Giữ consent/hash theo đúng PDF tải về; checkbox không tự bật. Không có thay đổi renderer, signing, payment, activation hoặc lifecycle template.

### Kết quả các luồng browser

- **Main và Holding:** mở navigation thật, xem default PDF, chuyển trang/zoom, download DOCX, dùng file test có thêm nội dung thực tế trong XML DOCX, upload qua UI, render PDF thật, xác nhận hai consent, gán cơ sở và reload để kiểm tra persistence. Hai loại được quản lý độc lập.
- **Version:** upload/xác nhận V2, đọc trực tiếp assignment để xác minh vẫn giữ VersionId V1, mở lại preview V1 qua UI, chủ động chọn V2 và xác minh VersionId lưu đúng; reset qua UI và đọc lại `isDefault=true`.
- **Lỗi:** file sai định dạng bị chặn phía UI; DOCX hợp lệ về cấu trúc nhưng thiếu Contract.Id được backend trả validation rõ trường và không có nút tiếp tục xác nhận. Preview thất bại được tạo bằng fault injection PDF-write tại test storage, API thực trả lỗi; mẫu đã upload được giữ lại và retry thành công khi storage test được khôi phục. Không thay response ở browser.
- **409:** một request API thật cập nhật revision trong lúc UI giữ revision cũ. UI báo cấu hình thay đổi, tải lại state và Owner chọn lại; không ghi đè tự động.
- **Quyền:** browser context riêng đăng nhập Staff/Tenant không vào được thư viện; request API từ context xác thực riêng nhận 403. Owner flow dùng role Owner thật.
- **Feature flag:** UI hiển thị thông báo chức năng áp dụng mẫu động chưa kích hoạt, dù mẫu có thể xác nhận và cấu hình. Không bật flag qua thao tác UI.
- **Laptop:** kiểm tra 1440×1000 và 1366×768; assertion không có horizontal overflow ở document. Không ghi nhận JavaScript `pageerror` trong lượt thành công. Các HTTP lỗi 409/503/403 là các tình huống có chủ đích, không được tính là lỗi runtime.

### Screenshot thật

Đã lưu và kiểm tra trực quan bộ ảnh ở `artifacts/phase6/screenshots/`:

- `01-template-library-main.png`
- `02-template-library-holding.png`
- `03-default-pdf-preview.png`
- `04-upload-template.png`
- `05-validation-result.png`
- `06-custom-pdf-preview.png`
- `07-confirm-template.png`
- `08-version-history.png`
- `09-location-assignment.png`
- `10-validation-error.png`
- `11-laptop-layout.png`

Đây là ảnh từ ứng dụng thật và dữ liệu tổng hợp, không phải mockup. Không có token, credential hoặc thông tin khách thuê thật trên ảnh. Ảnh `failure.png` từ lượt debug cũ không nằm trong danh sách bằng chứng cuối. File `browser-result.json` ghi kết quả browser và danh sách 11 ảnh; artifacts tiếp tục được Git bỏ qua.

### File bổ sung/chỉnh sửa khi finalization

- ContractTemplateManagementService.cs và ContractTemplatesController.cs: endpoint default preview chỉ đọc.
- ContractTemplatesPage.tsx: default preview, controls, tiêu đề, kích thước dialog và trạng thái đổi tab.
- Thêm `scripts/Test-ContractTemplatesBrowser.mjs`.
- Thêm `tests/backend/BHome.IntegrationTests/Compact24/TemplateOwnerBrowserTests.cs`: fixture HTTP/MinIO/browser riêng và fault controller chỉ có trong test assembly.
- Báo cáo này. Không thêm dependency hoặc đổi các màn hình không liên quan.

### Các lỗi thiết lập test đã xử lý

Docker/PostgreSQL test ban đầu chưa chạy; đã bật lại container test hiện có. Browser fixture được tách database riêng để không trùng schema khi chạy chung API regression. Cấu hình thư mục xuất PDF được truyền đầy đủ cho test HTTP. Script chọn lại tab Holding sau reload và chờ loading; chuyển bước xác nhận bằng bàn phím để tránh điểm click đổi vị trí khi PDF plugin cập nhật bố cục. Những lượt thất bại này không được dùng làm bằng chứng thành công cuối.

### Kiểm tra cuối

- Frontend build (tsc + Vite): PASS với cấu hình Staging của tiến trình build, không deploy; vẫn có cảnh báo chunk chung >500 KB.
- Typecheck: PASS. Lint: 0 error, một warning cũ trong ContractsNavigation.test.tsx. Đã đối chiếu `git show HEAD` và xác nhận phép gán `navigate = useNavigate()` có từ trước, không có diff Phase 6 ở file đó.
- Frontend tests liên quan: **8 Passed, 0 Failed, 0 Skipped** (API client và route guards).
- Browser E2E: **1 Passed, 0 Failed, 0 Skipped**, `phase6-browser-final.trx`, gồm các luồng A–D và role/flag/laptop ở trên.
- Backend HTTP regression: **1 Passed, 0 Failed, 0 Skipped**, `phase6-api-final.trx`; không cộng lại các lượt debug hoặc scenario trùng.
- Mechanical UI detector: không có finding. `git diff --check`: PASS.

Backend solution build cuối: **PASS, 0 warning, 0 error**. Browser cũng đã tải PDF mặc định Main/Holding qua nút Tải PDF và kiểm tra file tải về có header `%PDF-` hợp lệ. Tổng các lượt cuối: **10 Passed, 0 Failed, 0 Skipped** (8 unit frontend, 1 scenario browser E2E nhiều luồng và 1 scenario HTTP backend).

**Phase 6 completed: YES. Phase 7 technical readiness: YES.** Không còn blocker kỹ thuật thuộc phạm vi finalization. Đã xác minh các luồng browser với API thật, không chỉ dựa trên unit/service test. Nội dung pháp lý vẫn cần Owner duyệt trước rollout; feature flags production không được thay đổi. Không triển khai Phase 7, không migrate production, không ghi đè HoldingContractFlow.tsx, không xóa container/volume hiện có và không commit/push.
