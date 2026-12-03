# PR #218: sửa lỗi CI mẫu hợp đồng

Phạm vi: sửa tích hợp kỹ thuật của quản lý/nhận diện mẫu, theo BF-03/04,
UC-14/15, GBR-01/02/04/13/18. Không thay đổi quyền, điều kiện ký,
thanh toán hoặc kích hoạt hợp đồng.

- Khai báo môi trường Node/browser cho script Playwright và áp dụng format
  của repository cho các file trong PR.
- Service truy cập EF/Compact24 thuộc namespace Infrastructure. Các workflow
  Application dùng `IDynamicContractTemplateBinding`; DI ánh xạ tới adapter
  hiện có. Fixture legacy loại bỏ các adapter Compact24 này.
- Upload giữ nguyên trường multipart `file`, dùng binding IFormFile mặc định
  để Swagger mô tả đúng file binary. Test Swagger chạy cả hai composition.
- Công cụ nâng cấp Work Order kiểm tra migration đích cùng prefix chính xác,
  không yêu cầu migration đích luôn là migration mới nhất. Test xác nhận
  lịch sử migration về sau được giữ nguyên khi chạy lại.
- Audit endpoint tạo schema extension mẫu trong database fixture riêng.
  Loại mẫu không hợp lệ trả lỗi validation trước khi đọc embedded resource.
- Xuất PDF QA trong test chỉ thực hiện khi có cấu hình thư mục; các assertion
  về nội dung/hash, quyền và trạng thái vẫn chạy khi CI không cấu hình QA.
- Browser regression mẫu hợp đồng chạy cùng integration khi có PostgreSQL
  kiểm thử. CI chuẩn bị Node 22, các package đã khóa và Chromium; runner dùng
  Node/Chromium trên Linux, giữ Edge sẵn có trên Windows. Không thêm skip vào
  allowlist của quality gate.
- Test Mobile chuyển cơ sở từ thông báo chờ hoàn tất cập nhật phân công,
  chọn cơ sở và điều hướng qua các render bất đồng bộ; vẫn xác nhận callback
  chỉ chạy một lần với đúng cơ sở.
- Bridge HTTP của browser test xử lý mã Linux EPIPE (32) khi Chromium hủy
  đọc PDF/đổi trang, giống các mã ngắt kết nối Windows hiện có. Lỗi transport
  do client đóng kết nối không che kết quả/assertion của browser khi dispose.
  CI giữ log runner và ảnh lỗi nếu browser test thất bại.

Kiểm chứng liên quan: lint/Prettier trên checkout sạch của PR; dotnet format;
regression DI, Swagger, migration, audit route, OCR, kiến trúc và workflow mẫu.
Kết quả thực thi được lưu trong `.tools/pr218-*` tại máy chạy; các file này
không được commit. Trạng thái CI từ xa phải đối chiếu commit mới của PR.

## Sửa tiếp theo từ CI #479 ngày 03/12/2026

Nguồn lỗi: run `47112025921`, commit `df255893`, chỉ
`backend-integration (3)` có test thất bại. `backend`, `build-staging-images`
và `ci-quality-gate` thất bại theo kết quả phụ thuộc. Phạm vi vẫn là hồi quy
kỹ thuật của BF-03/04, UC-14/15 và workflow Phase 6 ở
`DYNAMIC_CONTRACT_TEMPLATE_OWNER_UI_PHASE6.md`; không đổi chính sách nghiệp vụ.

- `browser.log` ghi timeout khi tìm nút xác nhận; ảnh lỗi cho thấy dialog đã
  đóng. Iframe hiện diện chưa bảo đảm sự kiện load đã bật nút tiếp tục.
  Thay `press('Enter')` bằng `click()` để Playwright chờ nút được phép thao tác
  trong cả luồng tạo mẫu và thêm phiên bản. Giữ các assertion consent, hash,
  assignment/revision, validation và quyền Owner/Staff/Tenant.
- TRX còn ghi `Broken pipe` từ bridge khi Chromium ngắt đọc PDF, che lỗi browser.
  HttpListener trên Linux có thể bọc IOException bằng HResult thay vì errno
  ([mã nguồn .NET 8](https://github.com/dotnet/runtime/blob/v8.0.0/src/libraries/System.Net.HttpListener/src/System/Net/Managed/HttpResponseStream.Managed.cs)).
  Chỉ xử lý HttpListenerException ở thao tác ghi về browser; lỗi đọc body từ API
  vẫn lan truyền. Giữ mã/định danh các regression cũ, thêm trường hợp HResult
  `0x80131620` và lỗi đọc upstream, không sửa inventory hoặc allowlist skip.

Tiêu chí kiểm chứng: browser Main/Holding qua API/PostgreSQL/MinIO/LibreOffice
thật phải hoàn tất; lỗi ngắt đọc phía browser không làm hỏng cleanup; lỗi đọc
upstream và HTTP 500 vẫn được phát hiện; shutdown vẫn hủy request đang chờ.

Kiểm chứng local trên bản sửa này: build integration Release **PASS**, 0 warning/
error; bộ lọc `TemplateOwnerBrowserRealApi|LoopbackBrowserApiBridgeTests` **9 Passed,
0 Failed, 0 Skipped**. Browser dùng database PostgreSQL/container MinIO dùng riêng,
renderer LibreOffice và Edge thật; `browser-result.json` có `passed: true`, không
có pageerror. ESLint script, Prettier script/tài liệu, dotnet format whitespace
hai file C# và `git diff --check` **PASS**. Một lượt build trung gian bị Windows
khóa DLL do test đang chạy; build lại sau khi test kết thúc đạt kết quả nêu trên.
Kết quả này chưa thay thế CI Linux; theo dõi run mới sau khi push bản sửa.

Run kế tiếp `47121134667` xác nhận lỗi transport không còn che kết quả browser,
nhưng browser vẫn chờ nút tiếp tục đang disabled. Đã tái hiện riêng với cùng
PDF thật: Playwright Chromium Headless Shell mặc định không phát iframe load;
`channel: 'chromium'` phát load thành công. Test chọn Chromium đầy đủ ở chế độ
headless để có native PDF viewer, theo
[hướng dẫn Playwright](https://playwright.dev/docs/browsers#chromium-new-headless-mode).
CI đã cài Chromium đầy đủ bằng lệnh hiện có, không cần dependency mới. Giữ
điều kiện PDF load và consent, không giả lập sự kiện load trong browser test.
Chạy lại cùng bộ lọc với executable Chromium do Playwright cài đặt: **9 Passed,
0 Failed, 0 Skipped**; ESLint script, Prettier và `git diff --check` **PASS**.

Run `47124365981`: cả bốn integration shard và browser regression **PASS**.
Gate tổng hợp phát hiện hai nhóm PDF proof bị skip vì thiếu
`BHOME_TEMPLATE_CONVERTER_IMAGE`: `DynamicContractTemplatePdfTests` và
`ContextualRecognitionPdfTests`. Thêm biến ở cấp integration job, dùng image
`bhome/contract-converter:local` đã được build/nạp, để discovery và execution
cùng nhìn thấy converter. Không sửa gate, inventory hoặc skip allowlist.
Kiểm chứng local với biến này: nhóm Dynamic PDF **6 Passed**, Contextual PDF
**4 Passed**, không fail/skip; backend CI Python regressions **19 Passed**;
Node CI boundary **1 Passed**; Prettier workflow và `git diff --check` **PASS**.
