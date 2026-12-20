# Incident và Maintenance API

## Cập nhật được phê duyệt ngày 15/11/2026

Phần cập nhật này áp dụng yêu cầu BF-07 mới của người dùng. Runtime hiện hành dùng Compact24,
với `operational_tasks.task_type='WORK_ORDER'`, lịch sử JSONB và 24 bảng public.
Các mô tả migration 10 bảng bên dưới thuộc triển khai legacy.

## Điều chỉnh BF-07 được phê duyệt ngày 16/12/2026 — dữ liệu nghiệm thu do Staff gửi

Quyết định này thay thế payload cũ của hai route `/work-orders/{id}/submit` và
`/work-orders/{id}/verify` ở bảng Work Order bên dưới. Staff được giao chịu trách nhiệm ghi nhận
kết quả thực hiện, chi phí thực tế và hiện trạng tài sản; Owner chỉ kiểm tra dữ liệu đã gửi rồi
xác nhận nghiệm thu hoặc yêu cầu làm lại. Không nhập lại cùng một dữ liệu ở hai vai trò.

`POST /api/v1/work-orders/{id}/submit` nhận:

```json
{
  "version": 9,
  "result": "Đã thay dây cấp nước và kiểm tra không còn rò rỉ.",
  "actualCost": 85000,
  "costVarianceReason": "Sử dụng linh kiện còn trong kho.",
  "assetStatus": 0,
  "evidenceIds": ["00000000-0000-4000-8000-000000000001"]
}
```

- `result`, `actualCost` và tối thiểu một ảnh `Completion` đã upload là bắt buộc. `actualCost`
  là số nguyên VND không âm; `0` là chi phí thực tế bằng không, không phải giá trị chưa biết.
- Khi có dự toán đã được Owner duyệt và `actualCost` khác dự toán, `costVarianceReason` bắt buộc.
  Chi phí không được vượt dự toán đã duyệt. Với `DirectExecution`, chi phí không được vượt
  `directCostLimit`; hạn mức trực tiếp không phải dự toán để so sánh chênh lệch. Fast Repair vẫn
  chỉ chấp nhận 0 VND và không dùng vật tư.
- Điều chỉnh 19/12/2026 (BF-07, UC-29): Work Order liên kết tài sản chỉ bắt buộc một `assetStatus` sau xử lý;
  Backend tự sinh `assetCondition` từ trạng thái khi không có mô tả (vẫn đọc dữ liệu cũ).
  `assetStatus` nhận `0` Active, `1` NeedsRepair hoặc `3` Retired; `2` UnderRepair
  do workflow tự tính, không phải lựa chọn sau xử lý.
- Dữ liệu gửi được lưu trên Work Order và activity snapshot. Chưa cập nhật Asset, chưa tạo
  MaintenanceHistory/OperatingExpense và chưa resolve Incident ở bước Staff submit.

`POST /api/v1/work-orders/{id}/verify` chỉ nhận `{ "version": 9 }`. Backend đọc lần gửi mới nhất,
kiểm tra lại chi phí/ảnh/asset outcome rồi mới ghi MaintenanceHistory, cập nhật Asset và tạo
OperatingExpense nếu chi phí lớn hơn 0. Báo cáo chỉ Resolved khi tất cả Work Order liên quan đã
được xử lý theo lifecycle hiện hành.

`POST /api/v1/work-orders/{id}/rework` từ Owner Web/Staff Mobile dùng `{ "version": 9,
"note": "Lý do yêu cầu làm lại..." }`; lý do là bắt buộc. Work Order quay về InProgress và xóa
dữ liệu của lần gửi hiện tại, nhưng activity và ảnh của lần gửi trước vẫn được giữ trong lịch sử.

Owner tự xử lý vẫn dùng `/incidents/{id}/direct-completion`: Owner nhập kết quả, chi phí và ảnh,
xác nhận trực tiếp một lần; không tạo Work Order và không phát sinh bước nghiệm thu lần hai.

