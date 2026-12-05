# Phase 1 Phân tích ảnh hưởng Dynamic Holding Contract Policy

Ngày đánh giá: 04/12/2026. Nhánh: `member/Long`. Phân tích working tree hiện tại, bao gồm thay đổi có sẵn; không phải kết luận trên một release đã duyệt. Chỉ bổ sung báo cáo và bằng chứng kiểm thử; không sửa source, test, schema, dữ liệu, Ledger hoặc Template Engine; không commit/push.

## A. Executive Summary

1. **Tiền và thời hạn cố định ở backend**: `ContractService.HoldingPreparationAsync`, `src/backend/BHome.Api/Services/Contracts/ContractHoldingSettingsService.cs:51`: lấy RENT hiệu lực ngày nghiệp vụ, truncate VND, trả `HoldingDeposit = MonthlyRent`; `EndDate = Today.AddMonths(1)`, hết hạn lúc 00:00 UTC+7 ngày kết thúc. `HoldingSettingsData.SetForOwnerAsync`, `Repositories/Contracts/HoldingSettingsData.cs:67` ghi `HoldingMonths=1`, `DepositRentMonths=1m`. UI Owner cũng ghi cứng các nhãn này.
2. **Conversion hỗ trợ khoản khấu trừ nhỏ hơn cọc**, có bằng chứng unit test chạy thật với khoản lịch sử 2 triệu và credit 1 triệu. Nhưng quy tắc xác định cọc Main chưa độc lập: `ConvertHoldingAsync`, `Services/Contracts/ContractHoldingService.cs:312` bỏ qua số cọc client và đặt `main.RequiredDeposit = Math.Max(holding.RentAmount, holding.RequiredDeposit)` tại dòng 340. Không thể kết luận hỗ trợ mọi cấu hình chỉ vì DTO có Amount.
3. **Giữ chỗ 500.000, thuê 3.000.000**: theo code, Main cọc 3.000.000, credit 500.000, thiếu 2.500.000; initial checkout một kỳ cần 5.500.000 nếu không có chia sẻ nghĩa vụ/receipt trước. Chuỗi A chính xác này **NOT RUN** vì luồng tạo Holding hiện từ chối 500.000 khi RENT là 3 triệu. Các test khấu trừ số tiền khác đã PASS, không thay thế E2E A.
4. **Giữ chỗ 4 triệu, cọc mong muốn 3 triệu**: conversion hiện nâng cọc Main thành 4 triệu và chuyển toàn bộ 4 triệu; không tạo khoản dư 1 triệu. Nếu giữ yêu cầu cọc Main 3 triệu thì đây là **NEEDS BUSINESS DECISION**; không được gọi việc nâng cọc là xử lý tiền dư. Ledger conversion riêng sẽ reject nếu received lớn hơn requiredDeposit.
5. **Không cần viết lại Payment Ledger** cho fixed/percentage và credit không vượt cọc. Ledger đã có receipt, allocation, chống reuse, remaining deposit. Cần giữ các guard và kiểm thử integration. Nếu chọn xử lý tiền dư tùy ý, phải đánh giá riêng nghiệp vụ allocation/refund; không mặc định ledger hiện đáp ứng.
6. **Có thể mở rộng JSONB không cần thêm cột**, nhưng chưa thể cam kết “không migration” cho toàn feature: cần kiểm tra constraint/trigger mới nhất và quyết định ngày Main, cọc Main, số tiền tối đa. Không migration/data update trong Phase 1.
7. Regression lớn nhất: ngày Main kế thừa ngày Holding; cọc Main dùng max; Mobile gọi tiền Holding là cọc đảm bảo; stale policy; snapshot/hash; conversion đã phân bổ nhưng Main chưa active thì Holding hết hạn; payment exact/manual partial; lịch sử JSON; room/shared checkout và advance rent.
8. **Có thể giữ nguyên Template Engine**: `ContractTemplateData.Holding`, `Integrations/Contracts/TemplateEngine/ContractTemplateData.cs:60` nhận tiền từ `c.RequiredDeposit`, expiry từ `c.HoldingExpiryAt`; Main nhận `Contract.SecurityDeposit` từ required deposit tại dòng 42. Phải regression dữ liệu bind/PDF và nội dung điều khoản, không phân tích lại recognizer/upload DOCX.

**Ready for Phase 2: NO** đối với triển khai đầy đủ. Có thể review thiết kế sau khi chốt các quyết định ở G; không triển khai trong báo cáo này.

## Phạm vi, nguồn và traceability

Yêu cầu trực tiếp trong tệp đính kèm là nguồn cho phạm vi phân tích, chưa phải quyết định cho các policy còn mở. Ánh xạ theo AGENTS.md: BF-03/BF-04, UC-13..16, GBR-01/02/04/10/18, DBR-02, BF-06/UC-22..25, JOB-03/05, OQ-03; các nhánh hoàn tiền còn liên quan OQ-01/02/05. Không thêm quyền Staff hoặc quyết định tài chính mới.

Đã xác minh có các bản DOCX Report 1..4 trong `docs/reports`; tên/version không hoàn toàn trùng mục lục AGENTS. Đã trích xuất văn bản nguyên bản `BHome_Report-3_Software Requirement Specification.docx`: UC-14 đoạn 1649–1687; UC-15 đoạn 1689–1725; JOB-05 đoạn 3356–3366; GBR-03/04/10/18 và OQ-03. Số đoạn là thứ tự paragraph trong XML, gồm bảng, không phải số trang. Xem SRS_EXTRACT.txt. UC-15 bước 11–14 đòi eligible Holding credit và remaining initial payment; OQ-03 vẫn Open; không có căn cứ từ các đoạn này để tự phê duyệt fixed amount, deadline hoặc surplus. Nguồn kỹ thuật đọc: `docs/api/PAYMENTS.md` (đặc biệt dòng 128), `docs/development/MAIN_INITIAL_PAYMENT_UI_2026-11-18.md`, code và test liệt kê trong phụ lục. Tài liệu coverage tháng 11 mô tả approval bắt buộc nhưng code/test hiện cho ký rồi activate không cần approval riêng khi có bằng chứng Owner ký: báo cáo dùng code để mô tả **hiện trạng**, không sửa yêu cầu để khớp code. UC-15 postcondition yêu cầu Owner confirms activation trong khi có automatic worker; cần đối chiếu quyết định đã duyệt về delegated activation trước release, không thay nhánh này trong Phase 1.

