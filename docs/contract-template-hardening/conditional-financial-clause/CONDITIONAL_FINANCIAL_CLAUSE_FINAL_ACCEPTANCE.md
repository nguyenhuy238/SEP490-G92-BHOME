# Conditional Financial Clause — Final Acceptance — 07/12/2026

**Functional Acceptance: NO. Production Readiness: NO.**

Đây là bằng chứng bổ sung cho báo cáo ngày 07/12/2026, không cộng lại 222 unit, 27 integration, 13 frontend hoặc PDF/Confirm 13 corrected thành kết quả mới. Traceability: BF-03/04/06, UC-14/15/19/22, GBR-04/05/10/18; baseline và giới hạn tại `../corpus-analysis/CORPUS_ANALYSIS.md`. Không đổi policy, validator, template gốc hoặc production code trong lượt nghiệm thu.

## 1. Môi trường và cách hiểu kết quả

ASP.NET test host thật, PostgreSQL 16 disposable, converter Docker thật, dữ liệu tổng hợp. Storage là fixture fake. MainDraft dùng Development simulated provider, không phải chữ ký có giá trị pháp lý hay provider production. Holding chạy workflow sandbox hiện có. Browser dùng Owner Web/Vite và bridge chuyển request sang API thật, không intercept/mock response.

PASS dưới đây chỉ áp dụng kiểm tra được nêu. API/UI/ledger PASS không chứng minh đã nghiệm thu pháp lý hoặc tính nguyên tử với provider bên ngoài. Log/TRX lỗi fixture, lỗi locator, lỗi Docker và filter không khớp được giữ, không tính PASS.

## 2. Bảy case tài chính

1. **Thuê thông thường — PASS trong môi trường test.** MainDraft → DOCX/PDF → SigningReview → Release → hai bên ký mô phỏng → chặn activation khi chưa trả → webhook tổng hợp đúng số tiền → Active. Clause Ordinary thể hiện nghĩa vụ 6.200.000 đồng trước thanh toán. Ledger chỉ tăng khi webhook được gọi, activation không tạo payment/allocation. `final-acceptance/ordinary/{evidence.json,generated.docx,reviewed.pdf}`.
2. **CoOccupant cùng hợp đồng — PASS trong môi trường test.** Hai Resident cùng hợp đồng, clause Household không tạo nghĩa vụ ban đầu riêng cho từng người; cùng chuỗi ký/thanh toán/activation. `final-acceptance/household/`. Chưa có browser riêng case này.
3. **Hợp đồng riêng dùng nguồn chung đầy đủ — PASS backend workflow.** Tenant A ký, có webhook tổng hợp verified, thanh toán 6.200.000 đồng và Active; Tenant B có hợp đồng riêng cùng phòng. B nhận SharedSatisfied, nghĩa vụ thêm 0; DOCX/PDF không khẳng định B trực tiếp chuyển tiền. B ký/kích hoạt qua workflow hiện tại sau khi khởi tạo checkout bằng API initial-payment. `shared/ledger-source-evidence.json` xác nhận SharedDepositContractId và SharedRentContractId đều là A; `Paid=true`, OutstandingAmount=0; **0 allocation** target hợp đồng B. Ledger trước/sau: **1 payment, 2 allocations, tổng 6.200.000 đồng**, không đổi. Query nguồn biên nhận của NotificationEmailContent chỉ lấy allocation target hợp đồng nhận email; B không có target row. Email receipt production của B chưa được gửi/thực thi vì đây là contract mô phỏng. Bằng chứng `final-acceptance/shared/`.
4. **Nguồn chung còn thiếu — PASS giới hạn, chưa đủ nghiệm thu mọi nhánh partial allocation.** Fixture gửi 5.200.000 đồng khi nghĩa vụ A là 6.200.000; policy hiện tại không tự phân bổ underpayment, giữ receipt để review. Source Active được thiết lập trực tiếp như tiền điều kiện dữ liệu lịch sử, không tuyên bố API hiện tại cho phép activate underpayment. B nhận SharedOutstanding, coverage 0 và checkout 6.200.000; ký xong bị chặn activation đến khi thanh toán checkout theo backend. Không tự chia 5.200.000 vào cọc/thuê và không đổi policy. `final-acceptance/partial/`. **NOT RUN:** source có allocation verified một phần thực sự (khác receipt đang chờ review). Không gọi test này là bằng chứng phân bổ partial đầy đủ.
5. **Holding conversion — PASS workflow sandbox.** Main nhận HoldingCredit 3.000.000, còn tiền thuê 3.000.000; giữ một allocation chuyển Holding credit, tổng cọc 3.000.000, tiền thuê allocated 3.000.000; ký và Active. Test bổ sung assertion clause và lưu reviewed/signed PDF, dùng lại workflow fixture, không chạy lại TASK cũ không liên quan. `final-acceptance/holding/{evidence.json,reviewed.pdf,signed.pdf}`.
6. **Renewal — PASS workflow mô phỏng.** Tạo từ Main Active, giữ liên kết gốc, clause Renewal không miễn tiền thuê; ký, chặn activate trước ngày hiệu lực, tiến clock test hai ngày rồi Active; ledger không đổi khi activate renewal, canonical PDF gốc không đổi. `final-acceptance/renewal/{renewal-evidence.json,renewal.pdf}`. Renewal đi renderer trực tiếp nên không có DOCX renewal trong luồng này.
7. **Legacy thiếu giao dịch — PASS nhánh an toàn, activation bị chặn đúng điều kiện hiện có.** Source legacy Active, InitialPaymentRequired=false, có snapshot biểu phí phù hợp nhưng không có payment verified. B nhận clause Legacy trung tính, không xác nhận đã thu đủ, không in số thiếu như receipt; ký xong readiness có `security_deposit_insufficient`, VerifiedDeposit=0, còn 3.100.000; activation 409 và ledger không đổi. Không tự cấp miễn trừ để ép Active. `final-acceptance/legacy/evidence.json`.

