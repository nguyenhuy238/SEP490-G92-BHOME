# Task 6 — nghiệm thu kỹ thuật và chốt phạm vi

Ngày 09/12/2026, nhánh `member/Long`. Đã hoàn tất phần kiểm thử có thể thực hiện và tài liệu phạm vi. UAT độc lập và audit lịch sử **chưa hoàn thành**, theo xác nhận người phụ trách nghiệp vụ. Không đánh đồng việc hoàn tất hồ sơ với mọi tiêu chí production đã đạt.

## Quyết định và phạm vi

Đọc các báo cáo Task 1–5, ma trận regression/semantic, corpus gốc và bản sửa; đối chiếu AGENTS, kiến trúc 16/11 và unique index `ux_users_single_owner`. Người phụ trách nghiệp vụ xác nhận **một Owner mỗi deployment**, quản lý nhiều cơ sở, Staff và Tenant; cross-Owner cùng deployment **NOT APPLICABLE — OUT OF SCOPE**, không báo PASS multi-Owner. Quyết định được lưu tại `SCOPE_DECISION_RECORD.md`.

Traceability Task 6 §§3–8 → BF-03/BF-04, UC-13..19, GBR-01..04/18; payment/signing gates BF-06/GBR-10 chỉ giữ nguyên. Không mở rộng engine hoặc sửa production code. SHA256 **1.294 file production source** backend/Owner Web/client-core giữ nguyên so với đầu Task 6; `evidence/production-source-integrity.json`. Chỉ thêm/sửa test harness, công cụ kiểm thử và tài liệu.

## 13 mẫu cần sửa còn lại

Chọn đúng Group B từ `ORIGINAL_30_TEMPLATES_RESULTS.csv`, loại ba mẫu 01/03/10 đã kiểm trước: **04, 09, 11, 12, 13, 14, 15, 16, 17, 18, 21, 22, 25**. Có `evidence/repair-plan.json`, không thay bằng corrected fixtures. Tất cả 30 originals khớp SHA256 baseline và giữ nguyên sau kiểm thử.

Owner Web thật + API thật, PostgreSQL 16 và MinIO private disposable, converter thật, Edge headless. Mỗi case upload original, chụp lỗi/hướng dẫn, lấy đúng response checklist do app đã xác thực gửi, tải original đối chiếu byte, tạo bản sao riêng theo ví dụ nhìn thấy, tải thành version 2, xem PDF và xác nhận bằng hai checkbox. Không mock HTTP, không dùng token nội bộ hoặc parser mapping để sửa Word.

- **11 mẫu**: thêm ba dòng đúng ví dụ UI về điều kiện thanh toán, tiền điện và tiền nước, trước tiêu đề trách nhiệm chung đang nhìn thấy. Không điền số tiền thật hoặc đổi điều khoản/số tiền đã có.
- **18**: ngoài ba dòng tài chính, đổi hai tiêu đề vai trò CHỦ NHÀ/KHÁCH THUÊ thành BÊN CHO THUÊ (BÊN A)/BÊN THUÊ (BÊN B), đúng hướng dẫn UI. Không đổi người hay nghĩa vụ.
- **21**: thêm khối BÊN THUÊ (BÊN B) còn thiếu với năm dòng ví dụ bắt buộc của UI, trước Điều 1; thêm ba dòng tài chính. Không xóa điều khoản hoặc đổi bên cho thuê. Original 21 vẫn bị chặn; chỉ bản sao đã bổ sung được nhận.

Kết quả **13/13 bản sửa được xác nhận**, preview/confirm HTTP 200; **13/13 thành công với revision nội dung đầu tiên**. Đây là automated UI-guided copy/paste, **không phải người dùng độc lập thao tác Word**. Không có số liệu thời gian người thật. Bản sửa đầu tiên 04 ở run1 và run2 giữ nguyên bytes; các lượt chạy lại harness không phải thêm một lần Owner sửa nội dung.

Acceptance riêng:

- **Original acceptance: 0/30 = 0%** trong lần kiểm corpus mới; upload 200 chỉ lưu Draft, không đồng nghĩa sử dụng được. Các bước sau bị prerequisite chặn. Không cộng bản sửa vào mẫu số này.
- **Expanded repair acceptance: 13/13 = 100%** trong phạm vi 13 bản sao và quy trình tự động đã nêu.
- **First content-revision success: 13/13 = 100%**, không phải tỷ lệ người thật tự sửa ngay lần đầu và không phải tỷ lệ mọi DOCX.
- **Cộng cohort Group B khác nhau Tasks 4–6: 16/16 bản sửa**, gồm ba bản sửa có bằng chứng lịch sử 01/03/10; không gọi là 16 ca mới chạy Task 6.
- Trong 13 mẫu này không còn trường hợp không sửa được theo hướng dẫn hiện tại được quan sát. Không có lỗi hướng dẫn mới được xác nhận; **khả năng hiểu hướng dẫn của người thật vẫn chưa đo**.

`OWNER_REPAIR_EXPANDED_RESULTS.csv` có input, SHA, hướng dẫn/visible text, sửa gì, số lần revision, run, upload/preview/confirm, PDF proof và giới hạn. Hợp đồng DB/runtime thực tế cho **từng bản trong 13 bản mới: NOT RUN**; chỉ nghiệm thu template/preview/confirm. Ba bản 01/03/10 có DB lifecycle từ Task 5, không báo lại thành test Task 6.

