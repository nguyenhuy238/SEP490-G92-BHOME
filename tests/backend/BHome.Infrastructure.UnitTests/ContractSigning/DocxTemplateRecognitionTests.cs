using System.IO.Compression;
using BHome.Application.Contracts;
using System.Globalization;
using System.Text;
using System.Xml.Linq;
using BHome.Domain.TenantContracts;
using BHome.Infrastructure.Contracts.TemplateEngine;

namespace BHome.Infrastructure.UnitTests.ContractSigning;

public sealed class DocxTemplateRecognitionTests
{
    [Theory]
    [InlineData(ContractKind.Main, "paragraphs")]
    [InlineData(ContractKind.Holding, "table")]
    public void UploadNormalizesOrdinaryWordAndPreservesValidTemplateBytes(ContractKind kind, string shape)
    {
        var source = BuildSample(kind, shape);
        var prepared = BHome.Infrastructure.Contracts.ContractTemplateManagementService.PrepareUpload(source, kind);
        Assert.Empty(prepared.Issues);
        Assert.True(new DocxTemplateValidator().Validate(prepared.Bytes, kind).IsValid);
        Assert.Contains("{{Contract.MonthlyRent}}", ReadText(prepared.Bytes));
        var repeated = BHome.Infrastructure.Contracts.ContractTemplateManagementService.PrepareUpload(prepared.Bytes, kind);
        Assert.Empty(repeated.Issues);
        Assert.Equal(prepared.Bytes, repeated.Bytes);
    }

    [Theory]
    [InlineData("ambiguous")]
    [InlineData("image")]
    [InlineData("repository-real")]
    public void UploadKeepsUnresolvedOrUnsafeSourceUnchanged(string shape)
    {
        var source = BuildSample(ContractKind.Main, shape);
        var prepared = BHome.Infrastructure.Contracts.ContractTemplateManagementService.PrepareUpload(source, ContractKind.Main);
        Assert.NotEmpty(prepared.Issues);
        Assert.Equal(source, prepared.Bytes);
        Assert.DoesNotContain(prepared.Issues, x => x.Code == "placeholder_required");
        if (shape == "ambiguous") Assert.Contains(prepared.Issues, x => x.Code == "recognition_ambiguous");
    }

    private static readonly XNamespace W = DocxTemplateValidator.W;
    private static readonly XNamespace R = DocxTemplateValidator.R;
    private static readonly XNamespace Rel = "http://schemas.openxmlformats.org/package/2006/relationships";

    public static TheoryData<string, ContractKind, string, bool> OrdinaryContracts => new()
    {
        { "Main paragraphs with dotted blanks", ContractKind.Main, "paragraphs", true },
        { "Main label/value table", ContractKind.Main, "table", true },
        { "Holding multi-section table", ContractKind.Holding, "table", true },
        { "Main mixed paragraphs and table", ContractKind.Main, "mixed", true },
        { "Holding compact personal form", ContractKind.Holding, "compact", true },
        { "Main long document with fixed clauses", ContractKind.Main, "fixed", true },
        { "Main alias punctuation and underscore blanks", ContractKind.Main, "underscores", true },
        { "Holding reordered party sections", ContractKind.Holding, "reordered", true },
        { "Main where Bên A is tenant and Bên B is owner", ContractKind.Main, "role-reversed", true },
        { "Main with linked header and footer", ContractKind.Main, "header-footer", true },
        { "Main ambiguous generic address", ContractKind.Main, "ambiguous", false },
        { "Holding with unsupported image structure", ContractKind.Holding, "image", false },
        { "Repository ordinary rental agreement", ContractKind.Main, "repository-real", false }
    };

