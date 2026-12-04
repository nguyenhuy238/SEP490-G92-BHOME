using System.IO.Compression;
using System.Text;
using System.Xml.Linq;
using BHome.Domain.TenantContracts;
using BHome.Infrastructure.Contracts.TemplateEngine;

namespace BHome.Infrastructure.UnitTests.ContractSigning;

public sealed class DynamicDocxEngineTests
{
    private static readonly XNamespace W = DocxTemplateValidator.W;
    private static readonly XNamespace R = DocxTemplateValidator.R;
    private static readonly XNamespace Rel = "http://schemas.openxmlformats.org/package/2006/relationships";
    private static XElement P(string text) => new(W + "p", new XElement(W + "r", new XElement(W + "t", text)));
    private static byte[] Package(Action<XElement>? change = null, bool headerFooter = false)
    {
        var body = new XElement(W + "body", ContractPlaceholderCatalog.All.Where(f => f.Kinds.Contains(ContractKind.Main) && f.RequiredInTemplate).Select(f => P("{{" + f.Key + "}}")));
        change?.Invoke(body);
        using var output = new MemoryStream();
        using (var zip = new ZipArchive(output, ZipArchiveMode.Create, true))
        {
            void Add(string path, string value) { using var writer = new StreamWriter(zip.CreateEntry(path).Open(), new UTF8Encoding(false)); writer.Write(value); }
            Add("[Content_Types].xml", "<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Override PartName=\"/word/document.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml\"/></Types>");
            Add("_rels/.rels", $"<Relationships xmlns=\"{Rel}\"><Relationship Id=\"r1\" Type=\"{R}/officeDocument\" Target=\"word/document.xml\"/></Relationships>");
            if (headerFooter)
            {
                body.Add(new XElement(W + "sectPr", new XElement(W + "headerReference", new XAttribute(R + "id", "h")), new XElement(W + "footerReference", new XAttribute(R + "id", "f"))));
                Add("word/_rels/document.xml.rels", $"<Relationships xmlns=\"{Rel}\"><Relationship Id=\"h\" Type=\"{R}/header\" Target=\"header1.xml\"/><Relationship Id=\"f\" Type=\"{R}/footer\" Target=\"footer1.xml\"/></Relationships>");
                Add("word/header1.xml", new XElement(W + "hdr", P("Header {{Owner.Phone}}")).ToString());
                Add("word/footer1.xml", new XElement(W + "ftr", P("Footer {{Tenant.Phone}}")).ToString());
            }
            Add("word/document.xml", new XElement(W + "document", body).ToString());
        }
        return output.ToArray();
    }
    private static Dictionary<string, object?> Values(ContractKind kind = ContractKind.Main) => ContractPlaceholderCatalog.All.Where(f => f.Kinds.Contains(kind) && f.Type != PlaceholderType.Signature)
        .ToDictionary(f => f.Key, f => (object?)(f.Type switch
        {
            PlaceholderType.Date => (object)(f.Key == "Holding.ExpiresAt" ? new DateTimeOffset(2026, 12, 1, 18, 0, 0, TimeSpan.Zero) : new DateOnly(2026, 12, 1)),
            PlaceholderType.Currency => 2300000m,
            PlaceholderType.List => Array.Empty<string>(),
            _ => "DỮ LIỆU KIỂM THỬ"
        }));
    private static XDocument Xml(byte[] bytes, string path = "word/document.xml")
    { using var zip = new ZipArchive(new MemoryStream(bytes)); return DocxTemplateValidator.Read(zip.GetEntry(path)!); }
    private static string Text(byte[] bytes, string path = "word/document.xml") => string.Concat(Xml(bytes, path).Descendants(W + "t").Select(n => n.Value));

