# Conditional Financial Clause — 07/12/2026

## TASK 1 — Audit backend: PASS

Đối chiếu yêu cầu mới được người dùng ghi nhận với BF-03/04/06, UC-14/15/19/22, GBR-04/05/10/18; nguồn baseline và giới hạn trong docs/contract-template-hardening/corpus-analysis/CORPUS_ANALYSIS.md. Nguồn hiện trạng là source thực tế, không suy tất cả hành vi đang có là yêu cầu pháp lý được phê duyệt. Không đổi provider ký, quyền ký hoặc policy tiền/cọc/hoàn tiền.

1. MainDraftService.Save tạo Main mới với InitialPaymentRequired=true. Holding conversion cũng true. Direct Create cũ chỉ bật theo các nhánh đang có; Renewal không bật riêng và tiếp tục kiểm tra gốc trong activation. Flag không phải chứng cứ đã thu hoặc cần thu thêm tiền.
2. MainInitialPayments.GetCoreAsync chọn nguồn theo RoomId, loại Main/Renewal, trạng thái và mốc thời gian, cùng Live/Test; truy ngược renewal; xét nguồn cọc, nguồn tiền thuê hoặc hóa đơn PERIODIC Final có dòng RENT trong tháng bắt đầu. AdvanceRentUsage chặn đợt thuê đã/đang quyết toán. Nhánh phòng đang có người không chỉ dựa RoomStatus.
3. MainInitialPaymentLedger.OutstandingAsync, PendingSharedContractAsync, SatisfiedAsync và IPaymentRepository.FinancialsAsync là nguồn số dư. Không lấy AdvanceRentSummary.MandatoryAmount=0 làm chứng cứ nguồn đã thanh toán đủ.
4. Allocation vào obligation của hợp đồng là khoản hạch toán đã xác minh, chưa chứng minh người thuê cụ thể trực tiếp chuyển tiền. Không sinh câu xác nhận payer. SharedDepositContractId/SharedRentContractId/SharedInvoiceId là tham chiếu nguồn chung, không quyền nhận hoàn cọc.
5. HoldingConversionRules.Source/Deadline/Deposit kiểm tra Active, hạn, Room OnHold, giá chốt và tổng tiền xác minh bằng đúng nghĩa vụ giữ chỗ. ContractHoldingService dùng holdings.ApplyAsync để ghi AppliedHoldingDeposit; renderer phải dùng kết quả này, không tự cấp credit.
6. Renewal giữ RequiredDeposit, PreviousContractId và cư dân; activation đi về root để kiểm tra tiền cọc. Không có chứng cứ mọi Renewal được miễn tiền thuê định kỳ. Chỉ mô tả tiếp tục đối chiếu nguồn cọc theo hợp đồng gốc, không cấp miễn trừ mới.
7. CoOccupant là ContractResident trong cùng hợp đồng, không có initial payment order riêng cho từng người; đại diện vẫn phải hợp lệ và phòng đủ sức chứa.
8. Legacy Active có ActivatedAt và InitialPaymentRequired=false được một số nhánh ledger coi đáp ứng nguồn chung dù thiếu order/chứng từ. Giữ logic; điều khoản phải trung tính, không xác nhận đã nhận đủ hoặc người thuê đã trả.
9. MainDraft trước ký có giá/charges/holding terms và dữ liệu đọc ledger, nhưng order chính thức chỉ được tạo ở PendingActivation/Active sau ký. MainInitialPayments.GetAsync có ghi task/order/membership nên không được gọi từ renderer. Cần tách phần chọn nguồn hiện có thành resolver đọc dữ liệu dùng chung; không sao chép bộ quy tắc vào Template Engine.

## Kế hoạch triển khai sau audit

