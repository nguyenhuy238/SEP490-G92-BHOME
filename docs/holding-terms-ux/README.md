# Cải thiện chèn thông tin tự động trong điều khoản giữ chỗ

## Phạm vi và đối chiếu

Yêu cầu trực tiếp của Owner trong bản đính kèm “Refactor UI/UX – Chèn thông tin tự động trong điều khoản giữ chỗ” là cơ sở cho thay đổi trình bày này. Đối chiếu BF-03/BF-04 và GBR-04 theo hướng dẫn AGENTS.md: không thay đổi điều kiện thanh toán, ký, kích hoạt, hết hạn hoặc chuyển đổi hợp đồng. Không suy diễn thêm chính sách từ yêu cầu UI.

Luồng hiện hữu được kiểm tra: HoldingSettingsPage → holdingSettingsClient; catalog → TemplateVariableLibrary; backend ConfiguredContractTerms.Validate/Resolve → ContractPlaceholderCatalog. Danh sách chèn được lấy từ catalog API và lọc theo usableInConfiguration, không khai báo lại danh sách được hỗ trợ ở frontend.

## Nguyên nhân khó sử dụng và giải pháp

Ô textarea trước đây hiển thị mã có dấu ngoặc; thư viện hiển thị phân loại kỹ thuật, điều kiện dữ liệu, mã và nút sao chép. Người dùng phải hiểu cú pháp và dễ sửa nhầm một phần mã.

AutomaticTermsEditor dùng contenteditable sẵn có của trình duyệt, không thêm dependency. Mỗi thông tin là span contenteditable=false, nền xanh nhạt, tên tiếng Việt từ catalog và tooltip minh họa. Backspace/Delete xóa trọn chip. Range lưu vị trí chọn để chèn ở đầu/giữa/cuối hoặc thay vùng đang chọn và khôi phục focus sau khi đóng hộp thoại. Enter tạo xuống dòng văn bản; paste chỉ nhận plain text. Copy/cut giữ token gốc.

automaticTerms.ts chuyển chuỗi thành text node/chip khi tải; readTerms chuyển chip về nguyên token khi sửa/lưu. Không dùng innerHTML và không gửi HTML, nhãn tiếng Việt hoặc dữ liệu ví dụ vào API. Token cũ không nhận diện vẫn nguyên văn, có cảnh báo sau khi catalog tải thành công. API tiếp tục quyết định tính hợp lệ khi lưu.

Xem trước thay token đã nhận diện bằng giá trị minh họa, có nhãn rõ ràng. Các ví dụ ngày/tiền không tham gia công thức chính sách hoặc bản PDF chính thức.

## File thay đổi

- src/owner-web/src/features/contract-templates/AutomaticTermsEditor.tsx: trình soạn thảo, hộp chọn, preview và tương tác bàn phím.
- src/owner-web/src/features/contract-templates/automaticTerms.ts: mapping DOM/token và ví dụ trình bày.
- src/owner-web/src/features/contract-templates/AutomaticTermsEditor.test.tsx: kiểm thử mới.
- src/owner-web/src/features/contracts/pages/HoldingSettingsPage.tsx: tích hợp vào điều khoản giữ chỗ.
- src/owner-web/src/features/contracts/pages/HoldingSettingsPage.test.tsx: chuyển thao tác test từ textarea sang contenteditable, giữ nguyên kỳ vọng lưu chính sách.

TemplateVariableLibrary và luồng mẫu Word/thuê chính thức vẫn dùng implementation hiện hữu.

## Ảnh kiểm tra

Ảnh Chrome headless từ component thật trong harness cục bộ, dùng catalog/dữ liệu tổng hợp; không phải ảnh phiên đăng nhập hoặc bằng chứng API/PDF end-to-end. Harness tạm đã được xóa.

- [Thư viện trước thay đổi](evidence/before-library-desktop.png)
- [Trình soạn thảo desktop](evidence/after-editor-desktop.png)
- [Thư viện desktop](evidence/after-library-desktop.png)
- [Trình soạn thảo mobile](evidence/after-editor-mobile.png)
- [Thư viện mobile](evidence/after-library-mobile.png)

## Kiểm tra và giới hạn

- Vitest: AutomaticTermsEditor, TemplateVariableLibrary, HoldingSettingsPage, HoldingPolicyPhase3 — 18/18 ca đạt trong 4 file test.
- Typecheck: đạt.
- Lint: chạy thành công; có cảnh báo có sẵn ở ContractsNavigation.test.tsx về biến navigate ngoài component.
- Chrome: chèn chip, khôi phục focus, Backspace/Delete xóa chip; đã chụp và kiểm tra desktop/mobile.
- Build mặc định: bị chặn đúng bởi guard không cho deploy origin localhost. Build với VITE_API_BASE_URL và VITE_DEPLOYMENT_ORIGIN cùng origin staging đã có trong allowlist, VITE_API_MODE=api: đạt; có cảnh báo chunk lớn. Không triển khai hay gửi request đến staging.
- Một lượt chạy mở rộng toàn thư mục contract-templates không hoàn tất và đã dừng; không tính là đạt. Các suite liên quan trực tiếp được chạy riêng.
- CHƯA CHẠY: tạo hợp đồng thật, kiểm tra nội dung PDF sau render, regression backend với PostgreSQL/provider, thao tác trên phiên Owner kết nối backend, kiểm thử Safari/Firefox và bàn phím IME trên thiết bị thật.

Không thay đổi backend, database schema, API contract, tập placeholder backend hỗ trợ, validation server hoặc cơ chế sinh PDF. Kiểm thử frontend dùng mock API; chưa thay thế nghiệm thu end-to-end với backend và dữ liệu tổng hợp.
