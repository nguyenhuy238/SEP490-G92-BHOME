using System.IO.Compression;
using System.Text.RegularExpressions;
using BHome.Application.Contracts;
using BHome.Domain.TenantContracts;

namespace BHome.Infrastructure.Contracts.TemplateEngine;

internal static class TemplateChecklistBuilder
{
    internal static TemplateChecklist Build(byte[] original, DocxRecognitionResult result, ContractKind kind, string fileName, string status,
        bool previewReady = false)
    {
        var fileError = result.Validation.Errors.FirstOrDefault(e => e.Code.StartsWith("docx_", StringComparison.Ordinal));
        string text;
        try { text = DocumentRecognitionPolicy.Text(result.NormalizedDocx); }
        catch { text = ""; }
        if (!result.IsValid && text.Split('\n').Any(line => LogicalDocxParagraph.Fold(line).Trim() is "hop dong thue nha" or "hop dong thue nha nguyen can" or "hop dong thue can ho"))
        {
            // Explanation only for an already-rejected document; no new acceptance
            // rule or inferred Room/apartment mapping is introduced here.
            var guidance = ContractTemplateGuidance.For("contract_template_scope_unsupported", null);
            return new(fileName, kind.ToString(), status, false, false, 0, 0, 1, 0, [],
                [new("UnsupportedScope", "Loại hợp đồng", "Thông tin bổ sung", "Tiêu đề hợp đồng", guidance.Reason, true, "Error",
                    OriginalText: text.Split('\n').First(line => LogicalDocxParagraph.Fold(line).Trim() is "hop dong thue nha" or "hop dong thue nha nguyen can" or "hop dong thue can ho"), Resolution: guidance.Instruction, Correction: guidance)]);
        }
        // Empty Word packages are not a useful list of dozens of missing fields.
        if (fileError is not null || string.IsNullOrWhiteSpace(text))
        {
            var guidance = ContractTemplateGuidance.For(fileError?.Code ?? "docx_file_empty", null);
            var issue = new TemplateRecognitionItem("UnsupportedStructure", "File hợp đồng", "Thông tin bổ sung", "", guidance.Reason, true, "Error", Resolution: guidance.Instruction, Correction: guidance);
            return new(fileName, kind.ToString(), status, false, false, 0, 0, 1, 0, [], [issue]);
        }
        var reports = TemplateRecognitionReport.Build(result, kind);
        var fields = new List<TemplateChecklistField>();
        var claimed = new HashSet<TemplateRecognitionItem>();
        foreach (var field in ContractPlaceholderCatalog.All.Where(f => f.Kinds.Contains(kind)))
        {
            var label = ContractPlaceholderAliases.Presentation(field.Key)!.Label;
            var detected = ContractPlaceholderCatalog.Covers(result.RecognizedFields.Select(r => ContractPlaceholderCatalog.BaseKey(r.CanonicalKey)), field.Key);
            var errors = result.Validation.Errors.Where(e => e.Placeholder is { } key && ContractPlaceholderCatalog.BaseKey(key) == field.Key).ToArray();
            var related = reports.Where(r => r.Name == label && (r.Blocking || r.Severity is "Warning" or "Information")).ToList();
            var required = field.RequiredInTemplate && field.Key is not ("Contract.Id" or "Location.Name");
            var isStatic = required && !DocumentRecognitionPolicy.IsRequired(field, text);
            var fixedRoom = field.Key == "Room.Number" && DocumentRecognitionPolicy.FixedRoom(text) is not null;
            var present = false;
            if (errors.Any(e => e.Code == "placeholder_required"))
            {
                // Only quote a matching source label when its party is explicit.
                // Never invent a paragraph for a wholly absent field.
                var quote = FindRelatedParagraph(original, field.Key);
                present = quote is not null;
                var correction = ContractTemplateGuidance.For("placeholder_required", field.Key, present);
                related = [new(present ? "Unrecognized" : "RequiredMissing", label, ContractTemplateGuidance.Group(field.Key), quote?.Location ?? "", correction.Reason, true, "Error", quote?.Text, correction.Instruction, correction)];
            }
            foreach (var item in reports.Where(r => r.Name == label && (r.Blocking || r.Severity is "Warning" or "Information"))) claimed.Add(item);
            var blocking = related.Any(i => i.Blocking) || errors.Length > 0;
            var valid = !blocking && (detected || isStatic || fixedRoom);
            var state = blocking ? errors.Any(e => e.Code == "placeholder_required") ? present ? "Unrecognized" : "MissingRequired" : "Unrecognized" : related.Any(i => i.Severity == "Warning") ? "Warning" :
                isStatic || fixedRoom ? "StaticContent" : detected ? "TemplateValidated" : field.Key is "Contract.Id" or "Location.Name" ? "PolicyExempt" : "OptionalMissing";
            var code = result.RecognitionIssues.FirstOrDefault(i => i.Field == field.Key)?.Code ?? errors.FirstOrDefault()?.Code ?? "placeholder_required";
            var guidance = ContractTemplateGuidance.For(code, field.Key, present);
            if (!blocking && !related.Any(i => i.Severity == "Warning")) guidance = new("PendingDataCheck", "Vùng dữ liệu đã qua kiểm tra mẫu; dữ liệu hợp đồng cụ thể chưa được kiểm tra ở bước này.",
                "BHOME sẽ đối chiếu dữ liệu và đơn vị khi tạo hợp đồng; nội dung cố định được giữ nguyên và phải tương thích backend.", null, "Binding");
            fields.Add(new(field.Key, label, ContractTemplateGuidance.Group(field.Key), state, required, detected, valid, field.RequiresData(kind), field.Type == PlaceholderType.List, related, guidance));
        }
        var documentIssues = reports.Where(i => (i.Blocking || i.Severity is "Warning" or "Information") && !claimed.Contains(i)).ToArray();
        var errorCount = fields.Count(f => f.Issues.Any(i => i.Blocking)) + documentIssues.Count(i => i.Blocking);
        var warningCount = fields.Count(f => f.Issues.Any(i => i.Severity == "Warning")) + documentIssues.Count(i => i.Severity == "Warning");
        var canPreview = status is "Validated" or "Confirmed" or "Archived" && result.IsValid;
        return new(fileName, kind.ToString(), status, canPreview, status == "Validated" && result.IsValid && previewReady,
            fields.Count(f => f.Required && f.TemplateValidated), fields.Count(f => f.Required), errorCount, warningCount, fields, documentIssues);
    }

