# PA1 — Thanh toán trước nhiều kỳ tiền thuê

Nguồn quyết định: yêu cầu PA1 đã xác nhận ngày 03/12/2026, PA1-BR01–25;
liên quan BF-03/04 (UC-14–19, GBR-04), BF-05 (UC-21, DBR-06/07,
JOB-10), BF-06 (UC-22–25, GBR-10/18), phân quyền GBR-01/02.
PA1 là thay đổi nghiệp vụ được giao trực tiếp; các nội dung ngoài phạm vi
PA1 giữ nguyên theo SRS và luồng hiện có.

Quyết định bổ sung ngày 03/12/2026: giữ MAIN chờ Owner xử lý thủ công khi đã
nhận tiền nhưng không thể kích hoạt hoặc cần hủy. **Trường hợp nghiệm thu 12
chưa hoàn thiện trong bản PA1 này.** Không bổ sung chính sách hủy/hoàn tiền mới
hoặc tự động hoàn tiền; không coi phạm vi này là đã đạt đủ 40/40 trường hợp.

| Yêu cầu                                                                                                    | Thành phần                                                               | Kiểm tra hồi quy                                                                 |
| ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| Đăng ký MAIN trước ký, mặc định một kỳ, giới hạn ngày kết thúc; nội dung xác nhận bất biến (BR01–05/20–22) | `MainDraftService`, `ContractService`, `AdvanceRentPlan`, batch/snapshot | Khoảng kỳ, ngày đầu/cuối lẻ, số kỳ/số tiền sai; từ chối đợt trùng                |
| Bắt buộc và tự nguyện tách biệt; chốt kỳ đủ tiền và đóng checkout (BR06–08/18)                             | `MainInitialPayments`, `MainInitialPaymentLedger`, `AdvanceRentPayments` | Đủ bắt buộc, thiếu bắt buộc, đủ một phần kỳ, tiền thừa, callback lặp/đến muộn    |
| Đúng kỳ thuê thực tế, chỉ trả tiền thuê, giữ nguyên dòng hóa đơn (BR09–11/24)                              | `AdvanceRentUsage`, truy vấn số dư hóa đơn                               | Khác tháng hóa đơn/kỳ thuê; phí dịch vụ còn phải trả; chạy lại và điều chỉnh     |
| Cùng đợt thuê, không chuyển phòng/số dư; hoàn theo nguồn (BR12–17/19/23/25)                                | Thành viên đợt thuê, lifecycle, settlement/refund/finance                | Người nguồn rời phòng, người khác còn ở; kết thúc cả phòng; không kế thừa đợt cũ |

`AdvanceRentPlanTests` kiểm tra quy tắc kỳ và phân bổ tiền nguyên kỳ.
`AdvanceRentPaymentTests` dùng HTTP callback SePay có chữ ký tổng hợp trên
PostgreSQL disposable, kiểm tra đóng checkout, idempotency, điều kiện thanh toán
bắt buộc, phạm vi Tenant và ẩn giao dịch nguồn khỏi Tenant.
Các test này bổ sung các suite MAIN, hóa đơn, quyết toán, hoàn tiền và Test/Live
hiện có; danh sách trên là phạm vi cần kiểm chứng, không phải tuyên bố tất cả đã PASS.

## API và tương thích

### Trình bày phần thanh toán trong hợp đồng (12/12/2026)

Yêu cầu hiển thị của người dùng → PA1-BR01–05/20–22, BF-03/04,
UC-14–19, GBR-04 → `MainDraftRenderer`, `ContractTermsPresentation` →
`ContractAdvanceRentPresentationTests`.
DOCX và PDF chuyển đổi từ DOCX trình bày lịch thuê bằng bảng kỳ/ngày/số tiền,
tách bảng khoản bắt buộc, trả trước tự nguyện và tổng thanh toán; số tiền có
dấu chấm phân cách hàng nghìn. Các điều khoản trước/sau được giữ nguyên nội dung.
Chỉ nhận dạng điều khoản hoàn chỉnh do `AdvanceRentPlan.Terms` sinh ra;
không diễn giải lại điều khoản tự nhập hoặc lịch thiếu kỳ. Không đổi snapshot,
giá trị thanh toán, quy tắc kích hoạt hay tài liệu đã ký.
Renderer tăng phiên bản từ 5 lên 6 để bản nháp đi qua kiểm tra phiên bản hiện có.
Test bao phủ lịch một/nhiều kỳ, căn phải số tiền, giữ nguyên điều khoản và
render lặp không thay đổi kết quả.

