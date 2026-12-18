# CI #577: test trình duyệt không ổn định sau merge

## Phạm vi và bằng chứng

Yêu cầu: giải thích vì sao PR #249 xanh nhưng push vào `develop` đỏ và sửa nguyên nhân có thể kiểm soát trong test harness. Liên quan quality gate/kiểm thử hệ thống trong AGENTS.md §9–10; test hiện hữu kiểm tra hướng dẫn thiếu dữ liệu lịch thanh toán khi chuẩn bị hợp đồng (BF-03/04, UC-16). Không thay đổi chính sách hợp đồng, API hoặc dữ liệu nghiệp vụ.

- [PR run #576](https://github.com/nguyenhuy238/SEP490-G92-BHOME/actions/runs/50063810133): commit `5b19f720d2c890c970a177bbca65ce8959dc86ad`.
- [Develop run #577](https://github.com/nguyenhuy238/SEP490-G92-BHOME/actions/runs/50064616274): commit `3484bb1667c5d111dfd7bd34b40acd063251de8d`.
- Hai commit có cùng Git tree `b3dafdfbbe091e8554b53b149e96ebf6687d4162`; artifact `shard-plan.json` của shard 1 cũng giống nhau.
- Trong TRX của PR, `Task5OwnerRepairedWorkflowTests.MissingCalendarGuidanceUsesActualOwnerWeb` Passed trong 16,89 giây. Trong TRX của develop, test này timeout 60 giây khi tìm `#login-identifier` tại `Test-Task5RuntimeGuidance.mjs:39`. Shard 1 có 353 Passed, 1 Failed, 2 test Gmail opt-in không chạy.
- Log lỗi có `[vite] [optimizer] bundling dependencies...` ngay trước timeout. Test dùng dev server với dependency optimization/HMR; các test hợp đồng khác đã dùng build/preview riêng để tránh trang bị reload khi kiểm tra. Artifact cũ không giữ diagnostic của test này, nên không đủ bằng chứng để xác định chính xác lỗi JavaScript/network hay chuỗi reload xảy ra trên runner.

Kết luận: đây là khác biệt giữa hai lần thực thi cùng mã nguồn, không có thay đổi code do merge. `backend` và `ci-quality-gate` thất bại theo shard 1.

## Sửa và tiêu chí nghiệm thu

- `scripts/Test-Task5RuntimeGuidance.mjs`: dùng Vite build/preview với thư mục build tạm riêng, proxy `/api` tới API fixture loopback, đóng server và xóa bundle sau test. Giữ các kiểm tra đăng nhập thật, lỗi 409 `contract_template_placeholder_data_required`, ngày bắt đầu/kết thúc được giữ nguyên, nút lưu còn dùng được và layout tablet.
- Thu thập stage, pathname, lỗi JavaScript và lỗi tải JS/CSS; lỗi tải asset cũng làm test thất bại.
- `.github/workflows/ci.yml`: chuyển đầu ra financial acceptance vào thư mục artifact của từng shard, gồm `browser/missing-calendar-ui/browser.log`, `api-evidence.json` và screenshot. Không thêm retry, bỏ test hoặc nới timeout.

## Kiểm chứng

Thực thi trên Windows, .NET SDK 8.0.427, Node 22.23.4, Edge headless và Docker. Checkout kiểm thử riêng ở commit develop `3484bb16`, áp dụng đúng hai file sửa của bản vá.

- `npm ci --no-fund --no-audit`: thành công.
- `dotnet build tests/backend/BHome.IntegrationTests/BHome.IntegrationTests.csproj -c Release`: thành công, 0 warning, 0 error.
- `dotnet test ... -c Release --no-build --settings tests/backend/ci.runsettings --filter FullyQualifiedName~Task5OwnerRepairedWorkflowTests`: **5 Passed, 0 Failed, 0 Skipped**. Có PostgreSQL dùng riêng cho test và trình chuyển PDF Docker thật. Các trường ngày được bảo toàn; API trả lỗi 409 đúng mã; không có lỗi JavaScript hoặc tải asset.
- Chạy đồng thời `FinancialClauseFinalAcceptanceTests.OwnerWebUsesRealApiForSharedMain`: **1 Passed, 0 Failed, 0 Skipped**, kiểm chứng hai browser harness có bundle riêng cùng hoạt động.
- `python -m unittest discover -s tests/deployment -p test_backend_ci_shards.py -v`: **7 Passed**.
- `python -m unittest discover -s tests/deployment -p test_ci_measurements.py -v`: **4 Passed**.
- `node --test tests/deployment/ci-backend-test-boundary.test.cjs`: **1 Passed**.
- ESLint cho script thay đổi, Prettier cho các file thay đổi và `git diff --check`: thành công.

Bằng chứng cục bộ (không commit): `.tools/ci-577-investigation/`, gồm TRX gốc của hai run, `build.log`, `regression/task5-regression.trx`, `concurrent-financial/financial-browser.trx` và browser evidence. Chưa chạy toàn bộ pipeline Linux/GitHub với bản vá; chưa push hoặc merge.

## Chạy lại GitHub theo yêu cầu người dùng

Ngày 17/12/2026, đã yêu cầu GitHub chạy lại các job thất bại của run #577 trên đúng commit `3484bb16`. Đây là chạy lại mã đã có trên develop; bản vá local ở trên chưa được push.

- `backend-integration (1)`: Success; TRX có **354 Passed, 0 Failed**, 2 test Gmail opt-in không chạy. `MissingCalendarGuidanceUsesActualOwnerWeb` Passed trong 18,46 giây.
- `backend`, `ci-quality-gate`: Success.
- `release / build-api`, `release / build-owner`, `release / build-public`, `release / images`: Success.
- `release / staging`: Success, gồm bước xác minh manifest và triển khai đúng image digest của run.
- Trạng thái tổng thể run `50064616274`: **completed / success**, xác nhận lúc 21:47 ngày 17/12/2026 (Asia/Ho_Chi_Minh).

TRX của lần chạy lại được lưu tại `.tools/ci-577-investigation/rerun-shard1/trx/integration-1.trx`; GitHub artifact `backend-part-integration-1` có ID `17126049155`. Việc chạy lại thành công cùng commit củng cố kết luận test không ổn định; không đồng nghĩa bản vá local đã được đưa lên develop.