| Hành vi cần đánh giá        | Source/ID                | Thành phần                            | Acceptance cần giữ                                                             |
| --------------------------- | ------------------------ | ------------------------------------- | ------------------------------------------------------------------------------ |
| Owner-wide versioned policy | Yêu cầu mục 3, GBR-01/18 | Settings DTO/service/JSONB            | Chỉ Owner; version stale 409; lịch sử bất biến                                 |
| Quote và draft              | UC-13..16, DBR-02        | Preparation/CreateHolding             | Giá/ngày/version phải được backend kiểm tra lại; không reserve phòng khi Draft |
| Ký + tiền rồi OnHold        | GBR-04/10                | Signing, HoldingReadiness, activation | Thiếu ký/tiền/hết hạn không activate                                           |
| Credit sang Main            | BF-06, GBR-18            | HoldingLedger, initial ledger         | Không dùng lại tiền, không double count, đủ phần cọc thiếu + tiền thuê         |
| Cancel/expiry               | JOB-05, OQ-03            | ExpiryProcessor, cancellation/refund  | Không tự hoàn tiền; giữ history; kiểm tra race                                 |

Phương pháp: tìm trên repository theo Holding/policy/conversion, phép tính và AddMonths, rồi đọc đường gọi đang chạy ở backend, Owner Web, ứng dụng Mobile dùng chung Owner/Staff/Tenant, shared client, migrations và test. Các ví dụ billing/renewal dùng AddMonths không bị coi nhầm là hardcode Holding. Không tuyên bố đã chứng minh mọi nhánh runtime chỉ từ tìm kiếm tĩnh.

## B. Current Business Flow

```mermaid
flowchart TD
  A[Owner PUT holding-settings terms + expectedVersion] --> B[JSONB current + versions + history + audit]
  B --> C[Owner/Staff chọn Room và GET holdings/preparation]
  C --> D[RENT theo Today; deposit = RENT; expiry = Today + 1 tháng]
  D --> E[POST holdings kiểm tra lại version tiền ngày terms trong room transaction]
  E --> F[Holding Draft; snapshot và hash; Room Available]
  F --> G[Owner approval riêng hoặc bằng chứng Owner ký]
  G --> H[Sinh tài liệu và ký hai bên; PendingSigning rồi PendingActivation]
  H --> I[Bank receipt verified và allocation đủ đúng RequiredDeposit]
  I --> J[Price lock; readiness; Owner hoặc worker activate]
  J --> K[Holding Active; Room OnHold]
  K --> L[POST holding-conversion; Main Draft; cấp credit ngay]
  L --> M[Ký Main; checkout cọc còn thiếu + thuê kỳ đầu]
  M --> N[Backend recheck và activate Main]
  N --> O[Main Active; Holding Converted; Room Occupied]
  K --> P[Owner cancellation hoặc JOB expiry]
  P --> Q[Release phòng nếu hợp lệ; disposition/refund review; giữ history]
```

### Cấu hình, DTO, version và snapshot

`users.business_profile.holdingContractPolicy` được đọc/ghi trực tiếp bằng SQL JSONB bởi `HoldingSettingsData` (dòng 13, 44, 51). Envelope đang có dạng sau; đây là cấu trúc minh họa, không phải dữ liệu người dùng:

```json
{
  "current": {
    "ownerUserId": "<owner UUID>",
    "holdingMonths": 1,
    "depositRentMonths": "1",
    "terms": "<terms>",
    "version": 1,
    "updatedAt": "<UTC>",
    "updatedByUserId": "<actor UUID>"
  },
  "versions": ["<các object HoldingSettings đầy đủ theo version>"]
}
```

Request hiện chỉ `Terms` (required, max 12000), `ExpectedVersion` (>=0); response `HoldingSettings` có các field trên; `HoldingPreparation` thêm room/location, version, start/end/expiry, monthlyRent/holdingDeposit/terms. Decimal response ghi dạng string. Xem `DTOs/Contracts/HoldingSettingsContracts.cs:7`; client đồng bộ ở `packages/client-core/src/holdingSettings.ts:3`.

Save: `SetForOwnerAsync:53` mở transaction, advisory lock Owner, `users FOR UPDATE`, đọc lại current; mismatch version báo `holding_settings_changed_reload`. Nếu terms y hệt thì không tăng version. Nếu thay đổi: tạo settings version +1, append versions, cập nhật một JSONB path, append `users.history` sự kiện GlobalHoldingPolicyConfigured và `SecurityAuditWrites.AppendAsync`, commit. Phase sau phải mở rộng so sánh no-op sang mọi field tiền/thời hạn; giữ chỉ so terms sẽ làm mất cập nhật.

Routes global ở `Controllers/Contracts/ContractsController.cs:46`; routes location cũ đọc/ghi cùng policy Owner-wide, vẫn kiểm tra scope. `GetForLocationAsync` trong Compact24 đòi toàn hệ thống có đúng một Owner (query LIMIT 2), không resolve Owner riêng theo Location; nhiều Owner sẽ `holding_owner_scope_unavailable`. Đây là giới hạn hiện trạng, không mở rộng multi-Owner trong phase này.

Draft gọi preparation lại **bên trong transaction Room** và so settingsVersion, RENT, tiền, ngày, expiry, terms (`ContractHoldingService.cs:90`). Nếu Owner đổi trước lượt đọc lại: 409 `holding_configuration_changed_reload`. Hai workflow dùng lock khác nhau (Owner vs ledger/Location/Room), nên không chứng minh policy không thể đổi sau lượt đọc cuối trước commit Draft. Draft đã lưu vẫn nhất quán snapshot cũ; cần quyết định có chấp nhận điểm chốt tại lần đọc validation hay buộc “latest-at-commit”. Không có căn cứ nói expectedVersion một mình khóa cả hai workflow.

Snapshot thực tế: scalar Contract giữ RentAmount, RequiredDeposit, StartDate/EndDate/HoldingExpiryAt, Terms; `ContractChargeSnapshot.Store:84` lưu HoldingPriceSnapshot gồm tiền/ngày/charges/trigger/lockedAt và HoldingSettingsVersion; `Seal` hash các trường hợp đồng (`ContractService.cs:124`). Không lưu toàn bộ object policy cấu hình vào contract; policy version có thể tra lịch sử, giá trị kết quả đã được đóng dấu. Phase sau nên thêm metadata tính toán/version vào snapshot có version, không tính lại hợp đồng cũ.

### Trace từng chặng

Backend paths dưới đây tương đối với `src/backend/BHome.Api/`.