    [Theory]
    [MemberData(nameof(OrdinaryContracts))]
    public void AnalyzesOrdinaryDocxCorpus(string name, ContractKind kind, string shape, bool expectedAccepted)
    {
        var source = BuildSample(kind, shape);
        Assert.DoesNotContain("{{", ReadText(source));
        if (shape == "role-reversed")
        {
            using var roleZip = new ZipArchive(new MemoryStream(source));
            var roleXml = DocxTemplateValidator.Read(roleZip.GetEntry("word/document.xml")!);
            var roleText = string.Join("\n", roleXml.Descendants(W + "p").Select(DocxTemplateValidator.Text));
            var method = typeof(DocxTemplateRecognitionEngine).GetMethod("ResolvePartyRoles", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Static)!;
            Assert.Equal("PartyRoles { OwnerIsA = False, TenantIsA = True }", method.Invoke(null, new object[] { roleText })?.ToString());
        }
        var result = new DocxTemplateRecognitionEngine().Analyze(source, kind);
        Assert.True(expectedAccepted == result.IsValid, name + " | errors: " + string.Join(",", result.Validation.Errors.Select(x => x.Code + "/" + x.Placeholder)) + " | issues: " + string.Join(",", result.RecognitionIssues.Select(x => x.Code)));
        if (expectedAccepted)
        {
            Assert.True(result.Validation.IsValid, name + ": " + string.Join(",", result.Validation.Errors.Select(e => e.Code + "/" + e.Placeholder)));
            Assert.Contains("Signature.Owner", result.RecognizedFields.Select(x => x.CanonicalKey));
            Assert.Contains("Signature.Tenant", result.RecognizedFields.Select(x => x.CanonicalKey));
            var expectedKeys = ContractPlaceholderCatalog.All.Where(x => x.Kinds.Contains(kind) && x.RequiredInTemplate).Select(x => x.Key).ToHashSet(StringComparer.Ordinal);
            if (shape == "header-footer") expectedKeys.Add("Owner.Phone");
            Assert.True(expectedKeys.SetEquals(result.Validation.Placeholders), name + ": recognized key set differs from required input labels.");
        }
        else if (shape == "ambiguous")
        {
            Assert.Contains(result.RecognitionIssues, x => x.Code == "recognition_ambiguous");
            Assert.Contains("Địa chỉ: _______", ReadText(result.NormalizedDocx));
        }
        else if (shape == "repository-real")
        {
            Assert.Contains(result.Validation.Errors, x => x.Code == "placeholder_required");
            Assert.NotEmpty(result.RecognizedFields);
            var recognized = result.RecognizedFields.Select(x => x.CanonicalKey).ToHashSet(StringComparer.Ordinal);
            Assert.Contains("Owner.FullName", recognized);
            Assert.Contains("Tenant.FullName", recognized);
            Assert.Contains("Owner.Address", recognized);
            Assert.Contains("Tenant.Address", recognized);
            Assert.Contains("Owner.CitizenNumber", recognized);
            Assert.Contains("Tenant.CitizenNumber", recognized);
            Assert.Contains("Owner.Phone", recognized);
            Assert.Contains("Tenant.Phone", recognized);
            Assert.Contains("Contract.MonthlyRent", recognized);
            Assert.Contains("Contract.PaymentTerms", recognized);
            Assert.Contains("Utilities.ElectricityRate", recognized);
            Assert.Contains("Utilities.WaterRate", recognized);
            Assert.Contains("Owner.DateOfBirth", recognized);
            Assert.Contains("Tenant.DateOfBirth", recognized);
            Assert.Contains("Owner.IdentityIssueDate.Day", recognized);
            Assert.Contains("Tenant.IdentityIssueDate.Day", recognized);
            Assert.Contains("Owner.IdentityIssuePlace", recognized);
            Assert.DoesNotContain(result.Validation.Errors, error => error.Placeholder is "Contract.Id" or "Location.Name" or "Contract.Terms");
        }
        else
        {
            Assert.Contains(result.Validation.Errors, x => x.Code == "docx_structure_unsupported");
        }
    }

    [Theory]
    [InlineData(ContractKind.Main, "paragraphs", "Contract.MonthlyRent")]
    [InlineData(ContractKind.Holding, "table", "Holding.DepositAmount")]
    public void PlacesRecognizedValuesAtTheirLabeledLocations(ContractKind kind, string shape, string key)
    {
        var result = new DocxTemplateRecognitionEngine().Analyze(BuildSample(kind, shape), kind);
        Assert.True(result.IsValid, string.Join(",", result.Validation.Errors.Select(e => e.Code)));
        Assert.Contains(result.RecognizedFields, x => x.CanonicalKey == key);
        var text = ReadText(result.NormalizedDocx);
        Assert.Contains("{{" + key + "}}", text);
        var fieldLabel = ContractPlaceholderAliases.Presentation(key)!.Label;
        if (shape == "table")
        {
            var matchingRow = ReadDocument(result.NormalizedDocx).Descendants(W + "tr").Single(row =>
                string.Concat(row.Elements(W + "tc").First().Descendants(W + "t").Select(x => x.Value)) == fieldLabel);
            Assert.Contains("{{" + key + "}}", string.Concat(matchingRow.Elements(W + "tc").Skip(1).First().Descendants(W + "t").Select(x => x.Value)));
        }
        else
        {
            Assert.Contains(ReadDocument(result.NormalizedDocx).Descendants(W + "p"), p => DocxTemplateValidator.Text(p).Contains("{{" + key + "}}", StringComparison.Ordinal) && DocxTemplateValidator.Text(p).StartsWith(fieldLabel, StringComparison.Ordinal));
        }
        Assert.DoesNotContain("{{", ReadText(BuildSample(kind, shape)));
    }

