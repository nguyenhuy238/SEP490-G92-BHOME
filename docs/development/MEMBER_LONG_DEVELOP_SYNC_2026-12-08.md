# Đồng bộ member/Long với develop — 08/12/2026

Đã fetch origin/develop cb0b2ae3 và origin/member/Long. Nhánh local và remote member/Long cùng ở 164ced5c trước đồng bộ. Giữ bản dự phòng tracked/untracked trong stash `codex-preserve-local-before-develop-2026-12-08`, fast-forward tới develop rồi apply lại thay đổi local.

Giải quyết tám file conflict: mainDrafts.ts; DTO ContractContracts/MainDraftContracts; AnonymousContractSigningService; ContractChargeSnapshot; ContractService; MainDraftService; integration AnonymousSigningTests. Giữ ContractCode, HoldingConversionQuote, cơ chế HoldingPaymentDeadline/ValidSource hiện tại trên develop; thêm lại financial facts/snapshot/summary, các cổng kiểm tra và evidence test local. Không khôi phục Holding lifecycle đã bị develop thay thế. Giữ JsonIgnore null của financial document để không đổi hash legacy.

Kiểm tra thực thi: integration project build 0 warning/error; unit ContractSigning 222 PASS/0 FAIL/0 SKIP sau sửa thuộc tính JsonIgnore bị lệch khi ghép; Owner Web build PASS với VITE_API_BASE_URL=https://api.example.invalid chỉ cho process build. Lượt web build đầu từ chối loopback deploy URL theo validator hiện có, không nới validator. Web build có cảnh báo chunk size. Không chạy lại integration workflow Docker hoặc toàn bộ repo test trong lượt sync.

Windows từ chối đọc một số .docm/.docx.tmp được đưa vào bởi develop với os error 225 (virus or potentially unwanted software). Không mở/chạy macro, không tắt antivirus hoặc sửa các file upstream. Cần team kiểm tra nguồn các artifact này. Không tuyên bố build PASS đồng nghĩa artifact an toàn.

Không stage .env/.tools/log/TRX hoặc cache src/mobile/.vitest. Báo cáo nghiệm thu cũ là bằng chứng trước merge, không được hiểu là workflow sau merge đã nghiệm thu lại. Stash dự phòng giữ nguyên sau push.
