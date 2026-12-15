# Phase 3 — Dynamic Holding Contract Policy

Ngày 04/12/2026. Nhánh `member/Long`. Nguồn phê duyệt: yêu cầu Phase 3 trong phiên; UC-14/15, GBR-01/03/04/10/18, DBR-02, JOB-05. Working tree có thay đổi từ nhiệm vụ khác; không revert, commit hoặc push.

## Kết quả

Owner có thể cấu hình policy chung bằng API hiện có với `MaxHoldingDays` 1–30, `MinimumDepositPercentage` 5–100 và `PaymentDeadlineHours` thuộc 12/24/48/72. Version, ExpectedVersion, transaction, Owner authorization và audit được giữ nguyên. Không có cấu hình theo Location mới.

Preparation nhận `holdingDays`; backend kiểm tra số nguyên, giới hạn, giá thuê và tính MAX. Response dynamic có tiền theo ngày, tiền tối thiểu, tiền giữ chỗ, cọc Main dự kiến và phần cọc còn lại dự kiến. Các khoản dự kiến không phải verified credit. Preparation không ghi allocation/Contract, không reserve Room. `EndDate` và `ExpiresAt` trả null cho schema 2; `StartDate` là ngày nghiệp vụ dùng chọn giá, không xác nhận thời điểm bắt đầu giữ phòng.

Draft dùng cùng preparation/rules để đọc lại policy và quote trong transaction hiện có, kiểm tra version/amount/terms. Dynamic request khớp vẫn bị từ chối `409 dynamic_holding_lifecycle_not_ready` trước khi persist; stale/tampered quote trả `holding_configuration_changed_reload`. Không có feature flag cấu hình nào có thể bật nhầm dynamic Draft trong Phase 3. Dynamic Contract/snapshot chỉ được tạo bằng test fixture. Không có dynamic production Contract dùng lifecycle tháng cũ.

## Policy trước và sau

Lưu ở `users.business_profile.holdingContractPolicy`, với `current` và `versions`.

Legacy vẫn giữ:

```json
{ "holdingMonths": 1, "depositRentMonths": "1", "terms": "...", "version": 4 }
```

Không có `policySchemaVersion` được đọc là schema 1. Không chuyển một tháng dương lịch thành 30 ngày. Legacy preparation giữ `Today.AddMonths(1)` và tiền giữ chỗ bằng giá thuê tháng đã chuẩn hóa như trước.

Owner chủ động gửi đủ ba thông số mới sẽ ghi schema 2:

```json
{
  "policySchemaVersion": 2,
  "holdingMonths": 0,
  "depositRentMonths": "0",
  "maxHoldingDays": 15,
  "minimumDepositPercentage": 30,
  "paymentDeadlineHours": 24,
  "terms": "...",
  "version": 5
}
```

Hai trường legacy bằng 0 ở schema 2 có nghĩa không áp dụng; không dùng chúng để tính tiền hoặc ngày. Không tự upgrade policy hiện tại. Request Terms-only giữ nguyên cả ba thông số và schema; request một phần các thông số mới bị từ chối để tránh cấu hình ngầm. No-op không tăng version. History được append bằng JSONB trực tiếp, giữ nguyên các version cũ thay vì deserialize/rewrite sang schema mới. Không migration hoặc backfill.

## Công thức và làm tròn

`DailyBasedDeposit = MonthlyRent * HoldingDays / 30m`; `MinimumDeposit = MonthlyRent * MinimumDepositPercentage / 100m`; `RequiredHoldingDeposit = Round(MAX(daily, minimum), 0, AwayFromZero)`.

Tái sử dụng convention VNĐ nguyên và `AwayFromZero` của billing mặc định (`BillingAutomationService`/`InvoiceMath`). Chỉ làm tròn kết quả MAX một lần; hai thành phần thô giữ decimal trong quote/snapshot. Giá thuê dynamic phải là VNĐ nguyên hợp lệ trong giới hạn tiền hiện có; không dùng float, không truncate âm thầm giá thuê dynamic. Số tiền kết quả phải >0 và <= giá thuê tháng. Backend bỏ qua mọi quyền quyết định giá từ client bằng cách đối chiếu quote tính lại; frontend chỉ gửi số ngày và hiển thị response.

