# Phải thu chuyển ra và cấn trừ cọc

Quyết định nguồn: yêu cầu được duyệt BR-15/19/20/21/22/23 (attachment 978b0212 ngày 10–11/11/2026), BF-04/06, UC-19/22/25, GBR-10/18. BR-21 thay cách giới hạn thiệt hại bằng số tiền cọc. Bàn giao vật lý không chờ quyết toán.

## Phạm vi đã thực hiện

### 21/11/2026 — Định giá theo từng mục kiểm tra trả phòng

- GET receivables bổ sung **roomCheckChargesSupported: true** chỉ ở Owner. Backend cũ không có thuộc tính; Tenant nhận false. Owner Web dùng cờ này để tránh gửi field bị phiên bản Backend cũ bỏ qua.
- POST receivables/damage nhận **roomCheckCode** tùy chọn, phải là một trong bảy mã HandoverRoomChecklist.RequiredCodes, với assetId=null. Chỉ chấp nhận mục biên bản Staff có status=Issue và ảnh bằng chứng gắn riêng đúng mục. Mỗi mã nguồn **damage:{contractId}:{roomCheckCode}** được thu một lần, có idempotency/review reference. Chứng từ trả về vẫn là SettlementReceivable và Tenant thấy roomCheckCode, mô tả, tiền, số dư.
- Với assetId, đối chiếu **biên bản đầu vào có chữ ký**: chỉ thu tài sản thiếu/hỏng hoặc chưa trả đủ phát sinh mới, không thu hao hụt đã ghi nhận trước khi Tenant nhận phòng. Ảnh phải gắn đúng tài sản cần định giá, không dùng ảnh tổng hợp hoặc mục khác.
- Chìa khóa thiếu có mã **roomCheckCode=access_room_key** riêng. Chỉ Owner được tạo nếu RoomKey trả lại ít hơn số bàn giao đầu vào và có ảnh trong keyEvidenceIds riêng; không được gán phí chìa khóa khi đã trả đủ hoặc không có baseline có cấu trúc.
- Nhánh cũ assetId=null và không có roomCheckCode vẫn đọc được từ lịch sử. Không cho tạo mới nhánh tổng hợp cho hồ sơ đã có bảy checklist, hoặc thu trùng cùng nguồn phòng bằng cả hình thức cũ và mới.
- Không sinh Invoice mới cho số tiền đã ghi thành receivable: cọc là một khoản phân bổ lên đúng nghĩa vụ, phần vượt cọc là số dư receivable và không thể thu lần thứ hai bằng Invoice độc lập.

### Owner chốt tài chính một lần (21/11/2026)

**POST /api/v1/contracts/{id}/move-out/receivables/final-close** — Owner thật đã đăng nhập, Idempotency-Key UUID bắt buộc.

Input: expectedReference (CHARGE-...), expectedChargeReviewId (UUID hoặc null), beneficiaryResidentId (UUID hoặc null), beneficiaryVerified, waivedIssueKeys (string[]), reason, humanConfirmed.

- expectedReference là tham chiếu mới nhất từ GET /move-out/receivables. expectedChargeReviewId là ID duyệt giá hiện hành (GET /charge-review); null chỉ khi Owner đã duyệt NoAdditionalCharges. Owner phải liệt kê chính xác mọi lỗi miễn phí, chưa định giá trong waivedIssueKeys: asset:<guid> hoặc room:<code> (bao gồm room:access_room_key). Backend so với lỗi Staff ghi nhận và khoản TenantDamage đã có, không mặc định giá 0; chưa đủ / mâu thuẫn phải 409.
- Một transaction có khóa payment-ledger → Location → Room tuần tự cấn cọc khả dụng vào từng khoản TenantDamage còn nợ, thông qua ApproveOffsetAsync và khóa idempotency con ổn định. Không tự phân bổ sang hóa đơn kỳ cũ, không giả giao dịch ngân hàng, không phát hành Invoice khác cho cùng nghĩa vụ.
- Nếu cọc thiếu: số thiếu vẫn nằm trong chính SettlementReceivable (có QR/tham chiếu và ledger phân bổ riêng), refundRequestId là null. Nếu còn cọc dương nhưng nghĩa vụ chưa giải quyết hoặc source có blocker: toàn bộ lệnh rollback.
- Khi số hoàn cọc bằng 0, không cần người thụ hưởng: beneficiaryResidentId=null, beneficiaryVerified=false vẫn hợp lệ. Với số hoàn dương, Owner bắt buộc chỉ rõ Resident đủ điều kiện và beneficiaryVerified=true; không dùng người đại diện mặc định.
- Nếu hoàn tất các khoản phải thu, nguồn deposit không có blocker, tiền hoàn dương và người nhận Resident đã được Owner xác minh: dùng chính RefundService.CreateDepositAsync dưới phiên đăng nhập Owner và financialReference mới, chỉ tạo REQUESTED. Owner còn phải duyệt và nhập chứng từ chuyển khoản thật; không tự APPROVED/COMPLETED.
- Response gồm contractId, reference, offsetIds, refundRequestId, refundStatus, outstandingAmount, remainingDeposit và metadata kiểm toán. Lịch sử SettlementFinancialCloseV1 bất biến trong contracts.history; cùng actor/key/payload replay ra kết quả cũ; khác payload hoặc snapshot hiện hành trả 409. Mọi thao tác thành công hoặc rollback đồng thời.
- Khi đã chốt thành công, backend chặn tạo thêm khoản thiệt hại, phí cuối kỳ, cấn cọc hoặc duyệt lại danh sách giá (lỗi settlement_financial_already_closed). Đối soát ngân hàng cho khoản phải thu còn nợ vẫn hoạt động; thay đổi giá sau khi chốt cần luồng mở lại riêng và không ghi đè lịch sử.

