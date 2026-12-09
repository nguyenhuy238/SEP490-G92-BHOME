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
        catch { return [new("UnsupportedStructure", "Tài liệu Word", "Cần kiểm tra", "File tải lên", "Không đọc được gói DOCX an toàn.", true, "Error")]; }
        if (DocumentRecognitionPolicy.HasStaticTerms(text)) items.Add(new("StaticContent", "Điều khoản và trách nhiệm", "Nội dung cố định", "Nội dung hợp đồng", "Giữ nguyên các điều khoản có sẵn; không yêu cầu vùng điền điều khoản.", false));
        if (kind == ContractKind.Main && DocumentRecognitionPolicy.StaticPaymentTerms(text).Count > 0)
            items.Add(new("StaticContent", "Điều kiện thanh toán", "Nội dung cố định", "Nội dung hợp đồng", "Giữ nguyên điều khoản thanh toán; khi xuất hợp đồng, backend đối chiếu với điều kiện đã chốt.", false));
        foreach (var key in StaticContractFacts.AmountKeys(kind))
            if (StaticContractFacts.HasFixedAmount(text, key)) items.Add(new("StaticContent", ContractPlaceholderAliases.Presentation(key)!.Label, "Nội dung cố định", "Nội dung hợp đồng", "Giữ nguyên số tiền; đối chiếu với dữ liệu hợp đồng trước khi sử dụng.", false));
        var recognizedKeys = result.RecognizedFields.Select(r => ContractPlaceholderCatalog.BaseKey(r.CanonicalKey)).ToHashSet(StringComparer.Ordinal);
        foreach (var field in ContractPlaceholderCatalog.All.Where(f => f.Kinds.Contains(kind)))
        {
            var classification = ContractPlaceholderCatalog.Classification(field);
            if (classification == "Internal") continue;
            var label = ContractPlaceholderAliases.Presentation(field.Key)!.Label;
            if (!recognizedKeys.Contains(field.Key) && recognizedKeys.Any(key => ContractPlaceholderCatalog.Components(key).Contains(field.Key, StringComparer.Ordinal)))
                items.Add(new("CompositeCoverage", label, "Thông tin đã nhận diện", "", "Thông tin đã được thể hiện bằng biến tổng hợp.", false, "Information"));
            else if ((classification is "Optional" or "Conditional") && !DocumentRecognitionPolicy.IsRequired(field, text) && !ContractPlaceholderCatalog.Covers(recognizedKeys, field.Key))
                items.Add(new("OptionalMissing", label, "Không bắt buộc", "", classification == "Conditional"
                    ? "Chưa có vùng hiển thị; khi tạo hợp đồng thật, Backend vẫn kiểm tra nếu có dữ liệu áp dụng."
                    : "Không có vùng hiển thị; không ảnh hưởng dữ liệu quản lý nội bộ.", false, "Information"));
        }
        foreach (var error in result.Validation.Errors.Where(e => e.Source is null))
            items.Add(new(error.Code == "placeholder_required" ? "RequiredMissing" : error.Code.Contains("unsupported", StringComparison.Ordinal) ? "UnsupportedStructure" : "Ambiguous",
                error.Placeholder is null ? "Tài liệu Word" : ContractPlaceholderAliases.Presentation(error.Placeholder)?.Label ?? "Thông tin hợp đồng", "Cần kiểm tra", error.Part ?? "Nội dung hợp đồng",
                error.Placeholder == "Room.Number" ? "Mẫu chưa xác định duy nhất phòng thuê. Địa chỉ chung của cơ sở không đủ để xác định phòng." : error.Code == "placeholder_required" ? "Chưa có vùng nhận diện an toàn cho thông tin này; chưa thể xác nhận mẫu." :
                error.Code.StartsWith("signature_", StringComparison.Ordinal) ? "Vị trí chữ ký chưa xác định an toàn hoặc xuất hiện nhiều lần; chưa thể xác nhận mẫu." : error.Message, true, "Error",
                Resolution: "Cần xử lý thông tin bắt buộc này trước khi xác nhận mẫu."));
        var locatedIssues = result.RecognitionIssues.Concat(result.Validation.Errors.Where(e => e.Source is not null).Select(e => e.Source!)).ToArray();
        items.AddRange(locatedIssues.Select(issue => new TemplateRecognitionItem(
            issue.Code.Contains("data_unavailable", StringComparison.Ordinal) ? "DataUnavailable" : issue.Code == "placeholder_semantic_mismatch" ? "SemanticMismatch" : "Ambiguous",
            issue.Field is { } field ? ContractPlaceholderAliases.Presentation(field)?.Label ?? field :
                issue.OriginalText?.Split(':', '：')[0].Trim() is { Length: > 0 } label ? label : "Thông tin cần xác định",
            issue.Blocking ? "Cần kiểm tra" : "Cảnh báo",
            Location(issue), issue.Message, issue.Blocking, issue.Severity, issue.OriginalText,
            issue.Blocking ? "BHOME cần nguồn dữ liệu đúng cho thông tin này trước khi dùng mẫu; không thay bằng thông tin khác." :
                "Có thể xác nhận mẫu. Kiểm tra phần ghi 'Chưa cung cấp' trong bản xem trước; BHOME không tự suy đoán diện tích.")));
        var warnings = items.Where(item => item.Severity == "Warning").Select(item => item.Name).ToHashSet();
        return items.Where(item => item.State != "Detected" || !warnings.Contains(item.Name)).Distinct().Select(item =>
        {
            if (!item.Blocking && item.Severity != "Warning") return item;
            var key = ContractPlaceholderCatalog.All.FirstOrDefault(f => ContractPlaceholderAliases.Presentation(f.Key)?.Label == item.Name)?.Key;
            var sourceIssue = locatedIssues.FirstOrDefault(i => i.OriginalText == item.OriginalText && i.Order is not null &&
                ContractPlaceholderAliases.Presentation(i.Field ?? "")?.Label == item.Name);
            var code = sourceIssue?.Code ?? (item.Name.Contains("Chữ ký", StringComparison.OrdinalIgnoreCase) ? "signature_role_ambiguous" : item.State == "UnsupportedStructure" ? "docx_structure_unsupported" : "placeholder_required");
            var correction = ContractTemplateGuidance.For(code, key, item.OriginalText is not null);
            return item with
            {
                Location = item.Location.Contains("word/", StringComparison.Ordinal) ? "Nội dung hợp đồng" : item.Location,
                Resolution = correction.Instruction,
                Correction = correction
            };
        }).ToArray();
    }

    private static string Location(RecognitionIssue issue)
    {
        var section = string.IsNullOrWhiteSpace(issue.Section) || issue.Section is "None" or "Owner" or "Tenant" ? "Nội dung hợp đồng" : issue.Section;
        return issue.Table is { } table ? $"{section} · Bảng {table + 1}, hàng {issue.Row + 1}, cột {issue.Column + 1}" :
            issue.Order is { } order ? $"{section} · đoạn văn {order + 1}" : section;
    }
}