    private sealed record Quote(string Text, string Location);
    private static Quote? FindRelatedParagraph(byte[] original, string key)
    {
        try
        {
            using var zip = new ZipArchive(new MemoryStream(original));
            var paragraphs = DocxTemplateValidator.Read(zip.GetEntry("word/document.xml")!).Descendants(DocxTemplateValidator.W + "p").ToArray();
            var presentation = ContractPlaceholderAliases.Presentation(key)!;
            var party = key.StartsWith("Owner.") ? "Owner" : key.StartsWith("Tenant.") ? "Tenant" : null;
            var aliases = new[] { presentation.Label }.Concat(presentation.Aliases)
                .Concat(party is null ? [] : new[] { ContractTemplateGuidance.Example(key).Split(':')[0] }).Select(LogicalDocxParagraph.Fold).ToArray();
            string? activeParty = null;
            for (var index = 0; index < paragraphs.Length; index++)
            {
                var raw = DocxTemplateValidator.Text(paragraphs[index]); var folded = LogicalDocxParagraph.Fold(raw).Trim();
                if (Regex.IsMatch(folded, @"^(?:ben cho thue|chu nha)(?:\s*\(ben [ab]\))?\s*:?$", RegexOptions.CultureInvariant, TimeSpan.FromSeconds(1))) activeParty = "Owner";
                else if (Regex.IsMatch(folded, @"^(?:ben thue|nguoi thue|khach thue)(?:\s*\(ben [ab]\))?\s*:?$", RegexOptions.CultureInvariant, TimeSpan.FromSeconds(1))) activeParty = "Tenant";
                else if (folded.StartsWith("dieu ", StringComparison.Ordinal)) activeParty = null;
                if (party is not null && activeParty != party) continue;
                if (aliases.Any(a => Regex.IsMatch(folded, "^" + Regex.Escape(a) + @"(?:\s|[:：]|$)", RegexOptions.CultureInvariant, TimeSpan.FromSeconds(1))))
                    return new(raw, $"Đoạn văn {index + 1}");
            }
        }
        catch (Exception error) when (error is InvalidDataException or System.Xml.XmlException or IOException) { }
        return null;
    }
}