PDF mới được render bằng Poppler và xem qua bảy `acceptance-review.png`: ordinary/household/shared/partial/holding/legacy mỗi case 3 trang, renewal 1 trang. Không thấy chồng chữ/vùng ký trong các bản đã xem; clause có thể ngắt trang. Đây không phải xác nhận mọi diễn đạt pháp lý hợp lệ.

**Phát hiện cần Owner xem lại:** PDF Main có sẵn câu “Bên A phải trả lại tiền đặt cọc cho bên B”, trong khi clause nguồn chung nói không xác lập quyền nhận cọc của người khác. Không tự sửa template gốc hoặc suy ra quyền hoàn tiền. Rule guard hiện tại không xử lý toàn bộ mâu thuẫn hoàn cọc. Vì vậy không chốt acceptance nội dung đầy đủ cho template này.

## 3. Nguồn thay đổi theo thời điểm

- **Trước SigningReview — PASS:** source bị Terminated/ActualEndDate trong fixture, SigningReview 409 `financial_clause_source_changed`.
- **Sau Release — PASS:** yêu cầu ký tiếp theo bị 409 cùng mã; canonical reviewed PDF giữ nguyên byte.
- **Sau Tenant signing — PASS mô phỏng:** Tenant đã sync kết quả mô phỏng; Owner không được ký tiếp sau source departure; canonical preview giữ nguyên byte. **NOT RUN:** đối chiếu file Signed riêng ở nhánh này với provider ngoài, hoặc chữ ký thật của Tenant.
- **Trong provider processing — PASS gate mô phỏng; provider thật NOT RUN:** adapter Development bị giữ ở RequestAsync, source thay đổi bằng kết nối DB khác trong khoảng chờ, sau đó cho Request trả reference. Sync bị conflict; trạng thái còn PendingSigning, không có Signed/Simulated được áp dụng, ledger và canonical PDF không đổi. `final-acceptance/shared-during-provider/provider-evidence.json`. Không chứng minh rollback/atomicity giữa DB BHOME và provider ngoài; **BLOCKED** nghiệm thu tính nguyên tử ngoài transaction nếu không có môi trường/provider kiểm thử tương ứng.
- **Trước Activation — PASS:** readiness chứa `financial_clause_source_changed`, Ready=false; activate trả mã tổng quát `contract_not_ready_for_activation`; canonical preview không đổi.

Không tự sửa PDF đã phát hành, không auto-cancel, không tự thêm trạng thái hoặc miễn trừ. Các kiểm tra trên không bao phủ mọi interleaving concurrency của provider thật.

## 4. Owner Web/API thật

Bằng chứng trong `final-acceptance/owner-web/`: screenshot tạo/preparation, chi tiết draft, SigningReview và Release; `api-evidence.json` chỉ giữ method/path/status, không token/body. Không mock response. Tenant B trong overview có nhãn nguồn chung, không “Đã thanh toán”.

**FAIL/chưa khép UI activation:** các lượt browser đầu thất bại do locator, dùng trùng tên fixture, cookie context và drawer sau reload. Ảnh failure mới nhất đã đi tới PendingActivation nhưng overview/readiness chưa khởi tạo checkout, vẫn hiển thị thiếu cọc 3.100.000 dù snapshot tài liệu SharedSatisfied. Backend case 03 chỉ Active sau gọi initial-payment như ghi ở mục 2. Không được tính UI activation PASS dựa vào backend PASS. Đây là khoảng trống workflow/readiness cần tái hiện độc lập trước khi quyết định sửa; không nới điều kiện activation.

**Giới hạn tạo hợp đồng:** wizard hiện tại gửi direct `/contracts`, trong khi onboarding MainDraft được tạo bằng API fixture. Test xem preparation thực trong wizard rồi đóng để tiếp tục draft đã tạo bằng API; không được gọi là E2E tạo/lưu MainDraft hoàn toàn bằng UI. Việc release/activation bằng UI phải dựa vào kết quả browser cuối, không suy từ API test.

## 5. PaymentException SePay Sandbox

**Chẩn đoán PASS trong lần tái hiện; khắc phục cấu hình NOT RUN.** Chỉ đọc log, SQL READ ONLY/ROLLBACK, áp dụng cấu hình vào service scope không Start/Run host, GET Sandbox; không gọi Receive/Reconcile hoặc gửi giao dịch. Không thay keyring, token, policy hay dữ liệu.