Work Order trả `incidentId` nullable, `source` là `Incident` hoặc `Proactive`, cùng `description`,
`commonArea`, `usesMaterials`, `fastRepairPolicyVersion`, `fastRepairCategory` và trạng thái đề xuất Asset.
Record lịch sử cũ thiếu source được đọc thành `Incident`. `workOrderId` lọc chính xác danh sách và lịch sử bảo trì.

| Phương thức và route trong `/api/v1/work-orders`     | Quyền và hành vi                                                                                                                                                              |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET `/assignment?locationId={id}`                    | Owner, trả `staffId` nullable và `available` theo phân công hôm nay                                                                                                           |
| POST `/`                                             | Owner tạo proactive bằng `locationId`, một trong `roomId/commonArea`, `assetId` tùy chọn, `description`, `expectedOutcome`, `targetCompletionAt` có offset. Server chọn Staff |
| GET `/{id}/history`                                  | Owner/Staff đúng Location, phân trang; Staff không nhận internal JSON                                                                                                         |
| GET `/{id}/evidence`, GET `/{id}/evidence/{imageId}` | Metadata và ảnh private cho Owner/Staff đúng scope                                                                                                                            |
| PUT `/{id}/evidence?kind=2\|3`                       | Staff được giao và còn phụ trách Location, binary PNG/JPEG, tối đa 5.000.000 byte                                                                                             |
| GET `/fast-repair-policy`                            | Owner/Staff, version 0 và danh sách rỗng khi chưa cấu hình                                                                                                                    |
| POST `/fast-repair-policy`                           | Owner, `version`, `activeCategories`; toàn hệ thống, không tự bật gợi ý                                                                                                       |
| POST `/{id}/fast-repair-start`                       | Assigned Staff, `version`, `category`, `inspectionResult`, `solution`, `estimatedMinutes`, `estimatedCost:0`, `usesMaterials:false`                                           |
| POST `/{id}/fast-repair-fallback`                    | Assigned Staff, `version`, `note`; trở về Assigned và phải gửi phương án thường                                                                                               |
| POST `/{id}/asset-proposal`                          | Assigned Staff, `version`, `assetId` hiện có hoặc `name/category/condition` mới, `reason`                                                                                     |
| POST `/{id}/asset-decision`                          | Owner, `version`, `approve`, `reason`; xác nhận đúng scope trước khi liên kết/tạo Asset                                                                                       |

Mọi POST/PUT mutation cần UUID `Idempotency-Key`. Tạo proactive và quyết định chính sách trả
`IncidentCommandResult` với `incidentId:null`. Fast Repair giữ căn cứ phiên bản chính sách,
không ghi Owner approval cho từng phương án, vẫn cần ảnh hoàn tất và Owner verification.
Chi phí hoặc vật tư phát sinh phải chuyển về luồng duyệt thường. Verify Fast Repair chỉ chấp nhận 0 VND.
Staff có thể khai báo `usesMaterials` trong phương án thường. Không tạo OPEX 0 VND.

### Bồi thường

Các route dưới `/{workOrderId}/compensation` chỉ cho Owner còn hoạt động.

| Phương thức và route | Hành vi                                                                                                                        |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| GET `/`              | Quyết định hiện hành hoặc JSON `null` HTTP 200                                                                                 |
| GET `/contracts`     | Tối đa 100 Contract thực sự thuộc Room, gồm các tenancy đã được kích hoạt trong lịch sử                                        |
| GET `/history`       | Tối đa 100 phiên bản quyết định mới nhất, giữ nguyên số tiền, lý do, actor và timestamp từng lần                               |
| POST `/`             | `contractId`, `amount` chuỗi/số nguyên VND, `collectionMethod` Invoice/Deposit, `dueDate` cho Invoice, `reason`, `evidenceIds` |
| POST `/deduct`       | `version`, `reason`; chỉ DepositPending, sau Owner duyệt trả phòng và xác nhận inspection, recheck đủ toàn bộ cọc              |
| POST `/cancel`       | `version`, `reason`; hủy DepositPending, giữ lịch sử và giải phóng phần đang chờ                                               |

