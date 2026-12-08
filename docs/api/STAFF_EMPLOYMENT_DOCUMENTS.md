# Tài liệu hợp đồng nhân viên (BF-02 / UC-08)

Owner đính kèm bản hợp đồng đã ký bên ngoài BHome vào từng kỳ lao động. Tính năng lưu bản gốc; không tạo chữ ký, xử lý OCR, xác nhận tính pháp lý hay thay đổi điều khoản/lương/phân công.

| Phương thức | Đường dẫn                                                                   | Quyền và kết quả                                                                                     |
| ----------- | --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| GET         | `/api/v1/staff/{staffId}/employments`                                       | Owner; DTO kỳ lao động hiện có bổ sung `documents`                                                   |
| GET         | `/api/v1/account/employments`                                               | Staff; các kỳ của chính tài khoản, không có lý do audit nội bộ; tài liệu Active của mỗi kỳ           |
| GET         | `/api/v1/staff/{staffId}/employments/{employmentId}/documents`              | Owner; tài liệu Active và Archived, sắp xếp theo `sortOrder`, `uploadedAt`, `id`                     |
| POST        | `/api/v1/staff/{staffId}/employments/{employmentId}/documents`              | Owner; multipart `file`, `documentId` (GUID), `sortOrder` (số nguyên không âm); trả metadata của tệp |
| DELETE      | `/api/v1/staff/{staffId}/employments/{employmentId}/documents/{documentId}` | Owner; archive mềm, HTTP 204, không xóa bản gốc                                                      |
| GET         | `/api/v1/employment-documents/{id}/file`                                    | Owner hoặc Staff sở hữu tài liệu Active; tải bản gốc với Content-Disposition attachment              |
| GET         | `/api/v1/employment-documents/{id}/preview`                                 | Cùng quyền tải tệp; PDF trả `{pageCount}`                                                            |
| GET         | `/api/v1/employment-documents/{id}/preview/pages/{page}`                    | Cùng quyền tải tệp; trang PDF dạng PNG, số trang bắt đầu từ 1                                        |

Metadata: `id`, `fileName`, `contentType`, `fileSize` (byte), `sortOrder`, `uploadedAt` (UTC), `status` (`Active` hoặc `Archived`). Không trả object key, checksum hay thông tin người thao tác nội bộ. Kỳ Staff tự xem gồm `id`, `contractNumber`, `startDate`, `endDate`, `salaryType`, `baseRate`, `status` và `documents`. `baseRate` của API Staff tự xem trả chuỗi số nguyên hoặc `null`, giữ nguyên độ chính xác tối đa 18 chữ số; DTO Owner hiện có vẫn dùng số JSON.

- Tối đa 10 tệp Active/kỳ, 10 MiB/tệp; PDF, JPEG, PNG. Backend kiểm tra tên/đuôi và nội dung thực tế. Kỳ `Ended` hoặc đã qua ngày kết thúc chỉ đọc.
- Khi retry, giữ nguyên `documentId`, tệp, tên và `sortOrder`. Nếu nội dung/metadata hoặc kỳ khác với yêu cầu ban đầu, HTTP 409. ID đã archive không được dùng để khôi phục/ghi đè tệp.
- Tệp PDF chỉ được xem trước khi đọc được cấu trúc, tối đa 100 trang, kích thước và tỷ lệ trang nằm trong giới hạn; lỗi preview không ngăn tải bản gốc đã lưu hợp lệ. PDF yêu cầu mật khẩu mới đọc được cấu trúc bị từ chối lúc upload.

Lưu trữ Compact24: event `EmploymentDocument` được append vào `staff_employments.history`, giữ lịch sử điều khoản và `reward_penalty_policy` nguyên vẹn. Không đổi schema. Intent `PendingUpload` được ghi bền trước khi ghi private object storage và không xuất hiện trong DTO. Retry cùng ID tiếp tục intent; chỉ sau khi kiểm tra kích thước và SHA-256 của object mới append trạng thái `Active`. Nếu upload gián đoạn, intent còn lại cho lần retry, không cấp quyền đọc object chưa hoàn tất. Archive append sự kiện, giữ nguyên object và lịch sử. Khóa user Staff giống luồng chỉnh sửa kỳ lao động, kết hợp khóa request ID để tránh trùng ID và cập nhật cạnh tranh. Không có job tự động dọn intent bị bỏ dở trong phạm vi này.
