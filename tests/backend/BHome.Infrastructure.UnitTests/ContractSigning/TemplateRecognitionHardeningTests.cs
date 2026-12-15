using BHome.Application.Contracts;
using System.IO.Compression;
using System.Reflection;
using System.Xml.Linq;
using BHome.Domain.TenantContracts;
using BHome.Infrastructure.Contracts;
using BHome.Infrastructure.Contracts.TemplateEngine;

namespace BHome.Infrastructure.UnitTests.ContractSigning;

public sealed class TemplateRecognitionHardeningTests
{
    private static readonly XNamespace W = DocxTemplateValidator.W;
    private static XElement P(string text) => new(W + "p", new XElement(W + "r", new XElement(W + "t", text)));
    private static byte[] Source(ContractKind kind, params XElement[] additions)
    {
        var source = (byte[])typeof(ContractTemplateFieldAuditTests).GetMethod("Sample", BindingFlags.NonPublic | BindingFlags.Static)!.Invoke(null, [kind, null])!;
        using var output = new MemoryStream(); output.Write(source);
        using (var zip = new ZipArchive(output, ZipArchiveMode.Update, true))
        {
            var entry = zip.GetEntry("word/document.xml")!; var xml = DocxTemplateValidator.Read(entry); var body = xml.Root!.Element(W + "body")!;
            body.Elements().First(p => DocxTemplateValidator.Text(p).StartsWith("Chữ ký ", StringComparison.Ordinal)).AddBeforeSelf(additions);
            using var stream = entry.Open(); stream.SetLength(0); xml.Save(stream);
        }
        return output.ToArray();
    }
    private static XElement Table(string label, string value) => new(W + "tbl", new XElement(W + "tr", new XElement(W + "tc", P(label)), new XElement(W + "tc", P(value))));

    public static IEnumerable<object[]> IdentityMatrix()
    {
        foreach (var kind in new[] { ContractKind.Main, ContractKind.Holding })
            foreach (var role in new[] { "Owner", "Tenant" })
                foreach (var layout in new[] { "paragraph", "table", "inline" })
                    foreach (var (label, suffix) in new[] { ("CCCD", "CitizenNumber"), ("Số CCCD", "CitizenNumber"), ("CCCD số", "CitizenNumber"), ("Ngày cấp CCCD", "IdentityIssueDate"), ("Nơi cấp CCCD", "IdentityIssuePlace"), ("Số giấy tờ tùy thân", "Unknown") })
                        yield return [kind, role, layout, label, suffix];
    }

    [Theory]
    [MemberData(nameof(IdentityMatrix))]
    public void IdentityMeaningIsPreservedAcrossKindsPartiesAndLayouts(ContractKind kind, string role, string layout, string label, string suffix)
    {
        var node = layout == "table" ? Table(label, "........") : P((layout == "inline" ? "CCCD: ........; " : "") + label + ": ........");
        var result = new DocxTemplateRecognitionEngine().Analyze(Source(kind, P(role == "Owner" ? "BÊN CHO THUÊ" : "BÊN THUÊ"), node), kind);
        if (suffix == "Unknown" || kind == ContractKind.Holding && role == "Tenant" && suffix == "IdentityIssuePlace")
        {
            Assert.False(result.IsValid);
            Assert.Contains(result.RecognitionIssues, i => i.Blocking);
        }
        else
        {
            Assert.True(result.IsValid, string.Join(',', result.RecognitionIssues.Select(i => i.Code)));
            Assert.Contains(result.RecognizedFields, f => f.CanonicalKey == role + "." + suffix && f.Order >= (kind == ContractKind.Main ? 24 : 22));
        }
    }

    public static IEnumerable<object[]> IdentityAliases() => ContractPlaceholderCatalog.All
        .Where(f => f.Key.EndsWith(".CitizenNumber", StringComparison.Ordinal) || f.Key.EndsWith(".IdentityIssueDate", StringComparison.Ordinal) || f.Key.EndsWith(".IdentityIssuePlace", StringComparison.Ordinal))
        .SelectMany(f => f.Kinds.SelectMany(k => new[] { ContractPlaceholderAliases.Presentation(f.Key)!.Label }.Concat(ContractPlaceholderAliases.Presentation(f.Key)!.Aliases).Select(label => new object[] { k, f.Key, label })));

    [Theory]
    [MemberData(nameof(IdentityAliases))]
    public void CatalogIdentityAliasesKeepTheirMeaning(ContractKind kind, string key, string label)
    {
        var result = new DocxTemplateRecognitionEngine().Analyze(Source(kind, P(label + ": ........")), kind);
        Assert.True(result.IsValid);
        Assert.Contains(result.RecognizedFields, f => f.CanonicalKey == key && f.Order >= (kind == ContractKind.Main ? 24 : 22));
    }