    [Theory]
    [InlineData(ContractKind.Main, "paragraphs", "Owner.CitizenNumber")]
    [InlineData(ContractKind.Holding, "table", "Tenant.Address")]
    public void MissingRequiredOrdinaryFieldIsRejected(ContractKind kind, string shape, string key)
    {
        var source = BuildSample(kind, shape, key);
        var result = new DocxTemplateRecognitionEngine().Analyze(source, kind);
        Assert.False(result.IsValid);
        Assert.Contains(result.Validation.Errors, x => x.Code == "placeholder_required" && x.Placeholder == key);
    }

    [Fact]
    public void PreservesFixedLegalAndFinancialTextOutsideRecognizedBlankSpans()
    {
        const string fixedTerm = "Tiền thuê cố định trong ví dụ là 5.000.000 đồng/tháng; không được tự thay đổi.";
        var result = new DocxTemplateRecognitionEngine().Analyze(BuildSample(ContractKind.Main, "fixed"), ContractKind.Main);
        Assert.True(result.IsValid, string.Join(",", result.Validation.Errors.Select(e => e.Code)));
        Assert.Contains(fixedTerm, ReadText(result.NormalizedDocx));
    }

    [Fact]
    public void UsesExplicitPartyHeadingForGenericFieldsThenDropsStaleContext()
    {
        var result = new DocxTemplateRecognitionEngine().Analyze(BuildSample(ContractKind.Main, "context"), ContractKind.Main);
        Assert.True(result.IsValid, string.Join(",", result.Validation.Errors.Select(e => e.Code)));
        Assert.Contains("Owner.FullName", result.RecognizedFields.Select(x => x.CanonicalKey));
        Assert.Contains("Owner.CitizenNumber", result.RecognizedFields.Select(x => x.CanonicalKey));
        Assert.DoesNotContain("recognition_ambiguous", result.RecognitionIssues.Select(x => x.Code));
    }

    [Theory]
    [InlineData("Số CCCD chủ nhà", "Owner.CitizenNumber")]
    [InlineData("so cccd chu nha", "Owner.CitizenNumber")]
    [InlineData("  GIÁ   THUÊ  ", "Contract.MonthlyRent")]
    [InlineData("BÊN THUÊ", "Tenant.FullName")]
    public void ResolvesVietnameseAliasesWithAndWithoutDiacritics(string alias, string expectedKey) =>
        Assert.Equal(expectedKey, ContractPlaceholderAliases.Resolve(alias)?.Key);