Log cũ chỉ ghi tên exception, không ghi PaymentException.Code. Các nhóm retry trong log có HTTP 200, do đó không đủ cơ sở kết luận lỗi HTTP/provider. SQL aggregate tại thời điểm đọc: job server có 882 Completed; job theo Owner có 385 Failed PaymentException, 2 Failed TaskCanceledException, 1 Pending PaymentException. Đây là snapshot động, không phải số liệu nghiệm thu sản phẩm.

GET Sandbox từ cấu hình server: success, 53 rows, 53 record lưu khớp strict comparison; không có field mismatch trong lần đọc. `final-acceptance/sepay-readonly-diagnostic.json` không lưu raw giao dịch.

Chẩn đoán scope Owner: một profile liên quan có storedHasToken=true, storedHasWebhook=true, storedVerified=true; giải mã ProtectedSecrets bằng purpose hiện có ném **CryptographicException**, ApplyOwnerAsync tắt profile → ModeJob ném **sepay_disabled**. `final-acceptance/sepay-owner-diagnostic.json`. Đây là lỗi cấu hình/keyring hoặc dữ liệu secret được bảo vệ trong môi trường hiện tại; chưa xác định được khóa mất, purpose/application discriminator khác hay secret hỏng. Không chứng minh mọi lỗi lịch sử có cùng nguyên nhân. Không có bằng chứng regression từ Conditional Financial Clause: nhánh lỗi nằm trước polling/ledger/clause. Không tự ghi lại secret để che lỗi.

## 6. Bằng chứng thực thi và file thay đổi

TRX mới, giữ riêng từng lượt:

- `tests/backend/BHome.IntegrationTests/TestResults/final-acceptance-workflows.trx`: 6 PASS / 3 FAIL ở lượt fixture đầu; FAIL không được đếm PASS.
- `final-acceptance-recheck.trx`: 2 PASS / 1 FAIL; source shared và trước activation được khép, legacy còn thiếu deposit như mô hình hiện có.
- `.tools/final-acceptance-remaining-results/*.trx`: Holding và legacy PASS; UI locator và Renewal thiếu cấu hình template FAIL.
- `final-acceptance-ui-renewal-provider.trx`: Renewal và during-provider PASS; UI locator FAIL.
- `final-acceptance-ui-and-shared.trx`: shared với assertion nguồn/receipt PASS; UI trùng tên fixture FAIL.
- `final-acceptance-owner-web-final.trx`: FAIL tại Tenant API login 403 do context chứa cookie Owner; đã tách cookie context ở harness, không tắt CSRF.
- `final-acceptance-owner-web-isolated-auth.trx` và `final-acceptance-owner-web-drawer.trx`: FAIL do locator hàng sau reload/drawer. API evidence đã ghi ký Owner/Tenant và GET readiness, nhưng không có bằng chứng UI activation thành công. Lượt drawer cuối: 0 PASS / 1 FAIL / 0 SKIP. Không bỏ qua lỗi harness để gọi toàn bộ UI PASS. Screenshot `failure.png` là bằng chứng thất bại cuối; ảnh 01–04 là các bước đã đi qua, không phải toàn bộ hành trình PASS.
- Các lượt filter sai, Docker tắt, file DLL bị testhost giữ không tính kết quả nghiệp vụ. Không cộng số lượt chạy lại thành số case độc lập.

Thay đổi nghiệm thu: thêm `Contracts/FinancialClauseAcceptanceTests.cs`, `Compact24/FinancialClauseHoldingAcceptanceTests.cs`; thêm assertion/evidence tùy chọn vào `Compact24/AnonymousSigningTests.cs`; scripts `Test-FinancialClauseApiBrowser.mjs`, `Inspect-FinancialClauseSePayRetry.ps1`, `Render-FinancialAcceptance.py`; diagnostic cục bộ trong `.tools/financial-clause-diagnostics/`. Không thêm dependency production. Có một lỗi compile DTO trong test ban đầu đã sửa. `git diff --check` các file liên quan đã chạy exit 0.

## 7. Kết luận nghiệm thu

**Functional Acceptance: NO** cho toàn bộ yêu cầu FINAL ACCEPTANCE, dù CASE 03 backend đã PASS. Còn thiếu source allocated-partial thực sự, E2E lưu MainDraft hoàn toàn qua UI, kiểm tra signed-file theo provider thật và xác nhận nội dung hoàn cọc trong template.

**Production Readiness: NO.** Provider production/atomicity bên ngoài, bank production, MinIO production, deploy, full suite/performance và sửa cấu hình secret Owner đều NOT RUN. Không push/merge/deploy hoặc sửa template gốc để đạt nghiệm thu.

Tại thời điểm chốt báo cáo không còn lượt nghiệm thu chạy nền của tác vụ. File cấu hình browser tạm chứa tài khoản tổng hợp được xóa trong finally. `node --check scripts/Test-FinancialClauseApiBrowser.mjs` exit 0; không coi syntax check là browser PASS.