    [Theory]
    [InlineData("Nơi cấp CCCD người thuê")]
    [InlineData("Nơi cấp CCCD của bên thuê")]
    [InlineData("Nơi cấp CCCD bên thuê")]
    public void HoldingUnsupportedPlaceNeverFallsBackToCitizenNumber(string label)
    {
        var result = new DocxTemplateRecognitionEngine().Analyze(Source(ContractKind.Holding, P(label + ": ........")), ContractKind.Holding);
        Assert.False(result.IsValid);
        Assert.Contains(result.RecognitionIssues, i => i.Code == "recognition_data_unavailable" && i.Blocking);
        Assert.DoesNotContain(result.RecognizedFields, f => f.Order >= 22 && f.CanonicalKey == "Tenant.CitizenNumber");
    }

    [Theory]
    [InlineData(ContractKind.Main, "Owner", "Nơi cấp CCCD", "Owner.IdentityIssuePlace")]
    [InlineData(ContractKind.Main, "Tenant", "Nơi cấp CCCD", "Tenant.IdentityIssuePlace")]
    [InlineData(ContractKind.Holding, "Owner", "Nơi cấp CCCD", "Owner.IdentityIssuePlace")]
    [InlineData(ContractKind.Main, "Owner", "Ngày cấp CCCD", "Owner.IdentityIssueDate")]
    [InlineData(ContractKind.Holding, "Tenant", "Ngày cấp CCCD", "Tenant.IdentityIssueDate")]
    [InlineData(ContractKind.Main, "Owner", "CCCD", "Owner.CitizenNumber")]
    [InlineData(ContractKind.Holding, "Tenant", "Số CCCD", "Tenant.CitizenNumber")]
    [InlineData(ContractKind.Main, "Tenant", "CCCD số", "Tenant.CitizenNumber")]
    public void SupportedIdentityLabelsUseCorrectPartyAndMeaning(ContractKind kind, string role, string label, string key)
    {
        var heading = role == "Owner" ? "BÊN CHO THUÊ" : "BÊN THUÊ";
        var result = new DocxTemplateRecognitionEngine().Analyze(Source(kind, P(heading), P(label + ": ........")), kind);
        Assert.True(result.IsValid, string.Join(',', result.RecognitionIssues.Select(i => i.Code)));
        Assert.Contains(result.RecognizedFields, f => f.CanonicalKey == key && f.Order >= (kind == ContractKind.Main ? 24 : 22));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void UnsupportedPlaceIsBlockedInTablesAndInlineIdentity(bool table)
    {
        var nodes = table ? new[] { P("BÊN THUÊ"), Table("Nơi cấp CCCD", "........") }
            : new[] { P("BÊN THUÊ"), P("Số CCCD: ........; ngày cấp: ........; nơi cấp: ........") };
        var result = new DocxTemplateRecognitionEngine().Analyze(Source(ContractKind.Holding, nodes), ContractKind.Holding);
        Assert.False(result.IsValid);
        Assert.Contains(result.RecognitionIssues, i => i.Code == "recognition_data_unavailable");
    }

    [Theory]
    [InlineData("Người bảo lãnh ................")]
    [InlineData("Thời điểm bàn giao __________")]
    [InlineData("Ngày thanh toán thực tế ................")]
    [InlineData("Người thực hiện bàn giao ................")]
    public void StructuredUnsupportedLabelsDoNotNeedColon(string text)
    {
        var result = new DocxTemplateRecognitionEngine().Analyze(Source(ContractKind.Main, P(text)), ContractKind.Main);
        Assert.False(result.IsValid);
        Assert.Contains(result.RecognitionIssues, i => i.Blocking && i.Code == "recognition_data_unavailable");
    }

    [Theory]
    [InlineData("........................")]
    [InlineData("________________________")]
    [InlineData("Thời điểm bàn giao ................ 12")]
    [InlineData("Các bên bàn giao phòng theo thỏa thuận; ghi nhận riêng khi thực hiện.")]
    [InlineData("Thông tin tự do XYZ ........")]
    public void DecorationStaticClausesAndUnknownUnstructuredTextAreNotGuessed(string text)
    {
        var source = Source(ContractKind.Main, P(text));
        var result = new DocxTemplateRecognitionEngine().Analyze(source, ContractKind.Main);
        Assert.True(result.IsValid);
        Assert.Contains(text, DocumentRecognitionPolicy.Text(result.NormalizedDocx));
    }

    [Theory]
    [InlineData(ContractKind.Main, "Contract.MonthlyRent", "Giá thuê: 9.900.000 đồng/tháng")]
    [InlineData(ContractKind.Main, "Contract.SecurityDeposit", "Tiền đặt cọc: 9.900.000 đồng")]
    [InlineData(ContractKind.Holding, "Holding.DepositAmount", "Tiền đặt cọc: 9.900.000 đồng")]
    public void PreviewAdoptsStaticFactButRuntimeConflictStillBlocks(ContractKind kind, string key, string fact)
    {
        var original = Source(kind, P(fact));
        var prepared = ContractTemplateManagementService.PrepareUpload(original, kind);
        Assert.DoesNotContain(prepared.Issues, i => i.Blocking);
        var validation = new DocxTemplateValidator().Validate(prepared.Bytes, kind);
        var method = typeof(ContractTemplateManagementService).GetMethod("SyntheticValues", BindingFlags.NonPublic | BindingFlags.Static)!;
        var values = new Dictionary<string, object?>((IReadOnlyDictionary<string, object?>)method.Invoke(null, [kind, validation.Placeholders, prepared.Bytes])!);
        Assert.Equal(9900000m, values[key]);
        _ = new DocxPlaceholderProcessor().Process(prepared.Bytes, kind, values);
        values[key] = 3000000m;
        Assert.Contains(Assert.Throws<TemplateEngineException>(() => new DocxPlaceholderProcessor().Process(prepared.Bytes, kind, values)).Errors, e => e.Code == "document_data_conflict");
        Assert.Contains(fact, DocumentRecognitionPolicy.Text(original));
    }

    [Fact]
    public void ConflictingFixedValuesNeverChooseAnArbitraryPreviewAmount()
    {
        var source = Source(ContractKind.Main, P("Giá thuê: 9.900.000 đồng/tháng"), P("Giá thuê: 3.000.000 đồng/tháng"));
        var prepared = ContractTemplateManagementService.PrepareUpload(source, ContractKind.Main);
        var validation = new DocxTemplateValidator().Validate(prepared.Bytes, ContractKind.Main);
        var method = typeof(ContractTemplateManagementService).GetMethod("SyntheticValues", BindingFlags.NonPublic | BindingFlags.Static)!;
        var error = Assert.Throws<TargetInvocationException>(() => method.Invoke(null, [ContractKind.Main, validation.Placeholders, prepared.Bytes]));
        Assert.IsType<TemplateEngineException>(error.InnerException);
    }

    [Fact]
    public void UnparseableFixedAmountBlocksPreviewAndRuntime()
    {
        var prepared = ContractTemplateManagementService.PrepareUpload(Source(ContractKind.Main, P("Giá thuê: 999999999999999999999999999999999999999 đồng/tháng")), ContractKind.Main);
        var validation = new DocxTemplateValidator().Validate(prepared.Bytes, ContractKind.Main);
        var method = typeof(ContractTemplateManagementService).GetMethod("SyntheticValues", BindingFlags.NonPublic | BindingFlags.Static)!;
        Assert.IsType<TemplateEngineException>(Assert.Throws<TargetInvocationException>(() => method.Invoke(null, [ContractKind.Main, validation.Placeholders, prepared.Bytes])).InnerException);
        Assert.Contains(StaticContractFacts.Check(DocumentRecognitionPolicy.Text(prepared.Bytes), new Dictionary<string, object?> { ["Contract.MonthlyRent"] = 1m }), e => e.Code == "document_data_conflict");
    }

    [Fact]
    public void HistoricalNormalizedWrongBindingIsNotAutomaticallyRewritten()
    {
        // Model the stored canonical token from the pre-fix recognizer, not a new upload.
        var prepared = ContractTemplateManagementService.PrepareUpload(Source(ContractKind.Holding, P("Nơi cấp CCCD người thuê: {{Tenant.CitizenNumber}}")), ContractKind.Holding);
        var before = System.Security.Cryptography.SHA256.HashData(prepared.Bytes);
        var validation = new DocxTemplateValidator().Validate(prepared.Bytes, ContractKind.Holding);
        Assert.False(validation.IsValid);
        Assert.Contains(validation.Errors, e => e.Code == "recognition_data_unavailable");
        var error = Assert.Throws<TemplateEngineException>(() => new DocxPlaceholderProcessor().Process(prepared.Bytes, ContractKind.Holding, new Dictionary<string, object?>()));
        Assert.Contains(error.Errors, e => e.Code == "recognition_data_unavailable");
        Assert.Equal(before, System.Security.Cryptography.SHA256.HashData(prepared.Bytes));
    }
}
