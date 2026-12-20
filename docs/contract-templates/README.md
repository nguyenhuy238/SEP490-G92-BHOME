# Mẫu hợp đồng chuẩn BHOME

## Mẫu thuê chính thức phiên bản 2

Quyết định của người dùng ngày 12/12/2026: thay mẫu chuẩn trong thư viện
“Mẫu chuẩn BHOME · Chính thức” bằng `C:\FPT\mauhopdong\01_truyen_thong.docx`.
Tên được yêu cầu có tiền tố “mau”, nhưng file thực tế trong thư mục là
`01_truyen_thong.docx`. Bản gốc được giữ tại `main-traditional-source.docx`,
SHA-256 `08A98D86D77FDB4CFB8F385EAF2B599FD40C6FAE9BC4C4B0BB34D09038C225F5`.

Phạm vi: BF-03/04, UC-14–19, GBR-04; thay cách trình bày mẫu chuẩn,
không thay quy tắc ký, kích hoạt hoặc thanh toán. Các ô trống được nhận dạng
bằng `DocxTemplateRecognitionEngine`; giữ bố cục, style và các điều khoản gốc.
Bổ sung các trường BHOME hiện có cho mã hợp đồng, phí bổ sung, thành viên cùng ở
và điều khoản đã chốt để không làm mất dữ liệu khi đổi mẫu.

`main-standard-v2.docx` là tài nguyên nhúng hiện hành cho Main. Tải Word,
xem trước, thông tin mẫu và resolver dùng cùng phiên bản. Giữ nguyên
`main-standard-v1.docx` và chọn tài nguyên theo phiên bản đã lưu trong binding;
kiểm tra hash vẫn bắt buộc. Mẫu Holding và mẫu riêng của Owner không thay đổi.
Luồng tạo PDF thuê chính thức khi chưa gắn mẫu riêng cũng dùng mẫu truyền thống.
PDF đã đưa đi ký tiếp tục dùng bản đã lưu cùng bằng chứng ký.

Trong thẻ **Hợp đồng chính thức**, nút **Tải Word** tải nguyên bản
`01_truyen_thong.docx` qua `/api/v1/contract-templates/defaults/Main/file?original=true`.
**Xem mẫu** và luồng tạo hợp đồng tiếp tục dùng v2 để điền dữ liệu. Endpoint tải
Word khi không truyền `original` tiếp tục trả mẫu v2 có biến cho các client hiện tại.

`TraditionalDefaultTemplateTests` kiểm tra nhận dạng, bảo toàn điều khoản/bố cục,
điền dữ liệu giả, binding cũ/mới và từ chối hash sai. Có thể tái tạo tài nguyên
bằng cách đặt `BHOME_STANDARD_MAIN_OUTPUT` tới đường dẫn tài nguyên v2 và chạy
test `TraditionalSourceNormalizesWithoutLosingClausesOrFormatting`, sau đó
build lại để nhúng tài nguyên mới. `BHOME_STANDARD_MAIN_PREVIEW` xuất DOCX
xem trước bằng dữ liệu giả từ test `CurrentMainDefaultUsesTraditionalTemplateAndRendersBackendFields`.

Thay tài nguyên trong mã nguồn cần build và triển khai backend trước khi web
đang chạy nhận mẫu mới. Không ghi đè các tài liệu hợp đồng đã phát hành/đã ký.
