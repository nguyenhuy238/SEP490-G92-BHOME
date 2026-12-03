using System.IO.Compression;
using System.Text;
using System.Xml.Linq;
using BHome.Domain.TenantContracts;
using BHome.Infrastructure.Contracts.TemplateEngine;

namespace BHome.TestFixtures;

internal static class RecognitionCorpus
{
    internal static byte[] Fixture(int variant = 0, bool room = true)
    {
        XNamespace w = DocxTemplateValidator.W;
        var a = variant == 5 ? "B" : "A"; var b = variant == 5 ? "A" : "B";
        var id = variant == 6 ? "CCCD" : "CMND";
        var blank = variant == 7 ? "________" : "…………";
        var lines = new List<string> { "HỢP ĐỒNG THUÊ PHÒNG TRỌ", $"Hôm nay ngày {blank} tháng {blank} năm {blank}; tại địa chỉ: {blank}",
            $"Đại diện bên cho thuê phòng trọ (Bên {a}):", $"Ông/bà: {blank} Sinh ngày: {blank}", $"Nơi đăng ký HK: {blank}",
            $"{id} số: {blank} cấp ngày …/…/…… tại: {blank}", $"Số điện thoại: {blank}",
            $"Bên thuê phòng trọ (Bên {b}):", $"Ông/bà: {blank} Sinh ngày: {blank}", $"Nơi đăng ký HK thường trú: {blank}",
            $"Số {id}: {blank} cấp ngày …/…/…… tại: {blank}", $"Số điện thoại: {blank}",
            $"Bên {a} đồng ý cho bên {b} thuê 01 phòng ở tại địa chỉ: {blank}", $"Giá thuê: {blank} đ/tháng", $"Hình thức thanh toán: {blank}",
            $"Tiền điện {blank} đ/kwh", $"Tiền nước: {blank} đ/người", $"Tiền đặt cọc: {blank}",
            "Hợp đồng có giá trị kể từ ngày …… tháng …… năm 20…… đến ngày …… tháng …… năm 20……",
            "TRÁCH NHIỆM CỦA CÁC BÊN", "Bên cho thuê cung cấp nguồn điện, nước và wifi theo thỏa thuận.",
            "Bên thuê bảo quản tài sản; các điều khoản cố định được giữ nguyên." };
        if (room) lines.Add("Số phòng: …………");
        lines.Add(variant == 4 ? $"ĐẠI DIỆN BÊN {a}\tĐẠI DIỆN BÊN {b}" : $"ĐẠI DIỆN BÊN {b}\tĐẠI DIỆN BÊN {a}");
        if (variant == 9) lines[13] = "Địa chỉ: …………";
        if (variant == 10) lines[2] = "Bên A:"; // no role definition: must fail closed
        XElement P(string line)
        {
            if (variant == 8) line = LogicalDocxParagraph.Fold(line);
            var p = new XElement(w + "p");
            if (line.Contains('\t')) p.Add(new XElement(w + "pPr", new XElement(w + "tabs", new XElement(w + "tab", new XAttribute(w + "val", "left"), new XAttribute(w + "pos", "4500")))));
            var pieces = variant == 3 ? line.Select(c => c.ToString()) : new[] { line };
            foreach (var piece in pieces)
            {
                if (variant == 11 && piece.Contains(blank, StringComparison.Ordinal))
                {
                    var segments = piece.Split(blank);
                    for (var segment = 0; segment < segments.Length; segment++)
                    {
                        if (segment > 0) p.Add(new XElement(w + "r", new XElement(w + "rPr", new XElement(w + "u", new XAttribute(w + "val", "single"))), new XElement(w + "t", new XAttribute(XNamespace.Xml + "space", "preserve"), "        ")));
                        p.Add(new XElement(w + "r", new XElement(w + "t", new XAttribute(XNamespace.Xml + "space", "preserve"), segments[segment])));
                    }
                    continue;
                }
                if (variant == 12 && piece.Contains("Sinh ngày:", StringComparison.Ordinal))
                {
                    var segments = piece.Split("Sinh ngày:");
                    p.Add(new XElement(w + "r", new XElement(w + "t", segments[0] + "Sinh ngày:"), new XElement(w + "br"), new XElement(w + "t", segments[1])));
                    continue;
                }
                var parts = piece.Split('\t');
                for (var i = 0; i < parts.Length; i++)
                { if (i > 0) p.Add(new XElement(w + "r", new XElement(w + "tab"))); p.Add(new XElement(w + "r", new XElement(w + "t", new XAttribute(XNamespace.Xml + "space", "preserve"), parts[i]))); }
            }
            return p;
        }
        var body = new XElement(w + "body");
        foreach (var (line, index) in lines.Select((line, index) => (line, index)))
        {
            if (variant == 13 && index == lines.Count - 1)
                body.Add(new XElement(w + "tbl", new XElement(w + "tr", line.Split('\t').Select(heading => new XElement(w + "tc", P(heading), P(""))))));
            else if (variant is 1 or 2 && index is > 1 and < 12)
                body.Add(new XElement(w + "tbl", new XElement(w + "tr", new XElement(w + "tc", P(line)))));
            else body.Add(P(line));
        }
        body.Add(new XElement(w + "sectPr", new XElement(w + "pgSz", new XAttribute(w + "w", "11906"), new XAttribute(w + "h", "16838")),
            new XElement(w + "pgMar", new XAttribute(w + "left", "1440"), new XAttribute(w + "right", "1440"), new XAttribute(w + "top", "1440"), new XAttribute(w + "bottom", "1440"))));
        using var output = new MemoryStream();
        using (var zip = new ZipArchive(output, ZipArchiveMode.Create, true))
        {
            void Add(string path, string value) { using var writer = new StreamWriter(zip.CreateEntry(path).Open(), new UTF8Encoding(false)); writer.Write(value); }
            Add("[Content_Types].xml", "<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Override PartName=\"/word/document.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml\"/></Types>");
            Add("_rels/.rels", "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"r1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"word/document.xml\"/></Relationships>");
            Add("word/document.xml", new XElement(w + "document", body).ToString());
        }
        return output.ToArray();
    }

