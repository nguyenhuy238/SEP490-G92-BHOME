using BHome.Application.Contracts;
using BHome.Domain.TenantContracts;

namespace BHome.Infrastructure.Contracts.TemplateEngine;

// Presentation only. The catalog and validators remain the sole acceptance rules.
internal static class ContractTemplateGuidance
{
    internal static string Group(string key) => key.StartsWith("Owner.") ? "Bên cho thuê" : key.StartsWith("Tenant.") ? "Bên thuê" : key.StartsWith("Signature.") ? "Chữ ký" :
        key is "Room.Number" or "Room.Area" or "Room.Information" or "Location.Name" or "Location.Address" ? "Phòng thuê" :
        key is "Document.Date" or "Contract.StartDate" or "Contract.EndDate" or "Contract.RentalPeriod" or "Holding.ExpiresAt" ? "Thời gian hợp đồng" :
        key == "Contract.Terms" ? "Điều khoản" : key.StartsWith("Utilities.") || key.StartsWith("Holding.") || key.StartsWith("Contract.Payment") || key is "Contract.MonthlyRent" or "Contract.SecurityDeposit" or "Contract.RentPaymentPeriods" || key == "Charges.Additional" ? "Tài chính" : "Thông tin bổ sung";

    internal static string Example(string key) => key switch
    {
        "Owner.FullName" or "Tenant.FullName" => "Họ và tên: ................................",
        "Owner.DateOfBirth" or "Tenant.DateOfBirth" => "Ngày sinh: ................................",
        "Owner.BirthYear" or "Tenant.BirthYear" => "Năm sinh: ................................",
        "Owner.CitizenNumber" or "Tenant.CitizenNumber" => "Số CCCD: ................................",
        "Owner.IdentityIssueDate" or "Tenant.IdentityIssueDate" => "Ngày cấp: ................................",
        "Owner.IdentityIssuePlace" or "Tenant.IdentityIssuePlace" => "Nơi cấp: ................................",
        "Owner.Address" or "Tenant.Address" => "Địa chỉ thường trú: ................................",
        "Owner.Phone" or "Tenant.Phone" => "Số điện thoại: ................................",
        "Contract.Id" => "Mã hợp đồng: ................................",
        "Document.Date" => "Ngày lập hợp đồng: ................................",
        "Room.Number" => "Số phòng: ................................",
        "Location.Name" => "Tên cơ sở: ................................",
        "Location.Address" => "Địa chỉ phòng thuê: ................................",
        "Document.SigningPlace" => "Địa điểm lập hợp đồng: ................................",
        "Room.Area" => "Diện tích (m²): ................................",
        "Contract.StartDate" => "Ngày bắt đầu thuê: ................................",
        "Contract.EndDate" => "Ngày kết thúc thuê: ................................",
        "Contract.MonthlyRent" => "Giá thuê: ................ đồng/tháng",
        "Contract.SecurityDeposit" => "Tiền đặt cọc: ................ đồng",
        "Holding.DepositAmount" => "Tiền giữ chỗ: ................ đồng",
        "Holding.ExpiresAt" => "Hạn giữ chỗ: ................................",
        "Contract.PaymentTerms" => "Điều kiện thanh toán: ................................",
        "Contract.PaymentDueDay" => "Ngày thanh toán: ................................",
        "Contract.RentPaymentPeriods" => "Số tháng trả trước: ................................",
        "Utilities.ElectricityRate" => "Tiền điện: ................ đồng/kWh",
        "Utilities.WaterRate" => "Tiền nước: ................ đồng/m³",
        "Utilities.WaterUnit" => "Đơn vị tính tiền nước: ................................",
        "Charges.Additional" => "Các khoản phí bổ sung: ................................",
        "Occupants.Names" => "Danh sách người cùng ở: ................................",
        "Contract.Terms" => "Điều khoản hợp đồng: ................................",
        "Document.DraftNotice" => "Nhãn bản nháp: ................................",
        "Signature.Owner" => "ĐẠI DIỆN BÊN CHO THUÊ",
        "Signature.Tenant" => "ĐẠI DIỆN BÊN THUÊ",
        _ when ContractPlaceholderCatalog.Components(key).Length > 0 => "{{" + key + "}}",
        _ => ""
    };

