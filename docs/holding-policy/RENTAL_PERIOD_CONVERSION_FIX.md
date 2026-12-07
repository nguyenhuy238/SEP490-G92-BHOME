# Đồng bộ thời hạn thuê, tầng phòng và mã hợp đồng

Ngày: 07/12/2026. Phạm vi: BF-01/BF-03/BF-04, UC-04/05/14/15; GBR-01/03/04/10/18, DBR-02.

## Yêu cầu và nguyên nhân

Yêu cầu đã làm rõ: chuyển Holding sang Main phải dùng bộ chọn **6 tháng / 1 năm**, giống tạo hợp đồng thuê trực tiếp của Staff; không nhập thủ công hai ngày. Ngày bắt đầu theo `businessToday`, kết thúc cùng quy tắc cộng tháng/chặn ngày cuối tháng của Main hiện có. Số kỳ trả trước vẫn theo thời hạn Main. API danh sách phòng phải trả tầng đã cấu hình. Mã hợp đồng phải theo quy ước được người dùng xác nhận trong phiên: `[Mã cơ sở] - [Mã phòng] - [dd/MM/yyyy] - [Loại HĐ] - [STT]`.

Nguồn đối chiếu: SRS UC-15, bước 1–7 và A1 (trích tại `phase-1/SRS_EXTRACT.txt`); quyết định tách ngày thuê tại `phase-2/PHASE_2_IMPLEMENTATION_REPORT.md`, mục 1 và 4. Báo cáo Phase 2 mô tả ngày độc lập, nhưng source tại đầu phiên vẫn yêu cầu ngày trùng Holding. Bản sửa này khắc phục chênh lệch đó theo yêu cầu hiện tại; không phục hồi các thay đổi tài chính khác từ báo cáo cũ.

## Luồng và code map

- `RentalTermField.tsx` được dùng chung ở Main trực tiếp, Holding conversion và form hành động Mobile; `rentalTermEnd` trong client-core là cùng quy tắc ngày. Mặc định 6 tháng, có lựa chọn 1 năm. Đổi thời hạn đưa số kỳ về 1 và lấy báo giá mới. Owner Web conversion dùng hai lựa chọn tương ứng.
- `main-drafts/preparation` → `MainDraftService.PrepareAsync`: nhận đúng ngày thuê, kiểm tra khoảng ngày, lấy giá/credit đã chốt từ nguồn và báo giá số kỳ trong thời hạn thuê. UI chỉ trình bày số tiền backend trả về; không tự xác nhận thanh toán.
- `holding-conversion` → `ContractService.ConvertHoldingAsync`: kiểm tra quyền/Location, nguồn Holding còn hiệu lực, kiểm kê, số kỳ hợp lệ và xung đột phòng/người ở theo ngày thuê được gửi. Ghi ngày vào Main và `ResidenceFrom`, dùng transaction/allocation hiện có. Không sửa Holding hoặc ghi lại receipt ngân hàng.
- `HoldingConversionRules`: Main mới được nhận diện bằng snapshot trigger `HoldingConvertedWithRentalPeriod`. Ngày thuê phải khớp snapshot và document hash, đồng thời vẫn kiểm tra nguồn, giá, điều khoản, credit và quyền. Hợp đồng cũ tiếp tục dùng quy tắc ngày cũ; không migration/reseal dữ liệu lịch sử.
- Form hành động chuyển đổi ở Mobile và Owner Web dùng cùng `holdingConversionPeriod`/`actionPayload` trong `packages/client-core/src/contracts.ts`; một kỳ cũng gửi ngày cụ thể. Báo giá cũ bị ẩn và nút gửi bị khóa khi ngày/kỳ thay đổi hoặc không hợp lệ.
- API `CreateAsync` có `HoldingContractId` chuyển ngày đầu vào sang cùng entry point conversion.

