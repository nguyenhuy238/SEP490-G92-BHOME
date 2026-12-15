# UAT chỉnh Word bằng Owner độc lập — NOT RUN

Chưa có người thử độc lập và phiên Word/native editor phù hợp. Không lấy automation elapsed làm thời gian người dùng. Các bản 01/03/10 đã có bằng chứng automated UI-guided copy/paste từ Task 4 và DB lifecycle mới Task 5; điều này không thay phiên usability độc lập.

Trên môi trường UAT được cấp quyền với dữ liệu tổng hợp:

1. Owner mở thư viện, chọn Main/Holding, tải một trong 01/03/10 đúng SHA256, đọc kết quả và vị trí lỗi. Người quan sát ghi thời gian bắt đầu bằng đồng hồ riêng, không dẫn dắt bằng tên token.
2. Owner mở original Word tải xuống, tìm mục thiếu, dùng ví dụ hiển thị để bổ sung ba dòng tài chính; giữ các điều khoản/số tiền và lưu thành bản sao. Ghi điểm không hiểu và số lần cần trợ giúp.
3. Dùng “Tải lên mẫu đã sửa”, kiểm tra version mới, xem PDF, tự đối chiếu dữ liệu minh họa/vùng ký, hai checkbox và xác nhận. Áp dụng cho cơ sở bằng thao tác rõ ràng.
4. Với negative control, xác minh báo nơi cấp Tenant Holding chưa hỗ trợ, không có đường đi tiếp preview/confirm. Owner hiểu số CCCD không thay nơi cấp. Với semantic mismatch Main, xác minh “Thông tin không phù hợp” cùng nhãn/vị trí và cách chỉnh.
5. Tạo hợp đồng có dữ liệu đầy đủ bằng bản sửa. Kiểm tra trường hợp thiếu calendar tại nguồn nghiệp vụ được hỗ trợ: backend chặn, UI giải thích giữ dữ liệu; không lấy ngày ký thay thế. Không sửa snapshot hoặc DB thật để dựng thiếu dữ liệu.
6. Ghi expected/actual, ảnh đã loại dữ liệu cá nhân, browser/editor/version, thời gian người dùng thực đo, số lần thử, đánh giá hiểu thông báo và quyết định nghiệm thu. Không dùng tài khoản/ngân hàng/provider production.

Kết quả hiện tại: **NOT RUN**, không có kết luận thời gian/khả năng tự sửa của người dùng độc lập.