Ví dụ R=3.000.000, P=30%, D=7: daily=700.000, minimum=900.000, required=900.000. D=15: required=1.500.000. Những số này không tự tạo payment/allocation.

## Snapshot và hash

Tái sử dụng `HoldingPriceSnapshot` trong agreed-price JSON. Các trường cũ (AgreedRent, HoldingDeposit, ngày legacy, Charges, Trigger, LockedAt, HoldingSettingsVersion) giữ nguyên. Bổ sung optional `HoldingPolicy` gồm:

```json
{
  "PolicySchemaVersion": 2,
  "PolicyVersion": 5,
  "MonthlyRent": "3000000",
  "HoldingDays": 7,
  "MaxHoldingDays": 15,
  "MinimumDepositPercentage": 30,
  "PaymentDeadlineHours": 24,
  "DailyBasedDeposit": "700000",
  "MinimumDeposit": "900000",
  "RequiredHoldingDeposit": "900000",
  "CalculationRule": "MAX_DAILY_AND_MINIMUM",
  "DailyRentDivisor": 30,
  "RoundingRule": "AwayFromZero"
}
```

Raw snapshot dùng PascalCase theo serializer hiện có; API dùng camelCase. Snapshot được kiểm tra lại tính nhất quán khi đọc. Store giữ nguyên policy đã chốt khi cập nhật metadata và từ chối thay policy đã tồn tại. Optional `ContractDocument.HoldingPolicy` tham gia hash khi có; null bị bỏ khỏi serialization để bảo toàn hash legacy. Không reseal/backfill hợp đồng đã tồn tại. Signed PDF dynamic chưa được tạo trong Phase 3; dữ liệu thời hạn tương đối và rendering thuộc Phase 3.1.

## API và client

- PUT holding-settings nhận thêm ba số nguyên tùy chọn, phải gửi đủ khi thay đổi thông số; GET/history trả schema và các thông số. Owner hiện có thể cấu hình qua API; UI đầy đủ thuộc Phase 4.
- GET holdings/preparation nhận optional `holdingDays`; dynamic bắt buộc có số ngày hợp lệ. Giữ tên `settingsVersion` hiện có làm quote/policy version, không tạo version thứ hai.
- HoldingDraftInput thêm optional HoldingDays. Giữ các trường legacy; dynamic không được persist kể cả client gửi các ngày giả định.
- Shared client giữ thứ tự tham số cũ `(roomId, signal)` và thêm holdingDays ở tham số thứ ba; types hỗ trợ null expiry và các khoản tiền dạng string. Không có công thức tài chính frontend.
- Owner Web hiển thị thông số đang lưu cho schema 2 và thông báo chưa mở tạo hợp đồng. Terms-only save không gửi default mới. Mobile xử lý nullable dates an toàn, không tự suy ra deadline hoặc tiếp tục khi thiếu ngày. Không redesign màn hình.

## File thay đổi

Backend: `DTOs/Contracts/HoldingSettingsContracts.cs`, `ContractContracts.cs`; `Services/Contracts/HoldingPolicyRules.cs` (mới), `ContractHoldingSettingsService.cs`, `ContractHoldingService.cs`, `ContractChargeSnapshot.cs`, `ContractService.cs`; `Repositories/Contracts/HoldingSettingsData.cs`; `Controllers/Contracts/ContractsController.cs`.

Shared/UI: `packages/client-core/src/holdingSettings.ts`, `contracts.ts`; `src/owner-web/src/features/contracts/pages/HoldingSettingsPage.tsx`; `src/mobile/src/features/contracts/holding/ContractDraftForm.tsx`.