| Bước                | Entry/service và input → output                                                                                      | State và tiền                                                             | Boundary/validation                                                                                                                   |
| ------------------- | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Configure        | ContractsController:46 → ContractHoldingSettingsService:21 → HoldingSettingsData:51; terms/version → current/history | Không sửa Contract/Room/tiền                                              | Owner; Owner lock + row lock; audit cùng transaction                                                                                  |
| 2. Chọn phòng       | Owner Web ContractDraftDialog; Mobile HoldingRoomPicker/ContractDraftForm                                            | Chưa reserve                                                              | Backend vẫn ScopeRoom, Available/capacity                                                                                             |
| 3–5. Preparation    | HoldingPreparationAsync:51; roomId → quote                                                                           | MonthlyRent=HoldingDeposit; Today tới AddMonths(1)                        | Owner/Staff scope, policy và RENT bắt buộc; read không khóa policy                                                                    |
| 6–7. Draft/snapshot | CreateHoldingAsync:57; HoldingDraftInput + idempotency key → ContractId                                              | Draft; Room Available; chưa receipt/allocation                            | InTransactionAsync(Room); kiểm tra residents/signers/overlap/cấu hình; Seal/audit/Remember; bind template nếu bật                     |
| 8. PDF              | HoldingDepositRenderer; ContractSigningService; DynamicMainTemplateBinding khi bật                                   | Giá trị persisted, chưa tạo tiền                                          | Private storage, document/hash; lỗi document không biến thành paid                                                                    |
| 9. Ký               | RequestSigningAsync/SyncSigningAsync; AnonymousContractSigningService với Internal                                   | PendingSigning → PendingActivation; Room chưa OnHold                      | Kiểm tra bằng chứng/signature/hash; giá được check trước Owner ký; Internal/provider là nhánh thực có, chưa kết luận hợp chuẩn GBR-04 |
| 10–11. Thanh toán   | SePayService hoặc Owner VerifyDepositAsync:331                                                                       | payments VERIFIED + deposit allocation; partial manual có thể tồn tại     | Origin/signature xử lý ở integration; exact auto; manual không vượt remaining; bank-reference claim và transaction                    |
| 12. Giữ phòng       | LockHoldingPriceAsync:32; ActivateHoldingReadyAsync:250                                                              | Holding Active, Room OnHold; không tạo receipt mới                        | Đủ hai chữ ký + deposit đúng bằng yêu cầu + chưa expiry + no conflict; lock và audit                                                  |
| 13a. Convert        | ConvertHoldingAsync:312 → CompactContractHoldingLedger.ApplyAsync:16/PersistAsync:49                                 | Main Draft; Holding vẫn Active; Room OnHold; allocation chuyển cọc đã ghi | Khóa ledger/Location/Room; nguồn Active/unexpired/locked; chỉ một Main; snapshot giá cũ                                               |
| 13b. Kích hoạt Main | ContractService.Readiness:378/ActivateReadyAsync:505; initial-payment API/worker                                     | Main Active, Holding Converted, Room Occupied                             | Đủ ký, effective dates, identity, verified deposit, initial ledger satisfied; recheck source dưới lock                                |
| 13c. Cancel/expire  | CancelHoldingAsync:274 hoặc ContractExpiryProcessor:214                                                              | Cancelled/Expired; Room có thể Available; giữ tiền/history                | Owner cancel; job locked per Room; refund/disposition không parse từ terms                                                            |

**Mốc thời gian đã xác minh:** ngày bắt đầu là ngày nghiệp vụ lúc lấy quote/tạo draft, không phải lúc ký, trả tiền hay activate. Draft hôm sau phải reprepare vì kiểm tra ngày. Activate không cộng thêm thời gian; hạn đã trôi từ ngày draft. Expiry là **đầu ngày EndDate** UTC+7, không phải cuối ngày. Main conversion kế thừa cả StartDate và EndDate Holding (`337–338`); với duration 7 ngày thì code hiện sẽ tạo Main có kỳ thuê chỉ 7 ngày nếu đổi mỗi preparation. Đây là phụ thuộc Critical.

## C. Financial Data Flow và source of truth

```mermaid
flowchart LR
  R[Holding.RequiredDeposit: nghĩa vụ đã chốt] --> P[Bank receipt trong payments VERIFIED]
  P --> A[payment_allocations: source_payment_id tới Holding]
  A --> T[DepositTotalAsync: SUM verified allocations]
  T --> L[CompactContractHoldingLedger kiểm tra nhận đủ và chưa dùng]
  L --> X[payment_allocations: source_deposit_contract_id Holding tới Main]
  X --> M[Main.AppliedHoldingDeposit và allocation reference]
  X --> D[MainInitialPaymentLedger.DepositAsync]
  D --> O[OutstandingDeposit = required - allocated]
  O --> Q[Initial checkout: thiếu cọc + rent; QR/reference]
  Q --> V[Receipt verified và phân bổ cọc/rent]
  V --> S[SatisfiedAsync và ContractService readiness]
```

Không có một scalar duy nhất đại diện mọi nghĩa của “tiền giữ chỗ”:

| Ý nghĩa                                        | Nguồn và code evidence                                                                                                                                                         |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Phải trả                                       | `Contract.RequiredDeposit` được seal từ preparation, không phải live policy                                                                                                    |
| Bank receipt thực nhận được ghi trong hệ thống | `payments.amount/status/verification_data/history`; receipt chưa allocation không đồng nghĩa cọc được credit                                                                   |
| Đã xác minh cho Holding                        | `ContractRepository.DepositTotalAsync:693`: SUM payment_allocations JOIN payments status VERIFIED; legacy offline đọc DepositVerification                                      |
| Đã chuyển cọc                                  | source_deposit_contract_id → target_deposit_contract_id; `CompactContractHoldingLedger:28–46`; Main.AppliedHoldingDeposit là scalar mirror có reference                        |
| Đã hoàn/reserved                               | `ContractDepositPosition.ReadAsync:10`: refund_requests COMPLETED hoặc REQUESTED/APPROVED, kiểm tra history/evidence; không ghi đè receipt gốc                                 |
| Còn đủ điều kiện chuyển                        | ApplyAsync đòi Holding Active/unexpired/locked, tổng allocations nhận = RequiredDeposit, <= Main cọc, chưa có source allocation. Không tính bằng RENT hiện tại hoặc policy mới |

**Lưu ý kiểm soát:** ApplyAsync cộng allocations nhận, không trực tiếp trừ refund/reservation và không gọi ContractDepositPosition. Luồng refund Holding hiện chỉ cho cause OwnerCannotProvideRoom sau Cancelled, còn conversion đòi Active nên thông thường loại nhau. Không suy luận đây là cơ chế net-balance tổng quát; phải có integration negative với lịch sử hoàn tiền bất thường/reserved trước khi mở rộng. Không tự sửa ledger.

