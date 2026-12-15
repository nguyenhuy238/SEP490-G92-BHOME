# Sửa fixture CI cho mẫu hợp đồng Main v2

Yêu cầu: sửa CI run `48987344987` trên `member/Long`.
Truy vết: BF-03/04, UC-14–17, GBR-04; quyết định hiển thị đã ghi tại
`HOUSEHOLD_CONTRACT_DOCUMENT_2026-12-12.md`. Không thay quy tắc thanh toán,
quyền hạn hay kiểm tra vùng ký của backend.

Nguyên nhân và phạm vi:

- Các fixture Dynamic Main và Anonymous Signing chưa cấu hình lịch thanh toán
  mà mẫu mặc định v2 yêu cầu. Tạo lịch qua API Owner cho từng Location thử nghiệm.
- Helper `StructuredRowsTemplate` chèn bảng phí/thành viên giữa tiêu đề chữ ký
  và dòng anchor của v2. Chèn trước tiêu đề có `keepNext` để giữ cặp liền nhau.
- `DocxPlaceholderProcessor.AppendCapturedTerms` dùng `PreviousNode`, bỏ qua
  tiêu đề khi gặp whitespace XML rồi chèn thông tin cấn trừ vào vùng ký.
  Tìm phần tử liền trước bằng `ElementsBeforeSelf().LastOrDefault()`; thêm
  regression cho XML có và không có indentation, giữ nguyên kiểm tra PDF.
- Kiểm tra trả trước nhiều kỳ còn so chuỗi tiền dạng cũ. So tổng trong bảng
  mới: `Tổng thanh toán 15.500.000`.
- Assertion PDF bảng phí dùng thứ tự vị trí chữ thay cho thứ tự vẽ để dấu
  tiếng Việt từ font fallback được ghép đúng; giữ nguyên các giá trị cần kiểm tra.
- Thêm v2 vào regression chuyển DOCX/PDF thật: dữ liệu tổng hợp, không còn
  marker, bảo toàn bố cục và có đủ slot Owner/Tenant; vẫn giữ ca v1 và Holding.

Nghiệm thu: chạy lại cả hai ca Dynamic Main (1/3 kỳ), các ca Anonymous Signing
đã lỗi ở shard 2 và các ca chuyển PDF v1/v2/Holding. Dùng PostgreSQL disposable
và image `bhome/contract-converter:local`; không dùng dữ liệu thật.

Kết quả thực thi cục bộ:

- Build Release: thành công, 0 warning/0 error.
- Nhóm 17 ca: 16 pass; ca còn lại lỗi assertion trích chữ PDF.
- Sau sửa cách trích chữ: ca còn lại và 2 regression XML đều pass (3/3).
  Tổng cộng 19 ca liên quan đã pass, không skip. Báo cáo tại
  `.tools/ci-current/results/ci-fix-final.trx` và `ci-fix-remaining.trx`.
- `dotnet format whitespace --verify-no-changes` cho các file sửa,
  Prettier cho ghi chú này và `git diff --check`: pass.
- Chưa commit/push; chưa chạy lại toàn bộ GitHub CI.
