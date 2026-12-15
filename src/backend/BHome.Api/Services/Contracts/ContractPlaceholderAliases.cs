using System.Globalization;
using System.Text;
using BHome.Domain.TenantContracts;

namespace BHome.Application.Contracts;

internal sealed record PlaceholderPresentation(string Label, string Group, string Explanation, string[] Aliases);

/// <summary>Exact, deterministic aliases for user-authored labels and existing canonical keys.</summary>
internal static class ContractPlaceholderAliases
{
    private static readonly IReadOnlyDictionary<string, PlaceholderPresentation> Presentations = BuildPresentations();
    private static readonly IReadOnlyDictionary<string, string> Lookup = BuildLookup();

    public static PlaceholderDefinition? Resolve(string value) => ContractPlaceholderCatalog.Find(value) ??
        (Lookup.TryGetValue(Normalize(value), out var key) ? ContractPlaceholderCatalog.Find(key) : null);

    public static PlaceholderPresentation? Presentation(string key) => Presentations.GetValueOrDefault(ContractPlaceholderCatalog.BaseKey(key));
    public static string FriendlyToken(string key) => Presentations.TryGetValue(key, out var p) ? "{{" + p.Label + "}}" : "";

    public static string Normalize(string value)
    {
        var decomposed = (value ?? "").Normalize(NormalizationForm.FormD);
        var result = new StringBuilder(decomposed.Length);
        var pendingSpace = false;
        foreach (var c in decomposed)
        {
            if (CharUnicodeInfo.GetUnicodeCategory(c) is UnicodeCategory.NonSpacingMark or UnicodeCategory.SpacingCombiningMark or UnicodeCategory.EnclosingMark)
                continue;
            var normalizedChar = c is 'đ' or 'Đ' ? 'd' : c;
            if (char.IsLetterOrDigit(normalizedChar) || normalizedChar == '.')
            {
                if (pendingSpace && result.Length > 0) result.Append(' ');
                result.Append(char.ToLowerInvariant(normalizedChar));
                pendingSpace = false;
            }
            else pendingSpace = true;
        }
        return result.ToString().Trim();
    }