Receipt Owner trực tiếp: `VerifyDepositAsync:331` kiểm tra actor Owner, trạng thái, bank reference; chặn amount vượt `RequiredDeposit - AppliedHoldingDeposit - already`; cho xác minh từng phần nhỏ hơn còn thiếu. `NativeDepositVerification.AppendAsync:32` yêu cầu transaction, khóa ledger, chặn claimed reference; insert payments VERIFIED + deterministic allocation + history claim cùng transaction. Receipt ở đây là record ngân hàng, không có bằng chứng rằng một biên lai PDF riêng được phát hành trong conversion. Không tự đặt tên bảng deposit ledger/receipt mới.

SePay deposit: `Services/PaymentsDebt/SePay/SePayService.cs:182` yêu cầu amount đúng remaining; thiếu/thừa chuyển manual review (`payment_amount_requires_review`), không auto-credit. HoldingReadiness chặn cả insufficient và excess. Khi xác minh thủ công mới đủ thì LockHoldingPrice dùng total + incoming đúng RequiredDeposit; nhận partial không tự giữ phòng.

Conversion không tạo khoản tiền ngân hàng mới. `ApplyAsync` lấy tổng allocations nhận, đòi bằng RequiredDeposit; `PersistAsync` flush Main parent rồi ghi allocation FK-bound trong cùng transaction. `PaymentLedgerWrites.ValidateAllocationAsync:165` còn kiểm tra nguồn, quan hệ Main/Holding, cùng Room/Tenant và không tái source. DB `InitialCompact24.sql:194` unique source_holding_contract_id; payments unique provider/account/reference và effect_key dòng 460/463; allocation operation_key,line_number dòng 480. Không tuyên bố index source-deposit là UNIQUE: baseline dòng 488 chỉ là index; chống tái nguồn còn dựa lock/guard/trigger.

`ContractRepository.InTransactionAsync:539` clear state, mở transaction, khóa ledger toàn cục → advisory Location → Room FOR UPDATE, đọc lại state, flush/audit/commands, commit; exception dispose transaction rollback. `PaymentRepository.TransactionAsync:37` và deposit path dùng cùng ledger lock. `WithLockedContractAsync:61` yêu cầu caller transaction khi Compact24, không tự tạo một transaction độc lập. Cấu trúc này bảo vệ race tài chính nhưng **chưa được integration/concurrency chạy trong đợt này**.

### Conversion và activation chính xác

Endpoint `POST /api/v1/contracts/{id}/holding-conversion` (`ContractsController.cs:113`) cho Owner/Staff trong scope; service qua Mutate vào room transaction, replay theo key/payload. Client cũ gửi cọc bị overwrite bằng Holding.RequiredDeposit; Main cọc sau đó dùng max(RentAmount, RequiredDeposit). Giá thuê chính thức lấy **Holding.RentAmount và snapshot charges cũ**, không lookup lại policy phòng (`ContractHoldingService.cs:339,346–350`). `MainDraftService.PrepareAsync:90` tính advance quote cùng công thức max và verified credit.

Một Main đã chuẩn bị sẽ được trả lại khi retry key khác nếu nguồn còn Active và chưa expiry; `ux_contract_holding` chặn nhân bản DB. Holding chỉ Converted lúc **Main activate**, không lúc tạo Main Draft (`ContractService.cs:542–549`). Allocation đã được tiêu thụ từ lúc draft: không được hiểu Holding Active là tiền chưa dùng. Cancel chặn MainForHolding; expiry job không có guard MainForHolding tương ứng trong nhánh đã trace.

Với một Main đầu tiên không shared obligation, `MainInitialPaymentLedger.OutstandingAsync:43` tính requiredDeposit trừ DepositAsync (verified receipt allocations **hoặc** source-deposit allocation); rent trừ RentalAsync verified. Không cộng AppliedHoldingDeposit lần nữa trong hàm này. `ContractService.Readiness:454` dùng scalar AppliedHoldingDeposit + receipt-only DepositTotalAsync, nên cũng không cộng hai lần cùng conversion allocation.

Initial DTO có holdingCredit, verifiedDeposit, outstandingDeposit, outstandingRentAndFees, outstandingAmount. `MainInitialPayments.GetCoreAsync` tạo order `CalculationVersion=2`, charges rỗng (không tự thu phí dịch vụ lần đầu), QR dựa remaining. `MainInitialPaymentLedger.AllocateAsync:89` chia receipt thành cọc thiếu và rent, exact receipt cho một kỳ; không tự ưu tiên khi thiếu/thừa. Ngoại lệ advance rent nhiều kỳ có quy tắc riêng; shared Room/shared invoice có thể đổi nghĩa vụ, không áp dụng máy móc công thức A cho mọi phòng chung.

Readiness còn đòi initialPayments.SatisfiedAsync khi InitialPaymentRequired; `HoldingConversionInput.RequireInitialPayment` mặc định true nhưng backend vẫn nhận false cho compatibility (`ContractHoldingService.cs:336`). Test lịch sử cố ý dùng false. Nếu policy mới cần bảo đảm luôn thu thuê kỳ đầu, phải quyết định tương thích và chặn bypass ở backend, không chỉ dựa client mặc định.

## D. Impact Matrix và giả định cố định

Các path backend rút gọn từ `src/backend/BHome.Api`; số dòng là working tree ngày đánh giá. Phụ lục CODE_EVIDENCE.txt lưu excerpt có path/dòng để review.