Chỉ Work Order Verified trong Room có actual cost mới tạo được nghĩa vụ, với số tiền dương
không vượt actual cost và bằng chứng đã linked thuộc công việc. Một quyết định cho mỗi Work Order,
và đúng một phương thức thu. Invoice được tạo Draft, thêm line rồi Final trong cùng transaction,
`invoice_type='AD_HOC'`, không sửa periodic invoice. InvoiceRecipient chốt quyền theo Contract
được chọn, sử dụng Payment/QR/đối soát và payer history hiện hữu. Tiền bồi thường trả dạng chuỗi decimal.

DepositPending chưa khấu trừ. Settlement/refund bị chặn khi còn quyết định chờ xử lý.
Sau khấu trừ, summary bổ sung `maintenanceDeductions`; chỉ hoàn phần cọc còn lại theo workflow cũ.
Database guard ngăn dùng lại phần cọc cho allocation/refund. Thiếu cọc trả conflict, không tách khoản thu.
Đã phát hành Invoice hoặc đã khấu trừ thì API bồi thường chặn sửa/hủy bằng
`compensation_collected_or_invoice_adjustment_required`. Quy trình đảo tiền sau thu vẫn cần quyết định nghiệp vụ.

API Incident reporting nhận cả representative và co-occupant có account gắn Resident trong
Contract còn hiệu lực. Quyền không suy ra từ Room ID đơn thuần. Notification in-app được ghi cùng
transaction, có target Incident/WorkOrder được authorize lại. External delivery giữ trạng thái thực của provider.

### Triển khai Compact24

Áp EF migrations `20261115000100_ProactiveMaintenance`, `20261115000200_MaintenanceCompensation`
và `20261115000300_MaintenanceExecutionProjection` theo quy trình migration hiện có.
Migration đầu mở source proactive và guard Fast Repair. Migration hai bổ sung guard bồi thường/cọc.
Migration ba đồng bộ EF snapshot của các projection. Không thêm bảng nghiệp vụ.
SQL bootstrap hiện hành và công cụ property upgrade đã được đồng bộ guard.

BF-07 / FE-06 / UC-26–30; GBR-01–03,11–14,18; DBR-09/10/13. Nguồn: SRS local §2.7, §4.1–4.5, FE-06 §6; Report 4 §6; [quyết định D1–D8 A](INCIDENT_CORE_API_PROPOSAL.md) được người dùng chốt ngày 30/10/2026.

Chỉ Backend. Owner toàn hệ thống, Staff theo phân công Location hiện hành; Tenant theo `Contract.TenantUserId` và kỳ cư trú của representative trong Active Contract. Không dùng `Resident.OwnerUserId` để xác định Tenant. Co-occupant chưa có account mapping không được tự cấp quyền.

## Hợp đồng chung

