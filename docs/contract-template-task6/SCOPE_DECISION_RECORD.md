# Quyết định phạm vi Task 6

Ngày 09/12/2026, người dùng xác nhận trong phiên Task 6:

> Xác nhận Single-Owner.
>
> Hiện tại chưa có môi trường DB/private storage lịch sử được cấp quyền audit và chưa có người dùng độc lập tham gia UAT.
> RB-02: ghi BLOCKED — chưa audit dữ liệu lịch sử.
> RB-03: ghi NOT RUN đối với UAT người dùng độc lập, giữ nguyên kết quả kiểm thử kỹ thuật đã đạt.
> RB-04: xác nhận phạm vi Single-Owner, cross-Owner nằm ngoài phạm vi nghiệm thu.

Một Owner mỗi deployment quản lý nhiều cơ sở, Staff và Tenant. Đối chiếu quyết định ghi tại `docs/architecture/INTEGRATED_LIFECYCLE_2026-11-16.md`, unique index `ux_users_single_owner` trong InitialCompact24.sql và fixture WorkflowTestUsers. **Cross-Owner trong cùng deployment: NOT APPLICABLE — OUT OF SCOPE**, không ghi PASS multi-Owner và không tạo fixture hai Owner phá constraint.

Người dùng yêu cầu tiếp tục đủ 13 mẫu nhóm B trong Testing, giữ phân biệt ENGINE IMPLEMENTATION COMPLETE / CAPSTONE DEMO READY / PRODUCTION RELEASE READY; không để blocker môi trường/người thử chặn phần kiểm thử thực hiện được; không sửa production code nếu chưa xác minh lỗi mới.

Traceability: yêu cầu Task 6 §§3–8 → BF-03/BF-04, UC-13..19, GBR-01..04/18; các kiểm tra quyền theo role/Location/Tenant và private download vẫn thuộc phạm vi. Không đổi catalog41/Main24/Holding22, schema, payment/signing/activation/handover hoặc dữ liệu lịch sử.
