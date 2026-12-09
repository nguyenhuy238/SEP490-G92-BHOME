using System.IO.Compression;
using System.Xml.Linq;
using BHome.Domain.TenantContracts;
using BHome.Infrastructure.Contracts;
using BHome.Infrastructure.Contracts.TemplateEngine;

namespace BHome.Infrastructure.UnitTests.ContractSigning;

public sealed class DocxRecognitionHardeningTests
{
    private static readonly XNamespace W = DocxTemplateValidator.W;
    private static string Root => DynamicDocxEngineTests.Root();
    private static byte[] Fixture(string id) => File.ReadAllBytes(Directory.GetFiles(Path.Combine(Root, "tests/fixtures/contract-template-phase1/originals"), id + "_*.docx").Single());
    private static XElement P(string text) => new(W + "p", new XElement(W + "r", new XElement(W + "t", text)));
    private static XElement Cell(params XElement[] paragraphs) => new(W + "tc", paragraphs);
    private static XDocument Xml(byte[] source) { using var zip = new ZipArchive(new MemoryStream(source)); return DocxTemplateValidator.Read(zip.GetEntry("word/document.xml")!); }
    private static byte[] Extra(params XElement[] extra)
    {
        using var output = new MemoryStream(); output.Write(File.ReadAllBytes(Path.Combine(Root, "src/backend/BHome.Api/Integrations/Contracts/TemplateEngine/Templates/main-standard-v1.docx")));
        using (var zip = new ZipArchive(output, ZipArchiveMode.Update, true))
        {
            var entry = zip.GetEntry("word/document.xml")!; var xml = DocxTemplateValidator.Read(entry);
            xml.Root!.Element(W + "body")!.Element(W + "sectPr")!.AddBeforeSelf(extra);
            using var stream = entry.Open(); stream.SetLength(0); xml.Save(stream);
        }
        return output.ToArray();
    }

    [Fact]
    public void OriginalTabFixtureIsControlledAndKeepsWordTabs()
    {
        var source = Fixture("12");
        var result = new DocxTemplateRecognitionEngine().Analyze(source, ContractKind.Main);
        Assert.Contains(result.RecognizedFields, f => f.CanonicalKey == "Owner.CitizenNumber");
        Assert.Contains(result.RecognizedFields, f => f.CanonicalKey == "Contract.Id");
        var before = Xml(source).Descendants(W + "p").Take(34).ToArray();
        var after = Xml(result.NormalizedDocx).Descendants(W + "p").Take(34).ToArray();
        for (var i = 0; i < before.Length; i++) Assert.Equal(before[i].Descendants(W + "tab").Count(), after[i].Descendants(W + "tab").Count());
        var prepared = ContractTemplateManagementService.PrepareUpload(source, ContractKind.Main);
        Assert.NotEmpty(prepared.Issues); // Genuine missing payment/utility fields must still block.
        Assert.Equal(source, prepared.Bytes);
    }

    [Theory]
    [InlineData("CHỦ NHÀ")]
    [InlineData("KHÁCH THUÊ")]
    [InlineData("BÊN CHO THUÊ")]
    [InlineData("BÊN THUÊ")]
    public void PartyTitlesAreNeverValueSlots(string heading)
    {
        var result = new DocxTemplateRecognitionEngine().Analyze(Extra(P(heading), P("Họ và tên: ______")), ContractKind.Main);
        Assert.Contains(Xml(result.NormalizedDocx).Descendants(W + "p"), p => DocxTemplateValidator.Text(p) == heading);
        Assert.DoesNotContain(Xml(result.NormalizedDocx).Descendants(W + "p"), p => DocxTemplateValidator.Text(p).StartsWith(heading + "{{", StringComparison.Ordinal));
    }

    [Theory]
    [InlineData("04")]
    [InlineData("18")]
    [InlineData("22")]
    public void OriginalStaticClausesAndRunPropertiesSurviveNormalization(string id)
    {
        var source = Fixture(id); var original = Xml(source);
        var result = Xml(new DocxTemplateRecognitionEngine().Analyze(source, ContractKind.Main).NormalizedDocx);
        var after = result.Descendants(W + "p").Select(DocxTemplateValidator.Text).ToArray();
        foreach (var p in original.Descendants(W + "p").Where(p => !DocxTemplateValidator.Text(p).Contains('…') && !DocxTemplateValidator.Text(p).Contains('_')))
            Assert.Contains(DocxTemplateValidator.Text(p), after);
        foreach (var name in new[] { "b", "i", "u", "jc" })
            Assert.True(result.Descendants(W + name).Count() >= original.Descendants(W + name).Count(), name);
    }