- Base `/api/v1`; Bearer JWT; mọi response private `Cache-Control: no-store`.
- Mọi POST/PUT thay đổi nghiệp vụ trừ đánh dấu notification đã đọc cần `Idempotency-Key`: UUID khác rỗng. Cùng actor/key/input trả lại **các ID kết quả gốc**; khác input → 409. Quyền được kiểm tra lại trước replay. Retry upload dùng cùng bytes và cùng tham số; submit multipart dùng cùng thứ tự ảnh.
- Command response: `{ "incidentId": "uuid", "workOrderId": null, "resourceId": null }`. GET lại resource để lấy trạng thái/version hiện hành. Không tái sử dụng một key cho các command khác nhau.
- Các mutation nhận `version`: report version với Incident command; work-order version với Work Order command. Stale version → 409. Upload tăng report version; không tăng Work Order version.
- List: `page=1`, `pageSize=20` tối đa 100; `incidentId`, `locationId`, `roomId`, `assetId`, `status`, `severity`; Work Order còn có `workOrderStatus`. Dùng `/work-orders?incidentId=uuid` để lấy việc liên quan một Incident. Scope được lọc trước count/sort/paging. Không cung cấp full-text search trong slice này.
- Query enum nhận tên hoặc số. Form severity dùng `Normal`/`Emergency`. JSON `AssetStatus`: `0` Active, `1` NeedsRepair, `3` Retired; outcome UnderRepair `2` không được client chọn, do workflow tính.
- VND là JSON number decimal, số nguyên đồng, không âm, tối đa 18 chữ số. Backend dùng decimal/numeric(18,0). Client JS phải dùng decimal-aware parser khi xử lý số vượt `Number.MAX_SAFE_INTEGER`; không tính tiền bằng float. `actualCost` **bắt buộc có mặt và khác null**, 0 là quyết định rõ ràng; chưa biết phải chờ, không gửi 0 thay thế.
- Timestamp ISO 8601 có `Z`/offset; target completion bắt buộc offset và ở tương lai. Lưu UTC, ngày chi tính Asia/Ho_Chi_Minh.
- Lỗi ProblemDetails có `code`, `correlationId`; 400 input, 401 auth, 403 permission, 404 resource ngoài scope/không tồn tại, 409 state/version/key conflict, 413 quá lớn, 415 sai media type.

## Incident

| Method / route tương đối                                        | Quyền / hành vi                                                                                                                                                                                                                                                                            |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| POST `/incidents`                                               | Staff/Tenant submit multipart; trả 201 và Location                                                                                                                                                                                                                                         |
| GET `/incidents/reporting-rooms`, `/incidents/reporting-assets` | Staff/Tenant lấy Room/Asset có thể báo cáo, phân trang và lọc locationId/roomId; chỉ tên/scope/status, không giá/identity. Tenant thấy Room đang cư trú và Asset trong Room/common area cùng Location; Staff thấy Location hiện được giao. Owner đơn role không có quyền submit/lookup này |
| GET `/incidents`                                                | Owner toàn hệ thống; Staff Location hiện hành; Tenant chỉ report riêng                                                                                                                                                                                                                     |
| GET `/incidents/{id}`                                           | Scope như trên, không trả proposal/vendor/cost/PII của reporter                                                                                                                                                                                                                            |
| GET `/incidents/{id}/history`                                   | Phân trang; Tenant chỉ event công khai, không actor/internal JSON; Staff không internal JSON tài chính                                                                                                                                                                                     |
| POST `/incidents/{id}/review`                                   | Owner phân loại chính thức; tạo handling decision                                                                                                                                                                                                                                          |
| POST `/incidents/{id}/reject`                                   | Owner, bắt buộc reason; không còn Work Order mở                                                                                                                                                                                                                                            |
| POST `/incidents/{id}/duplicate`                                | Owner, reason + duplicateOfId khác chính nó, cùng Location/Room/Asset; không trỏ report đã Duplicate/Rejected/Cancelled                                                                                                                                                                    |
| POST `/incidents/{id}/cancel`                                   | Reporter trước Owner decision; sau đó chỉ Owner; reason, không còn Work Order mở                                                                                                                                                                                                           |
| POST `/incidents/{id}/resolve`                                  | Owner quyết định không cần xử lý; reason; không có Work Order hoặc toàn Cancelled; không còn emergency cost chờ quyết định                                                                                                                                                                 |
| POST `/incidents/{id}/work-orders`                              | Owner, sau review; assignee active đúng Location; trả 201 Work Order                                                                                                                                                                                                                       |
| POST `/incidents/{id}/direct-completion`                        | Owner; không có Work Order chưa Cancelled; review + result/ảnh/cost/condition bắt buộc                                                                                                                                                                                                     |
| POST `/incidents/{id}/emergency-response/submit`                | Staff đang phụ trách Location, Emergency đã acknowledge; result, safetyStatus, remainingRisk, repairRequired, 1–5 ảnh EmergencyResponse; chuyển chờ Owner                                                                                                                                  |
| POST `/incidents/{id}/emergency-response/decision`              | Owner; `ConfirmAndClose`, `ConfirmAndRepair` hoặc `RequireRework`; reason bắt buộc                                                                                                                                                                                                         |
| GET `/incidents/{id}/expenses`                                  | Chỉ Owner, expense đã xác nhận; không đại diện thanh toán ngân hàng                                                                                                                                                                                                                        |

