# Phase 2 Tách quy tắc Holding Contract và Main Contract

Ngày: 04/12/2026. Nhánh: member/Long. Nguồn: yêu cầu Phase 2 được người dùng phê duyệt trong phiên; Phase 1; SRS UC-14/15, GBR-01/03/04/10/18, DBR-02 và JOB-05. Phạm vi quyết định mới thay thế công thức cọc/ngày conversion cũ; không tự đóng các policy expiry/refund còn mở.

## 1. Implementation

Conversion mới có ngày bắt đầu/kết thúc thuê riêng và cọc Main bằng đúng tiền thuê đã khóa trong Holding. Verified Holding credit được kiểm tra trong transaction hiện có trước khi ghi Main/allocation. Nếu credit vượt cọc thì trả `holding_credit_exceeds_main_deposit`, không nâng cọc hoặc tự phân bổ sang rent/refund. Nếu Holding chưa được thanh toán đủ thì trả `holding_deposit_cannot_be_applied`.

Main mới luôn `InitialPaymentRequired=true`, kể cả request cũ gửi false. Readiness và initial checkout hiện có tiếp tục kiểm tra payment, signature, identity, thời gian hiệu lực, nguồn Holding và room scope. Không sửa Payment Ledger, MainInitialPaymentLedger, CompactContractHoldingLedger, schema, migration hoặc Template Engine.

`HoldingConversionRules` là helper nhỏ dùng chung quote và command, tránh hai công thức cọc khác nhau. `MainDraftService.ValidatePeriod` dùng chung luồng Main bình thường và conversion: ngày bắt đầu khác default, kết thúc sau bắt đầu; không tự gán 6/12 tháng. Các quy tắc future-start/expiry không bị nới.

## 2. Files

Backend thay đổi:

- `src/backend/BHome.Api/DTOs/Contracts/ContractContracts.cs`: thêm ngày và Notes ở conversion DTO.
- `Services/Contracts/HoldingConversionRules.cs`: helper mới kiểm tra nguồn/verified credit/cọc, nhận diện workflow mới.
- `Services/Contracts/ContractHoldingService.cs`: conversion, compatibility replay, Main settings/terms, independent dates, payment bắt buộc.
- `Services/Contracts/MainDraftService.cs`: preparation dùng locked charges, source dates độc lập, quote credit, shared period validation.
- `Services/Contracts/ContractService.cs`: entry point CreateAsync chuyển request ngày riêng; readiness phân biệt legacy/new.
- `Services/PaymentsDebt/AdvanceRent.cs` và `Repositories/PaymentsDebt/AdvanceRentPayments.cs`: bổ sung breakdown vào quote, giữ nguyên cách tính shared/advance.

Shared/client/UI:

- `packages/client-core/src/contracts.ts`: conversion action fields, validation ngày, payload, thông báo lỗi tiếng Việt.
- `packages/client-core/src/advanceRent.ts`: type breakdown và presentation rows không tính tiền.
- `packages/client-core/src/useAdvanceRentQuote.ts`: trả preparation theo request và không hiển thị quote cũ khi ngày/kỳ đang thay đổi.
- `src/owner-web/src/features/contracts/components/detail/ContractActionDialog.tsx`: ngày thuê, quote cho cả một kỳ, chặn gửi khi đang tải/lỗi/blocker.
- `src/owner-web/src/features/contracts/components/drafts/AdvanceRentOverview.tsx`: hiển thị breakdown server.
- `src/mobile/src/features/contracts/holding/HoldingMainStart.tsx`: ngày riêng, quote đúng ngày/kỳ, idempotency key theo payload, bỏ nhãn cọc bằng Holding.
- `src/mobile/src/features/contracts/ContractActionForm.tsx`: entry point generic cùng ngày/quote validation.
- `src/mobile/src/features/contracts/main/AdvanceRentDetails.tsx`: breakdown từ backend.

Tests: ContractServiceTests.cs, HoldingConversionPhase2Tests.cs (unit và Compact24 native), ContractLifecycleApiTests.cs, AnonymousSigningTests.cs; Owner Web AdvanceRent.test.tsx; Mobile holding-main-start.test.tsx. `docs/holding-policy/phase-2` giữ work plan, runner PostgreSQL và báo cáo/evidence.

