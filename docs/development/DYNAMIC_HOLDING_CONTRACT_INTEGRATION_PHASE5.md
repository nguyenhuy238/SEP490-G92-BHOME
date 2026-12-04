# Dynamic Holding Contract — Phase 5

## Phạm vi

Yêu cầu Phase 5, BF-03/BF-04, UC-13..15, GBR-01/02/04/13/18. Tái sử dụng kết quả Phase 2, Phase 3.1 và Phase 4; không triển khai UI hoặc Phase 6. Không đổi chính sách thanh toán, hủy, hoàn tiền, phạt hoặc kích hoạt.

## Luồng thực tế và tích hợp

CreateHoldingAsync kiểm tra Room/Location, quyền Owner/Staff, cư dân đã xác minh và HoldingPreparation được backend cấu hình. Số tiền, thời hạn, giá thuê và điều khoản được đối chiếu trước khi tạo Contract. Draft có charge snapshot và document snapshot. Ký và xác minh đủ tiền là điều kiện khóa giá; nghiệp vụ hiện có quyết định Active/OnHold. Hủy, hết hạn và chuyển Main giữ nguyên service/ledger hiện có.

Phase 5 lưu binding sau khi Contract được flush trong cùng transaction tạo draft. Dữ liệu trình bày dùng ContractTemplateData.Holding, lấy thông tin bên thuê/cho thuê đã được backend đọc và mã hóa bằng IIdentityProtection theo scope Owner/Contract. Không lấy dữ liệu synthetic trong code production. Khi render, đọc snapshot mã hóa đã lưu, không thay bằng hồ sơ hiện tại.

DynamicMainTemplateBinding được mở rộng để dùng chung cho Main và Holding, không tạo service versioning hoặc bảng Holding riêng. Bảng `bhome_templates.main_bindings` giữ tên vật lý từ Phase 4 để tránh migration đổi tên lịch sử; Binding thêm ContractType với default Main để đọc tương thích JSON cũ. Không cần migration mới trong Phase 5.

Resolver có đường gọi workflow nội bộ Owner/Staff theo Location. API quản lý mẫu vẫn Owner-only. Advisory lock dùng cùng khóa Location/type với assignment. Binding lưu TemplateId, VersionId/Number, Hash, CatalogVersion, RendererVersion, Source, LocationId, DocumentDate và ContractType. Khi assignment đổi hoặc version archive, hợp đồng cũ tiếp tục đọc version đã pin. Mất/hỏng/sai hash không fallback.

HoldingDepositRenderer giữ nguyên nhánh legacy. Với binding Holding, renderer dùng DocxPlaceholderProcessor, LibreOffice và ContractTemplatePdfProof để tìm anchor động, loại marker, kiểm tra vùng ký và xuất PDF. Metadata nguồn giữ họ tài liệu holding-deposit-v1 để tương thích signing, thêm BHomeRenderer=dynamic-holding-v1. Canonical source/private file/hash, invitation và signing hiện tại được giữ nguyên.

## Feature flag và tương thích

Hai cờ riêng, mặc định false:

- `HoldingDraft:DynamicTemplates:Enabled`
- `HoldingDraft:DynamicTemplates:OwnerLegalContentApproved`

Main vẫn dùng hai cờ MainDraft của Phase 4. Có thể bật độc lập để hỗ trợ cả bốn tổ hợp legacy/dynamic. Hợp đồng không có binding dùng legacy; binding đã có không tự đổi renderer khi tắt cờ. Không backfill hoặc render lại PDF lịch sử. Không sửa cấu hình production để bật tính năng.

## Kiểm thử

Test HTTP dùng PostgreSQL riêng, LibreOffice image hiện có, private storage test, payment sandbox và email provider giả lập. Không gửi email thật hoặc chuyển tiền thật.

Các scenario mới: dynamic Holding sang legacy/dynamic Main; legacy Holding sang dynamic Main được chạy lại. Holding dùng custom V1, assignment đổi V2 và V1 archive trước ký; binding vẫn là V1. PDF Holding được so sánh nguyên bytes trước/sau conversion. Test tiếp tục toàn chuỗi ký, tiền giữ chỗ, cấn trừ, thanh toán Main, activation và email. Hai nhánh hủy được chạy với dynamic Holding.

Kết quả cuối ngày 02/12/2026:

