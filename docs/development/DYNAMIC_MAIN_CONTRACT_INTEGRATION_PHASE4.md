# Tích hợp dynamic template vào Main Contract — Phase 4

## Phạm vi và căn cứ

Yêu cầu Phase 4; BF-03/BF-04, UC-14/UC-15, GBR-01/02/04/13/18 và DBR-02. Đã đọc báo cáo Phase 2 và phần FINAL của Phase 3.1. Không triển khai lại API quản lý mẫu, UI, Phase 5 hoặc Phase 6.

## Luồng trước và sau tích hợp

Trước đây MainDraftService lưu state đã mã hóa với hash mẫu legacy, MainDraftRenderer điền các vị trí cố định trong DOCX. SigningReview được Owner xem rồi release thành canonical Preview; signing đọc đúng PDF đã lưu. Holding-to-Main đi qua ContractService.ConvertHoldingAsync, không đi qua MainDraftService; tài liệu Main được tạo bởi ContractSigningDocumentSource sau chuyển đổi.

Luồng mới giữ cả hai nhánh nghiệp vụ. Khi được bật, Main Draft mới và Main mới từ Holding lưu binding ngay trong transaction tạo hợp đồng. Backend lấy Location từ Room đã được kiểm tra quyền; resolver nội bộ kiểm tra Owner hoặc Staff được phân công. Endpoint quản lý mẫu vẫn chỉ dành cho Owner. Client không được cung cấp binding.

Binding dùng advisory lock cùng khóa Location/type với assignment. Chỉ khi không có assignment mới dùng default Main; assignment hỏng, sai loại, mất file hoặc sai hash gây lỗi. Binding đã tồn tại không đọc lại assignment để đổi mẫu.

## Persistence và snapshot

Migration bổ sung `20261202000100_MainTemplateBindings` tạo `bhome_templates.main_bindings`, không thay đổi 24 bảng nghiệp vụ public. Cần bản ghi riêng vì nhánh chuyển Holding không có onboarding DraftMetadata; dùng DraftMetadata cho nhánh đó sẽ thay đổi cách workflow hiện tại phân loại và xử lý hợp đồng.

Binding lưu TemplateId, TemplateVersionId, TemplateVersionNumber, TemplateHash, CatalogVersion, RendererVersion, TemplateSource, LocationId và DocumentDate. Khóa ngoại giữ liên kết Contract/Owner/actor; trigger cấm sửa binding và xóa lịch sử. Chỉ snapshot trình bày được cập nhật khi người dùng sửa một draft hợp lệ qua workflow hiện tại. Không có API đổi binding của draft.

Snapshot trình bày được mã hóa bằng IIdentityProtection hiện có, với scope Owner/Contract. Nó chứa dữ liệu backend đã xác định: bên thuê/cho thuê, địa chỉ, phòng/cơ sở, ngày, giá, cọc, dịch vụ, người cùng ở và điều khoản. MainDraftState.TemplateHash và snapshot hash cũng phản ánh hash mẫu đã binding. Khi render, dữ liệu được đọc từ snapshot này thay vì thay bằng hồ sơ/rate live.

Nhánh Holding vẫn gọi ledger Apply/Persist hiện có, giữ nguyên HoldingContractId, AppliedHoldingDeposit và AllocationReference. Phần trình bày đưa khoản cấn trừ và cọc còn phải trả vào vùng Charges.Additional, theo đúng số đã lưu và phép trừ cọc hiện có trong ContractService. Không tạo thêm payment, không quyết định phí hoặc tính lại chính sách trong Template Engine. Mẫu không có vùng hiển thị danh sách có dữ liệu bị từ chối.

## Render, ký và lịch sử

MainDraftRenderer chỉ dùng engine cho Contract có binding. Nguồn DOCX được đọc theo version đã binding, kiểm tra hash và hỗ trợ đọc version đã Archived cho lịch sử hợp lệ. Default đã binding cũng kiểm tra hash, không tự chuyển sang default khác khi resource thay đổi.

