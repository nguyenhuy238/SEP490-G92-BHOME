# Nhận diện DOCX theo ngữ cảnh – phiên bản 2

## Quyết định đã được Owner duyệt ngày 03/12/2026

Áp dụng BF-03, UC-14/UC-15, GBR-04. Business Validation và Document Validation tách biệt: mã hợp đồng/tên cơ sở vẫn tồn tại trong BHOME nhưng không bắt buộc in; điều khoản cố định không cần placeholder. Không bắt buộc vùng số phòng riêng nếu tài liệu định danh duy nhất phòng thuê; địa chỉ chung không đủ. Vùng địa điểm lập hợp đồng dùng địa chỉ Location của đúng phòng, không dùng thường trú của hai bên. Không bổ sung cột dữ liệu, không yêu cầu nhập hoặc mapping khi upload. Giữ nguyên quyền ký, tài chính, kích hoạt, các feature flag và binding cũ.

## Audit nguyên nhân và thay đổi

- `DocxTemplateRecognitionEngine.FindLabel` chỉ xét đầu đoạn và thay một vùng: bổ sung `ContextualDocxFields` trích xuất nhiều nhãn/vùng theo ranh giới kế tiếp; xử lý ngược thứ tự offset để tránh lệch vùng.
- `LogicalDocxParagraph` giữ bản gốc và ánh xạ offset chuỗi chuẩn hóa về XML, hỗ trợ text run bị chia, tab/ngắt dòng và khoảng trắng underline. Chuẩn hóa chỉ dùng khi so khớp.
- Nhãn chung dùng ngữ cảnh Owner/Tenant; định nghĩa Bên A/B được đọc từ section, không suy ra từ câu cho thuê hay mặc định A là Owner. Ngữ cảnh kết thúc khi sang nội dung ngoài thông tin bên hợp đồng.
- Nhãn viết tắt `HKTT`/`Hộ khẩu thường trú` giữ ngữ cảnh bên khi nhận diện địa chỉ. Tên chỉ được điền vào khoảng trắng thường khi khoảng đó nằm giữa hai nhãn nghiệp vụ đã nhận diện; khoảng trắng tự do không có ranh giới nhãn vẫn không được đoán. Ngày lập hỗ trợ dấu câu sau “Hôm nay” (ví dụ “Hôm nay, ngày…”).
- Ngày có nhiều thành phần dùng các token nội bộ Day/Month/Year/YearAfter20, lấy cùng ngày nghiệp vụ. Giữ các từ ngày/tháng/năm và tiền tố 20; chặn năm ngoài 2000–2099 khi mẫu cố định tiền tố 20. “Năm sinh” trong Main chỉ nhận năm.
- `DocumentRecognitionPolicy` áp cho bản được nhận diện v2; mẫu cũ không tự đổi byte/hash. Tên cơ sở/mã hợp đồng tùy chọn, điều khoản cố định được công nhận. Số phòng có thể là vùng động hoặc mã phòng cố định rõ ràng (được đối chiếu khi render). Mẫu cung cấp không có định danh phòng vẫn bị chặn đúng quyết định Owner.
- Chữ ký nhận từ tiêu đề và vai trò, không tạo chữ ký. `ContractTemplatePdfProof` đối chiếu hình học PDF và bám đúng tiêu đề của từng bên; từ chối vùng hẹp, trùng lặp, chồng lấn, ngoài trang, nội dung khác trong ô ký. Các mẫu có tiêu đề không đủ khoảng cách vẫn bị từ chối thay vì sửa tiêu đề.
- Dữ liệu địa điểm lập hợp đồng lấy `ContractTemplateData` từ Location. Vùng có dữ liệu thiếu bị chặn lúc render, khác với lỗi parser. Không lấy ngày hiện tại để lấp ngày sinh/cấp/bắt đầu/kết thúc.
- `StaticContractFacts` đối chiếu mã phòng và giá thuê/cọc cố định có nhãn, không sửa nội dung. Mẫu nước theo người được so với phương pháp tính phí backend. Không tuyên bố đã hiểu mọi câu điều khoản tài chính/ngày cố định.

### Bổ sung regression cho biến thể biểu mẫu

Ngày 03/12/2026, thêm nhận diện khoảng trống tên bị kẹp giữa hai nhãn, alias HKTT trong ngữ cảnh Bên A/Bên B đảo vai trò, và dấu phẩy trong “Hôm nay, ngày…”. Không tự gán nội dung cho khoảng trắng không có nhãn ranh giới hoặc cho mã phòng riêng chưa có trường dữ liệu backend.

## Upload, bảo toàn và API

`CreateAsync`/`AddVersionAsync` giữ file gốc riêng tại key private `.original`, kèm hash/size trong lịch sử Uploaded; bản chuẩn hóa có hash/size riêng dùng cho preview và binding. Bản không đủ điều kiện giữ nguyên byte gốc. Không cập nhật lại version cũ.

Thêm GET `/api/v1/contract-templates/versions/{id}/recognition` và `/original`, cùng kiểm quyền Owner theo version. Không thay đổi endpoint cũ. Báo cáo nhận diện được lưu trong history JSON hiện có, không cần migration. Source endpoint cũ tiếp tục trả bản nội bộ đã dùng để render.

