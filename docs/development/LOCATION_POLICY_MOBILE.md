# Tra cứu nội quy cơ sở trên Tenant và Staff Mobile

## Nghiệp vụ

- BF-01 bước 6 vẫn là nguồn cấu hình: Owner công bố nội quy theo Location. Không tạo bảng hay migration mới.
- Tenant: Trang chủ → Chức năng → Nội quy & chính sách; API tự xác định các phòng thuê hợp lệ của tài khoản hiện tại, nhóm theo Location. Không nhận Location ID từ Tenant.
- Staff: Trang chủ → Truy cập nhanh → Nội quy & chính sách; dùng Location đang chọn trong bộ chọn cơ sở hiện có. Backend kiểm tra phân công trước khi đọc.
- Owner Web lưu nội quy bằng API ready không truyền ngày hiệu lực; Backend tự ghi ngày nghiệp vụ và công bố ngay. Cho phép nhiều phiên bản cùng ngày, không sinh phiên bản thừa nếu nội dung và tiêu đề không đổi. Giữ nguyên mô hình văn bản nội quy tổng hợp và lịch sử phiên bản.
- Cả hai chỉ xem bản Published đang áp dụng. Phiên bản mới nhất đã đến ngày nghiệp vụ trong cùng family thay thế phiên bản trước; nếu trùng ngày giữa các family, chọn theo thời điểm ghi nhận, edition, version và ID. Bản nháp và bản hẹn lịch cũ chưa đến ngày không được công bố sớm tự động. Owner có thể chọn Áp dụng ngay và xác nhận Lưu và áp dụng ngay; thao tác tạo bản kế tiếp, không ghi đè bản cũ. Bản hẹn lịch đã được thay thế không được quay lại khi đến ngày hẹn cũ.
- Màn hình dùng chung đọc nguyên văn tiêu đề, nội dung, thời điểm cập nhật và số phiên bản; hỗ trợ tải lại, loading, trạng thái rỗng và lỗi. Không có nút chỉnh sửa, xác nhận hoặc xử phạt trên Mobile.
- Khi Owner công bố nội quy đang áp dụng, hệ thống tạo thông báo `OperatingPolicyPublished` (nhóm `OperatingPolicy`) cho từng tài khoản Tenant đang cư trú và Staff đang có phân công hợp lệ tại cơ sở; mỗi phiên bản chỉ gửi một lần cho mỗi người/vai trò. Không gửi khi lưu không đổi, lưu nháp hoặc hẹn lịch cũ chưa hiệu lực. Thông báo sử dụng Inbox và Push hiện có (Push phụ thuộc đăng ký thiết bị).
- Khi nhấn thông báo, Mobile đánh dấu đã đọc, xác minh quyền qua API `/api/v1/notifications/{id}/target`, sau đó mở nội quy hiện hành của cơ sở đích. Staff chuyển cơ sở theo phân công; Tenant chỉ xem cơ sở được API trả về. Thông báo cũ kiểu `OperatingPolicyPublished` trỏ đến hợp đồng được định tuyến lại mà không sửa lịch sử. Không gửi bù thông báo cho các phiên bản đã công bố trước khi cập nhật.
- Bước 6–7 thiết lập cơ sở không gửi ngày hiệu lực nội quy; thư viện mẫu không yêu cầu nhập ngày, vẫn giữ metadata ngày cũ để tương thích. Khi áp dụng mẫu, Backend công bố ngay. Không đổi ngày hiệu lực của giá thuê, biểu phí, hợp đồng hay phụ lục.
- UI Mobile: không còn card giới thiệu và nút tải lại chiếm diện tích đầu màn. Tải lại bằng icon ở header, hoặc nút thử lại khi lỗi. Card thông tin cơ sở tách riêng; nội dung chia theo tiêu đề nhóm và các điều khoản có số/dấu đầu dòng, giữ nguyên thứ tự và nội dung. Văn bản không có cấu trúc được trình bày theo đoạn; parser chỉ phục vụ hiển thị, không sửa dữ liệu lưu trữ. Tenant vẫn có ghi chú nhỏ cuối màn về điều khoản hợp đồng.

## API (GET, yêu cầu đăng nhập, không cache)

| Endpoint                                                        | Role   | Phản hồi                                                                                                 |
| --------------------------------------------------------------- | ------ | -------------------------------------------------------------------------------------------------------- |
| `/api/v1/tenant/location-policies`                              | Tenant | `[{ locationId, locationName, roomNumbers, policy }]`; `[]` khi không có thuê hợp lệ                     |
| `/api/v1/staff/locations/{locationId}/current-operating-policy` | Staff  | `{ id, title, content, effectiveFrom, version, recordedAt }` hoặc JSON `null`; `404` nếu ngoài phân công |

`policy` của Tenant cùng cấu trúc như Staff, có thể `null`. Role không phù hợp bị từ chối. Backend dùng `OperatingPolicyService`, `ISetupWorkspaceStore`, `ResourceAccess` và truy vấn phòng hiện hành `INotificationWorkspace.RoomsAsync`. `BindDraftAsync` dùng chung quy tắc chọn phiên bản theo ngày bắt đầu hợp đồng (bao gồm nhiều phiên bản cùng ngày); không ghi đè snapshot đã có. `AgreedAsync`, điều khoản và chữ ký đã thỏa thuận, cơ chế phụ lục giữ nguyên. API ready nhận `effectiveFrom` tùy chọn để tương thích các client cũ; Owner Web mới không gửi trường này. Không chạy cập nhật dữ liệu nghiệp vụ đã lưu.

## Traceability đề xuất cho hồ sơ đồ án

- Report 3: FE-07 thêm Tenant View Location Rules & Policies (UC-39 đề xuất, cần đối chiếu mã cuối); FE-01 thêm Staff read-only trong phạm vi phân công; bổ sung permission matrix/screen inventory/API inventory và giữ GBR-21.
- Report 4: bổ sung luồng đọc từ Mobile → OperatingPoliciesController → OperatingPolicyService → scoped room/assignment + existing setup store; không đổi ERD vật lý.
- Report 5: kiểm thử quyền theo role/Location, thời điểm hiệu lực, bản nháp/bản tương lai, trạng thái rỗng, kết thúc thuê, đổi cơ sở và giữ nguyên snapshot đã ký.
- Report 6: thêm hướng dẫn hai vai trò mở Trang chủ → Nội quy & chính sách; Staff đổi cơ sở tại tiêu đề ứng dụng.

Không coi tài liệu này là bằng chứng kiểm thử đã chạy; kết quả test phải lấy từ lần chạy thực tế của source hiện hành.
