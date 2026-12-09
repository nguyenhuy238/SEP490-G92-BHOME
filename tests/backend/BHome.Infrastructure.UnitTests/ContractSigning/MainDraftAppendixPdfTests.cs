using BHome.Application.Contracts;
using BHome.Infrastructure.Contracts;
using iText.Kernel.Geom;
using iText.Kernel.Pdf;

namespace BHome.Infrastructure.UnitTests.ContractSigning;

public sealed class MainDraftAppendixPdfTests
{
    [Fact]
    public async Task FlattenedAppendixHasNoInteractiveObjectsAndPreservesMainSignatureSlot()
    {
        var source = Pdf(2, true);
        var renderer = new PageRenderer();
        var (appendix, pages) = await MainDraftAppendixPdf.FlattenAsync(source, renderer, default);
        Assert.Equal(2, pages);
        Assert.Equal(new[] { 1, 2 }, renderer.Rendered);
        using (var normalized = Open(appendix))
        {
            Assert.Equal(2, normalized.GetNumberOfPages());
            Assert.False(normalized.GetCatalog().GetPdfObject().ContainsKey(PdfName.OpenAction));
            Assert.Null(normalized.GetDocumentInfo().GetMoreInfo(ContractSignatureSlots.Owner));
            Assert.All(Enumerable.Range(1, 2), page => Assert.Empty(normalized.GetPage(page).GetAnnotations()));
        }
        var main = Pdf(1, false);
        var bundle = MainDraftAppendixPdf.Combine(main, [appendix]);
        using var merged = Open(bundle);
        Assert.Equal(3, merged.GetNumberOfPages());
        Assert.Equal("1;0.1;0.1;0.2", merged.GetDocumentInfo().GetMoreInfo(ContractSignatureSlots.Owner));
        Assert.Equal(400, merged.GetPage(2).GetPageSize().GetWidth());
        Assert.Equal(410, merged.GetPage(3).GetPageSize().GetWidth());
        Assert.True(merged.GetPage(2).GetContentBytes().Length > 0);
        Assert.False(merged.GetCatalog().GetPdfObject().ContainsKey(PdfName.OpenAction));
        Assert.Same(main, MainDraftAppendixPdf.Combine(main, []));
    }

    [Fact]
    public async Task RejectsMalformedAndOverlongUploadsBeforeRenderingAndOverlongBundles()
    {
        var renderer = new PageRenderer();
        var invalid = await Assert.ThrowsAsync<ContractException>(() =>
            MainDraftAppendixPdf.FlattenAsync("%PDF-malformed"u8.ToArray(), renderer, default));
        Assert.Equal("draft_appendix_invalid_pdf", invalid.Code);
        var excessive = await Assert.ThrowsAsync<ContractException>(() =>
            MainDraftAppendixPdf.FlattenAsync(Pdf(6, true), renderer, default));
        Assert.Equal("draft_appendix_limit", excessive.Code);
        Assert.Empty(renderer.Rendered);
        Assert.Equal("draft_appendix_bundle_limit", Assert.Throws<ContractException>(() =>
            MainDraftAppendixPdf.Combine(Pdf(20, false), [Pdf(1, false)])).Code);
    }

    private static PdfDocument Open(byte[] bytes) => new(new PdfReader(new MemoryStream(bytes)));

    private static byte[] Pdf(int pages, bool attachment)
    {
        using var output = new MemoryStream();
        using (var pdf = new PdfDocument(new PdfWriter(output)))
        {
            for (var i = 0; i < pages; i++) pdf.AddNewPage(new PageSize(400 + i * 10, 600));
            pdf.GetDocumentInfo().SetMoreInfo(ContractSignatureSlots.Owner,
                attachment ? "2;0.2;0.2;0.2" : "1;0.1;0.1;0.2");
            if (attachment)
            {
                // Inert fixture: the normalized output must discard this catalog action.
                var action = new PdfDictionary();
                action.Put(PdfName.S, PdfName.JavaScript);
                action.Put(PdfName.JS, new PdfString("/* synthetic test marker */"));
                pdf.GetCatalog().GetPdfObject().Put(PdfName.OpenAction, action);
            }
        }
        return output.ToArray();
    }

    private sealed class PageRenderer : IMainDraftPreviewRenderer
    {
        public List<int> Rendered { get; } = [];
        public IReadOnlyList<DraftPreviewPage> Inspect(byte[] pdf) => throw new InvalidOperationException("The bounded appendix parser must inspect the source.");
        public Task<(byte[] Pdf, int Pages)> NormalizeAppendixAsync(byte[] source, CancellationToken token) => MainDraftAppendixPdf.FlattenAsync(source, this, token);
        public byte[] CombineAppendices(byte[] main, IReadOnlyList<byte[]> appendices) => MainDraftAppendixPdf.Combine(main, appendices);
        public Task<byte[]> PageAsync(byte[] pdf, int page, CancellationToken token)
        {
            Rendered.Add(page);
            return Task.FromResult(Convert.FromBase64String("iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAFElEQVR4nGPkd1vAAANMDEgANwcAME0A/XCw168AAAAASUVORK5CYII="));
        }
    }
}