- TASK 2: resolver đọc dữ liệu tái sử dụng logic chọn nguồn/ledger; builder thuần nhận facts, không DB. Tách giá trị cọc hợp đồng và nghĩa vụ còn lại. Không khẳng định payer.
- TASK 3: bộ chèn DOCX chạy trên bản render, ưu tiên sau cụm giá/cọc/payment khi ở đoạn chính an toàn; fallback mục riêng trước khối ký. Không thêm required placeholder hoặc sửa template gốc. Rule-based conflict guard cho các câu nhận đủ/cá nhân phải đóng cọc trái với facts có thể xác định; không tuyên bố hiểu mọi điều khoản tự do.
- TASK 4: lưu facts/clause trong snapshot JSON hiện có; thêm dữ liệu theo cách nullable, giữ serialization/hash legacy khi absent. Không thay thuật toán hash. Draft có thể Save/regenerate; SigningReview/Release dùng đúng snapshot. Signed PDF không regenerate. Nguồn đổi bất lợi/mất hiệu lực phải trả conflict theo workflow hiện có, không tự đặt trạng thái mới.
- TASK 5: một khối thông tin đọc từ backend tại tạo/xem trước Main; không checkbox miễn tiền hoặc số tiền chỉnh tay. Dùng nguồn chung không được gắn nhãn người thuê đã trả.
- TASK 6: unit, integration Postgres/hạ tầng thật, workflow signing/activation và corpus 30 + corrected controls; ghi PASS/FAIL/BLOCKED theo bằng chứng thực thi.

## Điểm cần giữ giới hạn

- AdvanceRent quote và ledger có mức độ bằng chứng khác nhau. Không chuyển đổi quote zero thành CASE 03.
- Nguồn legacy thiếu giao dịch: chỉ mô tả trạng thái nghĩa vụ backend, không coi đó là receipt hoặc quyền hoàn tiền.
- Các nhánh chọn nguồn tồn tại có thể tham chiếu lịch sử đã có ActualEndDate; không sửa policy để phục vụ tài liệu. Nếu không đủ căn cứ xác nhận nguồn cho câu miễn bổ sung, trả lỗi cụ thể hoặc câu trung tính đúng dữ liệu; không khẳng định nguồn hợp lệ/đủ tiền.
- Nguồn chung đã trả một phần không đồng nghĩa quyền buộc riêng người thuê mới trả nợ của người khác. Chỉ thể hiện nghĩa vụ còn lại mà luồng thanh toán hiện tại đã xác định, không phân bổ nợ mới.

## TASK 2 — Sinh điều khoản: PASS

`DTOs/Contracts/MainContractFinancialClause.cs` chứa builder thuần và facts/snapshot/summary. `Repositories/PaymentsDebt/MainInitialRoomOrderResolver.cs` tách nguyên logic chọn nguồn từ `MainInitialPayments.GetCoreAsync`; luồng thu tiền gọi lại resolver này, vẫn tự ghi order/QR/allocation như trước. `MainContractFinancialClauses.cs` dùng resolver + ledger để đọc số dư, không gọi GET checkout có side effect. `MainInitialPaymentLedger.VerifiedAmountsAsync` chỉ cung cấp lại số ledger đã dùng sẵn.

CASE 01/02 dùng nghĩa vụ hợp đồng; CASE 03 chỉ có câu không bổ sung khi nguồn không phải legacy, own outstanding=0, nguồn chung=0, invoice=0 và checkout=0. CASE 04 thể hiện số checkout duy nhất do backend chọn, không tự cộng nợ của nhiều hợp đồng; không có tổng đáng tin cậy thì không in số. CASE 05 dùng AppliedHoldingDeposit sau allocation Holding hiện có. CASE 06 chỉ mô tả tiếp tục đối chiếu hợp đồng gốc, không miễn tiền thuê. CASE 07 giữ legacy recognition, dùng câu trung tính và không in số còn thiếu như kết luận chắc chắn. Không case nào xác nhận người thuê trực tiếp trả tiền hoặc tự cấp quyền hoàn cọc.

Nguồn ngoài phòng, Live/Test khác, ActualEndDate hoặc căn cứ thiếu không được dùng để sinh câu đã đáp ứng. Document gate trả conflict thay vì sửa chính sách tiền/legacy. Việc một nguồn lịch sử kết thúc có thể cần đối chiếu lại đợt thuê còn tiếp tục; không tự kết luận quyền nhận hoàn hoặc chuyển cọc.

## TASK 3 — Chèn DOCX: PASS