    private static byte[] BuildSample(ContractKind kind, string shape, string? omittedKey = null)
    {
        if (shape == "repository-real")
            return File.ReadAllBytes(Path.Combine(DynamicDocxEngineTests.Root(), "docs/mau-hop-dong-thue-nha-tro-ngan-gon.docx"));

        var fields = ContractPlaceholderCatalog.All.Where(x => x.Kinds.Contains(kind) && x.RequiredInTemplate && x.Key != omittedKey).ToArray();
        var paragraphs = fields.SelectMany(field =>
        {
            var label = ContractPlaceholderAliases.Presentation(field.Key)!.Label;
            if (shape == "compact") label = RemoveVietnameseMarks(label);
            var blank = shape == "underscores" ? "__________" : shape == "compact" ? "...." : "................";
            if (shape == "context" && field.Key == "Owner.FullName") return new[] { P("Bên cho thuê"), P("Họ tên : " + blank) };
            if (shape == "context" && field.Key == "Owner.CitizenNumber") return new[] { P("Số CCCD : " + blank) };
            if (shape == "role-reversed" && field.Key == "Owner.FullName") return new[] { P("Bên A là người thuê"), P("Bên B là chủ nhà"), P("Bên B: " + blank) };
            if (shape == "role-reversed" && field.Key == "Tenant.FullName") return new[] { P("Bên A: " + blank) };
            return new[] { P(label + " : " + blank) };
        }).ToArray();
        var body = new XElement(W + "body");
        if (shape == "table")
        {
            body.Add(new XElement(W + "tbl", fields.Select(field => new XElement(W + "tr",
                Cell(ContractPlaceholderAliases.Presentation(field.Key)!.Label), Cell("")))));
        }
        else if (shape == "mixed")
        {
            foreach (var (paragraph, index) in paragraphs.Select((p, i) => (p, i)))
            {
                if (index % 2 == 0) body.Add(paragraph);
                else body.Add(new XElement(W + "tbl", new XElement(W + "tr", Cell(DocxTemplateValidator.Text(paragraph)), Cell(""))));
            }
        }
        else if (shape == "reordered")
        {
            body.Add(paragraphs.Reverse());
        }
        else body.Add(paragraphs);

        if (shape == "fixed") body.Add(P("Tiền thuê cố định trong ví dụ là 5.000.000 đồng/tháng; không được tự thay đổi."));
        if (shape == "ambiguous") body.Add(P("Địa chỉ: _______"));
        if (shape == "image") body.Add(new XElement(W + "p", new XElement(W + "r", new XElement(W + "drawing"))));

        using var output = new MemoryStream();
        using (var zip = new ZipArchive(output, ZipArchiveMode.Create, true))
        {
            void Add(string path, string value)
            {
                using var writer = new StreamWriter(zip.CreateEntry(path).Open(), new UTF8Encoding(false));
                writer.Write(value);
            }
            Add("[Content_Types].xml", "<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Override PartName=\"/word/document.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml\"/></Types>");
            Add("_rels/.rels", $"<Relationships xmlns=\"{Rel}\"><Relationship Id=\"r1\" Type=\"{R}/officeDocument\" Target=\"word/document.xml\"/></Relationships>");
            var section = new XElement(W + "sectPr");
            if (shape == "header-footer")
            {
                section.Add(new XElement(W + "headerReference", new XAttribute(W + "type", "default"), new XAttribute(R + "id", "header")));
                section.Add(new XElement(W + "footerReference", new XAttribute(W + "type", "default"), new XAttribute(R + "id", "footer")));
            }
            body.Add(section);
            Add("word/document.xml", new XElement(W + "document", body).ToString(SaveOptions.DisableFormatting));
            if (shape == "header-footer")
            {
                Add("word/_rels/document.xml.rels", $"<Relationships xmlns=\"{Rel}\"><Relationship Id=\"header\" Type=\"{R}/header\" Target=\"header1.xml\"/><Relationship Id=\"footer\" Type=\"{R}/footer\" Target=\"footer1.xml\"/></Relationships>");
                Add("word/header1.xml", new XElement(W + "hdr", P("Số điện thoại chủ nhà: ______")).ToString(SaveOptions.DisableFormatting));
                Add("word/footer1.xml", new XElement(W + "ftr", P("Trang dành cho các bên ký hợp đồng.")).ToString(SaveOptions.DisableFormatting));
            }
        }
        return output.ToArray();
    }

    private static XElement Cell(string value) => new(W + "tc", P(value));
    private static XElement P(string text) => new(W + "p", new XElement(W + "r", new XElement(W + "t", text)));
    private static string RemoveVietnameseMarks(string value)
    {
        var decomposed = value.Normalize(NormalizationForm.FormD);
        var output = new StringBuilder(decomposed.Length);
        foreach (var c in decomposed)
        {
            if (CharUnicodeInfo.GetUnicodeCategory(c) is UnicodeCategory.NonSpacingMark or UnicodeCategory.SpacingCombiningMark or UnicodeCategory.EnclosingMark) continue;
            output.Append(c is 'đ' or 'Đ' ? 'd' : c);
        }
        return output.ToString().Normalize(NormalizationForm.FormC);
    }
    private static string ReadText(byte[] bytes)
    {
        return string.Concat(ReadDocument(bytes).Descendants(W + "t").Select(x => x.Value));
    }
    private static XDocument ReadDocument(byte[] bytes)
    {
        using var zip = new ZipArchive(new MemoryStream(bytes));
        return DocxTemplateValidator.Read(zip.GetEntry("word/document.xml")!);
    }
}
