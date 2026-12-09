using BHome.Application.Contracts;
using System.Text.RegularExpressions;
using System.Xml.Linq;
using BHome.Domain.TenantContracts;

namespace BHome.Infrastructure.Contracts.TemplateEngine;

// Uses the recognizer's label selection and party contexts. Checks only an immediate
// labelled value (or the supported adjacent table cell), never arbitrary prose.
internal static class DocxSemanticCompatibility
{
    internal static IReadOnlyList<TemplateError> Validate(XDocument document, ContractKind kind, string part)
    {
        var errors = new List<TemplateError>();
        var w = DocxTemplateValidator.W;
        var contexts = DocxTemplateRecognitionEngine.SemanticContexts(document);
        var paragraphs = document.Descendants(w + "p").ToArray();
        foreach (var paragraph in paragraphs)
        {
            var logical = new LogicalDocxParagraph(paragraph);
            ContextualDocxFields.Find(logical, kind, contexts[paragraph], out _, out var labels);
            foreach (var label in labels) Check(paragraph, label.Key, label.End, label.ValueEnd);

            // Same simple label-cell/value-cell relationship supported by recognition.
            // Merged cells and compound/multiline label cells have no safe association.
            if (labels.Count != 1 || logical.Text[labels[0].End..].Trim().Trim(':', '：').Length != 0 ||
                logical.Text[..labels[0].Start].Trim().Length != 0) continue;
            var cell = paragraph.Parent;
            if (cell?.Name != w + "tc" || cell.Elements(w + "p").Count() != 1 || cell.Elements(w + "tbl").Any()) continue;
            var cells = cell.Parent!.Elements(w + "tc").ToArray(); var column = Array.IndexOf(cells, cell);
            if (column + 1 >= cells.Length) continue;
            var next = cells[column + 1];
            if (new[] { cell, next }.Any(c => c.Element(w + "tcPr")?.Element(w + "vMerge") is not null ||
                (int?)c.Element(w + "tcPr")?.Element(w + "gridSpan")?.Attribute(w + "val") > 1)) continue;
            var values = next.Elements(w + "p").ToArray();
            if (values.Length == 1) Check(values[0], labels[0].Key, 0, DocxTemplateValidator.Text(values[0]).Length);
        }
        return errors.Distinct().ToArray();

        void Check(XElement paragraph, string expected, int start, int end)
        {
            var text = DocxTemplateValidator.Text(paragraph);
            var tokens = DocxTemplateValidator.Token.Matches(text[start..end]).Cast<Match>().ToArray();
            var previous = start;
            foreach (var token in tokens)
            {
                var offset = start + token.Index;
                var actual = ContractPlaceholderAliases.Resolve(token.Groups[1].Value);
                var gap = LogicalDocxParagraph.Fold(text[previous..offset]);
                // Date phrases may contain literal ngày/tháng/năm between components.
                if (ContractPlaceholderCatalog.Find(expected)?.Type == PlaceholderType.Date)
                {
                    gap = Regex.Replace(gap, @"\b(?:ngay|thang|nam)\b", "", RegexOptions.CultureInvariant, TimeSpan.FromSeconds(1));
                    if (actual?.Key.EndsWith(".YearAfter20", StringComparison.Ordinal) == true && gap.EndsWith("20", StringComparison.Ordinal))
                        gap = gap[..^2];
                }
                if (!gap.All(c => char.IsWhiteSpace(c) || c is ':' or '：' or '/' or '-' or '–' or '—' or ',' or '.')) break;
                previous = offset + token.Length;
                if (actual is null || actual.Type == PlaceholderType.Signature) continue;
                var field = ContractPlaceholderCatalog.Find(expected)!;
                var compatible = expected == actual.Key || expected == ContractPlaceholderCatalog.BaseKey(actual.Key) ||
                    // Existing approved signing-place policy uses this same Location address;
                    // the shipped Main standard intentionally uses Location.Address here.
                    expected == "Document.SigningPlace" && actual.Key == "Location.Address";
                if (compatible && field.Kinds.Contains(kind)) continue;
                var supported = field.Kinds.Contains(kind);
                var label = ContractPlaceholderAliases.Presentation(expected)?.Label ?? "Thông tin hợp đồng";
                var used = ContractPlaceholderAliases.Presentation(actual.Key)?.Label ?? "thông tin khác";
                var code = supported ? "placeholder_semantic_mismatch" : "recognition_data_unavailable";
                var message = supported
                    ? $"{label}: mẫu đang sử dụng {used} tại vị trí yêu cầu thông tin khác. Hãy chỉnh lại đúng thông tin; BHOME không tự thay nội dung."
                    : $"{label}: loại hợp đồng này chưa hỗ trợ tự động điền thông tin này. Không sử dụng {used} để thay thế; hãy chỉnh mục này hoặc dùng mẫu phù hợp.";
                var table = paragraph.Ancestors(w + "tbl").FirstOrDefault(); var row = paragraph.Ancestors(w + "tr").FirstOrDefault(); var cell = paragraph.Ancestors(w + "tc").FirstOrDefault();
                var source = new RecognitionIssue(code, message, part, Array.IndexOf(paragraphs, paragraph), expected,
                    OriginalText: text, Start: offset, End: previous,
                    Table: table is null ? null : document.Descendants(w + "tbl").ToList().IndexOf(table),
                    Row: row is null || table is null ? null : table.Elements(w + "tr").ToList().IndexOf(row),
                    Column: cell is null || row is null ? null : row.Elements(w + "tc").ToList().IndexOf(cell),
                    Section: contexts[paragraph], Reason: "SemanticCompatibility");
                errors.Add(new(code, message, expected, part, source));
            }
        }
    }
}