    [Fact]
    public void ReplacesSplitRunsMultipleTokensAndPreservesFormattingAndOriginalBytes()
    {
        var template = Package(body => body.Add(new XElement(W + "p", new XElement(W + "pPr", new XElement(W + "jc", new XAttribute(W + "val", "center"))),
            new XElement(W + "r", new XElement(W + "rPr", new XElement(W + "b")), new XElement(W + "t", "Trước {{Tenant.")),
            new XElement(W + "r", new XElement(W + "rPr", new XElement(W + "i")), new XElement(W + "t", "FullName}} giữa {{Owner.FullName}} sau")))));
        var original = template.ToArray(); var values = Values(); values["Tenant.FullName"] = "Người thuê <Tổng hợp> & Tiếng Việt";
        var result = new DocxPlaceholderProcessor().Process(template, ContractKind.Main, values).Bytes;
        Assert.Equal(original, template);
        Assert.Contains("Trước Người thuê <Tổng hợp> & Tiếng Việt giữa DỮ LIỆU KIỂM THỬ sau", Text(result));
        Assert.NotEmpty(Xml(result).Descendants(W + "b")); Assert.NotEmpty(Xml(result).Descendants(W + "i"));
        Assert.Equal("center", (string?)Xml(result).Descendants(W + "jc").Single().Attribute(W + "val"));
        Assert.DoesNotContain("{{", Text(result));
    }
    [Fact]
    public void ReplacesTablesLinkedHeadersFootersMultilineAndLists()
    {
        var template = Package(b => b.Add(new XElement(W + "tbl", new XElement(W + "tr", new XElement(W + "tc", P("{{Occupants.Names}}"), P("{{Charges.Additional}}"))))), true);
        var values = Values(); values["Occupants.Names"] = new[] { "Thành viên A", "Thành viên B" }; values["Contract.Terms"] = "Dòng 1\r\nDòng 2";
        var result = new DocxPlaceholderProcessor().Process(template, ContractKind.Main, values).Bytes;
        Assert.Contains("Thành viên A", Text(result)); Assert.Contains("Thành viên B", Text(result));
        Assert.NotEmpty(Xml(result).Descendants(W + "br"));
        Assert.Contains("Header DỮ LIỆU KIỂM THỬ", Text(result, "word/header1.xml")); Assert.Contains("Footer DỮ LIỆU KIỂM THỬ", Text(result, "word/footer1.xml"));
    }
    [Theory]
    [InlineData("{{Unknown.Field}}", "placeholder_unsupported")]
    [InlineData("{{Holding.DepositAmount}}", "placeholder_contract_kind_invalid")]
    [InlineData("{{Tenant.FullName}", "placeholder_syntax_invalid")]
    [InlineData("{{Tenant.FullName|script}}", "placeholder_syntax_invalid")]
    public void RejectsBadPlaceholders(string text, string code) => Assert.Contains(new DocxTemplateValidator().Validate(Package(b => b.Add(P(text))), ContractKind.Main).Errors, e => e.Code == code);
    [Fact]
    public void ResolvesVietnameseAndSpacedAliasesToCanonicalCatalogKey()
    {
        var result = new DocxTemplateValidator().Validate(Package(b => b.Add(P("{{  Họ tên người thuê  }}"))), ContractKind.Main);
        Assert.True(result.IsValid, string.Join(",", result.Errors.Select(x => x.Code)));
        Assert.Contains("Tenant.FullName", result.Placeholders);
    }
    [Theory]
    [InlineData("Owner.FullName", "placeholder_required")]
    [InlineData("Signature.Owner", "placeholder_required")]
    public void ReportsMissingFields(string key, string code)
    {
        var template = Package(b => b.Elements().Single(p => p.Value == "{{" + key + "}}").Remove());
        Assert.Contains(new DocxTemplateValidator().Validate(template, ContractKind.Main).Errors, e => e.Code == code && e.Placeholder == key);
    }
    [Fact]
    public void RejectsDuplicateAndInlineSignatureAnchors()
    {
        Assert.Contains(new DocxTemplateValidator().Validate(Package(b => b.Add(P("{{Signature.Owner}}"))), ContractKind.Main).Errors, e => e.Code == "signature_anchor_duplicate");
        Assert.Contains(new DocxTemplateValidator().Validate(Package(b => b.Add(P("Ký: {{Signature.Tenant}}"))), ContractKind.Main).Errors, e => e.Code == "signature_anchor_location_invalid");
    }
    [Theory]
    [InlineData("Charges.Additional")]
    [InlineData("Occupants.Names")]
    public void DoesNotSilentlyOmitPopulatedLists(string key)
    {
        var values = Values(); values[key] = new[] { "Nội dung phải hiển thị" };
        var ex = Assert.Throws<TemplateEngineException>(() => new DocxPlaceholderProcessor().Process(Package(), ContractKind.Main, values));
        Assert.Contains(ex.Errors, e => e.Code == "placeholder_data_would_be_omitted" && e.Placeholder == key);
    }
    [Fact]
    public void FormatsDatesCurrencyAndOptionalValuesWithoutInventingAmounts()
    {
        var values = Values(); values["Tenant.Phone"] = null; values["Contract.MonthlyRent"] = 1234567m;
        var bytes = new DocxPlaceholderProcessor().Process(Package(b => b.Add(P("{{Tenant.Phone}}"), P("{{Tenant.IdentityIssuePlace}}"))), ContractKind.Main, values).Bytes;
        Assert.Contains("1.234.567", Text(bytes)); Assert.Contains("01/12/2026", Text(bytes)); Assert.Contains("Chưa cung cấp", Text(bytes));
        values["Contract.MonthlyRent"] = "1234567";
        Assert.Contains(Assert.Throws<TemplateEngineException>(() => new DocxPlaceholderProcessor().Process(Package(), ContractKind.Main, values)).Errors, e => e.Code == "placeholder_data_type_invalid");
    }
    [Fact]
    public void RejectsMissingDataAndInjectedTemplateSyntax()
    {
        var values = Values(); values["Owner.FullName"] = null;
        Assert.Contains(Assert.Throws<TemplateEngineException>(() => new DocxPlaceholderProcessor().Process(Package(), ContractKind.Main, values)).Errors, e => e.Code == "placeholder_data_required");
        values["Owner.FullName"] = "{{Signature.Owner}}";
        Assert.Contains(Assert.Throws<TemplateEngineException>(() => new DocxPlaceholderProcessor().Process(Package(), ContractKind.Main, values)).Errors, e => e.Code == "placeholder_data_invalid");
    }
    [Theory]
    [InlineData("txbxContent")]
    [InlineData("object")]
    [InlineData("sdt")]
    [InlineData("instrText")]
    [InlineData("ins")]
    public void RejectsUnsupportedWordStructures(string element) => Assert.Contains(new DocxTemplateValidator().Validate(Package(b => b.Add(new XElement(W + element))), ContractKind.Main).Errors, e => e.Code == "docx_structure_unsupported");
    [Fact]
    public void RejectsInvalidXmlZipExternalRelationshipsAndExpandedPayloads()
    {
        Assert.False(new DocxTemplateValidator().Validate([1, 2, 3], ContractKind.Main).IsValid);
        Assert.Equal("docx_upload_too_large", new DocxTemplateValidator().Validate(new byte[DocxTemplateValidator.MaxUploadBytes + 1], ContractKind.Main).Errors[0].Code);
        using var output = new MemoryStream(); output.Write(Package());
        using (var zip = new ZipArchive(output, ZipArchiveMode.Update, true))
        {
            using var writer = new StreamWriter(zip.CreateEntry("word/_rels/document.xml.rels").Open());
            writer.Write($"<Relationships xmlns=\"{Rel}\"><Relationship Id=\"evil\" Type=\"{R}/hyperlink\" Target=\"https://example.invalid\" TargetMode=\"External\"/></Relationships>");
        }
        Assert.Contains(new DocxTemplateValidator().Validate(output.ToArray(), ContractKind.Main).Errors, e => e.Code == "docx_external_relationship");
        using var bad = new MemoryStream(); bad.Write(Package());
        using (var zip = new ZipArchive(bad, ZipArchiveMode.Update, true))
        { using var writer = new StreamWriter(zip.CreateEntry("evil.xml").Open()); writer.Write("<!DOCTYPE x [<!ENTITY a SYSTEM 'file:///private'>]><x>&a;</x>"); }
        Assert.Contains(new DocxTemplateValidator().Validate(bad.ToArray(), ContractKind.Main).Errors, e => e.Code == "docx_package_invalid");
        using var bomb = new MemoryStream(); bomb.Write(Package());
        using (var zip = new ZipArchive(bomb, ZipArchiveMode.Update, true))
        { using var stream = zip.CreateEntry("large.xml").Open(); stream.Write(new byte[9 * 1024 * 1024]); }
        Assert.Contains(new DocxTemplateValidator().Validate(bomb.ToArray(), ContractKind.Main).Errors, e => e.Code == "docx_expanded_too_large");
    }
    internal static string Root()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "AGENTS.md"))) dir = dir.Parent;
        return dir?.FullName ?? throw new InvalidOperationException("Repository root unavailable.");
    }
    [Fact]
    public void CatalogHasUniqueKeysAndSeparatesDataAndTemplateRequirements()
    {
        Assert.Equal(ContractPlaceholderCatalog.All.Count, ContractPlaceholderCatalog.All.Select(f => f.Key).Distinct().Count());
        var phone = ContractPlaceholderCatalog.Find("Owner.Phone")!;
        Assert.False(phone.RequiredInTemplate); Assert.True(phone.RequiresData(ContractKind.Main));
        Assert.True(ContractPlaceholderCatalog.Find("Tenant.Address")!.RequiresData(ContractKind.Main));
        Assert.False(ContractPlaceholderCatalog.Find("Tenant.Address")!.RequiresData(ContractKind.Holding));
    }
    [Theory]
    [InlineData("word/vbaProject.bin", "docx_unsafe_content")]
    [InlineData("word/embeddings/item.bin", "docx_unsafe_content")]
    [InlineData("../escape.xml", "docx_package_invalid")]
    public void RejectsMacroEmbeddedObjectsAndUnsafeZipPaths(string path, string code)
    {
        using var output = new MemoryStream(); output.Write(Package());
        using (var zip = new ZipArchive(output, ZipArchiveMode.Update, true))
        { using var writer = new StreamWriter(zip.CreateEntry(path).Open()); writer.Write("unsafe"); }
        Assert.Contains(new DocxTemplateValidator().Validate(output.ToArray(), ContractKind.Main).Errors, e => e.Code == code);
    }
    [Fact]
    public void RejectsBadListTypeEvenWhenTemplateOmitsTheList()
    {
        var values = Values(); values["Charges.Additional"] = "Không được bỏ dữ liệu này";
        Assert.Contains(Assert.Throws<TemplateEngineException>(() => new DocxPlaceholderProcessor().Process(Package(), ContractKind.Main, values)).Errors, e => e.Code == "placeholder_data_type_invalid");
    }
    [Fact]
    public void HoldingDeadlineUsesVietnamTimeAndCannotBeSuppliedAsDateOnly()
    {
        var field = ContractPlaceholderCatalog.Find("Holding.ExpiresAt")!;
        Assert.Equal("01:00 02/12/2026", ContractPlaceholderCatalog.Format(field, new DateTimeOffset(2026, 12, 1, 18, 0, 0, TimeSpan.Zero)));
        Assert.Throws<ArgumentException>(() => ContractPlaceholderCatalog.Format(field, new DateOnly(2026, 12, 1)));
    }
    [Theory]
    [InlineData(ContractKind.Main, "main-standard-v1.docx")]
    [InlineData(ContractKind.Holding, "holding-standard-v1.docx")]
    public void BothStandardCandidatesValidateAndRenderWithOnlySyntheticData(ContractKind kind, string file)
    {
        var template = File.ReadAllBytes(Path.Combine(Root(), "src/backend/BHome.Api/Integrations/Contracts/TemplateEngine/Templates", file));
        var validation = new DocxTemplateValidator().Validate(template, kind);
        Assert.True(validation.IsValid, string.Join(';', validation.Errors.Select(e => e.Code + ":" + e.Placeholder)));
        var values = Values(kind);
        if (kind == ContractKind.Holding) { values["Tenant.Address"] = null; values["Tenant.IdentityIssueDate"] = null; }
        var result = new DocxPlaceholderProcessor().Process(template, kind, values);
        Assert.DoesNotContain("{{", Text(result.Bytes)); Assert.Contains(DocxPlaceholderProcessor.OwnerMarker, Text(result.Bytes)); Assert.Contains(DocxPlaceholderProcessor.TenantMarker, Text(result.Bytes));
    }
}
