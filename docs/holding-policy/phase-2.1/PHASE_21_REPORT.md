# Phase 2.1 Holding expiry và hủy conversion

Nguồn quyết định: yêu cầu Phase2.1 trong phiên ngày 04/12/2026, UC-14/15, GBR-03/10/18, JOB-05. Áp dụng riêng deadline không hoàn thành Main; không đổi OwnerCannotProvideRoom refund. Đây là working tree member/Long, có thay đổi từ các nhiệm vụ trước; không commit/push hoặc triển khai Phase3.

## Implementation

Expiry job giữ transaction và lock order Payment Ledger → Location → Room. Sau khi khóa, đọc lại thời điểm và source/Main. Main đã Active được giữ nguyên. Source Converted không nằm trong query expiry. Main Draft/PendingSigning/PendingActivation chuyển Cancelled với reason `HoldingDeadlineMissed`; Holding chuyển Expired; giải phóng Room khi không có active binding khác. Không xóa hợp đồng, tài liệu, receipt, allocation gốc hoặc reseal signed hash.

```mermaid
flowchart TD
  A[JOB05 nhận Holding đến hạn] --> B[Ledger Location Room locks và re-read]
  B --> C{Main Active hợp lệ?}
  C -->|Có| D[Giữ Main và Room Occupied]
  C -->|Không| E[Holding Expired; Main chưa Active Cancelled]
  E --> F[Revoke invitations; clear OTP và session hashes]
  E --> G[Append expiry financial disposition và audit]
  G --> H[Holding forfeiture; additional deposit và rent PendingManualReview]
  E --> I[Room Available nếu không còn active binding]
  G --> J[Notification publisher gửi thông báo deduplicated]
```

## Persisted state và tiền

Không thêm bảng/cột/migration. Dùng `ContractSettlementReview` trong JSON settlement hiện có, version `HoldingExpiry/v1`, decision `HoldingExpiryDisposition`, ledger reference theo Holding. Snapshot chứa số giữ chỗ không hoàn lại, verified cọc đóng thêm, verified rent, tổng cần hoàn/đối soát, source payment/allocation IDs và timestamp. Ghi cùng transaction expiry cho cả Holding và Main; job chạy lặp không tạo thêm vì status đã terminal và review được kiểm tra.

Allocation nguồn giữ nguyên append-only để audit. Credit không còn có hiệu lực sử dụng trên Main Cancelled; disposition ghi `HoldingCreditEnded=true`; source Expired và source-allocation guard ngăn cấp lại sang Main khác. Scalar AppliedHoldingDeposit/hash vẫn là dữ liệu lịch sử, không được chỉnh thành 0 để giả cân bằng sổ.

Tiền giữ chỗ lấy receipt allocations VERIFIED tới Holding. Cọc/rent đóng thêm chỉ tính allocations có source_payment_id JOIN payments VERIFIED tới Main, không cộng source-deposit Holding lần nữa. AdditionalDeposit + InitialRent ghi `RefundOrReviewRequired`, status `PendingManualReview`; Settled=false khi còn tiền đóng thêm. Không tạo chuyển khoản/refund completed. Financial report thêm Holding expiry forfeiture, độc lập khoản đóng thêm.

Refund workflow hiện có không có nguồn hoàn tiền khái quát cho initial rent của Main Cancelled do Holding expiry. Bản này ghi nhận nghĩa vụ chờ xử lý có source/audit/UI; chưa cung cấp một command duyệt/thực thi/hoàn tất khoản refund này. OwnerCannotProvideRoom tiếp tục workflow hoàn tiền cũ. Không gọi PendingManualReview là đã hoàn tiền.

## Guards và quyền

- Preparation và conversion kiểm tra ngày bắt đầu thuê tại 00:00 Asia/Ho_Chi_Minh phải trước HoldingExpiryAt, không tự sửa ngày hoặc gia hạn.
- Main initial QR không cấp mới trên Main Cancelled hoặc nguồn expired khi Main chưa Active.
- Main initial allocation recheck source/expiry; webhook tới sau hủy giữ verified receipt theo existing ManualReview, không activate.
- Owner direct deposit verification không nhận mới cho Main chưa Active khi source không còn hợp lệ; deposit-position không cấp mã cho Cancelled/Expired.
- Signing OTP/callback outcome không cập nhật contract terminal; invitation và session hash bị revoke/xóa khả năng sử dụng, không xóa history.
- Activation giữ toàn bộ signature/identity/payment/effective-date/source guards.
- Contract detail trả disposition cho Owner/Tenant được Load scope cho phép; Staff chỉ nhận reason, không nhận breakdown tài chính/IDs.

Main Active vẫn có thể sử dụng payment/advance flow cũ dù source đã Converted; source expiry guard chỉ áp Main chưa Active. Không tính lại nghĩa vụ hoặc tài liệu Main cũ.

## UI và notification

Shared `holdingExpiryMessages` hiển thị reason và ba loại tiền theo response backend. Owner Web detail hiển thị warning; RentalContractFlow Mobile terminal return chỉ thông tin, không render ký/payment/activation; TenantRoomScreen hiển thị reason/tình trạng chờ xử lý khi contract detail có dữ liệu này. Màn list chưa có detail không được suy luận số tiền từ scalar cọc.

