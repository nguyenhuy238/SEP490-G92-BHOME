# Phase 3.1 — Dynamic Holding Payment Deadline & Lifecycle

Ngày 04/12/2026. Nhánh `member/Long`. Working tree có thay đổi từ các phase và nhiệm vụ khác; được giữ nguyên. Không commit hoặc push.

## Truy xuất yêu cầu

- Phase 3.1 §§4–8, 10–13, 15: Draft/signing/payment/deadline/expiry lifecycle, trusted occurrence timestamps, JOB-05, PDF và concurrency.
- SRS references được nêu trong project brief: UC-14/15, GBR-01/03/04/10/18, DBR-02, JOB-05; bảo toàn Phase 2/2.1 conversion/settlement.
- Affected areas: `ContractHoldingService`, `ContractChargeSnapshot`, `ContractSigningService`, `AnonymousContractSigningService`, Compact24 `NativeContractSnapshot`, payment allocation/SePay, expiry processor, Holding PDF renderer, shared ContractView.

## Đã triển khai trong working tree

- Lifecycle evidence được lưu riêng khỏi `OperatingPolicySnapshot` và immutable price/document hash, như typed field trong versioned `contracts.history` JSON state. Không migration hay timestamp giả thêm vào bảng.
- Signing completion qua standard signing callback và anonymous acceptance ghi `BothPartiesSignedAt`/`PaymentDeadlineAt` một lần từ signature evidence và policy snapshot. Retry không reset timestamp.
- Backend ContractView/shared client type thêm policy schema, HoldingDays, PaymentDeadlineHours và lifecycle timestamps. Dynamic Draft payload schema 2/null expiry support được chuẩn bị.
- Dynamic payment guards dùng payment deadline; SePay checks trusted provider `OccurredAt`, lifecycle confirmation runs after ledger allocation inside the transaction. Manual verification uses backend `VerifiedAt` and rejects verification after deadline. Native deposit allocation validation checks the dynamic deadline.
- `DepositEntriesAsync` Compact24 mapping нь receipt/allocation ledger-ээс verified records сэргээдэг.
- JOB-05 query-д dynamic payment deadline candidates нэмэгдсэн; lock авч дахин уншаад overdue unpaid contract cancel, invitations revoke, received amount байвал `PendingManualReview` evidence, audit үүсгэнэ. Active expiry existing Phase 2.1 branch-д үлдэнэ.
- Default dynamic Holding PDF нь holding-expiry хуучин DOCX renderer-ээс тусдаа relative hours/days нөхцөл render хийнэ; custom binding илэрвэл `dynamic_holding_custom_template_unsupported` буцаана. Signed PDF/hash өөрчлөхгүй.
- Гэвч dynamic creation feature flag `false` тул Draft одоогоор `409 dynamic_holding_lifecycle_not_ready` хэвээр.

## Үлдсэн blockers

1. No native PostgreSQL Phase 3.1 lifecycle test has passed. Existing `DynamicHolding...` test cases are skipped by current `CompactPostgresFact` environment condition; the requested signing/payment/expiry races, webhook late callback, duplicate job and persistence readback are not covered here.
2. Payment deadline Job SQL/query and cancellation/review branch were not executed against PostgreSQL; notification enqueue has not been verified. Do not enable dynamic Draft.
3. Dynamic PDF output has not been rendered and visually/content checked against acceptance. Custom-template rejection path and Tinos font resource have not been integration-tested. Legacy/custom Holding document regression has not been run.
4. Manual verification cannot independently establish bank transaction occurrence time from `DepositInput`; endpoint does not carry a trustworthy statement timestamp. It only accepts during backend deadline and records backend verification time. Late/ambiguous receipts need provider/owner manual review; no refund/forfeiture is automated before Holding Active.
5. Pending-signature Drafts have no approved signing timeout. They may remain open indefinitely; no new timeout was invented. Room is not `OnHold` before full verified payment. Signing checks existing inventory guard, but native concurrent room conflict behavior still needs PostgreSQL race tests.
6. Dynamic expiry records review evidence but user notification/outbox behavior and complete room release audit for payment-deadline cancellation remain to be verified/finished.

## Checks executed

