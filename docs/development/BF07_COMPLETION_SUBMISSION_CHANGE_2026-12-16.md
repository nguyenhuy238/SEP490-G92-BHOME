# BF-07 — Chuẩn hóa bằng chứng và nghiệm thu Work Order

Ngày phê duyệt: **16/12/2026**  
Phạm vi: Backend .NET, Owner Web, Staff Mobile, Tenant/Staff incident detail, kiểm thử và tài liệu API.

## 1. Quyết định nghiệp vụ

### Staff thực hiện Work Order

1. Staff kiểm tra và đề xuất phương án; Owner duyệt theo flow hiện hành.
2. Staff thực hiện, cập nhật tiến độ/vướng mắc và upload ảnh theo từng hoạt động.
3. Khi hoàn thành, Staff gửi một bộ nghiệm thu gồm kết quả thực hiện, chi phí thực tế, lý do chênh lệch khi khác dự toán đã duyệt, trạng thái tài sản sau xử lý và ảnh Completion.
4. Owner xem bộ dữ liệu Staff gửi ở chế độ chỉ đọc, sau đó chọn một trong hai quyết định:
   - Xác nhận nghiệm thu.
   - Yêu cầu làm lại và nhập lý do bắt buộc.
5. Nếu yêu cầu làm lại, Work Order về `InProgress`; bộ dữ liệu hiện tại được xóa khỏi trạng thái hiện hành nhưng hoạt động/ảnh của lần gửi cũ vẫn giữ trong lịch sử. Staff gửi một bộ kết quả mới.
6. Chỉ sau khi Owner xác nhận, Backend mới cập nhật Asset, ghi MaintenanceHistory, tạo OperatingExpense nếu chi phí lớn hơn 0 và thử resolve Incident theo điều kiện tất cả Work Order.

### Owner tự xử lý

Owner tiếp tục dùng `POST /incidents/{id}/direct-completion`. Owner nhập kết quả, chi phí và ảnh, sau đó xác nhận hoàn thành trực tiếp. Không tạo Work Order và không có bước nghiệm thu lần hai.

## 2. Phân loại ảnh

| Loại ảnh                                | Liên kết                                        | Nơi hiển thị                                    |
| --------------------------------------- | ----------------------------------------------- | ----------------------------------------------- |
| `Report`                                | Incident, không có WorkOrderId                  | Nội dung báo cáo ban đầu của Owner/Tenant/Staff |
| `Inspection`                            | Work Order + hoạt động kiểm tra                 | Chi tiết Work Order                             |
| `Completion`                            | Work Order + activity ID của lần gửi nghiệm thu | Tiến độ và màn Owner nghiệm thu                 |
| `Direct`                                | Incident, không có WorkOrderId                  | Kết quả Owner tự xử lý                          |
| `EmergencyAction` / `EmergencyResponse` | Incident, không có WorkOrderId                  | Lịch sử ứng phó khẩn cấp                        |

Ảnh `Report` không được trộn với ảnh tiến độ/hoàn thành của Work Order. Owner detail chỉ hiển thị ảnh `Report` trong nội dung báo cáo; Work Order hiển thị ảnh theo đúng activity ID.

## 3. API contract

### Staff submit

`POST /api/v1/work-orders/{id}/submit`

```json
{
  "version": 9,
  "result": "Đã thay dây cấp nước và kiểm tra không còn rò rỉ.",
  "actualCost": 85000,
  "costVarianceReason": "Sử dụng linh kiện còn trong kho.",
  "assetCondition": "Đã thay mới, hoạt động bình thường.",
  "assetStatus": 0,
  "evidenceIds": ["00000000-0000-4000-8000-000000000001"]
}
```

- `result`, `actualCost` và ít nhất một ảnh `Completion` là bắt buộc.
- `actualCost` là VND nguyên, không âm; `0` được chấp nhận và không tạo expense.
- Nếu có dự toán được duyệt và actual cost khác dự toán, `costVarianceReason` bắt buộc.
- Chi phí không vượt dự toán đã duyệt; `DirectExecution` không vượt `directCostLimit`.
- Fast Repair chỉ chấp nhận 0 VND và không dùng vật tư.
- Nếu Work Order liên kết Asset, cần `assetStatus` và `assetCondition`. Asset status client được chọn: `0 Active`, `1 NeedsRepair`, `3 Retired`. `2 UnderRepair` do Backend suy ra từ các Work Order còn mở.
- Submit chỉ lưu dữ liệu và activity snapshot; chưa thay đổi Asset, chưa tạo MaintenanceHistory/OperatingExpense và chưa resolve Incident.