Endpoint không đóng hợp đồng, không tự thanh toán refund và không tạo nghĩa vụ Invoice thứ hai.

**Chưa tự động cấn cọc/hoàn tiền:** Thiếu quyết định miễn phí riêng cho từng lỗi và nguồn xác minh người nhận cọc trong trường hợp nhiều người thuê. Chỉ sau khi Owner chốt hết giá/miễn phí, đối chiếu hóa đơn, deposit và beneficiary mới được chạy orchestrator tạo offset/refund reservation; tuyệt đối không tự chuyển khoản.

- Owner duyệt khoản thiệt hại theo biên bản kiểm tra cuối kỳ đã xác nhận. Lưu nguồn phòng/tài sản, phiên bản biên bản, mô tả chi phí, chính sách tính là chi phí Owner xác nhận, ảnh và hash, người/thời điểm duyệt, nhóm người thuê của phòng tại thời điểm phát sinh. Không tự tạo chi phí, mức phạt hoặc hóa đơn quyết toán riêng.
- Khoản phải thu có thể lớn hơn cọc. Một nguồn phòng/tài sản trong cùng lần chuyển ra chỉ được ghi nhận một lần, kể cả khi biên bản được lập lại. Bản đã duyệt bất biến; chưa cung cấp thao tác sửa trực tiếp.
- Cấn trừ là quyết định riêng, chỉ Owner, chọn chính xác nguồn cọc và khoản phải thu hoặc hóa đơn Final thuộc chuỗi hợp đồng. Lưu snapshot số dư và tham chiếu đã xem. Một `payment_allocations` gắn một quyết định duyệt; không tạo người trả giả cho khoản cấn trừ.
- Dùng khóa giao dịch tài chính → Location → Room. Cấn trừ kiểm tra lại số dư nghĩa vụ, tiền cọc chưa dùng và chưa giữ cho hoàn tiền, hash ảnh thiệt hại. Retry cùng actor/key/input trả kết quả cũ; thay nội dung cùng key bị 409. DB cũng chặn phân bổ thiếu quyết định hoặc vượt nguồn/đích.
- Tenant xem theo nhóm quyền được chụp lúc duyệt, gồm người thuê khác đủ điều kiện trong phòng. Người mới vào sau không tự nhận nợ lịch sử. Kết thúc cư trú không mất quyền cũ. DTO Tenant loại danh sách ID người thuê khác và metadata của lệnh ghi.
- Không cho tạo kế hoạch khấu trừ kiểu cũ nếu đã có khoản phải thu/cấn trừ mới và ngược lại. Dữ liệu kế hoạch cũ được giữ để tiếp tục xử lý có kiểm soát; việc chuyển hoàn toàn endpoint cũ sang mô hình mới còn trong phần tiếp theo.

## API

Tất cả dùng xác thực; `NoStore`. Mọi POST cần UUID `Idempotency-Key`.

