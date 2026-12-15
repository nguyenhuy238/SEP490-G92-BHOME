# Phạm vi hỗ trợ Dynamic Contract Templates

## Phạm vi đã xác nhận

Một Owner mỗi deployment quản lý nhiều cơ sở, Staff và Tenant. Người phụ trách nghiệp vụ xác nhận lại trong Task 6, tham chiếu `SCOPE_DECISION_RECORD.md` và quyết định kiến trúc 16/11. Cross-Owner trong cùng deployment: **NOT APPLICABLE — OUT OF SCOPE**, không phải multi-Owner permission PASS. Owner-only template management, Staff theo Location, Tenant đúng tài liệu và private download authorization vẫn là yêu cầu bắt buộc.

## Chức năng được hỗ trợ

- Mẫu **Main (hợp đồng chính thức)** và **Holding (hợp đồng giữ chỗ)** bằng Word **DOCX có văn bản chỉnh sửa được**; có mẫu chuẩn để bắt đầu. Không đồng nhất Renewal với custom Main nếu chưa có luồng được chứng minh.
- Owner tùy chỉnh nội dung trong phạm vi dữ liệu BHOME có nguồn hỗ trợ. Catalog **41 Field ID**, ordinary Word policy **24 mục required Main / 22 Holding**, không phải số ô Owner luôn phải nhập và không phải 41 field đều dùng cho mọi loại hợp đồng.
- Nhận diện nhãn, alias, vai trò Owner/Tenant và các cấu trúc paragraph/run/table được hỗ trợ; một số giá trị tĩnh đã có policy có thể thay vùng động. Token ngày Day/Month/Year/YearAfter20 vẫn theo cùng trường ngày gốc.
- Kiểm tra syntax/catalog/kind/required và semantic compatibility khi có bằng chứng nhãn–giá trị đủ chắc. Nhãn rõ nhưng token khác nghĩa bị chặn; nguồn chưa có trên kind hiện tại được báo chưa hỗ trợ. Không tự đổi token, không thay trường gần nghĩa.
- Hướng dẫn Owner bằng tên thông tin, vị trí, trích đoạn và ví dụ/cách chỉnh hiện có; tải Word gốc và tải bản sửa thành **version mới**. Việc sửa không được làm đổi số tiền/thỏa thuận chỉ để vượt validator.
- Tạo PDF preview bằng **dữ liệu minh họa**, với PDF signature proof. Preview không kiểm hết dữ liệu một Contract thật và không phải chứng nhận pháp lý. Owner xem PDF, xác nhận đúng hash và hai checkbox; confirm **khác** áp dụng mẫu cho cơ sở.
- Áp dụng version đã Confirmed cho Location bằng thao tác rõ ràng, giữ revision/concurrency. Thư viện không tự bật production flags và không tự thay assignment/binding khác.
- Khi tạo/lưu/sinh tài liệu Contract thật, backend cấp và kiểm dữ liệu đã chốt, static financial conflict, calendar khi tham chiếu, danh sách cần hiển thị và signature safety. Template pass không bảo đảm mọi Contract đã đủ dữ liệu. Xác nhận mẫu hoặc PDF preview không xác nhận payment/signing/activation thành công.
- Contract giữ template version/hash đã pin. Thay assignment không tự đổi hợp đồng đã tạo; source hỏng hoặc sai nghĩa khi sinh mới bị chặn, không fallback âm thầm. Tài liệu lịch sử đã tạo và ký được đọc/tải theo quyền/hash; không bị tự viết lại.

## Giới hạn

Không hỗ trợ mọi DOCX tùy ý, không hiểu toàn bộ nội dung pháp lý, không suy đoán dữ liệu ngoài catalog và không bảo đảm mọi vùng tự do được nhận diện. Vùng không có nhãn/context đủ rõ không được chứng nhận semantic đúng chỉ vì không có lỗi. Các cấu trúc chưa hỗ trợ (ảnh scan, macro, embedded objects, field/textbox/revisions hoặc bảng phức tạp tùy cấu trúc) có thể bị chặn.

Tenant Holding nơi cấp CCCD chưa có nguồn tự điền; không thay bằng số CCCD. Main diện tích có thể hiển thị “Chưa cung cấp” theo nguồn snapshot hiện có. Ngày thanh toán thực tế, thời điểm bàn giao và các nguồn ngoài catalog không được lấy ngày ký/ngày thuê thay thế. PaymentDueDay nếu dùng cần calendar nghiệp vụ hợp lệ. Nội dung tĩnh không được tự hiểu là bằng chứng người thuê đã trả tiền.

Không bổ sung multi-Owner trong cùng deployment. Không coi Development simulated signing hoặc webhook ngân hàng tổng hợp là chữ ký pháp lý/giao dịch production. Không tự sửa lịch sử, migrate source, quarantine hoặc triển khai production trong task nghiệm thu. Audit lịch sử và UAT độc lập còn thiếu được nêu riêng, không đánh đồng với khả năng demo kỹ thuật trong Testing.