### Owner verify/rework

- `POST /api/v1/work-orders/{id}/verify`: chỉ `{ "version": 9 }`. Backend dùng bộ nghiệm thu Staff gửi mới nhất, kiểm tra lại evidence/chi phí/asset outcome, sau đó ghi nhận hoàn tất.
- `POST /api/v1/work-orders/{id}/rework`: `{ "version": 9, "note": "Lý do yêu cầu làm lại..." }`. `note` bắt buộc; không yêu cầu Owner nhập lại dự toán, chi phí, kết quả hoặc trạng thái tài sản.
- `GET /api/v1/work-orders/{id}` trả thêm `completionActivityId`, `completionSubmittedAt`, `costVarianceReason`, `assetConditionAfter`, `assetStatusAfter`; `assetStatusAfter` là chuỗi enum cho phần đọc.

## 4. Persistence và tính toàn vẹn

- Các trường nghiệm thu mới nằm trong `MaintenanceWorkOrder` và versioned `task_data.state` snapshot; trường mới có default nullable để snapshot cũ tiếp tục deserialize.
- Không thêm bảng hoặc migration cho thay đổi này.
- Mỗi lần submit/rework/verify giữ version và idempotency key. Rework không xóa activity/evidence cũ.
- Expense chỉ tạo sau Owner verify và chỉ khi actual cost > 0; retry không tạo trùng.
- Khi Work Order liên kết một Asset mới do Owner xác nhận, history/expense phải tham chiếu `order.AssetId`, không dùng lại AssetId lịch sử của Incident report.
- Asset không tự chuyển Active/Retired khi còn Work Order khác đang mở; giữ các guard hiện có.

## 5. Giao diện

- Owner Incident overview: hiển thị thumbnail ảnh báo cáo ban đầu; không đưa ảnh Work Order vào danh sách này.
- Owner timeline: vướng mắc/làm lại màu đỏ; tiến độ màu xanh dương; chờ nghiệm thu màu cam; nghiệm thu hoàn thành màu xanh lá.
- Staff Mobile: form gửi nghiệm thu thu thập kết quả, actual cost, lý do chênh lệch khi cần, một dropdown trạng thái tài sản và tình trạng tài sản; ảnh Completion gắn với activity submit.
- Owner Web/Mobile: hiển thị dữ liệu Staff gửi ở chế độ chỉ đọc; Owner chỉ xác nhận hoặc yêu cầu làm lại bằng lý do.
- Owner direct-completion giữ form và hành vi hiện tại.
- Guard các biểu thức conditional render để không truyền empty string thành text node trực tiếp trong React Native.

## 6. Regression bắt buộc

1. Tenant/Staff report có ảnh → Owner thấy ảnh `Report`.
2. Work Order có ảnh progress/completion → không xuất hiện trong ảnh báo cáo ban đầu.
3. Staff submit thiếu result/actual cost/Completion evidence/asset outcome → bị từ chối.
4. Actual cost bằng dự toán, bằng 0, khác dự toán có lý do, khác dự toán thiếu lý do, vượt dự toán/direct limit.
5. Fast Repair không chấp nhận cost hoặc materials ngoài chính sách.
6. Staff submit không cập nhật Asset, không tạo history/expense; Owner verify mới cập nhật.
7. Owner verify chỉ nhận version; Owner không ghi đè dữ liệu Staff.
8. Owner rework chỉ cần lý do; lần gửi cũ vẫn truy xuất được và lần gửi mới phải có Completion evidence mới.
9. Owner direct completion không tạo Work Order/verification thứ hai.
10. Work Order liên kết Asset đề xuất mới phải ghi history/expense đúng Asset mới; Incident.AssetId lịch sử không bị ghi đè.
11. Nhiều Work Order trên một Asset/Incident giữ nguyên guard trạng thái Asset và điều kiện resolve.
12. Idempotency, stale version, role/assignment authorization và snapshot cũ tiếp tục hoạt động.
