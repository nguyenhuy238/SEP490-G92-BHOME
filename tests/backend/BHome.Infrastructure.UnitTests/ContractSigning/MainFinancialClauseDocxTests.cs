using System.IO.Compression;
using System.Xml.Linq;
using BHome.Application.Contracts;
using BHome.Domain.TenantContracts;
using BHome.Infrastructure.Contracts.TemplateEngine;

namespace BHome.Infrastructure.UnitTests.ContractSigning;

public sealed class MainFinancialClauseDocxTests
{
    private static byte[] Rendered()
    {
        var d = new DirectoryInfo(AppContext.BaseDirectory); while (d is not null && !File.Exists(Path.Combine(d.FullName, "AGENTS.md"))) d = d.Parent;
        var source = File.ReadAllBytes(Path.Combine(d!.FullName, "src/backend/BHome.Api/Integrations/Contracts/TemplateEngine/OwnerSamples/main-owner.docx"));
        var recognized = new DocxTemplateRecognitionEngine().Analyze(source, ContractKind.Main); Assert.True(recognized.IsValid);
        return new DocxPlaceholderProcessor().Process(recognized.NormalizedDocx, ContractKind.Main, OwnerTemplateGuidanceTests.Values(ContractKind.Main)).Bytes;
    }
    private static byte[] WithText(byte[] source, string text)
    {
        using var s = new MemoryStream(); s.Write(source); using (var z = new ZipArchive(s, ZipArchiveMode.Update, true))
        { var e = z.GetEntry("word/document.xml")!; var x = DocxTemplateValidator.Read(e); x.Root!.Element(DocxTemplateValidator.W + "body")!.AddFirst(new XElement(DocxTemplateValidator.W + "p", new XElement(DocxTemplateValidator.W + "r", new XElement(DocxTemplateValidator.W + "t", text)))); using var o = e.Open(); o.SetLength(0); x.Save(o); }
        return s.ToArray();
    }
    [Fact]
    public void InsertsExactlyOnceBeforeSigningWithoutChangingOtherPackagePartsOrLegalText()
    {
        var source = Rendered(); var frozen = source.ToArray(); var clause = MainContractFinancialClauseBuilder.Build(MainContractFinancialClauseTests.Shared());
        var once = MainFinancialClauseDocx.Insert(source, clause); var twice = MainFinancialClauseDocx.Insert(once, clause);
        Assert.Equal(frozen, source); var text = DocumentRecognitionPolicy.Text(twice);
        Assert.Equal(1, text.Split(MainContractFinancialClauseBuilder.Heading).Length - 1);
        Assert.True(text.IndexOf(clause.Text, StringComparison.Ordinal) < text.IndexOf(DocxPlaceholderProcessor.OwnerMarker, StringComparison.Ordinal));
        using var a = new ZipArchive(new MemoryStream(source)); using var b = new ZipArchive(new MemoryStream(twice));
        foreach (var part in a.Entries.Where(e => e.FullName != "word/document.xml"))
        { using var x = new MemoryStream(); using var y = new MemoryStream(); part.Open().CopyTo(x); b.GetEntry(part.FullName)!.Open().CopyTo(y); Assert.Equal(x.ToArray(), y.ToArray()); }
        var w = DocxTemplateValidator.W; var before = DocxTemplateValidator.Read(a.GetEntry("word/document.xml")!).Descendants(w + "p").Select(DocxTemplateValidator.Text).ToArray();
        var after = DocxTemplateValidator.Read(b.GetEntry("word/document.xml")!).Descendants(w + "p").Select(DocxTemplateValidator.Text).ToList(); var cursor = 0;
        foreach (var p in before) { var at = after.FindIndex(cursor, x => x == p); Assert.True(at >= cursor); cursor = at + 1; }
    }
    [Theory]
    [InlineData("Bên cho thuê đã nhận đủ tiền đặt cọc từ bên thuê.", "financial_clause_receipt_claim_conflict")]
    [InlineData("Bên thuê phải nộp tiền đặt cọc khi bắt đầu hợp đồng.", "financial_clause_obligation_conflict")]
    public void IdentifiableConflictsCannotProduceTwoContradictoryClauses(string text, string code)
    {
        var clause = MainContractFinancialClauseBuilder.Build(MainContractFinancialClauseTests.Shared());
        Assert.Equal(code, Assert.Throws<ContractException>(() => MainFinancialClauseDocx.Insert(WithText(Rendered(), text), clause)).Code);
    }
    [Fact]
    public void NullSnapshotPreservesHistoricalRenderedBytes()
    { var source = Rendered(); Assert.Same(source, MainFinancialClauseDocx.Insert(source, null)); }
    [Fact]
    public void PaymentDutyIsCompatibleWithOrdinaryOutstandingContract()
    {
        var clause = MainContractFinancialClauseBuilder.Build(MainContractFinancialClauseTests.Ordinary());
        Assert.NotEmpty(MainFinancialClauseDocx.Insert(WithText(Rendered(), "Bên thuê phải nộp tiền đặt cọc khi bắt đầu hợp đồng."), clause));
    }
}