DOCX đi qua DocxPlaceholderProcessor và LibreOffice hiện có. PDF dùng anchor động, kiểm tra marker đã được loại bỏ, vùng ký trong trang, không chồng nhau và không đè lên chữ hợp đồng. PDF giữ BHomeSourceTemplate của họ tài liệu Main để tương thích luồng ký hiện tại, thêm BHomeRenderer=dynamic-main-v1; danh tính version mẫu cụ thể nằm trong binding. Hash tài liệu được tính sau khi hoàn tất metadata.

SigningReview, release, canonical Preview, private storage và document integrity hiện có được tái sử dụng. PDF Owner đã xem được sao chép nguyên bytes vào canonical source; signing không render lại để thay nội dung. File ledger vẫn giữ định danh họ tài liệu/version của workflow Main hiện tại; binding lưu version của engine và mẫu cụ thể riêng.

Hợp đồng và draft cũ không có binding tiếp tục dùng renderer legacy, kể cả khi sau đó bật cờ dynamic và sửa draft cũ. Không backfill binding, không ghi đè tài liệu lịch sử hoặc tài liệu Holding. Tắt cờ sau khi đã tạo một binding không làm binding đó tự đổi về legacy.

## Cờ bật có kiểm soát

Mặc định cả hai cấu hình đều false nếu không được cung cấp:

- `MainDraft:DynamicTemplates:Enabled`
- `MainDraft:DynamicTemplates:OwnerLegalContentApproved`

Chỉ tạo binding mới khi cả hai true. Test bật rõ ràng trên dữ liệu tổng hợp. Không sửa cấu hình production để bật tính năng; Owner vẫn cần duyệt nội dung pháp lý trước rollout. Migration chỉ chạy trên PostgreSQL test trong lần triển khai này. Nếu deployment cần khôi phục, giữ lịch sử binding và dùng corrective migration, không tự động drop schema.

## Kiểm thử và bằng chứng

Kết quả cuối ngày 02/12/2026, từ source hiện tại và assembly đã build lại:

- Build toàn `BHome.sln`: PASS, 0 warning, 0 error; `git diff --check`: PASS.
- Integration/regression tổng hợp: **180 Passed, 0 Failed, 1 Skipped**, TRX `phase4-final-integration.trx`. Bao gồm workflow dynamic Main, Holding-to-Main, migration, Main legacy, signature/document integrity, authorization và các regression contract/payment.
- Test skipped là `ContractLifecycleApiTests.MoveOutDraftPersistsPartialItemsWithVersionedStaffWritesAndOwnerReadAccess`, có ghi rõ đã được thay bằng PostgreSQL `Compact24ContractRegressionTests.MoveOutDraft`. Đã chạy riêng test thay thế: **1 Passed, 0 Failed, 0 Skipped**, TRX `phase4-moveout-replacement.trx`.
- Infrastructure contract regression: **88 Passed, 0 Failed, 0 Skipped**, TRX `phase4-final-infrastructure.trx`, gồm test mới từ chối vùng ký đè chữ.
- Tổng ba lượt cuối không cộng trùng: **269 Passed, 0 Failed, 1 Skipped**; test skip có bài thay thế đã pass. Không dùng các lượt thất bại ban đầu làm bằng chứng thành công.

Đã xem trực quan đủ 4 trang của hai PDF workflow (mỗi PDF 2 trang): tiếng Việt đọc được, không thấy tràn/chồng chữ, vùng ký hai bên trên trang cuối và không còn placeholder/marker. Main trực tiếp hiển thị 3.100.000đ tiền thuê/cọc; Main chuyển từ Holding hiển thị cấn trừ 3.000.000đ và cọc còn trả 0đ theo dữ liệu tổng hợp. Nhãn người cùng ở rỗng được giữ nguyên theo quy tắc optional-label của engine; không tự ý sửa điều khoản/bố cục mẫu trong Phase 4.

