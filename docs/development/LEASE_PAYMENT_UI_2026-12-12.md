# Thiết lập thời hạn thuê và thanh toán

## Phạm vi và căn cứ

Yêu cầu UI/UX ngày 12/12/2026: mobile first, nền trắng liền mạch, không chia card, chi tiết tài chính thu gọn, thao tác cuối màn hình. Đối chiếu quy tắc repository BF-03/BF-04, UC-13..16 và GBR-04/18: chỉ thay đổi trình bày dữ liệu hợp đồng; không đổi quyền, công thức, validation, API, payment ledger hoặc điều kiện kích hoạt. Giữ hệ màu và font Inter hiện có. Đây không phải thay đổi quy tắc nghiệp vụ.

## Thay đổi

- `MainDraftScreen.tsx`: bước edit dùng nhóm văn bản và divider, progress compact cho Staff, phòng và trạng thái cạnh nhau, bỏ giá thuê lặp lại. Khi backend không cho đăng ký kỳ bổ sung, hiển thị số kỳ bằng dòng nhãn/giá trị, giữ thông báo lý do và lỗi validation. Thông tin chính gồm giá thuê và cọc. Tổng thanh toán hiển thị duy nhất ở footer; tổng bằng 0 diễn đạt đúng phạm vi lần đăng ký này.
- Footer Staff dùng `WorkspaceFooter` sẵn có, nằm ngoài vùng cuộn và trên thanh điều hướng; không dùng overlay che nội dung. Owner giữ footer ngoài scroll trong modal và safe-area hiện hữu. Nút Staff “Xem hợp đồng” vẫn gọi cùng thao tác save/preview, cùng validation và idempotency. Giữ Lưu nháp của Owner.
- `AdvanceRentDetails.tsx`: thêm chế độ compact chỉ dùng tại bước edit. Ba disclosure độc lập, mặc định đóng: tính tiền, kỳ hợp đồng và kỳ trả trước dùng chung. Không bỏ các khoản bằng 0 hoặc điều khoản trả trước. Tiêu đề xuống dòng được và có trạng thái accessibility expanded.
- `ContractPaymentRows.tsx`: tùy chọn hiện trạng thái REGISTERED ở danh sách của bước edit. Các nơi khác giữ mặc định trước đây.
- `main-draft-screen.test.tsx`: cập nhật truy vấn theo cấu trúc mới và thêm xác nhận chi tiết mặc định ẩn, mở độc lập, số kỳ không dùng select disabled và thông báo tổng 0.
- `scripts/Test-LeasePaymentBrowser.mjs`: kiểm tra React Native Web với dữ liệu tổng hợp, không tài khoản thật hoặc backend staging.

Không đổi màn hình chuẩn bị chuyển đổi giữ chỗ riêng (`HoldingMainStart`), các bước onboarding trước đó, PDF, nội dung hợp đồng hoặc logic gửi/ký. Hợp đồng đã chuyển đổi đi qua bước edit của `MainDraftScreen` dùng cách trình bày mới như các bản nháp khác.

## Kiểm tra đã thực hiện

- Typecheck mobile: đạt.
- ESLint ba component thay đổi: đạt. Không tuyên bố full repository lint đạt.
- 161 test trong 5 file: `main-draft-screen`, `contract-sections`, `holding-main-start`, `onboarding-ui`, `workspace-footer`: đạt. Các kiểm thử này bao gồm giữ nguyên payload save/đăng ký kỳ, lỗi API, chống gửi lặp, back/preview, chuyển đổi giữ chỗ và onboarding thành viên.
- Expo export web: đạt, output `.tmp/lease-payment-export`.
- Browser: 320, 360, 375, 390, 414, 430, 768, 1024, 1440px; không cuộn ngang. Kiểm tra tổng dương, tổng 0, không được đăng ký thêm kỳ, danh sách 12 kỳ, kỳ dùng chung, tên dài, footer nằm trên navigation. Đã xem ảnh 320/390 và phần cuối danh sách mở rộng.
- Dữ liệu/ảnh và kết quả: `.tmp/lease-payment-browser/lease-*.png`, `result.json`. Browser harness dùng screen, payment components và Paper thật; thay thế session/API, native modules, component preview/ký chưa dùng và ChoiceField bằng select HTML. Shell kiểm thử mô phỏng slot footer và navigation; không phải E2E đăng nhập toàn bộ app.

## Giới hạn

`adb devices -l` không có thiết bị. Chưa kiểm tra Android/iOS vật lý, bàn phím và inset thực tế. Kiểm tra browser không thay thế nghiệm thu trên thiết bị. Chưa chạy E2E thanh toán thật, email thật hay activation staging; task này không thay đổi các nghiệp vụ đó. Chưa triển khai, commit hoặc push.
