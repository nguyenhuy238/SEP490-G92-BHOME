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

## Timeout browser của PR #222 ngày 04/12/2026

Run `47155343833` thất bại duy nhất tại `TemplateOwnerBrowserRealApi`:
attempt 1 chờ form Owner 120 giây; attempt 2 đã qua workflow Owner nhưng chờ
form Staff hết mặc định 30 giây. Log ghi Vite optimizer đang bundle; screenshot
cũ luôn chụp Owner nên không thể xác định trạng thái trang Staff bị timeout.
Không coi timeout này là bằng chứng thiếu migration hoặc thay đổi quyền.

Phạm vi: hồi quy kỹ thuật BF-03/04, UC-14/15, GBR-01/02/04 và NFR kiểm thử.
Giữ API, quyền, mẫu/PDF, tiền thuê trả trước, signing và migration hiện có.

- Chạy local tái hiện dialog biến mất và loại hợp đồng quay về Main giữa luồng
  Holding. `DemoClockWorkspace` chỉ render children khi `synced`; lỗi 503 ẩn
  children, còn nhánh fallback 404 dùng cấu trúc khác. Khi query được gọi lại,
  form/route có thể bị unmount và mất state. Hai regression test xác nhận lỗi
  trên code cũ (2 FAIL, 8 PASS), không dựa riêng vào suy đoán HMR/navigation.
- `DemoClockPanel.tsx` giữ cùng workspace/React key khi clock polling lỗi hoặc
  endpoint tùy chọn vắng mặt. Vẫn đổi key khi version/ngày nghiệp vụ đã áp dụng
  thay đổi. Test kiểm tra giữ nguyên DOM node qua 503/khôi phục và 404/503/404;
  test riêng kiểm tra ngày mới vẫn reset workspace.
- `scripts/Test-ContractTemplatesBrowser.mjs` dùng Vite `build` + `preview`,
  loại dependency optimizer/HMR trong lúc tương tác. Mỗi fixture có thư mục
  build riêng bằng `mkdtemp` trong `node_modules`, được dọn sau khi đóng server.
  Giữ same-origin API transport của harness qua proxy loopback và define DEV,
  cùng mẫu đã có trong `Verify-FinanceClients.cjs`. URL placeholder HTTPS chỉ
  phục vụ build validation; request thật vẫn đi fixture PostgreSQL/MinIO riêng.
  Artifact của PR cũ chưa đủ bằng chứng kết luận một nguyên nhân duy nhất cho
  timeout login; việc build sẵn loại optimizer khỏi đường tải form đó.
- Đồng bộ timeout context Staff/Tenant với Owner (120 giây); thay khoảng ngủ
  1,5 giây bằng chờ login 200 rồi logout 204 (phiên sai role bị thu hồi).
  Xác nhận form login hiển thị, vẫn ở `/login`, không có nút thêm mẫu và API
  vẫn trả 403. Không cho test PASS chỉ vì trang chưa kịp đăng nhập. Không dựa
  vào error text cục bộ vì `PortalProvider` chủ động remount khi session đổi để
  xóa cache riêng tư; kiểm tra quyền không được nới lỏng để giữ thông báo đó.
- Bước lỗi storage/khôi phục PDF chờ đúng phản hồi POST preview 503 rồi 200.
  Dùng focus rõ ràng + phím Space trên đúng nút retry, giữ kiểm tra iframe/PDF
  thật và cả hai consent bắt buộc; lỗi khôi phục báo thêm problem code an toàn.
- Theo dõi page error cho cả ba role; nếu lỗi, chụp trang đang chạy thay vì
  luôn chụp Owner. JSON chẩn đoán chỉ lưu stage, pathname, lỗi JS và mã lỗi tải
  module; không ghi password/token/header hoặc body API. Workflow upload JSON
  cùng browser log và ảnh lỗi. Không sửa allowlist, skip, test inventory/gate.

Tham chiếu kỹ thuật: [Vite JavaScript API](https://vite.dev/guide/api-javascript.html).

Kiểm chứng local cho bản sửa: `DemoClockPanel.test.tsx` **11 PASS** (hai case
giữ state trước đó FAIL trên code cũ, cùng case đổi ngày vẫn reset), Owner
`typecheck` **PASS**, ESLint các file sửa **PASS**, Node deployment regressions
**26 PASS**, Prettier và `git diff --check` **PASS**. Browser real API và toàn
bộ workflow CI phải được xác nhận bằng run của commit mới; không lấy run xanh
của develop làm bằng chứng cho nhánh member/QHuy.