Input tạo MAIN, MAIN onboarding draft và `holding-conversion` bổ sung
`rentPaymentPeriods`, mặc định `1`. Preparation nhận thêm `endDate`,
`rentPaymentPeriods`, `contractId`; backend kiểm tra phạm vi và dùng giá đã ký
khi chuẩn bị chuyển Holding. Summary `advanceRent` trả các kỳ đăng ký/đã đóng,
khoản bắt buộc/tự nguyện, tiền đã nhận/chưa sử dụng và trạng thái; giao dịch
nguồn cùng lịch sử phân bổ chỉ trả cho Owner. Invoice payment trả thêm
`prepaidRentAmount` dạng chuỗi VNĐ. Không thay đổi endpoint thanh toán hiện có.

Preparation có thể trả `roomPaidPeriods` riêng với ngày, tiền thuê và trạng thái
các kỳ đã thanh toán của phòng trong cùng đợt thuê và chế độ Test/Live. Danh sách
này không chứa mã người trả, hợp đồng hoặc giao dịch nguồn; không thay thế kế
hoạch mới đang đề nghị. Trường được bỏ khỏi JSON khi không có kỳ đã trả phù hợp.

Mã băm bản nháp và fingerprint chống gửi trùng bỏ trường số kỳ khi giá trị
là `1`, giữ tương thích dữ liệu trước PA1; số kỳ lớn hơn `1` được ràng buộc
vào snapshot. Luồng legacy một kỳ không truy vấn các bảng PA1.

Điều chỉnh giảm hóa đơn sau khi nguồn đã `SETTLED` trả
`409 settled_advance_rent_adjustment_requires_review` để Owner kiểm tra thủ công;
không tự khôi phục tiền đã quyết toán/hoàn. Điều chỉnh nguồn đã dùng hết gây
chồng lấn với đợt mới cũng trả `409 advance_rent_period_overlap_requires_review`.

Sau khi chấp nhận kết thúc cả phòng, nguồn PA1 đã `SETTLED` nhưng MAIN cuối vẫn
Active trong lúc chờ hoàn tiền thì đăng ký mới bị chặn để Owner kiểm tra. Checkout
dùng chung đã tạo cho MAIN chưa từng kích hoạt trả
`409 shared_initial_payment_requires_review`, kể cả sau khi MAIN cũ Terminated;
không hồi sinh checkout hoặc kế thừa cọc/thành viên đợt cũ. MAIN đã kích hoạt vẫn
đọc được lịch sử của mình. Không thay đổi xử lý RENT cũ đã dùng trong cùng tháng
khi tạo đợt mới.

## Database và nâng cấp local

Migration: `20261203000100_AdvanceRentPayment`.

### Đồng bộ với cấu hình mẫu hợp đồng trên develop

Tích hợp `origin/develop` tại `e4e70e3d` vào `member/QHuy`, giữ bảy commit PA1
có sẵn tại `0b99c04e`. Nhánh backup trước tích hợp:
`backup/QHuy-before-contract-template-sync-20261203`.
Truy vết: PA1-BR01–25, BF-03/04/06, UC-14–19/22–25,
GBR-01/02/04/10/18; đối chiếu các tài liệu Dynamic Main Phase 4,
Holding Phase 5 và Owner UI Phase 6. Không bổ sung quyết định tài chính mới.

Service giữ cả `IAdvanceRentPayments` và `IDynamicContractTemplateBinding`.
Đăng ký PA1 tiếp tục tổng hợp lịch thuê vào `Contract.Terms` trước khi mẫu động
chụp dữ liệu; thay số kỳ trong Draft phải cập nhật lịch, giữ nguyên phiên bản mẫu
đã chốt, và release phải gắn batch vào snapshot cuối cùng của tài liệu đã review.
Regression PDF thật kiểm tra một kỳ, ba kỳ đổi thành bốn kỳ, không lặp lịch cũ,
mẫu custom không đổi sau khi Location chọn phiên bản khác và canonical PDF
giữ nguyên bytes của tài liệu Owner đã review. Các test thanh toán, quyết toán,
hoàn tiền, phân quyền và idempotency PA1 tiếp tục được giữ.