| Method | Đường dẫn                                                  | Quyền / dữ liệu                                                                                                                                                                      |
| ------ | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| GET    | `/api/v1/contracts/{id}/move-out/receivables`              | Owner hoặc Tenant thuộc hồ sơ/khoản phải thu. Trả `reference`, cọc còn dùng, khoản phải thu/số đã phân bổ/còn nợ/trạng thái, lịch sử cấn trừ. Owner nhận thêm hóa đơn đích và số dư. |
| POST   | `…/receivables/damage`                                     | Owner. `expectedReference`, `inspectionId`, `inspectionVersion`, `assetId` nullable cho phòng, `amount` VND nguyên dương, `description`, 1–5 `evidenceIds`, `humanConfirmed=true`.   |
| POST   | `…/receivables/deposit-offsets`                            | Owner. `expectedReference`, đúng một trong `receivableId`/`invoiceId`, `amount`, `reason`, `humanConfirmed=true`. Không tự chọn ưu tiên cấn trừ.                                     |
| GET    | `/api/v1/tenant/settlement-receivables?page=1&pageSize=20` | Tenant; lọc quyền trước phân trang, tối đa 25 hồ sơ/trang.                                                                                                                           |

Money JSON là chuỗi thập phân VND. Các trạng thái khoản phải thu được backend suy ra từ ledger: `Unpaid`, `PartiallyPaid`, `Paid`. Không dùng thao tác UI để xác nhận đã thanh toán.

### Quyết định hoàn cọc khi Tenant chủ động chấm dứt trước hạn (10/12/2026)

Cập nhật theo yêu cầu người dùng ngày 12/12/2026 (BF-04 / UC-19, BF-06): Owner
được nhập số cọc đồng ý trả lại ngay khi duyệt yêu cầu của Tenant cuối cùng.
GET `contracts/{id}/move-out/review` bổ sung `canChooseDepositReturn`,
`availableDeposit`, `approvedEarlyTerminationDepositReturn`. POST
`contracts/{id}/move-out/approve?expectedVersion=...` nhận body tùy chọn
`{ "earlyTerminationDepositReturn": "1000000" }`; client cũ gửi body rỗng vẫn hợp lệ.
Web/Mobile mặc định 0 đồng với trả trước hạn. Server kiểm tra Owner, phiên bản,
Tenant tự yêu cầu, chưa hết hạn, không còn hợp đồng tiếp tục ở và số tiền VND
nguyên từ 0 đến cọc khả dụng đã xác minh. Không cho sử dụng trường này ở nhánh
forced, hết hạn hoặc người rời trước.

Lựa chọn được lưu trong snapshot `Approved` của lịch sử trả phòng cùng giao dịch,
actor và phiên bản, không thêm schema và không tạo khoản chuyển tiền. Idempotency
bao gồm số tiền. Preview quyết toán trả `approvedEarlyTerminationDepositReturn`
để Web/Mobile điền lại; khi gửi proposal không có số tiền, server dùng lựa chọn đã
lưu và kiểm tra lại cọc khả dụng. Owner vẫn có thể điều chỉnh trước khi gửi đề xuất
theo quy trình đang có. Cấn trừ phí, Tenant xác nhận, duyệt hoàn và xác minh chuyển
khoản giữ nguyên. Lịch sử cũ không có lựa chọn tiếp tục mặc định giữ cọc.

Kiểm thử: duyệt 0/một phần/toàn bộ cọc, nạp lại sau duyệt, replay và đổi payload,
vượt cọc/số âm/lẻ đồng, Staff/Tenant bị từ chối, còn người ở tiếp, gửi quyết toán
không nhập lại số tiền và các kết quả còn phải thu/còn dư/đã đủ tiền.

Kiểm chứng ngày 12/12/2026: 200 unit test backend (ContractServiceTests và
MoveOutProposalSettlementRulesTests), 26 test Owner Web và 108 test Mobile đạt;
TypeScript hai client, ESLint các file thay đổi và Prettier đạt. Bảy ca tích hợp
PostgreSQL/MinIO đã đạt: sáu ca ở lượt chung, ca trả 0 đồng chạy lại riêng và đạt.
Lượt đầu phát hiện lỗi đọc chuỗi tiền trong DTO review và kỳ vọng số allocation
của fixture 0 đồng; cả hai đã sửa. Build/test dùng thư mục artifacts riêng vì API
đang chạy khóa apphost ở thư mục mặc định. Kiểm tra giao diện Web ở 1280px và
390px bằng dữ liệu tổng hợp, không tràn ngang. Backend local cần khởi động lại để
nạp hợp đồng API mới; không cần chạy migration.

