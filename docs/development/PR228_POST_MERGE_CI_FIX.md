# CI sau merge PR #228

Ngày 07/12/2026. Phạm vi kỹ thuật: kiểm thử workflow mẫu hợp đồng theo
BF-03/04, UC-14/15, GBR-01/02/04 và NFR kiểm thử. Không đổi API, quyền,
điều kiện ký/thanh toán hay chính sách hợp đồng.

## Bằng chứng và giới hạn kết luận

- PR run [47798470120](https://github.com/nguyenhuy238/SEP490-G92-BHOME/actions/runs/47798470120)
  trên `186be41d` thành công. Develop run
  [47804277160](https://github.com/nguyenhuy238/SEP490-G92-BHOME/actions/runs/47804277160)
  trên `72d2252f` thất bại. Hai commit có cùng source tree.
- Lỗi đầu tiên là
  `Compact24OwnerSetupTests.TableTemplateWarningCanBePreviewedAndConfirmedButErrorsCannot`
  ở integration shard 3: tiến trình browser trả mã khác 0 sau khoảng 70 giây.
  Backend aggregate và quality gate phản ánh lỗi này; release bị chặn đúng thiết kế.
- Assertion cũ chỉ ghi đường dẫn log local. Artifact lại chỉ thu log của
  `TemplateOwnerBrowserRealApi`, không thu `.tools/template-repair/browser`.
  Vì vậy artifact cũ không đủ xác định browser timeout ở bước nào.
- Chạy lại nguyên test cũ local với PostgreSQL/LibreOffice/Chrome thật: **1 PASS**.
  Log ghi Vite re-optimize dependencies. Đây là rủi ro bất định của dev-server,
  chưa phải bằng chứng xác định nguyên nhân duy nhất của lượt CI cũ.

## Thay đổi và tiêu chí chấp nhận

| Yêu cầu                                                    | Thành phần                                                                                                                                   | Kiểm chứng                                                                                                     |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Không reload do dependency optimizer/HMR giữa các thao tác | `Test-ContractTemplateRepairBrowser.mjs` dùng build + preview, output riêng bằng mkdtemp, proxy API loopback như harness template hiện có    | Browser thật vẫn đăng nhập, đọc warning/vị trí nguồn và kiểm tra desktop/tablet; phát hiện pageerror/asset lỗi |
| Không mất chẩn đoán khi test lỗi                           | Script lưu stage/pathname/asset errors/navigation và ảnh; C# đưa stderr vào assertion; CI upload đúng các file ẩn được liệt kê               | Mô phỏng cổng preview đã bị chiếm phải exit khác 0 và lưu JSON lỗi khởi động                                   |
| Giữ các hàng rào nghiệp vụ                                 | Không đổi assertions API/PDF/hash, Staff 403, blocking validation, confirm conflict; không đổi inventory, skips, retries, timeouts hoặc gate | Chạy cả browser template repair và browser Owner qua API/DB/storage/converter thật                             |

Không upload fixture JSON chứa tài khoản tổng hợp, browser storage hoặc toàn bộ
thư mục `.tools`; `include-hidden-files` chỉ áp dụng các đường dẫn log/JSON/ảnh
được liệt kê rõ trong bước upload.

## Kiểm chứng

- ESLint script, Prettier script/workflow và `git diff --check`: **PASS**.
- Mô phỏng cổng preview bị chiếm: **PASS** (exit khác 0, giữ diagnostic).
- Bộ lọc hai browser integration `TableTemplateWarningCanBePreviewedAndConfirmedButErrorsCannot`
  và `TemplateOwnerBrowserRealApi`: **2 PASS, 0 FAIL, 0 SKIP** trên PostgreSQL tạm,
  MinIO, LibreOffice container và Chrome thật; cả hai JSON kết quả không có pageerror.
  Lượt mở rộng đầu có **1 PASS, 1 FAIL** do Windows gọi Python Store stub; thêm
  Python đã cài vào PATH của riêng tiến trình rồi chạy lại đạt kết quả trên.
- `node --check` và dotnet format trên file C# thay đổi: **PASS**.
- Kết quả browser tích hợp và CI Linux phải được đối chiếu trên commit bản sửa;
  các kết quả local trên không thay thế CI/CD sau merge.