Các thay đổi có sẵn về residence, recognizer, templates, mobile cache/config được giữ nguyên; không tính vào implementation Phase 2.

## 3. Tiền trước và sau

Trước: `Main.RequiredDeposit = max(Holding.RentAmount, Holding.RequiredDeposit)`.

Sau, chỉ tạo conversion mới: `Main.RequiredDeposit = Holding.RentAmount` và `HoldingCredit = ledger verified allocations đủ điều kiện`. Client amount không có quyền xác định cọc. Ledger native tiếp tục yêu cầu chưa tái sử dụng nguồn, received đúng nghĩa vụ Holding và không vượt cọc Main.

Remaining và checkout dùng implementation cũ: initial ledger trừ receipt/source-deposit allocations, không cộng scalar AppliedHoldingDeposit lần thứ hai. Contract readiness dùng AppliedHoldingDeposit + receipt-only DepositTotalAsync. Shared obligation và advance rent giữ nhánh riêng; phần trả trước bổ sung vẫn tự nguyện theo quy tắc hiện có.

## 4. Ngày và điều khoản trước và sau

Trước: Main.StartDate/EndDate/Terms lấy trực tiếp Holding.

Sau: StartDate/EndDate từ request đã validate; cọc từ locked rent; Terms từ Main settings có hiệu lực ngày bắt đầu cộng Notes; template Main qua binding Main hiện có. Room/Tenant/verified identity, locked rent và charges vẫn kế thừa Holding. Không thay snapshot hoặc expiry của Holding.

## 5. Luồng conversion

```mermaid
flowchart TD
  A[Owner hoặc Staff nhập ngày thuê riêng] --> B[Main preparation: locked charges và verified ledger credit]
  B --> C[Hiển thị cọc Main, credit, thiếu cọc, rent và tổng từ server]
  C --> D[Conversion transaction: ledger lock rồi Location và Room]
  D --> E{Replay hoặc Main đã tồn tại?}
  E -->|Có| F[Trả Main cũ, không tính lại nghĩa vụ hoặc cấp credit]
  E -->|Không| G[Validate ngày, source, tiền, overlap và inventory]
  G --> H{Credit vượt locked rent?}
  H -->|Có| I[Business error; không ghi Main hoặc allocation]
  H -->|Không| J[Main Draft, terms Main, snapshot V2, initial payment bắt buộc]
  J --> K[Ledger cấp một allocation nguồn Holding tới Main]
  K --> L[Ký Main và thanh toán nghĩa vụ backend]
  L --> M[Readiness recheck expiry và nguồn dưới lock]
  M --> N[Main Active, Holding Converted, Room Occupied]
  M -->|Nguồn hết hạn| O[Chặn activation; giữ allocation để xử lý có quyết định]
```

## 6. API và compatibility

Endpoint giữ nguyên `POST /api/v1/contracts/{id}/holding-conversion` và Main preparation endpoint. DTO thêm `startDate`, `endDate`, `notes` (Notes tối đa 4000). Ngày nullable chỉ để phân biệt client cũ: tạo mới thiếu ngày trả 400 `holding_conversion_dates_required`, không fallback ngày Holding.

`requiredSecurityDeposit` và `requireInitialPayment` vẫn nhận để tương thích request shape; chúng không override cọc/payment requirement cho Main mới. Request nhiều kỳ vẫn dùng rentPaymentPeriods. Main đã có được lookup/replay và trả lại mà không recalculate/reseal. Ngày mới khác Main đã tồn tại trả `holding_conversion_terms_mismatch`.

Agreed-price snapshot dùng trigger `HoldingConvertedV2` cho Main mới để readiness không đòi ngày/terms Main bằng Holding. Legacy trigger giữ check cũ và legacy InitialPaymentRequired=false không bị sửa. Không backfill hay rewrite bất kỳ hợp đồng nào.