`Integrations/Contracts/TemplateEngine/MainFinancialClauseDocx.cs` chỉ xử lý bản render trong MainDraftRenderer. Ưu tiên sau dòng tài chính ở body trước ký; fallback trước khối ký đã nhận diện, không chèn vào header/footer hoặc sau ký. Paragraph sinh ra dùng namespace đánh dấu riêng, regenerate thay đúng paragraph hệ thống, không xóa paragraph Owner. Sao chép pPr/rPr từ đoạn lân cận và giữ nguyên tất cả part ngoài document.xml; unit kiểm tra text gốc là subsequence và byte các part không liên quan.

Không thêm trường vào ContractPlaceholderCatalog, không đổi RequiredInTemplate, validator hoặc file mẫu. Hai nhóm mâu thuẫn có pattern nhận diện an toàn được chặn: câu đã nhận/nộp/thanh toán đủ cọc/thuê; nghĩa vụ nộp tiền ban đầu rõ vai trò mâu thuẫn với SharedSatisfied. Rule giới hạn, không hiểu mọi câu phủ định/điều khoản tự do, không quảng bá kiểm tra pháp lý toàn diện. Template có mâu thuẫn thật phải được Owner xem lại; đây là conflict về nội dung chứ không yêu cầu chỉnh mẫu chỉ để có vùng mới.

`ContractPdfRenderer` cũng in snapshot trước khối ký cho direct Main/Renewal, dùng cùng guard text. Holding DOCX riêng không được chèn điều khoản Main. Bằng chứng: evidence/{ordinary,household,shared,partial,holding,renewal,legacy}/generated.docx, proof.pdf, snapshot.json và page-*.png. Tất cả 21 trang được xem qua bảy review sheet; các PDF có thể thêm trang theo độ dài clause nhưng không có chữ đè vùng ký.

## TASK 4 — Snapshot và vòng đời: PASS trong phạm vi test

`MainDraftState.FinancialClause` và `HoldingPriceSnapshot.FinancialClause` tận dụng JSON/encrypted state hiện có, không migration/cột mới. ContractDocument có trường optional cùng nội dung để thuật toán hash hiện tại bao phủ facts/text mới. Khi null, trường không serialize: hash tài liệu lịch sử giữ nguyên, đã có unit kiểm chứng. Không đổi thuật toán SHA-256, chữ ký số hoặc provider.

MainDraft.Save chốt lại facts và bảo vệ trong state; Generate/SigningReview/Release đối chiếu chính xác với căn cứ hiện tại. Draft cũ chưa có clause phải Save để có tài liệu mới, không tự vá tài liệu cũ. Release giữ đúng PDF SigningReview và file hash. ContractChargeSnapshot.Store bảo toàn financial snapshot khi đổi trigger Draft → Released. Holding conversion chốt sau PersistAsync allocation giữ chỗ, trước bind/render nguồn Main. Direct Create/Renewal cũng có snapshot.

Khi ký hoặc activation, kiểm tra lại nguồn và số dư: cho phép số dư giảm do thanh toán hợp lệ; chặn nguồn mất/đổi nghĩa, dư nợ tăng hoặc source hash thay đổi. Các cổng ContractSigningService, ContractSigningDocumentSource, AnonymousContractSigningService và readiness được nối guard. Không tự tạo trạng thái mới: trả `financial_clause_source_changed`, dùng hủy/tạo lại theo workflow hiện có nếu cần. Không cập nhật PDF đã phát hành/ký. Tài liệu lịch sử không có snapshot mới được giữ nguyên; không tự thêm clause vào bản đã ký.

## TASK 5 — Owner Web: PASS

`MainInitialFinancialOverview` là một khối chỉ đọc ở màn tạo, MainDraftDetailPanel và thông tin tài liệu của ContractDetailPanel. Hiển thị giá thuê, giá trị cọc hợp đồng, coverage nếu đủ chứng cứ, Holding credit, nghĩa vụ còn lại hoặc thông báo đối chiếu, và nội dung clause. MainDraftPreparation/ContractView chỉ trả summary, không đưa ID hợp đồng nguồn/người trả tiền cho UI này. Có nhắc số liệu lập tài liệu khác số dư hiện tại; draft chưa lưu có cảnh báo cập nhật.