Thay đổi nghiệp vụ được Owner yêu cầu cho BF-04 / UC-19 và quyết toán BF-06: GET `…/receivables/proposal` trả `tenantEarlyTermination`. POST cùng đường dẫn nhận thêm `earlyTerminationDepositReturn` tùy chọn (VND nguyên, từ 0 đến cọc còn khả dụng đã xác minh), chỉ áp dụng khi Tenant chủ động trả phòng trước hạn được duyệt. Không áp dụng cho Holding, trả đúng hạn hoặc forced close. Nếu thiếu trường và không có lựa chọn lưu lúc duyệt yêu cầu, giữ quy tắc cũ giữ toàn bộ cọc còn khả dụng. Owner Web/Mobile hiển thị cảnh báo vàng và số tiền đồng ý trả lại trước cấn trừ. Đề xuất bất biến lưu lựa chọn; phần không trả lại được ghi khoản `EarlyTerminationDeposit` và cấn trừ trước, phần trả lại được dùng cấn trừ phí quyết toán hiện có. Chỉ số dư dương được hoàn qua yêu cầu Tenant, Owner duyệt, ghi nhận chuyển khoản và minh chứng; số dư âm theo khoản phải thu hiện có. Không thay đổi điều kiện đối chiếu nợ/hóa đơn, xác minh thanh toán, quyền truy cập, bằng chứng, idempotency hoặc điều kiện đóng hợp đồng. Không đổi schema hay lịch sử đề xuất cũ.

## Nối ngân hàng thủ công

- `GET …/receivables/{chargeId}/transfer-instructions`: Owner/Tenant thuộc khoản phải thu. Trả tài khoản nhận đã cấu hình, nội dung, số dư và QR nội bộ; tài khoản chưa sẵn sàng thì không trả chi tiết nhận tiền. QR không xác nhận thanh toán.
- `GET …/receivables/{chargeId}/payment-status`: cùng quyền đọc và giới hạn môi trường Test/Live; chỉ trả `contractId`, `receivableId`, `outstandingAmount` (chuỗi thập phân) và `status` (`Unpaid`, `PartiallyPaid`, `Paid`). Số dư được tính trực tiếp từ khoản phải thu bất biến và các phân bổ ledger đã ghi nhận. Không phát mã thanh toán, không dựng lại quyết toán và không trả thông tin tài khoản. Mobile mở modal bằng `transfer-instructions`, sau đó dùng `payment-status` để cập nhật mỗi 5 giây; chỉ tải lại QR khi số dư thay đổi hoặc cần khôi phục xác minh. Khi lỗi xác minh hoặc đã thanh toán đủ, ẩn QR/thông tin chuyển khoản.
- `POST …/receivables/{chargeId}/bank-allocations`: Owner; body gồm `expectedReference`, `transferId` đã xác minh qua payment API hiện có, `paidByUserId` nullable, `humanConfirmed=true`; cần Idempotency-Key.
- Owner chọn khoản tiền đã xác minh từ `/api/v1/payment-transactions`, rồi chọn khoản đích/người thực trả tại sổ phải thu. Nội dung không khớp hoặc mã đã claim giữ PendingReview và không giảm nợ. Một receipt chỉ ghi tiền một lần; phân bổ min(received, outstanding), tiền dư không chuyển thành Tenant Credit.
- Nguồn hoàn Receipt hiện có chọn đúng Resident liên kết người thực trả trong snapshot, kể cả khác người đại diện và không còn ở phòng. Chưa xác định được người trả thì chờ xác minh; chưa có nhánh hoàn cho người trả bên ngoài không có Resident được xác minh.
- GET payment-transactions hỗ trợ `settlementContractId`, lọc trước phân trang. TransferView thêm `allocatedSettlementContractId`/`allocatedSettlementReceivableId`.
- Thông báo khoản phải thu/offset/tiền nhận có khóa dedupe, không chứa số tiền hoặc sao kê; in-app/email intent cùng giao dịch tiền. Resolve target kiểm lại quyền snapshot trước khi điều hướng Tenant.
- Nhóm chịu nghĩa vụ giới hạn theo thời điểm kiểm tra cuối: người kích hoạt hợp đồng sau lúc kiểm tra, kể cả cùng ngày, không nhận thiệt hại cũ. Hợp đồng đã kết thúc trước ngày phát sinh bị loại.

## Persistence và migration