Chuỗi migration sau Work Order hiện là:
`20261201000100_ContractTemplateManagement` →
`20261202000100_MainTemplateBindings` →
`20261203000100_AdvanceRentPayment`. Giữ nguyên ID và SQL của các migration này.
Test nâng cấp được đồng bộ theo chuỗi đầy đủ, không thay bằng history giả.
Công cụ nâng cấp Work Order chỉ áp đúng migration Work Order; database đã có hai
migration template nhưng chưa có PA1 phải báo `RUNTIME_MIGRATION_REQUIRED`,
giữ nguyên history và không tự áp migration tài chính.

Trước triển khai PA1 lên môi trường đã hoạt động cần review/backup và duyệt riêng
`AdvanceRentPayment`; checksum của public schema thay đổi có chủ đích nên release
guard phải chặn cho tới khi schema/baseline triển khai đã được nâng cấp theo quy
trình operator. Lần đồng bộ Git này không nâng database local dùng chung,
Neon/Staging/Production, không thay flags mẫu động, không push hoặc merge remote.

Kiểm chứng sau đồng bộ ngày 03/12/2026:

- `dotnet build src/backend/BHome.sln -c Release --no-restore`: PASS, 0 warning/error.
- Toàn bộ unit test Application/Infrastructure/Domain với Release `--no-build`:
  PASS lần lượt 887/546/118, không skip; TRX trong `.tools/qhuy-merge-unit/`.
- PostgreSQL disposable qua `scripts/Test-Compact24Isolated.ps1`: nhóm PA1,
  migration/Work Order, Main Draft và template PDF có 48 case. Lượt đầu 47 PASS,
  1 FAIL do test mới nhầm tổng tiền với tiền thuê của bốn kỳ. Với tiền thuê/cọc
  3.100.000 VNĐ, tổng đúng là 15.500.000 VNĐ. Đã sửa assertion, không đổi phép
  tính nghiệp vụ, và chạy lại cả hai case PDF: 2 PASS, không skip.
- Nhóm HTTP mẫu, metadata API, Holding → Main, ký/thanh toán/kích hoạt và hủy
  Holding động: PASS thêm 9 case, không skip. Log/TRX trong
  `.tools/qhuy-merge-integration/`, `.tools/qhuy-merge-dynamic-recheck/`,
  `.tools/qhuy-merge-template-regressions/`.
- `npm run test --workspace ./src/owner-web -- --run`: PASS 1.158 test/150 file.
  jsdom in cảnh báo canvas không có implementation; suite vẫn exit 0.
- `npm run test --workspace ./src/mobile -- --run`: PASS 2.103 test/174 file.
- Build Owner Web với `VITE_API_BASE_URL=https://api.example.com` giống CI,
  build client-core và Mobile typecheck: PASS. Lượt build Owner đầu thiếu biến
  môi trường đã dừng đúng guard; lượt chạy có cấu hình PASS. Cảnh báo chunk lớn
  của Vite vẫn còn, không phải lỗi build.
- `npm run lint`, `npm run format:check`,
  `dotnet format src/backend/BHome.sln --verify-no-changes --no-restore`,
  `git diff --check`: PASS.
- Deployment Linux Python suite: PASS 117; Node deployment suite: PASS 26,
  không skip. Log các kiểm tra nằm ở `.tools/qhuy-merge-*.log`.

Chưa chạy toàn bộ backend integration, browser E2E, native Android/iOS hoặc CI
GitHub cho merge commit này. Những kết quả trên là kiểm chứng local; không phải
bằng chứng migration tài chính đã được triển khai hay toàn bộ PA1 đã hoàn thiện.

Bổ sung bốn bảng `advance_rent_batches`, `advance_rent_periods`,
`advance_rent_tenancy_contracts`, `advance_rent_usages` để khóa đợt theo phòng,
ghi nhận kỳ, thành viên cùng đợt thuê và lịch sử sử dụng/đảo phân bổ.
Runtime vẫn dùng 24 entity mapping hiện có; số bảng nghiệp vụ vật lý là 28.
Khoản đối trừ không tạo giao dịch ngân hàng mới.
Giá trị mặc định `RentPaymentPeriods = 1` không thêm byte vào hash snapshot
bản nháp hoặc fingerprint lệnh cũ; số kỳ lớn hơn một vẫn được ràng buộc vào hash.

