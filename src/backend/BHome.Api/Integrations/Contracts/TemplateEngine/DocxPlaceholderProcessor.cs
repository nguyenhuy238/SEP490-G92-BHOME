using System.IO.Compression;
using BHome.Application.Contracts;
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
            errors.AddRange(StaticContractFacts.Check(DocumentRecognitionPolicy.Text(template), values));
        }
        foreach (var key in values.Keys)
            if (ContractPlaceholderCatalog.Find(key) is not { } field || !field.Kinds.Contains(kind) || field.Type == PlaceholderType.Signature || ContractPlaceholderCatalog.IsStructuredColumn(key))
                errors.Add(new("data_key_unsupported", "Dữ liệu chứa key không phù hợp hoặc anchor dành riêng.", key));
        foreach (var field in ContractPlaceholderCatalog.All.Where(x => x.Kinds.Contains(kind) && x.Type == PlaceholderType.List))
        {
            if (values.TryGetValue(field.Key, out var supplied) && supplied is not null && supplied is not IReadOnlyList<string>)
                errors.Add(new("placeholder_data_type_invalid", "Danh sách phải là IReadOnlyList<string>.", field.Key));
            if (validation.Placeholders.Any(key => ContractPlaceholderCatalog.IsRowList(key) && ContractPlaceholderCatalog.BaseKey(key) == field.Key) &&
                supplied is IReadOnlyList<string> bounded && bounded.Count > 100)
            {
                errors.Add(new("placeholder_list_row_limit", "Danh sách vượt quá 100 hàng Word.", field.Key));
                continue;
            }
            if (supplied is ContractChargeRows charges && !charges.IsValid)
            {
                errors.Add(new("placeholder_data_type_invalid", "Phí bổ sung có dữ liệu hoặc đơn vị tính không hợp lệ.", field.Key));
                continue;
            }
            if (field.Key == "Charges.Additional" && validation.Placeholders.Any(key => ContractPlaceholderCatalog.IsStructuredColumn(key) && ContractPlaceholderCatalog.BaseKey(key) == field.Key) &&
                supplied is not ContractChargeRows)
                errors.Add(new("placeholder_data_type_invalid", "Bảng phí nhiều cột cần dữ liệu phí có cấu trúc từ backend.", field.Key));
            if (supplied is IReadOnlyList<string> listValues && listValues.Any(string.IsNullOrWhiteSpace))
                errors.Add(new("placeholder_data_type_invalid", "Danh sách không được chứa mục rỗng.", field.Key));
            if (supplied is IReadOnlyList<string> items && items.Count != 0 && !ContractPlaceholderCatalog.Covers(validation.Placeholders, field.Key))
                errors.Add(new("placeholder_data_would_be_omitted", "Mẫu thiếu vùng hiển thị danh sách có dữ liệu.", field.Key));
        }
        if (errors.Count > 0) throw new TemplateEngineException(errors);
        foreach (var key in validation.Placeholders)
        {
            var field = ContractPlaceholderCatalog.Find(key)!;
            if (field.Type == PlaceholderType.Signature) { formatted[key] = key == "Signature.Owner" ? OwnerMarker : TenantMarker; continue; }
            if (ContractPlaceholderCatalog.IsStructuredColumn(key)) continue;
            values.TryGetValue(ContractPlaceholderCatalog.BaseKey(key), out var value);
            var components = ContractPlaceholderCatalog.Components(key);
            if (components.Length > 0)
            {
                var lines = new List<string>();
                foreach (var component in components)
                {
                    var definition = ContractPlaceholderCatalog.Find(component)!;
                    values.TryGetValue(component, out var data);
                    if (data is null || data is string missing && string.IsNullOrWhiteSpace(missing))
                    {
                        if (definition.RequiresData(kind) || component == "Utilities.WaterUnit")
                            errors.Add(new("placeholder_data_required", "Thiếu dữ liệu backend cho biến tổng hợp.", component));
                        else if (!string.IsNullOrEmpty(definition.EmptyValue)) lines.Add(definition.Meaning + ": " + definition.EmptyValue);
                        continue;
                    }
                    try
                    {
                        var componentText = ContractPlaceholderCatalog.Format(definition, data);
                        if (string.IsNullOrWhiteSpace(componentText)) continue;
                        var suffix = component switch { "Utilities.ElectricityRate" => " đồng/kWh", "Utilities.WaterRate" => " đồng", _ => "" };
                        lines.Add(definition.Meaning + ": " + componentText + suffix);
                    }
                    catch (ArgumentException) { errors.Add(new("placeholder_data_type_invalid", "Kiểu dữ liệu của biến tổng hợp không hợp lệ.", component)); }
                }
                value = string.Join("\n", lines);
            }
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
        string? additionalTerms = null;
        string? settlement = null;
        if (values.TryGetValue("Charges.Additional", out var chargeData) && chargeData is ContractChargeRows chargeRows &&
            chargeRows.SupplementaryLines.Count > 0 &&
            !ContractPlaceholderCatalog.Covers(validation.Placeholders.Where(key => !ContractPlaceholderCatalog.IsStructuredColumn(key)), "Charges.Additional"))
        {
            settlement = string.Join('\n', chargeRows.SupplementaryLines);
            try
            {
                System.Xml.XmlConvert.VerifyXmlChars(settlement);
                if (settlement.Contains('{') || settlement.Contains('}') || settlement.Contains(OwnerMarker, StringComparison.Ordinal) || settlement.Contains(TenantMarker, StringComparison.Ordinal))
                    errors.Add(new("placeholder_data_invalid", "Thông tin cấn trừ chứa ký hiệu dành riêng.", "Charges.Additional"));
            }
            catch (System.Xml.XmlException)
            { errors.Add(new("placeholder_data_type_invalid", "Thông tin cấn trừ không hợp lệ.", "Charges.Additional")); }
        }
        if (!ContractPlaceholderCatalog.Covers(validation.Placeholders, "Contract.Terms") &&
            values.TryGetValue("Contract.Terms", out var capturedTerms) && capturedTerms is not null)
        {
            try
            {
                additionalTerms = ContractPlaceholderCatalog.Format(ContractPlaceholderCatalog.Find("Contract.Terms")!, capturedTerms);
                System.Xml.XmlConvert.VerifyXmlChars(additionalTerms);
                if (additionalTerms.Contains('{') || additionalTerms.Contains('}') ||
                    additionalTerms.Contains(OwnerMarker, StringComparison.Ordinal) || additionalTerms.Contains(TenantMarker, StringComparison.Ordinal))
                    errors.Add(new("placeholder_data_invalid", "Điều khoản chứa ký hiệu dành riêng.", "Contract.Terms"));
            }
            catch (Exception ex) when (ex is ArgumentException or System.Xml.XmlException)
            { errors.Add(new("placeholder_data_type_invalid", "Điều khoản bổ sung không hợp lệ.", "Contract.Terms")); }
        }
        if (errors.Count > 0) throw new TemplateEngineException(errors);
        var household = values.GetValueOrDefault("Occupants.Names") as ContractHouseholdRows;
        if (household is not null && (!household.IsValid || kind != ContractKind.Main))
            throw new TemplateEngineException([new("placeholder_data_type_invalid", "Dữ liệu hộ gia đình không hợp lệ.", "Occupants.Names")]);
        using var output = new MemoryStream(); output.Write(template);
        using (var zip = new ZipArchive(output, ZipArchiveMode.Update, true))
        {
            var stories = DocxTemplateValidator.Stories(zip);
            foreach (var (part, xml) in stories)
            {
                if (household is not null && part == "word/document.xml") ContractHouseholdDocx.ApplyTemplate(xml, household);
                ExpandRows(xml, values, part);
                long projected = XmlBytes(xml);
                foreach (var p in xml.Descendants(DocxTemplateValidator.W + "p"))
                {
                    var text = DocxTemplateValidator.Text(p);
                    foreach (Match match in DocxTemplateValidator.Token.Matches(text).Cast<Match>().Reverse())
                    {
                        var field = ContractPlaceholderAliases.Resolve(match.Groups[1].Value)
                            ?? throw new TemplateEngineException([new("placeholder_unsupported", "Trường dữ liệu chưa được hỗ trợ.")]);
                        var value = formatted[field.Key];
                        projected += ReplacementBudget(value);
                        if (projected > 8 * 1024 * 1024)
                            throw new TemplateEngineException([new("docx_expanded_too_large", "Nội dung sau khi điền vượt giới hạn Word.", Part: part)]);
                        Replace(p, match.Index, match.Length, value);
                    }
                }
                if (part == "word/document.xml")
                {
                    if (projected + ReplacementBudget(additionalTerms ?? "") + ReplacementBudget(settlement ?? "") > 8 * 1024 * 1024)
                        throw new TemplateEngineException([new("docx_expanded_too_large", "Nội dung sau khi điền vượt giới hạn Word.", Part: part)]);
                    if (!string.IsNullOrWhiteSpace(additionalTerms))
                        AppendCapturedTerms(xml, additionalTerms, "ĐIỀU KHOẢN BỔ SUNG ĐÃ CHỐT");
                    if (!string.IsNullOrWhiteSpace(settlement))
                        AppendCapturedTerms(xml, settlement, "THÔNG TIN CẤN TRỪ ĐÃ CHỐT");
                }
                if (XmlBytes(xml) > 8 * 1024 * 1024)
                    throw new TemplateEngineException([new("docx_expanded_too_large", "Nội dung sau khi điền vượt giới hạn Word.", Part: part)]);
                var entry = zip.GetEntry(part)!;
                using var stream = entry.Open(); stream.SetLength(0); xml.Save(stream, SaveOptions.DisableFormatting);
            }
        }
        return new(output.ToArray(), validation.Placeholders);
    }
    private static void ExpandRows(XDocument xml, IReadOnlyDictionary<string, object?> values, string part)
    {
        var w = DocxTemplateValidator.W;
        long budget = XmlBytes(xml);
        var total = 0;
        foreach (var row in xml.Descendants(w + "tr").ToArray())
        {
            var first = row.Elements(w + "tc").SelectMany(c => c.Elements(w + "p"))
                .Select(p => DocxTemplateValidator.Token.Match(DocxTemplateValidator.Text(p)))
                .FirstOrDefault(m => m.Success && ContractPlaceholderAliases.Resolve(m.Groups[1].Value) is { } f && ContractPlaceholderCatalog.IsRowList(f.Key));
            if (first is null) continue;
            var field = ContractPlaceholderAliases.Resolve(first.Groups[1].Value)!;
            var structured = ContractPlaceholderCatalog.IsStructuredColumn(field.Key);
            values.TryGetValue(ContractPlaceholderCatalog.BaseKey(field.Key), out var supplied);
            var items = supplied as IReadOnlyList<string> ?? [];
            var count = structured ? (items is ContractChargeRows charges ? charges.RowCount : items.Count) : Math.Max(1, items.Count);
            total += count;
            if (total > 200)
                throw new TemplateEngineException([new("placeholder_list_row_limit", "Tổng số hàng Word động vượt quá 200.", field.Key, part)]);
            var rowSize = System.Text.Encoding.UTF8.GetByteCount(row.ToString(SaveOptions.DisableFormatting));
            for (var i = 0; i < count; i++)
            {
                var clone = new XElement(row);
                foreach (var attribute in clone.DescendantsAndSelf().Attributes().Where(a => a.Name.LocalName is "paraId" or "textId").ToArray())
                    attribute.Remove();
                budget += rowSize;
                foreach (var paragraph in clone.Descendants(w + "p"))
                {
                    var match = DocxTemplateValidator.Token.Match(DocxTemplateValidator.Text(paragraph));
                    if (!match.Success) continue;
                    var column = ContractPlaceholderAliases.Resolve(match.Groups[1].Value)!;
                    string value;
                    try
                    {
                        value = !structured ? (items.Count == 0 ? field.EmptyValue : items[i]) : column.Key switch
                        {
                            "Charges.Additional.Name" => ((ContractChargeRows)items).Row(i).Name,
                            "Charges.Additional.Rate" => ((ContractChargeRows)items).Row(i).Amount,
                            "Charges.Additional.Unit" => ((ContractChargeRows)items).Row(i).Unit,
                            "Charges.Additional.Method" => ((ContractChargeRows)items).Row(i).Calculation,
                            "Occupants.Names.Index" => (i + 1).ToString(System.Globalization.CultureInfo.InvariantCulture),
                            "Occupants.Names.Name" => items[i],
                            _ => throw new ArgumentException("Cột hàng động không hợp lệ.")
                        };
                        System.Xml.XmlConvert.VerifyXmlChars(value);
                        if (value.Contains('{') || value.Contains('}') || value.Contains(OwnerMarker, StringComparison.Ordinal) || value.Contains(TenantMarker, StringComparison.Ordinal))
                            throw new ArgumentException("Dữ liệu chứa ký hiệu dành riêng.");
                    }
                    catch (Exception ex) when (ex is ArgumentException or System.Xml.XmlException)
                    { throw new TemplateEngineException([new("placeholder_data_type_invalid", "Dữ liệu hàng Word không hợp lệ.", column.Key, part)]); }
                    budget += ReplacementBudget(value);
                    if (budget > 8 * 1024 * 1024)
                        throw new TemplateEngineException([new("docx_expanded_too_large", "Nội dung hàng động vượt giới hạn Word.", field.Key, part)]);
                    Replace(paragraph, match.Index, match.Length, value);
                }
                row.AddBeforeSelf(clone);
            }
            var table = row.Parent!;
            row.Remove();
            if (structured && !table.Elements(w + "tr").Any()) table.Remove();
        }
    }
    private static int XmlBytes(XDocument xml) => System.Text.Encoding.UTF8.GetByteCount(xml.ToString(SaveOptions.DisableFormatting));
    private static long ReplacementBudget(string value) => value.Length * 6L + value.Count(c => c is '\r' or '\n') * 100L;
    private static void AppendCapturedTerms(XDocument xml, string terms, string title)
    {
        var w = DocxTemplateValidator.W;
        var body = xml.Root!.Element(w + "body")!;
        var anchor = body.Descendants(w + "p").FirstOrDefault(p =>
            DocxTemplateValidator.Text(p).Contains(OwnerMarker, StringComparison.Ordinal) ||
            DocxTemplateValidator.Text(p).Contains(TenantMarker, StringComparison.Ordinal));
        var block = anchor?.AncestorsAndSelf().FirstOrDefault(e => e.Parent == body);
        if (block is null) throw new TemplateEngineException([new("signature_anchor_location_invalid", "Không xác định được vùng ký để bổ sung điều khoản.")]);
        // The appendix is part of the same document and its eventual signed PDF.
        // Do not split a heading from the signing block.
        // Pretty-printed DOCX XML can put a whitespace text node between them.
        if (block.ElementsBeforeSelf().LastOrDefault() is { } previous && previous.Name == w + "p")
        {
            var heading = LogicalDocxParagraph.Fold(DocxTemplateValidator.Text(previous));
            if (heading.Contains("chu ky", StringComparison.Ordinal) || heading.Contains("ben cho thue", StringComparison.Ordinal) ||
                heading.Contains("ben thue", StringComparison.Ordinal) || heading.Contains("ben a", StringComparison.Ordinal) || heading.Contains("ben b", StringComparison.Ordinal))
                block = previous;
        }
        XElement Paragraph(string text) => new(w + "p", new XElement(w + "r",
            new XElement(w + "t", new XAttribute(XNamespace.Xml + "space", "preserve"), text)));
        block.AddBeforeSelf(Paragraph(title));
        foreach (var line in terms.Replace("\r\n", "\n", StringComparison.Ordinal).Replace('\r', '\n').Split('\n'))
            block.AddBeforeSelf(Paragraph(line));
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
