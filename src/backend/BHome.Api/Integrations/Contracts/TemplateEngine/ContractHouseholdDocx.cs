using System.Globalization;
using System.Text.RegularExpressions;
using System.Xml.Linq;
using BHome.Application.Contracts;

namespace BHome.Infrastructure.Contracts.TemplateEngine;

internal static class ContractHouseholdDocx
{
    private static readonly XNamespace W = DocxTemplateValidator.W;
    internal static readonly string[] Terms = [
        "Người thuê chính là người đại diện bên thuê thực hiện nghĩa vụ thanh toán và liên hệ với bên cho thuê theo thỏa thuận.",
        "Các thành viên cùng ở được sử dụng phòng trong thời gian được chấp thuận và có trách nhiệm tuân thủ nội quy cơ sở.",
        "Việc bổ sung hoặc thay đổi thành viên cùng ở phải được thông báo và xác nhận theo thỏa thuận.",
        "Không phát sinh khoản thanh toán tiền thuê và tiền đặt cọc ban đầu riêng cho từng thành viên cùng ở thuộc cùng một hợp đồng."
    ];

    private static void Fail(string code) => throw new TemplateEngineException([new(code,
        "Mẫu hợp đồng hộ gia đình cần vùng người thuê chính và danh sách người cùng ở phù hợp.", "Occupants.Names")]);
    private static string[] Keys(XElement p) => DocxTemplateValidator.Token.Matches(DocxTemplateValidator.Text(p)).Cast<Match>()
        .Select(m => ContractPlaceholderAliases.Resolve(m.Groups[1].Value)?.Key ?? "").ToArray();

    internal static void ApplyTemplate(XDocument xml, ContractHouseholdRows rows)
    {
        var paragraphs = xml.Root!.Element(W + "body")!.Descendants(W + "p").ToArray();
        var first = Array.FindIndex(paragraphs, p => Keys(p).Any(k => k is "Tenant.FullName" or "Tenant.Information"));
        if (first < 0) { Fail("household_section_location_invalid"); return; }
        var heading = paragraphs.Take(first).LastOrDefault(p => IsTenantHeading(DocxTemplateValidator.Text(p)));
        if (heading is null) { Fail("household_section_location_invalid"); return; }
        var last = paragraphs[first];
        foreach (var p in paragraphs.Skip(first + 1))
        {
            var keys = Keys(p);
            var folded = LogicalDocxParagraph.Fold(DocxTemplateValidator.Text(p)).Trim();
            if (Regex.IsMatch(folded, @"^dieu\s+\d", RegexOptions.CultureInvariant, TimeSpan.FromSeconds(1)) ||
                keys.Any(k => k.StartsWith("Room.", StringComparison.Ordinal) || k.StartsWith("Contract.", StringComparison.Ordinal) || k.StartsWith("Signature.", StringComparison.Ordinal))) break;
            if (keys.Any(k => k.StartsWith("Tenant.", StringComparison.Ordinal))) last = p;
        }
        var slots = paragraphs.Where(p => Keys(p).Any(k => ContractPlaceholderCatalog.BaseKey(k) == "Occupants.Names")).ToArray();
        if (slots.Length == 0) { Fail("placeholder_data_would_be_omitted"); return; }
        foreach (var p in slots)
        {
            if (p.Document is null) continue;
            if (Keys(p).Any(k => ContractPlaceholderCatalog.BaseKey(k) != "Occupants.Names") || p == last || p == paragraphs[first])
                Fail("household_section_location_invalid");
            if (p.Ancestors(W + "tbl").FirstOrDefault() is { } table &&
                table.Descendants(W + "p").SelectMany(Keys).All(k => ContractPlaceholderCatalog.BaseKey(k) == "Occupants.Names"))
            {
                // A dedicated list table is replaced as a unit, including its old headers.
                if (table.Descendants(W + "p").Any(p => Keys(p).Length == 0 &&
                    !Regex.IsMatch(LogicalDocxParagraph.Fold(DocxTemplateValidator.Text(p)).Trim(),
                        @"^(?:stt|so thu tu|ho va ten|ho ten|ten|nguoi cung o|thanh vien cung o|danh sach thanh vien cung o)?$",
                        RegexOptions.CultureInvariant, TimeSpan.FromSeconds(1)))) Fail("household_section_location_invalid");
                table.Remove();
            }
            else
            {
                var cell = p.Parent;
                p.Remove();
                if (cell?.Name == W + "tc" && !cell.Elements(W + "p").Any()) cell.Add(new XElement(W + "p"));
            }
        }
        Insert(rows, heading, paragraphs[first], last);
    }

    internal static void ApplyLegacy(XDocument xml, ContractHouseholdRows rows)
    {
        var paragraphs = xml.Descendants(W + "p").ToArray();
        var heading = paragraphs.FirstOrDefault(p => IsTenantHeading(DocxTemplateValidator.Text(p)));
        if (heading is null) { Fail("household_section_location_invalid"); return; }
        var section = heading.ElementsAfterSelf(W + "p").TakeWhile(p => !DocxTemplateValidator.Text(p).StartsWith("Bên A đồng ý", StringComparison.Ordinal)).ToArray();
        var first = section.FirstOrDefault(p => DocxTemplateValidator.Text(p).StartsWith("Ông/bà:", StringComparison.Ordinal));
        var last = section.LastOrDefault(p => DocxTemplateValidator.Text(p).StartsWith("Số điện thoại:", StringComparison.Ordinal));
        if (first is null || last is null) { Fail("household_section_location_invalid"); return; }
        Insert(rows, heading, first, last);
    }