Không textbox/checkbox miễn tiền, không gọi phép tính tài chính ở frontend, không nhãn “Đã thanh toán” cho người dùng nguồn chung. UI dùng impeccable theo thiết kế sẵn; detector không có finding. Ảnh 1440/390 và result.json trong ui-evidence; đây là browser presentation test dùng dữ liệu tổng hợp, **không phải** E2E API. Không tràn ngang/page error; đã xem hai ảnh.

## TASK 6 — Kiểm thử: PASS

- Build backend cuối: exit 0, 0 warning/error (log .tools/financial-clause-build.log).
- Unit ContractSigning cùng lượt: **222 PASS, 0 FAIL, 0 SKIP**; TRX financial-clause-all-unit.trx. Bao gồm builder, conflict, snapshot hash, chèn một lần/bảo toàn XML và regression signature safety trước đó.
- Integration cùng lượt cuối: **27 PASS, 0 FAIL, 0 SKIP**; TRX financial-clause-final.trx, log .tools/financial-clause-final.log. Gồm Main dynamic/custom pinning 1/3 kỳ, signing identity/canonical PDF/activation, ledger shared thật/no-write/source departure, Holding conversion/expiry, Renewal, trả trước 5 mức, bảy PDF clause và corpus.
- Frontend chọn lọc: **13 PASS**, typecheck exit 0. Đã chạy MainInitialFinancialOverview, MainDraftReleasePanel và AdvanceRent. Không claim toàn bộ frontend suite.
- Corpus lịch sử trong repository: **30/30 hash fixture khớp manifest**, 30 mẫu này tiếp tục không hợp lệ theo policy hiện tại; **13/13 bản corrected Main** nhận clause trong DOCX. CORPUS_REGRESSION.json ghi từng mẫu và code. Không gọi toàn bộ original PASS hoặc lỗi mới do clause. Bảy layout chuẩn qua PDF proof riêng; **PDF/Confirm riêng từng corrected trong 13 bản = NOT RUN trong lượt này**.
- Corpus hiện tại tại `C:/FPT/BHOME_Phase1_30_mau`: file 01 đã khác bản lịch sử, thêm điện/nước/điều kiện thanh toán. Không ghi đè hoặc sửa file bên ngoài. Chạy thêm test độc lập `CurrentUserCorpusIsCheckedWithoutAssumingItStillMatchesHistoricalFixtures`, kết quả/hash trước-sau của đủ 30 file trong external-corpus/results.json và TRX financial-clause-external-corpus.trx. Không trộn lượt bổ sung này vào số 27 integration của lượt chung.
  Lượt bổ sung: **1 PASS / 0 FAIL / 0 SKIP**, quét đủ 30 file. Bản 01 hiện tại hợp lệ và qua chèn clause + PDF proof; 29 bản còn lại giữ lỗi validation. Hash trước/sau của **30/30 file bên ngoài không đổi** trong test; **29/30** còn khớp manifest lịch sử, không tuyên bố hash bản 01 hiện tại giống bản cũ.
- Native ledger test kiểm tra số row payment/allocation/order trước/sau Capture và Validate không đổi; dùng giao dịch verified thật trong fixture SePay, không dựng receipt từ renderer. Nguồn kết thúc thực tế bị conflict. Kiểm tra canonical reviewed PDF được dùng nguyên byte trước ký, quy tắc paid/activation và Holding credit vẫn chạy test hiện có.

TRX tại tests/backend/BHome.Infrastructure.UnitTests/TestResults và tests/backend/BHome.IntegrationTests/TestResults. Integration dùng PostgreSQL disposable và storage fake sẵn có của fixture cho workflow/fault tests; converter Docker thật. Không gọi storage fake là MinIO thật. Không dùng DB production hoặc dữ liệu Tenant thật.

## Lịch sử lỗi và sửa

Docker chưa khởi động làm lượt integration đầu không vào workflow; đã khởi động Docker Desktop cục bộ và chạy lại. So sánh JSON decimal scale sau PostgreSQL gây false source-changed, sửa bằng so sánh giá trị typed. Fixture source Active thiếu ActivatedByUserId bị constraint từ chối, đã bổ sung metadata fixture, không nới constraint. Một lần DTO summary đặt nhầm record gây compile error, đã sửa và build/test lại. Ổ C hết dung lượng do thư mục build lặp; chỉ xóa ba thư mục build của chính tác vụ sau kiểm tra đường dẫn, giữ source/log/evidence. UI harness thiếu Vite React preamble, đã sửa harness. Các lỗi này không được tính là test PASS; số cuối là lượt đã thực thi lại.

