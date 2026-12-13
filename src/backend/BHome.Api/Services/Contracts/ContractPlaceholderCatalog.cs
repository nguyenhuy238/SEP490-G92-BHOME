using System.Globalization;
using BHome.Domain.TenantContracts;

namespace BHome.Application.Contracts;

internal enum PlaceholderType { Text, Multiline, Date, Currency, List, Signature }
internal sealed record PlaceholderDefinition(string Key, ContractKind[] Kinds, string Meaning,
    PlaceholderType Type, bool RequiredInTemplate, bool RequiredWhenReferenced, string RequiredDataCondition, string EmptyValue, string Source)
{
    public bool RequiresData(ContractKind kind) => RequiredWhenReferenced &&
        !(kind == ContractKind.Holding && Key is "Tenant.Address" or "Tenant.IdentityIssueDate") &&
        !(kind == ContractKind.Main && Key == "Contract.Terms");
    public string Formatter => Type switch
    {
        PlaceholderType.Date => Key == "Holding.ExpiresAt" ? "HH:mm dd/MM/yyyy (UTC+07)" : "dd/MM/yyyy",
        PlaceholderType.Currency => "#,0.#### (vi-VN); đơn vị ghi trong mẫu",
        PlaceholderType.List when Key == "Occupants.Names" => "Danh sách tên; hộ gia đình đã xác nhận hiển thị bảng thông tin thành viên",
        PlaceholderType.List when ContractPlaceholderCatalog.IsRowList(Key) => "Mỗi mục một hàng Word",
        PlaceholderType.List => "Mỗi phần tử một dòng",
        PlaceholderType.Signature => "Reserved anchor; không phải bằng chứng đã ký",
        _ => "Plain text; giữ xuống dòng"
    };
}