Tests: `HoldingPolicyPhase3Tests.cs` ở unit và native (mới); `ContractServiceTests.cs`; `HoldingConversionPhase2Tests.cs` thêm fixture 900k; `HoldingPolicyPhase3.test.tsx` (mới). Các fixture legacy thêm `.Value` cho nullable preparation dates tại `AnonymousSigningTests.cs`, `Compact24OwnerSetupTests.cs`, `Compact24RoomPricingLockTests.cs`, `ContractInventoryGateTests.cs`, `ContractLifecycleApiTests.cs`, `ContractOtpSigningApiTests.cs`, `ContractUploadProofSigningApiTests.cs`, `ContractStaffListTests.cs`. Đây là thay đổi tương thích DTO, không đổi kỳ vọng lifecycle legacy.

Không sửa Payment Ledger, expiry disposition, refund workflow, template engine, recognizer hoặc DB migration trong Phase 3.

## Chuẩn bị Phase 3.1

Hiện có `ContractSigning.SignedAt`, bằng chứng Owner/Tenant acceptance của anonymous signing, `Payment.VerifiedAt`, `PriceLockedAt`/`PriceLockTrigger`, `ActivatedAt` và `HoldingExpiryAt`. Chưa có hai mốc persisted chuyên biệt `BothPartiesSignedAt` và `FullPaymentConfirmedAt` gắn schema dynamic; không dùng `ActivatedAt` hoặc Owner ký riêng để thay thế chúng.

Phase 3.1 cần chốt hai mốc backend bất biến trong lock/transaction, không lấy thời gian client:

1. Sau khi xác nhận đủ hai bên ký trong `ContractSigningService.ApplyOutcomeAsync` và anonymous evidence completion: thiết lập `BothPartiesSignedAt`, rồi `PaymentDeadlineAt = BothPartiesSignedAt + PaymentDeadlineHours` từ snapshot. `LockHoldingPriceAsync` hiện chỉ chạy khi cả ký lẫn đủ tiền nên không thể là nơi duy nhất bắt đầu payment deadline.
2. Trong manual verification/native allocation/SePay, sau khi verified allocations đạt đủ nghĩa vụ và đã kiểm tra hạn thanh toán: thiết lập `FullPaymentConfirmedAt`, rồi `HoldingExpiryAt = FullPaymentConfirmedAt + HoldingDays`. Chốt một lần, idempotent; không gia hạn khi replay hoặc thanh toán đến muộn.
3. Cập nhật guard ký/payment/readiness, native query của JOB-05 và room reservation: phân biệt chưa ký, chờ thanh toán quá hạn và đang OnHold; giữ lock order ledger→Location→Room, double-allocation protection và hủy pending Main của Phase 2.1.
4. Mapping native Contract JSON/timestamp cần được kiểm tra với constraint thực tế trước khi chọn persisted shape. Phase 3 không thêm timestamp nullable mang nghĩa giả hoặc sửa production schema.
5. PDF trước thanh toán chỉ ghi thời hạn tương đối đã chốt; sau thanh toán thể hiện deadline thực tế bằng phụ lục/evidence phù hợp, không sửa signed hash. Không render dynamic PDF bằng renderer tháng cũ. Cần kiểm thử signing callback, late payment, race tại deadline và duplicate job ở cả hai deadline.

## Kiểm thử, backlog và readiness

Kết quả chi tiết và lệnh thực thi ở [TEST_RESULTS.md](TEST_RESULTS.md). Test fixture schema 2 không phải bằng chứng dynamic lifecycle production chạy được. Conversion fixture giữ cọc Main 3.000.000, verified credit 900.000, cọc còn lại 2.100.000, rent đầu 3.000.000, tổng 5.100.000 và allocation đúng một lần; không đọc giá hiện tại để thay rent đã khóa.

Manual Refund Completion là backlog được người dùng xác nhận hoãn trong Phase 3. Giữ nguyên tiền đóng thêm PendingManualReview, không tuyên bố đã hoàn trả. Các giới hạn real-provider/visual acceptance của Phase 2.1 vẫn còn; không mở rộng refund trong phase này.

**Ready for Phase 3.1: NO** cho bước triển khai lifecycle tiếp theo. **Production-ready: NO**. Dynamic creation đang bị chặn chủ động; Phase 3.1, UI Phase 4 và E2E thực tế chưa hoàn thành. Không tự triển khai Phase 3.1.
