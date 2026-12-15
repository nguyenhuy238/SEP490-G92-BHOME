# Hiển thị thành viên hộ gia đình trong hợp đồng

Yêu cầu trực tiếp ngày 12/12/2026 là quyết định thay đổi phần hiển thị, liên quan
BF-03/04, UC-14–17, GBR-01/02/04 và DBR-02. Nguồn nghiệp vụ hiện có:
`HOUSEHOLD_SHARED_MAIN_FLOW_2026-11-18.md`, `MAIN_SIGNER_IDENTITY_2026-11-13.md`.
Không mở rộng người ký, người nhận hoàn cọc hoặc nghĩa vụ tài chính.

## Điều tra và nguyên nhân

Staff lưu hộ qua `HouseholdProfiles`: Resident role CoOccupant, liên kết
HouseholdRepresentativeId, hồ sơ được xác nhận và mã hóa. MainDraftService
kiểm tra đại diện, thành viên, sức chứa, cơ sở và danh tính. Khi tạo dữ liệu render,
code trước đây chỉ lấy `FullName` thành `string[]`; MainDraftRenderData.Occupants
và `Occupants.Names` không mang ngày sinh/giấy tờ. Legacy renderer nối tên thành
một dòng. Template Engine chỉ biết danh sách tên, không có đủ dữ liệu dựng bảng.

Luồng sau sửa:

1. Lưu hồ sơ hộ và chọn đại diện/thành viên theo API hiện có.
2. Khi lưu Main draft, đọc Resident đã chọn trong phòng; chỉ các CoOccupant có
   liên kết household thực với đại diện mới bật trình bày hộ gia đình.
3. `ContractHouseholdSnapshot.CaptureAsync` chốt ID, tên, ngày sinh và CCCD đã có.
   Dữ liệu nằm trong MainDraftState được mã hóa, tham gia hash bản nháp hiện có.
4. `ContractTemplateData` dùng `ContractHouseholdRows` tại chính key
   `Occupants.Names`. Binding lưu/khôi phục đối tượng có phiên bản trong
   render_state được mã hóa. Binding cũ là string[] vẫn được đọc như trước.
5. `ContractHouseholdDocx` dựng phần 2.1/2.2 sau thông tin đại diện, bảng 5 cột,
   tổng người và 4 điều khoản được yêu cầu. Xóa vùng danh sách tên cũ.
6. Legacy Main renderer và Template Engine dùng cùng bộ dựng bảng. Mẫu tùy
   chỉnh phải có vùng danh sách và nhận diện được phần bên thuê; không đáp ứng
   thì trả lỗi, không âm thầm bỏ qua. Không thêm placeholder trùng chức năng.
7. Preview và signing review đọc snapshot; roster edit cập nhật snapshot/version
   trong giao dịch hiện có. Binding chưa được lưu lại khớp snapshot thì yêu cầu
   lưu lại, không phát hành tài liệu với dữ liệu cũ.
8. Release dùng PDF review đã lưu. Ký và tải tài liệu chính thức giữ nguyên
   cơ chế private file/hash/bằng chứng hiện có. Không render lại tài liệu đã ký.

## Phạm vi bảo toàn

Không có bảng/migration mới, không đổi frontend, giá thuê, cọc, payment ledger,
điều kiện kích hoạt, handover, hoàn tiền, quy trình ký, residence hay capacity.
Không đọc dữ liệu thật từ staging cho task này. CCCD thành viên là tùy chọn:
thiếu thì hiển thị “Chưa cung cấp”; tên/ngày sinh thiếu bị từ chối theo validation.
Chỉ người đại diện ký và có tài khoản; không tạo thanh toán riêng cho thành viên.

Hợp đồng cá nhân không có Household trong JSON/hash (JsonIgnore khi null),
không chạy bộ dựng bảng và không bị yêu cầu vùng household. Hợp đồng cũ không
có snapshot tiếp tục dùng pipeline cũ. Chuyển Holding sang Main chỉ chốt dữ liệu
khi tạo Main; không sửa mẫu hoặc phạm vi Holding.

## File thay đổi của task này

- DTOs/Contracts/MainDraftContracts.cs: trường snapshot tùy chọn.
- Services/Contracts/ContractHouseholdSnapshot.cs, MainDraftService.cs:
  đọc/chốt hồ sơ hộ thực tế khi lưu bản nháp.
- Repositories/Ocr/HouseholdProfiles.cs: roster edit cập nhật snapshot mã hóa.
- Integrations/Contracts/TemplateEngine/ContractHouseholdRows.cs,
  ContractHouseholdDocx.cs: kiểu dữ liệu và bảng/điều khoản động.
- TemplateEngine/ContractTemplateData.cs, DocxPlaceholderProcessor.cs:
  mapping, validation và chèn đúng phần bên thuê.
- Integrations/Contracts/DynamicMainTemplateBinding.cs: serialize/decode snapshot,
  kiểm tra bản nháp và binding khớp nhau.
- Integrations/Contracts/MainDraftRenderer.cs: dùng bảng cho legacy household.
- Services/Contracts/ContractHoldingService.cs: snapshot cho Main chuyển đổi.
- Services/Contracts/ContractPlaceholderCatalog.cs, ContractPlaceholderAliases.cs:
  mô tả khả năng mới của key sẵn có.