// Only values supplied by the trusted backend are accepted. This catalog performs no financial calculations.
internal static class ContractPlaceholderCatalog
{
    private static readonly ContractKind[] Both = [ContractKind.Main, ContractKind.Holding];
    public static IReadOnlyList<PlaceholderDefinition> All { get; } = Build();
    // A composite covers only the fields actually rendered from authoritative data.
    internal static string[] Components(string key) => key switch
    {
        "Owner.Information" => ["Owner.FullName", "Owner.CitizenNumber", "Owner.Address"],
        "Tenant.Information" => ["Tenant.FullName", "Tenant.CitizenNumber", "Tenant.Address"],
        "Room.Information" => ["Room.Number", "Location.Address"],
        "Contract.RentalPeriod" => ["Contract.StartDate", "Contract.EndDate"],
        "Utilities.ServiceFees" => ["Utilities.ElectricityRate", "Utilities.WaterRate", "Utilities.WaterUnit", "Charges.Additional"],
        _ => []
    };
    internal static bool Covers(IEnumerable<string> keys, string key) =>
        keys.Any(k => k == key || IsRowList(k) && BaseKey(k) == key || Components(k).Contains(key, StringComparer.Ordinal));
    internal static bool IsStructuredColumn(string key) => key is "Charges.Additional.Name" or "Charges.Additional.Rate" or "Charges.Additional.Unit" or "Charges.Additional.Method" or "Occupants.Names.Index" or "Occupants.Names.Name";
    internal static bool IsRowList(string key) => key is "Charges.Additional.Rows" or "Occupants.Names.Rows" || IsStructuredColumn(key);
    internal static IEnumerable<PlaceholderDefinition> RowLists => new[] { "Charges.Additional.Rows", "Occupants.Names.Rows", "Charges.Additional.Name", "Charges.Additional.Rate", "Charges.Additional.Unit", "Charges.Additional.Method", "Occupants.Names.Index", "Occupants.Names.Name" }.Select(key => Find(key)!);
    internal static string Classification(PlaceholderDefinition field) =>
        field.Key == "Document.DraftNotice" ? "Internal" :
        field.RequiredInTemplate || Components(field.Key).Length > 0 ? "Required" :
        field.Type == PlaceholderType.List ? "Conditional" : "Optional";
    public static PlaceholderDefinition? Find(string key)
    {
        if (IsRowList(key))
        {
            var source = All.Single(x => x.Key == key[..key.LastIndexOf('.')]);
            var meaning = key[(key.LastIndexOf('.') + 1)..] switch
            {
                "Name" => "Tên mục",
                "Rate" => "Đơn giá (đồng)",
                "Unit" => "Đơn vị tính",
                "Method" => "Cách tính",
                "Index" => "Số thứ tự",
                _ => source.Meaning
            };
            return source with { Key = key, Meaning = meaning + (IsStructuredColumn(key) ? " (cột hàng Word động)" : " (mỗi mục một hàng Word)") };
        }
        var exact = All.SingleOrDefault(x => x.Key == key);
        if (exact is not null) return exact;
        var split = key.LastIndexOf('.');
        if (split < 0 || key[(split + 1)..] is not ("Day" or "Month" or "Year" or "YearAfter20")) return null;
        var parent = All.SingleOrDefault(x => x.Key == key[..split] && x.Type == PlaceholderType.Date);
        return parent is null ? null : parent with { Key = key, RequiredInTemplate = false };
    }
    internal static string BaseKey(string key) => Find(key) is not null && !All.Any(x => x.Key == key) ? key[..key.LastIndexOf('.')] : key;
    private static PlaceholderDefinition[] Build()
    {
        var fields = new List<PlaceholderDefinition>();
        void Add(string key, string meaning, PlaceholderType type, bool required, string source,
            string condition = "Không rỗng khi mẫu sử dụng trường", string empty = "", ContractKind[]? kinds = null, bool? requiredData = null) =>
            fields.Add(new(key, kinds ?? Both, meaning, type, required, requiredData ?? (required && type != PlaceholderType.Signature), condition, empty, source));
        foreach (var party in new[] { "Owner", "Tenant" })
        {
            var source = party == "Owner" ? "MainContractSettings.Owner" : "IdentityConfirmation";
            Add(party + ".FullName", "Họ tên", PlaceholderType.Text, true, source + ".FullName");
            Add(party + ".DateOfBirth", "Ngày sinh", PlaceholderType.Date, true, source + ".DateOfBirth", kinds: [ContractKind.Main]);
            Add(party + ".BirthYear", "Năm sinh", PlaceholderType.Text, true, source + ".DateOfBirth.Year", kinds: [ContractKind.Holding]);
            Add(party + ".CitizenNumber", "Số CCCD", PlaceholderType.Text, true, source + (party == "Owner" ? ".CitizenNumber" : ".CitizenIdentityNumber"));
            Add(party + ".IdentityIssueDate", "Ngày cấp CCCD", PlaceholderType.Date, true, source + ".DateOfIssue",
                party == "Tenant" ? "Bắt buộc với Main; Holding có thể thiếu" : "Bắt buộc", "Chưa cung cấp");
            Add(party + ".Address", "Địa chỉ thường trú", PlaceholderType.Text, true, source + (party == "Owner" ? ".Address" : ".ResidentialAddress"),
                party == "Tenant" ? "Bắt buộc với Main; Holding có thể thiếu" : "Bắt buộc", "Chưa cung cấp");
            Add(party + ".Phone", "Điện thoại", PlaceholderType.Text, false,
                party == "Owner" ? source + ".Phone" : "MainDraftState.Input.TenantPhone / IMainDraftData.PhoneAsync", party == "Owner" ? "Cấu hình Owner yêu cầu số hợp lệ; không bắt buộc xuất hiện trong mẫu" : "Tùy chọn", "Chưa cung cấp", requiredData: party == "Owner");
        }
        Add("Owner.IdentityIssuePlace", "Nơi cấp CCCD Owner", PlaceholderType.Text, true, "LessorProfile.PlaceOfIssue");
        Add("Tenant.IdentityIssuePlace", "Nơi cấp CCCD Tenant", PlaceholderType.Text, false, "MainDraftInput.TenantPlaceOfIssue", "Tùy chọn", kinds: [ContractKind.Main]);
        Add("Contract.Id", "Mã hợp đồng", PlaceholderType.Text, true, "Contract.Id");
        Add("Document.Date", "Ngày ghi trên tài liệu", PlaceholderType.Date, true, "Main: ngày render UTC+07; Holding: Contract.CreatedAt UTC+07");
        Add("Room.Number", "Số phòng", PlaceholderType.Text, true, "MainDraftRenderData.RoomNumber / Contract.Room.RoomNumber");
        Add("Location.Name", "Tên cơ sở", PlaceholderType.Text, true, "MainDraftRenderData.LocationName / Contract.Room.Location.Name");
        Add("Location.Address", "Địa chỉ cơ sở", PlaceholderType.Text, true, "MainDraftRenderData.Address / Contract.Room.Location.Address");
        Add("Document.SigningPlace", "Địa điểm lập hợp đồng", PlaceholderType.Text, false, "Địa chỉ Location tương ứng với phòng; quyết định Owner 03/12/2026", requiredData: true);
        Add("Room.Area", "Diện tích phòng (m²)", PlaceholderType.Text, false, "Holding: Contract.Room.RoomType.AreaM2; Main: chưa có trong snapshot", "Tùy chọn");
        Add("Contract.StartDate", "Ngày bắt đầu thuê", PlaceholderType.Date, true, "Contract.StartDate");
        Add("Contract.EndDate", "Ngày kết thúc thuê", PlaceholderType.Date, true, "Contract.EndDate");
        Add("Contract.MonthlyRent", "Giá thuê tháng", PlaceholderType.Currency, true, "Contract.RentAmount");
        Add("Contract.SecurityDeposit", "Tiền cọc thuê", PlaceholderType.Currency, true, "Contract.RequiredDeposit", kinds: [ContractKind.Main]);
        Add("Holding.DepositAmount", "Tiền giữ chỗ", PlaceholderType.Currency, true, "Contract.RequiredDeposit (Holding)", kinds: [ContractKind.Holding]);
        Add("Holding.ExpiresAt", "Hạn giữ chỗ", PlaceholderType.Date, true, "Contract.HoldingExpiryAt", kinds: [ContractKind.Holding]);
        Add("Contract.PaymentTerms", "Điều kiện thanh toán", PlaceholderType.Multiline, true, "MainContractSettings.PaymentTerms", kinds: [ContractKind.Main]);
        Add("Contract.PaymentDueDay", "Ngày đến hạn thanh toán định kỳ", PlaceholderType.Text, false, "MainDraftState.PaymentSchedule (lịch hóa đơn có hiệu lực tại ngày bắt đầu thuê)", kinds: [ContractKind.Main], requiredData: true);
        Add("Contract.RentPaymentPeriods", "Chu kỳ thanh toán tiền thuê", PlaceholderType.Text, false, "MainDraftState.Input.RentPaymentPeriods", kinds: [ContractKind.Main], requiredData: true);
        Add("Utilities.ElectricityRate", "Đơn giá điện", PlaceholderType.Currency, true, "MainDraftState.Charges[ELECTRICITY].Rate", kinds: [ContractKind.Main]);
        Add("Utilities.WaterRate", "Đơn giá nước", PlaceholderType.Currency, true, "MainDraftState.Charges[WATER].Rate", kinds: [ContractKind.Main]);
        Add("Utilities.WaterUnit", "Đơn vị tính tiền nước", PlaceholderType.Text, false, "MainDraftState.Charges[WATER].Method", kinds: [ContractKind.Main]);
        Add("Charges.Additional", "Phí bổ sung đã định dạng bởi backend", PlaceholderType.List, false, "MainDraftState.Charges ngoài RENT/ELECTRICITY/WATER", "Phải có vùng hiển thị khi danh sách có dữ liệu", kinds: [ContractKind.Main]);
        Add("Occupants.Names", "Người cùng ở", PlaceholderType.List, false, "MainDraftState.Household / MainDraftRenderData.Occupants", "Phải có vùng hiển thị khi danh sách có dữ liệu; hộ gia đình cần vùng bên thuê chính xác định được", kinds: [ContractKind.Main]);
        Add("Contract.Terms", "Điều khoản/nội quy đã tổng hợp", PlaceholderType.Multiline, true, "Contract.Terms", "Holding không rỗng; Main có thể rỗng");
        Add("Document.DraftNotice", "Nhãn bản nháp do backend kiểm soát", PlaceholderType.Text, false, "MainDraftRenderData.SigningReview / Contract.Id", "Tùy chọn", kinds: [ContractKind.Main]);
        Add("Signature.Owner", "Vùng ký Owner", PlaceholderType.Signature, true, "PDF signature slot; chưa ký");
        Add("Signature.Tenant", "Vùng ký Tenant", PlaceholderType.Signature, true, "PDF signature slot; chưa ký");
        Add("Owner.Information", "Thông tin bên cho thuê (tổng hợp)", PlaceholderType.Multiline, false, "Owner.FullName / CitizenNumber / Address");
        Add("Tenant.Information", "Thông tin bên thuê (tổng hợp)", PlaceholderType.Multiline, false, "Tenant.FullName / CitizenNumber / Address");
        Add("Room.Information", "Thông tin phòng (tổng hợp)", PlaceholderType.Multiline, false, "Room.Number / Location.Address");
        Add("Contract.RentalPeriod", "Thời hạn thuê (tổng hợp)", PlaceholderType.Multiline, false, "Contract.StartDate / EndDate");
        Add("Utilities.ServiceFees", "Biểu phí dịch vụ (tổng hợp)", PlaceholderType.Multiline, false, "Đơn giá điện, nước, đơn vị nước và phí bổ sung", kinds: [ContractKind.Main]);
        return fields.ToArray();
    }

