# Phase 2.1 Holding expiry và cancellation

Nguồn: quyết định người dùng Phase2.1 ngày 04/12/2026; UC-14/15, GBR-03/10/18, JOB-05. Quyết định này áp riêng hết hạn không hoàn thành tenancy; không thay OwnerCannotProvideRoom refund.

Persisted state: tái sử dụng ContractSettlementReview trong JSON settlement hiện có. Snapshot versioned ghi holding forfeiture, credit kết thúc, verified deposit/rent đóng thêm cần Owner đối soát và source allocation/payment IDs; không xóa/rewrite allocation. Không thêm bảng/migration. Hợp đồng/tài liệu/hash giữ nguyên; chỉ lifecycle và invitation/session thay đổi. Khoản đóng thêm chỉ PendingManualReview, không giả làm completed refund.

Thứ tự: (1) inspect code và giữ working tree; (2) expiry trong lock ledger→Location→Room, re-read và cancel Main chưa active, revoke invitations, append disposition/audit; (3) chặn ngày impossible/preparation/conversion, signing/payment late; (4) DTO/UI hiện có và notifications; (5) native A–D/status/repeat/race/rollback/late callbacks, unit + Web/Mobile + typecheck; (6) report các giới hạn refund thủ công và readiness.