Không chạy migration trên Neon/Staging/Production trong tác vụ này.
Không thay đổi connection string của ứng dụng hoặc tự migrate lúc khởi động.
Thành viên nâng cấp bản sao local bằng quy trình sau:

1. Sao lưu database local, giữ nguyên lịch sử EF; xác định database được tạo
   bằng EF hay bootstrap SQL. Tạo bản sao disposable để diễn tập trước.
2. Restore tool đã khóa phiên bản: `dotnet tool restore`.
3. Đặt `BHOME_COMPACT24_DIRECT` bằng cấu hình riêng tới database disposable có
   tên `bhome_compact24_<32 ký tự hex>`, host loopback. Không đưa credentials vào Git/log.
4. Nếu có lịch sử EF, sinh script từ migration đã áp dụng gần nhất:

   ```powershell
   dotnet ef migrations script 20261129000100_DirectWorkOrderExecution 20261203000100_AdvanceRentPayment --context Compact24DbContext --project src/backend/BHome.Api --startup-project src/backend/BHome.Api --output "$env:TEMP/bhome-pa1-upgrade.sql"
   ```

   Review script rồi áp dụng bằng công cụ PostgreSQL tới bản sao disposable đã chọn.
   Không chạy baseline trên database đã có dữ liệu.

5. Nếu bootstrap SQL không có lịch sử EF, review và áp dụng riêng
   `src/backend/BHome.Api/Data/Compact24/Migrations/AdvanceRentPayment.sql` trong
   transaction; không tự thêm lịch sử EF hoặc chạy lại toàn bộ bootstrap.
6. Kiểm tra schema bằng `tools/BHome.DatabaseCheck` với
   `ConnectionStrings__Database` chỉ tới bản sao disposable; chạy suite PA1 và
   suite hồi quy MAIN/billing/settlement/refund trước khi nâng cấp bản local dùng chung.

Migration tài chính giữ lại lịch sử; không downgrade bằng cách xóa các bảng PA1.
Kết quả kiểm thử thực chạy và các giới hạn môi trường phải được ghi trong báo cáo bàn giao.

## Kiểm chứng backend đã thực chạy

### Triển khai Staging ngày 04/12/2026

Người dùng đã duyệt kiểm tra và áp migration còn thiếu sau PR #222.
Staging trước nâng cấp chạy `e4e70e3d`, bootstrap SQL không có EF history;
hai migration template đã hiện diện, PA1 chưa có. Chỉ áp nội dung migration
`20261203000100_AdvanceRentPayment` từ commit đã merge
`8260d18bede220415935320e286419c6ab24d707`; không chạy baseline EF, không
chèn history và không áp Production.

Gói operator xác minh target database, SHA-256 SQL, schema nguồn/đích và giữ khóa
release chung/Staging. Trên PostgreSQL 16 disposable, nâng cấp khớp source,
sai target/áp lặp bị từ chối; kiểm tra schema đích thất bại rollback toàn bộ DDL.
Trong transaction thực, schema đích được so sánh trước COMMIT. Gói apply có hash
`64ed7581b2dcab3760a8e9c8dcbd696656d24ef4ba1a3506270277f654866e6c`.

Backup private được restore thử; số dòng và SHA-256 toàn bộ dữ liệu ở 24 bảng
public cũ và bốn bảng template khớp trước/sau restore và trước/sau migration.
Lượt kiểm restore đầu dừng trước DDL và khởi động lại API cũ: PostgreSQL deparse
ép kiểu mảng varchar thành text theo từng phần tử. Đã đối chiếu biểu thức và chỉ
chuẩn hóa cách viết tương đương này trên database restore; kiểm tra schema
Staging trước/sau vẫn so sánh nguyên bản với source đã review.

Baseline public schema Staging cập nhật sau khi xác minh:
`7a01b7a4617c0b095bf49c9fa2307605b298efb099dfbaf0f532aa20d3274f5a` →
`e70cd1567e99ab81428fe62468e782c09769cbf96f94a5cbd6d32f95cbd98466`.
Bốn bảng PA1 mới rỗng sau migration, không tạo giao dịch tài chính kiểm thử thật.

