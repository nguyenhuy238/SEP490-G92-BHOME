# CI #557: ổn định kiểm tra khôi phục billing worker

Truy vết: yêu cầu sửa CI sau PR #243 → BF-05, JOB-09, GBR-18 và
quy tắc kiểm thử độc lập tại AGENTS.md §10 →
`PaymentLedgerTests.ExistingPostgresWorkerRecoversExpiredQueueAndBusinessLeasesWithoutDuplicateTasks`
trong `BillingWorkerRecoveryTests.cs`.

## Bằng chứng và nguyên nhân

- [PR CI #556](https://github.com/nguyenhuy238/SEP490-G92-BHOME/actions/runs/49119325210):
  shard 1 có 411 test pass, 2 test opt-in không chạy; test khôi phục pass.
- [Develop CI #557, attempt 1](https://github.com/nguyenhuy238/SEP490-G92-BHOME/actions/runs/49121086445/attempts/1):
  shard 1 có 410 test pass, 1 fail, 2 test opt-in không chạy. Test khôi phục
  đọc execution `Processing`, trong khi mong đợi `Completed` tại dòng 48.
- Tree của merge commit `74923d3b1be0173caf781928dbf50c31a097b756` giống hệt
  tree của đầu PR `2df16e5c5e07bc47f79a201824f355870ffc7045`.
  Không có khác biệt source do merge ở lần này.
- Test bật `BillingAutomationRuntime(true, true)` để sử dụng billing handler,
  rồi gọi trực tiếp `PostgresJobWorker.ProcessOneAsync`. Cấu hình này cũng bật
  hosted `BillingAutomationWorker`, có vòng lặp lập lịch và xử lý queue riêng.
  Worker nền có thể chạy execution thêm lần nữa trong lúc test đọc trạng thái.
  Đây là tranh chấp thời điểm trong test, không phải bằng chứng lỗi biên dịch
  hoặc xung đột merge. `backend` và `ci-quality-gate` thất bại theo shard 1;
  release chưa được chạy ở attempt 1.

## Thay đổi và nghiệm thu

- Chỉ bỏ đăng ký hosted `BillingAutomationWorker` trong child host của test
  khôi phục. Vẫn dùng worker, handler, PostgreSQL, queue và engine thật.
- Kiểm tra host không có consumer billing nền; giữ các assertion về queue,
  quyền Tenant, dữ liệu payload, số lần retry, job lạ không bị claim và task
  không trùng khi hai lệnh run-now chạy đồng thời.
- Yêu cầu đúng hai attempt trước bước run-now: `LeaseExpired` ở sequence 1
  và `Completed` ở sequence 2.
- Không thay đổi runtime ứng dụng, API, lịch billing, quyền hay bộ lọc CI.

## Xác minh

- Build Release integration project: pass, 0 warning, 0 error.
- Test khôi phục sau sửa: 5/5 lần chạy độc lập pass, không skip.
- Toàn bộ nhóm `PaymentLedgerTests`: 81/81 pass, không skip, chạy với
  `tests/backend/ci.runsettings` trên PostgreSQL disposable. Báo cáo local:
  `.tools/ci557/results/payment-ledger-fixed.trx` và `recovery-fixed-1..5.trx`.
- `dotnet format whitespace --verify-no-changes` cho file sửa: pass.
- `git diff --check`: pass.
- Đã yêu cầu rerun các job lỗi của CI #557 trên commit develop gốc;
  kết quả đang được theo dõi. Rerun này chưa chứa bản sửa test ở nhánh cá nhân.