Tương thích: DTO hiện có cho phép nullable dates. Các consumer cũ trong script/API tests vẫn gửi không ngày, nên backend giữ fallback về ngày Holding khi **cả hai ngày đều vắng**. Nếu chỉ gửi một ngày, trả lỗi; các giao diện hiện tại gửi ngày từ kỳ thuê đã chọn. Gửi lại conversion không tạo thêm Main/credit; ngày khác Main đã tạo bị từ chối.

Giữ nguyên công thức cọc/giá/đơn vị kỳ đang triển khai, quyền ký/kích hoạt, expiry, cơ chế đối soát và hoàn tiền. Kỳ thanh toán vẫn là tháng lịch theo `AdvanceRentPlan`, gồm kỳ đầu/cuối có thể ngắn hơn một tháng; không đổi thành kỳ đủ tháng kể từ ngày vào ở. Chọn nhiều kỳ trả trước không thay đổi ngày kết thúc hợp đồng.

Giữ quy tắc Phase 2.1: thời điểm bắt đầu thuê lúc 00:00 Asia/Ho_Chi_Minh phải **trước** HoldingExpiryAt. `StartsBeforeExpiry` được dùng cho preparation, conversion và kiểm tra nguồn Main mới; hạn giữ chỗ không tự kéo dài theo thời hạn thuê. CI lượt đầu phát hiện thiếu kiểm tra này trong ca expiry cũ; đã bổ sung test quote/command và hai ca biên bằng/sau hạn. Không nới kiểm tra để làm xanh test.

## Nghiệm thu

1. Holding ngắn ngày, Main chọn sáu tháng hoặc một năm: ngày và danh sách kỳ theo lựa chọn Main, nguồn không thay đổi.
2. API trực tiếp gửi ngày sai/đảo/giống nhau hoặc chỉ một ngày: backend từ chối.
3. Đã chọn nhiều kỳ trong một năm rồi đổi về sáu tháng: số kỳ về 1, khóa gửi trong lúc chờ báo giá, không hiển thị/gửi quote cũ.
4. Gửi số kỳ vượt thời hạn trực tiếp: backend từ chối trước khi gọi ledger cấp credit.
5. Sửa ngày Main sau khi seal: readiness báo nguồn không hợp lệ; nguồn hết hạn và xung đột phòng vẫn bị chặn.
6. Retry đồng thời/nhiều key: vẫn chỉ một Main và một allocation; không tính lại cọc hay reseal bản đã có.

## Tầng phòng

Nguyên nhân: `Room.Floor` có sẵn nhưng `NamedResource` của capture không trả về, trong khi `HoldingRoomPicker` nhóm theo `floor`. Bổ sung trường nullable `floor` vào DTO, cả repository native/archive và kiểu `Named` của Mobile. Onboarding đã truyền nguyên dữ liệu phòng bằng spread nên không cần suy đoán tầng từ mã phòng. Phòng thực sự chưa có tầng vẫn nằm trong “Chưa phân tầng”. Quyền Location và DTO hạn chế thông tin Tenant giữ nguyên.

## Mã hợp đồng