- Build toàn backend: PASS, 0 warning, 0 error. `git diff --check`: PASS.
- `phase5-final-integration.trx`: **182 Passed, 0 Failed, 1 Skipped**. Có Main dynamic/legacy, Holding dynamic/legacy, migration và regression authorization/document/signing/payment. Test legacy MoveOut bị skip có bài PostgreSQL thay thế.
- `phase5-cancellation.trx`: **3 Passed, 0 Failed, 0 Skipped** — hai nhánh hủy Holding dynamic và bài MoveOut thay thế.
- `phase5-infrastructure.trx`: **88 Passed, 0 Failed, 0 Skipped**.
- `phase5-application.trx`: **115 Passed, 0 Failed, 0 Skipped** — ContractService và chính sách nghiệp vụ hiện có.
- Tổng các lượt không cộng trùng: **388 Passed, 0 Failed, 1 Skipped**; bài skipped đã có replacement pass.

Lượt build test hủy ban đầu gặp file lock bởi testhost của regression đang chạy. Sau khi testhost kết thúc, build và chạy lại tuần tự thành công; không dùng kết quả assembly cũ thay cho hai case mới.

Các tổ hợp chuyển đổi đều được bao phủ: legacy/legacy trong regression hiện có; legacy/dynamic chạy lại test Phase 4; dynamic/legacy và dynamic/dynamic trong theory mới. Custom Holding V1 vẫn dùng được khi assignment đã chuyển V2 và V1 đã archive; PDF Holding không đổi bytes sau conversion. Hai nhánh hủy xác minh forfeiture/refund theo chính sách hiện có, room/ledger và notification qua test workflow. Main regression tiếp tục pass sau khi adapter binding được dùng chung.

Giới hạn bằng chứng: các case default, nhiều Location dùng chung, mẫu sai loại/mất/hash và quyền Staff được kiểm tra ở resolver/management/engine dùng chung từ Phase 3/4; lượt này không thêm từng biến thể đó thành một scenario HTTP tạo Holding riêng. Hết hạn giữ chỗ được bảo vệ bởi kiểm thử nghiệp vụ hiện có; chưa bổ sung scenario end-to-end riêng với clock tiến qua expiry cho Holding dynamic. Không coi các kết quả test chung là bằng chứng đã chạy scenario đó.

## PDF workflow và kiểm tra trực quan

- `artifacts/phase5/dynamic-holding-main-False.pdf`
- `artifacts/phase5/dynamic-holding-main-True.pdf`

Đã xem đủ 6 trang của hai PDF trên: mỗi file 3 trang, tiếng Việt rõ, không tràn/chồng chữ, tiền giữ chỗ 3.000.000đ và hạn giữ chỗ theo snapshot test; chữ ký hai bên ở trang 3. Trang ký còn nhiều khoảng trắng, tương tự mẫu chuẩn đã duyệt kỹ thuật ở Phase 3. Không còn placeholder/marker. Hash/bytes được kiểm tra trong workflow signing hiện có. Artifact không đưa lên Git.

## File thay đổi trong Phase 5

- DynamicMainTemplateBinding.cs: dùng chung binding/snapshot/source theo ContractType, thêm cờ Holding.
- LocationContractTemplateResolver.cs: resolve nội bộ theo loại Main/Holding.
- ContractHoldingService.cs: bind ngay trong transaction tạo Holding.
- HoldingDepositRenderer.cs: dispatch dynamic theo binding, giữ legacy.
- AnonymousSigningTests.cs: tổ hợp chuyển đổi và hủy với dynamic Holding, kiểm tra pin V1 và tài liệu Holding bất biến.
- Báo cáo này.

Không sửa HoldingContractFlow.tsx; giữ nguyên toàn bộ thay đổi có từ trước. Không commit/push, không migrate production, không xóa container/volume.

## Nội dung cần Owner xác nhận

Các điều khoản DOCX là nội dung do Owner quản lý. Mẫu chuẩn giữ điều khoản cũ về mất cọc/bồi thường, không phải quyết định chính sách mới của Phase 5. Owner và nhóm nghiệp vụ phải xác nhận tính phù hợp của điều khoản này trước bật cờ production. Engine chỉ trình bày dữ liệu backend, không thay đổi số tiền, thời hạn hoặc trạng thái bằng nội dung DOCX.

