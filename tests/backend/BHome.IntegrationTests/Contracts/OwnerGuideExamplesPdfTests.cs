using System.IO.Compression;
using BHome.Application.Contracts;
using System.Xml.Linq;
using BHome.Domain.TenantContracts;
using BHome.Infrastructure.Contracts;
using BHome.Infrastructure.Contracts.TemplateEngine;
using Microsoft.Extensions.Configuration;

namespace BHome.IntegrationTests.Contracts;

public sealed class OwnerGuideExamplesPdfTests
{
    [DynamicContractTemplatePdfTests.ConverterTheory]
    [InlineData(ContractKind.Main)]
    [InlineData(ContractKind.Holding)]
    public async Task EveryPublishedExampleCanParticipateInARealPdfProof(ContractKind kind)
    {
        var root = new DirectoryInfo(AppContext.BaseDirectory); while (root is not null && !File.Exists(Path.Combine(root.FullName, "AGENTS.md"))) root = root.Parent;
        var source = await File.ReadAllBytesAsync(Path.Combine(root!.FullName, "src/backend/BHome.Api/Integrations/Contracts/TemplateEngine/OwnerSamples", kind.ToString().ToLowerInvariant() + "-owner.docx"));
        var first = new DocxTemplateRecognitionEngine().Analyze(source, kind); Assert.True(first.IsValid);
        using var stream = new MemoryStream(); stream.Write(source);
        using (var zip = new ZipArchive(stream, ZipArchiveMode.Update, true))
        {
            var entry = zip.GetEntry("word/document.xml")!; var xml = DocxTemplateValidator.Read(entry); var w = DocxTemplateValidator.W;
            foreach (var field in ContractPlaceholderCatalog.All.Where(f => f.Kinds.Contains(kind) && !first.RecognizedFields.Any(r => ContractPlaceholderCatalog.BaseKey(r.CanonicalKey) == f.Key)))
            {
                var paragraphs = xml.Descendants(w + "p").ToArray();
                var before = field.Key.StartsWith("Owner.") ? paragraphs.First(p => DocxTemplateValidator.Text(p).StartsWith("BÊN THUÊ")) : field.Key.StartsWith("Tenant.") ? paragraphs.First(p => DocxTemplateValidator.Text(p).StartsWith("Điều 1.")) : paragraphs.First(p => DocxTemplateValidator.Text(p).StartsWith("Điều 3."));
                before.AddBeforeSelf(new XElement(w + "p", new XElement(w + "r", new XElement(w + "t", ContractTemplateGuidance.Example(field.Key)))));
            }
            using var target = entry.Open(); target.SetLength(0); xml.Save(target);
        }
        var recognized = new DocxTemplateRecognitionEngine().Analyze(stream.ToArray(), kind);
        Assert.True(recognized.IsValid);
        var values = ContractPlaceholderCatalog.All.Where(f => f.Kinds.Contains(kind) && f.Type != PlaceholderType.Signature).ToDictionary(f => f.Key, f => (object?)(f.Type switch
        {
            PlaceholderType.Date => f.Key == "Holding.ExpiresAt" ? (object)new DateTimeOffset(2026, 12, 10, 0, 0, 0, TimeSpan.Zero) : new DateOnly(2026, 12, 1),
            PlaceholderType.Currency => 2300000m,
            PlaceholderType.List => Array.Empty<string>(),
            _ => f.Key == "Utilities.WaterUnit" ? "metered" : "MINH HỌA"
        }));
        var processed = new DocxPlaceholderProcessor().Process(recognized.NormalizedDocx, kind, values);
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> { ["MainDraft:LibreOfficeContainerImage"] = Environment.GetEnvironmentVariable("BHOME_TEMPLATE_CONVERTER_IMAGE") }).Build();
        var pdf = await ContractTemplatePdfProof.RenderAsync(configuration, processed, default);
        var output = Path.Combine(root.FullName, "docs/contract-template-hardening", Environment.GetEnvironmentVariable("BHOME_TEMPLATE_QA_PHASE") == "repair-phase-2" ? "repair-phase-2" : "repair-phase-1", "example-proof"); Directory.CreateDirectory(output);
        await File.WriteAllBytesAsync(Path.Combine(output, kind + "-all-examples.pdf"), pdf);
        var pages = new ContractSigningPages();
        using var document = new iText.Kernel.Pdf.PdfDocument(new iText.Kernel.Pdf.PdfReader(new MemoryStream(pdf)));
        for (var p = 1; p <= document.GetNumberOfPages(); p++) await File.WriteAllBytesAsync(Path.Combine(output, $"{kind}-{p}.png"), pages.RenderPage(pdf, p, 1200));
    }
}