Notification publisher consume audit `HoldingExpiryForfeitureRecorded`, gửi in-app/push qua writer hiện có với key Holding+recipient. Owner/Tenant nhận nội dung chung không chứa số tiền/PII; Staff thông báo ngắn. Chưa có screenshot/device QA cho thay đổi này; không coi component test là bằng chứng layout thiết bị.

## Files thay đổi trong Phase2.1

- Backend mới: `Services/Contracts/HoldingExpiryDisposition.cs`, `BackgroundJobs/Contracts/HoldingConversionExpiry.cs`.
- Expiry: `BackgroundJobs/Contracts/ContractExpiryProcessor.cs`.
- Contract guards/view: `ContractHoldingService.cs`, `ContractService.cs`, `ContractWorkflowService.cs`, `ContractSigningService.cs`, `AnonymousContractSigningService.cs`, `HoldingConversionRules.cs`, `MainDraftService.cs`, `DTOs/Contracts/ContractContracts.cs`.
- Payment guards: `Repositories/PaymentsDebt/MainInitialPayments.cs`, `MainInitialPaymentLedger.cs`, `Services/PaymentsDebt/DepositReceiptAllocation.cs`.
- Finance/notifications: `Repositories/Finance/FinancialReportSettlements.cs`, `BackgroundJobs/Notifications/CompactNotificationEvents.cs`.
- Client: `packages/client-core/src/contracts.ts`; Owner Web `ContractDetailPanel.tsx`; Mobile `RentalContractFlow.tsx`, `TenantRoomScreen.tsx`.
- Tests mới: `HoldingExpiryDispositionTests.cs`, `HoldingExpiryPhase21Tests.cs`, `HoldingPaidExpiryPhase21Tests.cs`; cập nhật `HoldingConversionPhase2Tests.cs` và `AnonymousSigningTests.cs` cho kỳ vọng expiry/paid-before-activation mới.

## Kiểm thử và giới hạn

Backend build: PASS, 0 warnings/errors. Application unit chọn 133 PASS (gồm 3 dòng dữ liệu A/B/C phân biệt 600k forfeiture với 0/2.4m/5.4m cần xử lý); Web 31 PASS; Mobile 17 PASS; Web/Mobile typecheck PASS. Native core 17 PASS, 0 FAIL/SKIP: Phase21 statuses/no Main/Active/rollback/paid rent + Phase2 regression + OwnerCannotProvideRoom + sandbox activation. Các lần chạy lại paid-rent được ghi riêng, không cộng vào tổng test độc lập.

Late payment rerun: **1 PASS**, xác nhận receipt VERIFIED và không allocation trên Main Cancelled. Assertion ban đầu dùng raw bank reference thay cho khóa SePay đã băm; đã sửa assertion và chạy lại, không sửa production receipt logic. Exact commands, ma trận 20 yêu cầu, giới hạn và lần thử lỗi: [TEST_RESULTS.md](TEST_RESULTS.md).

Native evidence: receipt Holding 600k còn nguyên; Main extra deposit 2.4m PendingManualReview; source allocation còn đúng một; invitations revoked và OTP/session null; lặp/đồng thời expiry jobs tạo một disposition; source/Main status và Room đúng. Rollback inject trigger chỉ trong disposable PostgreSQL: throw khi lưu Expired làm rollback Main Cancelled, reviews và room; bỏ trigger rồi retry thành công.

OwnerCannotProvideRoom test vẫn chạy workflow refund trước đó. Case C bộ số 600k + 5.4m được kiểm bằng unit snapshot; native paid-rent scenario dùng số tiền của existing signing fixture, không giả gọi đó là E2E chính xác bộ số 600k. Final native rerun 1 PASS: activation HTTP chạy đồng thời expiry tại thời điểm quá hạn, activation trả 409 và Main Cancelled, tiền thuê PendingManualReview; late receipt vẫn VERIFIED, không allocation. Evidence `test-results/native-paid-race.trx`. Race sát lúc deadline thay đổi với provider đang in-flight, late signing provider callback đầy đủ, mọi tổ hợp shared/advance và finance dashboard accuracy toàn bộ chưa được chứng minh bởi tập test hẹp này.

Không dùng DB nghiệp vụ; runner Phase2 tạo PostgreSQL16 disposable riêng. Docker ban đầu unavailable, đã khởi động Desktop và chạy lại. Lỗi analyzer/local variable trong test được sửa trước native PASS. Không nới production validation cho fixture.

## Readiness

**Ready for Phase 3: NO.** Lifecycle pending Main nay kết thúc bằng Cancelled, credit không thể tái sử dụng và tiền đóng thêm có disposition chờ xử lý. Tuy nhiên hoàn tất nghiệp vụ đối soát/refund initial rent trên Main Cancelled còn cần workflow hành động được duyệt/kiểm thử; chưa được báo completed. Còn thiếu full concurrency/late-provider/visual acceptance. Không bật Dynamic Holding Policy hay tuyên bố production-ready.
