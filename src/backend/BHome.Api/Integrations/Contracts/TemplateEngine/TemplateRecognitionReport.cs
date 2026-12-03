using BHome.Application.Contracts;
using BHome.Domain.TenantContracts;

namespace BHome.Infrastructure.Contracts.TemplateEngine;

internal static class TemplateRecognitionReport
{
    internal static IReadOnlyList<TemplateRecognitionItem> Build(DocxRecognitionResult result, ContractKind kind)
    {
        var items = result.RecognizedFields.DistinctBy(field => (ContractPlaceholderCatalog.BaseKey(field.CanonicalKey), field.Part, field.Order)).Select(field => new TemplateRecognitionItem("Detected", field.FriendlyName,
            field.Group, field.Part == "word/document.xml" ? $"Đoạn {field.Order + 1}" : "Đầu/chân trang", field.Method, false)).ToList();
        string text;
        try { text = DocumentRecognitionPolicy.Text(result.NormalizedDocx); }
        catch { return [new("UnsupportedStructure", "Tài liệu Word", "Cần kiểm tra", "File tải lên", "Không đọc được gói DOCX an toàn.", true)]; }
        if (DocumentRecognitionPolicy.HasStaticTerms(text)) items.Add(new("StaticContent", "Điều khoản và trách nhiệm", "Nội dung cố định", "Nội dung hợp đồng", "Giữ nguyên các điều khoản có sẵn; không yêu cầu vùng điền điều khoản.", false));
        foreach (var key in new[] { "Contract.MonthlyRent", kind == ContractKind.Main ? "Contract.SecurityDeposit" : "Holding.DepositAmount" })
            if (StaticContractFacts.HasFixedAmount(text, key)) items.Add(new("StaticContent", ContractPlaceholderAliases.Presentation(key)!.Label, "Nội dung cố định", "Nội dung hợp đồng", "Giữ nguyên số tiền; đối chiếu với dữ liệu hợp đồng trước khi sử dụng.", false));
        foreach (var field in ContractPlaceholderCatalog.All.Where(f => f.Kinds.Contains(kind) && !DocumentRecognitionPolicy.IsRequired(f, text) &&
                     !result.RecognizedFields.Any(r => ContractPlaceholderCatalog.BaseKey(r.CanonicalKey) == f.Key)))
            items.Add(new("OptionalMissing", ContractPlaceholderAliases.Presentation(field.Key)!.Label, "Không bắt buộc", "", "Không có vùng hiển thị; không ảnh hưởng dữ liệu quản lý nội bộ.", false));
        foreach (var error in result.Validation.Errors)
            items.Add(new(error.Code == "placeholder_required" ? "RequiredMissing" : error.Code.Contains("unsupported", StringComparison.Ordinal) ? "UnsupportedStructure" : "Ambiguous",
                error.Placeholder is null ? "Tài liệu Word" : ContractPlaceholderAliases.Presentation(error.Placeholder)?.Label ?? "Thông tin hợp đồng", "Cần kiểm tra", error.Part ?? "Nội dung hợp đồng",
                error.Placeholder == "Room.Number" ? "Mẫu chưa xác định duy nhất phòng thuê. Địa chỉ chung của cơ sở không đủ để xác định phòng." : error.Code == "placeholder_required" ? "Chưa có vùng nhận diện an toàn cho thông tin này; chưa thể xác nhận mẫu." :
                error.Code.StartsWith("signature_", StringComparison.Ordinal) ? "Vị trí chữ ký chưa xác định an toàn hoặc xuất hiện nhiều lần; chưa thể xác nhận mẫu." : error.Message, true));
        items.AddRange(result.RecognitionIssues.Select(issue => new TemplateRecognitionItem(issue.Code == "recognition_data_unavailable" ? "DataUnavailable" : "Ambiguous", "Vùng thông tin chưa rõ", "Cần kiểm tra",
            issue.Order is { } order ? $"Đoạn {order + 1}" : "Nội dung hợp đồng", issue.Message, true)));
        return items.Distinct().ToArray();
    }
}