    private static IReadOnlyDictionary<string, PlaceholderPresentation> BuildPresentations()
    {
        var map = new Dictionary<string, PlaceholderPresentation>(StringComparer.Ordinal)
        {
            ["Owner.Information"] = P("Thông tin tổng hợp chủ nhà", "Chủ nhà", "Họ tên, CCCD và địa chỉ bên cho thuê.", "owner_information"),
            ["Tenant.Information"] = P("Thông tin tổng hợp người thuê", "Người thuê", "Họ tên, CCCD và địa chỉ bên thuê.", "tenant_information"),
            ["Room.Information"] = P("Thông tin tổng hợp phòng", "Cơ sở và phòng", "Số phòng và địa chỉ cơ sở.", "room_information"),
            ["Contract.RentalPeriod"] = P("Thời hạn thuê tổng hợp", "Thời hạn hợp đồng", "Ngày bắt đầu và kết thúc thuê.", "rental_period"),
            ["Utilities.ServiceFees"] = P("Biểu phí dịch vụ tổng hợp", "Chi phí", "Đơn giá điện, nước và phí bổ sung từ backend.", "service_fee_table"),
            ["Document.SigningPlace"] = P("Địa điểm lập hợp đồng", "Tài liệu", "Địa chỉ cơ sở tương ứng phòng thuê.", "Địa điểm ký hợp đồng"),
            ["Utilities.WaterUnit"] = P("Đơn vị tính tiền nước", "Chi phí", "Đơn vị theo chính sách tính phí backend."),
            ["Owner.FullName"] = P("Tên chủ nhà", "Chủ nhà", "Họ và tên người cho thuê.", "Họ tên chủ nhà", "Họ và tên chủ nhà", "Người cho thuê", "Bên cho thuê", "Đại diện bên cho thuê"),
            ["Owner.DateOfBirth"] = P("Ngày sinh chủ nhà", "Chủ nhà", "Ngày sinh người cho thuê."),
            ["Owner.BirthYear"] = P("Năm sinh chủ nhà", "Chủ nhà", "Năm sinh người cho thuê."),
            ["Owner.CitizenNumber"] = P("CCCD chủ nhà", "Chủ nhà", "Số căn cước của người cho thuê.", "Số CCCD chủ nhà", "CCCD bên cho thuê", "Số CCCD bên cho thuê", "Số CMND chủ nhà", "CMND chủ nhà"),
            ["Owner.IdentityIssueDate"] = P("Ngày cấp CCCD chủ nhà", "Chủ nhà", "Ngày cấp căn cước của người cho thuê."),
            ["Owner.IdentityIssuePlace"] = P("Nơi cấp CCCD chủ nhà", "Chủ nhà", "Cơ quan cấp căn cước của người cho thuê."),
            ["Owner.Address"] = P("Địa chỉ thường trú chủ nhà", "Chủ nhà", "Địa chỉ thường trú của người cho thuê."),
            ["Owner.Phone"] = P("Số điện thoại chủ nhà", "Chủ nhà", "Số điện thoại liên hệ của người cho thuê."),
            ["Tenant.FullName"] = P("Tên người thuê", "Người thuê", "Họ và tên người thuê.", "Họ tên người thuê", "Họ và tên người thuê", "Khách thuê", "Người thuê phòng", "Bên thuê", "Đại diện bên thuê"),
            ["Tenant.DateOfBirth"] = P("Ngày sinh người thuê", "Người thuê", "Ngày sinh người thuê."),
            ["Tenant.BirthYear"] = P("Năm sinh người thuê", "Người thuê", "Năm sinh người thuê."),
            ["Tenant.CitizenNumber"] = P("CCCD người thuê", "Người thuê", "Số căn cước của người thuê.", "Số CCCD người thuê", "CCCD bên thuê", "Số CCCD bên thuê", "Số CMND người thuê", "CMND người thuê"),
            ["Tenant.IdentityIssueDate"] = P("Ngày cấp CCCD người thuê", "Người thuê", "Ngày cấp căn cước của người thuê."),
            ["Tenant.IdentityIssuePlace"] = P("Nơi cấp CCCD người thuê", "Người thuê", "Cơ quan cấp căn cước của người thuê."),
            ["Tenant.Address"] = P("Địa chỉ thường trú người thuê", "Người thuê", "Địa chỉ thường trú của người thuê."),
            ["Tenant.Phone"] = P("Số điện thoại người thuê", "Người thuê", "Số điện thoại liên hệ của người thuê."),
            ["Contract.Id"] = P("Mã hợp đồng", "Hợp đồng", "Mã nhận diện hợp đồng.", "Số hợp đồng"),
            ["Document.Date"] = P("Ngày lập hợp đồng", "Hợp đồng", "Ngày lập tài liệu.", "Ngày lập"),
            ["Room.Number"] = P("Số phòng", "Cơ sở và phòng", "Số hiệu phòng thuê.", "Phòng số", "Số hiệu phòng"),
            ["Location.Name"] = P("Tên cơ sở", "Cơ sở và phòng", "Tên cơ sở có phòng cho thuê."),
            ["Location.Address"] = P("Địa chỉ cơ sở", "Cơ sở và phòng", "Địa chỉ cơ sở có phòng cho thuê.", "Địa chỉ phòng thuê"),
            ["Room.Area"] = P("Diện tích phòng", "Cơ sở và phòng", "Diện tích phòng thuê.", "Diện tích", "Diện tích phòng thuê", "Diện tích sử dụng", "Diện tích (m²)", "Diện tích (m2)"),
            ["Contract.StartDate"] = P("Ngày bắt đầu thuê", "Thời hạn hợp đồng", "Ngày bắt đầu thời hạn thuê.", "Ngày bắt đầu hợp đồng"),
            ["Contract.EndDate"] = P("Ngày kết thúc thuê", "Thời hạn hợp đồng", "Ngày kết thúc thời hạn thuê.", "Ngày kết thúc hợp đồng"),
            ["Contract.MonthlyRent"] = P("Giá thuê", "Tiền thuê và thanh toán", "Tiền thuê phòng mỗi tháng.", "Tiền thuê", "Tiền phòng", "Đơn giá thuê", "Giá thuê hàng tháng", "Giá thuê tháng"),
            ["Contract.SecurityDeposit"] = P("Tiền đặt cọc thuê", "Tiền thuê và thanh toán", "Khoản Security Deposit của hợp đồng thuê chính thức.", "Tiền cọc thuê", "Tiền bảo đảm thuê"),
            ["Holding.DepositAmount"] = P("Tiền giữ chỗ", "Tiền thuê và thanh toán", "Khoản Holding Deposit của hợp đồng giữ chỗ.", "Tiền đặt cọc giữ chỗ", "Tiền cọc giữ chỗ"),
            ["Holding.ExpiresAt"] = P("Hạn giữ chỗ", "Thời hạn hợp đồng", "Thời điểm kết thúc thời hạn giữ chỗ.", "Ngày hết hạn giữ chỗ"),
            ["Contract.PaymentTerms"] = P("Điều kiện thanh toán", "Tiền thuê và thanh toán", "Điều kiện thanh toán đã cấu hình cho hợp đồng.", "Hình thức thanh toán", "Phương thức thanh toán", "Cách thức thanh toán"),
            ["Contract.PaymentDueDay"] = P("Ngày đến hạn thanh toán định kỳ", "Tiền thuê và thanh toán", "Ngày đến hạn theo lịch hóa đơn đã lưu cùng bản nháp; không phải ngày thực tế trả tiền.", "Ngày thanh toán", "Ngày đến hạn thanh toán", "Hạn thanh toán định kỳ"),
            ["Contract.RentPaymentPeriods"] = P("Số tháng trả trước", "Tiền thuê và thanh toán", "Số tháng tiền thuê trả trước đã thỏa thuận trong bản nháp.", "Kỳ thanh toán", "Chu kỳ thanh toán", "Chu kỳ thanh toán tiền thuê"),
            ["Utilities.ElectricityRate"] = P("Đơn giá điện", "Tiền thuê và thanh toán", "Đơn giá điện áp dụng.", "Tiền điện", "Giá điện"),
            ["Utilities.WaterRate"] = P("Đơn giá nước", "Tiền thuê và thanh toán", "Đơn giá nước áp dụng.", "Tiền nước", "Giá nước"),
            ["Charges.Additional"] = P("Các khoản phí bổ sung", "Tiền thuê và thanh toán", "Danh sách phí bổ sung do backend cung cấp."),
            ["Occupants.Names"] = P("Danh sách người cùng ở", "Người thuê", "Danh sách đã chốt; hộ gia đình hiển thị họ tên, ngày sinh, giấy tờ và vai trò trong bảng sau người thuê chính.", "Người cùng ở"),
            ["Contract.Terms"] = P("Điều khoản hợp đồng", "Hợp đồng", "Điều khoản đã thỏa thuận và được backend cung cấp.", "Điều khoản bổ sung", "Nội quy đã thỏa thuận"),
            ["Document.DraftNotice"] = P("Nhãn bản nháp", "Hợp đồng", "Nhãn bản nháp do hệ thống quản lý."),
            ["Signature.Owner"] = P("Chữ ký chủ nhà", "Chữ ký", "Vị trí dành riêng cho chữ ký của Owner.", "Chữ ký bên cho thuê", "Đại diện bên cho thuê ký", "Chủ nhà ký"),
            ["Signature.Tenant"] = P("Chữ ký người thuê", "Chữ ký", "Vị trí dành riêng cho chữ ký của Tenant.", "Chữ ký bên thuê", "Đại diện bên thuê ký", "Người thuê ký")
        };
        var catalogKeys = ContractPlaceholderCatalog.All.Select(x => x.Key).ToHashSet(StringComparer.Ordinal);
        if (!catalogKeys.SetEquals(map.Keys)) throw new InvalidOperationException("Every contract placeholder needs a user-facing alias definition.");
        return map;

        static PlaceholderPresentation P(string label, string group, string explanation, params string[] aliases) => new(label, group, explanation, aliases);
    }

    private static IReadOnlyDictionary<string, string> BuildLookup()
    {
        var lookup = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var field in ContractPlaceholderCatalog.All)
        {
            Add(field.Key, field.Key);
            var presentation = Presentations[field.Key];
            Add(presentation.Label, field.Key);
            foreach (var alias in presentation.Aliases) Add(alias, field.Key);
        }
        return lookup;

        void Add(string alias, string key)
        {
            var normalized = Normalize(alias);
            if (normalized.Length == 0) throw new InvalidOperationException("Empty contract placeholder alias.");
            if (lookup.TryGetValue(normalized, out var existing) && existing != key)
                throw new InvalidOperationException("Ambiguous contract placeholder alias: " + alias);
            lookup[normalized] = key;
        }
    }
}
