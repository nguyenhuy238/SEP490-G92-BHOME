using BHome.Domain.TenantContracts;
using BHome.Infrastructure.Contracts.TemplateEngine;
using BHome.TestFixtures;
using iText.Kernel.Pdf;
using iText.Kernel.Pdf.Canvas.Parser;
using Microsoft.Extensions.Configuration;

namespace BHome.IntegrationTests.Contracts;

public sealed class ContextualRecognitionPdfTests
{
    [DynamicContractTemplatePdfTests.ConverterTheory]
    [InlineData(0)]
    [InlineData(3)]
    [InlineData(5)]
    [InlineData(13)]
    public async Task OrdinaryWordProducesPreviewWithSafeRoleCorrectSignatureSlots(int variant)
    {
        var source = RecognitionCorpus.Fixture(variant);
        var result = new DocxTemplateRecognitionEngine().Analyze(source, ContractKind.Main);
        Assert.True(result.IsValid, string.Join(",", result.Validation.Errors));
        var processed = new DocxPlaceholderProcessor().Process(result.NormalizedDocx, ContractKind.Main, RecognitionCorpus.Values());
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["MainDraft:LibreOfficeContainerImage"] = Environment.GetEnvironmentVariable("BHOME_TEMPLATE_CONVERTER_IMAGE"),
            ["MainDraft:LibreOfficePath"] = Environment.GetEnvironmentVariable("BHOME_TEMPLATE_LIBREOFFICE_PATH")
        }).Build();
        var pdfBytes = await ContractTemplatePdfProof.RenderAsync(config, processed, default);
        using var pdf = new PdfDocument(new PdfReader(new MemoryStream(pdfBytes)));
        var text = string.Join("\n", Enumerable.Range(1, pdf.GetNumberOfPages()).Select(p => PdfTextExtractor.GetTextFromPage(pdf.GetPage(p))));
        Assert.Contains("Nguyễn Chủ Nhà", text); Assert.Contains("Trần Người Thuê", text);
        Assert.Contains("bảo quản tài sản", text); Assert.DoesNotContain("{{", text); Assert.DoesNotContain("BHOMEANCHOR", text);
        Assert.NotNull(pdf.GetDocumentInfo().GetMoreInfo(BHome.Infrastructure.Contracts.ContractSignatureSlots.Owner));
        var root = Directory.GetCurrentDirectory(); while (!File.Exists(Path.Combine(root, "AGENTS.md"))) root = Directory.GetParent(root)!.FullName;
        var output = Path.Combine(root, ".tools", "recognition-qa"); Directory.CreateDirectory(output);
        await File.WriteAllBytesAsync(Path.Combine(output, $"ordinary-{variant}.docx"), source);
        await File.WriteAllBytesAsync(Path.Combine(output, $"ordinary-{variant}-filled.docx"), processed.Bytes);
        await File.WriteAllBytesAsync(Path.Combine(output, $"ordinary-{variant}.pdf"), pdfBytes);
        for (var i = 0; i < 14; i++) await File.WriteAllBytesAsync(Path.Combine(output, $"corpus-{i}.docx"), RecognitionCorpus.Fixture(i));
        await File.WriteAllBytesAsync(Path.Combine(output, "supplied-no-room.docx"), RecognitionCorpus.Fixture(room: false));
    }
}
