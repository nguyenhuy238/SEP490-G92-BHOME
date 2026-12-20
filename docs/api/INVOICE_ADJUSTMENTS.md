# UC-24 — Invoice Adjustment API

Cập nhật **06/11/2026**: runtime Compact24; [trạng thái](API_IMPLEMENTATION_STATUS.md).
Correction Draft và effect Final giữ nguyên hai cơ chế riêng; không ghi đè hóa đơn đã Final.

Cập nhật **20/12/2026** (BF-06 / UC-24, DBR-07, GBR-01/02): sửa lỗi 500 khi đọc
`GET /invoices/{id}/adjustments` và lọc yêu cầu theo trạng thái Approved/Rejected.
Compact24 đọc `decision_snapshot` bằng SQL có tham số vì provider hiện tại không dịch
được `Nullable<JsonElement>.Value.GetProperty` trong LINQ. Danh sách tác động chỉ lấy
Approved, sắp theo sequence giảm dần và phân trang tại PostgreSQL. Quyền truy cập hóa
đơn, bảo mật yêu cầu riêng và dữ liệu hóa đơn giữ nguyên. Test hồi quy
`Compact24PaymentRegressionTests.ApprovedAdjustmentEffects` bao phủ danh sách rỗng,
Pending/Rejected, phân trang, co-Tenant, Staff, Tenant ngoài hóa đơn và đầu vào sai.

Cập nhật cùng ngày (BF-03/04/06, UC-15/21/24, GBR-01/02, DBR-07): Tenant xem một
danh sách yêu cầu trong phạm vi quyền hiện có, mới nhất trước, mở rộng chi tiết ngay
dưới từng yêu cầu; bỏ hai tab Yêu cầu của tôi/Đã duyệt và không gọi danh sách effects
từ màn hình này. Endpoint effects vẫn được giữ để tương thích với các client khác.

Với **Draft**, `financials.prepaidRentApplied` là khấu trừ **dự kiến** từ kỳ tiền thuê
đã được backend xác nhận có tiền. `allocatedPayments` vẫn chỉ phản ánh thanh toán hóa
đơn thực tế; `outstandingAmount` trừ thêm khoản trả trước dự kiến. Tổng phí không bị
viết lại. GET không tạo usage, không đổi Draft thành Paid và không ghi nhận thêm
doanh thu. Ví dụ: tổng phí 3.062.000, trả trước 3.000.000, dự kiến còn trả 62.000 VND.
Với **Final**, giữ nguyên cách tính từ ledger usage, không khấu trừ trả trước lần hai.
Owner và Tenant dùng cùng số dư này; `currentInvoice` trong chi tiết yêu cầu cũng
trả `prepaidRentAmount` và `draftRemainingAfterPrepaidRent` tương ứng.

Hợp đồng Main/Renewal đang Active của Tenant hiển thị ngày bắt đầu/kết thúc từng kỳ
đã thanh toán từ trường `advanceRent` của GET `/contracts/{id}`, không coi kỳ
REGISTERED là đã trả tiền. Trường này chỉ được điền cho Owner/Tenant có quyền xem
hợp đồng Active, không trả cho Staff. Không gọi API checkout `/initial-payment`
để xem lịch sử vì API đó yêu cầu điều kiện ký và có thể trả 409
`initial_payment_signatures_required` trên dữ liệu hợp đồng lịch sử. Không thay đổi
điều kiện ký, phát mã QR, kích hoạt hoặc mở rộng quyền xem của co-Tenant/Staff.
Test `DraftAdjustmentShowsFundedRentAndRemainingBalanceWithoutConsumingItTwice`
kiểm tra số dư trước/sau phát hành, Owner/Tenant, Tenant ngoài phạm vi và GET không
tiêu tiền trả trước. Các test UI kiểm tra mở/thu gọn yêu cầu, thứ tự, số dư từ server,
kỳ đã thanh toán/kỳ chưa có tiền và lỗi tải có thể thử lại.

Tiền VND nguyên, truyền chuỗi decimal; lỗi ProblemDetails có code. Mọi JSON POST cần GUID
Idempotency-Key, cùng actor/operation/key/payload replay, đổi payload 409. Authentication bắt buộc.

| Method / `/api/v1`                                    | Quyền / dữ liệu                                                                                                                                |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| POST `/invoices/{invoiceId}/adjustment-requests`      | Tenant trong InvoiceRecipients; `{invoiceLineId?: UUID, proposedAmount?: decimal-string, reason, evidenceIds: UUID[], expectedInvoiceVersion}` |
| PUT `/invoices/{invoiceId}/adjustment-evidence`       | Tenant trong snapshot; raw PNG/JPEG tối đa 5 MiB; trả `{id,contentType,length}`                                                                |
| GET `/invoice-adjustments`                            | Owner: tất cả; Tenant: chỉ yêu cầu mình trong invoice có entitlement; page/pageSize/locationId/roomId/invoiceId/status                         |
| GET `/invoice-adjustments/{id}`                       | Owner hoặc requester còn entitlement lịch sử                                                                                                   |
| GET `/invoice-adjustments/{id}/evidence/{evidenceId}` | Như detail; download qua API, không trả object key/public URL                                                                                  |