    [Theory]
    [InlineData("20", "Mã thẻ cư dân")]
    [InlineData("20", "Diện tích ban công")]
    [InlineData("24", "Họ tên người bảo lãnh")]
    [InlineData("24", "CCCD người bảo lãnh")]
    public void OriginalUnsupportedFieldsHaveExactBlockingSourceMetadata(string id, string quote)
    {
        var result = new DocxTemplateRecognitionEngine().Analyze(Fixture(id), ContractKind.Main);
        var issue = Assert.Single(result.RecognitionIssues, i => i.OriginalText?.StartsWith(quote, StringComparison.Ordinal) == true);
        Assert.Equal("recognition_data_unavailable", issue.Code); Assert.True(issue.Blocking);
        Assert.NotNull(issue.Start); Assert.NotNull(issue.End); Assert.NotNull(issue.Order);
        Assert.Contains(quote, issue.OriginalText![issue.Start!.Value..issue.End!.Value]);
        Assert.False(result.IsValid);
    }

    [Fact]
    public void GuarantorBlankBlocksEvenWhenEveryRequiredFieldIsPresent()
    {
        var source = Extra(P("Họ tên người bảo lãnh: ______"));
        var result = new DocxTemplateRecognitionEngine().Analyze(source, ContractKind.Main);
        Assert.True(result.Validation.IsValid); Assert.False(result.IsValid);
        var prepared = ContractTemplateManagementService.PrepareUpload(source, ContractKind.Main);
        Assert.Contains(prepared.Issues, i => i.Code == "recognition_data_unavailable" && i.Source!.OriginalText.Contains("bảo lãnh"));
        Assert.Equal(source, prepared.Bytes);
    }

    [Fact]
    public void StaticBusinessWordsAreNotUnsupportedDataRequests()
    {
        var result = new DocxTemplateRecognitionEngine().Analyze(Extra(P("Người bảo lãnh liên hệ chủ nhà. Bàn giao theo biên bản riêng. Không được nuôi chó.")), ContractKind.Main);
        Assert.Empty(result.RecognitionIssues); Assert.True(result.IsValid);
    }

    [Fact]
    public void UnknownLabelledBlankCannotHideBehindValidCanonicalFields()
    {
        var result = new DocxTemplateRecognitionEngine().Analyze(Extra(P("Mã giấy phép đặc biệt: ______")), ContractKind.Main);
        Assert.False(result.IsValid);
        Assert.Contains(result.RecognitionIssues, i => i.Reason == "UnresolvedLabelledBlank" && i.OriginalText == "Mã giấy phép đặc biệt: ______");
    }

    [Fact]
    public void UnknownAndGuarantorTableLabelsAreNotMappedToTheCurrentParty()
    {
        var table = new XElement(W + "tbl", new XElement(W + "tr", Cell(P("Họ tên người bảo lãnh")), Cell(P("______"))),
            new XElement(W + "tr", Cell(P("Mã giấy phép đặc biệt")), Cell(P("______"))));
        var result = new DocxTemplateRecognitionEngine().Analyze(Extra(P("BÊN CHO THUÊ"), table), ContractKind.Main);
        Assert.Contains(result.RecognitionIssues, i => i.Reason == "UnsupportedTableBlank" && i.Table is not null && i.Row == 0 && i.Column == 0);
        Assert.Contains(result.RecognitionIssues, i => i.Reason == "UnresolvedTableLabel" && i.Row == 1);
        var last = Xml(result.NormalizedDocx).Descendants(W + "tbl").Last();
        Assert.DoesNotContain("{{Owner.FullName}}", DocxTemplateValidator.Text(last));
    }

    [Fact]
    public void EmptyRunsAndBoundedWhitespacePreserveAdjacentFieldsAndFormatting()
    {
        var p = new XElement(W + "p", new XElement(W + "r", new XElement(W + "t", "Giá thuê:")),
            new XElement(W + "r", new XElement(W + "rPr", new XElement(W + "b")), new XElement(W + "t", "")),
            new XElement(W + "r", new XElement(W + "rPr", new XElement(W + "u")), new XElement(W + "t", "     ")),
            new XElement(W + "r", new XElement(W + "t", "Tiền đặt cọc: ______")));
        var result = new DocxTemplateRecognitionEngine().Analyze(Extra(p), ContractKind.Main);
        var last = Xml(result.NormalizedDocx).Descendants(W + "p").Last(x => DocxTemplateValidator.Text(x).StartsWith("Giá thuê:", StringComparison.Ordinal));
        Assert.Contains("{{Contract.MonthlyRent}}", DocxTemplateValidator.Text(last));
        Assert.Contains("Tiền đặt cọc: {{Contract.SecurityDeposit}}", DocxTemplateValidator.Text(last));
        Assert.NotEmpty(last.Descendants(W + "b")); Assert.NotEmpty(last.Descendants(W + "u"));
    }

    [Fact]
    public void MergedCellsWithoutRoleAreRejectedRatherThanAssignedByColumnOrder()
    {
        var table = new XElement(W + "tbl", new XElement(W + "tr",
            new XElement(W + "tc", new XElement(W + "tcPr", new XElement(W + "gridSpan", new XAttribute(W + "val", "2"))), P("Họ và tên: ______")), Cell(P("______"))));
        var result = new DocxTemplateRecognitionEngine().Analyze(Extra(table), ContractKind.Main);
        Assert.False(result.IsValid);
        Assert.Contains(result.RecognitionIssues, i => i.Table is not null);
    }