    internal static TemplateCorrection For(string code, string? key, bool present = false) =>
        code == "placeholder_required" && key?.StartsWith("Signature.", StringComparison.Ordinal) == true
            ? For("signature_role_ambiguous", key, present) : code switch
            {
                "placeholder_semantic_mismatch" => new("SemanticMismatch", "Thông tin đang điền không phù hợp với nhãn trong mẫu.", "Mở file Word và chỉnh vùng điền đúng với nhãn và bên hợp đồng. Có thể dùng nhãn rõ ràng cùng vùng chấm để trống theo hướng dẫn BHOME rồi tải thành phiên bản mới. Không đổi ý nghĩa điều khoản để vượt kiểm tra.", key is null ? null : Example(key), "Upload"),
                "recognition_data_unavailable" => new("UnsupportedSource", "BHOME chưa hỗ trợ tự động điền thông tin này từ nguồn tương thích.", "Điều chỉnh file Word để không yêu cầu BHOME tự điền trường này; giữ nguyên ý nghĩa điều khoản. Không đổi nhãn sang một thông tin khác.", null, "Upload"),
                "recognition_optional_data_unavailable" => new("OptionalData", "Chưa có dữ liệu đã chốt cho thông tin tùy chọn.", "Kiểm tra nội dung 'Chưa cung cấp' trên bản xem trước; xác nhận mẫu không bảo đảm hợp đồng cụ thể đã đủ dữ liệu để ký.", null, "Binding"),
                var c when c.StartsWith("signature_", StringComparison.Ordinal) => new("RoleOrSignature", "Không xác định được vai trò hoặc vùng ký an toàn.", "Ghi rõ BÊN CHO THUÊ (BÊN A), BÊN THUÊ (BÊN B) ở đầu file Word. Cuối file dùng tiêu đề ký theo vai trò, mỗi vùng ký có khoảng trống riêng. Nếu khối ký gần cuối trang, chuyển cả khối sang trang mới.", Example(key is "Signature.Owner" ? key : "Signature.Tenant"), "Preview"),
                var c when c.StartsWith("water_unit", StringComparison.Ordinal) => new("UnitMismatch", "Đơn vị nước trên mẫu không khớp phương thức tính tiền nước của hợp đồng.", "Dùng mẫu có đơn vị phù hợp chính sách nước của cơ sở: theo đồng hồ, theo người hoặc theo phòng. BHOME không tự quy đổi.", null, "Binding"),
                "document_fixed_amount" => new("FixedDataReview", "Mẫu có số tiền cố định cần đối chiếu khi lập hợp đồng.", "Có thể xác nhận mẫu sau khi xem trước; số tiền phải khớp dữ liệu hợp đồng thật khi sử dụng. Nếu khác, sửa mẫu hoặc chọn mẫu tương thích.", null, "Binding"),
                "document_fixed_schedule" => new("FixedDataReview", "Mẫu có kỳ hoặc ngày thanh toán cố định.", "Kiểm tra lịch thanh toán đã chốt trước khi sử dụng; nếu khác, sửa mẫu hoặc chọn mẫu tương thích.", null, "Binding"),
                "document_fixed_fee" => new("FixedDataReview", "Mẫu có phí dịch vụ cố định.", "Đối chiếu từng khoản phí với biểu phí thực tế. BHOME kiểm tra giá và đơn vị khi xác định được duy nhất khoản phí cùng tên.", null, "Binding"),
                "document_data_conflict" or "document_fixed_amount_conflict" or "document_fixed_schedule_conflict" => new("FixedDataConflict", "Nội dung cố định trong Word có mâu thuẫn.", "Đối chiếu thông tin đã thỏa thuận. Chỉnh giá trị trong bản Word hoặc chọn mẫu tương thích rồi tải thành phiên bản mới; BHOME không tự ghi đè điều khoản.", null, "Binding"),
                var c when c.StartsWith("docx_", StringComparison.Ordinal) => new("UnsupportedFile", "Không thể phân tích file Word văn bản này một cách an toàn.", "Mở file bằng Word và lưu thành DOCX có văn bản chỉnh sửa được; không dùng file rỗng, ảnh scan, file đổi đuôi, macro hoặc đối tượng nhúng. Có thể tải mẫu BHOME để bắt đầu.", null, "Upload"),
                "placeholder_data_required" => new("RequiredData", "Mẫu có vùng điền nhưng hợp đồng chưa có dữ liệu đã chốt.", "Bổ sung dữ liệu hợp lệ cho hợp đồng hoặc chọn mẫu phù hợp. Không lấy ngày ký, ngày trả tiền hay thông tin khác để thay thế.", null, "Binding"),
                "contract_template_scope_unsupported" => new("UnsupportedScope", "Mẫu yêu cầu loại tài sản hoặc vai trò ngoài phạm vi thuê phòng được hỗ trợ.", "Chọn mẫu thuê phòng phù hợp. Hợp đồng nhà nguyên căn, căn hộ hoặc người bảo lãnh cần được xác nhận phạm vi riêng; không đổi tên vai trò để BHOME điền nhầm.", null, "Upload"),
                _ when key is null => new("Unrecognized", "Chưa xác định được thông tin hoặc cấu trúc yêu cầu điền.", "Đối chiếu hướng dẫn và mẫu Word BHOME. Ghi rõ tên thông tin, vai trò và vùng để trống; không đổi ý nghĩa trường chỉ để vượt kiểm tra.", null, "Upload"),
                _ => new(present ? "Unrecognized" : "MissingRequired", present ? "Có thông tin liên quan nhưng chưa xác định được vùng điền an toàn." : "Không tìm thấy vùng thông tin bắt buộc đáp ứng tiêu chuẩn BHOME.",
                    key?.StartsWith("Owner.") == true || key?.StartsWith("Tenant.") == true ? "Đặt mục này dưới đúng tiêu đề BÊN CHO THUÊ hoặc BÊN THUÊ. Tách thành dòng có nhãn và dấu chấm để trống theo ví dụ." : "Bổ sung hoặc tách mục này thành một dòng có nhãn và dấu chấm để trống theo ví dụ. Giữ nguyên các điều khoản riêng khác.",
                    key is null ? null : Example(key), "Upload")
            };

