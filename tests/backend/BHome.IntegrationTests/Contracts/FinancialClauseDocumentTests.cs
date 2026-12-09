using System.Security.Cryptography;
using System.Text.Json;
using BHome.Application.Contracts;
using BHome.Domain.TenantContracts;
using BHome.Infrastructure.Contracts;
using BHome.Infrastructure.Contracts.TemplateEngine;
using Microsoft.Extensions.Configuration;

namespace BHome.IntegrationTests.Contracts;

public sealed class FinancialClauseDocumentTests
{
    private static string Root { get { var d = new DirectoryInfo(AppContext.BaseDirectory); while (d is not null && !File.Exists(Path.Combine(d.FullName, "AGENTS.md"))) d = d.Parent; return d!.FullName; } }
    private static Dictionary<string, object?> Values() => ContractPlaceholderCatalog.All.Where(f => f.Kinds.Contains(ContractKind.Main) && f.Type != PlaceholderType.Signature)
        .ToDictionary(f => f.Key, f => (object?)(f.Type switch { PlaceholderType.Date => (object)new DateOnly(2026, 12, 1), PlaceholderType.Currency => 3000000m, PlaceholderType.List => Array.Empty<string>(), _ => f.Key == "Utilities.WaterUnit" ? "metered" : "DỮ LIỆU MINH HỌA" }));
    private static MainContractFinancialClauseSnapshot Clause(string kind)
    {
        var f = new MainContractFinancialFacts(Guid.NewGuid(), Guid.NewGuid(), "Live", 3000000, 3000000, 0, 3000000, 3000000, 6000000, 0, [], null, 0, false);
        var source = new MainFinancialSource(Guid.NewGuid(), f.RoomId, f.PaymentMode, "frozen-source", null, false, 0, 0);
        f = kind switch
        {
            "household" => f with { HasCoOccupants = true },
            "shared" => f with { OwnOutstandingDeposit = 0, OwnOutstandingRent = 0, CheckoutOutstanding = 0, SharedCoverage = 6000000, Sources = [source] },
            "partial" => f with { OwnOutstandingDeposit = 0, OwnOutstandingRent = 0, CheckoutOutstanding = 1000000, SharedCoverage = 5000000, Sources = [source with { OutstandingRent = 1000000 }] },
            "holding" => f with { HoldingCredit = 1000000, OwnOutstandingDeposit = 2000000, CheckoutOutstanding = 5000000 },
            "renewal" => f with { Renewal = true },
            "legacy" => f with { LegacyObligation = true },
            _ => f
        };
        return MainContractFinancialClauseBuilder.Build(f);
    }
    [DynamicContractTemplatePdfTests.ConverterTheory]
    [InlineData("ordinary")]
    [InlineData("household")]
    [InlineData("shared")]
    [InlineData("partial")]
    [InlineData("holding")]
    [InlineData("renewal")]
    [InlineData("legacy")]
    public async Task ClauseIsInsertedBeforeSignaturesAndProvenWithRealPdf(string kind)
    {
        var source = await File.ReadAllBytesAsync(Path.Combine(Root, "src/backend/BHome.Api/Integrations/Contracts/TemplateEngine/OwnerSamples/main-owner.docx"));
        var originalHash = SHA256.HashData(source); var recognized = new DocxTemplateRecognitionEngine().Analyze(source, ContractKind.Main); Assert.True(recognized.IsValid);
        var processed = new DocxPlaceholderProcessor().Process(recognized.NormalizedDocx, ContractKind.Main, Values()); var clause = Clause(kind);
        var generated = MainFinancialClauseDocx.Insert(processed.Bytes, clause);
        Assert.Equal(originalHash, SHA256.HashData(source)); var text = DocumentRecognitionPolicy.Text(generated);
        Assert.Contains(clause.Text, text); Assert.True(text.IndexOf(clause.Text, StringComparison.Ordinal) < text.IndexOf(DocxPlaceholderProcessor.OwnerMarker, StringComparison.Ordinal));
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> { ["MainDraft:LibreOfficeContainerImage"] = Environment.GetEnvironmentVariable("BHOME_TEMPLATE_CONVERTER_IMAGE") }).Build();
        var pdf = await ContractTemplatePdfProof.RenderAsync(configuration, processed with { Bytes = generated }, default);
        var output = Path.Combine(Root, "docs/contract-template-hardening/conditional-financial-clause/evidence", kind); Directory.CreateDirectory(output);
        await File.WriteAllBytesAsync(Path.Combine(output, "generated.docx"), generated); await File.WriteAllBytesAsync(Path.Combine(output, "proof.pdf"), pdf);
        await File.WriteAllTextAsync(Path.Combine(output, "snapshot.json"), JsonSerializer.Serialize(clause, new JsonSerializerOptions { WriteIndented = true }));
        using var document = new iText.Kernel.Pdf.PdfDocument(new iText.Kernel.Pdf.PdfReader(new MemoryStream(pdf)));
        var pages = new ContractSigningPages(); for (var p = 1; p <= document.GetNumberOfPages(); p++) await File.WriteAllBytesAsync(Path.Combine(output, $"page-{p}.png"), pages.RenderPage(pdf, p, 1200));
    }
    [DynamicContractTemplatePdfTests.ConverterTheory]
    [InlineData("01")]
    [InlineData("03")]
    [InlineData("04")]
    [InlineData("09")]
    [InlineData("10")]
    [InlineData("11")]
    [InlineData("13")]
    [InlineData("14")]
    [InlineData("15")]
    [InlineData("16")]
    [InlineData("17")]
    [InlineData("22")]
    [InlineData("25")]
    public async Task CorrectedMainHasFinancialClauseAndVerifiedPdfSignatureLayout(string id)
    {
        var file = Directory.GetFiles(Path.Combine(Root, "docs/contract-template-hardening/repair-phase-1/corrected"), id + "_*.docx").Single();
        var source = await File.ReadAllBytesAsync(file);
        var hash = SHA256.HashData(source);
        var recognized = new DocxTemplateRecognitionEngine().Analyze(source, ContractKind.Main);
        Assert.True(recognized.IsValid);
        var processed = new DocxPlaceholderProcessor().Process(recognized.NormalizedDocx, ContractKind.Main, Values());
        var clause = Clause("ordinary");
        var generated = MainFinancialClauseDocx.Insert(processed.Bytes, clause);
        Assert.Contains(clause.Text, DocumentRecognitionPolicy.Text(generated));
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        { ["MainDraft:LibreOfficeContainerImage"] = Environment.GetEnvironmentVariable("BHOME_TEMPLATE_CONVERTER_IMAGE") }).Build();
        // RenderAsync rejects missing/overlapping slots and changes to visible text geometry.
        var pdf = await ContractTemplatePdfProof.RenderAsync(config, processed with { Bytes = generated }, default);
        using var document = new iText.Kernel.Pdf.PdfDocument(new iText.Kernel.Pdf.PdfReader(new MemoryStream(pdf)));
        var text = string.Concat(Enumerable.Range(1, document.GetNumberOfPages()).Select(p =>
            iText.Kernel.Pdf.Canvas.Parser.PdfTextExtractor.GetTextFromPage(document.GetPage(p))));
        Assert.DoesNotContain("BHOMEANCHOR", text);
        Assert.Contains(MainContractFinancialClauseBuilder.Heading, text);
        var output = Path.Combine(Root, "docs/contract-template-hardening/conditional-financial-clause/corrected-pdf", id);
        Directory.CreateDirectory(output);
        await File.WriteAllBytesAsync(Path.Combine(output, "generated.docx"), generated);
        await File.WriteAllBytesAsync(Path.Combine(output, "proof.pdf"), pdf);
        Assert.Equal(hash, SHA256.HashData(await File.ReadAllBytesAsync(file)));
    }
    [Fact]
    public void ThirtyOriginalsRetainValidationAndHashesWhileThirteenAdmittedCopiesAcceptInsertion()
    {
        var manifest = JsonSerializer.Deserialize<JsonElement>(File.ReadAllText(Path.Combine(Root, "docs/contract-template-hardening/phase-1/INPUT_MANIFEST.json")));
        var rows = new List<object>(); foreach (var item in manifest.EnumerateArray())
        {
            var name = item.GetProperty("file").GetString()!; var id = item.GetProperty("id").GetString()!;
            var bytes = File.ReadAllBytes(Path.Combine(Root, "tests/fixtures/contract-template-phase1/originals", name)); var hash = Convert.ToHexString(SHA256.HashData(bytes));
            Assert.Equal(item.GetProperty("sha256").GetString()!.ToUpperInvariant(), hash);
            var kind = id is "02" or "08" ? ContractKind.Holding : ContractKind.Main; var r = new DocxTemplateRecognitionEngine().Analyze(bytes, kind);
            Assert.False(r.IsValid); Assert.Equal(hash, Convert.ToHexString(SHA256.HashData(bytes)));
            var corrected = Path.Combine(Root, "docs/contract-template-hardening/repair-phase-1/corrected", name); bool? inserted = null;
            if (File.Exists(corrected)) { var c = new DocxTemplateRecognitionEngine().Analyze(File.ReadAllBytes(corrected), ContractKind.Main); Assert.True(c.IsValid); var p = new DocxPlaceholderProcessor().Process(c.NormalizedDocx, ContractKind.Main, Values()); var generated = MainFinancialClauseDocx.Insert(p.Bytes, Clause("ordinary")); inserted = DocumentRecognitionPolicy.Text(generated).Contains(MainContractFinancialClauseBuilder.Heading); Assert.True(inserted); }
            rows.Add(new { id, name, hash, originalValid = r.IsValid, errors = r.Validation.Errors.Select(e => e.Code), correctedInsertion = inserted });
        }
        var output = Path.Combine(Root, "docs/contract-template-hardening/conditional-financial-clause"); Directory.CreateDirectory(output); File.WriteAllText(Path.Combine(output, "CORPUS_REGRESSION.json"), JsonSerializer.Serialize(rows, new JsonSerializerOptions { WriteIndented = true }));
    }
    [DynamicContractTemplatePdfTests.ConverterTheory]
    [InlineData("C:/FPT/BHOME_Phase1_30_mau")]
    public async Task CurrentUserCorpusIsCheckedWithoutAssumingItStillMatchesHistoricalFixtures(string requestedDirectory)
    {
        var sourceDirectory = Directory.Exists(requestedDirectory) ? requestedDirectory : Path.Combine(Root, "tests/fixtures/contract-template-phase1/originals");
        var files = Directory.GetFiles(sourceDirectory, "*.docx").Order().ToArray(); Assert.Equal(30, files.Length);
        var output = Path.Combine(Root, "docs/contract-template-hardening/conditional-financial-clause/external-corpus"); Directory.CreateDirectory(output); var rows = new List<object>();
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> { ["MainDraft:LibreOfficeContainerImage"] = Environment.GetEnvironmentVariable("BHOME_TEMPLATE_CONVERTER_IMAGE") }).Build();
        foreach (var file in files)
        {
            var name = Path.GetFileName(file); var id = name[..2]; var bytes = await File.ReadAllBytesAsync(file); var hash = Convert.ToHexString(SHA256.HashData(bytes));
            var kind = id is "02" or "08" ? ContractKind.Holding : ContractKind.Main; var r = new DocxTemplateRecognitionEngine().Analyze(bytes, kind); string result = "BLOCKED_BY_EXISTING_VALIDATION";
            if (r.IsValid && kind == ContractKind.Main)
            {
                var processed = new DocxPlaceholderProcessor().Process(r.NormalizedDocx, kind, Values()); var generated = MainFinancialClauseDocx.Insert(processed.Bytes, Clause("ordinary"));
                var pdf = await ContractTemplatePdfProof.RenderAsync(config, processed with { Bytes = generated }, default);
                await File.WriteAllBytesAsync(Path.Combine(output, id + "-generated.docx"), generated); await File.WriteAllBytesAsync(Path.Combine(output, id + "-proof.pdf"), pdf); result = "CLAUSE_AND_PDF_PROOF_PASS";
            }
            Assert.Equal(hash, Convert.ToHexString(SHA256.HashData(await File.ReadAllBytesAsync(file))));
            rows.Add(new { id, name, sourceDirectory, sha256 = hash, valid = r.IsValid, result, errors = r.Validation.Errors.Select(e => e.Code), sourceUnchanged = true });
        }
        await File.WriteAllTextAsync(Path.Combine(output, "results.json"), JsonSerializer.Serialize(rows, new JsonSerializerOptions { WriteIndented = true }));
    }
}