Vẫn 24 bảng. `SettlementReceivableV1` và `DepositOffsetApprovalV1` là record bất biến trong `contracts.history`. Thêm ba cột nullable vào bảng phân bổ hiện hữu: `target_settlement_contract_id` (FK), `settlement_receivable_id`, `deposit_offset_approval_id`; ràng buộc đúng một đích, cặp tham chiếu khoản phải thu, index duy nhất cho quyết định cấn trừ, trigger kiểm nguồn/đích. EF migration `20261111035703_SettlementReceivableLedger`; không đổi baseline cũ, không migrate DB làm việc.

Migration `20261111050000_SettlementBankAllocations` chỉ bổ sung SQL guard, không đổi EF model. Trigger kiểm receipt verified/chưa dùng/chưa claim, người trả đủ điều kiện và số tiền đúng phần còn nợ. `SettlementBankAllocationV1` lưu quyết định, actor, target, key/fingerprint, money effect và phần ngoài phân bổ. Không migrate DB làm việc.

## Còn phải hoàn thành

Tính điện/nước chốt từ baseline đã tính tiền, tiền thuê tháng lẻ theo chính sách hiệu lực, duyệt danh sách phí cuối kỳ hoàn chỉnh, điều chỉnh khoản đã duyệt, hoàn phần cọc dư sau cấn trừ và đưa các khoản mới vào tổng thu/nợ của báo cáo tài chính. Báo cáo đã nhận diện nhánh hoàn dư mới, nhưng chưa tổng hợp doanh thu/phải thu mới. Hiện sổ vẫn giữ các blocker quyết toán tương ứng; không coi một khoản thiệt hại là đã duyệt toàn bộ nghĩa vụ. Bank/MySign/Email/SMS sandbox thật còn thiếu nhà cung cấp/access.

## Bằng chứng kiểm thử

Kiểm thử trên PostgreSQL local dùng DB `bhome_compact24_<uuid>` riêng, xóa sau mỗi fixture; object storage là test substitute rõ ràng. Không phải bằng chứng MinIO/bank thật.

