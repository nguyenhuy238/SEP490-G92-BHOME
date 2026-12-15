# Theo dõi tạm trú và mở thông báo đúng hồ sơ

Người phụ trách: Bùi Bảo Long. Quyết định thay đổi: yêu cầu trực tiếp ngày
13/12/2026 về tên chức năng, nội dung thông báo gọn và điều hướng trực tiếp.

## Truy vết và phạm vi

| Yêu cầu                | Nguồn/luồng                                                 | Thành phần                                                | Nghiệm thu                                                                                                          |
| ---------------------- | ----------------------------------------------------------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Tên “Theo dõi tạm trú” | BF-03/04, UC-18, GBR-06; yêu cầu người dùng                 | Menu/header/dashboard web và mobile                       | Nhãn chức năng đồng nhất; hướng dẫn VNeID vẫn nói đúng hoạt động đăng ký bên ngoài                                  |
| Thông báo gọn          | FE-07, JOB-04, GBR-18                                       | Preview dùng chung; nội dung nhắc tạm trú; push observer  | Không lặp lại tiêu đề trong mô tả; không toast thành công khi chỉ đọc tất cả; một push tap không điều hướng hai lần |
| Mở đúng hồ sơ          | GBR-01/02, UC-18; thông báo hóa đơn/công việc/sự cố hiện có | Web inbox, API target, màn tạm trú, Staff debt, push link | Một lần bấm mở hồ sơ; đúng hợp đồng/thành viên dù không nằm ở trang đầu; không truy cập chéo Tenant/cơ sở           |

Không đổi đối tượng nhận, lịch nhắc, cửa sổ chống trùng hoặc ngưỡng tạm trú.
JOB-08/OQ còn cần quyết định chính sách theo AGENTS.md. Không thêm quyền đăng ký
hay phê duyệt cho Staff; VNeID vẫn nằm ngoài BHOME. Không thay nghiệp vụ ký,
thanh toán, xác nhận công nợ hoặc schema/database migration.

## Hành vi sau sửa

- Tên chức năng là “Theo dõi tạm trú” ở Owner Web và mobile Owner/Staff/Tenant.
  “Đăng ký tạm trú qua VNeID” vẫn là hướng dẫn thao tác chính thức bên ngoài.
- Web inbox và chuông mở hồ sơ trực tiếp; “Xem chi tiết” vẫn đọc nội dung đầy đủ.
  Thông báo chung không có hồ sơ tiếp tục mở nội dung. Lỗi cập nhật trạng thái
  đã đọc không chặn mở hồ sơ đã được backend xác minh quyền.
- Preview chỉ bỏ mô tả nếu nó lặp lại nguyên tiêu đề; không gộp sự kiện khác
  nhau theo chuỗi hiển thị và không xóa lịch sử. Chống trùng người nhận/event key
  và gộp nhiệm vụ ghi chỉ số theo kỳ vẫn do backend hiện có đảm nhiệm.
- Nội dung nhắc tạm trú nói rõ việc của Owner hoặc Tenant. Không thay lịch gửi.
- API `GET /api/v1/notifications/{id}/target` bổ sung `contractId` tùy chọn cho
  `Residence`. ID hợp đồng lấy từ event key nguồn hiện có (`residence` hoặc
  `residence-date`), được kiểm tra lại với cư trú đang hoạt động và người nhận.
  Không dùng hợp đồng mới để mở thay thông báo của cư trú cũ; không chọn ngẫu nhiên
  khi dữ liệu mơ hồ. `objectId` vẫn là Resident ID như hợp đồng API trước đây.
- Web mở drawer hồ sơ theo cặp contractId/residentId. Tenant mobile tải trực tiếp
  cặp ID này qua API hiện có; không tự mở thành viên đầu tiên. Lỗi quyền hoặc
  hồ sơ không còn tồn tại không chuyển sang hồ sơ khác.
- Thông báo `Debt` của Staff mở màn công nợ thật qua `/api/v1/debts` với
  `locationId` và `invoiceIds`. Chỉ hiển thị dữ liệu tác nghiệp: phòng, kỳ, dư nợ,
  hạn thanh toán; không có quyền xác nhận thanh toán hay dữ liệu tài chính sâu.
- Tenant bấm nhắc đến hạn hóa đơn mở phần thanh toán; thông báo điều chỉnh mở
  phần điều chỉnh của đúng hóa đơn, dùng trạng thái backend hiện có.
- ChannelMessage bổ sung NotificationId tùy chọn; push payload bổ sung
  `notificationId`. Không đưa token, URL tùy ý hay thông tin định danh vào link.
  Mobile xử lý tap lúc mở ứng dụng/chạy nền, tránh xử lý lặp, giữ link qua đăng
  nhập; GET thông báo và `/target` kiểm tra quyền trước khi mở màn hình.
  Payload cũ không có ID không tự suy đoán đích; người dùng vẫn mở được inbox.
- Các chức năng vốn chỉ có trên Owner Web vẫn giữ giới hạn kênh hiện có.

## Kiểm thử

- Mobile: 178 test pass, gồm inbox, trạng thái đọc, đổi phạm vi Staff, thông báo
  công nợ thật, hồ sơ tạm trú không nằm trong trang đầu, revoked access, xử lý
  push khi mở ứng dụng/chạy nền, chống lặp và giữ ID qua đăng nhập.
- Owner Web: 11 test pass, gồm mở trực tiếp, termination review, revoked target,
  drawer tạm trú theo đúng hai ID và hồ sơ ngoài trang đầu.
- Backend: 23 test ExpoPushSender pass; 5 integration test PostgreSQL pass,
  gồm chống trùng/đóng cư trú, isolation và không mở hợp đồng thay thế.
- Mobile typecheck pass; build Owner Web pass với API origin tổng hợp
  `https://api.example.com` (có cảnh báo kích thước bundle).
- Lint file sửa pass; lint mobile pass khi loại trừ `**/.ua/**`. Lần chạy lint
  toàn mobile không loại trừ có lỗi ở script phân tích local
  `.ua/tmp` ngoài phạm vi task; không sửa hoặc xóa các file đó.
- Báo cáo backend tại `.tools/notification-residence-tests/` (Git ignored).
  Không dùng số liệu từ báo cáo mẫu làm bằng chứng chạy test.
- Đã kiểm tra component notification row trong Chrome với dữ liệu tổng hợp ở
  1280×800 và 390×844: không tràn ngang, không lặp preview, click hoạt động.
  Screenshot và `visual.json` nằm cùng thư mục bằng chứng local. Đây không phải
  nghiệm thu toàn ứng dụng mobile native. Impeccable detector trả `[]`.

Giới hạn: chưa nghiệm thu push trên thiết bị Android/iOS thật hoặc production
delivery; các test native dùng mock của Expo SDK 58. Chưa commit/push/deploy.