| File/method                                                                                                  | Hiện trạng/giả định                                                                                                       | Thay đổi tối thiểu cần đánh giá                                                                                         | Rủi ro   | Phase              |
| ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | -------- | ------------------ |
| Services/Contracts/ContractHoldingSettingsService.cs:51 HoldingPreparationAsync                              | rent=deposit; AddMonths(1); Today                                                                                         | Một calculation backend từ policy, giữ kiểm tra draft                                                                   | High     | 2                  |
| Repositories/Contracts/HoldingSettingsData.cs:53 SetForOwnerAsync                                            | settings 1/1m; no-op chỉ terms                                                                                            | DTO/version JSON mở rộng, so đủ fields                                                                                  | High     | 2                  |
| DTOs/Contracts/HoldingSettingsContracts.cs:7                                                                 | input chỉ terms/version; holdingMonths không mô tả ngày                                                                   | Additive contract, default legacy rõ ràng                                                                               | Medium   | 2                  |
| Services/Contracts/ContractHoldingService.cs:90 CreateHoldingAsync                                           | reprepare rồi so toàn quote                                                                                               | Áp công thức mới trong cùng backend flow; giữ stale rejection                                                           | High     | 2                  |
| ContractHoldingService.cs:337–340 ConvertHoldingAsync                                                        | Main kế thừa ngày Holding; cọc max(rent,holding)                                                                          | Chốt ngày và cọc Main độc lập hay giữ hiện trạng; không chỉ đổi quote                                                   | Critical | Quyết định trước 2 |
| Services/Contracts/MainDraftService.cs:90                                                                    | advance quote dùng cùng max và ngày nguồn                                                                                 | Đồng bộ conversion/preview; tránh sai quote                                                                             | High     | 2                  |
| Repositories/Contracts/CompactContractHoldingLedger.cs:16 ApplyAsync                                         | nhận đủ; không cho credit > Main cọc; chưa net refund trực tiếp                                                           | Giữ ledger cho phương án A; bổ sung negative tests                                                                      | Critical | 2/3                |
| Services/Contracts/ContractService.cs:331/378/542                                                            | remaining cọc, initial flag, nguồn Holding phải còn hạn khi Main activate                                                 | Giữ financial checks; quyết định pending conversion quá hạn/false flag                                                  | Critical | 2/3                |
| Repositories/PaymentsDebt/MainInitialPaymentLedger.cs:43                                                     | có công thức cọc thiếu, không giả định đủ cọc                                                                             | Tái sử dụng; test 500k + 2.5m + 3m, shared/advance                                                                      | High     | 3                  |
| Services/PaymentsDebt/SePay/SePayService.cs:182                                                              | auto exact remaining                                                                                                      | Giữ behavior, không mở partial auto ngoài scope                                                                         | High     | 3                  |
| Repositories/Contracts/NativeDepositVerification.cs:32                                                       | manual partial, bank claim                                                                                                | Giữ behavior/receipt atomicity                                                                                          | High     | 3                  |
| BackgroundJobs/Contracts/ContractExpiryProcessor.cs:214                                                      | dùng expiry đã lưu; có thể expire Holding đã cấp credit cho Main Draft                                                    | Test race và quyết định cleanup; không tính lại live policy                                                             | Critical | Quyết định/3       |
| ContractHoldingService.cs:274; Repositories/Finance/HoldingRefundSource.cs:12                                | cancel cause enum; forfeiture hoặc refund theo cause, không parse terms                                                   | Bảo toàn logic, không tự thêm rule hoàn dư                                                                              | High     | 3                  |
| src/owner-web/.../pages/HoldingSettingsPage.tsx:125/133/261                                                  | nhãn hiện tại/lịch sử cố định một tháng                                                                                   | Form tiền/duration; history render từng version                                                                         | Medium   | 2                  |
| packages/client-core/src/holdingSettings.ts:3                                                                | type + request chỉ terms                                                                                                  | Additive fields, legacy client không reset rule mới                                                                     | High     | 2                  |
| packages/client-core/src/contracts.ts:1999 actionPayload                                                     | conversion bỏ legacy amount; gửi rent periods                                                                             | Tiếp tục backend source of truth                                                                                        | Low      | 2                  |
| src/mobile/.../holding/HoldingMainStart.tsx:155/237                                                          | gọi Holding.requiredDeposit là tiền cọc đảm bảo                                                                           | Dùng quote Main từ backend kể cả một kỳ                                                                                 | High     | 2                  |
| src/mobile/.../holding/ContractDraftForm.tsx:124/150                                                         | lấy tiền/ngày từ preparation, không tự rent=deposit                                                                       | Giữ quote refresh/stale feedback, test duration                                                                         | Medium   | 2                  |
| src/mobile/.../main/MainInitialPaymentCard.tsx:143/165                                                       | hiển thị outstandingDeposit, credit từ API                                                                                | Không cần tự tính; test thiếu 2.5m và tổng 5.5m                                                                         | Medium   | 3                  |
| Owner Web ContractDetailPanel.tsx:425; settlement/AdvanceRentPanel.tsx:17                                    | Detail hiển thị readiness.verifiedDeposit/remainingDeposit; AdvanceRentPanel đọc initial API nhưng chỉ render advanceRent | Giữ backend remaining; kiểm thử tổng checkout và trạng thái initial-payment, không coi advance panel là checkout đầy đủ | Medium   | 3                  |
| Integrations/Contracts/TemplateEngine/ContractTemplateData.cs:60                                             | scalar đã chốt, không công thức tháng                                                                                     | Giữ engine/catalog/recognizer; kiểm tra bind và PDF                                                                     | Low      | 3                  |
| tests/.../ContractServiceTests.cs:415; Compact24RoomPricingLockTests.cs:221; HoldingSettingsPage.test.tsx:43 | asserts one month/rent/nhãn cố định                                                                                       | Chỉ cập nhật sau quyết định, giữ legacy tests                                                                           | Medium   | 2/3                |
| Scripts/tools và fixture/demo                                                                                | Có số tiền minh họa cố định                                                                                               | Phân biệt fixture và business rule; không đổi demo trong Phase 1                                                        | Low      | 3                  |

Mobile MainInitialPaymentCard hiển thị kết quả backend, không có công thức holding=rent; call sites đã tìm thấy trong RentalContractFlow dành cho luồng tạo/ký Main. Không suy từ đó rằng Tenant có cùng checkout: chưa xác minh một Tenant-specific screen dùng card này. TenantRoomScreen.tsx:243–245 hiển thị “Tiền cọc yêu cầu” bằng contract.requiredDeposit từ API, không tính bằng Holding hoặc rent. Owner Web ContractDetailPanel hiển thị verifiedDeposit/remainingDeposit từ readiness tại dòng 425–426, không tự coi Holding là đủ cọc. AdvanceRentPanel đọc initial API nhưng chỉ lấy advanceRent. Đây không phải chứng nhận mọi màn Tenant hay mọi client cũ đều tương thích; cần acceptance riêng các kênh. Staff/Owner Mobile dùng cùng holding flow, không có một backend tính toán tiền riêng cho từng ứng dụng.

## E. Financial Case Matrix

Trạng thái bên dưới là đánh giá **case cụ thể**: NOT RUN nghĩa là chưa chạy case đó, dù đã trace được phép tính. PASS của unit tests được tách riêng ở F. Không sửa fixture/rule để vượt validation nhằm tạo tiền 500k.