## File production mới/thay đổi trong tác vụ này

- DTOs/Contracts/MainContractFinancialClause.cs, MainDraftContracts.cs, ContractContracts.cs.
- Repositories/PaymentsDebt/MainInitialRoomOrderResolver.cs, MainContractFinancialClauses.cs, MainInitialPayments.cs, MainInitialPaymentLedger.cs; Services/PaymentsDebt/MainInitialPayment.cs.
- Services/Contracts/MainDraftService.cs, ContractChargeSnapshot.cs, ContractService.cs, ContractHoldingService.cs, ContractWorkflowService.cs, ContractSigningService.cs, AnonymousContractSigningService.cs.
- Integrations/Contracts/MainDraftRenderer.cs, ContractSigningDocumentSource.cs, ContractPdfRenderer.cs, TemplateEngine/MainFinancialClauseDocx.cs.
- Configuration/DependencyInjection.cs.
- packages/client-core/src/mainDrafts.ts, contracts.ts, errorMessages.json.
- src/owner-web/src/features/contracts/components/drafts/MainInitialFinancialOverview.tsx, MainDraftDetailPanel.tsx, ContractDraftDialog.tsx và components/detail/ContractDetailPanel.tsx.

Các đường dẫn backend ở trên nằm dưới src/backend/BHome.Api. Mọi diff Phase 1/2 có sẵn được giữ; không commit/push/merge. Một số báo cáo/test helper bị ignore sẵn nhưng tồn tại trên đĩa.

## Quyết định nghiệp vụ và giới hạn còn lại

Không cần quyết định bổ sung cho bảy cách thể hiện trung tính đã thực hiện theo yêu cầu. Không triển khai một policy mới phân nợ người thuê mới, quyền hoàn cọc hoặc tự công nhận legacy đã nhận tiền. Nếu dự án muốn cho nguồn đã kết thúc thực tế tiếp tục làm căn cứ miễn tiền theo một quan hệ đợt thuê khác, cần đối chiếu nguồn/tenancy và xác nhận cơ chế; hiện document gate không tự suy ra điều đó.

**NOT RUN:** production provider/bank/deploy/restart; full repository test/coverage/performance; mọi layout Word và mọi diễn đạt pháp lý; E2E ký/activation riêng cho đủ mọi tổ hợp bảy case (đã có E2E Main thực tế, riêng Shared source mutation ở service/ledger + PDF scenario); rollback provider đang ký đúng khoảnh khắc nguồn thay đổi ngoài transaction của BHOME; MinIO production; tải 30 mẫu qua UI/API từng mẫu trong tác vụ này. Không tạo thêm trạng thái hoặc auto-cancel tài liệu đã ký. Nguồn thay đổi bất lợi bị chặn và cần xử lý theo luồng hiện có.

## Kết luận

Conditional Financial Clause đã được tích hợp và các kiểm tra liên quan kể trên PASS. Không thêm required placeholder, không tăng nghĩa vụ, không tạo giao dịch khi render, không sửa tài liệu đã ký. Chưa triển khai lên tiến trình API đang dùng; cần build/restart môi trường ứng dụng để áp dụng bản source mới.

## Cập nhật chạy local — 07/12/2026

Đã build lại `BHome.Api.csproj --no-restore`: exit 0, 0 warning, 0 error. Không có API lắng nghe ở 5240/7240 trước lượt này; đã khởi động bằng `scripts/Start-Api.ps1` với profile Development hiện có. Lượt sandbox thất bại do quyền truy cập DPAPI/chứng chỉ Windows; lượt ngoài sandbox khởi động thành công, PID 19448. `/health/live` và `/health/ready` qua HTTP 5240 đều trả **200 Healthy**. API cũng ghi nhận lắng nghe HTTPS 7240; chưa kiểm tra HTTPS riêng.

