# Thuật ngữ số tháng trả trước trong hợp đồng

Người phụ trách: Bùi Bảo Long. Yêu cầu trực tiếp ngày 13/12/2026:
đổi nhãn “Kỳ thanh toán” thành “Số tháng trả trước” trong phần hợp đồng.
Truy vết BF-03/04, UC-14–16, GBR-04; đây là thay đổi thuật ngữ hiển thị,
không thay công thức tiền thuê, số tháng/kỳ, ngày đến hạn hay điều kiện kích hoạt.

## Thay đổi

- Hàm dùng chung `rentPaymentPeriodFieldLabel` trả “Số tháng trả trước”, áp dụng
  cho tạo/sửa bản nháp, thao tác hợp đồng và chuyển giữ chỗ sang thuê chính thức
  trên Owner Web/mobile.
- Thông báo chờ đổi thành “Đang cập nhật số tháng trả trước…”.
- Danh mục/hướng dẫn biến Word dùng “Số tháng trả trước”, giữ key kỹ thuật
  `Contract.RentPaymentPeriods` và trường API `rentPaymentPeriods`.
- Nhận dạng được “Số tháng trả trước: 3 tháng”; vẫn kiểm tra đối chiếu số liệu
  backend. Các alias/regex cho nhãn cũ được giữ để đọc mẫu Owner đã tải lên.
- Test nhãn và các luồng tạo/sửa/chuyển đổi được cập nhật theo tên mới.

## Những chỗ còn chữ “kỳ” có chủ đích

- Kỳ hóa đơn, ngày đến hạn, bảng thời gian tiền thuê và đơn vị kỳ của snapshot
  V1 vẫn giữ nghĩa hiện có. Chỉ V2 có đơn vị tháng theo mô hình hiện hành;
  không đổi đơn vị lịch sử chỉ bằng cách thay nhãn.
- Nhãn cũ trong alias/regex là tương thích đọc mẫu, không phải tên đang hiển thị.
- Câu quy định “Chỉ các kỳ thanh toán đủ được ghi nhận” trong điều khoản trả
  trước nói về ghi nhận đã thanh toán, không phải tên trường. Không thay câu
  này: nội dung được lưu/hash và tham gia kiểm tra tương thích hợp đồng.
- Email hóa đơn/trang đối soát nằm ngoài phạm vi đổi nhãn phần hợp đồng.
- Không chỉnh mẫu riêng đã lưu, PDF/DOCX đã phát hành hoặc tài liệu đã ký.

Đã quét XML các tài nguyên Word Holding/Main v1/v2 trong backend: không có
nhãn “Kỳ thanh toán” cố định trong các file này; không cần đổi binary template.

## Nghiệm thu

Kiểm tra nhãn trên frontend V1/V2, gửi cùng giá trị `rentPaymentPeriods` như
trước, giữ đơn vị lịch sử, đọc cả alias mới/cũ và từ chối số tháng không khớp
backend.

Kết quả thực thi: 50 test mobile, 11 test Owner Web và 40 test backend đều pass
(101 test, không skip). Mobile typecheck và build client-core pass; lint/format
các file frontend sửa pass. Báo cáo backend tại
`.tools/contract-terminology-tests/terminology.trx` (Git ignored).
Test editor web được đổi sang đợi báo giá đã tải xong trước khi mở selector,
vì tên trường mới không còn thay đổi theo phiên bản báo giá.
Chưa commit/push; không thay các chỉnh sửa thông báo/tạm trú đang có trong workspace.
