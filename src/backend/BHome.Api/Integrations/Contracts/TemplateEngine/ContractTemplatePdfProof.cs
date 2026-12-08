using System.IO.Compression;
using System.Xml.Linq;
using iText.Kernel.Pdf;
using iText.Kernel.Pdf.Canvas.Parser;
using iText.Kernel.Pdf.Canvas.Parser.Data;
using iText.Kernel.Pdf.Canvas.Parser.Listener;
using Microsoft.Extensions.Configuration;

namespace BHome.Infrastructure.Contracts.TemplateEngine;

// Experimental only: two conversions must have identical visible text geometry.
// Slots are resolved before adding metadata; callers hash ONLY the returned final bytes.
internal static class ContractTemplatePdfProof
{
    private sealed record Glyph(string Text, int Page, float X, float Y, float Width, float Height, float PageWidth, float PageHeight);
    private sealed class Listener(int page, float width, float height) : IEventListener
    {
        public List<Glyph> Glyphs { get; } = [];
        public void EventOccurred(IEventData data, EventType type)
        {
            if (type != EventType.RENDER_TEXT || data is not TextRenderInfo text) return;
            foreach (var character in text.GetCharacterRenderInfos())
            {
                var box = character.GetDescentLine().GetBoundingRectangle();
                Glyphs.Add(new(character.GetText(), page, box.GetX(), box.GetY(), box.GetWidth(), character.GetAscentLine().GetBoundingRectangle().GetTop() - box.GetY(), width, height));
            }
        }
        public ICollection<EventType> GetSupportedEvents() => new[] { EventType.RENDER_TEXT };
    }
    private static List<Glyph> Inspect(byte[] bytes)
    {
        using var pdf = new PdfDocument(new PdfReader(new MemoryStream(bytes)));
        var result = new List<Glyph>();
        for (var n = 1; n <= pdf.GetNumberOfPages(); n++)
        {
            var page = pdf.GetPage(n); if (page.GetRotation() != 0) Fail("signature_page_rotation_unsupported");
            var size = page.GetPageSize(); var listener = new Listener(n, size.GetWidth(), size.GetHeight());
            new PdfCanvasProcessor(listener).ProcessPageContent(page); result.AddRange(listener.Glyphs);
        }
        return result;
    }
    private static void Fail(string code) => throw new TemplateEngineException([new(code, "Không xác minh được bố cục vùng ký; chưa được dùng cho ký production.")]);
    public static async Task<byte[]> RenderAsync(IConfiguration configuration, ProcessedDocx processed, CancellationToken token,
        Action<string, object>? observe = null)
    {
        // Word's automatic line height can change after a reserved marker becomes
        // a space. Give only the generated anchor line an explicit height in both
        // conversions; never modify a heading or a legal-content paragraph.
        using var stable = new MemoryStream(); stable.Write(processed.Bytes);
        using (var package = new ZipArchive(stable, ZipArchiveMode.Update, true))
        {
            foreach (var (part, xml) in DocxTemplateValidator.Stories(package))
            {
                foreach (var p in xml.Descendants(DocxTemplateValidator.W + "p").Where(p => p.Attributes().Any(a => a.Name.Namespace == DocumentRecognitionPolicy.Namespace && a.Name.LocalName is "ownerHeading" or "tenantHeading")))
                {
                    var w = DocxTemplateValidator.W;
                    var properties = p.Element(w + "pPr");
                    if (properties is null) { properties = new XElement(w + "pPr"); p.AddFirst(properties); }
                    var spacing = properties.Element(w + "spacing");
                    if (spacing is null) { spacing = new XElement(w + "spacing"); properties.Add(spacing); }
                    spacing.SetAttributeValue(w + "line", "240"); spacing.SetAttributeValue(w + "lineRule", "exact");
                }
                using var destination = package.GetEntry(part)!.Open(); destination.SetLength(0); xml.Save(destination, SaveOptions.DisableFormatting);
            }
        }
        var stableBytes = stable.ToArray();
        observe?.Invoke("marker.docx", stableBytes);
        var marked = await MainDraftRenderer.ConvertPdfAsync(configuration, stableBytes, token);
        observe?.Invoke("marker.pdf", marked);
        observe?.Invoke("glyphs", Inspect(marked));
        var hints = new Dictionary<string, string>();
        using (var package = new ZipArchive(new MemoryStream(processed.Bytes)))
            foreach (var p in DocxTemplateValidator.Stories(package)["word/document.xml"].Descendants(DocxTemplateValidator.W + "p"))
                foreach (var (name, key) in new[] { ("ownerHeading", ContractSignatureSlots.Owner), ("tenantHeading", ContractSignatureSlots.Tenant) })
                    if ((string?)p.Attribute(DocumentRecognitionPolicy.Namespace + name) is { } heading)
                    {
                        if (!hints.TryAdd(key, heading)) Fail("signature_heading_duplicate");
                    }
        var (slots, expected) = Resolve(marked, hints, observe);
        using var clean = new MemoryStream(); clean.Write(stableBytes);
        using (var zip = new ZipArchive(clean, ZipArchiveMode.Update, true))
        {
            foreach (var (part, xml) in DocxTemplateValidator.Stories(zip))
            {
                foreach (var t in xml.Descendants(DocxTemplateValidator.W + "t").Where(t => t.Value is DocxPlaceholderProcessor.OwnerMarker or DocxPlaceholderProcessor.TenantMarker)) t.Value = " ";
                using var stream = zip.GetEntry(part)!.Open(); stream.SetLength(0); xml.Save(stream, SaveOptions.DisableFormatting);
            }
        }
        var pdfBytes = await MainDraftRenderer.ConvertPdfAsync(configuration, clean.ToArray(), token);
        observe?.Invoke("clean.pdf", pdfBytes);
        VerifyCleanLayout(marked, pdfBytes, expected);
        using var output = new MemoryStream();
        using (var pdf = new PdfDocument(new PdfReader(new MemoryStream(pdfBytes)), new PdfWriter(output)))
            foreach (var (key, slot) in slots) pdf.GetDocumentInfo().SetMoreInfo(key, slot.Format());
        return output.ToArray();
    }
    internal static void VerifyCleanLayout(byte[] marked, byte[] clean) => VerifyCleanLayout(marked, clean, Resolve(marked).Content);
    private static void VerifyCleanLayout(byte[] marked, byte[] pdfBytes, Glyph[] expected)
    {
        var finalGlyphs = Inspect(pdfBytes); var finalText = string.Concat(finalGlyphs.Select(g => g.Text));
        if (finalText.Contains("BHOMEANCHOR", StringComparison.Ordinal) || finalText.Contains("{{", StringComparison.Ordinal)) Fail("signature_marker_remaining");
        static Glyph[] ReadingOrder(IEnumerable<Glyph> source) => source.OrderBy(g => g.Page).ThenByDescending(g => Math.Round(g.Y, 1)).ThenBy(g => Math.Round(g.X, 1)).ThenBy(g => g.Text, StringComparer.Ordinal).ToArray();
        var actual = ReadingOrder(finalGlyphs.Where(g => !string.IsNullOrWhiteSpace(g.Text)));
        expected = ReadingOrder(expected);
        using (var a = new PdfDocument(new PdfReader(new MemoryStream(marked))))
        using (var b = new PdfDocument(new PdfReader(new MemoryStream(pdfBytes))))
            if (a.GetNumberOfPages() != b.GetNumberOfPages()) Fail("signature_layout_changed");
        if (expected.Length != actual.Length) throw new TemplateEngineException([new("signature_layout_changed", $"Số ký tự hiển thị thay đổi khi xóa ký hiệu kiểm tra ({expected.Length}/{actual.Length}).")]);
        var differences = expected.Select((g, i) => (Expected: g, Actual: actual[i])).Where(pair => pair.Expected.Text != pair.Actual.Text || pair.Expected.Page != pair.Actual.Page || Math.Abs(pair.Expected.X - pair.Actual.X) > .5 || Math.Abs(pair.Expected.Y - pair.Actual.Y) > .5 || pair.Expected.PageWidth != pair.Actual.PageWidth || pair.Expected.PageHeight != pair.Actual.PageHeight).ToArray();
        if (differences.Length != 0) throw new TemplateEngineException([new("signature_layout_changed", $"Bố cục thay đổi ở {differences.Length} ký tự; độ lệch đầu tiên X={differences[0].Expected.X - differences[0].Actual.X:0.##}, Y={differences[0].Expected.Y - differences[0].Actual.Y:0.##}.")]);
    }
    internal static IReadOnlyDictionary<string, ContractSignatureSlot> ResolveSlots(byte[] markedPdf, IReadOnlyDictionary<string, string>? hints = null) => Resolve(markedPdf, hints).Slots;
    private static (Dictionary<string, ContractSignatureSlot> Slots, Glyph[] Content) Resolve(byte[] marked, IReadOnlyDictionary<string, string>? hints = null, Action<string, object>? observe = null)
    {
        var glyphs = Inspect(marked); var text = string.Concat(glyphs.Select(g => g.Text));
        var slots = new Dictionary<string, ContractSignatureSlot>(); var excluded = new HashSet<Glyph>();
        foreach (var (marker, key) in new[] { (DocxPlaceholderProcessor.OwnerMarker, ContractSignatureSlots.Owner), (DocxPlaceholderProcessor.TenantMarker, ContractSignatureSlots.Tenant) })
        {
            var index = text.IndexOf(marker, StringComparison.Ordinal);
            if (index < 0 || text.IndexOf(marker, index + marker.Length, StringComparison.Ordinal) >= 0) Fail("signature_anchor_unresolved");
            var offset = 0;
            var chars = glyphs.Where(g => { var at = offset; offset += g.Text.Length; return at < index + marker.Length && offset > index; }).ToArray();
            if (chars.Select(g => g.Page).Distinct().Count() != 1 || chars.Max(g => g.Y) - chars.Min(g => g.Y) > 2) Fail("signature_anchor_wrapped");
            foreach (var g in chars) excluded.Add(g);
            var first = chars[0]; var x = chars.Min(g => g.X); var y = first.PageHeight - chars.Min(g => g.Y) + 5;
            observe?.Invoke(key + "-anchor", new { first.Page, X = x, Y = y, first.PageWidth, first.PageHeight, Hint = hints?.GetValueOrDefault(key) });
            if (hints is not null && hints.TryGetValue(key, out var heading))
            {
                // PDF text extraction may normalize spaces (including NBSP) differently
                // from Word. Match visible heading characters and choose the nearest
                // occurrence preceding this role's marker, rather than a heading in a party section.
                // PDF drawing order need not follow visual reading order. Restrict by
                // page and vertical position, not by the order of PDF text operators.
                // A generated anchor is on its own line below the heading. Never
                // accept text from the anchor's line as evidence for its heading.
                var candidates = glyphs.Where(g => g.Page == first.Page && g.Y - first.Y > 2 && g.Y - first.Y <= 110)
                    .DistinctBy(g => (g.Text, Math.Round(g.X, 1), Math.Round(g.Y, 1)))
                    .OrderByDescending(g => g.Y).ToList();
                // A rounded Y bucket can split a single line at its bucket boundary:
                // font fallback gives Vietnamese glyphs slightly different descents.
                // Bound each line to the same 2pt tolerance used by the wrap guard.
                var lines = new List<Glyph[]>();
                while (candidates.Count != 0)
                {
                    var top = candidates[0].Y;
                    var line = candidates.TakeWhile(g => top - g.Y <= 2).ToArray();
                    lines.Add(line.OrderBy(g => g.X).ToArray()); candidates.RemoveRange(0, line.Length);
                }
                var preceding = lines.SelectMany(line => line).ToArray();
                string Visible(string value) => string.Concat(LogicalDocxParagraph.Fold(value).Where(c => !char.IsWhiteSpace(c)));
                var headingText = string.Concat(preceding.Select(g => Visible(g.Text)));
                var headingNeedle = Visible(heading);
                var headingAt = headingText.LastIndexOf(headingNeedle, StringComparison.Ordinal);
                observe?.Invoke(key + "-heading-search", new { heading, headingText, headingNeedle, headingAt, preceding });
                if (headingAt < 0 || headingNeedle.Length == 0) Fail("signature_heading_unresolved");
                var headingOffset = 0;
                var headingGlyphs = preceding.Where(g => { var at = headingOffset; headingOffset += Visible(g.Text).Length; return at < headingAt + headingNeedle.Length && headingOffset > headingAt; }).ToArray();
                if (headingGlyphs.Length == 0 || headingGlyphs.Any(g => g.Page != first.Page) || headingGlyphs.Max(g => g.Y) - headingGlyphs.Min(g => g.Y) > 2 ||
                    headingGlyphs.Min(g => g.Y) < first.Y || headingGlyphs.Min(g => g.Y) - first.Y > 110) Fail("signature_heading_wrapped");
                x = headingGlyphs.Min(g => g.X); y = first.PageHeight - headingGlyphs.Min(g => g.Y) + 5;
            }
            var width = first.PageWidth * .28f;
            observe?.Invoke(key + "-box", new { first.Page, X = x, Y = y, Width = width, Height = 110, first.PageWidth, first.PageHeight });
            if (x < 0 || y < 0 || x + width > first.PageWidth || y + 110 > first.PageHeight) Fail("signature_box_outside_page");
            slots[key] = new(first.Page, x / first.PageWidth, y / first.PageHeight, width / first.PageWidth);
        }
        var owner = slots[ContractSignatureSlots.Owner]; var tenant = slots[ContractSignatureSlots.Tenant];
        if (owner.Page == tenant.Page && owner.X < tenant.X + tenant.Width && owner.X + owner.Width > tenant.X && Math.Abs(owner.Y - tenant.Y) * glyphs[0].PageHeight < 110) Fail("signature_boxes_overlap");
        var content = glyphs.Where(g => !excluded.Contains(g) && !string.IsNullOrWhiteSpace(g.Text)).ToArray();
        foreach (var slot in slots.Values)
        {
            if (content.Any(g => g.Page == slot.Page && g.X + g.Width > slot.X * g.PageWidth && g.X < (slot.X + slot.Width) * g.PageWidth &&
                g.PageHeight - g.Y > slot.Y * g.PageHeight && g.PageHeight - g.Y - g.Height < slot.Y * g.PageHeight + 110))
                Fail("signature_box_overlaps_content");
        }
        return (slots, content);
    }
}