| Case                                    | Kỳ vọng/điểm cần quyết định                     | Hành vi từ code và evidence                                                                                                                                                                | Kết quả case                                                 |
| --------------------------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------ |
| A: H=500k, D=3m, rent=3m                | thiếu cọc 2.5m, thêm 5.5m                       | max tạo D=3m; allocation 500k; initial remaining=2.5m+3m. Current preparation không tạo H=500k cho rent 3m. HoldingService:340; InitialLedger:43                                           | NOT RUN end-to-end; công thức phù hợp                        |
| B: H=D=3m                               | cọc thiếu 0, thêm 3m                            | Conversion chuyển đủ; initial remaining rent=3m. Existing transfer regression có source test nhưng DB test SKIP                                                                            | NOT RUN case E2E; không gán PASS từ mock                     |
| C: H=4m, D mong muốn=3m                 | dư 1m phải có policy                            | code đổi D thành 4m, credit hết 4m; Apply reject nếu truyền D=3m trực tiếp. Không auto refund/đẩy rent                                                                                     | NEEDS BUSINESS DECISION                                      |
| D: rent lúc Holding 3m, live 3.5m, H=1m | xác định rent/deposit theo giá nào              | dùng locked rent 3m, D=3m, credit 1m, thêm 5m; không lookup lại live 3.5m. Conversion unit test assert không gọi ResolvePrices                                                             | NOT RUN bộ số này; snapshot reuse được UT bảo vệ             |
| E: D chính thức giảm                    | phát sinh surplus dù cap ban đầu                | hiện không có input cọc Main thấp hơn max; client deposit bị ignore. Cho giảm D là thay rule, không chỉ dynamic Holding                                                                    | NEEDS BUSINESS DECISION                                      |
| F: Owner đổi policy sau paid            | giữ snapshot và receipt cũ                      | conversion dùng Contract fields/snapshot/allocations; không đọc current holding policy. Draft stale bị reject; hợp đồng đã chốt không recalc                                               | NOT RUN cập nhật policy sau paid trên DB; tĩnh phù hợp       |
| G: trả chưa đủ                          | không dùng tiền chưa đủ để giữ/chuyển           | auto SePay exact hoặc manual review; Owner manual nhận từng phần <=remaining. Chỉ đủ exact + ký mới OnHold; Apply đòi received=required                                                    | NOT RUN case partial Holding trên DB; có UT remaining/manual |
| H: retry/đồng thời                      | một nguồn không cấp nhiều Main/credit           | Replay/lookup + global ledger/Room locks + unique holding FK + source guard; retry/mock tests PASS, DB HoldingTransfer SKIP                                                                | NOT RUN concurrency thực                                     |
| I: expiry trong conversion              | không mất/double-use tiền; pending Main rõ ràng | serialized room/ledger transaction; activation recheck expiry. Main Draft đã có allocation nhưng Holding chưa Converted có thể bị job Expired; chưa thấy unwind tự động trong nhánh expiry | NEEDS BUSINESS DECISION; runtime race NOT RUN                |

Không có case C/E được tự xử lý bằng hoàn tiền, Tenant Credit hay bỏ qua phần dư trong báo cáo. Trường hợp I có thể để lại credit trong Main chưa activate, không chứng minh mất tiền ledger nhưng là workflow có nguy cơ bị kẹt. Cần quyết định timeout/abort/unwind với audit trước code.

### Hết hạn và hủy

Job `ContractExpiryProcessor` lọc và đọc lại `HoldingExpiryAt` đã lưu, không tính lại AddMonths(1). Nhánh Compact24 tại dòng 214/226 áp Draft/PendingSigning/PendingActivation/Active; đặt Expired, ghi actual end/reason/audit; nếu có deposit thì tạo PendingManualReview (không tự refund). Room OnHold chỉ Available khi không có active binding khác. Một Main PendingActivation không nằm trong active-binding filter: phải test nguồn đã phân bổ và pending Main ở case I.

Owner cancel endpoint nhận cause/humanConfirmed/reason. TenantVoluntary: forfeited=verified received; OwnerCannotProvideRoom: refundRequired=received. Đây là **hành vi code đang có**, không khẳng định điều khoản này đã được SRS duyệt. Chỉ Owner thực hiện cancel, không thấy Tenant command riêng trong entry point này; Tenant voluntary là nguyên nhân Owner ghi nhận, không đồng nghĩa Tenant có quyền tự hủy. Chặn conversion-in-progress và tiền đã allocated/refunded/reserved/unclassified. Refund thực có workflow: HoldingRefundSource chỉ cho Owner failure, đối chiếu position và reference; completion cần evidence chuyển tiền ngoài hệ thống. Terms là văn bản, không được parser quyết định tài chính.

## F. Test Coverage và kết quả thực thi

Chạy trên working tree hiện tại với `--no-restore`; không cài dependency. Backend build được như một phần dotnet test. Test DB có guard `BHOME_COMPACT24_TEST_ADMIN` trong `Compact24AuthTests.cs:19–33`; fixture chỉ tạo database disposable trên loopback. Không cấu hình guard bằng credentials suy đoán, không kết nối DB nghiệp vụ thay thế.

| Lệnh / phạm vi đã thực thi                                                                                                                                                                                  |    PASS |  FAIL |  SKIP | Ghi chú                                                                                    |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------: | ----: | ----: | ------------------------------------------------------------------------------------------ |
| dotnet test BHome.Application.UnitTests.csproj --no-restore --filter FullyQualifiedName~HoldingCancellationRulesTests\|FullyQualifiedName~ContractServiceTests\|FullyQualifiedName~ContractPaymentModeTests |     127 |     0 |     0 | TRX application.trx; nhiều test contract ngoài Holding, không gọi đây là 127 Holding tests |
| Owner Web npm.cmd test -- HoldingSettingsPage.test.tsx AdvanceRent.test.tsx (đường dẫn đầy đủ theo test inventory)                                                                                          |       8 |     0 |     0 | 2 files; Vitest                                                                            |
| Mobile npm.cmd test -- holding-main-start.test.tsx holding-draft.test.tsx holding-preparation-refresh.test.tsx holding-allocation.test.tsx                                                                  |      43 |     0 |     0 | 4 files; Vitest                                                                            |
| Integration filter HoldingTransfer + HoldingCancellationTests                                                                                                                                               |       0 |     0 |     3 | integration.trx; thiếu admin test được ủy quyền                                            |
| Integration filter ApprovedHoldingLocksRoomChargesUntilCancelledButDoesNotLockLocationOffers + SuccessorsAcrossRoomAndLocationScopesPreserveExactHoldingReferencesAndSelectNewOffers                        |       0 |     0 |     2 | pricing.trx; cùng lý do                                                                    |
| Tổng test được runner chọn                                                                                                                                                                                  | **178** | **0** | **5** | Không phải coverage toàn hệ thống hoặc pass rate feature mới                               |

