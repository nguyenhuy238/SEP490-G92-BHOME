using System.IO.Compression;
using System.Xml.Linq;
using BHome.Domain.TenantContracts;
using BHome.Infrastructure.Contracts.TemplateEngine;

namespace BHome.Infrastructure.UnitTests.ContractSigning;

public sealed class TemplateSemanticCompatibilityTests
{
    private static string Root()
    {
        var root = new DirectoryInfo(AppContext.BaseDirectory);
        while (root is not null && !File.Exists(Path.Combine(root.FullName, "AGENTS.md"))) root = root.Parent;
        return root!.FullName;
    }
    [Fact]
    public void ExactTask4NegativeControlCannotRenderNewDocument()
    {
        var bytes = File.ReadAllBytes(Path.Combine(Root(), "docs/contract-template-final-acceptance/evidence/negative-semantic-source.docx"));
        var validation = new DocxTemplateValidator().Validate(bytes, ContractKind.Holding);
        Assert.Contains(validation.Errors, e => e.Code == "recognition_data_unavailable" && e.Placeholder == "Tenant.IdentityIssuePlace");
        var error = Assert.Throws<TemplateEngineException>(() => new DocxPlaceholderProcessor().Process(bytes, ContractKind.Holding, new Dictionary<string, object?>()));
        Assert.Contains(error.Errors, e => e.Code == "recognition_data_unavailable");
    }
    internal static byte[] Append(ContractKind kind, params XElement[] nodes)
    {
        using var buffer = new MemoryStream();
        buffer.Write(File.ReadAllBytes(Path.Combine(Root(), "src/backend/BHome.Api/Integrations/Contracts/TemplateEngine/Templates", kind == ContractKind.Main ? "main-standard-v1.docx" : "holding-standard-v1.docx")));
        using (var zip = new ZipArchive(buffer, ZipArchiveMode.Update, true))
        {
            var entry = zip.GetEntry("word/document.xml")!; var xml = DocxTemplateValidator.Read(entry);
            xml.Root!.Element(DocxTemplateValidator.W + "body")!.AddFirst(nodes);
            using var stream = entry.Open(); stream.SetLength(0); xml.Save(stream);
        }
        return buffer.ToArray();
    }
    private static XElement P(params string[] runs) => new(DocxTemplateValidator.W + "p", runs.Select(s => new XElement(DocxTemplateValidator.W + "r", new XElement(DocxTemplateValidator.W + "t", s))));
    [Theory]
    [InlineData("Ngày cấp CCCD người thuê", "Tenant.CitizenNumber")]
    [InlineData("Họ tên người thuê", "Owner.FullName")]
    [InlineData("Họ tên chủ nhà", "Tenant.FullName")]
    [InlineData("Ngày bắt đầu thuê", "Contract.EndDate")]
    [InlineData("Ngày kết thúc thuê", "Contract.StartDate")]
    [InlineData("Giá thuê", "Contract.SecurityDeposit")]
    [InlineData("Tiền đặt cọc", "Contract.MonthlyRent")]
    [InlineData("Số phòng", "Location.Name")]
    [InlineData("Địa chỉ cơ sở", "Owner.Address")]
    [InlineData("Ngày lập hợp đồng", "Tenant.DateOfBirth")]
    public void ClearLabelsRejectWrongFieldsAcrossLayouts(string label, string key)
    {
        var w = DocxTemplateValidator.W;
        foreach (var node in new[] { P(label + ": {{" + key + "}}"), P(label + ": {{", key[..(key.Length / 2)], key[(key.Length / 2)..] + "}}"),
            new XElement(w + "tbl", new XElement(w + "tr", new XElement(w + "tc", P(label)), new XElement(w + "tc", P("{{" + key + "}}")))) })
        {
            var bytes = Append(ContractKind.Main, node);
            var result = new DocxTemplateValidator().Validate(bytes, ContractKind.Main);
            Assert.Contains(result.Errors, e => e.Code == "placeholder_semantic_mismatch");
        }
    }
    [Theory]
    [InlineData(ContractKind.Main)]
    [InlineData(ContractKind.Holding)]
    public void CanonicalStandardsAndUnrelatedStaticProseRemainValid(ContractKind kind)
    {
        var bytes = Append(kind, P("Nếu thay đổi giá thuê, hai bên phải thông báo trước; tiền cọc không phải tiền thuê."),
            P("Thông tin tham khảo không có nhãn xác định: {{Tenant.FullName}}"));
        Assert.True(new DocxTemplateValidator().Validate(bytes, kind).IsValid);
    }
    [Fact]
    public void DateComponentsAndSeveralFieldsOnOneLineRemainValid()
    {
        var bytes = Append(ContractKind.Main, P("Ngày bắt đầu thuê: {{Contract.StartDate.Day}}/{{Contract.StartDate.Month}}/{{Contract.StartDate.Year}}; Ngày kết thúc thuê: {{Contract.EndDate}}"),
            P("BÊN THUÊ"), P("Họ tên: {{Tenant.FullName}}; CCCD: {{Tenant.CitizenNumber}}; Ngày cấp: {{Tenant.IdentityIssueDate}}"));
        var validation = new DocxTemplateValidator().Validate(bytes, ContractKind.Main);
        Assert.True(validation.IsValid, string.Join(';', validation.Errors));
    }
    [Theory]
    [InlineData(ContractKind.Holding, "Nơi cấp CCCD người thuê: {{Tenant.CitizenNumber}}", "recognition_data_unavailable")]
    [InlineData(ContractKind.Holding, "Ngày sinh người thuê: {{Tenant.BirthYear}}", "recognition_data_unavailable")]
    [InlineData(ContractKind.Holding, "Hạn giữ chỗ: {{Contract.EndDate}}", "placeholder_semantic_mismatch")]
    [InlineData(ContractKind.Holding, "Tiền giữ chỗ: {{Contract.MonthlyRent}}", "placeholder_semantic_mismatch")]
    [InlineData(ContractKind.Main, "BÊN THUÊ\nHọ tên: {{Owner.FullName}}", "placeholder_semantic_mismatch")]
    [InlineData(ContractKind.Main, "Năm sinh người thuê: {{Tenant.DateOfBirth}}", "placeholder_semantic_mismatch")]
    public void KindAndPartySemanticsUseTheExistingFieldPolicy(ContractKind kind, string text, string code)
    {
        var bytes = Append(kind, text.Split('\n').Select(line => P(line)).ToArray());
        Assert.Contains(new DocxTemplateValidator().Validate(bytes, kind).Errors, e => e.Code == code);
    }
    [Fact]
    public void FriendlyAliasesAndDateYearAfter20RemainCompatible()
    {
        var bytes = Append(ContractKind.Main, P("Họ tên người thuê: {{Họ tên người thuê}}"),
            P("Ngày bắt đầu thuê: ngày {{Contract.StartDate.Day}} tháng {{Contract.StartDate.Month}} năm 20{{Contract.StartDate.YearAfter20}}"),
            P("Năm sinh người thuê: {{Tenant.DateOfBirth.Year}}"));
        Assert.True(new DocxTemplateValidator().Validate(bytes, ContractKind.Main).IsValid);
    }
    [Fact]
    public void LiteralYearPrefixDoesNotHideADifferentDateBinding()
    {
        var bytes = Append(ContractKind.Main, P("Ngày bắt đầu thuê: ngày {{Contract.StartDate.Day}} tháng {{Contract.StartDate.Month}} năm 20{{Contract.EndDate.YearAfter20}}"));
        Assert.Contains(new DocxTemplateValidator().Validate(bytes, ContractKind.Main).Errors, e => e.Code == "placeholder_semantic_mismatch");
    }
    [Theory]
    [InlineData("01")]
    [InlineData("03")]
    [InlineData("10")]
    public void ExactOwnerRepairedCopiesRemainValid(string id)
    {
        var bytes = File.ReadAllBytes(Path.Combine(Root(), $"docs/contract-template-final-acceptance/evidence/followup-retry/{id}-guided-copy.docx"));
        var result = new DocxTemplateRecognitionEngine().Analyze(bytes, ContractKind.Main);
        Assert.True(result.IsValid, string.Join(';', result.Validation.Errors.Concat(result.RecognitionIssues.Select(i => new TemplateError(i.Code, i.Message)))));
    }
}
