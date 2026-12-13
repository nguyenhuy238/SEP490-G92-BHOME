# Bước 6/7 — Thanh toán ban đầu

## Phạm vi

Yêu cầu ngày 12/12/2026, BF-03/BF-04 (hợp đồng), BF-06/GBR-10 (thanh toán được xác minh), GBR-01/02/18 (phân quyền và tính nhất quán), yêu cầu UX mobile. Thay đổi chỉ thuộc trình bày bước thanh toán trong `RentalContractFlow`; không sửa API, backend, database, phân bổ tiền, polling, QR hoặc điều kiện kích hoạt.

## Triển khai

- `RentalContractFlow.tsx`: riêng bước thanh toán dùng nền trắng, progress gọn, tóm tắt phòng/cơ sở/đại diện/trạng thái. Mã hợp đồng, thời hạn và giá thuê nằm trong “Chi tiết hợp đồng”. Footer dùng slot `WorkspaceFooter` hiện có, nằm ngoài vùng cuộn và phía trên navigation. Giữ nguyên callback và biểu thức disabled của nút kiểm tra kích hoạt. Bước khác giữ giao diện hiện hữu.
- `MainInitialPaymentCard.tsx`: thêm chế độ `focused` dùng tại bước 6. Giữ nguyên GET trạng thái, chu kỳ polling, tạo QR, kiểm tra reference/số tiền của QR, signature/provider guards, callback onPaid và chế độ roomCheckoutOnly. Khi chưa đủ tiền, hướng dẫn chuyển khoản/QR đứng trước các disclosure. Các nơi dùng component khác tiếp tục giao diện cũ.
- `InitialPaymentSummary.tsx`: trạng thái, số tiền thực tế còn thiếu và tóm tắt cọc. Chỉ `data.paid` từ backend cho phép thông báo thành công. Số dư bằng 0 nhưng paid=false hiển thị “Chờ xác nhận thanh toán”. Các khoản thiếu dương hiển thị khi chưa đủ; chi tiết bằng 0 vẫn truy cập được. Danh sách kỳ hợp đồng và kỳ chung của phòng độc lập, có số lượng chưa sử dụng theo trạng thái API. Chính sách dùng nguyên hàm `advanceRentAgreement`, bao gồm quy định V2.
- Test thay đổi: `main-initial-payment.test.tsx`, `rental-contract-flow.test.tsx`, `contract-sections.test.tsx`. Bổ sung mocks Pressable/Icon và test riêng cho dữ liệu chốt thanh toán, số dư 0 chưa xác nhận, một phần, chuyển cọc, tách kỳ hợp đồng/kỳ chung và nội dung chính sách.
- `scripts/Test-InitialPaymentBrowser.mjs`: proof React Native Web dùng dữ liệu tổng hợp, không gọi staging hoặc gửi tiền/email thật.

## Kết quả thực thi

- Typecheck mobile: đạt.
- ESLint 3 component thay đổi: đạt.
- Regression: 106 test đạt trong 5 file `main-initial-payment`, `rental-contract-flow`, `contract-sections`, `owner-main-contract-flow`, `workspace-footer`.
- Expo export web: đạt; `.tmp/initial-payment-export`.
- Browser: 320, 360, 375, 390, 414, 430, 768, 1024, 1440px; không cuộn ngang, không pageerror. Đã kiểm tra chưa thanh toán, thanh toán một phần, đã đủ tiền, QR, chuyển cọc và kỳ thuê dùng chung. Đã xem ảnh paid 390px và partial 320px.
- Với cùng fixture 3 kỳ hợp đồng + 2 kỳ chung tại 390px, chiều cao nội dung component thanh toán từ 1272px xuống 462px: giảm 63,68%. Phép đo lấy bounding box nội dung, không lấy chiều cao tối thiểu của viewport. Đây là phép đo phần thanh toán; không phải số đo E2E toàn bộ shell.
- Bằng chứng: `.tmp/initial-payment-browser/result.json`, `before-390.png`, `paid-*.png`, `partial-320.png`, `unpaid-320.png`. Harness dùng component thanh toán/Paper/RN Web thật; session và dữ liệu API giả lập. Header/footer/navigation trong harness là khung minh họa; logic và disabled của footer thật được kiểm tra bằng regression `RentalContractFlow`.

## Giới hạn

Không có thiết bị trong `adb devices -l`: chưa xác nhận Android/iOS vật lý, safe-area và bàn phím thiết bị. Chưa E2E ngân hàng/SePay thật. Phiên bản không yêu cầu initialPayment vẫn giữ quy trình đối chiếu cọc cũ; màn hình roomCheckoutOnly của hợp đồng Active không đổi. Không thay đổi nghiệp vụ thành viên cùng ở hoặc tạo khoản thu riêng cho thành viên; UI dùng nguyên số tiền/kỳ từ backend. Chưa commit, push hay deploy.