Các kịch bản mới bao gồm: Staff tạo Main qua HTTP; pin V1 trong khi assignment chuyển V2; draft mới dùng V2; đọc version Archived; default sau reset; draft legacy không bị nâng cấp; trigger bảo vệ binding; source hỏng/mất không fallback; PDF có vùng ký động; release giữ nguyên PDF đã xem. Kịch bản Holding-to-Main tái sử dụng toàn bộ bài test HTTP với OTP/Owner session, provider test, payment sandbox, ledger, activation và email provider giả lập.

PDF tổng hợp từ workflow thật trong test:

- `artifacts/phase4/dynamic-main-workflow.pdf`
- `artifacts/phase4/dynamic-holding-to-main.pdf`

PDF, ảnh render và TRX được Git bỏ qua. Không dùng dữ liệu khách thuê thật hoặc gửi email thật.

## Các lỗi phát hiện và xử lý

- DI ban đầu phụ thuộc trực tiếp Compact24DbContext làm test host legacy lỗi khởi tạo: chuyển adapter binding sang persistence context chung, chỉ resolve resolver native khi cần binding mới.
- PDF dynamic thiếu metadata nguồn mà workflow ký hiện tại kiểm tra: bổ sung metadata tương thích trước khi hash/lưu PDF, không thay cơ chế ký.
- Proof vùng ký chưa kiểm tra chữ nằm bên dưới anchor: thêm kiểm tra giao nhau với glyph và regression test.
- Kiểm thử bắt lỗi chuỗi tiếng Việt bị hỏng khi tạo source bằng shell: sửa source UTF-8 và assertion có dấu trước lượt kiểm thử cuối.

## File Phase 4

Thêm:

- `src/backend/BHome.Api/Integrations/Contracts/DynamicMainTemplateBinding.cs`
- `src/backend/BHome.Api/Data/Compact24/Migrations/20261202000100_MainTemplateBindings.cs`
- `tests/backend/BHome.IntegrationTests/Contracts/DynamicMainWorkflowTests.cs`
- `tests/backend/BHome.IntegrationTests/Compact24/DynamicMainWorkflowTests.cs`
- Báo cáo này.

Sửa:

- DependencyInjection.cs; MainDraftRenderer.cs; MainDraftService.cs; ContractService.cs; ContractHoldingService.cs.
- LocationContractTemplateResolver.cs: bổ sung đường gọi nội bộ có quyền Staff theo Location; API Owner không mở rộng quyền.
- ContractTemplatePdfProof.cs và DynamicSignatureAnchorTests.cs: kiểm tra vùng ký đè chữ.
- Compact24MigrationBaselineTests.cs: bổ sung migration discovery/latest migration.
- AnonymousSigningTests.cs: thêm tùy chọn test dynamic cho workflow chuyển Holding, không đổi test mặc định.

Các thay đổi Phase 2/3 và HoldingContractFlow.tsx có từ trước được giữ lại. Không commit/push, không xóa container hoặc volume hiện có.

## Kết luận

**Phase 4 completed: YES. Technical readiness cho Phase 5: YES.** Main có thể dùng mẫu riêng theo Location, pin phiên bản tại thời điểm tạo, giữ nguồn PDF đã review và bảo toàn workflow Holding-to-Main trong môi trường test. Không có blocker kỹ thuật còn mở từ các lượt kiểm thử cuối.

Production rollout vẫn cần Owner duyệt nội dung pháp lý và kế hoạch áp migration; cả hai cờ chưa được bật trong cấu hình production. Đây không phải xác nhận tính hợp pháp của các điều khoản mẫu hoặc chứng nhận provider ký bên ngoài. Provider/email/payment dùng boundary test và sandbox; không có giao dịch/email khách thuê thật. Phase 5 chưa được triển khai.
