using System.IO.Compression;
using BHome.Application.Contracts;
using System.Text.Json;
using System.Xml.Linq;
using BHome.Domain.TenantContracts;
using BHome.Infrastructure.Contracts.TemplateEngine;

namespace BHome.Infrastructure.UnitTests.ContractSigning;

public sealed class OwnerTemplateGuidanceTests
{
    private static string Root { get { var root = new DirectoryInfo(AppContext.BaseDirectory); while (root is not null && !File.Exists(Path.Combine(root.FullName, "AGENTS.md"))) root = root.Parent; return root!.FullName; } }
    [Theory]
    [InlineData(ContractKind.Main)]
    [InlineData(ContractKind.Holding)]
    public void OwnerSamplesAndEveryPublishedFieldExampleUseExistingEngineAndRenderer(ContractKind kind)
    {
        var path = Path.Combine(Root, "src/backend/BHome.Api/Integrations/Contracts/TemplateEngine/OwnerSamples", kind.ToString().ToLowerInvariant() + "-owner.docx");
        var source = File.ReadAllBytes(path);
        Assert.DoesNotContain("{{", DocumentRecognitionPolicy.Text(source));
        var baseline = new DocxTemplateRecognitionEngine().Analyze(source, kind);
        Assert.True(baseline.IsValid, Errors(baseline));
        foreach (var field in ContractPlaceholderCatalog.All.Where(f => f.Kinds.Contains(kind)))
        {
            using var stream = new MemoryStream(); stream.Write(source);
            using (var zip = new ZipArchive(stream, ZipArchiveMode.Update, true))
            {
                var entry = zip.GetEntry("word/document.xml")!; var xml = DocxTemplateValidator.Read(entry); var w = DocxTemplateValidator.W;
                var paragraphs = xml.Descendants(w + "p").ToArray();
                var existing = baseline.RecognizedFields.FirstOrDefault(f => ContractPlaceholderCatalog.BaseKey(f.CanonicalKey) == field.Key);
                if (existing is not null)
                    paragraphs[existing.Order].ReplaceNodes(new XElement(w + "r", new XElement(w + "t", ContractTemplateGuidance.Example(field.Key))));
                else
                {
                    var before = field.Key.StartsWith("Owner.") ? paragraphs.First(p => DocxTemplateValidator.Text(p).StartsWith("BÊN THUÊ")) :
                        field.Key.StartsWith("Tenant.") ? paragraphs.First(p => DocxTemplateValidator.Text(p).StartsWith("Điều 1.")) : paragraphs.Last(p => DocxTemplateValidator.Text(p).StartsWith("Điều 3."));
                    before.AddBeforeSelf(new XElement(w + "p", new XElement(w + "r", new XElement(w + "t", ContractTemplateGuidance.Example(field.Key)))));
                }
                using var target = entry.Open(); target.SetLength(0); xml.Save(target);
            }
            var result = new DocxTemplateRecognitionEngine().Analyze(stream.ToArray(), kind);
            Assert.True(result.IsValid, field.Key + ": " + Errors(result));
            Assert.Contains(result.RecognizedFields, f => ContractPlaceholderCatalog.BaseKey(f.CanonicalKey) == field.Key);
            var values = Values(kind);
            _ = new DocxPlaceholderProcessor().Process(result.NormalizedDocx, kind, values);
        }
        var reportPhase = Environment.GetEnvironmentVariable("BHOME_TEMPLATE_QA_PHASE") switch { "conditional-financial-clause" => "conditional-financial-clause", "repair-phase-2" => "repair-phase-2", _ => "repair-phase-1" };
        var output = Path.Combine(Root, "docs/contract-template-hardening", reportPhase); Directory.CreateDirectory(output);
        File.WriteAllText(Path.Combine(output, kind + "-tested-standard.json"), JsonSerializer.Serialize(ContractTemplateGuidance.Standard(kind), new JsonSerializerOptions { WriteIndented = true }));
    }

    internal static Dictionary<string, object?> Values(ContractKind kind) => ContractPlaceholderCatalog.All.Where(f => f.Kinds.Contains(kind) && f.Type != PlaceholderType.Signature)
        .ToDictionary(f => f.Key, f => (object?)(f.Type switch { PlaceholderType.Date => f.Key == "Holding.ExpiresAt" ? (object)new DateTimeOffset(2026, 12, 10, 0, 0, 0, TimeSpan.Zero) : new DateOnly(2026, 12, 1), PlaceholderType.Currency => 2300000m, PlaceholderType.List => Array.Empty<string>(), _ => f.Key == "Utilities.WaterUnit" ? "metered" : "Dữ liệu tổng hợp kiểm thử" }));
    private static string Errors(DocxRecognitionResult r) => string.Join(" | ", r.Validation.Errors.Select(e => e.Code + "/" + e.Placeholder).Concat(r.RecognitionIssues.Select(e => e.Message)));

