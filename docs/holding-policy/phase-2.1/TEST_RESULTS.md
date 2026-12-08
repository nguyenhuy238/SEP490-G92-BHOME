# Kết quả Phase2.1

Ngày 04/12/2026. Tập chọn lọc, không phải coverage toàn hệ thống.

- Backend build native Rebuild: PASS, 0 warnings/errors.
- Unit: 133 PASS, 0 FAIL/SKIP; `test-results/unit.trx`.
- Native core: 17 PASS, 0 FAIL/SKIP; `test-results/native-core.trx` (có paid-rent scenario trước assertion late receipt bổ sung). Final paid-rent rerun: 1 PASS, 0 FAIL/SKIP, `test-results/native-paid-race.trx`; gồm late receipt và activation đồng thời expiry tại thời điểm đã quá hạn. Đây là cùng một test mở rộng, không cộng vào tổng độc lập.
- Owner Web: 31 PASS, 0 FAIL/SKIP, `Contracts.test.tsx`, `AdvanceRent.test.tsx`; stderr jsdom canvas getContext baseline, test exit 0.
- Mobile: 17 PASS, 0 FAIL/SKIP, `holding-main-start.test.tsx`, `holding-disposition.test.tsx`; gồm test thông báo expiry ba khoản tiền.
- Owner Web và Mobile typecheck: PASS. Diff whitespace check: PASS. Lint không chạy lại trong Phase2.1; Phase2 có 35 lỗi baseline `.ua/tmp`, không sửa.

Lệnh unit:

```powershell
dotnet test tests/backend/BHome.Application.UnitTests/BHome.Application.UnitTests.csproj --no-restore -p:OutputPath=C:/Users/baolo/AppData/Local/Temp/bhome-holding-phase21-unit/ -p:UseAppHost=false --filter 'FullyQualifiedName~ContractServiceTests|FullyQualifiedName~HoldingCancellationRulesTests|FullyQualifiedName~HoldingExpiryDispositionTests' --logger 'trx;LogFileName=unit.trx' --results-directory docs/holding-policy/phase-2.1/test-results
```

Lệnh native (runner dùng PostgreSQL16 disposable riêng, không DB nghiệp vụ):

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File docs/holding-policy/phase-2/Run-NativeTests.ps1 -Filter 'FullyQualifiedName~Phase21|FullyQualifiedName~Phase2Native|FullyQualifiedName~HoldingCancellationTests|FullyQualifiedName~GenuinelySignedHoldingExposesSandboxQrToAssignedStaffWithoutSimulationOrPaymentEffects'
Copy-Item docs/holding-policy/phase-2/test-results/native.trx docs/holding-policy/phase-2.1/test-results/native-core.trx
powershell -NoProfile -ExecutionPolicy Bypass -File docs/holding-policy/phase-2/Run-NativeTests.ps1 -Filter 'FullyQualifiedName~Phase21PaidInitialRentExpiresToReviewWithoutRefundOrActivation'
```

Frontend tại thư mục tương ứng:

```powershell
npm.cmd test -- src/features/contracts/Contracts.test.tsx src/features/contracts/AdvanceRent.test.tsx
npm.cmd run typecheck
```

```powershell
npm.cmd test -- src/__tests__/holding-disposition.test.tsx src/__tests__/holding-main-start.test.tsx
npm.cmd run typecheck
```

## Ma trận 20 yêu cầu

1. Không Main: native PASS, 600k forfeited, 0 cần xử lý.
   2–4. Main Draft/PendingSigning/PendingActivation: native PASS, Cancelled, Holding Expired, room released.
2. Main Active trước hạn: native fixture PASS giữ Active/Converted/Occupied; existing signed-payment activation regression PASS.
3. Credit đã phân bổ: native PASS allocation gốc còn một; disposition credit ended.
4. Cọc đóng thêm 2.4m: native PASS, PendingManualReview và receipt còn.
   8–9. Tiền thuê/full initial trước expiry: native paid sandbox scenario PASS trong core; bộ số chính xác 600k+5.4m là unit snapshot, không gọi exact native E2E.
5. Late webhook: PASS trong paid-rent rerun; reference mới sau cancellation tạo một receipt VERIFIED, không có allocation, Main vẫn Cancelled. Evidence: `test-results/native-late-payment.trx`.
6. Late signing callback: native invitation revoke/OTP/session invalidation PASS; full provider callback race NOT RUN. Guards outcome terminal được thêm nhưng không coi code inspection là integration PASS.
7. Lặp job: native PASS; concurrent expiry jobs PASS, một review/source.
8. Activation đối đầu expiry: PASS cho Main đã thanh toán đủ tại thời điểm quá hạn, HTTP activation và expiry job chạy đồng thời; activation trả 409, Main Cancelled, Holding Expired, tiền thuê pending review. Evidence `native-paid-race.trx`. Interleaving đúng sát thời điểm chuyển deadline với provider đang in-flight chưa chạy; không suy rộng thành mọi race đã được chứng minh.
9. Rollback: native PASS với failure trigger trong disposable DB, mọi lifecycle/review/Room rollback; retry thành công.
10. Ngày Main không đáp ứng deadline: native conversion PASS reject; preparation gọi cùng guard, endpoint-specific negative test NOT RUN.
11. OwnerCannotProvideRoom: native regression PASS cùng workflow thực hiện refund cũ.
12. Hợp đồng/financial history: native source allocations/receipts giữ nguyên; không quét production documents, toàn historical corpus NOT RUN.
13. Room availability: native PASS cancelled source Available, active Main Occupied.
14. Tái credit: native source Expired/Main Cancelled, existing allocation retained; Phase2 anti-reuse tests PASS; exhaustive alternate entry points NOT RUN.
15. Conversion Phase2: 7 Phase2Native test PASS; không chạy toàn solution hoặc mọi shared/advance permutation.

## Các lần thử lỗi

Docker daemon chưa chạy: test blocked trước DB, sau đó khởi động Docker Desktop và chạy disposable. Hai lỗi analyzer Assert.Single/Where và local shadow variable được sửa trong test. Paid expiry test lần đầu dùng host TimeProvider system nên Main không hết hạn; sửa test inject fixture.Clock cho scenario, core 17 PASS. Không nới production expiry rules để test xanh. Late-reference assertion lần đầu tìm raw bank reference nên thất bại: `transaction_reference` lưu khóa SePay SHA-256 gồm mode/gateway/account/reference. Sửa assertion theo identity thực tế và chạy lại: 1 PASS, 0 FAIL/SKIP; build 0 warnings/errors. Không sửa production receipt logic để làm test xanh.

## Giới hạn và readiness

RefundOrReviewRequired là nghĩa vụ pending có audit, không phải refund đã thực thi. Chưa có command xử lý cuối cho initial rent trên Main Cancelled trong phạm vi này. Không tuyên bố financial readiness hoặc Ready for Phase3. Device/browser screenshots, real bank/provider và race đúng sát deadline với provider in-flight còn NOT RUN. Không migration DB nghiệp vụ, không commit/push, không Phase3.