Các case A..I chưa chạy đầy đủ và E2E thực ký/ngân hàng/MinIO/PDF dynamic mới: **NOT RUN**. Không có một tổng số “mọi test chưa chạy” chính xác từ discovery toàn solution; không ghi 0 NOT RUN. Mobile typecheck **PASS**; lint **FAIL**, 35 lỗi ở các script có sẵn trong `src/mobile/src/features/contracts/.ua/tmp` (require/process/console/unused); không sửa ngoài phạm vi. Chi tiết TEST_EXECUTION.md, không cộng các check này vào số test.

### Phân loại test đã có

| Nhóm                         | File/test bằng chứng                                                                                                                                                                                                                    | Bảo vệ/cần cập nhật                                                                                              |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Policy fixed                 | Application.UnitTests/Contracts/ContractServiceTests.cs:415 HoldingPreparationUsesOneMonthOfRentAndLocationTermWithVietnamMidnightExpiry                                                                                                | Hiện PASS; giữ cho legacy default, thêm fixed/percent/days/calendar months                                       |
| Draft/stale                  | Cùng file:427/435/677, HoldingCreationCannotBypassMissingOrStaleGlobalPolicy, HoldingDraftUsesResolvedRentAndDoesNotReserveRoom                                                                                                         | Giữ missing/stale/server authority; thêm changed numeric policy khi terms giống nhau                             |
| Signing/activation           | Cùng file:347/385/460/715/743, InitialPaymentMustBeConfirmedByBackendBeforeOwnerActivation:839                                                                                                                                          | Giữ no false paid, no room reserve Draft, đủ ký/tiền, lock một lần                                               |
| Flexible historical credit   | Cùng file:772 ConversionReusesHoldingLedgerAndDoesNotMarkHoldingConvertedAtDraftTime; :906 T06_EligibleHoldingAllocationReducesRemainingDepositExactlyOnce; :927 MainDepositOnlyAcceptsTheAgreedRemainderAfterHoldingAndEarlierReceipts | PASS với mock/UT; chứng minh tính remaining không bắt buộc H=D, không chứng minh native arbitrary conversion E2E |
| Ledger atomicity/idempotency | IntegrationTests/PaymentsDebt/PaymentLedgerTests.cs và NativePaymentLedgerTests.cs; Compact24WorkflowRegressionTests.cs:95 NativeLedgerWrites, :220 HoldingTransfer                                                                     | Đã trace code/test; HoldingTransfer SKIP; phần còn lại NOT RUN                                                   |
| Expiry/cancel/refund         | Compact24/HoldingCancellationTests.cs; Application.UnitTests/Contracts/HoldingCancellationRulesTests.cs; ContractLifecycleApiTests.cs và ContractExpiryProcessor                                                                        | UT selected PASS; cancellation DB SKIP; cần native expiry-vs-convert/paid pending Main                           |
| Fixed labels                 | Owner Web HoldingSettingsPage.test.tsx:43                                                                                                                                                                                               | Hiện PASS; update sau quyết định, cần history từng version                                                       |
| Mobile quote/retry           | 4 files đã chạy ở bảng trên                                                                                                                                                                                                             | PASS; thêm cọc 500k khác Main 3m, stale numeric config, 7-day duration không rút ngắn lease                      |
| Quote nhiều kỳ               | Owner Web AdvanceRent.test.tsx; Compact24/AdvanceRentPaymentTests.cs và AdvanceRentLifecycleTests.cs                                                                                                                                    | Web selected PASS; native advance NOT RUN; không bỏ qua khi sửa conversion                                       |
| Template data                | Contracts/HoldingDepositTemplateTests.cs, DynamicContractTemplatePdfTests.cs                                                                                                                                                            | NOT RUN; chỉ regression scalar mapping và tài liệu, không thay recognizer                                        |

Danh mục tìm kiếm rộng hơn, gồm HTTP scripts và test liên quan, nằm trong TEST_INVENTORY.txt. Đây là inventory ứng viên theo nội dung, không phải mọi file đều là bài test độc lập hay đã thực thi.

Thiếu ưu tiên: A/B native từ draft tới checkout/activate; C/E over-credit; F snapshot sau policy save; retry khác key và song song; expiry sau credit trước activate; rollback sau allocation trước template binding; manual partial + SePay remainder; refund/reserved anomaly; 28/29/30/31 tháng và leap year; midnight quote refresh; client cũ save terms không reset field mới; Owner-wide/no cross-location; multi-Owner hiện fail-closed; hash/tài liệu cũ không đổi.

## G. Business Decisions cần xác nhận

1. **Nguồn cọc Main**: tiếp tục max(rent,Holding) hay một policy cọc độc lập? C/E không thể thực hiện như mô tả khi giữ max. Không lấy amount client làm phê duyệt.
2. **Ngày Main**: có giữ việc Start/End Main bằng Holding không, hay chọn tenancy period riêng? Dynamic duration không được vô tình thu ngắn hợp đồng thuê. Liên quan UC-13..16/OQ-03.
3. **Mốc validity và deadline trả Holding**: hiện Today → đầu ngày AddMonths(1); có đổi sang ký/paid/active không? Nếu đổi phải seal rõ mốc và chống sửa tài liệu đã ký. Không tự chọn trong Phase 1.
4. **Khoản dư**: phương án A/B bên dưới; kể cả cap tại quote vẫn cần phát hiện surplus lúc conversion nếu cọc dự kiến giảm.
5. **Tiền/percent/duration hợp lệ**: min/max, cho 0 không, precision tỷ lệ, cách làm tròn VND, giá thuê tham chiếu và cap. Hiện code truncate rent; không tự suy ra approved rounding cho percent.
6. **Pending conversion quá hạn/hủy Main Draft**: tiền đã cấp credit xử lý sao, phòng giải phóng khi nào, cho tiếp tục ký/kích hoạt không? OQ-03/GBR-18; không tự refund/unwind.
7. **RequireInitialPayment=false từ client cũ**: giữ compatibility hay bắt buộc checkout cho conversion mới? Cần backend enforcement phù hợp, không chỉ UI.
8. **Client cũ PUT chỉ terms**: giữ các trường mới hiện tại, hay từ chối update thiếu field sau policy schema mới? Không reset mặc định âm thầm. Chốt chính xác semantics.
9. **Stale policy đồng thời**: chấp nhận snapshot ở lần đọc validation hay latest-at-commit? Nếu yêu cầu thứ hai cần thiết kế lock order Owner/Room thống nhất tránh deadlock.