- Quyết định đã xác nhận: `GC`, `THUE`, `GH`, `PL`; ngày tạo theo Asia/Ho_Chi_Minh; STT `001`, `002`… trong cùng Room + ngày tạo + loại. Room thuộc một Location. Ví dụ `ST - P.201 - 07/12/2026 - THUE - 001`.
- `ContractRepository.AssignDisplayCodeAsync` đọc mã cơ sở từ `SetupLocationMetadata` hiện có, mã phòng từ Room; cấp STT trong transaction/khoá Location/Room hiện có. MAX được truy vấn theo Room ID/ngày/loại nên đổi tên mã không làm mất nhóm đếm. Cấp lại cho cùng entity không đổi số; rollback không để lại số đã lưu.
- `Contract.ContractCode` là thuộc tính NotMapped, lưu trong typed Contract history JSON qua `NativeContractSnapshot`. Không thêm bảng/cột hoặc migration. UUID vẫn là khóa API, FK và metadata kỹ thuật của PDF.
- Các entry point Main trực tiếp, Main onboarding, Holding, conversion, renewal và operating-policy addendum cấp mã trước khi seal. Mã nullable được thêm vào document/draft hash; null bị bỏ qua để bảo toàn hash lịch sử.
- API summary/detail/MainDraftView có `contractCode`. Mobile và Owner Web hiển thị ở hồ sơ/preview; thao tác sao chép dùng mã hiển thị. Renderer Main DOCX, Holding DOCX, dynamic `Contract.Id` placeholder và PDF snapshot dùng mã đã lưu.
- Không backfill/reseal hợp đồng cũ hoặc thay byte/hash file đã duyệt/ký. Cơ sở cũ chưa có `SetupLocationMetadata.code` vẫn dùng đường tương thích UUID; cần Owner cấu hình mã cơ sở để hợp đồng mới có mã nghiệp vụ. Không tự sinh mã cơ sở từ tên hoặc UUID.

## Kiểm tra đã thực thi

- Mobile toàn bộ: **2.170 PASS / 175 files**. Tập `holding-main-start.test.tsx` có 19 test về kỳ thuê, quote đang chờ, lỗi hồ sơ và payload; các test Main trực tiếp cũng chạy trong toàn bộ tập.
- Owner Web `src/features/contracts`: **181 PASS / 31 files**. Có thông báo jsdom chưa triển khai canvas của các test ký hiện có; không gây test thất bại.
- Backend unit filter `Contracts|AdvanceRent`: **366 PASS / 0 SKIP**, gồm quy ước loại/ngày Việt Nam, binding code vào hash và hai ca bắt đầu bằng/sau hạn giữ chỗ.
- PostgreSQL 16 dùng cluster mới ở thư mục temp, cổng loopback riêng, chỉ dữ liệu synthetic; tập native/renderer/expiry cuối: **51 PASS / 0 SKIP**. Gồm quote ngày độc lập, credit/retry/rollback, Floor API, STT song song và đặt lại theo ngày/loại, đọc lại mã đã lưu, Main/Holding DOCX, dynamic data adapter, PDF text và raster hóa PDF. Conversion có mã được kiểm tra source/payment hash, retry và allocation đúng một lần; toàn bộ ca Phase 2.1 expiry trong tập chọn đã chạy. Cluster đã dừng sau test. Docker không chạy; dùng binary PostgreSQL sẵn có tại `.tools/compact24-refactor/postgresql-16.15/pgsql/bin`.
- Mobile typecheck/lint: PASS. Owner Web typecheck/lint: exit 0, một warning baseline ở `ContractsNavigation.test.tsx:138`.
- Chromium headless tại `localhost:8081`, chặn toàn bộ HTTP API bằng transport synthetic: PASS cho selector 6 tháng/1 năm, nhóm Tầng 2 theo dữ liệu thực, chọn 13 kỳ rồi rút về sáu tháng/reset 1 kỳ, không tràn ngang ở 393px/1280px; không có page/console errors. Ảnh `rental-term-393.png`, `rental-term-1280.png` trong `.tools/holding-rental-period-tests`. PDF synthetic `contract-code.pdf` được render thành `contract-code.png` bằng renderer PDFium của dự án và đã kiểm tra trực quan. Thiết bị Android/iOS thật, ngân hàng/provider thật: NOT RUN.

Skill `impeccable` báo `src/mobile/PRODUCT.md` dùng định dạng ngữ cảnh cũ; có thể cập nhật bằng `impeccable init` trong tác vụ riêng. Không thay đổi tài liệu thiết kế ngoài phạm vi sửa lỗi.

Không sửa các hợp đồng nháp đã được tạo trước bản sửa. Người vận hành cần xem xét hồ sơ cũ theo quy trình nghiệp vụ hiện có; không tự xóa hợp đồng/allocation hoặc sửa bản đã ký.
