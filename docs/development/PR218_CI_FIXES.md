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