### Hai phương án tiền vượt cọc

| Phương án                                                     | Ưu điểm                                           | Hạn chế/độ phức tạp                                                                                                                              | Đánh giá phạm vi đồ án                                |
| ------------------------------------------------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------- |
| A. H không vượt D dự kiến khi biết; detect lại khi conversion | Tái dùng ledger exact; ít chạm tài chính; dễ test | Phải biết D đáng tin từ backend, chốt D độc lập; cap ban đầu không ngăn D giảm; cần stop/review có thông tin khi surplus                         | Đề xuất ưu tiên để review; chưa được phê duyệt        |
| B. Cho dư và xử lý nghiệp vụ riêng                            | Linh hoạt; đáp ứng thay đổi D                     | Phải quy định quyền/đối tượng nhận, refund/rent credit, reconcile số dư, retry/concurrency, rollback và audit; existing Apply từ chối received>D | Phạm vi lớn hơn, nên tách phase sau quyết định policy |

Cả hai không tự giải quyết được ngày Main kế thừa Holding. Không mở rộng policy theo Location, AI, booking công khai hoặc engine DOCX.

## H. Thiết kế tối thiểu và Implementation Plan

**Đề xuất, chưa phải API đã tồn tại:** thêm policy schema discriminator; amountMode FixedAmount/PercentageOfRent, fixedAmount hoặc percentage, durationUnit Days/CalendarMonths, durationValue, terms vào current và versions. Dùng decimal, precision/rounding sau phê duyệt. Không vừa ghi % vừa dùng DepositRentMonths với nghĩa khác mà không versioning. Lịch sử thiếu fields đọc theo legacy behavior rent×1/calendar month×1; thiếu cả policy vẫn giữ holding_settings_required.

Snapshot mới lưu policy/schema version, input basis rent, rule parameters, resolved Holding amount/start/expiry và financial/state hashes tương thích. Không recalc hay reseal hợp đồng cũ. Hợp đồng cũ Active/paid/pending conversion tiếp tục dùng scalar, snapshot và actual ledger; không rewrite requiredDeposit hoặc expiry để theo current policy. Các versions cũ giữ nguyên JSON, không backfill giả như từng có percentage fields.

Tách **resolved Holding terms** khỏi **resolved Main terms** trong các phương thức hiện có; không tạo thêm service/interface nếu một calculation nhỏ trong existing layer đủ. Preparation tính ở backend; CreateDraft vẫn kiểm tra lại; conversion/Main preparation/advance quote phải dùng cùng rule đã duyệt. Owner Web cấu hình numeric + terms/history; Mobile chỉ hiển thị quote backend và remainder, Tenant initial payment giữ nguồn backend. ExpectedVersion/audit/no-op phải bao gồm numeric fields.

1. **Gate quyết định**: chốt G, ghi decision có source/acceptance, xác định compatibility contract, lấy môi trường PostgreSQL disposable được ủy quyền để chạy native gates. Không dùng tài liệu template làm bằng chứng pass.
2. **Phase 2 policy slice**: DTO JSON additive/versioned, validation/no-op, Owner-wide settings UI/client, preparation/draft/snapshot; chốt ngày/cọc Main trước khi enable numeric policy. Không đổi ledger/recognizer. Unit tests cho legacy/new policy, stale, boundary/rounding/permissions.
3. **Phase 3 conversion và financial regression**: đồng bộ conversion/Main quote/advance; sửa Mobile mislabel bằng quote server; chạy A..I, paid exact/manual partial, source lock/rollback, expiry pending Main, bank dedupe, refunds; chỉ sửa guard khi có defect được chứng minh và policy approved.
4. **Phase 4 acceptance/release gate**: old-client/new-server, old snapshots/documents, calendar/timezone, cross-location, native concurrency; PDF filled values và preview, xác minh payment/activation cuối cùng từ backend; review người khác. Không có release tự động từ kết quả Phase 1.

### Tương thích và migration

JSONB có thể chứa field mới mà không DDL. DTO deserialize và validation mới vẫn phải dùng default rõ ràng cho legacy version; history UI hiện hardcode nên chỉ backend additive chưa đủ. Client cũ có thể đọc trường thêm nhưng save thiếu có thể reset nếu thiết kế sai; holdingMonths không biểu diễn Days nên không được gửi tháng giả gây hiểu nhầm. Stored Contract amount/date/snapshot là truth cho bản cũ; order snapshot hash phải giữ nguyên, không regenerate checkout đã có allocation bằng current policy.

Không thực thi EF migration hoặc data migration. Chỉ có thể kết luận “không cần thêm cột cho policy JSON” từ source hiện có; live PostgreSQL schema/trigger chưa kiểm chứng trong đợt này. Nếu quyết định B/ngày Main mới đòi persisted financial state khác, cần phân tích migration riêng trước coding.

## I. Readiness Gate

**Ready for Phase 2: NO.** Blocker nghiệp vụ: nguồn cọc Main, khoảng ngày Main, mốc hết hạn/deadline, surplus C/E, xử lý pending conversion quá hạn, initial-payment compatibility và miền giá trị/rounding chưa được duyệt. Blocker bằng chứng: 5 native DB tests SKIP; A..I E2E/concurrency/new-policy PDF chưa chạy. Lint Mobile còn 35 lỗi ngoài phần phân tích này. SRS đã đối chiếu các đoạn liên quan, nhưng chưa có bằng chứng quyết định đóng OQ-03 hoặc chấp thuận những khác biệt activation/signing hiện tại.

Đã đủ bằng chứng để review các điểm ảnh hưởng và đề xuất tái sử dụng ledger, chưa đủ để enable Dynamic Holding Policy hoặc khẳng định toàn bộ tài chính tương thích. Việc dừng ở đây đúng phạm vi chỉ phân tích của người dùng; không yêu cầu quyền sửa source trong Phase 1.

Artifacts: báo cáo này; CODE_EVIDENCE.txt (path/dòng và đoạn code); SRS_EXTRACT.txt (văn bản yêu cầu liên quan); TEST_INVENTORY.txt (ứng viên test/HTTP theo keyword); TEST_EXECUTION.md và test-results/*.trx. Các dòng tham chiếu gắn với working tree tại thời điểm phân tích, có thể thay đổi khi code tiếp tục được sửa.