Submit là `multipart/form-data`: `locationId`, một trong `roomId` hoặc `commonArea`, `assetId` tùy chọn, `severity` bắt buộc, `description` 10–8000 ký tự sau trim, `images` 0–5 file PNG/JPEG. Server kiểm tra Room/Asset thuộc đúng Location và common area; Tenant chỉ Room của tenancy hoặc common area của Location đó. Report và ảnh được submit cùng workflow; upload lỗi không tạo report xác nhận. Không có Draft Incident.

### Emergency response riêng với vòng đời sửa chữa

Incident khẩn cấp mới có state ứng phó riêng, lưu trong snapshot lịch sử IncidentReport Compact24; không thêm bảng hoặc migration. `IncidentStatus` vẫn là Submitted/InProgress/Resolved... và không được dùng thay state ứng phó.

| `emergencyResponseStatus`  | Ý nghĩa                                                                                          |
| -------------------------- | ------------------------------------------------------------------------------------------------ |
| `AwaitingAcknowledgement`  | Chờ Staff tiếp nhận; Staff là reporter thì hệ thống auto-ack và vào Responding                   |
| `Responding`               | Staff đã tiếp nhận, có thể ghi emergency action và gửi kết quả ứng phó                           |
| `PendingOwnerConfirmation` | Staff đã gửi kết quả + ảnh; chờ Owner quyết định                                                 |
| `ReworkRequired`           | Owner yêu cầu ứng phó bổ sung; Staff được gửi kết quả mới, các lần gửi cũ vẫn ở activity history |
| `Contained`                | Owner đã xác nhận kiểm soát; quyết định tiếp theo là đóng hoặc tạo Work Order sửa chữa           |

Staff submit:

```json
{
  "version": 3,
  "result": "Đã cô lập nguồn nguy hiểm và kiểm tra khu vực liên quan.",
  "safetyStatus": "TemporarilyContained",
  "remainingRisk": "Đường ống cần thay mới, khu vực đang được cô lập.",
  "repairRequired": true,
  "evidenceIds": ["uuid"]
}
```

`safetyStatus` nhận `Safe`, `TemporarilyContained` hoặc `Uncontrolled`. Nếu chưa Safe, `remainingRisk` bắt buộc. Cần ít nhất một ảnh và tối đa 5 ảnh `EmergencyResponse`; ảnh chỉ Staff được giao upload trong Responding/ReworkRequired. Staff không có quyền đóng Incident.

Owner decision:

```json
{
  "version": 4,
  "decision": "ConfirmAndRepair",
  "reason": "Nguy cơ tức thời đã được kiểm soát, cần thay đường ống."
}
```

- `ConfirmAndClose`: chỉ khi Staff báo `Safe`, không cần sửa chữa, không còn Work Order đang mở và mọi chi phí khẩn cấp đã có quyết định. Nếu có Work Order cũ đã đóng/thu hồi, đây vẫn là quyết định đóng tường minh của Owner, không phải tự động coi thu hồi là hoàn tất.
- `ConfirmAndRepair`: chỉ khi nguy cơ không còn ở trạng thái `Uncontrolled`; đánh dấu Contained và cho phép Owner tạo Work Order bằng route hiện hữu. Work Order chỉ tự đóng Incident sau khi được Owner Verified và không còn chi phí khẩn cấp chờ quyết định.
- `RequireRework`: ghi lý do, chuyển về ReworkRequired và thông báo Staff; lần submit tiếp theo tạo activity/evidence mới, không ghi đè lịch sử cũ.
- Nếu Work Order sau `ConfirmAndRepair` bị hủy/thu hồi, không tự coi thu hồi là hoàn thành và không tự đóng Incident. Owner chỉ có thể đóng thủ công sau khi mọi Work Order đã dừng/hoàn tất, không còn chi phí chờ và kết quả ứng phó báo `Safe`; quyết định này phải có reason.

