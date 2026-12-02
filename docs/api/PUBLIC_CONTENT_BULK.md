# FE-09 — Quản lý nội dung công khai theo phòng

Các API dưới đây dành cho Owner có quyền `public-content.publish` và chỉ thao tác dữ liệu công khai thuộc cơ sở được chọn. Guest chỉ đọc nội dung đã công bố qua `/api/v1/public/*`.

## API

| Method | Route                                                               | Mục đích                                                                                   |
| ------ | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| GET    | `/api/v1/public-content/locations/{locationId}/rooms`               | Danh sách phòng, nội dung nháp, trạng thái, giá tham khảo và phiên bản; tối đa 2.000 phòng |
| POST   | `/api/v1/public-content/locations/{locationId}/rooms/bulk/preview`  | Xem trước thay đổi và xung đột từng phòng                                                  |
| POST   | `/api/v1/public-content/locations/{locationId}/rooms/bulk/apply`    | Áp dụng preview đã xác nhận                                                                |
| GET    | `/api/v1/public-content/locations/{locationId}/suggestions`         | Gợi ý từ loại phòng, phòng và tài sản thật (chỉ Owner)                                     |
| GET    | `/api/v1/public/rooms`                                              | Guest tìm phòng công khai ở nhiều cơ sở, có phân trang/lọc/sắp xếp                         |
| GET    | `/api/v1/public-content/locations/{locationId}/room-types/{typeId}` | Đọc nội dung công khai ghi đè cho loại phòng ở cơ sở                                       |
| PUT    | `/api/v1/public-content/locations/{locationId}/room-types/{typeId}` | Lưu ghi đè loại phòng, kiểm tra phiên bản cơ sở                                            |
| DELETE | `/api/v1/public-content/locations/{locationId}/room-types/{typeId}` | Bỏ ghi đè loại phòng (query `expectedVersion`)                                             |
| POST   | `/api/v1/public-content/rooms/{roomId}/photos/reuse`                | Owner gắn lại ảnh public từ phòng trong cùng cơ sở vào nháp phòng hiện tại                 |

Payload của hai POST dùng chung:

```json
{
  "mode": "RoomDefaults",
  "sourceId": "00000000-0000-4000-8000-000000000001",
  "sourceVersion": 2,
  "targets": [{ "roomId": "00000000-0000-4000-8000-000000000002", "expectedVersion": 4 }],
  "fields": ["description", "amenities", "indicativePrice"],
  "fillEmptyOnly": true
}
```

`mode` nhận `RoomDefaults`, `Room`, `Manual`, `Publish`, `Unpublish`. Khi `mode=Manual`, truyền trực tiếp `description`, `amenities`, `indicativePrice`; khi đăng/ẩn, truyền `fields: []` và không cần nguồn. `sourceId/sourceVersion` bắt buộc đối với nguồn loại phòng hoặc phòng khác. `fields` xác định chính xác những trường có thể được thay đổi. Giá công khai là mức **tham khảo theo phòng mỗi tháng**, không thay thế biểu phí hay giá hợp đồng.

Preview trả `previewHash` cùng `rooms[]`. Mỗi phòng có `roomId`, `roomNumber`, `currentVersion`, `status`, `issue` và `changes[]` gồm tên trường, giá trị cũ/mới, `conflict` (sẽ ghi đè giá trị riêng nếu Owner đã tắt `fillEmptyOnly`). Các trạng thái preview: `Ready`, `Skipped`, `Conflict`. Phía client chỉ hiển thị nút xác nhận sau khi preview thành công.

Áp dụng yêu cầu gửi lại payload cùng `previewHash` vừa nhận. Máy chủ kiểm tra điều kiện nguồn và phiên bản, khóa các bản ghi trong giao dịch, cập nhật hàng loạt bằng một truy vấn và trả `Applied`, `Skipped` hoặc `Conflict` theo từng phòng. Nếu nguồn/điều kiện chung của preview thay đổi, trả HTTP 409 `public_bulk_preview_changed`; cần tải lại và tạo preview mới. Nếu riêng một phòng thay đổi phiên bản, phòng đó trả `Conflict`, các phòng hợp lệ khác vẫn có thể áp dụng. Gửi lại request đã áp dụng sẽ không ghi đè phòng có version mới.