    internal static TemplateStandard Standard(ContractKind kind) => new(kind.ToString(),
        "Chỉnh trực tiếp file Word có văn bản. Không cần mapping thủ công. Dùng nhãn rõ ràng và dấu chấm/gạch dưới để trống hoặc chèn biến BHOME trong thư viện, kể cả biến tổng hợp. Bên cho thuê và bên thuê phải được khai báo rõ; mỗi bên có vùng ký riêng. Không thay đổi ý nghĩa ngày, tiền cọc và tiền giữ chỗ.",
        ContractPlaceholderCatalog.All.Where(f => f.Kinds.Contains(kind)).Select(f => new TemplateStandardField(
            ContractPlaceholderAliases.Presentation(f.Key)!.Label, Group(f.Key), f.RequiredInTemplate && f.Key is not ("Contract.Id" or "Location.Name"), f.RequiresData(kind),
            f.Type == PlaceholderType.List, Example(f.Key), f.Key.StartsWith("Signature.") ? "BÊN A / BÊN B nhưng không khai báo vai trò" : "Vùng trống không có nhãn hoặc không xác định được thông tin thuộc về bên nào",
            StandardInstruction(f.Key))).ToArray());

    private static string StandardInstruction(string key) => key switch
    {
        "Contract.Id" or "Location.Name" => "Không bắt buộc có vùng riêng. Nếu thêm vào mẫu, dùng nhãn và vùng trống như ví dụ; BHOME lấy dữ liệu từ hợp đồng.",
        "Contract.MonthlyRent" or "Contract.SecurityDeposit" or "Holding.DepositAmount" => "Dùng nhãn và vùng trống theo ví dụ. Số tiền ghi cố định chỉ được chấp nhận ở định dạng hệ thống nhận diện và phải khớp dữ liệu hợp đồng; BHOME không sửa số tiền cố định.",
        "Contract.PaymentTerms" => "Thêm dòng điều kiện thanh toán theo ví dụ. Có thể giữ nội dung cố định có nhãn rõ nếu khớp điều kiện backend. Ngày đến hạn không thay thế điều kiện thanh toán.",
        "Contract.Terms" => "Giữ nguyên các điều khoản riêng. Hệ thống hỗ trợ phần văn bản tĩnh có tiêu đề như Trách nhiệm, Quyền và nghĩa vụ hoặc Quy định chung; hoặc vùng Điều khoản hợp đồng theo ví dụ. Không hiểu mọi cách diễn đạt pháp lý tự do.",
        "Holding.ExpiresAt" => "Đây là hạn giữ chỗ từ backend, khác thời hạn thuê và hạn thanh toán ban đầu. Nếu hợp đồng chưa có hạn giữ chỗ đã xác định, bước tạo hợp đồng sẽ bị chặn; không đổi nhãn sang ngày khác.",
        "Room.Area" => "Không bắt buộc xuất hiện. Hợp đồng thuê chính thức hiện chưa có diện tích trong dữ liệu đã chốt, nên có thể hiển thị Chưa cung cấp; không nhập 0 hoặc lấy diện tích tin đăng để thay thế.",
        "Utilities.WaterRate" => "Ví dụ đồng/m³ chỉ dùng khi cơ sở tính nước theo đồng hồ. Mẫu phải khớp đơn vị tính thực tế của hợp đồng; BHOME không tự quy đổi theo người hoặc theo phòng.",
        "Contract.PaymentDueDay" => "Không bắt buộc xuất hiện. Đây là ngày đến hạn định kỳ theo lịch hóa đơn đã chốt, không phải ngày người thuê thực trả tiền. Nếu mẫu dùng mục này nhưng hợp đồng chưa có lịch đã chốt, backend sẽ chặn tạo bản xuất.",
        _ when ContractPlaceholderCatalog.Components(key).Length > 0 => "Chèn biến tổng hợp như ví dụ; biến này thay thế các trường thành phần tương ứng. Nội dung được điền theo nhiều dòng, có thể đặt trong ô bảng.",
        _ => For("placeholder_required", key).Instruction
    };
}
