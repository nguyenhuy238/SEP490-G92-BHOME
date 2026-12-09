using System.Text.RegularExpressions;
using BHome.Application.Contracts;
using BHome.Domain.TenantContracts;

namespace BHome.Infrastructure.Contracts.TemplateEngine;

internal sealed record DetectedFieldSpan(string Key, string Role, int Start, int End, string RegionType, string Format, string Rule, string Confidence);
internal sealed record DetectedLabelSpan(string Key, int Start, int End, int ValueEnd);

// Labels are matched at word boundaries; the value is bounded by the next label, never the paragraph.
internal static class ContextualDocxFields
{
    private const string Blank = @"(?:[._]{2,}|\u2026+)";
    private static readonly Regex DateParts = Rx(@"(?<day>[.\u2026_]+)\s*(?:/|thang)\s*(?<month>[.\u2026_]+)\s*(?:/|nam)\s*(?<prefix>20)?(?<year>[.\u2026_]+)");
    private static Regex Rx(string pattern) => new(pattern, RegexOptions.CultureInvariant, TimeSpan.FromSeconds(1));
    private sealed record Label(string Pattern, string Key, bool Party = false, bool IdentityOnly = false);
    private static readonly Label[] Generic =
    [
        new(@"ho\s+va\s+ten|ho\s+ten|ong\s*/\s*ba|ong|ba", "FullName", true),
        new(@"ngay\s+sinh|sinh\s+ngay", "DateOfBirth", true),
        new(@"nam\s+sinh", "BirthYear", true),
        new(@"(?:so\s+)?(?:cccd|cmnd|can\s+cuoc\s+cong\s+dan)(?:\s+so)?|so\s+dinh\s+danh\s+ca\s+nhan", "CitizenNumber", true),
        new(@"(?:ngay\s+cap|cap\s+ngay)(?:\s+(?:cccd|cmnd))?", "IdentityIssueDate", true),
        new(@"(?:noi\s+cap|cap\s+tai)(?:\s+(?:cccd|cmnd))?|tai", "IdentityIssuePlace", true, true),
        new(@"noi\s+dang\s+ky\s+hk(?:\s+thuong\s+tru)?|noi\s+dang\s+ky\s+ho\s+khau|hktt|ho\s+khau\s+thuong\s+tru|dia\s+chi\s+thuong\s+tru|dia\s+chi", "Address", true),
        new(@"so\s+dien\s+thoai|dien\s+thoai|sdt", "Phone", true),
        new(@"(?:so\s+phong|phong\s+so|phong\s+thue)", "Room.Number"),
        new(@"hom\s+nay(?:\s*,\s*|\s+)ngay|ngay\s+lap\s+hop\s+dong", "Document.Date"),
        new(@"ke\s+tu\s+ngay|bat\s+dau\s+tu\s+ngay|co\s+hieu\s+luc\s+tu\s+ngay|tu\s+ngay", "Contract.StartDate"),
        new(@"den\s+(?:het\s+)?ngay|het\s+han\s+ngay|ket\s+thuc\s+vao\s+ngay", "Contract.EndDate"),
        new(@"tien\s+dat\s+coc|so\s+tien\s+dat\s+coc|tien\s+coc", "Contract.SecurityDeposit"),
        new(@"dia\s+chi\s+phong\s+tro|dia\s+chi\s+nha\s+tro|dia\s+chi\s+phong\s+thue", "Location.Address"),
        new(@"gia\s+thue|tien\s+thue|gia\s+phong|tien\s+phong", "Contract.MonthlyRent"),
        new(@"hinh\s+thuc\s+thanh\s+toan|dieu\s+kien\s+thanh\s+toan", "Contract.PaymentTerms"),
        new(@"tien\s+dien|don\s+gia\s+dien", "Utilities.ElectricityRate"),
        new(@"tien\s+nuoc|don\s+gia\s+nuoc", "Utilities.WaterRate")
    ];

    internal static bool IsPartyField(string text) => Generic.Where(l => l.Party)
        .Any(l => Rx(@"^\s*(?:" + l.Pattern + @")(?![\p{L}\p{N}])").IsMatch(LogicalDocxParagraph.Fold(text)));

    internal static IReadOnlyList<DetectedFieldSpan> Find(LogicalDocxParagraph paragraph, ContractKind kind, string role,
        out IReadOnlyList<RecognitionIssue> issues)
        => Find(paragraph, kind, role, out issues, out _);

