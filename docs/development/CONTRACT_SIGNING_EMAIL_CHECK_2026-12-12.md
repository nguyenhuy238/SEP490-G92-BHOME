# Kiểm tra tài khoản theo email trước khi gửi ký

Phạm vi: BF-03/BF-04, UC-13..16, GBR-01/02/04/18 theo quy tắc repository; bảo toàn yêu cầu Owner xác nhận liên kết tài khoản hiện có. Không bổ sung quy tắc tự liên kết theo email.

Nguyên nhân: kiểm tra email gửi ký đã kiểm tra hồ sơ, Staff và hợp đồng liên quan nhưng bỏ sót tài khoản chưa liên kết. Provisioning lúc kích hoạt kiểm tra toàn bộ tài khoản nên có thể từ chối sau khi ký và thanh toán.

Thay đổi: `AnonymousSigningRepository.IsEmailInUseAsync` kiểm tra tài khoản có email trùng cho người đại diện hợp đồng Main. Chỉ loại trừ tài khoản đã liên kết qua hồ sơ hoặc hợp đồng theo thứ tự provisioning hiện hành. Dùng cơ chế conflict `signing_email_already_in_use` có sẵn, áp dụng tại gửi ký, gửi lại OTP và xác nhận ký. Không thay đổi hợp đồng Holding, thanh toán, quyền liên kết hay tài liệu đã ký.

Kiểm thử bổ sung: tài khoản đã liên kết được chấp nhận; gỡ liên kết thì email trùng bị từ chối, không phân biệt hoa thường/khoảng trắng; email mới được chấp nhận; không tự tạo liên kết. Chạy trên database dùng riêng do fixture tạo và hủy, không chạy trên staging.

Kết quả: 186 unit test thuộc `ContractServiceTests` và `AnonymousSigningSecurityTests` đạt; 3 integration test PostgreSQL thuộc kiểm tra email mới và hai nhánh provisioning (liên kết đã duyệt / email trùng chưa liên kết) đạt. Build integration test thành công. Lần chạy đầu integration test bị skip do chưa cấu hình database; lần tiếp theo lỗi kết nối vì Docker đổi cổng sau khởi động. Đã lấy cổng loopback hiện tại và chạy lại thành công. Chưa triển khai staging; chưa kiểm tra giao diện bằng trình duyệt cho thay đổi này.
