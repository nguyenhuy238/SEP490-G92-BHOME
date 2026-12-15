using BHome.Application.Contracts;
using iText.IO.Image;
using iText.Kernel.Geom;
using iText.Kernel.Pdf;
using iText.Kernel.Pdf.Canvas;

namespace BHome.Infrastructure.Contracts;

// Only rendered page images cross the boundary into the signing PDF. Never copy
// untrusted PDF actions, annotations, form fields, metadata or signature objects.
internal static class MainDraftAppendixPdf
{
    internal const int MaxUploadBytes = MainDraftAppendixLimits.MaxUploadBytes;
    internal const int MaxPages = MainDraftAppendixLimits.MaxPages;
    internal const int MaxBundleBytes = MainDraftAppendixLimits.MaxBundleBytes;

    internal static async Task<(byte[] Pdf, int Pages)> FlattenAsync(byte[] source, IMainDraftPreviewRenderer renderer, CancellationToken token)
    {
        if (source.Length is < 5 or > MaxUploadBytes || !source.AsSpan(0, 5).SequenceEqual("%PDF-"u8))
            throw ContractException.Invalid("draft_appendix_invalid_pdf");
        IReadOnlyList<DraftPreviewPage> pages;
        try
        {
            var limits = new MemoryLimitsAwareHandler();
            limits.SetMaxSizeOfSingleDecompressedPdfStream(32 * 1024 * 1024);
            limits.SetMaxSizeOfDecompressedPdfStreamsSum(64 * 1024 * 1024);
            limits.SetMaxNumberOfElementsInXrefStructure(50_000);
            using var input = new PdfDocument(new PdfReader(new MemoryStream(source),
                new ReaderProperties().SetMemoryLimitsAwareHandler(limits)));
            if (input.GetReader().IsEncrypted()) throw ContractException.Invalid("draft_appendix_invalid_pdf");
            if (input.GetNumberOfPages() is < 1 or > MaxPages) throw ContractException.Invalid("draft_appendix_limit");
            pages = Enumerable.Range(1, input.GetNumberOfPages()).Select(number =>
            {
                var page = input.GetPage(number);
                var unit = page.GetPdfObject().GetAsNumber(PdfName.UserUnit);
                if (unit is not null && unit.FloatValue() != 1)
                    throw ContractException.Invalid("draft_appendix_invalid_pdf");
                var size = page.GetPageSizeWithRotation();
                return new DraftPreviewPage(number, size.GetWidth(), size.GetHeight());
            }).ToArray();
            if (input.GetReader().HasRebuiltXref() || input.GetReader().HasFixedXref())
                throw ContractException.Invalid("draft_appendix_invalid_pdf");
        }
        catch (Exception ex) when (ex is iText.Commons.Exceptions.ITextException or IOException or ArgumentException)
        { throw ContractException.Invalid("draft_appendix_invalid_pdf"); }
        if (pages.Count is < 1 or > MaxPages || pages.Any(p => !float.IsFinite(p.Width) || !float.IsFinite(p.Height) ||
            p.Width is < 72 or > 1440 || p.Height is < 72 or > 1440))
            throw ContractException.Invalid("draft_appendix_limit");
        using var output = new MemoryStream();
        using var deadline = CancellationTokenSource.CreateLinkedTokenSource(token);
        deadline.CancelAfter(TimeSpan.FromSeconds(90));
        var images = new List<byte[]>();
        try
        {
            var writer = new PdfWriter(output);
            writer.SetCloseStream(false);
            using (var pdf = new PdfDocument(writer))
            {
                foreach (var page in pages)
                {
                    deadline.Token.ThrowIfCancellationRequested();
                    var image = await renderer.AppendixPageAsync(source, page.Number, deadline.Token);
                    images.Add(image);
                    var imageData = ImageDataFactory.Create(image);
                    if (imageData.GetWidth() is < 1 or > 1800 || imageData.GetHeight() is < 1 or > 1800)
                        throw ContractException.Invalid("draft_appendix_limit");
                    var target = pdf.AddNewPage(new PageSize(page.Width, page.Height));
                    new PdfCanvas(target).AddImageFittedIntoRectangle(imageData,
                        new Rectangle(0, 0, page.Width, page.Height), false);
                }
            }
            if (output.Length > MaxUploadBytes) throw ContractException.Invalid("draft_appendix_limit");
            return (output.ToArray(), pages.Count);
        }
        catch (OperationCanceledException) when (!token.IsCancellationRequested)
        { throw new ContractException(503, "draft_preview_timeout"); }
        finally { foreach (var image in images) System.Security.Cryptography.CryptographicOperations.ZeroMemory(image); }
    }

    internal static byte[] Combine(byte[] main, IReadOnlyList<byte[]> appendices)
    {
        if (appendices.Count == 0) return main;
        using var output = new MemoryStream();
        var writer = new PdfWriter(output);
        writer.SetCloseStream(false);
        using (var pdf = new PdfDocument(new PdfReader(new MemoryStream(main)), writer))
        {
            foreach (var attachment in appendices)
            {
                using var appendix = new PdfDocument(new PdfReader(new MemoryStream(attachment)));
                if (appendix.GetNumberOfPages() is < 1 or > MaxPages ||
                    pdf.GetNumberOfPages() + appendix.GetNumberOfPages() > 20)
                    throw ContractException.Invalid("draft_appendix_bundle_limit");
                appendix.CopyPagesTo(1, appendix.GetNumberOfPages(), pdf);
            }
        }
        if (output.Length > MaxBundleBytes) throw ContractException.Invalid("draft_appendix_bundle_limit");
        return output.ToArray();
    }
}