    [Fact]
    public void MultipleLabelsAndSegmentedDatesKeepNeighboursAndSeparators()
    {
        var result = new DocxTemplateRecognitionEngine().Analyze(Extra(P("Số hợp đồng: ______ Ngày lập: ____/____/________"),
            P("BÊN CHO THUÊ"), P("Ông/bà: ______ Sinh ngày: ____/____/________"),
            P("CMND số: ______ cấp ngày …/…/…… tại: ______"), P("Có hiệu lực từ ngày …… tháng …… năm 20…… đến hết ngày …/…/……")), ContractKind.Main);
        var text = DocumentRecognitionPolicy.Text(result.NormalizedDocx);
        Assert.Contains("Số hợp đồng: {{Contract.Id}} Ngày lập: {{Document.Date.Day}}/{{Document.Date.Month}}/{{Document.Date.Year}}", text);
        Assert.Contains("CMND số: {{Owner.CitizenNumber}} cấp ngày {{Owner.IdentityIssueDate.Day}}/{{Owner.IdentityIssueDate.Month}}/{{Owner.IdentityIssueDate.Year}} tại: {{Owner.IdentityIssuePlace}}", text);
        Assert.Contains("năm 20{{Contract.StartDate.YearAfter20}} đến hết ngày {{Contract.EndDate.Day}}", text);
        Assert.DoesNotContain(result.RecognitionIssues, i => i.Code == "recognition_overlap");
    }

    [Fact]
    public void HoldingAreaAndLocationOnOneLineUseDistinctSupportedSpans()
    {
        var p = P("Tên cơ sở: ______ Diện tích: ____ m²");
        var fields = ContextualDocxFields.Find(new(p), ContractKind.Holding, "None", out var issues);
        Assert.Empty(issues);
        Assert.Contains(fields, f => f.Key == "Location.Name"); Assert.Contains(fields, f => f.Key == "Room.Area");
        Assert.All(fields, f => Assert.DoesNotContain(':', DocxTemplateValidator.Text(p)[f.Start..f.End]));
    }

    [Fact]
    public void IdentitySynonymRetainsBothPartyScopes()
    {
        var result = new DocxTemplateRecognitionEngine().Analyze(Fixture("17"), ContractKind.Main);
        foreach (var role in new[] { "Owner", "Tenant" })
            foreach (var field in new[] { "CitizenNumber", "IdentityIssueDate", "IdentityIssuePlace", "Address", "Phone" })
                Assert.Contains(result.RecognizedFields, f => f.CanonicalKey == role + "." + field);
    }

    [Fact]
    public void OriginalLabelValueTableUsesSectionAndActualParagraphIndices()
    {
        var result = new DocxTemplateRecognitionEngine().Analyze(Fixture("15"), ContractKind.Main);
        foreach (var role in new[] { "Owner", "Tenant" })
            foreach (var field in new[] { "FullName", "DateOfBirth", "CitizenNumber", "IdentityIssueDate", "IdentityIssuePlace", "Address", "Phone" })
                Assert.Contains(result.RecognizedFields, f => f.CanonicalKey == role + "." + field);
        Assert.Contains(result.RecognizedFields, f => f.CanonicalKey == "Owner.FullName" && f.Order == 6);
        Assert.Contains("{{Tenant.CitizenNumber}}", DocumentRecognitionPolicy.Text(result.NormalizedDocx));
    }

    [Fact]
    public void ParallelPartyColumnsDoNotLeakRolesAcrossRows()
    {
        var table = new XElement(W + "tbl",
            new XElement(W + "tr", Cell(P("BÊN CHO THUÊ")), Cell(P("BÊN THUÊ"))),
            new XElement(W + "tr", Cell(P("Họ và tên: ______")), Cell(P("Họ và tên: ______"))),
            new XElement(W + "tr", Cell(P("Số định danh cá nhân: ______")), Cell(P("Số định danh cá nhân: ______"))));
        var result = new DocxTemplateRecognitionEngine().Analyze(Extra(table), ContractKind.Main);
        var rows = Xml(result.NormalizedDocx).Descendants(W + "tbl").Last().Elements(W + "tr").ToArray();
        Assert.Contains("{{Owner.FullName}}", DocxTemplateValidator.Text(rows[1].Elements(W + "tc").First()));
        Assert.Contains("{{Tenant.CitizenNumber}}", DocxTemplateValidator.Text(rows[2].Elements(W + "tc").Last()));
    }

    [Fact]
    public void RequiredUtilityAndPaymentPolicyIsNotRelaxedForStaticIncludedClauses()
    {
        var result = new DocxTemplateRecognitionEngine().Analyze(Fixture("01"), ContractKind.Main);
        foreach (var key in new[] { "Utilities.ElectricityRate", "Utilities.WaterRate", "Contract.PaymentTerms" })
            Assert.Contains(result.Validation.Errors, e => e.Placeholder == key);
        Assert.DoesNotContain(result.Validation.Errors, e => e.Placeholder is "Contract.Id" or "Location.Name");
    }
}