Áp dụng từ loại phòng chỉ nhận phòng có `RoomProvenance.roomDefaultsId` khớp với loại phòng nguồn. Nguồn được đọc từ cấu hình `RoomDefaults` hiện có, có phiên bản và trạng thái `Recorded`; không tạo template mới. Khi Owner đã lưu `publicOverride` cho loại phòng, Bulk RoomDefaults lấy mô tả, tiện nghi, giá được Owner ghi đè; nếu giá ghi đè không có, hệ thống dùng chính sách thuê hiện có hiệu lực của từng phòng. Ảnh phòng được xử lý riêng qua thao tác reuse có xác nhận, không nằm trong các trường sao chép. Chỉnh sửa nháp không tự động xuất bản; `Publish` là thao tác riêng, chỉ hợp lệ sau khi cơ sở được công bố và phòng có mô tả. Phòng đang đăng có nháp mới sẽ xuất hiện dưới dạng cần cập nhật; Owner xác nhận để phát hành snapshot mới. Snapshot đã công bố vẫn độc lập với nháp. Ẩn phòng khiến Guest không đọc được nội dung/ảnh riêng của phòng.

## Gợi ý từ dữ liệu thật và tìm phòng công khai

`GET /api/v1/public-content/locations/{locationId}/suggestions` trả `{locationId,name,address,roomTypes,rooms}` dành cho Owner có quyền xuất bản nội dung. `roomTypes` gồm `id,name,version,description,capacity,areaM2,amenities,referenceRent,publicOverride` của RoomDefaults đang `Recorded`. `rooms` gồm `roomId,roomNumber,roomTypeId,roomType,areaM2,capacity,vacancy,amenities,referenceRent,effectiveRent,assets`. `referenceRent` là giá mẫu từ RoomDefaults; `effectiveRent` là giá RENT thuộc chính sách có hiệu lực cho phòng ở ngày nghiệp vụ hiện tại. Backend áp dụng ưu tiên chính sách riêng của phòng, sau đó chính sách cho loại phòng, rồi cơ sở (cùng `PropertyService.ResolvePricesAsync`, ngày hiệu lực bao gồm cả hai đầu). Không có chính sách hiệu lực thì trả `null`, không lấy giá mẫu làm giá thực. Tài sản từ các tài sản phòng chưa nghỉ sử dụng. Đây là gợi ý cho Owner chọn và duyệt, không tự công bố dữ liệu hoặc thay giá trong hợp đồng.

Override công khai của loại phòng lưu ngay trong `locations.public_profile.roomTypeOverrides` theo ID RoomDefaults, không thêm bảng. GET trả `{locationId,roomTypeId,version,publicOverride}`, với `publicOverride` là `{description,amenities,indicativePrice}` hoặc `null`. PUT nhận `{description,amenities,indicativePrice,expectedVersion}`, buộc dùng phiên bản cơ sở hiện tại; 409 `stale_public_content_version` khi thay đổi đồng thời. DELETE nhận `?expectedVersion=<version>` và trả payload dạng GET sau khi xóa. Loại phòng phải thuộc đúng cơ sở và đang `Recorded`. Override chỉ thay đổi nguồn gợi ý cho Bulk; các phòng và snapshot Guest đang đăng vẫn giữ nguyên cho đến khi Owner xem preview và áp dụng rồi xuất bản.

Khi Owner phát hành phòng, backend chụp `roomType` và `areaM2` từ RoomDefaults hiện được gắn vào snapshot của lần công bố đó. Việc chỉnh RoomDefaults nội bộ sau này không làm thay đổi giá trị Guest nhìn thấy đến khi Owner phát hành lại. Trạng thái `vacancy` vẫn phản ánh trạng thái vận hành của phòng ở thời điểm truy vấn. Loại phòng/diện tích thiếu cấu hình sẽ không được suy đoán và không khớp các bộ lọc tương ứng.

`GET /api/v1/public/rooms` (ẩn danh) nhận các query `q,locationId,minPrice,maxPrice,roomType,minArea,maxArea,capacity,amenity,vacancy,sort,page,pageSize`. `capacity` là mức sức chứa tối thiểu; `roomType` và `amenity` khớp chính xác không phân biệt hoa thường; `q` tìm chuỗi nguyên dạng trong tên/số phòng, tên/địa chỉ cơ sở và mô tả công khai. `sort` nhận `available` (mặc định), `priceAsc`, `priceDesc` hoặc `areaDesc`; `page` bắt đầu từ 1, `pageSize` từ 1 đến 100. Phản hồi `{items,total,page,pageSize}`, mỗi item giữ schema RoomPublicContent và có thể có `locationName,locationAddress,roomType,areaM2`. Chỉ phòng đã đăng thuộc cơ sở đang hoạt động và đã đăng mới được đưa vào kết quả, kể cả tổng số; thông tin tìm kiếm đều từ snapshot được duyệt. `GET /api/v1/public/locations` còn trả `availableRoomCount,minPrice,maxPrice` tính trên các phòng công khai của từng cơ sở.