- Tests: HouseholdContractDocumentTests.cs, HouseholdProfileTests.cs,
  MainDraftReleaseBeforeAccountsTests.cs, AnonymousSigningTests.cs
  (bổ sung lịch thanh toán còn thiếu trong fixture financial acceptance).

Các thay đổi mẫu chuẩn v2, định dạng thanh toán và mobile PDF preview đã tồn tại
từ task trước; không tính chúng là thay đổi mới của task household.

## Kiểm thử và bằng chứng

Test dùng dữ liệu tổng hợp, Docker LibreOffice và PostgreSQL 16 disposable
trên loopback. Không sử dụng số liệu pass từ tài liệu cũ.

| TC  | Kết quả đã thực thi                                                                                                |
| --- | ------------------------------------------------------------------------------------------------------------------ |
| 01  | PASS: cá nhân không sinh bảng/điều khoản hộ; mẫu cá nhân thiếu vùng danh sách vẫn render được                      |
| 02  | PASS: 1 thành viên, đủ các cột và tổng người                                                                       |
| 03  | PASS: nhiều thành viên, đúng số dòng ở template v1/v2 và legacy                                                    |
| 04  | PASS: snapshot chứa đại diện/trùng thành viên bị từ chối, không render trùng                                       |
| 05  | PASS: thiếu CCCD hiển thị Chưa cung cấp; thiếu DOB bị từ chối                                                      |
| 06  | PASS: tên dài xuống dòng trong ô; không noWrap/chiều cao cố định                                                   |
| 07  | PASS: 49 thành viên, 5 trang, lặp đầu bảng; đã xem từng trang                                                      |
| 08  | PASS: snapshot qua serialize/decode; bảng review/official nhất quán; phát hành dùng PDF review                     |
| 09  | PASS: luồng Main household qua thanh toán/kích hoạt, chỉ cấp một tài khoản đại diện; shared ledger regression PASS |
| 10  | PASS: binding string[] cũ vẫn đọc được; JSON cá nhân không thêm field/hash mới; không sửa tài liệu đã phát hành    |
| 11  | PASS với luồng Holding chuẩn và chuyển Holding sang Dynamic Main qua ký, thanh toán, kích hoạt                     |
| 12  | PASS: v1/v2, template tùy chỉnh thiếu vùng hoặc không xác định bên B bị từ chối; giữ markup chữ ký                 |

Lượt kiểm tra household: 20 PASS, 0 FAIL, 0 SKIP.
Lượt hồi quy template/advance-rent/financial acceptance: 18 PASS, 0 FAIL, 0 SKIP.
Shared ledger: 1 PASS. Holding chuẩn: 1 PASS.
TRX và PDF/DOCX tổng hợp ở `.tmp/household-test-results` và
`.tmp/household-document-evidence` (Git ignore).
Lượt xác minh cuối cùng được ghi riêng tại `household-final.trx`; không cộng
các lần chạy lại vào tổng số ca: **42 PASS, 0 FAIL, 0 SKIP**.
Build ban đầu PASS, 0 warning/0 error.
`git diff --check` PASS. Các lần thử ban đầu FAIL đã được sửa và chạy lại,
không dùng kết quả cũ thay cho kết quả cuối.
PDF: `before.pdf`, `household-1.pdf`, `household-3.pdf` (tên dài),
`household-49.pdf`. Đã kiểm tra trực quan các trang của bản sau sửa và vùng ký.

## Lỗi phát hiện khi kiểm thử và cách xử lý

`FinancialClauseHoldingAcceptanceTests.HoldingConversionFinancialClauseSurvivesSigningAndActivation`
ban đầu FAIL ở POST holding-conversion, HTTP 409
`contract_template_placeholder_data_required`: fixture chưa cấu hình lịch thanh
toán nhưng mẫu mặc định v2 có `Contract.PaymentDueDay`. Đã cấu hình lịch qua API
Owner trong fixture, giống các test Dynamic Main hiện có; chạy lại PASS.
Không thay validator hay ngày thanh toán thật. Phép so tên dài trong PDF được
đổi sang trích riêng cột họ tên để tránh văn bản các cột bị đọc xen khi xuống dòng.
Ca mẫu tùy chỉnh dạng bảng đã bắt lỗi xóa bảng hai lần; đã sửa bằng kiểm tra
node còn thuộc document trước khi xóa, có regression test.

Không deploy, commit, merge hoặc push. Chưa thử trên thiết bị/ứng dụng staging;
nghiệm thu ở backend HTTP, DOCX/PDF thật và PostgreSQL disposable.
Mẫu tùy chỉnh có phần bên B mơ hồ hoặc trộn danh sách với nội dung không xác
định được sẽ bị từ chối rõ ràng; không tự sửa điều khoản Owner.

Để chạy lại: build image từ `deploy/docker/ContractConverter.Dockerfile`, đặt
`BHOME_TEMPLATE_CONVERTER_IMAGE=bhome/contract-converter:local`; dùng
`BHOME_COMPACT24_TEST_ADMIN` trỏ tới database admin `postgres` trên loopback
được phép tạo/xóa database tạm. Không dùng connection string staging/production.
Chạy `dotnet test tests/backend/BHome.IntegrationTests/BHome.IntegrationTests.csproj`
với filter các suite/case được liệt kê ở trên. Đặt
`BHOME_HOUSEHOLD_DOCUMENT_EVIDENCE` tới thư mục local nếu cần xuất PDF/DOCX giả.
