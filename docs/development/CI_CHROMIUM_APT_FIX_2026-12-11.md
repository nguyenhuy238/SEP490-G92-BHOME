# CI #539/#540 — cài Chromium trên Ubuntu 24.04

Phạm vi: yêu cầu người dùng kiểm tra hai run CI và chạy lại phần lỗi; NFR chất lượng kiểm thử trong `AGENTS.md`. Nguồn kiểm tra là workflow hiện hành, log GitHub Actions và installer của phiên bản `playwright-core` trong lockfile. Không thay đổi BF/UC/GBR, API, quyền, schema, inventory test hoặc điều kiện release.

## Nguyên nhân và thay đổi

Run [#540](https://github.com/nguyenhuy238/SEP490-G92-BHOME/actions/runs/48800044182), attempt 1: `backend-integration (3)` lỗi tại `Install Chromium for the contract template browser regression`. `apt-get update` nhận `403 Forbidden` từ `packages.microsoft.com/ubuntu/24.04/prod`, kết thúc với exit 100. Test shard 3 chưa chạy; các gate backend thiếu TRX và thất bại theo. Đây không phải bằng chứng test nghiệp vụ thất bại.

`scripts/Install-CiChromium.sh` dùng cấu hình APT tạm chỉ đọc `/etc/apt/sources.list.d/ubuntu.sources` đã có trên runner Ubuntu 24.04. Giữ kiểm tra chữ ký và yêu cầu mọi lỗi cập nhật kho Ubuntu phải làm bước cài đặt thất bại. Cài OS dependencies dưới root, sau đó tải Chromium bằng user runner để test tìm thấy đúng cache. Không sửa/xóa source của runner; cấu hình tạm được dọn cả khi có lỗi.

Hai bước cài Chromium của integration và Public Web dùng chung script. Không thêm thư viện, cache browser, retry test, skip hoặc `continue-on-error`.

## Kiểm chứng local

- `test_ci_chromium.py`: 5 PASS, thực thi Bash với shim cho `sudo`/Node; kiểm tra phạm vi APT, user tải browser, thiếu nguồn Ubuntu, truyền exit code và dọn cấu hình tạm. Đây không phải cài APT thật trên Linux.
- `node --test tests/deployment/*.test.cjs`: 26 PASS.
- Bash syntax, Prettier workflow và `git diff --check`: PASS.
- Python deployment toàn bộ trên Windows: 106 ca được báo cáo, 2 lỗi import do thiếu module Linux `fcntl`, 14 SKIP. Không coi lượt này là PASS toàn bộ.

## Theo dõi GitHub Actions

Run [#539](https://github.com/nguyenhuy238/SEP490-G92-BHOME/actions/runs/48799983613) ban đầu đã qua shard 1/2/3; shard 4 vẫn đang chạy khi điều tra. Run #540 đã được yêu cầu chạy lại **chỉ các job lỗi và các job phụ thuộc** bằng endpoint `rerun-failed-jobs`.

Run #540, attempt 2: **SUCCESS**, gồm shard 3, backend evidence/gate, release images và triển khai Staging. Run #539 kéo dài bất thường ở shard 4 so với lần thành công trước; đã hủy lần chạy kéo dài rồi yêu cầu endpoint rerun riêng job shard 4 và các job phụ thuộc. Các job thành công trước đó được giữ lại. Log lần bị hủy không ghi nhận test FAIL trước thông báo cancellation; chưa xác định nguyên nhân nội bộ của việc chạy kéo dài.

Run #539, attempt 2: **SUCCESS**. Shard 4, backend, image aggregate và `ci-quality-gate` đều đã thành công; gate cuối hoàn tất lúc 21:55:21 ngày 11/12/2026 (Asia/Ho_Chi_Minh).

GitHub rerun dùng SHA/workflow gốc, vì vậy không được coi kết quả rerun là bằng chứng bản sửa installer mới đã chạy trên runner. Cả hai workflow gốc đã được xác nhận `completed/success` bằng GitHub API. Bản sửa phòng tái diễn, test và ghi chú này được chuẩn bị trên `member/QHuy`; tại thời điểm xác nhận hai run gốc, chưa có lượt CI Linux chạy installer mới. Không merge hoặc push vào `develop`/`main`.