Breakdown quote additive: monthlyRent, requiredDeposit, holdingCredit, outstandingDeposit, initialRent trên AdvanceRentSummary; nullable và omit khi không có. Các giá trị tiền serialized dạng string. Client chỉ format/display; mandatory/optional/total giữ rules backend.

## 7. Owner Web và Mobile

Cả action dialog Web, generic action Mobile và HoldingMainStart đều cần ngày thuê độc lập. Backend quote được gọi với chính các ngày/kỳ được gửi vào conversion. Không còn lấy Holding.requiredDeposit để gọi là toàn bộ cọc đảm bảo. Các hàng giá thuê, cọc Main, tiền giữ chỗ đã trả, thiếu cọc, thuê kỳ đầu và tổng đều lấy server. Shared Room có thể có thiếu cọc/rent bằng 0 theo backend; frontend không thay bằng công thức một kỳ.

Không thay Holding Settings UI, recognizer hoặc nội dung engine DOCX. Không yêu cầu người dùng nhập lại Room, Tenant hay locked rent.

Skill UI context báo PRODUCT.md Mobile dùng schema cũ; có thể cập nhật bằng `impeccable init` trong nhiệm vụ riêng nếu được yêu cầu. Không sửa product/design context ngoài phạm vi conversion.

## 8. Financial acceptance cases

Các test 500k/7 ngày dùng fixture tổng hợp; không gọi đây là E2E từ Owner Settings hoặc payment/provider production.

| Case                           | Bằng chứng và giới hạn                                                                                                                                                                    |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. 500k credit / cọc 3m        | Unit + native: thiếu 2.5m, mandatory 5.5m; quote khớp native ledger balance                                                                                                               |
| 2. Credit 3m                   | Unit + native: thiếu cọc 0, mandatory 3m                                                                                                                                                  |
| 3. Credit 4m                   | Unit + native: lỗi rõ ràng, không Main/allocation, tiền nhận và room/source giữ nguyên                                                                                                    |
| 4. Holding 7 ngày/Main 6 tháng | Unit + native: lưu ngày Main riêng, Holding snapshot/hash/expiry giữ nguyên                                                                                                               |
| 5. Giá live 3.5m               | Native thêm live RENT 3.5m; quote và Main vẫn dùng locked rent 3m                                                                                                                         |
| 6. Holding nhận thiếu          | Unit + native reject trước allocation                                                                                                                                                     |
| 7. Retry/concurrency           | Native cùng key, khác key và hai request song song: một Main/một source allocation                                                                                                        |
| 8. Thiếu initial payment       | Unit + native readiness có initial_payment_required dù client false; legacy signing regression kiểm tra không activate chỉ với deposit                                                    |
| 9. Expiry                      | Unit trước conversion và sau credit; native job sau credit: Holding Expired, Main không activate, allocation còn nguyên. Xử lý pending credit còn blocker                                 |
| 10. Hợp đồng cũ                | Unit return Main các status Draft/PendingSigning/PendingActivation/Active không sửa JSON nghĩa vụ/hash/reference; source native snapshot unchanged. Không quét dữ liệu/PDF nghiệp vụ thật |
| 11. Advance/shared             | Native quote/conversion nhiều kỳ và regression advance/shared guard; không viết lại checkout. Không khẳng định mọi tổ hợp shared/Holding đã E2E                                           |
| 12. Rollback                   | Native wrapper gọi Persist thực rồi throw: DB không còn Main/allocation/command; receipt Holding còn; retry key cũ thành công                                                             |

Số liệu thực thi cuối cùng được ghi trong TEST_RESULTS.md và TRX. Những lần thử ban đầu lỗi fixture/build cũng được ghi, không gộp thành pass rate giả.

Kết quả cuối: **239 PASS, 0 FAIL, 0 SKIP** trong tập được chọn (141 unit + 21 native PostgreSQL + 33 Web + 44 Mobile). Backend rebuild 0 warnings/errors; Web build/typecheck PASS; Mobile typecheck PASS. Mobile lint còn FAIL 35 lỗi baseline; Web lint exit 0 với một warning. Chi tiết và exact commands: [TEST_RESULTS.md](TEST_RESULTS.md).