Log runtime: `.tools/financial-clause-api-runtime.log`. Worker theo cấu hình local tự chạy SePay Sandbox polling; log có HTTP 200 từ provider và một job retry Pending với PaymentException. Health PASS không chứng minh job thanh toán hoàn tất. Không gửi giao dịch thử hoặc chạy lại E2E nghiệp vụ trong lượt này. Không sửa source production, không commit/push/merge hoặc triển khai VPS. Các số test ở phần trước là bằng chứng lượt trước, không phải test được chạy lại trong cập nhật này.

## Bổ sung PDF/Confirm cho 13 corrected Main — 07/12/2026

Traceability: kiểm chứng tiếp TASK 3/4/6, UC-14/15 và GBR-04/05 theo baseline `corpus-analysis/CORPUS_ANALYSIS.md`; không thay đổi nghiệp vụ. Phạm vi là 13 bản corrected trong repository, không phải 30 original hay thư mục bên ngoài.

- `CorrectedMainHasFinancialClauseAndVerifiedPdfSignatureLayout`: **13 PASS, 0 FAIL**. Mỗi mẫu được nhận diện, điền dữ liệu tổng hợp, chèn clause ordinary và chuyển PDF bằng converter Docker thật. Proof kiểm tra vùng ký không chồng nội dung/vùng ký khác và hình học chữ không đổi sau xóa marker. Test kiểm tra heading trong PDF, clause đầy đủ trong DOCX, không còn BHOMEANCHOR trong PDF và hash fixture trước/sau không đổi. Bằng chứng `corrected-pdf/<id>/{generated.docx,proof.pdf}`. Đây là kiểm tra tự động; chưa xem trực quan từng trang trong lượt bổ sung.
- `ThirteenCorrectedMainTemplatesCanBePreviewedAndConfirmed`: **1 PASS, 0 FAIL, 0 SKIP**, vòng lặp đủ 13 mẫu. Qua API test với Owner tổng hợp: upload → Validated → tạo/tải preview → Confirmed; original tải lại và fixture sau chạy khớp byte đầu vào. Dùng PostgreSQL disposable qua `scripts/Test-Compact24Isolated.ps1`, converter Docker thật, storage fake hiện có. Script đã kết thúc exit 0 và thực hiện cleanup container test; không dùng DB/API local đang chạy.
- Lượt đầu tổng cộng **13 PASS, 1 SKIP** vì thiếu BHOME_COMPACT24_TEST_ADMIN cho test API; không tính SKIP là PASS. Lượt API chạy lại trên disposable ở trên đã khép khoảng trống đó. Không cộng các lượt này vào 27 integration cũ.

Lệnh thực thi: `dotnet test tests/backend/BHome.IntegrationTests/BHome.IntegrationTests.csproj --no-restore --filter 'FullyQualifiedName~CorrectedMainHasFinancialClauseAndVerifiedPdfSignatureLayout|FullyQualifiedName~ThirteenCorrectedMainTemplatesCanBePreviewedAndConfirmed' --logger 'trx;LogFileName=financial-clause-corrected-completion.trx'` với BHOME_TEMPLATE_CONVERTER_IMAGE=bhome/contract-converter:local; sau đó `scripts/Test-Compact24Isolated.ps1 -Filter 'FullyQualifiedName~ThirteenCorrectedMainTemplatesCanBePreviewedAndConfirmed' -ResultsDirectory '.tools/financial-clause-corrected-api-results'`.

Log `.tools/financial-clause-corrected-{completion,api}.log`; TRX PDF trong `tests/backend/BHome.IntegrationTests/TestResults/financial-clause-corrected-completion.trx`, TRX API trong `.tools/financial-clause-corrected-api-results/`. `git diff --check` cho hai file test exit 0.

Chỉ bổ sung test trong `FinancialClauseDocumentTests.cs`, `TableTemplateRepairHttpTests.cs` và cập nhật báo cáo này. Preview/Confirm của thư viện mẫu dùng dữ liệu preview của backend; không chứng minh 13 hợp đồng thực tế đã release/ký/activation với clause. Kiểm tra clause trên PDF nằm ở test proof độc lập. E2E ký/activation riêng từng mẫu và mọi tổ hợp bảy case vẫn NOT RUN. Không sửa production code, policy, template gốc, không commit/push/merge.
