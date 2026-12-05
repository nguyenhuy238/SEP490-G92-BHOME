using System.IO.Compression;
using System.Text.RegularExpressions;
using System.Xml.Linq;
using BHome.Domain.TenantContracts;

namespace BHome.Infrastructure.Contracts.TemplateEngine;

internal sealed record ProcessedDocx(byte[] Bytes, IReadOnlyList<string> Placeholders);
internal sealed class DocxPlaceholderProcessor
{
    internal const string OwnerMarker = "BHOMEANCHOROWNER";
    internal const string TenantMarker = "BHOMEANCHORTENANT";
    public ProcessedDocx Process(byte[] template, ContractKind kind, IReadOnlyDictionary<string, object?> values)
    {
        var validation = new DocxTemplateValidator().Validate(template, kind);
        if (!validation.IsValid) throw new TemplateEngineException(validation.Errors);
        var errors = new List<TemplateError>(); var formatted = new Dictionary<string, string>(StringComparer.Ordinal);
        using (var source = new ZipArchive(new MemoryStream(template)))
        {
            var document = DocxTemplateValidator.Read(source.GetEntry("word/document.xml")!);
            var declaredWaterUnit = (string?)document.Root?.Attribute(DocumentRecognitionPolicy.Namespace + "waterUnit");
            if (declaredWaterUnit is not null && (!values.TryGetValue("Utilities.WaterUnit", out var unit) || unit as string != declaredWaterUnit))
            {
                var configuredWaterUnit = unit as string;
                var code = (declaredWaterUnit, configuredWaterUnit) switch
                {
                    ("person", "metered") => "water_unit_person_vs_metered",
                    ("metered", "person") => "water_unit_metered_vs_person",
                    _ => declaredWaterUnit switch
                    {
                        "person" => "water_unit_person_conflict",
                        "room" => "water_unit_room_conflict",
                        "metered" => "water_unit_metered_conflict",
                        "fixed" => "water_unit_fixed_conflict",
                        _ => "water_unit_ambiguous"
                    }
                };
                var label = declaredWaterUnit switch
                {
                    "person" => "theo người",
                    "room" => "theo phòng",
                    "metered" => "theo đồng hồ/chỉ số",
                    "fixed" => "mức cố định",
                    _ => "nhiều đơn vị khác nhau"
                };
                errors.Add(new(code, $"Mẫu ghi tiền nước {label}, không khớp phương thức tính nước của hợp đồng. Hệ thống không tự quy đổi; hãy dùng mẫu có đơn vị khớp cấu hình đã được Owner xác nhận.", "Utilities.WaterRate"));
            }
            if (DocumentRecognitionPolicy.Applies(DocxTemplateValidator.Read(source.GetEntry("word/document.xml")!)))
                errors.AddRange(StaticContractFacts.Check(DocumentRecognitionPolicy.Text(template), values));
        }
        foreach (var key in values.Keys)
            if (ContractPlaceholderCatalog.Find(key) is not { } field || !field.Kinds.Contains(kind) || field.Type == PlaceholderType.Signature)
                errors.Add(new("data_key_unsupported", "Dữ liệu chứa key không phù hợp hoặc anchor dành riêng.", key));
        foreach (var field in ContractPlaceholderCatalog.All.Where(x => x.Kinds.Contains(kind) && x.Type == PlaceholderType.List))
        {
            if (values.TryGetValue(field.Key, out var supplied) && supplied is not null && supplied is not IReadOnlyList<string>)
                errors.Add(new("placeholder_data_type_invalid", "Danh sách phải là IReadOnlyList<string>.", field.Key));
            if (values.TryGetValue(field.Key, out var list) && list is IReadOnlyList<string> items && items.Any(x => !string.IsNullOrWhiteSpace(x)) && !validation.Placeholders.Contains(field.Key))
                errors.Add(new("placeholder_data_would_be_omitted", "Mẫu thiếu vùng hiển thị danh sách có dữ liệu.", field.Key));
        }
        foreach (var key in validation.Placeholders)
        {
            var field = ContractPlaceholderCatalog.Find(key)!;
            if (field.Type == PlaceholderType.Signature) { formatted[key] = key == "Signature.Owner" ? OwnerMarker : TenantMarker; continue; }
            values.TryGetValue(ContractPlaceholderCatalog.BaseKey(key), out var value);
            var empty = value is null || value is string s && string.IsNullOrWhiteSpace(s) || value is IReadOnlyList<string> l && l.Count == 0;
            if (empty)
            {
                if (field.RequiresData(kind)) errors.Add(new("placeholder_data_required", "Thiếu dữ liệu backend cho placeholder.", key));
                formatted[key] = kind == ContractKind.Main && key == "Room.Area" ? "Chưa cung cấp" : field.EmptyValue; continue;
            }
            try
            {
                var text = ContractPlaceholderCatalog.Format(field, value!);
                if (text.Contains('{') || text.Contains('}') || text.Contains(OwnerMarker, StringComparison.Ordinal) || text.Contains(TenantMarker, StringComparison.Ordinal))
                    errors.Add(new("placeholder_data_invalid", "Dữ liệu chứa ký hiệu placeholder/anchor dành riêng.", key));
                System.Xml.XmlConvert.VerifyXmlChars(text);
                formatted[key] = text;
            }
            catch (Exception ex) when (ex is ArgumentException or System.Xml.XmlException)
            { errors.Add(new("placeholder_data_type_invalid", "Kiểu hoặc ký tự dữ liệu không hợp lệ.", key)); }
        }
        if (errors.Count > 0) throw new TemplateEngineException(errors);
        using var output = new MemoryStream(); output.Write(template);
        using (var zip = new ZipArchive(output, ZipArchiveMode.Update, true))
        {
            var stories = DocxTemplateValidator.Stories(zip);
            foreach (var (part, xml) in stories)
            {
                foreach (var p in xml.Descendants(DocxTemplateValidator.W + "p"))
                {
                    var text = DocxTemplateValidator.Text(p);
                    foreach (Match match in DocxTemplateValidator.Token.Matches(text).Cast<Match>().Reverse())
                    {
                        var field = ContractPlaceholderAliases.Resolve(match.Groups[1].Value)
                            ?? throw new TemplateEngineException([new("placeholder_unsupported", "Trường dữ liệu chưa được hỗ trợ.")]);
                        Replace(p, match.Index, match.Length, formatted[field.Key]);
                    }
                }
                var entry = zip.GetEntry(part)!;
                using var stream = entry.Open(); stream.SetLength(0); xml.Save(stream, SaveOptions.DisableFormatting);
            }
        }
        return new(output.ToArray(), validation.Placeholders);
    }
    internal static void Replace(XElement p, int start, int length, string value)
    {
        var w = DocxTemplateValidator.W; var offset = 0;
        var nodes = p.Descendants().Where(x => x.Name == w + "t" || x.Name == w + "br" || x.Name == w + "tab")
            .Select(x => { var at = offset; var size = x.Name == w + "t" ? x.Value.Length : 1; offset += size; return (Node: x, Start: at, End: offset); })
            .Where(x => x.Start < start + length && x.End > start).ToArray();
        if (nodes.Length == 0 || nodes.Any(x => x.Node.Name != w + "t")) throw new TemplateEngineException([new("placeholder_syntax_invalid", "Placeholder không được cắt qua ngắt dòng/tab.")]);
        foreach (var (node, at, end) in nodes.Reverse())
        {
            var prefix = at <= start ? node.Value[..(start - at)] : "";
            var suffix = end >= start + length ? node.Value[(start + length - at)..] : "";
            var replacement = prefix + (node == nodes[0].Node ? value : "") + suffix;
            var lines = replacement.Replace("\r\n", "\n", StringComparison.Ordinal).Replace('\r', '\n').Split('\n');
            node.Value = lines[0]; node.SetAttributeValue(XNamespace.Xml + "space", "preserve");
            XNode last = node;
            foreach (var line in lines.Skip(1))
            {
                var br = new XElement(w + "br"); var text = new XElement(w + "t", new XAttribute(XNamespace.Xml + "space", "preserve"), line);
                last.AddAfterSelf(br); br.AddAfterSelf(text); last = text;
            }
        }
    }
}