Với Incident khẩn cấp mới, generic `/resolve` và `/direct-completion` không thể bỏ qua vòng đời ứng phó; Work Order assignment/execution chỉ được phép sau Owner `ConfirmAndRepair`. Snapshot cũ không có `emergencyResponseStatus` tiếp tục đọc theo legacy lifecycle để không làm mắc kẹt hồ sơ đang xử lý.

### Review

```json
{ "version": 1, "type": "Technical", "category": "Water" }
```

Type/category do Owner nhập, tối đa 100 ký tự; không có taxonomy/AI tự phân loại. Review khóa quyền reporter tự cancel hoặc thêm ảnh report.

Assign:

```json
{
  "version": 2,
  "staffId": "uuid",
  "expectedOutcome": "Khắc phục rò nước",
  "targetCompletionAt": "2026-11-02T10:00:00+07:00"
}
```

Mỗi report có thể có nhiều Work Order. Giữ quyết định phân công hiện có: tối đa một Staff/Location/ngày. Không tự tạo Staff/ca trực. Thiếu Staff không cản submit; Owner thấy `staffAvailable=false` và không thể giao người không đủ điều kiện.

Lifecycle Incident chung: Submitted → InProgress → Resolved/Rejected/Duplicate/Cancelled. Normal incident giữ nguyên lifecycle này. Emergency bổ sung `emergencyResponseStatus` độc lập như mục trên; acknowledgement vẫn là timestamp/actor, nhưng không thay thế thao tác Staff gửi kết quả ứng phó và Owner xác nhận.

## Work Order

| Method / route tương đối                    | Payload / hành vi                                                                                                                                                                                                                       |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET `/work-orders`, GET `/work-orders/{id}` | Owner/Staff theo scope; Staff chưa là assignee không thấy cost/vendor. WorkOrderView có `completionActivityId`, `completionSubmittedAt`, `costVarianceReason`, `assetConditionAfter`, `assetStatusAfter` để đọc bộ nghiệm thu Staff gửi |
| POST `/work-orders/{id}/reassign`           | Owner: version, staffId, reason; giữ assignment/proposal/approval history                                                                                                                                                               |
| POST `/work-orders/{id}/proposal`           | Assigned Staff: version, inspectionResult, solution, estimatedMinutes (>0), estimatedCost nullable, evidenceIds (0–5 ảnh Inspection staged)                                                                                             |
| POST `/work-orders/{id}/plan-decision`      | Owner: version, approve bắt buộc, reason bắt buộc khi reject, vendor tùy chọn ≤500 ký tự                                                                                                                                                |
| POST `/work-orders/{id}/start`              | Assigned Staff: version; approval phải khớp proposal version                                                                                                                                                                            |
| POST `/work-orders/{id}/progress`           | Assigned Staff: version, note bắt buộc, evidenceIds tùy chọn (Completion staged). Route `/blocker` đã bỏ ngày 19/12/2026; lịch sử cũ giữ nguyên, đề nghị bổ sung chi phí dùng route riêng.                                              |
| POST `/work-orders/{id}/submit`             | Assigned Staff: version, result, actualCost, costVarianceReason khi khác dự toán đã duyệt, assetStatus khi có Asset và ít nhất một ảnh Completion staged; assetCondition tự sinh nếu thiếu.                                             |
| POST `/work-orders/{id}/verify`             | Owner: chỉ `version`; xác nhận dữ liệu Staff đã gửi, không nhập lại result/actualCost/variance/asset outcome                                                                                                                            |
| POST `/work-orders/{id}/rework`             | Owner: version, note lý do bắt buộc; lần submit tiếp theo gửi bộ kết quả/chi phí/asset outcome/ảnh Completion mới                                                                                                                       |
| POST `/work-orders/{id}/cancel`             | Owner: version, reason, assetStatus và assetCondition khi có Asset                                                                                                                                                                      |
| GET `/work-orders/maintenance-history`      | Owner theo filters; Staff chỉ history Work Order được giao trong Location hiện hành; có action/activityId để phân biệt verified, direct completion và cancellation cùng condition/status/cost                                           |

