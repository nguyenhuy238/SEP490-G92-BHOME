# Audit lịch sử — BLOCKED

Chưa có DB/private storage mục tiêu được chỉ định và cấp quyền. Không chọn connection local/staging tự động. Inventory production/pre-Task2: **NOT AUDITED**, không suy ra an toàn từ fixture mới.

Khi được cấp quyền:

1. Dùng role DB read-only chạy `scripts/Audit-ContractTemplateInventory.sql`. Script chỉ SELECT trong transaction READ ONLY rồi ROLLBACK; không xuất identity/render_state. Kiểm tra schema thực tế trước khi chạy.
2. Người có quyền export original/normalized objects đúng key vào thư mục riêng; không tải vào AI, không xuất credentials. Giữ SHA256, size và assignment/binding count từ inventory. Nếu không có bản original riêng, dùng normalized path/hash làm original theo metadata hiện có.
3. Tạo manifest JSON với `versionId`, `kind`, `status`, `originalPath`, `originalSha256`, `normalizedPath`, `normalizedSha256`, `assignmentCount`, `bindingCount`. Path có thể tương đối với manifest. Không đưa dữ liệu cá nhân vào manifest.
4. Đặt `BHOME_TEMPLATE_INVENTORY_MANIFEST` và `BHOME_TEMPLATE_INVENTORY_OUTPUT` tới đường dẫn export/output. Chạy `dotnet test tests/backend/BHome.Infrastructure.UnitTests --configuration Release --filter FullyQualifiedName~TemplateSemanticInventoryTests`. Không đặt manifest thì test no-op, không tính là đã audit.
5. Đọc kết quả: SAFE WITHIN AUDITED SCOPE / CONFIRMED SEMANTIC MISMATCH / NEEDS MANUAL REVIEW / INTEGRITY ISSUE / NOT AUDITED. SAFE chỉ trong phạm vi nhãn/context hệ thống hiểu; không chứng nhận mọi văn bản pháp lý hoặc vùng không có nhãn. Xác minh thủ công candidate và đánh giá assignment/binding đang dùng.

Không archive, reassign, sửa hash, normalize ghi đè, regenerate hay đổi trạng thái hợp đồng. Quarantine/thay mẫu lịch sử cần đề xuất và phê duyệt riêng. Tải tài liệu lịch sử đã tạo vẫn theo quyền và hash hiện có; sinh tài liệu mới bị validator semantic chặn nếu sai.