Owner Web bỏ danh sách technical field/copy placeholder, thay bằng nhóm đã nhận diện, nội dung cố định, không bắt buộc và cần kiểm tra. Giữ bước PDF giả lập, xem trước và xác nhận theo hash. Các bản cũ hướng dẫn tải lại thành version mới; không tự sửa bản cũ.

## Phạm vi hỗ trợ và giới hạn

Corpus sinh tổng hợp dùng chung UT/IT nằm ở `tests/fixtures/contract-recognition/RecognitionCorpus.cs`: paragraphs, tables, run chia nhỏ, underscore, Unicode ellipsis, đảo chữ ký, đảo định nghĩa A/B, CCCD/CMND, không dấu, ngắt dòng, underline và trường hợp thiếu/mơ hồ. Không dùng danh tính thật.

Chưa có nguồn cho người bảo lãnh/đại diện và thời điểm bàn giao riêng: vùng nhận diện được báo DataUnavailable, không tạo dữ liệu hoặc schema. Room.Area vẫn chỉ có nguồn Holding theo adapter hiện có. Các quy tắc phụ phí/danh sách người cùng ở có dữ liệu vẫn không được âm thầm bỏ khỏi hợp đồng.

Chưa hỗ trợ mọi cấu trúc Word (ảnh, textbox, field, content control, track changes vẫn bị chặn). Chưa phân tích đầy đủ mọi điều khoản cố định, ngày cố định, phụ lục và điều kiện pháp lý. Chính sách chỉ có địa chỉ cho nhà một phòng chưa tự suy ra tính duy nhất ở upload; vẫn yêu cầu định danh phòng rõ ràng, không nới cho cơ sở nhiều phòng.

## Kiểm chứng

Kết quả từng lần chạy và giới hạn được báo trong phiên làm việc. PDF/DOCX kiểm thử và ảnh render ở `.tools/recognition-qa` (không commit). Chỉ các test được thực thi mới được tính; không dùng báo cáo các phase trước làm bằng chứng hiện tại.

Đã thực thi trong phiên 03/12/2026:

- Infrastructure UT toàn bộ ở vòng trước: 517 đạt; sau các chỉnh sửa cuối, nhóm parser/engine/signature: 79 đạt trên Debug.
- Integration Release: 30 đạt, 0 bỏ qua (upload, report, original hash, confirmation, assignment, PDF thực, Dynamic Main và Anonymous Signing/Holding regression theo filter đã chạy).
- Integration Debug trên code cuối: chạy lại 7 ca tập trung, 7 đạt, 0 bỏ qua; đây là các ca trùng phạm vi, không cộng thành 37 ca độc lập.
- Browser E2E Debug: 1 đạt, gồm cả Main/Holding upload/preview/confirmation/version/assignment/negative role cases; ảnh ở `artifacts/phase6/screenshots`.
- Owner Web: component test 1 đạt, typecheck đạt, production bundle build đạt với HTTPS example origin dùng riêng lúc build kiểm tra. Build với cấu hình local bị deployment guard chặn đúng thiết kế; không sửa guard. Cảnh báo chunk >500kB còn tồn tại.
- Mechanical UI detector: không có finding. Đã xem ảnh PDF giả lập và giao diện. PDF viewer nhúng trong Edge headless có thể chụp nền xám; ảnh PDF được render riêng để kiểm tra chữ Việt và bố cục.
- `git diff --check` đạt. `packages/client-core` không có script test nên lệnh test workspace đó không thực thi được.
- API local đã khởi động lại bản Debug mới; HTTPS LAN xác thực hợp lệ, `/health/live` và `/health/ready` đều HTTP 200.

Một số lần test ban đầu lỗi vì fixture dùng chung Owner/schema, nhận diện lại tiêu đề trước anchor có sẵn và chạy build chồng làm khóa DLL. Đã sửa kiểm thử isolation, bỏ nhận diện chữ ký lặp khi anchor hợp lệ đã có và chạy lại tuần tự; không tính các lần lỗi là kết quả đạt.

## Sửa lỗi preview local sau nghiệm thu bước đầu

Version local được báo lỗi 500 đã tái hiện bằng dữ liệu giả lập, không in nội dung hợp đồng/PII: bộ đọc glyph thô không theo thứ tự đọc hiển thị, có ký tự vẽ trùng và dòng anchor có chiều cao tự động làm tiêu đề đổi Y=6,9 pt sau xóa marker. Đã chuẩn hóa thứ tự glyph theo tọa độ, bỏ glyph trùng cùng vị trí khi tìm tiêu đề, so geometry theo reading order và cố định chiều cao riêng dòng anchor được engine sinh. Không thay điều khoản hoặc tiêu đề; vẫn kiểm tra trang/vùng ký/giao nhau và toàn bộ nội dung hiển thị. Tái hiện trên đúng version đã cho kết quả PDF PASS (56.504 byte).

TemplateEngineException trong tạo preview được chuyển thành conflict có mã lỗi rõ, không rơi vào 500. Frontend có thông báo tiếng Việt cho lỗi bố cục chữ ký. Demo-clock 404 là tính năng tắt; ngừng polling sau 404, 8 test DemoClockPanel đạt; không bật demo clock trên database local.