Lifecycle: Assigned → PendingApproval → InProgress → PendingVerification → Verified/Cancelled. Proposal rejected → Assigned; rework → InProgress.

Owner approve **giữ PendingApproval**; DTO `planApproved=true`, `canStart=true`. Staff start mới InProgress và Asset UnderRepair. Sửa proposal trong PendingApproval xóa approval cũ, tăng proposalVersion. Không có trạng thái Approved mới.

Staff hết phân công mất quyền đọc/ghi ngay dù JWT chưa hết hạn. Staff mới xem được công việc ở Location nhưng không thực thi trước Owner reassign. Approval đã lưu được giữ khi đổi người theo D7-A.

Verify và direct completion tạo MaintenanceHistory, OperatingExpense category Maintenance nếu actualCost >0, cùng transaction với status, audit và notification. Không tạo expense 0 đồng, không cập nhật expense cũ, không ghi thêm expense tổng Incident.

`actualCost` của Work Order/direct completion **không bao gồm khoản Emergency đã được xác nhận riêng**. Khoản ứng cứu ghi thành expense riêng, mỗi source chỉ một lần. Chi phí này chưa phải hóa đơn thu Tenant; không tự khấu trừ cọc hoặc tạo Invoice charge.

Asset không về Active nếu còn việc mở khác: giữ UnderRepair nếu việc khác đang InProgress/PendingVerification, còn lại NeedsRepair. Không ghi đè Retired. Owner chỉ được Retired khi không còn việc mở khác. Property API bị chặn đổi condition/status trong lúc còn Work Order mở, kể cả lúc Assigned.

Incident tự Resolved khi mọi Work Order Verified/Cancelled và ít nhất một Verified, đồng thời không còn emergency cost chờ quyết định. Toàn Cancelled không tự Resolved: Owner tạo việc khác, direct-handle hoặc resolve bằng note.

## Emergency

| Route                                                            | Quyền / payload                                                                                     |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| POST `/incidents/{id}/acknowledge`                               | Staff hiện hành: version; ack lần đầu lưu actor/time; retry cùng key replay, key khác sau ack → 409 |
| POST `/incidents/{id}/emergency-actions`                         | Staff đủ điều kiện sau acknowledge hoặc Owner: version, note, evidenceIds, requestedCost nullable   |
| GET `/incidents/{id}/emergency-actions`                          | Owner/Staff; Staff chỉ thấy cost claim của chính mình                                               |
| POST `/incidents/{id}/emergency-actions/{entryId}/cost-decision` | Owner: version của report, approve bắt buộc, reason; mỗi khoản quyết định một lần                   |

Staff tự báo Emergency được auto-acknowledge. Ghi action append-only; chi phí >0 cần ít nhất một ảnh receipt. Staff ghi requestedCost chưa tạo expense. Owner approve mới ghi expense riêng; reject giữ claim/history và lý do. Các khoản chờ quyết định giữ report mở. `staffAvailable` là thông tin điều phối Owner/Staff; Tenant nhận null.

