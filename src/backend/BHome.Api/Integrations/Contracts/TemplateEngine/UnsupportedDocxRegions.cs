using System.Text.RegularExpressions;
using System.Xml.Linq;
using BHome.Domain.TenantContracts;

namespace BHome.Infrastructure.Contracts.TemplateEngine;

// Explicit labelled requests only. Static clauses mentioning these concepts are not requests.
internal static class UnsupportedDocxRegions
{
    // Only complete labelled requests qualify; leaders followed by a page number do not.
    private static readonly Regex StructuredBlank = new(@"^\s*(?<label>[\p{L}][^:：;\r\n.…_]{0,99}?)\s+(?<blank>[.\u2026_]{2,})\s*$", RegexOptions.CultureInvariant, TimeSpan.FromSeconds(1));
    private static readonly Regex LabelledBlank = new(@"(?<label>[^:：;\r\n]{1,100})[:：]\s*(?<blank>[.\u2026_]{2,}|\t+)", RegexOptions.CultureInvariant, TimeSpan.FromSeconds(1));
    internal static IEnumerable<RecognitionIssue> Remaining(string normalized, string original)
    {
        foreach (Match match in LabelledBlank.Matches(original))
        {
            var label = match.Groups["label"].Value;
            if (!Regex.IsMatch(normalized, Regex.Escape(label) + @"[:：]\s*(?:[.\u2026_]{2,}|\t+)", RegexOptions.CultureInvariant, TimeSpan.FromSeconds(1))) continue;
            yield return new("recognition_ambiguous", "Vùng điền có nhãn chưa được xác định an toàn; không tự suy đoán dữ liệu.",
                OriginalText: original, Start: match.Index, End: match.Index + match.Length, Reason: "UnresolvedLabelledBlank");
        }
    }
    internal static IReadOnlyList<RecognitionIssue> Find(XElement paragraph, string text, ContractKind kind, string role)
    {
        var result = new List<RecognitionIssue>();
        foreach (Match match in LabelledBlank.Matches(text).Cast<Match>().Concat(StructuredBlank.Matches(text).Cast<Match>()))
        {
            var label = LogicalDocxParagraph.Fold(match.Groups["label"].Value);
            var unavailable = Regex.IsMatch(label,
                @"\b(?:nguoi\s+(?:bao\s+lanh|duoc\s+uy\s+quyen|dai\s+dien)|ma\s+the\s+cu\s+dan|dien\s+tich\s+ban\s+cong|(?:ngay|thoi\s+diem)\s+(?:ban\s+giao|giao\s+coc|ky)|ngay\s+(?:thuc\s+te\s+thanh\s+toan|da\s+thanh\s+toan|giao\s+dich)|(?:thoi\s+han|han)\s+thanh\s+toan(?!\s+dinh\s+ky)|internet|phi\s+rac|gui\s+xe)\b",
                RegexOptions.CultureInvariant, TimeSpan.FromSeconds(1));
            if (kind == ContractKind.Holding && Regex.IsMatch(label, @"\bngay\s+thanh\s+toan\b", RegexOptions.CultureInvariant, TimeSpan.FromSeconds(1))) unavailable = true;
            if (Regex.IsMatch(label, @"\b(?:ngay\s+thanh\s+toan\s+thuc\s+te|thoi\s+diem\s+thanh\s+toan)\b", RegexOptions.CultureInvariant, TimeSpan.FromSeconds(1))) unavailable = true;
            if (Regex.IsMatch(label, @"^\s*nguoi\s+thuc\s+hien\s+ban\s+giao\s*$", RegexOptions.CultureInvariant, TimeSpan.FromSeconds(1))) unavailable = true;
            if (!unavailable && kind == ContractKind.Main && Regex.IsMatch(label, @"^\s*dien\s+tich(?:\s+phong(?:\s+thue)?|\s+su\s+dung)?(?:\s*\(m[²2]\))?\s*$", RegexOptions.CultureInvariant, TimeSpan.FromSeconds(1)))
            {
                result.Add(new("recognition_optional_data_unavailable", "Diện tích chưa có trong dữ liệu đã chốt của hợp đồng. Khi xuất hợp đồng, BHOME ghi 'Chưa cung cấp', không dùng diện tích từ tin đăng hoặc mặc định bằng 0.",
                    Field: "Room.Area", Severity: "Warning", Blocking: false, OriginalText: text,
                    Start: match.Index, End: match.Index + match.Length, Reason: "OptionalAreaNotSnapshotted"));
                continue;
            }
            if (kind == ContractKind.Holding && Regex.IsMatch(label, @"\b(?:ngay\s+sinh|sinh\s+ngay|ngay\s+bat\s+dau\s+giu\s+cho)\b", RegexOptions.CultureInvariant, TimeSpan.FromSeconds(1))) unavailable = true;
            if (kind == ContractKind.Holding && role == "Tenant" && Regex.IsMatch(label, @"\bnoi\s+cap\b", RegexOptions.CultureInvariant, TimeSpan.FromSeconds(1))) unavailable = true;
            if (kind == ContractKind.Holding && Regex.IsMatch(label, @"\bnoi\s+cap\b.*\b(?:nguoi|ben|khach)\s+thue\b", RegexOptions.CultureInvariant, TimeSpan.FromSeconds(1))) unavailable = true;
            if (!unavailable) continue;
            var originalLabel = match.Groups["label"].Value.Trim();
            var reason = Regex.IsMatch(label, @"\b(?:ngay|thoi\s+diem|thoi\s+han|han)\b", RegexOptions.CultureInvariant, TimeSpan.FromSeconds(1))
                ? $"Chưa có dữ liệu đã chốt cho “{originalLabel}”. Thông tin này khác ngày đến hạn định kỳ; BHOME không thay bằng ngày ký, kích hoạt hoặc ngày trả tiền."
                : $"Chưa có nguồn dữ liệu riêng cho “{originalLabel}”. BHOME không lấy thông tin của chủ nhà, người thuê hoặc một trường khác để thay thế.";
            result.Add(new("recognition_data_unavailable", reason,
                Field: match.Groups["label"].Value.Trim(), OriginalText: text, Start: match.Index, End: match.Index + match.Length, Section: role == "None" ? null : role, Reason: "UnsupportedSource"));
        }
        return result;
    }
}
