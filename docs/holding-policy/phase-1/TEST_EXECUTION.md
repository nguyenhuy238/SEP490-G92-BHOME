# Thực thi kiểm tra Phase 1 Holding Policy

Ngày 04/12/2026; working tree nhánh member/Long. Chỉ chạy test sẵn có, không sửa test, không restore/install dependency hoặc dùng database nghiệp vụ. Backend test build theo source hiện tại; không dùng --no-build cho lần chạy backend đầu tiên.

## Backend unit

Thư mục chạy: repository root.

```powershell
dotnet test tests/backend/BHome.Application.UnitTests/BHome.Application.UnitTests.csproj --no-restore --filter 'FullyQualifiedName~HoldingCancellationRulesTests|FullyQualifiedName~ContractServiceTests|FullyQualifiedName~ContractPaymentModeTests' --logger 'trx;LogFileName=application.trx' --results-directory docs/holding-policy/phase-1/test-results
```

Exit 0; PASS 127, FAIL 0, SKIP 0. Evidence [application.trx](test-results/application.trx). Không phải 127 test dành riêng cho Holding. Có cảnh báo VSTEST_ARTIFACTS_DIRECTORY fallback từ test SDK, không làm thất bại test.

## Owner Web

Thư mục chạy: `src/owner-web`.

```powershell
npm.cmd test -- src/features/contracts/pages/HoldingSettingsPage.test.tsx src/features/contracts/AdvanceRent.test.tsx
```

Exit 0; Vitest báo 2 files passed, 8 tests passed; FAIL 0, SKIP 0. Duration 13.59s. Không bật JSON reporter cho lần chạy này; số liệu lấy từ output runner, không có file JSON/TRX frontend để đính kèm.

## Mobile

Thư mục chạy: `src/mobile`.

```powershell
npm.cmd test -- src/__tests__/holding-main-start.test.tsx src/__tests__/holding-draft.test.tsx src/__tests__/holding-preparation-refresh.test.tsx src/__tests__/holding-allocation.test.tsx
npm.cmd run typecheck
npm.cmd run lint
```

Test exit 0; 4 files passed, 43 tests passed; FAIL 0, SKIP 0; duration 9.15s. Typecheck exit 0, không lỗi. Lint exit 1, **35 errors / 0 warnings**, ở 7 script có sẵn trong `src/features/contracts/.ua/tmp`:

- analyze-batch-4.cjs: 7 lỗi.
- assemble-final.cjs: 5 lỗi.
- ua-arch-analyze.mjs: 1 lỗi.
- ua-inline-validate.cjs: 8 lỗi.
- ua-tour-analyze.cjs: 4 lỗi.
- validate-graph.cjs: 6 lỗi.
- write-tour.cjs: 4 lỗi.

Các rule: @typescript-eslint/no-require-imports, no-undef (require/process/console), @typescript-eslint/no-unused-vars. Không sửa/xóa script hoặc config lint để làm xanh trong nhiệm vụ chỉ phân tích.

## Native integration

Thư mục chạy: repository root.

```powershell
dotnet test tests/backend/BHome.IntegrationTests/BHome.IntegrationTests.csproj --no-restore --filter 'FullyQualifiedName~Compact24ContractRegressionTests.HoldingTransfer|FullyQualifiedName~HoldingCancellationTests|FullyQualifiedName~Compact24RoomPricingLockTests' --logger 'trx;LogFileName=integration.trx' --results-directory docs/holding-policy/phase-1/test-results
```

Exit 0; PASS 0, FAIL 0, SKIP 3. Nhánh filter `Compact24RoomPricingLockTests` không match vì file đó khai báo partial class Compact24OwnerSetupTests; đã sửa lựa chọn bằng lệnh thứ hai dưới đây, không sửa test.

```powershell
dotnet test tests/backend/BHome.IntegrationTests/BHome.IntegrationTests.csproj --no-build --no-restore --filter 'FullyQualifiedName~ApprovedHoldingLocksRoomChargesUntilCancelledButDoesNotLockLocationOffers|FullyQualifiedName~SuccessorsAcrossRoomAndLocationScopesPreserveExactHoldingReferencesAndSelectNewOffers' --logger 'trx;LogFileName=pricing.trx' --results-directory docs/holding-policy/phase-1/test-results
```

Exit 0; PASS 0, FAIL 0, SKIP 2. Evidence [integration.trx](test-results/integration.trx), [pricing.trx](test-results/pricing.trx). Guard báo thiếu `BHOME_COMPACT24_TEST_ADMIN` để dùng PostgreSQL loopback disposable được ủy quyền. Không dùng connection string ứng dụng thay thế. Exit 0 với SKIP không được gọi là integration PASS.

## Tổng hợp và giới hạn

178 PASS, 0 FAIL, 5 SKIP trong tập test được chọn; lint FAIL là check riêng. A..I đầy đủ, live bank/provider, MinIO/PDF mới, expiry/conversion concurrency, legacy client compatibility: NOT RUN. Không có denominator toàn bộ test chưa chạy hoặc coverage percentage. Không phát sinh migration, không có chứng nhận nghiệp vụ mới đã chạy thành công.
