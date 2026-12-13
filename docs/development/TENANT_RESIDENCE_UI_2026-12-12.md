# Tenant – giao diện đăng ký tạm trú

Phạm vi theo yêu cầu ngày 12/12/2026: UC-18, GBR-06, FE-07; chỉ Tenant
và component ảnh được màn này sử dụng. Không chỉnh API, database hoặc quyền.
Tenant đăng ký bên ngoài BHome; Owner xác nhận nội bộ. Không có tích hợp VNeID.

## Audit và ánh xạ nghiệp vụ

Nguồn đối chiếu: `TenantResidenceScreen`, `ResidenceEvidence`,
`packages/client-core/src/residence.ts`, `useResidenceRecord`, `useResidenceList`,
`OperationsService.UpdateResidenceAsync`, `HouseholdResidenceService`,
`CompactOperationsRepository.UpdateResidenceAsync`, `HouseholdResidenceRepository`.

Backend có Pending/InProgress/Completed. OwnerConfirmed là cờ độc lập, không
được suy từ Completed. Chưa có trạng thái từ chối hoặc yêu cầu bổ sung minh chứng;
UI không tự thêm. `residencePayload` và backend tiếp tục kiểm tra ngày thực tế,
ảnh đã lưu, ngày và giờ kết quả, thời hạn, note và expectedReference.
Không tự điền giờ hiện tại. Ảnh JPG/PNG, tối đa 5 MB/ảnh, 5 ảnh/hồ sơ;
ảnh chung tối đa 5 người và phải gồm người đang xử lý.
Thêm ảnh hoặc sửa kết quả đã xác nhận cần xác nhận lại; giữ cơ chế đồng ý hiện có.

Trước sửa: thông tin cư trú lặp trong tổng quan, trạng thái khó phân biệt,
hướng dẫn dài chiếm màn hình, form luôn mở nhiều trường, upload là các nút rời.

## Thay đổi

- Tổng quan phòng/cơ sở, tên người, badge và thao tác tiếp theo bằng tiếng Việt.
- Tách rõ Chờ chủ nhà xác nhận và Chủ nhà đã xác nhận; không đổi trạng thái API.
- Tiến độ và chi tiết từng người chỉ khi hợp đồng có các bản ghi CoOccupant;
  mở chi tiết để chuyển sang hồ sơ người khác. Một hợp đồng không hiện selector
  phòng lặp lại; nhiều hợp đồng giữ lựa chọn hồ sơ trong phạm vi API.
  Tải đủ các trang của hợp đồng đang chọn bằng endpoint có sẵn; chỉ hiện tiến độ
  và chọn thành viên sau khi tải đủ. Mọi lần lưu/upload đều tải lại roster.
  Lỗi tải roster có thử lại, không hiển thị tổng hộ từ một trang thiếu.
- Hướng dẫn gọn, nội dung dài trong Dialog dùng Paper/Portal hiện có.
- Radio cho InProgress: đang thực hiện hoặc đã có kết quả. Chỉ lựa chọn sau
  mới hiện ảnh/ngày/giờ. Pending vẫn đi qua bước cập nhật tiến độ hiện có.
- Ngày cư trú, ngày/giờ kết quả giữ nguyên. Ngày bắt đầu theo hợp đồng chuyển
  vào chi tiết. Thời hạn tùy chọn và ghi chú vào Thông tin bổ sung, mặc định đóng.
- Validation cạnh trường; sai định dạng thời hạn mở phần bổ sung và cuộn xuống.
- Kết quả Completed ưu tiên đọc, chỉ sửa khi người dùng chọn Chỉnh sửa kết quả.
- Upload thành vùng có icon, camera/thư viện, đếm ảnh, thumbnail, xóa ảnh chưa gửi,
  xem lớn và progress bất định khi tải. Giữ upload riêng trước cập nhật kết quả,
  không thay backend transaction hoặc giả định gửi ảnh là hoàn thành đăng ký.