## Kết luận

**Tích hợp backend Phase 5: đã triển khai và các lượt test đã chạy đều pass. Phase 5 completed: NO; Phase 6 technical readiness: NO.** Còn thiếu kiểm thử HTTP riêng cho các biến thể tạo Holding default/cross-Location/mất nguồn/sai hash và scenario expiry dynamic đã nêu ở phần giới hạn. Đây là việc kiểm thử còn lại, không phải blocker môi trường. Không tuyên bố toàn bộ checklist Phase 5 đã hoàn tất chỉ từ các test chung.

Dynamic Holding vẫn mặc định tắt, không có thay đổi production; Owner cần duyệt điều khoản pháp lý/chính sách trước rollout. Phase 6 chưa được triển khai.

## Finalization — kiểm thử còn thiếu

Phần này cập nhật kết luận cũ sau lượt kiểm thử bổ sung. Chỉ thay đổi `AnonymousSigningTests.cs` và báo cáo; không sửa implementation hoặc chính sách tài chính.

Scenario `DynamicHoldingFinalHttpAndExpiryChecks` dùng HTTP pipeline thật, PostgreSQL riêng, private storage test, LibreOffice và clock được inject vào host:

- Tạo Holding tại Location chưa có assignment; đối chiếu ContractType Holding, default VersionId/hash và Source SystemDefault. Sinh/tải PDF qua HTTP thành công.
- Tạo hai Location khác với hai thư viện/version Holding riêng; RoomId của từng phòng quyết định đúng Location/binding. Staff chỉ được phân công Location cũ bị từ chối ở các Location mới. Request có thêm LocationId/TemplateVersionId giả không thay được binding backend chọn.
- Xóa DOCX của version đã assign rồi tạo Holding: trả lỗi, không thêm Contract/binding, không tăng payment count, Room vẫn Available. Khôi phục file rồi giả lập bytes sai hash: cũng bị từ chối với các invariant tương tự. Khôi phục bytes nguyên vẹn và retry cùng idempotency key thành công; replay trả cùng ContractId. Không phát sinh PDF/signing source từ hai lần tạo thất bại vì transaction không tạo Contract.
- Ký và thanh toán Holding dynamic, sau đó tiến clock qua ngày expiry thay vì chờ thực tế. Chạy expiry và conversion đồng thời: conversion bị từ chối; expiry chuyển Contract sang Expired, Room về Available theo điều kiện không có binding active khác. Chạy job lại không tạo thêm settlement review: chỉ một PendingManualReview, tiền đã xác minh được giữ nguyên để Owner xử lý; không tự hoàn hoặc mất cọc. Template binding và bytes của tài liệu đã ký giữ nguyên; conversion sau expiry tiếp tục bị từ chối.

Lượt expiry đầu thất bại do host dùng TimeProvider hệ thống thay vì clock test; đã inject `fixture.Clock` chỉ trong scenario mới rồi chạy lại. Đây là lỗi thiết lập test, không phải sửa nghiệp vụ. Những lỗi compile khi bổ sung fixture được sửa trước lượt cuối.

Build backend sau sửa test: PASS, 0 warning, 0 error. Không chạy lại toàn bộ suite vì implementation dùng chung không thay đổi; chạy các workflow dynamic Main và Holding trực tiếp liên quan. Kết quả cuối ghi bên dưới.

Lượt cuối `phase5-finalization.trx`: **4 Passed, 0 Failed, 0 Skipped**. Gồm scenario HTTP/expiry mới, hai tổ hợp Dynamic Holding → Legacy/Dynamic Main và workflow dynamic Main pin phiên bản/render/release. Tất cả chạy trên assembly build từ source hiện tại. `git diff --check`: PASS.

**Phase 5 completed: YES. Phase 6 technical readiness: YES.** Kết luận này thay cho phần NO trước khi bổ sung các kiểm thử còn thiếu. Không còn blocker kỹ thuật của năm nhóm yêu cầu finalization. Nội dung điều khoản pháp lý/chính sách mẫu vẫn cần Owner duyệt trước rollout; Dynamic Holding trên production tiếp tục mặc định tắt. Không triển khai Phase 6, không migrate production, không xóa container/volume, không sửa HoldingContractFlow.tsx, không commit/push.