    public static string Format(PlaceholderDefinition field, object value)
    {
        if (BaseKey(field.Key) != field.Key && value is DateOnly componentDate)
            return field.Key[(field.Key.LastIndexOf('.') + 1)..] switch
            {
                "Day" => componentDate.Day.ToString("00", CultureInfo.InvariantCulture),
                "Month" => componentDate.Month.ToString("00", CultureInfo.InvariantCulture),
                "Year" => componentDate.Year.ToString("0000", CultureInfo.InvariantCulture),
                "YearAfter20" when componentDate.Year is >= 2000 and <= 2099 => (componentDate.Year % 100).ToString("00", CultureInfo.InvariantCulture),
                _ => throw new ArgumentException("Ngày không phù hợp tiền tố năm cố định.", field.Key)
            };
        return field.Type switch
        {
            PlaceholderType.Date when value is DateOnly date && date != default && field.Key != "Holding.ExpiresAt" => date.ToString("dd/MM/yyyy", CultureInfo.InvariantCulture),
            PlaceholderType.Date when value is DateTimeOffset date && field.Key == "Holding.ExpiresAt" => date.ToOffset(TimeSpan.FromHours(7)).ToString("HH:mm dd/MM/yyyy", CultureInfo.InvariantCulture),
            PlaceholderType.Date when value is string timing && field.Key == "Holding.ExpiresAt" => timing,
            PlaceholderType.Currency when value is decimal amount => amount.ToString("#,0.####", CultureInfo.GetCultureInfo("vi-VN")),
            PlaceholderType.List when value is IReadOnlyList<string> list && list.All(x => x is not null) => string.Join('\n', list),
            PlaceholderType.Text when field.Key == "Utilities.WaterUnit" && value is string unit => unit switch
            {
                "person" => "người/tháng",
                "room" => "phòng/tháng",
                "metered" => "đồng hồ/chỉ số (m³)",
                "fixed" => "mức cố định",
                _ => throw new ArgumentException("Đơn vị nước chưa được hỗ trợ.", field.Key)
            },
            PlaceholderType.Text when value is string text => text,
            PlaceholderType.Text when value is Guid id => id.ToString("D"),
            PlaceholderType.Multiline when value is string text => text,
            _ => throw new ArgumentException("Kiểu dữ liệu không phù hợp placeholder.", field.Key)
        };
    }
}
