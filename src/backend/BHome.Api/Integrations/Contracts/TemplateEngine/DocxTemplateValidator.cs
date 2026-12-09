using System.IO.Compression;
using System.Text.RegularExpressions;
using System.Xml;
using System.Xml.Linq;
using BHome.Application.Contracts;
using BHome.Domain.TenantContracts;

namespace BHome.Infrastructure.Contracts.TemplateEngine;

internal sealed record TemplateError(string Code, string Message, string? Placeholder = null, string? Part = null, RecognitionIssue? Source = null);
internal sealed record TemplateValidation(IReadOnlyList<TemplateError> Errors, IReadOnlyList<string> Placeholders)
{ public bool IsValid => Errors.Count == 0; }
internal sealed class TemplateEngineException(IReadOnlyList<TemplateError> errors) : Exception("Mẫu hợp đồng không hợp lệ.")
{ public IReadOnlyList<TemplateError> Errors { get; } = errors; }

internal sealed class DocxTemplateValidator
{
    internal static readonly XNamespace W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
    internal static readonly XNamespace R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    internal static readonly Regex Token = ContractPlaceholderSyntax.Token;
    public const int MaxUploadBytes = 5 * 1024 * 1024;
    public const int MaxExpandedBytes = 32 * 1024 * 1024;
    internal static string Text(XElement paragraph) => string.Concat(paragraph.Descendants().Where(n => n.Name == W + "t" || n.Name == W + "br" || n.Name == W + "tab")
        .Select(n => n.Name == W + "t" ? n.Value : n.Name == W + "br" ? "\n" : "\t"));
    internal static XElement? ListRow(XElement paragraph, Match token)
    {
        var cell = paragraph.Parent;
        var row = cell?.Parent;
        if (cell?.Name != W + "tc" || row?.Name != W + "tr" || row.Parent?.Name != W + "tbl" ||
            row.Ancestors(W + "tbl").Count() != 1 || cell.Elements(W + "p").Count() != 1 ||
            row.Parent.Descendants(W + "vMerge").Any() || row.Parent.Descendants(W + "hMerge").Any() ||
            Text(paragraph).Trim() != token.Value || row.ToString(SaveOptions.DisableFormatting).Length > 16384 ||
            row.Descendants().Any(e => e.Name.Namespace != W || e.Name.LocalName is
                "tbl" or "vMerge" or "hMerge" or "gridSpan" or "tblHeader" or "bookmarkStart" or "bookmarkEnd" or "sectPr" or "permStart" or "permEnd" or "proofErr" or "commentRangeStart" or "commentRangeEnd") ||
            row.DescendantsAndSelf().Attributes().Any(a => a.Name.LocalName == "id"))
            return null;
        var field = ContractPlaceholderAliases.Resolve(token.Groups[1].Value)!;
        var cells = row.Elements(W + "tc").ToArray();
        if (!ContractPlaceholderCatalog.IsStructuredColumn(field.Key))
            return cells.Length == 1 ? row : null;
        var keys = new List<string>();
        foreach (var column in cells)
        {
            var paragraphs = column.Elements(W + "p").ToArray();
            if (paragraphs.Length != 1) return null;
            var text = Text(paragraphs[0]).Trim();
            var match = Token.Match(text);
            if (!match.Success || match.Value != text ||
                ContractPlaceholderAliases.Resolve(match.Groups[1].Value) is not { } columnField ||
                !ContractPlaceholderCatalog.IsStructuredColumn(columnField.Key) ||
                ContractPlaceholderCatalog.BaseKey(columnField.Key) != ContractPlaceholderCatalog.BaseKey(field.Key))
                return null;
            keys.Add(columnField.Key);
        }
        if (keys.Distinct(StringComparer.Ordinal).Count() != keys.Count) return null;
        if (ContractPlaceholderCatalog.BaseKey(field.Key) == "Charges.Additional")
            return keys.Count == 4 ? row : null;
        if (!keys.Contains("Occupants.Names.Name")) return null;
        return row;
    }
    internal static XDocument Read(ZipArchiveEntry entry)
    {
        using var stream = entry.Open();
        using var reader = XmlReader.Create(stream, new XmlReaderSettings { DtdProcessing = DtdProcessing.Prohibit, XmlResolver = null, MaxCharactersInDocument = 8 * 1024 * 1024 });
        return XDocument.Load(reader, LoadOptions.PreserveWhitespace);
    }
    internal static Dictionary<string, XDocument> Stories(ZipArchive zip)
    {
        var result = new Dictionary<string, XDocument>(StringComparer.Ordinal) { ["word/document.xml"] = Read(zip.GetEntry("word/document.xml")!) };
        var relationships = zip.GetEntry("word/_rels/document.xml.rels");
        var refs = result["word/document.xml"].Descendants().Where(x => x.Name == W + "headerReference" || x.Name == W + "footerReference")
            .Select(x => (string?)x.Attribute(R + "id")).ToHashSet();
        if (relationships is null)
        {
            if (refs.Count != 0) throw new InvalidDataException();
            return result;
        }
        foreach (var rel in Read(relationships).Root!.Elements().Where(x => refs.Contains((string?)x.Attribute("Id"))))
        {
            var target = Resolve("word/_rels/document.xml.rels", (string?)rel.Attribute("Target") ?? "");
            var type = (string?)rel.Attribute("Type") ?? "";
            if (!type.EndsWith("/header", StringComparison.Ordinal) && !type.EndsWith("/footer", StringComparison.Ordinal)) throw new InvalidDataException();
            result[target] = Read(zip.GetEntry(target) ?? throw new InvalidDataException());
        }
        if (refs.Contains(null) || refs.Count != Read(relationships).Root!.Elements().Count(x => refs.Contains((string?)x.Attribute("Id")))) throw new InvalidDataException();
        return result;
    }
    internal static string Resolve(string relationshipPart, string target)
    {
        if (target.Contains('\\') || target.Contains('%') || target.Contains('#') || Uri.TryCreate(target, UriKind.Absolute, out _)) throw new InvalidDataException();
        var source = relationshipPart == "_rels/.rels" ? "" : relationshipPart.Replace("/_rels/", "/", StringComparison.Ordinal)[..^5];
        var directory = source.Contains('/') ? source[..(source.LastIndexOf('/') + 1)] : "";
        var segments = new List<string>();
        foreach (var segment in (directory + target).Split('/'))
        {
            if (segment == "..") { if (segments.Count == 0) throw new InvalidDataException(); segments.RemoveAt(segments.Count - 1); }
            else if (segment is not ("" or ".")) segments.Add(segment);
        }
        return string.Join('/', segments);
    }
    public TemplateValidation Validate(byte[] bytes, ContractKind kind, bool enforceRequiredPlaceholders = true)
    {
        var errors = new List<TemplateError>(); var keys = new List<string>();
        void Error(string code, string message, string? key = null, string? part = null) => errors.Add(new(code, message, key, part));
        if (kind is not (ContractKind.Main or ContractKind.Holding)) return new([new("contract_kind_unsupported", "Chỉ hỗ trợ Main và Holding.")], []);
        if (bytes.Length > MaxUploadBytes) return new([new("docx_upload_too_large", "File vượt quá 5 MB.")], []);
        try
        {
            using var zip = new ZipArchive(new MemoryStream(bytes), ZipArchiveMode.Read);
            if (zip.Entries.Count > 256 || zip.Entries.Sum(x => x.Length) > MaxExpandedBytes || zip.Entries.Any(x => x.Length > 8 * 1024 * 1024 || x.Length > Math.Max(1024 * 1024, x.CompressedLength * 200)))
                return new([new("docx_expanded_too_large", "Gói DOCX vượt giới hạn giải nén.")], []);
            if (zip.Entries.Select(e => e.FullName).Distinct(StringComparer.OrdinalIgnoreCase).Count() != zip.Entries.Count ||
                zip.Entries.Any(e => e.FullName.StartsWith('/') || e.FullName.Contains('\\') || e.FullName.Split('/').Any(s => s is "." or "..") || e.FullName.Contains(':')))
                return new([new("docx_package_invalid", "Tên part không hợp lệ hoặc trùng nhau.")], []);
            var content = zip.GetEntry("[Content_Types].xml");
            if (content is null || zip.GetEntry("word/document.xml") is null || zip.GetEntry("_rels/.rels") is null) throw new InvalidDataException();
            var contentXml = Read(content);
            if (contentXml.Root?.Name != XName.Get("Types", "http://schemas.openxmlformats.org/package/2006/content-types")) throw new InvalidDataException();
            if (!contentXml.Descendants().Any(x => (string?)x.Attribute("PartName") == "/word/document.xml" &&
                (string?)x.Attribute("ContentType") == "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml")) throw new InvalidDataException();
            var rootRelations = Read(zip.GetEntry("_rels/.rels")!).Root!.Elements().Where(x => ((string?)x.Attribute("Type"))?.EndsWith("/officeDocument", StringComparison.Ordinal) == true).ToArray();
            if (rootRelations.Length != 1 || (string?)rootRelations[0].Attribute("Target") != "word/document.xml") throw new InvalidDataException();
            foreach (var entry in zip.Entries)
            {
                if (entry.FullName.Contains("vba", StringComparison.OrdinalIgnoreCase) || entry.FullName.StartsWith("word/embeddings/", StringComparison.OrdinalIgnoreCase) || entry.FullName.EndsWith(".bin", StringComparison.OrdinalIgnoreCase))
                    Error("docx_unsafe_content", "Không hỗ trợ macro hoặc đối tượng nhúng.", part: entry.FullName);
                if (!entry.FullName.EndsWith(".xml", StringComparison.OrdinalIgnoreCase) && !entry.FullName.EndsWith(".rels", StringComparison.OrdinalIgnoreCase)) continue;
                var xml = Read(entry);
                if (entry.FullName.EndsWith(".rels", StringComparison.OrdinalIgnoreCase))
                {
                    if (xml.Root?.Name != XName.Get("Relationships", "http://schemas.openxmlformats.org/package/2006/relationships") ||
                        xml.Root.Elements().Any(x => string.IsNullOrWhiteSpace((string?)x.Attribute("Id")) || string.IsNullOrWhiteSpace((string?)x.Attribute("Target"))) ||
                        xml.Root.Elements().Select(x => (string?)x.Attribute("Id")).Distinct().Count() != xml.Root.Elements().Count()) throw new InvalidDataException();
                    foreach (var rel in xml.Root!.Elements())
                    {
                        if (string.Equals((string?)rel.Attribute("TargetMode"), "External", StringComparison.OrdinalIgnoreCase)) Error("docx_external_relationship", "Không cho phép liên kết ngoài.", part: entry.FullName);
                        else if (zip.GetEntry(Resolve(entry.FullName, (string?)rel.Attribute("Target") ?? "")) is null) Error("docx_relationship_invalid", "Liên kết tới part không tồn tại.", part: entry.FullName);
                    }
                }
                if (xml.Descendants().Any(x => x.Name.LocalName is "txbxContent" or "textbox" or "object" or "OLEObject" or "altChunk" or "sdt" or "instrText" or "fldChar" or "fldSimple" or "ins" or "del" or "moveFrom" or "moveTo" or "AlternateContent" or "drawing" or "pict" or "footnoteReference" or "endnoteReference" or "commentReference" || x.Attributes().Any(a => a.Value.Contains("macroEnabled", StringComparison.OrdinalIgnoreCase))))
                    Error("docx_structure_unsupported", "Có cấu trúc Word chưa được hỗ trợ (field, text box, ảnh, revision, content control hoặc đối tượng).", part: entry.FullName);
            }
            var stories = Stories(zip);
            foreach (var (part, xml) in stories)
            {
                if (part == "word/document.xml" && xml.Root?.Name != W + "document" || part != "word/document.xml" && xml.Root?.Name != W + "hdr" && xml.Root?.Name != W + "ftr") throw new InvalidDataException();
                if (part == "word/document.xml" && (xml.Root!.Elements(W + "body").Count() != 1 || xml.Root.Elements().Any(x => x.Name != W + "body"))) throw new InvalidDataException();
                foreach (var p in xml.Descendants(W + "p"))
                {
                    var text = Text(p);
                    if (Token.Replace(text, "").IndexOfAny(['{', '}']) >= 0) Error("placeholder_syntax_invalid", "Placeholder phải có dạng {{Group.Field}}.", part: part);
                    foreach (Match match in Token.Matches(text))
                    {
                        var sourceName = match.Groups[1].Value;
                        if (!ValidTokenName(sourceName)) { Error("placeholder_syntax_invalid", "Tên trường chứa ký tự không được hỗ trợ.", part: part); continue; }
                        var field = ContractPlaceholderAliases.Resolve(sourceName);
                        if (field is null) Error("placeholder_unsupported", "Trường dữ liệu chưa được hỗ trợ. Hãy dùng một trường trong danh sách BHOME.", part: part);
                        else keys.Add(field.Key);
                        if (field is not null && !field.Kinds.Contains(kind)) Error("placeholder_contract_kind_invalid", "Trường dữ liệu không phù hợp loại hợp đồng này.", field.Key, part);
                        else if (field is not null && ContractPlaceholderCatalog.IsRowList(field.Key) &&
                            (part != "word/document.xml" || ListRow(p, match) is null))
                            Error("placeholder_list_row_invalid", "Hàng động phải dùng đúng các cột cùng nhóm, mỗi ô một biến, không gộp ô hoặc lồng bảng.", field.Key, part);
                        else if (field?.Type == PlaceholderType.Signature && (part != "word/document.xml" ||
                            Token.Replace(text, "").Trim().Length != 0 || Token.Matches(text).Cast<Match>().Any(m => ContractPlaceholderAliases.Resolve(m.Groups[1].Value)?.Type != PlaceholderType.Signature)))
                            Error("signature_anchor_location_invalid", "Vùng chữ ký phải đứng riêng trong một đoạn của nội dung chính.", field.Key, part);
                    }
                }
                errors.AddRange(DocxSemanticCompatibility.Validate(xml, kind, part));
            }
            foreach (var entry in zip.Entries.Where(e => e.FullName.EndsWith(".xml", StringComparison.OrdinalIgnoreCase) && !stories.ContainsKey(e.FullName)))
                if (Read(entry).Descendants(W + "t").Any(x => x.Value.Contains('{') || x.Value.Contains('}')))
                    Error("placeholder_part_unsupported", "Placeholder nằm trong part không được hỗ trợ hoặc không được liên kết.", part: entry.FullName);
            var documentText = string.Join("\n", stories.Values.SelectMany(xml => xml.Descendants(W + "p")).Select(Text));
            var recognizedPolicy = DocumentRecognitionPolicy.Applies(stories["word/document.xml"]);
            if (enforceRequiredPlaceholders) foreach (var field in ContractPlaceholderCatalog.All.Where(x => x.Kinds.Contains(kind) &&
                (recognizedPolicy ? DocumentRecognitionPolicy.IsRequired(x, documentText) : x.RequiredInTemplate)))
                {
                    var count = keys.Count(k => k == field.Key);
                    if (count == 0 && ContractPlaceholderCatalog.Covers(keys, field.Key)) count = 1;
                    if (count == 0 && field.Type == PlaceholderType.Date &&
                        keys.Contains(field.Key + ".Day") && keys.Contains(field.Key + ".Month") &&
                        (keys.Contains(field.Key + ".Year") || keys.Contains(field.Key + ".YearAfter20"))) count = 1;
                    if (recognizedPolicy && field.Key.EndsWith(".DateOfBirth", StringComparison.Ordinal) && keys.Contains(field.Key + ".Year")) count = 1;
                    if (recognizedPolicy && field.Key == "Room.Number" && DocumentRecognitionPolicy.FixedRoom(documentText) is not null) count = 1;
                    if (count == 0) Error("placeholder_required", "Mẫu thiếu placeholder bắt buộc.", field.Key);
                    else if (field.Type == PlaceholderType.Signature && count != 1) Error("signature_anchor_duplicate", "Mỗi anchor ký chỉ được xuất hiện một lần.", field.Key);
                }
        }
        catch (Exception ex) when (ex is InvalidDataException or XmlException or ArgumentException or IOException or OverflowException)
        { Error("docx_package_invalid", "Không đọc được cấu trúc ZIP/XML DOCX hợp lệ."); }
        return new(errors, keys.Distinct(StringComparer.Ordinal).ToArray());
    }

    internal static bool ValidTokenName(string value) => ContractPlaceholderSyntax.ValidTokenName(value);
}
