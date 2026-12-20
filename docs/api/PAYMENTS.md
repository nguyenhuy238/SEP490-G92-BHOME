# BH-25 Payment API

10/11/2026 — GET `/api/v1/debts/summary` dành riêng Owner, service kiểm tra lại Owner.
Nhận cùng bộ lọc Location/Room/billingPeriod/overdueOnly/paymentStatus/invoiceIds như danh sách debt;
trả `outstandingAmount`, `overdueAmount` (decimal string VND), `invoiceCount`, `overdueInvoiceCount`.
Tổng hợp toàn bộ bộ lọc, không áp Skip/Take; tham số phân trang vẫn được kiểm tra hợp lệ.
Chỉ Final Invoice có dư nợ, dựa trên cùng projection original + approved adjustments - verified allocations
và cùng ngày nghiệp vụ Asia/Ho_Chi_Minh với debt list. Không thay phân bổ, trạng thái hoặc chính sách tiền.
Không có dữ liệu trả số 0 xác nhận từ server; 401/403/400 giữ quy tắc auth/validation hiện có.
Truy vết UC-23, BF-06, GBR-02/10; không migration hoặc state transition.

Cập nhật **06/11/2026**, contract runtime Compact24. [Trạng thái toàn API](API_IMPLEMENTATION_STATUS.md),
[hoàn phần receipt chưa phân bổ](REFUNDS.md), [notification consumers](NOTIFICATIONS.md).