- Hai kịch bản API tích hợp mới: 600.000đ phải thu, 400.000đ cọc phân bổ qua hai quyết định, còn 200.000đ sau bàn giao; quyền người cùng phòng/người ngoài; replay/race; không thêm/sửa hóa đơn; DB từ chối bypass; ảnh bị thay đổi bị chặn; hóa đơn có điều chỉnh Final được cấn đúng số dư.
- Migration upgrade/replay, snapshot, bốn ca physical release và hai ca khoản phải thu: **8 PASS** sau thay đổi backend cuối.
- Nhóm hồi quy payment/contract/invoice/refund/finance hiện hữu: **71 PASS**. Application unit: **387 PASS**. Owner Web 3 file/**20 PASS**; Mobile 1 file/**1 PASS**.
- Owner/Mobile typecheck, ESLint các file thay đổi, `git diff --check`: PASS. Chưa chạy native UI E2E hoặc kiểm thử provider thật cho phần này.

Sau bước nối ngân hàng thủ công: nhóm 3 ca khoản phải thu + migration + snapshot **5 PASS**; payment/refund/finance/inbox regression **46 PASS**; Application unit **387 PASS**; Owner 3 file/**10 PASS**, Mobile 3 file/**25 PASS**; typecheck hai client và changed-file ESLint PASS. Ca mới chạy thiếu → dư → hoàn 50.000đ cho người thực trả khác đại diện; trùng reference/replay/concurrency; tài khoản nhận chưa cấu hình/đã cấu hình; trạng thái sau bàn giao; người vào cùng ngày nhưng sau kiểm tra bị loại; quyền target thông báo; không lộ sao kê trong thông báo. Đây là dữ liệu tổng hợp và xác minh thủ công trong test, **không phải PASS bank sandbox thật**.

## Chốt tiền thuê/phí và xác nhận đủ khoản thu (11/11/2026)

Owner-only, cùng prefix `/api/v1/contracts/{id}/move-out/receivables`:

- GET/POST `final-fixed-charges`: preview/duyệt tiền thuê và phí cố định. POST có `chargeCode`, `expectedReference`, `policyAppliesToSignedTermsConfirmed`; header Idempotency-Key. Snapshot lưu giá, policy/version hoặc hash hợp đồng, số ngày phòng có người, lựa chọn tháng lẻ/làm tròn và vị trí giá lũy kế. Không tự phân chia nợ cá nhân hoặc suy luận free text.
- GET/POST `charge-review`: kiểm tra/Owner xác nhận danh sách khoản thu đầy đủ. POST có `expectedReference`, `reason`, `allChargesConfirmed`; header Idempotency-Key. Thiếu điện/nước/rent/phí đã đối chiếu thì 409; nguồn thay đổi thì 409. Review gắn phiên bản biên bản, quyết định Owner và các khoản thu bất biến. Thanh toán không làm mất xác nhận nguồn.

Khoản FinalFixed hoặc Utility đã ghi nhận được loại khỏi hóa đơn định kỳ sau đó; Final cũ giữ nguyên. Tháng cuối có nguồn phải thu đầy đủ và Owner review không yêu cầu tạo Final Settlement Invoice. Các tháng trước vẫn phải đủ đối chiếu. Nếu phòng còn người thuê tiếp, không tự dựng phần tiền thuê riêng; chờ hóa đơn chung/đối chiếu hợp lệ.

Settlement summary và deposit-refund source có `approvedDepositOffsets` (decimal dạng string). Hoàn phần cọc sau offset yêu cầu `deductionsConfirmed=true`, `noDeductionsConfirmed=false`, không truyền `expectedDeductionPlanId` khi không có kế hoạch legacy. Backend xác nhận nguồn offset, số dư, mọi khoản nợ và review trước reserve/approve/execute. Cọc dùng hết có trạng thái không cần hoàn; còn dư chỉ Completed khi Owner ghi nhận thực chi và bằng chứng private. Quyền Tenant summary che operation key/fingerprint và lọc charge IDs.

Giới hạn còn xử lý: điều chỉnh tiền thuê đã phát hành trước ngày đi thực tế cần đối chiếu rõ policy/coverage; không tự thu âm hay sửa Final. Legacy deduction creation, Holding cancellation disposition, finance aggregation và provider/UI E2E vẫn thuộc các slice tiếp theo.

## 11/11/2026 — Đối chiếu ngày đi sớm với điều chỉnh rent đã duyệt

BR-13/16/19: hóa đơn Final tính trước ngày bàn giao không bị sửa. Nếu daily policy cho tiền thuê thấp hơn, preview giữ Pending cho tới khi phần giảm đủ được Owner duyệt trên đúng mã phí; Pending/Rejected không có hiệu lực, các quyết định tăng lại được tính net. Snapshot lưu ID quyết định, giá policy theo ngày thực tế và vị trí giá gốc đã ghi nhận; không thu lại discount ở lần tính sau. FullMonth vẫn theo lựa chọn Owner, không tự giảm theo ngày. Owner Web hiển thị căn cứ giảm và số phải thu thêm; Tenant Mobile nêu nguồn điều chỉnh.

Files: FixedChargeCalculation, FixedChargeCoverageRepository, shared contracts, FinalFixedChargesPanel, TenantSettlementReceivables và regression tests. Không schema/migration. Đã chạy: Application unit 399 PASS; PostgreSQL disposable fixed/utility/invoice regression 19 PASS, gồm Tenant gửi điều chỉnh → Pending chưa được dùng → Owner approve → zero acknowledgement, Final không đổi; Owner fixed-charge component 3 PASS; Owner/Mobile typecheck, changed-file ESLint PASS trước lần bổ sung hiển thị cuối (sẽ kiểm tra lại trong commit gate). Storage/inspection fixtures synthetic, không UI E2E/provider thật.

## Holding cancellation và hoàn cọc trước account

POST `/api/v1/contracts/{id}/holding-cancellation` Owner-only, Idempotency-Key; body `reason`, `cause` (0 TenantVoluntary, 1 OwnerCannotProvideRoom), `humanConfirmed=true`. Cause bắt buộc, không mặc định. Nhánh 0 không cho hoàn cọc; nhánh 1 dùng GET/POST `/api/v1/contracts/{id}/deposit-refunds` và workflow refund decision/execution có ảnh private. Source và beneficiary được kiểm lại server-side. Không tự tạo User; Resident verified là beneficiary có thể chưa có account. Native ledger đã dùng/hoàn/chuyển chặn cancel.

GET `holding-deposit` bổ sung disposition gồm cause/status/forfeitedAmount/refundRequired/refunded/reserved/financialReference. Tiền decimal dạng string; RefundReserved chưa phải thực chi. RefundCompleted chỉ từ Completed có evidence; nguồn zero tiền là NotRequired. Staff vẫn xem deposit status được phép nhưng không nhận disposition. Canceled history cũ không có cause được giữ cho manual review, không tự suy diễn mất cọc/hoàn tiền.
