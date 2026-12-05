# Phase 2 Tách Holding và Main

Nguồn quyết định: yêu cầu Phase 2 ngày 04/12/2026; BF-03/04, UC-14/15, GBR-04/10/18, DBR-02, JOB-05. Yêu cầu hiện tại chốt cọc Main bằng locked rent; ngày thuê độc lập; credit không vượt cọc; initial payment bắt buộc cho conversion mới. Không bật Dynamic Holding Settings, không thay Template Engine/schema/ledger hoặc viết lại hợp đồng cũ.

1. Conversion DTO thêm ngày thuê bắt buộc đối với tạo mới; client cũ thiếu ngày nhận lỗi rõ ràng. Reuse validation kỳ thuê Main. Giá/charges dùng snapshot nguồn; Main terms/settings và template lấy nguồn Main. Dấu phiên bản workflow trong agreed-price snapshot hiện có phân biệt new/legacy readiness, không migration.
2. Preparation conversion đọc snapshot/verified ledger thay live prices; quote và create cùng cọc/ngày/credit. Check source/overcredit/conflict trong transaction ledger/Location/Room hiện có. Bảo toàn retry trả Main đã tồn tại; không reseal old Main.
3. Owner Web và hai entry point Mobile nhập ngày riêng; preview sáu khoản thanh toán từ backend; payload/date và key cùng dữ liệu hiện tại; không tự tính tiền frontend.
4. Unit/fixture/native tests cho 12 case yêu cầu; build/typecheck/web/mobile regression. PostgreSQL disposable dùng credentials được cấp rõ ràng; không suy đoán hoặc lấy DB nghiệp vụ. Ghi rõ những test bị chặn và expiry pending conversion còn cần policy.

Acceptance: 500k credit / 3m deposit => thiếu 2.5m, checkout 5.5m; >3m reject không write; 7-day Holding không giới hạn Main 6-month; khóa giá giữ nguyên; missing dates reject; false payment flag không bypass; replay không double allocation; expired nguồn không activate; old Main không thay đổi.

Working tree có nhiều thay đổi trước Phase 2 (residence/template/mobile cache...). Chỉ chỉnh tệp liên quan conversion và test/doc mới; không revert, commit hoặc push.