    internal static IReadOnlyList<DetectedFieldSpan> Find(LogicalDocxParagraph paragraph, ContractKind kind, string role,
        out IReadOnlyList<RecognitionIssue> issues, out IReadOnlyList<DetectedLabelSpan> semanticLabels)
    {
        var (text, starts, ends) = paragraph.MatchingText();
        var candidates = new List<(int Start, int End, string Key, string Rule)>(); var errors = new List<RecognitionIssue>();
        var tokenRanges = DocxTemplateValidator.Token.Matches(text).Cast<Match>().ToArray();
        void Add(string pattern, string key, string rule)
        {
            foreach (Match match in Rx(@"(?<![\p{L}\p{N}])(?:" + pattern + @")(?![\p{L}\p{N}])").Matches(text))
            {
                if (tokenRanges.Any(t => t.Index < match.Index + match.Length && t.Index + t.Length > match.Index)) continue;
                candidates.Add((match.Index, match.Index + match.Length, key, rule));
            }
        }
        // Full semantic aliases take precedence over shorter generic labels at the same position.
        // Keep semantically specific labels even when this kind has no adapter.
        // Filtering here used to expose the shorter CCCD alias inside "Nơi cấp CCCD".
        foreach (var field in ContractPlaceholderCatalog.All.Where(f => f.Type != PlaceholderType.Signature))
        {
            var p = ContractPlaceholderAliases.Presentation(field.Key)!;
            foreach (var label in new[] { p.Label }.Concat(p.Aliases))
            {
                var key = kind == ContractKind.Main && field.Key.EndsWith(".BirthYear", StringComparison.Ordinal)
                    ? field.Key.Replace(".BirthYear", ".DateOfBirth.Year", StringComparison.Ordinal) : field.Key;
                Add(Regex.Escape(LogicalDocxParagraph.Fold(label)).Replace(@"\ ", @"\s+", StringComparison.Ordinal), key, "Nhãn đầy đủ");
            }
        }
        var identity = Rx(@"\b(?:cccd|cmnd|can cuoc|dinh danh|ngay cap|cap ngay)\b").IsMatch(text);
        foreach (var label in Generic)
        {
            if (label.Party && (!label.IdentityOnly || identity))
                foreach (var party in new[] { ("Owner", @"chu\s+nha|ben\s+cho\s+thue|nguoi\s+cho\s+thue"), ("Tenant", @"nguoi\s+thue|ben\s+thue|khach\s+thue") })
                {
                    var explicitKey = party.Item1 + "." + label.Key;
                    if (kind == ContractKind.Main && label.Key == "BirthYear") explicitKey = party.Item1 + ".DateOfBirth.Year";
                    if (ContractPlaceholderCatalog.Find(explicitKey) is not null)
                        Add(@"(?:" + label.Pattern + @")(?:\s+cua)?\s+(?:" + party.Item2 + @")", explicitKey, "Nhãn định danh + vai trò đầy đủ");
                }
            if (label.Party && role == "None") continue;
            if (label.IdentityOnly && !identity) continue;
            var key = label.Party ? role + "." + label.Key : label.Key;
            if (key == "Contract.SecurityDeposit" && kind == ContractKind.Holding) key = "Holding.DepositAmount";
            if (key.EndsWith(".BirthYear", StringComparison.Ordinal) && kind == ContractKind.Main) key = role + ".DateOfBirth.Year";
            if (ContractPlaceholderCatalog.Find(key) is null) continue;
            Add(label.Pattern, key, label.Party ? "Nhãn + ngữ cảnh bên hợp đồng" : "Nhãn nghiệp vụ");
        }
        // 'tại địa chỉ' in a rental sentence identifies premises, not signing venue or permanent address.
        if (Rx(@"\b(?:thue|cho thue)\b.*\b(?:phong|nha)\b.*\b(?:tai\s+)?dia\s+chi\s*:").IsMatch(text))
            Add(@"(?:tai\s+)?dia\s+chi", "Location.Address", "Địa chỉ trong câu mô tả tài sản thuê");
        if (Rx(@"\bhom\s+nay\s+ngay\b").IsMatch(text))
            Add(@"tai\s+dia\s+chi|tai(?=\s*:)", "Document.SigningPlace", "Địa điểm lập hợp đồng, theo chính sách địa chỉ Location");
        var labels = candidates.OrderBy(c => c.Start).ThenByDescending(c => c.End - c.Start).ToArray();
        var selected = new List<(int Start, int End, string Key, string Rule)>();
        foreach (var label in labels)
        {
            if (selected.Any(c => c.Start < label.End && c.End > label.Start)) continue;
            selected.Add(label);
        }
        var spans = new List<DetectedFieldSpan>();
        semanticLabels = selected.Select((label, index) => new DetectedLabelSpan(label.Key, starts[label.Start], ends[label.End - 1],
            index + 1 < selected.Count ? starts[selected[index + 1].Start] : paragraph.Text.Length)).ToArray();
        for (var i = 0; i < selected.Count; i++)
        {
            var label = selected[i]; var limit = i + 1 < selected.Count ? selected[i + 1].Start : text.Length;
            var valueStart = label.End;
            while (valueStart < limit && (char.IsWhiteSpace(text[valueStart]) || text[valueStart] is ':' or '：' or '-')) valueStart++;
            var field = ContractPlaceholderCatalog.Find(label.Key)!;
            var rawStart = ends[label.End - 1]; var rawEnd = limit < starts.Length ? starts[limit] : paragraph.Text.Length;
            if (!field.Kinds.Contains(kind))
            {
                var tail = valueStart < limit ? text[valueStart..limit] : "";
                if (Rx("^" + Blank).IsMatch(tail) || rawEnd > rawStart &&
                    (paragraph.IsUnderlinedBlank(rawStart, rawEnd) || paragraph.Text[rawStart..rawEnd].Contains('\t')))
                    errors.Add(new("recognition_data_unavailable", "Nhãn được nhận diện nhưng loại hợp đồng này chưa có nguồn dữ liệu tương thích; không điền bằng thông tin khác.",
                        Field: field.Key, OriginalText: paragraph.Text, Start: starts[label.Start], End: rawEnd, Section: role, Reason: "UnsupportedContractKindSource"));
                continue;
            }
            while (rawStart < rawEnd && paragraph.Text[rawStart] is ':' or '：') rawStart++;
            // A tab blank followed by a known monetary unit is bounded as safely
            // as dotted blanks. Preserve the tab, unit and adjacent field text.
            var unit = label.Key switch
            {
                "Contract.MonthlyRent" => @"(?:dong|d|vnd)\s*/\s*thang",
                "Contract.SecurityDeposit" or "Holding.DepositAmount" => @"(?:dong|d|vnd)",
                "Utilities.ElectricityRate" => @"(?:dong|d|vnd)\s*/\s*kwh",
                "Utilities.WaterRate" => @"(?:dong|d|vnd)\s*/\s*m[³3]",
                _ => null
            };
            if (unit is not null && rawEnd > rawStart)
            {
                var tail = paragraph.Text[rawStart..rawEnd];
                var bounded = Rx(@"^(?<blank>\s+)(?:" + unit + @")\s*[,;]?\s*$").Match(LogicalDocxParagraph.Fold(tail));
                if (bounded.Success && tail[..bounded.Groups["blank"].Length].Contains('\t') && !tail.Contains('\n'))
                {
                    spans.Add(new(label.Key, role, rawStart, rawStart + bounded.Groups["blank"].Length, "TabWithUnit", field.Formatter, label.Rule, "Exact"));
                    continue;
                }
            }
            if (rawEnd > rawStart && paragraph.IsUnderlinedBlank(rawStart, rawEnd))
            {
                spans.Add(new(label.Key, role, rawStart, rawEnd, "UnderlinedSpace", field.Formatter, label.Rule, "Exact"));
                continue;
            }
            // Plain spaces are a safe blank only when bounded by two recognized labels.
            if (rawEnd - rawStart >= 2 && paragraph.Text[rawStart..rawEnd].All(char.IsWhiteSpace) &&
                (i + 1 < selected.Count || paragraph.Text[rawStart..rawEnd].Contains('\t')))
            {
                spans.Add(new(label.Key, role, rawStart, rawEnd, "BoundedWhitespace", field.Formatter, label.Rule, "Exact"));
                continue;
            }
            if (valueStart >= limit) continue;
            var value = text[valueStart..limit];
            var date = DateParts.Match(value);
            if (field.Type == PlaceholderType.Date && date.Success && date.Index == 0 && ContractPlaceholderCatalog.BaseKey(label.Key) == label.Key)
            {
                foreach (var component in new[] { ("day", "Day"), ("month", "Month"), ("year", date.Groups["prefix"].Success ? "YearAfter20" : "Year") })
                {
                    var group = date.Groups[component.Item1]; AddSpan(label.Key + "." + component.Item2, valueStart + group.Index, group.Length, "DateComponent", label.Rule);
                }
                continue;
            }
            var blank = Rx("^" + Blank).Match(value);
            if (blank.Success) { AddSpan(label.Key, valueStart, blank.Length, "Blank", label.Rule); continue; }
        }
        issues = errors;
        return spans;

        void AddSpan(string key, int start, int length, string region, string rule)
        {
            if (length <= 0) return;
            spans.Add(new(key, role, starts[start], ends[start + length - 1], region, ContractPlaceholderCatalog.Find(key)!.Formatter, rule, "Exact"));
        }
    }
}
