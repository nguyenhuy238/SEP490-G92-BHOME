# Chấm dứt hợp đồng cá nhân — quyết định 29/11/2026

Nguồn phê duyệt: người dùng xác nhận **“giữ luồng mới”** trong phiên sửa CI và chuẩn bị PR vào `develop`, sau khi được trình bày rõ khác biệt với test/tài liệu cũ. Quyết định này áp dụng cho BF-04 / UC-19, JOB-02 và các kiểm tra phân quyền, cô lập dữ liệu, tính lặp an toàn GBR-01/02/18.

## Luồng được giữ

- Tenant gửi yêu cầu chấm dứt cho chính hợp đồng Main/Renewal đang hiệu lực, báo trước ít nhất 30 ngày; ngày đề nghị phải trước ngày hết hạn.
- Owner duyệt hoặc từ chối từng yêu cầu. Owner không tự mở chấm dứt sớm thay Tenant; nhánh hết hạn/không gia hạn vẫn có kiểm tra riêng.
- Không lấy đồng thuận của cả phòng. Route đồng thuận cũ trả `410 move_out_consent_retired`, không thay đổi hợp đồng người khác.
- Nếu còn hợp đồng tiếp tục ở cùng phòng vào ngày rời đi, yêu cầu được lên lịch kết thúc cá nhân. JOB-02 kết thúc đúng hợp đồng/người ở khi tới ngày; phòng và tài sản chung giữ nguyên, không tạo kiểm tra trả phòng vật lý cho người rời trước.
- Người cuối cùng mới thực hiện kiểm tra bàn giao vật lý với tác vụ Staff, ảnh, chỉ số cuối kỳ và các quyết định Owner theo workflow hiện tại. Có nhiều hợp đồng cùng ngày kết thúc thì dùng thứ tự ID ổn định hiện có để xác định hợp đồng bàn giao cuối; chỉ tạo một luồng vật lý.
- Bàn giao vật lý không đồng nghĩa đã thanh toán. Lịch sử hóa đơn, khoản thu, nghĩa vụ và hoàn tiền tiếp tục được giữ theo [quyết định tách bàn giao và tài chính](MOVE_OUT_RELEASE_ALIGNMENT.md).

## Ánh xạ thực thi và kiểm thử

`POST /contracts/{id}/termination-requests` → `ContractService.RequestRoomTerminationAsync` trong `RoomMoveOutConsent.cs`; duyệt → `SchedulePersonalTerminationAsync`; đến hạn → `ContractExpiryProcessor`. Dữ liệu tiếp tục dùng Contract/ContractMoveOut, history và operational tasks hiện có; không đổi schema hoặc thêm endpoint.

Test dùng `DemoBusinessClock` riêng trong fixture để gửi yêu cầu, kiểm tra thời gian báo trước và tiến đến ngày rời đi; `GetUtcNow` vẫn là thời gian thật cho bảo mật. Không sửa ngày trên hợp đồng đã ký hoặc tắt guard để dựng tiền điều kiện.

Các tên test CI lịch sử có nhắc Owner mở trả phòng hoặc đồng thuận nhóm được giữ làm định danh bằng chứng; nội dung được cập nhật để kiểm tra Owner duyệt yêu cầu cá nhân, route đồng thuận bị từ chối, người cùng phòng không bị tác động và chỉ người cuối bàn giao. Test vẫn kiểm tra phân quyền, replay, race, lịch sử và bảo toàn trạng thái phòng/tài sản.

Tài liệu/test cũ mô tả yêu cầu trong ngày hoặc đồng thuận toàn phòng không còn là mô tả áp dụng cho luồng này. Không dùng quyết định này để bổ sung công thức khấu trừ, lịch hoàn tiền hoặc quyền mới ngoài phạm vi đã xác nhận.