    internal static Dictionary<string, object?> Values() => new()
    {
        ["Owner.FullName"] = "Nguyễn Chủ Nhà (MINH HỌA)",
        ["Tenant.FullName"] = "Trần Người Thuê (MINH HỌA)",
        ["Owner.DateOfBirth"] = new DateOnly(1980, 1, 2),
        ["Tenant.DateOfBirth"] = new DateOnly(2000, 3, 4),
        ["Owner.CitizenNumber"] = "000000000001",
        ["Tenant.CitizenNumber"] = "000000000002",
        ["Owner.IdentityIssueDate"] = new DateOnly(2020, 5, 6),
        ["Tenant.IdentityIssueDate"] = new DateOnly(2021, 7, 8),
        ["Owner.IdentityIssuePlace"] = "Nơi cấp chủ nhà minh họa",
        ["Tenant.IdentityIssuePlace"] = "Nơi cấp người thuê minh họa",
        ["Owner.Address"] = "Địa chỉ thường trú chủ nhà minh họa",
        ["Tenant.Address"] = "Địa chỉ thường trú người thuê minh họa",
        ["Owner.Phone"] = "0000000000",
        ["Tenant.Phone"] = "0000000000",
        ["Document.Date"] = new DateOnly(2026, 12, 3),
        ["Document.SigningPlace"] = "Địa chỉ cơ sở minh họa",
        ["Location.Address"] = "Địa chỉ cơ sở minh họa",
        ["Room.Number"] = "P-01",
        ["Contract.StartDate"] = new DateOnly(2026, 12, 5),
        ["Contract.EndDate"] = new DateOnly(2027, 12, 4),
        ["Contract.MonthlyRent"] = 2300000m,
        ["Contract.SecurityDeposit"] = 2300000m,
        ["Contract.PaymentTerms"] = "Chuyển khoản",
        ["Utilities.ElectricityRate"] = 3500m,
        ["Utilities.WaterRate"] = 50000m,
        ["Utilities.WaterUnit"] = "person"
    };

}