Tạo high-priority in-app notifications cùng transaction cho mọi Owner active và Staff active hiện được giao Location. Không có ca trực nên không route theo ca. External delivery dùng job `incident.notification`, unique notification key và provider idempotency key. Provider chưa cấu hình không trả fake success; notification vẫn Pending và handler ghi Failed ở lượt lỗi cuối. Job queue giới hạn bốn attempts; timeout/cancellation có thể để notification Pending trong khi job Failed, cần operator kiểm tra BackgroundJobs và replay có kiểm soát. Account/Location scope được recheck khi delivery; recipient không còn quyền → Suppressed.

**OQ-04 vẫn Open**: không reminder 15/30 phút, không SLA acknowledgement overdue; `escalationEnabled=false`. BHOME hỗ trợ vận hành, không thay thế cơ quan ứng cứu. Slice này không xây UI gọi dịch vụ khẩn cấp hoặc thêm Owner post-incident submission permission.

## Evidence và thông báo

- `PUT /incidents/{id}/evidence?kind=Report|EmergencyAction|Inspection|Completion|Direct[&workOrderId=uuid]`: raw `image/png`/`image/jpeg`, tối đa **5.000.000 bytes**, trả resourceId của ảnh.
- Report tối đa 5 ảnh tổng. Các nhóm emergency action/emergency response/proposal/completion/direct chọn tối đa 5 ảnh mỗi entry; tối đa 5 ảnh staged chưa liên kết cho mỗi actor/kind/Work Order tại một thời điểm.
- Inspection/Completion cần workOrderId đúng Incident và đúng assignee/state. EmergencyAction/EmergencyResponse/Direct/Report không nhận workOrderId. EmergencyResponse chỉ Staff được giao và đã acknowledge trong Responding/ReworkRequired. Direct chỉ Owner. Tenant chỉ thêm Report evidence trước Owner decision và vẫn thuộc đúng tenancy gốc.
- Chỉ PNG/JPEG có header hợp lệ và decode được; giới hạn 12 triệu pixel để bảo vệ tài nguyên. Không tin MIME hoặc filename; không trả object key/public URL.
- `GET /incidents/{id}/evidence`: metadata theo scope; `GET .../evidence/{imageId}` authorize lại trước tải. Tenant chỉ thấy ảnh Report của chính report mình; không ảnh internal repair/receipt.
- Evidence được chọn phải đúng kind/Work Order/actor, chưa gắn entry khác, tồn tại trong storage. Completion history đã liên kết được giữ khi rework; không sửa hoặc chuyển sang lần nộp khác.
- Upload intent riêng tồn tại qua rollback; cleanup mỗi 5 phút, sau lease kỹ thuật 1 giờ, chỉ xóa object không có evidence metadata. Không tự đặt thời hạn xóa bằng chứng nghiệp vụ đã lưu.
- `GET /incidents/notifications?page=1&pageSize=20`: chỉ recipient và resource còn trong scope; `POST /incidents/notifications/{id}/read` idempotent, không cần command key.

## Migration và vận hành

Migration `20261030162807_IncidentMaintenanceCore` thêm 10 bảng, không đổi numeric enum hoặc bảng Task/Meter hiện có. DbContext và PostgreSQL triggers chặn UPDATE/DELETE/TRUNCATE các bảng activity/command/maintenance history/expense. FK Restrict, state/cost checks và unique expense source/command/notification.

Trước rollout: backup DB, review migration/schema hiện hành, cấu hình private MinIO/S3, áp migration bằng EF, rồi chạy binary mới. Chưa áp migration lên DB local `bhome` trong task này. Các job chỉ chạy khi `Jobs:Enabled=true`; push thật cần provider đã triển khai/cấu hình. Default hiện vẫn disabled/unconfigured. Downgrade tự chặn nếu có Incident hoặc upload intent để bảo vệ dữ liệu; không dùng drop/reset làm rollback.

Xem [bàn giao và kiểm chứng](../development/INCIDENT_CORE_API_DELIVERY.md), [Postman](../testing/postman/README.md). Không claim hoàn tất OQ-04, co-occupant, UAT, performance hoặc tích hợp provider production.