    private static bool IsTenantHeading(string text)
    {
        var folded = LogicalDocxParagraph.Fold(text).Trim();
        return !folded.Contains("dai dien", StringComparison.Ordinal) &&
            Regex.IsMatch(folded, @"^(?:2[.)]?\s*)?(?:ben thue|ben b\b)", RegexOptions.CultureInvariant, TimeSpan.FromSeconds(1));
    }

    private static void Insert(ContractHouseholdRows rows, XElement heading, XElement first, XElement last)
    {
        if (!rows.IsValid) Fail("placeholder_data_type_invalid");
        foreach (var member in rows.Snapshot.Members)
            foreach (var value in new[] { member.FullName, member.CitizenNumber ?? "" })
            {
                try { System.Xml.XmlConvert.VerifyXmlChars(value); }
                catch (System.Xml.XmlException) { Fail("placeholder_data_type_invalid"); }
                if (value.Contains('{') || value.Contains('}') || value.Contains(DocxPlaceholderProcessor.OwnerMarker, StringComparison.Ordinal) ||
                    value.Contains(DocxPlaceholderProcessor.TenantMarker, StringComparison.Ordinal)) Fail("placeholder_data_invalid");
            }
        MainDraftRenderer.Text(heading, "2. BÊN THUÊ PHÒNG TRỌ (BÊN B)");
        first.AddBeforeSelf(Paragraph("2.1. Người thuê chính – Đại diện bên thuê", true));
        var blocks = new List<XElement> { Paragraph("2.2. Danh sách thành viên cùng ở", true) };
        var widths = new[] { 800, 2400, 1450, 2350, 1800 };
        var table = new XElement(W + "tbl", new XElement(W + "tblPr",
            new XElement(W + "tblW", new XAttribute(W + "w", "5000"), new XAttribute(W + "type", "pct")),
            new XElement(W + "tblBorders", new[] { "top", "left", "bottom", "right", "insideH", "insideV" }.Select(side =>
                new XElement(W + side, new XAttribute(W + "val", "single"), new XAttribute(W + "sz", "4"), new XAttribute(W + "color", "D9D9D9")))),
            new XElement(W + "tblCellMar", new[] { "top", "left", "bottom", "right" }.Select(side =>
                new XElement(W + side, new XAttribute(W + "w", "80"), new XAttribute(W + "type", "dxa"))))),
            new XElement(W + "tblGrid", widths.Select(width => new XElement(W + "gridCol", new XAttribute(W + "w", width)))));
        table.Add(Row(["STT", "Họ và tên", "Ngày sinh", "Số CCCD/Giấy tờ định danh", "Vai trò"], true));
        for (var i = 0; i < rows.Count; i++)
        {
            var member = rows.Snapshot.Members[i];
            table.Add(Row([(i + 1).ToString(CultureInfo.InvariantCulture), member.FullName,
                member.DateOfBirth.ToString("dd/MM/yyyy", CultureInfo.InvariantCulture),
                string.IsNullOrWhiteSpace(member.CitizenNumber) ? "Chưa cung cấp" : member.CitizenNumber, "Thành viên cùng ở"], false));
        }
        blocks.Add(table);
        blocks.Add(Paragraph($"Tổng số người cư trú: {rows.Count + 1} người (bao gồm người thuê chính).", true));
        blocks.Add(Paragraph("Bên A đồng ý cho người thuê chính và các thành viên có tên trong danh sách trên cùng sinh sống tại phòng thuê trong thời hạn hợp đồng."));
        blocks.AddRange(Terms.Select(term => Paragraph("- " + term)));
        last.AddAfterSelf(blocks);

        XElement Paragraph(string text, bool bold = false)
        {
            var p = new XElement(last);
            p.Attributes().Where(a => a.Name.LocalName is "paraId" or "textId").Remove();
            MainDraftRenderer.Text(p, text);
            // Retain the source font/style, but allow body text and table rows to flow.
            var props = p.Element(W + "pPr");
            if (props is null) { props = new XElement(W + "pPr"); p.AddFirst(props); }
            props.Elements().Where(e => e.Name == W + "ind" || e.Name == W + "keepNext" || e.Name == W + "keepLines" || e.Name == W + "jc").Remove();
            props.Elements(W + "sectPr").Remove();
            if (bold) props.AddFirst(new XElement(W + "keepNext"));
            var align = new XElement(W + "jc", new XAttribute(W + "val", "left"));
            if (props.Element(W + "rPr") is { } rp) rp.AddBeforeSelf(align); else props.Add(align);
            foreach (var run in p.Elements(W + "r"))
            {
                var format = run.Element(W + "rPr");
                if (format is null) { format = new XElement(W + "rPr"); run.AddFirst(format); }
                format.Elements(W + "b").Remove();
                format.AddFirst(new XElement(W + "b", new XAttribute(W + "val", bold ? "1" : "0")));
            }
            return p;
        }
        XElement Row(string[] cells, bool header) => new(W + "tr",
            new XElement(W + "trPr", new XElement(W + "cantSplit"), header ? new XElement(W + "tblHeader") : null),
            cells.Select((text, column) => new XElement(W + "tc", new XElement(W + "tcPr",
                new XElement(W + "tcW", new XAttribute(W + "w", widths[column]), new XAttribute(W + "type", "dxa")),
                header ? new XElement(W + "shd", new XAttribute(W + "fill", "F2F2F2")) : null), Paragraph(text, header))));
    }
}
