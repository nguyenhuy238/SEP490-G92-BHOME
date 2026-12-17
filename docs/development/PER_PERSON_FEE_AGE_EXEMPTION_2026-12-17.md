# Phụ phí theo cư dân thực tế và ngưỡng tuổi

Quyết định người dùng 17/12/2026, thay thế cách tính theo sức chứa (26/11/2026) cho hợp đồng mới/gia hạn. Traceability: BF-01/03/04/05/06; UC-07, UC-14/16/19/21; GBR-08/09/10, DBR-06/07.

- Owner cấu hình `MinimumChargeAge` tùy chọn ở khoản thu loại ServiceFee, phương thức FixedPerPersonPerMonth. Dưới ngưỡng được miễn; bằng ngưỡng phải đóng. Ngưỡng được lưu trong `billing_policies.parameters` (JSONB có sẵn), không đổi schema.
- Hợp đồng mới chốt `UseActualResidents` và ngưỡng trong agreed-price snapshot; hợp đồng cũ thiếu các trường này tiếp tục theo sức chứa. Hợp đồng chuyển từ giữ chỗ bảo toàn điều khoản đã chốt. Gia hạn là hợp đồng mới với ngày bắt đầu mới.
- Ngày xét tuổi là ngày bắt đầu hợp đồng (hoặc ngày bắt đầu cư trú của thành viên được bổ sung sau đó); không dùng ngày kỳ hóa đơn. DOB xác nhận là bắt buộc khi chuẩn bị hợp đồng; thiếu DOB ở dữ liệu lịch sử thì tính người đó như bình thường. DOB chỉ đọc nội bộ từ hồ sơ định danh mã hóa, không lưu trong biểu phí/hóa đơn.
- Hóa đơn đủ tháng tính mỗi cư dân thực tế có cư trú trong kỳ một lần, loại trừ người được miễn; tất cả được miễn cho số tiền 0. Đối soát phí cuối kỳ dùng cùng công thức; snapshot cũ, finalized invoice, hash và coverage cũ không bị viết lại. Xung đột biểu phí giữa các hợp đồng cùng phòng tiếp tục được xử lý bằng guard hiện tại.
- Acceptance: Owner nhập ngưỡng 6, hợp đồng mới có 2 người lớn và 1 trẻ 5 tuổi thì phí 50.000đ/người = 100.000đ/tháng; trẻ tròn 6 trong hợp đồng vẫn miễn, khi gia hạn xét lại; đúng 6 tuổi tại ngày bắt đầu phải đóng; phí không có ngưỡng tính mọi cư dân thực tế; phí theo phòng/điện/nước không đổi. Kiểm tra Owner-only, lịch sử cũ, missing DOB và đơn vị không hợp lệ.