[CI 47155392932, attempt 2](https://github.com/nguyenhuy238/SEP490-G92-BHOME/actions/runs/47155392932/attempts/2)
đã PASS backend/frontend/quality và build ba image. Attempt 1 có một test
`PhysicalReleaseRegressionTests.OtherOccupancyRemains` trả 409 vào
00:00:00,352 Asia/Ho_Chi_Minh; test đọc ngày hiện tại qua nhiều bước nên có dấu
hiệu lệch ngày khi qua nửa đêm. Nhóm bốn test chạy lại local PASS 4/4; shard CI
retry cũng PASS, không sửa code nghiệp vụ hoặc bỏ assertion.

Job release attempt 2 ban đầu dừng đúng checksum schema, exit 5. GitHub API sau
đó trả 502 từ local và VPS. Operator lấy chính SHA/ba digest từ identity root-owned
đã được CI gửi qua SSH, xác minh revision image và tiếp tục worker release cũ;
không build image khác. Giữ log/status cũ, không sửa trạng thái check GitHub.

Worker release sau nâng cấp: `DEPLOY_PASS`, exit 0, Staging chạy đúng ba digest
của commit `8260d18b`, hoàn tất **08:28:56 ngày 04/12/2026** giờ Việt Nam.
Readiness nội bộ PASS; HTTPS/public/auth/CORS/webhook rejection và synthetic
login/refresh/logout PASS. Owner tổng hợp đọc Main contracts/invoices/bank
transfers, mẫu Main/Holding và assignment theo cơ sở đều HTTP 200. Không tạo
thanh toán, hợp đồng hay gán mẫu để smoke test. Snapshot container/cấu hình được
bảo vệ không đổi; Production không thay đổi.

Evidence root-only trên VPS:
`/opt/bhome-backups/staging-advance-rent-20261204-JET2O8/` (backup/migration),
`/opt/bhome-backups/staging-cd-20261204T012800-8260d18bede2-P5hp/` (release).
Gói operator: `/opt/bhome-deploy/repairs/20261203-advance-rent/`.
Hai worker đều exit 0; database restore tạm đã được dọn. Không commit backup,
token, credential hoặc dữ liệu Tenant. Attempt 2 ghi job release thất bại ban đầu;
kết quả operator trên VPS là bằng chứng lần triển khai thủ công thành công.

Theo yêu cầu commit và chạy lại CI/CD, biên bản được commit/push trên
`member/QHuy` tại `6eac099f`. Sau khi đối chiếu PA1 và baseline đã khớp, operator
retry job release qua GitHub, không áp lại migration đã thực thi.
[CI 47155392932, attempt 3](https://github.com/nguyenhuy238/SEP490-G92-BHOME/actions/runs/47155392932/attempts/3)
đã **SUCCESS**; job Staging `DEPLOY_PASS`, exit 0. Staging `current.json` xác nhận
commit `8260d18b` và run `47155392932-3`, dùng lại đúng immutable images đã qua CI.
Smoke HTTP hợp đồng/hóa đơn/giao dịch/mẫu/assignment đều 200; session tổng hợp đã
logout. Evidence release mới:
`/opt/bhome-backups/staging-cd-20261204T013903-8260d18bede2-jxMd/`.

Đã chạy cục bộ các lệnh CI backend trên Windows, .NET SDK `8.0.427`, PostgreSQL
`16.15` trong bốn container riêng theo shard, chỉ dùng dữ liệu tổng hợp. Restore
và Release build toàn `src/backend/BHome.sln` PASS, `0` warning/error;
`dotnet format --verify-no-changes --no-restore` PASS.

| Assembly                                   | PASS | FAIL | SKIP |
| ------------------------------------------ | ---: | ---: | ---: |
| `BHome.Application.UnitTests`              |  887 |    0 |    0 |
| `BHome.Domain.UnitTests`                   |  118 |    0 |    0 |
| `BHome.Infrastructure.UnitTests`           |  294 |    0 |    0 |
| `BHome.DigitalSigning.UnitTests`           |   41 |    0 |    0 |
| `BHome.IntegrationTests` — đủ bốn shard CI | 1715 |    0 |   32 |
| Tổng                                       | 3055 |    0 |   32 |

`scripts/Capture-BackendDiscovery.py` ghi nhận đúng `3087` test identities;
`scripts/Run-BackendCiTests.py` chạy đủ bốn assembly unit và bốn shard integration.
`scripts/Verify-BackendTrx.py` xác minh đủ năm assembly, không thiếu/trùng test;
`scripts/Verify-StagingRegressions.py` xác minh `26` nhóm regression bắt buộc.
Cả hai verifier kết thúc với exit code `0`. Trước lượt đầy đủ cuối, toàn bộ
`SePayIntegrationTests` PASS `48/48`, gồm kỳ đã trả của phòng, bảo vệ giao dịch
nguồn, cửa sổ chờ hoàn tiền và checkout cũ chưa kích hoạt.

`32` SKIP thuộc danh sách CI cho phép sẵn: OCR/model, browser/email opt-in và
test legacy đã có kiểm tra thay thế trong Compact24. Không thêm skip hoặc filter
để làm xanh kết quả. Các nhánh cần model riêng, browser/email opt-in hoặc người
nhận email thật chưa được chạy trong lượt CI này.

Docker API cuối cũng PASS exit `0` với
`docker build -f deploy/docker/Api.Release.Dockerfile --target api -t bhome/pa1-api-review:local .`;
chỉ build image local, không push hoặc khởi động dịch vụ.

TRX, discovery, query log và kết quả verifier được giữ tại
`<TEMP>/bhome-pa1-ci-evidence-*/closing-*`; các lần chạy trước cũng được giữ riêng.
Sau khi cả hai verifier PASS, đã dừng đúng năm container PostgreSQL của tác vụ
và các log follower, không xóa container/image hoặc prune. MinIO có sẵn của người
dùng vẫn chạy; không truy cập hoặc migrate database thật.

## Nghiệm thu giao diện

Tạo MAIN draft ở Owner Web hoặc Staff Mobile, chọn số kỳ tiền thuê, kiểm tra
khoản bắt buộc/tự nguyện và khoảng ngày trước khi phát hành ký. Tenant xem cùng
nội dung, thanh toán QR ban đầu trong môi trường Test. Sau đối soát kiểm tra QR
biến mất khi khoản bắt buộc đã đủ và checkout đã chốt; hóa đơn các tháng sau
vẫn có dòng tiền thuê đầy đủ, thể hiện khoản đã trả trước và QR chỉ cho số dư
còn thiếu. Kiểm tra khu vực “Tiền thuê trả trước” trên chi tiết hợp đồng Owner.

MAIN đã Active vẫn kiểm tra checkout chung của phòng, kể cả hợp đồng legacy có
`initialPaymentRequired=false`, để hiển thị kỳ đã trả, lịch sử và QR cho khoản
còn thiếu. Chỉ ẩn trường hợp backend xác nhận không có checkout; lỗi quyền hoặc
cần kiểm tra thủ công vẫn hiển thị và làm mất hiệu lực QR cũ. Thay đổi mã chuyển
khoản cũng làm mất hiệu lực QR, kể cả khi số tiền không đổi; khi đã quyết toán
thì ẩn QR và không gọi callback kích hoạt. Owner xem được nguồn trả trước chung
hoặc trạng thái rỗng phù hợp. Phạm vi thay đổi là MAIN, không thay đổi renewal.

## Kiểm chứng frontend đã thực chạy

Các lệnh sau đã kết thúc với exit code `0` trên mã PA1. Test suite xuất JUnit
ra thư mục tạm; `scripts/Verify-FrontendEvidence.py` đã xác minh số test, không
có FAIL/SKIP hoặc báo cáo thiếu.

| Lệnh                                                                                                 | Kết quả                                                                    | Exit |
| ---------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- | ---- |
| `npm run test --workspace ./src/owner-web -- --run`                                                  | 148 suites, 1152 PASS, 0 FAIL/SKIP                                         | 0    |
| `npm run test --workspace ./src/mobile -- --run`                                                     | 173 suites, 2095 PASS, 0 FAIL/SKIP                                         | 0    |
| `npm run test --workspace ./src/public-web -- --run`                                                 | 13 PASS, 0 FAIL/SKIP                                                       | 0    |
| `npm run test:browser --workspace ./src/public-web`                                                  | 19 PASS, 0 FAIL/SKIP; Chromium/Edge headless, loopback và dữ liệu tổng hợp | 0    |
| `npm run typecheck --workspace ./src/owner-web` và `./src/mobile`                                    | PASS cả hai workspace                                                      | 0    |
| `npm run lint`; `npm run format:check`                                                               | PASS kiểm tra toàn repository                                              | 0    |
| `npm run build --workspace ./packages/client-core`                                                   | PASS                                                                       | 0    |
| `npm run build --workspace ./src/owner-web` và `./src/public-web`                                    | PASS production build cả hai web                                           | 0    |
| `npx --no-install expo export --platform web --max-workers 2 --output-dir <TEMP>` trong `src/mobile` | PASS; `EXPO_NO_DOTENV=1`, API tổng hợp `https://api.example.invalid`       | 0    |
| `docker build -f deploy/docker/Web.Dockerfile ...` với `APP=owner-web` và `APP=public-web`           | PASS hai image và `Verify-WebArtifact.cjs`; chỉ tạo tag local              | 0    |
| `git diff --check`                                                                                   | PASS                                                                       | 0    |

Host chạy Node `24.22.1`/npm `11.19.1`; Docker web build dùng `node:22-alpine`
như CI. Build web local đặt `VITE_API_BASE_URL=https://api.example.com`; guard
từ chối build nếu thiếu biến này. Docker build dùng đúng các build args CI:
`VITE_DEPLOYMENT_ENVIRONMENT=Staging`,
`VITE_API_BASE_URL=https://api-staging.103.146.23.157.sslip.io`,
`BHOME_REVISION=366607811e4ff970400107d64c4640c0bb1eb72d`.
URL Staging chỉ được biên dịch vào image, không gọi API hoặc triển khai dịch vụ.
`.dockerignore` đã được kiểm tra trước build; không push image hoặc đổi lockfile.

Trước ký, `AdvanceRentSummary.roomPaidPeriods` chỉ cung cấp ngày, số tiền và trạng thái
của các kỳ đã thanh toán chung thuộc đợt thuê hiện tại. Owner/Staff xem riêng danh sách
và số kỳ này tại bước tạo/sửa MAIN hoặc chuyển Holding; kế hoạch đăng ký và các khoản
bắt buộc/tự nguyện của hợp đồng mới được giữ riêng. Không có mã giao dịch hoặc thông tin
người chuyển tiền trong trường này. Test giao diện kiểm tra các ngày và số kỳ thực tế
ngay cả khi không thể đăng ký thêm đợt trả trước.

Browser host không khả dụng để nghiệm thu trực tiếp PA1 trong phiên này.
19 browser tests PASS ở trên chỉ xác minh Public Website bằng fixture tổng hợp;
không phải bằng chứng PA1 đã được nghiệm thu trực quan end-to-end trên Owner/Staff/Tenant.

## Kiểm tra CI bổ trợ

| Lệnh/kiểm tra                                                                                                           | Kết quả thực chạy                                                         | Exit |
| ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- | ---: |
| `python -m unittest discover -s tests/deployment -p 'test_*.py'`                                                        | 113 PASS trong Linux Docker `bhome/pa1-deployment-ci:local`, network none |    0 |
| `python -m unittest discover -s tests/scripts -p 'test_email_preflight.py'`                                             | 7 PASS                                                                    |    0 |
| `node --test tests/deployment/*.test.cjs`                                                                               | 26 PASS                                                                   |    0 |
| `docker compose --env-file .env.example config --quiet`                                                                 | PASS                                                                      |    0 |
| `docker compose --project-name bhome-sepay-ci --env-file .env.sepay.example -f deploy/compose.sepay.yml config --quiet` | PASS                                                                      |    0 |
| `bash -n` cho từng `deploy/vps/*.sh` bằng Git Bash                                                                      | PASS                                                                      |    0 |
| `scripts/Test-SePaySandboxScripts.ps1`                                                                                  | PASS, không dùng credentials riêng                                        |    0 |

Bộ Python deployment trên host Windows ban đầu thiếu module `fcntl`; kết quả
113 PASS ở trên là lượt chạy lại trên Linux đã có Docker CLI/Compose, được ghi
trong `<TEMP>/bhome-pa1-deployment-verified.log`.
Các GitHub-hosted workflow chưa được kích hoạt; không commit/push, không deploy
hoặc thay đổi Staging/Production trong tác vụ này.

## Điều chỉnh trình bày kỳ thuê ngày 03/12/2026

Nguồn: yêu cầu giao diện trong phiên làm việc ngày 03/12/2026; giữ nguyên PA1-BR01–25,
BF-03/04 (UC-14–19, GBR-04), BF-05 (UC-21) và BF-06 (UC-22–25).
Đây là thay đổi cách đọc dữ liệu, không đổi số tiền, công thức, trạng thái, quyền,
API, schema hoặc nội dung/hash bản chụp hợp đồng đã lưu.

- Tạo/chuyển MAIN, bản nháp và thanh toán ban đầu dùng chung danh sách kỳ: số thứ tự,
  khoảng ngày riêng, số tiền căn phải, đường phân cách và tổng tiền nhấn mạnh.
- Bỏ nhãn trạng thái REGISTERED (Đã đăng ký) khỏi phần kỳ thuê và tổng quan;
  giữ các trạng thái do backend xác nhận như chờ thanh toán, đã thanh toán, đã sử dụng.
  Các kỳ đã trả chung của phòng vẫn tách riêng với kế hoạch đang đăng ký.
- Mobile (chi tiết, điều khoản đưa đi ký, lịch sử hợp đồng Tenant) và Owner Web
  tách đúng đoạn lịch trả trước do AdvanceRentPlan.Terms sinh thành các dòng.
  Nội dung khác, đoạn không đầy đủ hoặc số kỳ không khớp được giữ nguyên văn.
- PDF mới xuất lịch kỳ thành bảng Kỳ / Thời gian / Số tiền, tiền nhóm hàng nghìn
  theo tiếng Việt và căn phải; giữ metadata/hash, điều khoản còn lại và vị trí ký.
  Không sửa hay thay thế file đã ký.
- InvoiceMoneyRow dùng chung cho hóa đơn căn số tiền bên phải, hỗ trợ xuống dòng
  khi chiều rộng nhỏ và cho phép sao chép giá trị.

Thành phần: client-core/advanceRentPresentation.ts; mobile/ContractPaymentRows,
AdvanceRentDetails, AdvanceRentText, ContractTerms, RentalContractFlow,
ContractScreen, TenantContractAccessGate, InvoiceDetailUi;
Owner Web/ContractPaymentRows, ContractTerms, AdvanceRentOverview,
ContractDetailPanel, ContractWorkflowPanel; backend/ContractTermsPresentation, ContractPdfRenderer.

Kiểm tra thực chạy cho lần chỉnh giao diện này:

- Mobile: 174 test files, 2.103 tests PASS (gồm test lịch, tiền, trạng thái,
  dữ liệu rỗng, điều khoản không nhận diện và các luồng hợp đồng/hóa đơn).
- Owner Web: AdvanceRent.test.tsx + Contracts.test.tsx, 31 tests PASS.
- Backend: ContractAdvanceRentPresentationTests + ContractPdfRendererTests +
  ContractPdfSigningCompositionTests, 47 tests PASS; không dùng database/provider.
- Mobile + Owner Web typecheck PASS; mobile lint PASS; Owner Web lint exit 0,
  còn warning đã có trong ContractsNavigation.test.tsx ngoài phạm vi sửa.
- client-core build, Owner Web production build và Expo web export PASS;
  Owner Web vẫn có cảnh báo bundle lớn hơn 500 kB.
- Preview component thực bằng Chrome headless, chỉ dữ liệu tổng hợp, tại 320/393/430/768 px,
  Owner Web 320/1280 px và số tiền 18 chữ số: không tràn ngang, không có nhãn
  Đã đăng ký và không có page error. Preview nằm trong .tools/advance-rent-preview (gitignored).
- PDF tổng hợp được render bằng Poppler và đã xem cả hai trang: bảng/ngày/tiền
  rõ ràng, không chồng chữ, điều khoản và ô ký còn đầy đủ.

Giới hạn: preview mobile là React Native Web, không phải bằng chứng kiểm tra
trên thiết bị/emulator iOS/Android; chưa nghiệm thu luồng tài khoản thật end-to-end.