Request ghi snapshot server (Invoice/charge/current amount/version/stage), không tin số tiền gốc,
requester hoặc Owner ID từ client. Proposed chỉ là đề xuất. Reason 1–2000 ký tự; tối đa 5 ảnh,
phải thuộc invoice/uploader, uploaded và chưa link request khác. Upload chưa gắn được cleanup
sau 24 giờ; linked evidence và request/event/command giữ append-only. Staff bị chặn.

Co-Tenant không xem reason/evidence/request cá nhân của người khác; quyền xem số dư chung không
mở quyền xem yêu cầu riêng. Durable event `invoice.adjustment.requested.v1` có
`{requestId,invoiceId,requesterId,occurredAt}`, key requestId+name. `notification-publish` đã consume
requested/decided vào inbox theo [NOTIFICATIONS.md](NOTIFICATIONS.md); external provider chưa cấu hình.

Owner POST `/invoice-adjustments/{id}/approve` hoặc `/reject` dùng permission
`invoice-adjustments.approve`, body `{expectedVersion:1, expectedInvoiceVersion,
expectedFinancialVersion, correctedAmount?, chargeCode?, reason, humanConfirmed:true}`.
Decision unique/request, append-only; replay cùng command trả decision đã lưu. Lần khác quyết
định request đã xử lý trả 409. Detail có currentInvoice và decision (before/corrected/delta,
effectiveBefore/After, Owner/time/reason). Pending version 1, Approved/Rejected version 2.

Draft: Owner chọn charge có thật nếu request chung, hoặc giữ charge Tenant đã chọn. Corrected
amount là giá trị tiền charge sau sửa, không phải delta. Backend tính delta/total và tăng Invoice
revision. Không sửa đơn giá/chỉ số nguồn; InvoiceLine có calculatedAmount/correctionRequestId
để truy vết. Refresh áp override đã duyệt mới nhất theo charge; fingerprint nguồn đổi thì báo
`draft_correction_source_changed`, không áp override cũ và chặn Final. Owner xem nguồn mới rồi
xử lý yêu cầu mới để duyệt correction phù hợp. Finalize vẫn revalidate inputs/corrections.
Invoice đổi stage/revision sau khi Owner đọc thì 409; Reject không thay invoice hoặc số dư.
Event `invoice.adjustment.decided.v1` có contract giống requested, consumer đọc decision theo
requestId; không chứa reason/ảnh trong event hoặc log.

Final: approve lưu decision/effect riêng, không UPDATE Invoice/lines. Owner nhập correctedAmount
cho charge hoặc tổng hóa đơn (chargeCode null). Delta tính trên giá trị hiện hành, không cộng
proposal trực tiếp. Detail có currentChargeAmount và financials/currentFinancialVersion để Owner
xem lại trước khi xác nhận. FinancialVersion thay đổi sau khi đọc trả 409, cần tải lại và review.

`GET /invoices/{invoiceId}/adjustments?page=1&pageSize=20`: Owner/Tenant trong snapshot, trả
summary Approved (stage/charge/before/corrected/delta/time), không có requester/reason/evidence.
Correction Draft đã nằm trong issued total; chỉ delta Approved/Final cộng vào payable để tránh
đếm hai lần. Payment/debt/QR dùng cùng projection: effective = issued + approved Final deltas;
outstanding = max(effective - verified allocations,0); potentialExcess = max(allocations - effective,0).
Payment DTO bổ sung originalIssuedAmount/approvedAdjustmentTotal/potentialExcessAmount/
financialVersion/reviewStatus. PayableAmount hiện là effective payable; history vẫn giữ allocation gốc.
Excess trả reviewStatus PendingReview, không mất khoản thừa, không auto-refund/credit. Paid tăng
tạo outstanding mới, cho phép giao dịch mới đúng phần outstanding; khoản trả gốc vẫn giữ nguyên.
Staff debt DTO không nhận issued/adjustment/excess; quyền operational hiện có giữ nguyên.
Ngay cả tài khoản có cả Staff và Tenant, dữ liệu tài chính đầy đủ chỉ trả cho invoice có
entitlement Tenant; invoice xem nhờ assignment Staff vẫn dùng DTO giới hạn.
Snapshot mới lưu số tiền dạng chuỗi decimal, không đưa qua JavaScript Number. Canonicalize
proposedAmount trước fingerprint để retry số VND cùng giá trị không xung đột vì decimal scale.
Mobile Web chọn ảnh PNG/JPEG, xem trước rồi upload; native tái sử dụng camera/review hiện có.

`potentialExcessAmount` do giảm payable sau Paid tiếp tục PendingReview; [Refund API](REFUNDS.md)
hiện chỉ hoàn phần receipt chưa phân bổ, chưa xử lý khoản dư đang nằm trong allocation cũ.
Không tạo allocation âm hoặc tự hoàn khoản này. Browser tổng hợp đã kiểm co-occupant gửi evidence,
Owner approve và ba số dư cập nhật, issued Invoice không đổi; chưa nghiệm thu camera/native UI.
