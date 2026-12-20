# Chấm dứt hợp đồng cá nhân — quyết định 29/11/2026

Nguồn phê duyệt: người dùng xác nhận **“giữ luồng mới”** trong phiên sửa CI và chuẩn bị PR vào `develop`, sau khi được trình bày rõ khác biệt với test/tài liệu cũ. Quyết định này áp dụng cho BF-04 / UC-19, JOB-02 và các kiểm tra phân quyền, cô lập dữ liệu, tính lặp an toàn GBR-01/02/18.

**Thay đổi được người dùng yêu cầu ngày 20/12/2026:** “Bỏ ràng buộc chấm dứt phòng phải cách 30 ngày so với ngày hiện tại đi”. Điều kiện báo trước trong quyết định cũ được thay thế: cho phép đề nghị từ ngày nghiệp vụ hiện tại (Asia/Ho_Chi_Minh), vẫn không trước ngày bắt đầu và phải trước ngày hết hạn. Áp dụng tại `ValidateEarlyMoveOutAsync` và `earlyTerminationDate`; giữ Owner phê duyệt, phạm vi từng hợp đồng, bàn giao và quyết toán. Các trường hợp hồi quy được cập nhật cho hôm nay, dưới 30 ngày, ngày quá khứ và ngoài thời hạn; không chạy test theo yêu cầu người dùng trong phiên này.

## Luồng được giữ

- Tenant gửi yêu cầu chấm dứt cho chính hợp đồng Main/Renewal đang hiệu lực, ngày đề nghị từ hôm nay và phải trước ngày hết hạn (cập nhật 20/12/2026).
- Owner duyệt hoặc từ chối từng yêu cầu Tenant. Nhánh hết hạn/không gia hạn vẫn có kiểm tra riêng.
- Không lấy đồng thuận của cả phòng. Route đồng thuận cũ trả `410 move_out_consent_retired`, không thay đổi hợp đồng người khác.
- Nếu còn hợp đồng tiếp tục ở cùng phòng vào ngày rời đi, yêu cầu được lên lịch kết thúc cá nhân. JOB-02 kết thúc đúng hợp đồng/người ở khi tới ngày; phòng và tài sản chung giữ nguyên, không tạo kiểm tra trả phòng vật lý cho người rời trước.
- Người cuối cùng mới thực hiện kiểm tra bàn giao vật lý với tác vụ Staff, ảnh, chỉ số cuối kỳ và các quyết định Owner theo workflow hiện tại. Có nhiều hợp đồng cùng ngày kết thúc thì dùng thứ tự ID ổn định hiện có để xác định hợp đồng bàn giao cuối; chỉ tạo một luồng vật lý.
- Bàn giao vật lý không đồng nghĩa đã thanh toán. Lịch sử hóa đơn, khoản thu, nghĩa vụ và hoàn tiền tiếp tục được giữ theo [quyết định tách bàn giao và tài chính](MOVE_OUT_RELEASE_ALIGNMENT.md).

## Ánh xạ thực thi và kiểm thử

`POST /contracts/{id}/termination-requests` → `ContractService.RequestRoomTerminationAsync` trong `RoomMoveOutConsent.cs`; duyệt → `SchedulePersonalTerminationAsync`; đến hạn → `ContractExpiryProcessor`. Dữ liệu tiếp tục dùng Contract/ContractMoveOut, history và operational tasks hiện có; không đổi schema cho cập nhật forced.

Test dùng `DemoBusinessClock` riêng trong fixture để gửi yêu cầu, kiểm tra ngày hợp lệ và tiến đến ngày rời đi; `GetUtcNow` vẫn là thời gian thật cho bảo mật. Không sửa ngày trên hợp đồng đã ký hoặc tắt guard để dựng tiền điều kiện.

Các tên test CI lịch sử có nhắc Owner mở trả phòng hoặc đồng thuận nhóm được giữ làm định danh bằng chứng; nội dung được cập nhật để kiểm tra Owner duyệt yêu cầu cá nhân, route đồng thuận bị từ chối, người cùng phòng không bị tác động và chỉ người cuối bàn giao. Test vẫn kiểm tra phân quyền, replay, race, lịch sử và bảo toàn trạng thái phòng/tài sản.

Tài liệu/test cũ mô tả đồng thuận toàn phòng không còn là mô tả áp dụng cho luồng này. Ngày đề nghị theo cập nhật 20/12/2026 ở trên. Không dùng quyết định này để bổ sung công thức khấu trừ, lịch hoàn tiền hoặc quyền mới ngoài phạm vi đã xác nhận.

## Cập nhật 03/12/2026 — trả phòng bắt buộc

Yêu cầu thay thế hướng Owner tự duyệt trước đó: Owner và Staff lập yêu cầu bắt buộc như nhau, Owner phải phê duyệt mới giao nhiệm vụ Staff. Staff hoàn thành kiểm tra, Owner quyết toán rồi kết thúc luồng vì người thuê đã rời phòng. Không yêu cầu Tenant phản hồi; Tenant tự nguyện vẫn theo quyết định trên.

Chi tiết triển khai hiện tại (chưa phải quy tắc tài chính/phạm vi mới được người dùng xác nhận): ngày đề nghị là ngày nghiệp vụ hiện tại; chỉ hỗ trợ một Main/Renewal Active và không có binding/gia hạn khác. Hồ sơ forced legacy thiếu Owner approver thật bị chặn. Endpoint mới `move-out/receivables/forced-close` lưu xác nhận chi phí, cấn cọc xác thực vào nghĩa vụ hiện có (hóa đơn trước, khoản phải thu sau), giữ dư nợ/cọc còn lại, không tự chuyển tiền hoặc tạo Tenant acceptance. Owner thực hiện `move-out/complete` riêng để chọn trạng thái phòng. Phân bổ nghĩa vụ của phòng có nhiều hợp đồng cần được xác định trước khi mở rộng phạm vi.
