# Dọn workspace và Docker ngày 06/12/2026

Phạm vi: dọn tài nguyên phát sinh có thể tạo lại theo yêu cầu người dùng, giữ context và tài nguyên phát triển. Không đổi nghiệp vụ, API, phân quyền, schema hoặc cấu hình; BF/UC/GBR không áp dụng cho thay đổi này. Không commit/push.

## Kết quả đo

| Workspace |               Dung lượng |
| --------- | -----------------------: |
| Trước     |                48,36 GiB |
| Sau       |                29,31 GiB |
| Giảm      | 19,05 GiB (khoảng 39,4%) |

Số liệu là tổng kích thước tệp, không đi theo symlink/junction. Thời điểm kiểm kê cuối: 10:15 ngày 06/12/2026, Asia/Ho_Chi_Minh; tài liệu này được thêm sau kiểm kê. Số block thực tế trên ổ đĩa có thể khác.

Nguyên nhân chính: output .NET sao chép các thư viện native OCR/PDF nhiều lần vào API, công cụ và test; output build theo tác vụ; cache kiểm thử và log SQL lớn. `.gitignore` không tự xóa các tệp phát sinh. Phần dung lượng giữ lại gồm model/dataset OCR, PyTorch/CUDA, SDK và tài nguyên phát triển.

## Đã dọn và đã giữ

- Dọn 45 mục output/cache, khoảng 17,99 GiB: `bin`/`obj` của các project .NET, output CLI tại `.tools/database-check` và `.tools/commit-unit`, `dist` của ba frontend, cache Vitest/Vite.
- Giữ riêng fixture `tests/backend/BHome.IntegrationTests/bin/Release/net8.0/Fixtures/contract-template-preflight.sql` tại đường dẫn cũ; phần còn lại của output này đã dọn.
- Nén 6 log lớn từ 1.268.364.807 byte xuống 119.786.090 byte. Giải nén và đối chiếu SHA-256 khớp trước khi xóa từng log gốc. Lịch sử đọc tại tên log cũ thêm `.gz`.
- Giữ toàn bộ mã nguồn, migrations, tests, Git, lockfile, thay đổi chưa commit, tài liệu yêu cầu/thiết kế/triển khai, báo cáo kiểm thử, patch, ảnh minh chứng, script và dữ liệu demo.
- Giữ `.tools/local-database-20261116/DEMO_ACCOUNTS.txt`, tệp môi trường, chứng chỉ, cấu hình, backup, dữ liệu PostgreSQL/MinIO, SDK .NET/Node/Android/JDK, môi trường Python/PyTorch/CUDA, model/dataset và kết quả huấn luyện OCR.
- Giữ bộ thư viện JavaScript đang dùng; không xóa toàn bộ `.tools`, `.tmp` hoặc `.artifacts`.

## Docker

Docker Desktop ban đầu tắt; đã khởi động để kiểm tra và dọn, sau đó tắt lại. Giữ container phát triển/demo cùng cấu hình restart.

| Chỉ số từ `docker system df` |                  Trước |                   Sau |
| ---------------------------- | ---------------------: | --------------------: |
| Build cache                  |      22,6 GB / 169 mục |                   0 B |
| Images                       |   7,126 GB / 16 images |   2,191 GB / 7 images |
| Containers                   |                     12 |                     7 |
| Volumes                      | 5,659 GB / 104 volumes | 5,134 GB / 99 volumes |

Đã xóa 9 image thuộc các đợt CI/review BHOME và 5 container PostgreSQL kiểm thử đã dừng, được nhận diện bằng nhãn `io.bhome.task=pa1-ci`; xóa kèm đúng 5 anonymous volume của chúng. Không prune hàng loạt volume. Cả 5 named volume của môi trường phát triển/demo và các volume chưa đủ bằng chứng là dữ liệu bỏ được đều giữ lại. Đối chiếu danh sách volume không phát hiện mất volume ngoài danh sách CI đã duyệt. Số liệu Docker có lớp dữ liệu dùng chung; không cộng các dòng để tuyên bố dung lượng vật lý đã giải phóng.

Đã thực hiện `fstrim` trên filesystem dữ liệu Docker; công cụ báo 33,6 GiB được trim. Tệp `docker_data.vhdx` không ở dạng sparse và vẫn khoảng 47,16 GiB sau khi tắt Docker, nên dung lượng đĩa ảo chưa thu nhỏ tương ứng trên Windows. Không xóa/reset đĩa ảo hay dữ liệu Docker để thu hồi chỗ trống.

## Kiểm tra thực chạy

- SHA-256: 34.335 tệp được bảo vệ không thay đổi, gồm mã nguồn Git theo dõi, tệp chưa commit và các tệp context/cấu hình được chọn. Không có tệp mất ngoài danh sách dọn hoặc log đã nén; quét không báo lỗi.
- Trạng thái Git trước/sau dọn giống nhau. Tài liệu hiện tại là tệp mới duy nhất được thêm ngoài thư mục bằng chứng.
- Lint toàn repository: **PASS**, Node 22.23.4, `node node_modules/eslint/bin/eslint.js . --max-warnings 0`.
- Typecheck Mobile: **PASS**, Node 22.23.4 và TypeScript 6.0.3 trong workspace Mobile, `tsc --noEmit -p src/mobile/tsconfig.json`. Kiểm tra bổ sung bằng TypeScript 5.9.3 ở root cũng qua.
- Resolve React/TypeScript/Vite từ cả ba frontend: **PASS**, 9/9 kiểm tra.
- SHA-256 dữ liệu giải nén của 6 log: **PASS**.
- Build .NET, unit/integration/E2E và chạy ứng dụng: **NOT RUN**. Không thay đổi logic sản phẩm; lần build/chạy kế tiếp sẽ tạo lại output và có thể lâu hơn.

Lần chạy script dọn đầu tiên bị execution policy của PowerShell chặn; đã chạy lại bằng tùy chọn process-local giống các script phát triển của repository. Một lượt tiền kiểm sau đó chặn output chứa bản sao `appsettings`; đã sửa phân loại để bảo vệ cấu hình nguồn và chạy lại thành công. Không thay đổi execution policy toàn máy.

Bộ duyệt tự động từ chối xóa hai tệp kiểm kê tạm do tác vụ tạo dưới Windows Temp, với lý do `blocked by policy`; khoảng 80 MiB vẫn giữ tại đó. Bản kiểm kê trước/sau đã được lưu nén trong thư mục bằng chứng của dự án.

## Bằng chứng và hạn chế phình lại

Bằng chứng local nằm tại `.tools/storage-cleanup-20261206/`: kiểm kê nén, kế hoạch dọn, mã băm, kết quả nén log, đối chiếu Git/volume, kết quả lint/typecheck và `final-verification.json`. Các script tại đây ghi lại lần dọn này; không phải lệnh dọn định kỳ để chạy lại tùy ý khi workspace đã thay đổi.

Dùng lại output build thích hợp giữa các lần kiểm tra; giữ báo cáo và fixture tách khỏi binary. Dọn output của những đợt CI/review đã chốt, tránh giữ mỗi tác vụ một bộ runtime đầy đủ. Không dùng `git clean -fdx` hoặc xóa hàng loạt thư mục context/dữ liệu.
