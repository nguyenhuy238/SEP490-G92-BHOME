# Phase 2 Kết quả kiểm tra

Ngày 04/12/2026, working tree member/Long. Số liệu cuối từ TRX/JSON; không cộng lần chạy lặp lại.

| Phạm vi                              |    PASS |  FAIL |  SKIP | Evidence                          |
| ------------------------------------ | ------: | ----: | ----: | --------------------------------- |
| Backend application unit được chọn   |     141 |     0 |     0 | unit.trx                          |
| Native core PostgreSQL16             |      20 |     0 |     0 | native-core.trx                   |
| Native shared-room advance lifecycle |       1 |     0 |     0 | native.trx                        |
| Owner Web, 3 files                   |      33 |     0 |     0 | owner-web.json                    |
| Mobile, 4 files                      |      44 |     0 |     0 | mobile.json                       |
| Tổng tập được chọn                   | **239** | **0** | **0** | Không phải coverage toàn hệ thống |

20 native core gồm 7 case Phase2 mới (credit 500k/3m, nhiều kỳ, thiếu/thừa, rollback, expiry); 2 cancellation; 2 pricing lock; 1 HoldingTransfer; 5 advance checkout; 2 shared-initial migration; 1 Holding ký bằng synthetic test signer → Main → sandbox bank → activation. Đây là thực thi tài liệu/ledger/HTTP trên dữ liệu tổng hợp, không phải giao dịch hoặc provider production.

## Backend

Tại repository root:

```powershell
dotnet test tests/backend/BHome.Application.UnitTests/BHome.Application.UnitTests.csproj --no-restore -p:OutputPath=C:/Users/baolo/AppData/Local/Temp/bhome-holding-phase2-unit-build/ -p:UseAppHost=false --filter 'FullyQualifiedName~ContractServiceTests|FullyQualifiedName~HoldingCancellationRulesTests|FullyQualifiedName~ContractPaymentModeTests' --logger 'trx;LogFileName=unit.trx' --results-directory docs/holding-policy/phase-2/test-results
powershell -NoProfile -ExecutionPolicy Bypass -File docs/holding-policy/phase-2/Run-NativeTests.ps1 -Filter 'FullyQualifiedName~Phase2Native|FullyQualifiedName~HoldingCancellationTests|FullyQualifiedName~ApprovedHoldingLocksRoomChargesUntilCancelledButDoesNotLockLocationOffers|FullyQualifiedName~SuccessorsAcrossRoomAndLocationScopesPreserveExactHoldingReferencesAndSelectNewOffers|FullyQualifiedName~Compact24ContractRegressionTests.HoldingTransfer|FullyQualifiedName~AdvanceRentClosesCheckoutAfterMandatoryAndWholeOptionalPeriodsWithoutChangingActivation|FullyQualifiedName~SharedMainInitialPaymentMigrationTests|FullyQualifiedName~GenuinelySignedHoldingExposesSandboxQrToAssignedStaffWithoutSimulationOrPaymentEffects'
Copy-Item docs/holding-policy/phase-2/test-results/native.trx docs/holding-policy/phase-2/test-results/native-core.trx
powershell -NoProfile -ExecutionPolicy Bypass -File docs/holding-policy/phase-2/Run-NativeTests.ps1 -Filter 'FullyQualifiedName~AdvanceRentSurvivesSourceDepartureAndReturnsUnusedRentOnlyToVerifiedSourcePayerAtRoomEnd'
```

Runner tạo PostgreSQL16 riêng với random loopback port/password, tạo/drop DB disposable rồi dừng đúng container do nó tạo; không lấy credentials ứng dụng. Backend native Rebuild cuối: **0 warnings, 0 errors**. Cả 5 native test từng SKIP Phase1 đều thực thi. Docker cuối đợt chỉ còn hai container dev ban đầu.

## Owner Web

Thư mục src/owner-web:

```powershell
npm.cmd test -- src/features/contracts/AdvanceRent.test.tsx src/features/contracts/Contracts.test.tsx src/features/contracts/pages/HoldingSettingsPage.test.tsx --reporter=json --outputFile=../../docs/holding-policy/phase-2/test-results/owner-web.json
npm.cmd run typecheck
npm.cmd run lint
npm.cmd run build
```

Typecheck PASS. Lint exit 0, một warning có sẵn ở ContractsNavigation.test.tsx:138 về globals. Build ban đầu FAIL vì deploy guard từ URL API local. Build lại trong process với VITE_API_BASE_URL và VITE_DEPLOYMENT_ORIGIN cùng `https://owner-staging.103.146.23.157.sslip.io`, VITE_API_MODE=api: **PASS**; env được restore, không deploy/gọi staging. Build cảnh báo chunk >500 kB.

Web tests phát stderr jsdom canvas getContext chưa implement ở OwnerSigningPanel; 33 tests vẫn PASS. Không cài dependency/sửa panel ký để che warning.

## Mobile

Thư mục src/mobile:

```powershell
npm.cmd test -- src/__tests__/holding-main-start.test.tsx src/__tests__/holding-draft.test.tsx src/__tests__/holding-preparation-refresh.test.tsx src/__tests__/holding-allocation.test.tsx --reporter=json --outputFile=../../docs/holding-policy/phase-2/test-results/mobile.json
npm.cmd run typecheck
npm.cmd run lint
```

Typecheck cuối PASS. Lint FAIL: **35 errors / 0 warnings** ở 7 script `.ua/tmp`: analyze-batch-4.cjs, assemble-final.cjs, ua-arch-analyze.mjs, ua-inline-validate.cjs, ua-tour-analyze.cjs, validate-graph.cjs, write-tour.cjs. Lỗi require import/no-undef/unused có sẵn từ Phase1; không sửa ngoài scope.

Prettier check 10 TS/TSX thay đổi PASS; `git diff --check` trên tập Phase2 PASS. Không commit/push hoặc migration DB nghiệp vụ.

## Các lần thử chưa qua và cách xử lý

- Build mặc định bị API local đang chạy khóa BHome.Api.exe: chuyển test output sang temp, không stop API.
- Compiler variable rename/nullable và ActionField/typecheck lỗi cục bộ được sửa trước lần chạy cuối.
- Native fixture thiếu synthetic encryption options: thêm random test keys trong test options; không lấy secret người dùng.
- Fixture expiry dùng host clock chưa đúng: dùng host demo clock và shared synthetic identity options; native job sau đó expire thực.
- Hai regression cũ gửi request thiếu ngày/kỳ vọng false bypass rent: update scenario theo API/policy mới và giữ assertions chống double allocation. Incremental output có lần chạy assembly cũ; runner cuối Rebuild sạch, 20/20 PASS trên assembly cập nhật.
- Truyền -t:Rebuild trực tiếp dotnet test bị parser hiểu là list-tests: runner đã tách dotnet build -t:Rebuild và dotnet test --no-build.

Các lần lỗi trên không được gọi PASS. Lint Mobile vẫn FAIL như ghi.

## Giới hạn

Fixture 500k/7 ngày không phải Owner Settings E2E vì chưa mở numeric policy. Chưa chạy mọi tổ hợp shared Holding/advance, schema live, visual layout/device, mọi DOCX/PDF mẫu hoặc provider/bank production. Có một native regression thực thi PDF/signature/sandbox checkout; không thay nghiệm thu toàn Template Engine.

Pending conversion hết hạn vẫn cần policy. Native expiry test xác minh không tự xóa/hoàn credit và không cho Main mất điều kiện nguồn activate.
