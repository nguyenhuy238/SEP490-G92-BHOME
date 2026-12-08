# Ghép develop và tích hợp template hợp đồng giữ chỗ — 06/12/2026

## Quyết định và phạm vi

Yêu cầu: chia commit các thay đổi trên `member/QHuy`, pull `develop`, ghép cấu hình/template hợp đồng chính thức với hợp đồng giữ chỗ, bổ sung tải template giữ chỗ và kiểm tra các cổng CI.

Nguồn ghép: `origin/develop` tại `f42c2421`; nền chung `c5f6dbee`. Hai nhánh cùng thay đổi chính sách giữ chỗ. Chủ dự án đã chọn trong phiên làm việc: **“Giữ chính sách và luồng giữ chỗ của nhánh hiện tại; nhận template và các phần tương thích từ develop.”** Quyết định này thay thế các kỳ vọng prototype Phase 2/2.1/3 từ develop khi chúng yêu cầu kỳ hạn thuê độc lập, cọc theo ngày không có tỷ lệ cấu hình, hạn thanh toán chỉ 12/24/48/72 giờ, chặn tạo ngoài môi trường test hoặc tự động tịch thu tiền khi hết hạn.

Giữ công thức `max(tiền thuê × tỷ lệ tối thiểu / 100, tiền thuê × số ngày × tỷ lệ theo ngày / 3000)`, làm tròn VND; giữ hạn thanh toán cấu hình, snapshot, ký, đối soát ngân hàng và điều kiện kích hoạt của nhánh hiện tại. Chuyển đổi kế thừa kỳ hạn và điều khoản đã chốt. Nếu client cũ gửi kỳ hạn khác hoặc ghi chú mới, API từ chối thay vì bỏ qua. Các giá trị mặc định không tham số của khóa idempotency giữ nguyên biểu diễn cũ.

Hết hạn giữ nguyên bằng chứng và số tiền: chỉ hủy Main chưa ký/chưa có nghĩa vụ thanh toán khi đủ điều kiện kiểm chứng; Main có chữ ký, lời mời hoặc tiền được giữ để Owner xử lý. Không bổ sung hoàn tiền/tịch thu tự động. Các bản ghi quyết định hết hạn lịch sử từ develop vẫn có đường đọc. Snapshot prototype có cấu trúc khác không được tự viết lại thành chính sách mới; dữ liệu không tương thích bị từ chối ở luồng tác động thay vì suy đoán công thức.

## Truy vết

- BF-03/BF-04, UC-14 và UC-15, GBR-01/02/04: Owner quản lý template, Staff chỉ chuẩn bị trong phạm vi được giao; snapshot và bằng chứng ký không bị cập nhật ngược.
- BF-06, GBR-10/18, DBR-02: chuyển khoản được xác minh ở backend, credit dùng một lần, retry không nhân đôi và không kích hoạt từ nguồn hết hạn.
- SRS có tại `docs/reports/BHome_Report-3_Software Requirement Specification.docx`; phần trích UC-14 đã đối chiếu mô tả tạo bản nháp từ template cấu hình. Báo cáo gốc không tự phê duyệt các công thức prototype; quyết định trực tiếp phía trên giải quyết xung đột lần ghép này.

## Thành phần và tiêu chí nghiệm thu

- `HoldingSettingsPage` có liên kết mở trực tiếp thư viện loại Holding. `ContractTemplatesPage` dùng query `type=Holding`, vẫn hỗ trợ Main và giữ nguyên quy trình tải lên → nhận diện → xem PDF → Owner xác nhận → gán theo cơ sở.
- Tái sử dụng `ContractTemplatesController`, `ContractTemplateManagementService`, `DynamicMainTemplateBinding` và resolver hiện hữu. Không thêm API, bảng hay thư viện mới.
- Giữ cải tiến nhận diện DOCX, cảnh báo/lỗi chặn, preview và lịch hạn thanh toán từ develop. Main tạo từ Holding cũng lấy lịch thanh toán theo cơ sở để template chính thức có dữ liệu đúng.
- Sửa mất chính sách khi thêm snapshot vào hợp đồng cũ; từ chối ghi đè chính sách đã chụp. Đồng bộ trạng thái ký của hợp đồng đã kết thúc trả trạng thái hiện tại, không ký lại.
- Development mở các switch Holding template tương tự Main; các môi trường triển khai giữ cấu hình riêng. Upload/xác nhận template không tự bật switch runtime. Không chạy migration hoặc thay đổi dữ liệu triển khai.
- Test âm: Staff/Tenant không sửa cấu hình; Staff không xem cơ sở khác; version stale và giá/cọc bị sửa bị từ chối; file sai định dạng/lỗi quyền tải lên không báo thành công; snapshot bị sửa bị từ chối; chuyển đổi/retry/rollback và tiền khi hết hạn giữ tính toàn vẹn.