- Completion follow-up: added a narrowly scoped test switch `HoldingDraft:DynamicLifecycleTestEnabled`. `ContractService.HoldingPreparationAsync` reports the gate enabled only when `IHostEnvironment.EnvironmentName == "Testing"` and the explicit switch is true; missing config/default false and all other environments remain disabled. The decision is centralized in `HoldingPolicyRules.DynamicDraftEnabled`.
- Gate unit matrix: `dotnet test ...Application.UnitTests.csproj --no-build --no-restore --filter FullyQualifiedName~HoldingPolicyPhase3Tests` — **PASS**, 37 passed, 0 failed/skipped. Cases cover Testing true/false and Development, Staging, Production with switch true.
- Rebuild after gate changes: `dotnet build tests/backend/BHome.IntegrationTests/BHome.IntegrationTests.csproj --no-restore` — **PASS**, 0 warnings/errors (includes BHome.Api).
- This test switch is not yet exercised by a native HTTP test, and the previously failing template/workflow fixtures have not yet been repaired. Do not enable dynamic Draft in any deployed environment.

- Docker Desktop / PostgreSQL 16 availability was confirmed. The Phase 2 disposable runner sets `BHOME_COMPACT24_TEST_ADMIN`; `CompactPostgresFact` skips only when that environment variable is absent. The project dev PostgreSQL container was not used.
- A manually isolated loopback `postgres:16-alpine` container with a random password was used to execute the existing integration assembly. `DynamicHoldingFinalHttpAndExpiryChecks` — **FAIL** before lifecycle: the test's assigned custom Holding DOCX lacks required placeholder data (`contract_template_placeholder_data_required`). This is not signing/payment/expiry evidence.
- Native regression filter `HoldingConversionPhase2Tests|HoldingExpiryPhase21Tests|HoldingPaidExpiryPhase21Tests|Phase3NativeDynamicPolicyVersioningScopedQuotesAndProductionGate` — **FAIL**, 2 tests failed. The phase 3 policy test expected HTTP 409 but received 400 for its malformed synthetic draft payload. The paid Phase 2.1 expiry workflow failed earlier at signing/payment instructions with `invalid_holding_terms`; it did not reach expiry assertions. Other selected tests did not match the current built assembly.
- A first call through the repository Phase 2 script used `pwsh`, which is unavailable; the call did not run. Its subsequent `powershell` rebuild did not complete within the execution window and was stopped; both exact disposable containers were stopped. No build result is claimed from that attempt.
- `dotnet build tests/backend/BHome.IntegrationTests/BHome.IntegrationTests.csproj --no-restore` — **PASS**, 0 warnings/errors. Then a fresh native run against a unique disposable PG16 container executed 4 selected cases (both dynamic conversion theory rows + final HTTP/expiry + Phase 3 policy gate): **0 passed, 4 failed**. The Phase 3 policy case reached line 58 and the low-deposit request returned a different 409 code than the test expected; all three dynamic workflow cases failed at DOCX placeholder-data validation before reaching lifecycle. These results use the just-built assembly.
- No source-level application/test changes were made in this completion turn; only this report was updated. The native failures need code/test-fixture repair and rerun before lifecycle acceptance.

- `dotnet build src/backend/BHome.Api/BHome.Api.csproj --no-restore` — PASS, 0 warnings/errors (after current edits).
- `dotnet test ...IntegrationTests.csproj --no-restore --filter FullyQualifiedName~HoldingPolicyPhase3Tests` — previous report: build PASS; 0 matched (there is no Phase 3.1 lifecycle test class).
- Previous run without `BHOME_COMPACT24_TEST_ADMIN` skipped selected CompactPostgres tests. Later PG16 runs with the disposable admin setting executed the dynamic HTTP and policy regression cases; results were **FAIL** as detailed above. No lifecycle, payment-deadline expiry, PDF, concurrency, or rollback acceptance test passed in this turn.
- `git diff --check` — PASS; only existing CRLF normalization warnings reported on unrelated/other dirty files.
- Focused unit regression: `dotnet test ...Application.UnitTests.csproj --no-restore --filter "FullyQualifiedName~HoldingPolicyPhase3Tests|FullyQualifiedName~HoldingExpiryDispositionTests|FullyQualifiedName~HoldingConversionPhase2Tests"` — PASS, 35 passed. Client-core build, Owner Web typecheck, and Mobile typecheck — PASS. Real provider, visual PDF, PostgreSQL migration/query, and race scenarios for this phase — NOT RUN.

## Readiness

**Dynamic Draft enabled: NO.** **Ready for Phase 4: NO.** **Production-ready: NO.** Complete PostgreSQL integration coverage, fix/report remaining job/payment review gaps, and verify rendered PDF before reconsidering the guard. Do not begin Phase 4 from this incomplete phase.