## 9. Kiểm tra build, test và lint

Backend build/test dùng output riêng trong thư mục temp vì BHome.Api.exe local đang chạy giữ lock. Không dừng hoặc restart API nghiệp vụ. PostgreSQL test là container riêng, port loopback ngẫu nhiên, password sinh mới; runner tạo/drop database disposable và dừng đúng container được tạo. Không lấy credentials ứng dụng.

Owner Web build ban đầu bị deploy-environment guard từ URL local; build kiểm chứng dùng HTTPS staging origin hợp lệ trong process, không lưu env và không deploy. Build có cảnh báo chunk >500 kB. Web tests có cảnh báo jsdom canvas của panel ký không thuộc thay đổi conversion.

Mobile lint còn 35 lỗi có sẵn trong `src/features/contracts/.ua/tmp`; không sửa/xóa script hoặc nới rule. Kiểm thử thiết bị thật/screenshot responsive, live bank/provider và kiểm tra PDF mới trên mọi template: NOT RUN trong đợt này.

## 10. Double allocation và locking

Giữ lock order ledger → Location → Room và room transaction trong repository. Quote đọc source/ledger dưới transaction cùng thứ tự, Create revalidate lại. Conversion chỉ ghi allocation qua CompactContractHoldingLedger.PersistAsync; không tạo bank transaction khi chuyển credit. Test native đếm source allocation=1 và source Main=1, kể cả request song song. Rollback test kiểm tra ngay bảng vật lý sau failure.

## 11. Dữ liệu cũ

Không có migration hoặc background task tính lại dữ liệu. Chỉ code path tạo Main mới áp công thức/ngày mới. Existing Main lookup trước validation policy mới; scalar cọc/credit/initial flag/terms/hash giữ nguyên. Native source Holding được so snapshot/hash/expiry trước và sau. Bằng chứng unit không thay thế kiểm toán toàn bộ hợp đồng cũ hoặc PDF production; không truy cập dữ liệu đó.

## 12. Expiry và pending conversion

Đã tái hiện native: sau allocation sang Main Draft, JOB-05 có thể expire Holding và release Room; Main activation bị chặn vì nguồn mất hiệu lực. Allocation không tự xóa, không auto refund, không kéo dài expiry.

Không tìm thấy Main draft cancel/unwind command có nghiệp vụ trả allocation về Holding trong `MainDraftsController`/`MainDraftService`; revoke signing invitation chỉ thu hồi quyền ký, không hoàn credit. Holding cancellation chặn khi MainForHolding tồn tại. Vì vậy luồng pending conversion này có thể bị kẹt và cần quyết định riêng về cancel/unwind hoặc chuyển sang manual resolution có audit, quyền Owner và transaction/retry. Không tự triển khai policy ngoài yêu cầu.

Future-start Main không được activate trước ngày bắt đầu, và vẫn phải có nguồn Holding chưa hết hạn lúc activation. Nếu Main.StartDate sau HoldingExpiryAt, hệ thống không tự gia hạn: có thể tạo Draft nhưng không đạt activation khi đến ngày. Đây là blocker cho enable dynamic policy, không sửa lifecycle để né kiểm tra.

## 13. Blocker còn lại

- Pending Main đã có credit khi Holding hết hạn chưa có quy trình nghiệp vụ xử lý nguồn tiền/abort được duyệt.
- Future-start vượt expiry cần quyết định/UX tiếp theo, không tự nới điều kiện nguồn.
- Bằng chứng device/browser layout, real provider và toàn bộ PDF template chưa chạy.
- Mobile lint baseline chưa xanh; unrelated work tree vẫn còn thay đổi từ trước.

## 14. Readiness

**Ready for Phase 3: NO** đối với bật Dynamic Holding Policy. Phase 2 tách được công thức cọc/ngày và bảo toàn ledger theo các test được báo cáo, nhưng enable policy linh hoạt phải chờ giải quyết pending conversion/expiry. Không tuyên bố production-ready; không bắt đầu Phase 3, commit hoặc push.