## Kiểm chứng

Các lệnh được đối chiếu với `.github/workflows/ci.yml`. Môi trường: .NET SDK 8.0.427, Node 22.23.4, PostgreSQL 16 trong container riêng `bhome-holding-merge-ci`, MinIO/converter test hiện có. Không dùng database hay tài khoản triển khai.

| Kiểm tra đã thực hiện                                                                    | Kết quả                                                                                                                                                                                                                    |
| ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dotnet build src/backend/BHome.sln -c Release --no-restore`                             | PASS; 0 warning, 0 error                                                                                                                                                                                                   |
| Bốn bộ unit backend                                                                      | PASS: Application 1.004, Domain 118, Infrastructure 571, DigitalSigning 41; tổng 1.734                                                                                                                                     |
| Integration hợp đồng/template/thanh toán được chọn theo phạm vi                          | 94 ca duy nhất PASS, không skip; gồm 20 ca ghép, upload/version/preview/assignment/quyền, DOCX/PDF thật, SePay, advance rent, expiry và luồng kết hợp template Holding/Main                                                |
| Owner Web                                                                                | Lượt đầy đủ: 1.159 pass, 1 lỗi ghép tại `AdvanceRent.test.tsx`; sau sửa, cả 6 test của tệp này PASS. Tổng 1.160 ca duy nhất đã pass qua lượt đầy đủ và chạy lại. 9 test trang cấu hình/template cũng đã chạy riêng và PASS |
| Mobile                                                                                   | Lượt đầy đủ 2.163 PASS; chạy lại 442 test holding/contract/main-draft sau khi chốt shared client: PASS                                                                                                                     |
| Public Web                                                                               | 13 test unit và 19 test browser PASS                                                                                                                                                                                       |
| Browser Owner với API thật                                                               | PASS: tải/xác nhận/gán mẫu Main và Holding; liên kết từ cấu hình giữ chỗ mở đúng loại; screenshot desktop 1440px và mobile 390px đã xem trực tiếp                                                                          |
| Lint, Prettier, `dotnet format --verify-no-changes --no-restore`, typecheck Owner/Mobile | PASS                                                                                                                                                                                                                       |
| Build client-core, Owner Web, Public Web và `expo export --platform web --max-workers 2` | PASS                                                                                                                                                                                                                       |
| Build image theo Dockerfile CI cho API, Owner Web, Public Web                            | PASS; không push image                                                                                                                                                                                                     |
| Deployment trên Linux                                                                    | 119 test Python PASS; 7 test email preflight và 26 test Node PASS                                                                                                                                                          |
| Compose examples, cú pháp shell VPS và `Test-SePaySandboxScripts.ps1`                    | PASS                                                                                                                                                                                                                       |

Lượt mở rộng đầu có lỗi cleanup database tạm do pool kết nối lại khi `DROP ... FORCE`, và browser thiếu Python trong PATH. Fixture nay đóng nhận kết nối vào đúng database tạm đã kiểm tra tên trước khi xóa; các ca lỗi đã chạy lại và PASS. Test browser dùng Python local và Chromium được Playwright quản lý. Một lượt Mobile/public browser chạy đồng thời build image bị timeout do tải máy; chạy lại sau build với số worker giới hạn đã PASS, không tăng timeout hay bỏ assertion.

Rà ghép bổ sung ba ca Owner/Staff/Tenant để bảo đảm dữ liệu quyết định tài chính lịch sử bị che với Staff. Các snapshot và khoản tiền cũ không bị sửa để làm test pass. Những test prototype có kỳ vọng trái quyết định phía trên được chuyển sang kiểm tra chính sách đã chọn, vẫn kiểm tra giao dịch/rollback/idempotency và các trường hợp bị từ chối.

Log/TRX local nằm dưới `.tools/holding-integration-ci/` và `.tools/holding-ci-*`. Tổng 94 integration được khử trùng tên test từ `holding-merge-regressions.trx`, `contracts-template-payment.trx`, `template-browser-combined-retest.trx`, lấy kết quả chạy lại cho các ca từng lỗi. Log cũ được giữ để phân biệt lỗi ban đầu với kết quả chốt. Browser evidence nằm tại `artifacts/phase6/browser-result.json` và `artifacts/phase6/screenshots/00-holding-*.png`; dữ liệu đều tổng hợp.

**Giới hạn:** chưa chạy toàn bộ integration inventory hoặc GitHub Actions trên revision này vì chưa push. Không tuyên bố toàn bộ pipeline từ xa đã xanh, không đo coverage/hiệu năng, không chạy release/deploy hoặc migration trên môi trường triển khai. Các image/API và test trong tài liệu là kết quả local, không phải bằng chứng deploy thành công.
