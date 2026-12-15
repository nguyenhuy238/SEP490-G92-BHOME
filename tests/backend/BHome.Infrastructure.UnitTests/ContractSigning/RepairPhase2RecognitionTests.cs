using System.IO.Compression;
using BHome.Domain.TenantContracts;
using BHome.Infrastructure.Contracts.TemplateEngine;

namespace BHome.Infrastructure.UnitTests.ContractSigning;

public sealed class RepairPhase2RecognitionTests
{
    private static string Root { get { var d = new DirectoryInfo(AppContext.BaseDirectory); while (d is not null && !File.Exists(Path.Combine(d.FullName, "AGENTS.md"))) d = d.Parent; return d!.FullName; } }
    private static byte[] Original(string id) => File.ReadAllBytes(Directory.GetFiles(Path.Combine(Root, "tests/fixtures/contract-template-phase1/originals"), id + "_*.docx").Single());
    private static byte[] Edit(byte[] bytes, Func<string, string> change)
    {
        using var s = new MemoryStream(); s.Write(bytes); using (var z = new ZipArchive(s, ZipArchiveMode.Update, true)) { var e = z.GetEntry("word/document.xml")!; var x = DocxTemplateValidator.Read(e); foreach (var t in x.Descendants(DocxTemplateValidator.W + "t")) t.Value = change(t.Value); using var target = e.Open(); target.SetLength(0); x.Save(target); }
        return s.ToArray();
    }
    [Fact]
    public void OriginalTabCurrencyBlanksPreserveUnitsAndOtherRequiredBlocks()
    {
        var r = new DocxTemplateRecognitionEngine().Analyze(Original("12"), ContractKind.Main);
        Assert.Contains(r.RecognizedFields, f => f.CanonicalKey == "Contract.MonthlyRent");
        Assert.Contains(r.RecognizedFields, f => f.CanonicalKey == "Contract.SecurityDeposit");
        var text = DocumentRecognitionPolicy.Text(r.NormalizedDocx); Assert.Contains("đồng/tháng", text); Assert.Contains('\t', text);
        Assert.False(r.IsValid); Assert.Contains(r.Validation.Errors, e => e.Placeholder == "Contract.PaymentTerms");
        var bad = new DocxTemplateRecognitionEngine().Analyze(Edit(Original("12"), t => t.Replace("đồng/tháng", "đồng/tuần chưa biết")), ContractKind.Main);
        Assert.DoesNotContain(bad.RecognizedFields, f => f.CanonicalKey == "Contract.MonthlyRent");
    }
    [Fact]
    public void UndeclaredABInOriginalEighteenRemainsBlockedButExplicitSwappedRolesResolve()
    {
        var original = Original("18"); var first = new DocxTemplateRecognitionEngine().Analyze(original, ContractKind.Main);
        Assert.Contains(first.RecognitionIssues, i => i.Code == "signature_role_ambiguous");
        var fixedRoles = Edit(original, t => t == "CHỦ NHÀ" ? "CHỦ NHÀ (BÊN B)" : t == "KHÁCH THUÊ" ? "KHÁCH THUÊ (BÊN A)" : t);
        var r = new DocxTemplateRecognitionEngine().Analyze(fixedRoles, ContractKind.Main);
        Assert.DoesNotContain(r.RecognitionIssues, i => i.Code == "signature_role_ambiguous");
        Assert.Contains(r.RecognizedFields, f => f.CanonicalKey == "Signature.Owner"); Assert.Contains(r.RecognizedFields, f => f.CanonicalKey == "Signature.Tenant");
        using (var zip = new ZipArchive(new MemoryStream(r.NormalizedDocx)))
        {
            var document = DocxTemplateValidator.Read(zip.GetEntry("word/document.xml")!);
            Assert.Contains(document.Descendants(DocxTemplateValidator.W + "p"), p => (string?)p.Attribute(DocumentRecognitionPolicy.Namespace + "ownerHeading") == "ĐẠI DIỆN BÊN B");
            Assert.Contains(document.Descendants(DocxTemplateValidator.W + "p"), p => (string?)p.Attribute(DocumentRecognitionPolicy.Namespace + "tenantHeading") == "ĐẠI DIỆN BÊN A");
        }
        var conflict = Edit(fixedRoles, t => t.Replace("KHÁCH THUÊ (BÊN A)", "KHÁCH THUÊ (BÊN B)"));
        Assert.Contains(new DocxTemplateRecognitionEngine().Analyze(conflict, ContractKind.Main).RecognitionIssues, i => i.Code == "signature_role_ambiguous");
    }
    [Theory]
    [InlineData("CHỦ NHÀ", "NGƯỜI THUÊ")]
    [InlineData("BÊN CHO THUÊ", "BÊN THUÊ")]
    [InlineData("ĐẠI DIỆN BÊN A", "ĐẠI DIỆN BÊN B")]
    [InlineData("BÊN A", "BÊN B")]
    public void SemanticHeadingsRetainExactRoles(string owner, string tenant)
    {
        var bytes = File.ReadAllBytes(Path.Combine(Root, "src/backend/BHome.Api/Integrations/Contracts/TemplateEngine/OwnerSamples/main-owner.docx"));
        var r = new DocxTemplateRecognitionEngine().Analyze(Edit(bytes, t => t == "ĐẠI DIỆN BÊN CHO THUÊ" ? owner : t == "ĐẠI DIỆN BÊN THUÊ" ? tenant : t), ContractKind.Main);
        Assert.True(r.IsValid, string.Join(',', r.Validation.Errors.Select(e => e.Code))); Assert.Equal(1, r.RecognizedFields.Count(f => f.CanonicalKey == "Signature.Owner")); Assert.Equal(1, r.RecognizedFields.Count(f => f.CanonicalKey == "Signature.Tenant"));
    }
}