## Kiểm soát xung đột khi sửa nháp/ảnh

`GET /api/v1/public-content/locations/{id}` và `GET /api/v1/public-content/rooms/{id}` trả `version` cho Owner. PUT nội dung tương ứng có thể gửi `expectedVersion`; nếu phiên bản thay đổi, backend trả HTTP 409 `stale_public_content_version` sau khi kiểm tra dưới khóa hàng. Giá trị 0/không gửi tương thích client cũ. Thao tác bulk luôn bắt buộc phiên bản của từng phòng và `previewHash`.

`POST /api/v1/public-content/{locations|rooms}/{id}/{publish|unpublish}?expectedVersion=<version>` nhận phiên bản hiện tại để chống duyệt nội dung cũ, trả HTTP 409 khi sai. Không truyền query giữ tương thích client cũ. Bulk Preview/Apply vẫn đối chiếu phiên bản từng phòng, nguồn RoomDefaults cùng thay đổi nguồn giá/cấu hình trong `previewHash`; thay đổi chính sách giá trong khi Owner đang xem preview buộc xác nhận lại.

Với `PUT /api/v1/public-content/{locations|rooms}/{id}/photos`, frontend nên gửi header `Idempotency-Key: <UUID>` ổn định cho cùng ảnh và cùng lần upload. Backend so SHA-256 ảnh và metadata yêu cầu dưới khóa hàng: gửi lại ảnh với cùng khóa trả album hiện có mà không nhân bản; dùng lại khóa với ảnh khác hoặc từ thao tác reuse trả HTTP 409 `public_photo_idempotency_mismatch`; gửi lại khóa của ảnh đã xóa trả HTTP 409 `public_photo_idempotency_revoked`. Khi upload trùng hoặc có lỗi, object ứng viên được đưa vào quy trình dọn có kiểm tra tham chiếu dưới khóa cơ sở, kể cả khi phản hồi lỗi xảy ra sau khi commit. Nếu cơ sở dữ liệu không thể xác nhận hoặc lưu yêu cầu dọn, backend giữ object thay vì xóa nhầm ảnh đã gắn; khi đó có thể còn object mồ côi cần đối soát sau. Bỏ qua header vẫn hỗ trợ client cũ; khóa sai định dạng trả HTTP 400.

`POST /api/v1/public-content/rooms/{targetRoomId}/photos/reuse` nhận `{sourceRoomId,sourcePhotoIndex,expectedVersion,requestKey}`. Đây là thao tác Owner chủ động, chỉ nhận ảnh đã nằm trong album public của phòng nguồn (nháp hoặc snapshot đã duyệt), nguồn/đích phải cùng cơ sở. Backend xác nhận khóa thuộc đúng vùng lưu trữ `public-photos` của cơ sở, từ chối ảnh CCCD, hiện trạng riêng tư, ảnh hóa đơn và các loại bằng chứng khác. Ảnh chia sẻ có index/URL mới trong album đích nhưng tham chiếu cùng object, tránh upload/copy dữ liệu ảnh. Có thể dùng lại một ảnh qua A→B→C; dùng lại cùng `requestKey` trả trạng thái cũ, cùng object với khóa khác trả 409 `public_photo_already_added`. Thay nguồn với cùng khóa trả 409.

`DELETE /api/v1/public-content/{rooms|locations}/{id}/photos/{index}?expectedVersion=<version>` chỉ xóa **ảnh nháp**; snapshot đã duyệt của Guest tiếp tục có ảnh cho đến khi Owner xuất bản phiên mới. Ẩn tạm nội dung giữ snapshot lịch sử và tệp ảnh (Guest không truy cập khi ẩn). Backend lưu danh sách khóa có thể dọn vào `locations.public_profile.photoCleanupKeys` trong cùng giao dịch; sau thao tác sẽ đối chiếu tất cả album nháp và snapshot công khai, gồm các phòng dùng chung, trước khi xóa object không còn tham chiếu. Dọn lưu trữ lỗi không làm mất thao tác đã ghi nhận: khóa còn trong hàng đợi và được thử lại khi chỉnh sửa/duyệt nội dung lần sau. Chỉ khóa storage theo dạng public-photos canonical mới được dọn, nhằm tránh tác động ảnh riêng tư. Query `expectedVersion` không truyền vẫn tương thích client cũ.

## Kiểm thử

Regression integration: `OwnerPublicContentPreviewTests` (phân quyền, bảo vệ trường riêng, xung đột từng phòng, gửi lại, nguồn bị sửa, publish/unpublish, snapshot Guest). Regression component: `PublicRoomsWorkspace.test.tsx`, `PublicContent.test.tsx`; Guest: `PublicContentPages.test.tsx`.