    [Fact]
    public void MissingFieldHasNoFakeQuoteAndCountsUniqueRequiredFields()
    {
        var path = Directory.GetFiles(Path.Combine(Root, "tests/fixtures/contract-template-phase1/originals"), "01_*.docx").Single();
        var source = File.ReadAllBytes(path); var result = new DocxTemplateRecognitionEngine().Analyze(source, ContractKind.Main);
        var checklist = TemplateChecklistBuilder.Build(source, result, ContractKind.Main, Path.GetFileName(path), "Draft");
        var missing = Assert.Single(checklist.Fields, f => f.FieldId == "Contract.PaymentTerms");
        Assert.Equal("MissingRequired", missing.State);
        Assert.All(missing.Issues, issue => { Assert.Null(issue.OriginalText); Assert.Equal("", issue.Location); });
        Assert.Equal("Điều kiện thanh toán: ................................", missing.Guidance.Example);
        Assert.Equal(checklist.Fields.Count(f => f.Required), checklist.RequiredTotal);
        Assert.Equal(checklist.Fields.Count(f => f.Required && f.TemplateValidated), checklist.RequiredPassed);
        Assert.False(checklist.CanPreview); Assert.False(checklist.CanConfirm);
        Assert.Equal(checklist.Fields.Select(f => f.FieldId).Distinct().Count(), checklist.Fields.Count);
    }

    [Fact]
    public void PresentButUnsupportedFormatIsNotReportedAsAbsent()
    {
        var path = Directory.GetFiles(Path.Combine(Root, "tests/fixtures/contract-template-phase1/originals"), "12_*.docx").Single();
        var source = File.ReadAllBytes(path); var result = new DocxTemplateRecognitionEngine().Analyze(source, ContractKind.Main);
        var checklist = TemplateChecklistBuilder.Build(source, result, ContractKind.Main, Path.GetFileName(path), "Draft");
        var rent = Assert.Single(checklist.Fields, f => f.FieldId == "Contract.MonthlyRent");
        Assert.True(rent.Detected); Assert.True(rent.TemplateValidated);
        Assert.Empty(rent.Issues);
    }

    [Fact]
    public void ExplicitOutOfScopeTitleSummarizesExistingRejectionWithoutChangingValidator()
    {
        var path = Directory.GetFiles(Path.Combine(Root, "tests/fixtures/contract-template-phase1/originals"), "05_*.docx").Single();
        var source = File.ReadAllBytes(path); var result = new DocxTemplateRecognitionEngine().Analyze(source, ContractKind.Main);
        Assert.False(result.IsValid);
        var checklist = TemplateChecklistBuilder.Build(source, result, ContractKind.Main, Path.GetFileName(path), "Draft");
        Assert.Empty(checklist.Fields); Assert.False(checklist.CanPreview);
        var issue = Assert.Single(checklist.DocumentIssues);
        Assert.Equal("UnsupportedScope", issue.Correction!.Type);
        Assert.NotNull(issue.OriginalText);
    }

    [Fact]
    public void CompositeAndOmittedOptionalFieldsAreInformationalWithoutBlockingPreview()
    {
        var w = DocxTemplateValidator.W;
        var sourceKeys = ContractPlaceholderCatalog.All.Where(f => f.Kinds.Contains(ContractKind.Main) && f.RequiredInTemplate && !ContractPlaceholderCatalog.Components("Owner.Information").Contains(f.Key)).Select(f => f.Key).Append("Owner.Information");
        using var buffer = new MemoryStream();
        using (var archive = new ZipArchive(buffer, ZipArchiveMode.Create, true))
        {
            void Add(string path, string content) { using var writer = new StreamWriter(archive.CreateEntry(path).Open()); writer.Write(content); }
            Add("[Content_Types].xml", "<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Override PartName=\"/word/document.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml\"/></Types>");
            Add("_rels/.rels", "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"r1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"word/document.xml\"/></Relationships>");
            Add("word/document.xml", new XElement(w + "document", new XElement(w + "body", sourceKeys.Select(key => new XElement(w + "p", new XElement(w + "r", new XElement(w + "t", "{{" + key + "}}")))))).ToString());
        }
        var source = buffer.ToArray();
        var result = new DocxTemplateRecognitionEngine().Analyze(source, ContractKind.Main);
        Assert.True(result.IsValid, Errors(result));
        var checklist = TemplateChecklistBuilder.Build(source, result, ContractKind.Main, "synthetic.docx", "Validated", true);
        var owner = Assert.Single(checklist.Fields, field => field.FieldId == "Owner.FullName");
        Assert.True(owner.TemplateValidated);
        Assert.Contains(owner.Issues, issue => issue.State == "CompositeCoverage" && issue.Severity == "Information" && !issue.Blocking);
        var birth = Assert.Single(checklist.Fields, field => field.FieldId == "Owner.DateOfBirth");
        Assert.Contains(birth.Issues, issue => issue.State == "OptionalMissing" && issue.Severity == "Information" && !issue.Blocking);
        Assert.Equal(0, checklist.ErrorCount);
        Assert.Equal(0, checklist.WarningCount);
        Assert.True(checklist.CanPreview);
        Assert.True(checklist.CanConfirm);
    }

    [Fact]
    public void UnsupportedFileDoesNotSuggestAddingDozensOfFields()
    {
        var source = "not a Word file"u8.ToArray();
        var checklist = TemplateChecklistBuilder.Build(source, new DocxTemplateRecognitionEngine().Analyze(source, ContractKind.Main), ContractKind.Main, "invalid.docx", "Draft");
        Assert.Empty(checklist.Fields); Assert.Equal(1, checklist.ErrorCount);
        Assert.Contains("DOCX", Assert.Single(checklist.DocumentIssues).Resolution);
    }
}