## PDF và quyền

13 PDF preview được thu từ authenticated response thật của Owner Web, không gọi endpoint bằng client bỏ qua auth. **30 trang PDF** đã render Poppler, kiểm contact sheets và các trang/khối ký; text checks thấy Owner/Tenant minh họa, số tiền minh họa, không còn raw token hoặc marker kỹ thuật. PDF signature proof hiện có chạy trước khi API trả 200. Không sửa geometry, không chứng nhận tính đúng pháp lý hoặc việc người dùng đã đọc hiểu mọi trang. File 04 chủ đích nhiều trang nên nhiều khoảng trống theo page breaks gốc; không rút gọn để làm đẹp.

Kiểm tra quyền mới trong Testing:

- Owner-only quản lý mẫu; Staff và Tenant GET file/original/preview/checklist/recognition/validation của template trả **403**, anonymous **401**. Anonymous GET object MinIO thật trả **403**; có `evidence/run3/pipeline/private-access-checks.json`.
- `SignedDocumentDownloadRejectsTamperedBytesAndPreservesSignerScope`: Owner/Tenant đúng signer tải cùng bytes, Staff bị chặn, Tenant khác 404; file sai hash bị từ chối và trạng thái ký không bị viết lại. Fixture tổng hợp/Testing, không phải ký pháp lý production.
- `StaffListIncludesHoldingAndMainWithTypeSpecificFieldsAndPreservesLocationScope`: Staff thấy Main/Holding đúng cơ sở được phân công, không thấy hợp đồng ngoài phạm vi; không tạo hai Owner.
- Quản lý template/version/assignment/concurrency và anonymous protected-resource checks chạy lại. Không thay chúng bằng cross-Owner trong mô hình deployment không hỗ trợ.

## Các lượt kiểm thử và lỗi harness

- Lượt đầu: **2 passed / 1 failed / 0 skipped** (`contract-template-task6-expanded`): hai ca quyền đạt; collector browser dừng ở 04 vì chờ POST preview sau khi UI đã tự tạo PDF. Mẫu 04 đã qua 24/24, không phải defect engine. Giữ TRX/log/ảnh.
- Lượt kế: **1/0/0 recorder** (`contract-template-task6-expanded-retry`), đo đủ 13 originals trên UI; 11 bản sửa confirm. Guard của test helper dừng trước sửa 18/21 vì chỉ chấp nhận chữ “chữ ký”, trong khi thông báo thật dùng “vùng ký”. Đây là lỗi điều kiện helper, không phải hướng dẫn thiếu. Sau sửa guard theo chính trích đoạn vai trò nhìn thấy, hai bản này được thử riêng, không đổi production.
- Lượt cuối: **3/0/0** (`contract-template-task6-role-repair-and-permission`): collector 18/21 và private template/MinIO access, Tenant signed-document scope, Staff Location scope đều đạt. Browser JSON complete, không ghi JavaScript error.
- Poppler render/text checks **13 documents / 30 pages** là đơn vị khác số xUnit; không cộng vào pass rate tổng. Tạo contact sheet ban đầu thiếu Python PIL, đã dùng ImageMagick có sẵn; không thêm dependency.
- `git diff --check`: PASS, có cảnh báo CRLF của working tree trước đó. Build Release và Owner Web build thực thi trong các runner; không triển khai staging/production. Không chạy lại mọi test repository hoặc toàn bộ 222 unit của Task 5 trong Task 6 vì không đổi production source; kết quả Task 5 được tham chiếu rõ là evidence trước đó.

## Kết luận blocker

- **RB-01: FIXED trong phạm vi đã xác định**, evidence Task 5 giữ nguyên; không tuyên bố hiểu mọi Word tự do.
- **RB-02: BLOCKED**, người dùng xác nhận chưa có DB/storage được cấp quyền; không truy vấn môi trường không xác định, không chứng minh inventory trống.
- **RB-03: NOT RUN đối với UAT độc lập**; phần kỹ thuật template/repair đạt, có guide và kết quả kỹ thuật giữ riêng.
- **RB-04: SCOPE CONFIRMED**, cross-Owner same deployment NOT APPLICABLE — OUT OF SCOPE.
- **New confirmed defects: 0** trong phạm vi Task 6; các lỗi harness nêu trên được giữ bằng chứng, không bịa thành production defect hoặc che khỏi báo cáo.
- Required policy changed: **NO**. Database schema changed: **NO**. Historical documents modified: **NO**. Production code changed: **NO**. Không đổi payment/signing/activation/handover, không thêm AI/multi-Owner hoặc nới signature proof.

**ENGINE IMPLEMENTATION COMPLETE: YES trong supported scope. CAPSTONE DEMO READY: YES cho kịch bản Testing có dữ liệu tổng hợp và điều kiện chuẩn bị rõ. PRODUCTION RELEASE READY: NO.** Xem `FINAL_RELEASE_DECISION.md` và `CONTRACT_TEMPLATE_SUPPORTED_SCOPE.md`.
