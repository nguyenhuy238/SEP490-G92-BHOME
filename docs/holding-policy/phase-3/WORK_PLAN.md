# Phase 3 — Backend Dynamic Holding Policy

Ngày 04/12/2026, nhánh `member/Long`. Nguồn: yêu cầu Phase 3 người dùng đã phê duyệt trong phiên, BF-03/04, UC-14/15, GBR-01/03/04/10/18, DBR-02, JOB-05; các báo cáo Phase 1, 2, 2.1 đã được đọc. Yêu cầu mới hoãn Manual Refund Completion sang backlog; không thay đổi disposition tài chính Phase 2.1.

Traceability: Owner-wide policy → DTO/settings service/JSONB repository → permission, optimistic concurrency, raw version history tests. Công thức MAX → `HoldingPolicyRules` dùng chung preparation và kiểm tra Draft → unit A/B và native quote/tampering/stale version. Snapshot → `HoldingPriceSnapshot`/`ContractChargeSnapshot`/document hash → immutability, roundtrip, conversion regression. Production boundary → unconditional dynamic Draft rejection → unit/native xác nhận không tạo Contract hoặc đổi Room.

Thay đổi JSONB là additive: policy schema 1 legacy, 2 dynamic; không migration/backfill. Chỉ request đủ ba thông số mới là hành động chuyển sang dynamic. Terms-only giữ nguyên policy đã lưu. Contract snapshot mới được chuẩn bị bằng optional nested policy trong agreed-price JSON; legacy serialization bỏ qua null nên giữ hash cũ.

Các bước: kiểm tra working tree và dependencies; mở rộng policy/rules/quote/snapshot; chặn dynamic creation trước persist; cập nhật shared types và compatibility UI; unit/native PostgreSQL disposable + Web/Mobile checks; báo cáo readiness Phase 3.1. Không bật dynamic production, triển khai Phase 3.1, commit hoặc push.