- Sửa lỗi xem ảnh legacy: giá trị đóng modal tách khỏi chỉ số ảnh legacy.
- Một CTA chính cho kết quả; lưu ảnh là nút phụ. Khóa ghi do hook hiện có,
  request lỗi không xóa nội dung. Bắt buộc đối chiếu/reload sau lỗi ghi giữ nguyên.
  Khóa gửi kết quả khi còn ảnh đã chọn chưa upload để tránh bỏ sót ảnh đang chờ.
- Dùng màu/font Inter, Paper và icon hiện có. Một cột trên mobile, hai cột từ
  900px, max-width 1120; không sửa theme chung, bottom navigation hoặc WorkspaceShell.
  Giữ KeyboardFormScrollView và khoảng đệm cuối, CTA nằm trong luồng cuộn.

## File của task

1. `src/mobile/src/features/tenant/TenantResidenceScreen.tsx`.
2. `src/mobile/src/features/residence/ResidenceEvidence.tsx` (chỉ màn Tenant dùng).
3. `scripts/Test-TenantResidenceBrowser.mjs`: harness React Native Web thật,
   API trả dữ liệu tổng hợp, cô lập session/router/native picker; không đăng nhập
   hoặc đọc dữ liệu thật. Native safe-area thay bằng inset 0 trong browser proof.
4. Tài liệu này.

Những thay đổi hợp đồng/backend còn trong working tree thuộc các task trước;
không phải thay đổi nghiệp vụ của redesign này.

## Kiểm chứng đã chạy

- Mobile typecheck: PASS.
- Expo web export: PASS, 1.577 modules; artifact `.tmp/tenant-residence-export`.
- Lint hai TSX sửa: PASS.
- Lint toàn mobile: FAIL do 35 lỗi đã có ở contracts/.ua/tmp. Lần chạy đầu trong
  lúc chỉnh có thêm lỗi readOnly; lỗi đó đã sửa và lint scoped chạy lại PASS.
- 125 test qua ở liveWorkspace-ui, residence-expiry, owner-residence.
- Browser harness PASS: 320, 360, 390, 414, 430, 768, 1024, 1280, 1440px;
  không overflow ngang document. Chụp trước/sau bằng cùng component thật.
- Browser: lỗi trường bắt buộc không gọi API; hướng dẫn mở/đóng; từ chối SVG;
  chọn/xem/xóa ảnh; chọn hai ảnh/tải tuần tự; gửi đúng thời điểm giờ Việt Nam;
  API 503 giữ ghi chú, đối chiếu rồi gửi lại thành công; Completed chuyển sang đọc.
- Captures: Pending, Awaiting, Confirmed, Household, HouseholdConfirmed,
  NotRequired, Unknown, empty; tên dài; partial household; form chọn thành viên.
  Không đánh đồng screenshot Unknown với trạng thái nghiệp vụ mới.
- Browser roster 23 người: PASS, tải trang 2 và mở thành viên ngoài trang đầu;
  tiến độ đúng 22/23. Lỗi empty-state do optional comparison đã được test hiện có
  bắt khi thêm roster; đã sửa null guard và chạy lại 125/125 PASS.

Artifacts ở `.tmp/tenant-residence-browser/{before,after}` (Git ignore), gồm
`individual-390.png`, `individual-1280.png`, các trạng thái và result.json.
Chạy lại: `node scripts/Test-TenantResidenceBrowser.mjs`; đặt
`BHOME_RESIDENCE_VISUAL_STAGE=before` để lấy source HEAD làm baseline.
Đây là browser proof với khung header/tab tổng hợp, không phải screenshot native
hoặc chứng minh tương tác backend staging.

## Giới hạn nghiệm thu

`adb devices -l`: không có thiết bị đang kết nối. Chưa chạy trên Android/iOS thật:
camera, permission, safe-area thực, bàn phím ảo
và bottom navigation thật cần kiểm tra trên thiết bị. Chưa kiểm tra upload lỗi
mạng giữa chừng trên thiết bị. Danh sách vượt trang đã kiểm tra với API tổng hợp
23 bản ghi trên browser. Không có trạng thái reject
ở backend để thử. Không coi native DoD là đã hoàn thành chỉ từ browser/build.
Không deploy, commit, merge, push hoặc cài dependency mới.