GET/PUT `/api/v1/receiving-bank-accounts/{locationId}` / `/api/v1/receiving-bank-accounts`:
Owner tạo phiên bản cấu hình với expectedVersion, humanVerified, bankIdentifier BIN 6 số,
accountNumber 6–19 số, accountHolder ASCII hoa, enabled, isDevelopmentDemo.
Mỗi version bất biến; bản mới nhất disabled ngừng cấp instructions.
Quyết định ngày 24/11/2026: cho phép cấu hình tài khoản thử nghiệm trên Staging để kiểm thử,
phù hợp [ma trận môi trường SePay Test](../development/BHOME_TEAM_ENVIRONMENT_SETUP.md).
`PUT /api/v1/receiving-bank-accounts/owner` và route theo Location cho phép tài khoản tổng hợp
(`isDevelopmentDemo=true`) trong Development/Testing, hoặc Staging khi `SePay:Enabled=true`, `Mode=Test`.
Production, Staging tắt SePay hoặc Mode=Live trả 400 `development_receiving_account_unavailable`,
không ghi version/audit. Luôn giữ cờ demo, xác nhận Owner và version/audit hiện hữu.
Lỗi định dạng hoặc thiếu xác nhận vẫn trả `invalid_receiving_bank_account`. Frontend giữ dữ liệu,
hiển thị đúng lỗi môi trường và không tự đổi tài khoản tổng hợp thành tài khoản thật.
Truy vết BF-06, UC-22, GBR-10/13 và BH-25: chỉ mở cấu hình tài khoản Sandbox;
không mở quyền đối soát thủ công demo, không tự bật SePay, cấp QR hoặc xác nhận thanh toán.
Các luồng thanh toán vẫn kiểm tra môi trường, nghĩa vụ Test/Live và binding của provider riêng.
Hồi quy: `ReceivingAccountValidationTests` kiểm tra Owner/Location, demo bị chặn, tài khoản được phép,
validation và Owner-only; `PaymentRuntimeModeTests` kiểm tra ma trận môi trường qua DI;
`Payments.test.tsx` kiểm tra lưu demo, lỗi môi trường, giữ form và xác nhận lại khi sửa.
GET `/api/v1/invoices/{id}/transfer-instructions`: Owner hoặc Tenant có InvoiceRecipients.
Số dư = server ledger. Draft/Settled/missing configuration không trả QR hoặc tài khoản giả.
QR dựng local với QRCoder 1.8.1 (MIT, PNG không cần System.Drawing), không gọi dịch vụ ngoài.
VietQR chuyển tài khoản dùng EMV TLV/CRC, đối chiếu [tài liệu và vector công khai của VietQR Kit](https://www.vietqr.io/generate).
Giới hạn QR: số tiền nguyên tối đa 13 chữ số, memo ASCII 25 ký tự; ngoài giới hạn trả
InstructionsOnly với hướng dẫn chính xác, không cắt số tiền hoặc reference. QR không chứng minh trả tiền.

Theo BF-06/UC-22/23/25 và [quyết định BH-25](../development/BH25_TRACEABILITY.md).
Invoice Final không bị sửa; trạng thái thanh toán được suy từ allocation ledger.
BH-41 bổ sung [approved adjustment effects](INVOICE_ADJUSTMENTS.md): payableAmount là
issued amount + tổng delta Approved/Final. Response payment có originalIssuedAmount,
approvedAdjustmentTotal, potentialExcessAmount, financialVersion, reviewStatus. Outstanding
không âm; phần dư được trả riêng PendingReview, không tự refund/credit. Debt/QR/allocation
dùng cùng nghĩa vụ hiệu lực, không cộng lại correction đã nằm trong issued amount.
Amounts là decimal strings VND nguyên. Lỗi theo ProblemDetails có code/correlationId.

| Method | `/api/v1` route                                     | Quyền / body                                                                                                                                                                          |
| ------ | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| POST   | `/payment-transactions`                             | Owner; bank/provider identity, bankReference, amount/currency/occurredAt, transferDescription, statementReference, verificationReason, proposedInvoiceId nullable, humanVerified=true |
| GET    | `/payment-transactions`                             | Owner; page/pageSize, locationId/roomId/billingPeriod                                                                                                                                 |
| GET    | `/payment-transactions/{id}`                        | Owner; metadata sao kê và kết quả đối soát                                                                                                                                            |
| POST   | `/payment-transactions/{id}/allocate`               | Owner; invoiceId, paidByUserId nullable, humanVerified=true                                                                                                                           |
| POST   | `/payment-transactions/{id}/reject`                 | Owner; reason; không xóa giao dịch, không undo tiền đã allocate                                                                                                                       |
| GET    | `/payment-transactions/{id}/reconciliation-history` | Owner; page/pageSize; append-only theo sequence                                                                                                                                       |
| GET    | `/invoices/{id}/payment`                            | Read model số tiền, balance/status và payer theo quyền                                                                                                                                |

Mọi POST cần header GUID `Idempotency-Key`: cùng key/payload replay, đổi payload 409.
Bank reference chuẩn hóa trim/uppercase; unique provider + reference chống nhập trùng giao dịch.
Claim normalized reference xuyên cọc/Invoice chống credit hai nghĩa vụ ngay cả khi chạy đồng thời.
Compact24 yêu cầu đúng transfer reference và dư nợ dương, nhưng không bắt buộc receipt bằng đúng
outstanding: số phân bổ là min(receipt đã xác minh, outstanding hiện tại). Thiếu tiền giữ dư nợ;
thừa tiền giữ phần chưa phân bổ chờ Owner xử lý. Sai memo, đã Paid hoặc bank claim đã dùng không
tạo allocation mới. Constraint exact-payment chỉ còn ở regression persistence legacy offline;
không áp quy tắc cũ đó cho runtime Compact24. Chi tiết chính sách ở cuối tài liệu.
Một bank transfer chỉ có một allocation. Paid không cấm xem lịch sử.
List giao dịch theo Location/Room/kỳ dùng hóa đơn đã allocate, rồi target của quyết định
đối soát mới nhất, rồi proposedInvoiceId; giao dịch ban đầu unmatched không biến mất sau match.
Amounts đọc từ debt query được chuẩn hóa scale 0; không trả chuỗi `.0` làm UI mất số tiền.
Giao dịch đánh dấu isDevelopmentDemo không được allocate ngoài Development/Testing.

SePay là provider opt-in với HMAC webhook, registry BH và JOB-03 trên ledger hiện có.
Mặc định `SePay:Enabled=false` giữ workflow Owner manual. `OwnerBankStatement` là Owner xác minh
bằng sao kê; `SePayTest`/`SePayLive` là provider xác thực, payer chưa được gán. Namespace
`SEPAY:TEST`/`SEPAY:LIVE` được dành riêng cho provider. Xem [SEPAY.md](SEPAY.md).
Event `payment.confirmed.v1` lưu trong PaymentConfirmedEvents cùng allocation, key allocationId,
payload contract `{allocationId, invoiceId, occurredAt}`; recipient lấy từ InvoiceRecipients và Owner.
`notification-publish` đã consume event sau commit, tạo inbox bền vững và dedup theo recipient/event;
không cập nhật event tài chính gốc bất biến. JOB-04 delivery/retry/lease đã có implementation,
nhưng provider email/push mặc định Unconfigured. Xem [NOTIFICATIONS.md](NOTIFICATIONS.md).
Không báo đã gửi ra ngoài chỉ vì inbox đã tạo; lỗi delivery không thay đổi allocation.

`GET /invoices/{id}/payment` dành cho Owner/Tenant có entitlement, Staff 403, ngoài snapshot 404.
Tenant thấy cùng Paid/Unpaid và các payment amount/date, với payer “Bạn”/“Khách thuê khác trong hóa đơn”/
“Chưa xác định người trả”; không trả bank reference, statement reference hay payer account/name của người khác.
Owner có thêm payer user ID; `GET /invoices/{id}/payment/eligible-payers` chỉ Owner, nhãn Resident tối thiểu.
PaidBy được Owner chọn khi xác minh bằng chứng, không lấy người đang xem hoặc VerifiedBy.

GET `/debts`: Owner/Tenant/Staff; chỉ outstanding Final invoices, một record/phòng/kỳ.
GET `/payment-invoices`: Owner/Tenant; cả Paid/Unpaid, dùng paymentStatus filter.
GET `/payment-history`: Owner/Tenant; allocations đã xác minh; Tenant không nhận bankReference/verifiedByUserId.
Các list lọc locationId/roomId/billingPeriod, page/pageSize trước pagination; overdueOnly áp
dueDate < Today ở Asia/Ho_Chi_Minh và outstanding > 0. Không phát sinh phí phạt hoặc tự nhắc nợ.
Staff chỉ thấy Location hiện được phân công: Room/kỳ/hạn/outstanding/overdue; total/paid null,
không có bank/payer/history. Không dùng assignment trong JWT để bỏ qua kiểm tra hiện tại.

`/payment-invoices` hỗ trợ repeated `invoiceIds=...` tối đa 100 ID để đọc trạng thái theo
trang Invoice trên Mobile trong một query, vẫn áp entitlement trước filter/count/pagination.
Mobile dùng expo-clipboard bản SDK 58 để sao chép thông tin theo thao tác người dùng,
không có nút Tenant tự xác minh hay sửa balance. QR bị ẩn ngay khi trạng thái server Paid.

# Chính sách thiếu/thừa tiền được ủy quyền ngày 05/11/2026

Nhánh SePay được yêu cầu ngày 12/11/2026 bổ sung provider-verified pathway, không giả danh Owner.
Quy tắc dưới đây tiếp tục áp dụng cho xác minh thủ công; cách phân bổ thiếu/thừa dùng chung ledger.

Trong phiên triển khai, người dùng yêu cầu chọn hướng xử lý khi chưa có tài liệu OQ và báo cáo lại. Compact24 áp dụng: chỉ Owner đã đối chiếu sao kê và xác nhận `humanVerified=true` được phân bổ; đúng mã hóa đơn/reference, invoice Final, dư nợ dương và bank claim chưa dùng vẫn là điều kiện bắt buộc. Số phân bổ = min(số nhận đã xác minh, dư nợ hiện tại) trong transaction/lock hiện hữu. Thiếu tiền giữ phần nợ còn lại và cho phép một giao dịch khác thanh toán tiếp; quá hạn vẫn tính trên dư nợ. Thừa tiền chỉ ghi có đủ hóa đơn, phần còn lại vẫn gắn receipt, không trở thành doanh thu/credit/hoàn tiền tự động và không dùng lại bank claim cho nghĩa vụ khác.

Status contract hiện hữu giữ `Paid/Unpaid`, hiển thị paidAmount/outstandingAmount để nhận biết đã trả một phần. Reason mới `verified_partial_payment` và `verified_excess_payment_pending_review`; TransferView bổ sung `allocatedAmount,unallocatedAmount` dạng chuỗi VND. GET receipt/list và replay giữ đúng reason/số tiền, không đổi partial thành full. Payment history và notification chỉ ghi số thực phân bổ; PendingReview của invoice bật khi receipt còn thừa. Owner Web giải thích quy tắc trước xác nhận và tách số đã/chưa phân bổ. Tenant Mobile đọc số đã trả/còn nợ từ backend như contract hiện hữu; không suy luận đã thanh toán từ số transfer.

Một receipt chỉ có một allocation hiện hữu. Số dư thừa giữ chờ Owner; bổ sung [hoàn tiền thủ công](REFUNDS.md): Owner lập yêu cầu/duyệt, tự chuyển khoản bên ngoài rồi đối chiếu sao kê và ghi chứng từ private. Không tự giải ngân hoặc tạo credit. TransferView.unallocatedAmount vẫn là phần receipt chưa phân bổ vào Invoice, không trừ trực tiếp bằng refund; RefundSource tách excess/refunded/reserved/available để không dùng lại số đã hoàn. PendingReview của Invoice chỉ tắt khi phần thừa đã Completed đủ (các lý do khác vẫn giữ). Không sửa Payment/Allocation/Final Invoice hoặc dùng lại bank claim.

Offline legacy regression giữ constraint exact cũ qua capability repository; production DI luôn Compact24, không dò schema/fallback legacy. Refunds chỉ dùng schema Compact24 hiện hữu. Không thay schema legacy hoặc database làm việc. Browser đã kiểm đúng payer/3 Tenant/Completed/evidence MinIO với dữ liệu tổng hợp; đây không phải bank provider acceptance. Chứng từ hoàn chỉ Owner xem, không đưa cho Staff hoặc Tenant khác cùng hóa đơn.

# Giao dịch dư toàn bộ — 11/11/2026

Receipt nhận sau khi hóa đơn/khoản phải thu đã thanh toán đủ hoặc Holding đã đóng có Owner confirmation riêng. Xem [hợp đồng hoàn tiền](REFUNDS.md). `paymentStatus` của danh sách receipt hỗ trợ thêm `ExcessRefundPending` và `ExcessRefundCompleted`; filter `settlementContractId` bao gồm disposition đích tương ứng. Chúng không tạo allocation và không tăng verified collections. Existing allocated excess vẫn dùng luồng refund cũ.

## Xác minh cọc trực tiếp — giới hạn số tiền (11/11/2026)

Khắc phục 24/11/2026: hướng dẫn chuyển khoản hóa đơn chấp nhận tài khoản Owner
được đánh dấu Test khi runtime cho phép tài khoản SePay Sandbox trên Staging.
Không yêu cầu bật chế độ thanh toán demo thủ công. Production vẫn từ chối tài khoản
Test; tài khoản phải đang bật và khớp binding SePay để cấp QR/mã BH. Đọc hướng dẫn
không ghi nhận thanh toán, thay đổi số tiền hoặc bỏ qua đối soát.

POST contracts/{id}/deposit-verifications giữ DTO/key cũ. Main tính remaining = RequiredDeposit - AppliedHoldingDeposit - tổng receipt cọc đã xác minh; số tiền vượt remaining trả 409 main_deposit_excess_requires_manual_review. Holding giữ lỗi holding_deposit_excess_requires_manual_review. Không nhận mới trên hợp đồng đóng hoặc phiên bản renewal/addendum (deposit_not_payable); exact-key replay vẫn hợp lệ. Không sửa số tiền sao kê để làm vừa remaining. Receipt vượt cọc cần nguồn receipt đầy đủ, phân bổ cọc và hoàn phần dư riêng; đường xác minh trực tiếp không thực hiện thay luồng này. Lịch sử đã có không bị viết lại.

### Đối soát QR tiền giữ chỗ qua SePay

BF-03 / UC-14 và BF-06 / UC-22, GBR-10/18, JOB-03. Nếu SePay báo giao dịch ở giây `00` và thời điểm này rơi trước lúc hoàn tất ký trong cùng phút, hệ thống đối chiếu với thời điểm phát hành mã chuyển khoản đã lưu. Chỉ đối soát tự động khi mã khớp đúng hợp đồng, được phát hành sau khi hai bên ký và trước lúc xác minh, trong hạn thanh toán. Giờ giao dịch gốc vẫn được ghi vào sổ thanh toán. Mã cũ chưa lưu thời điểm phát hành tiếp tục dùng quy tắc đối soát theo giờ giao dịch gốc.
