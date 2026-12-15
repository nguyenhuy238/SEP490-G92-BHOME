using BHome.Infrastructure.Contracts;
using BHome.Infrastructure.Contracts.TemplateEngine;
using iText.IO.Font.Constants;
using iText.Kernel.Font;
using iText.Kernel.Pdf;
using iText.Kernel.Pdf.Canvas;

namespace BHome.Infrastructure.UnitTests.ContractSigning;

public sealed class DynamicSignatureAnchorTests
{
    private static byte[] Pdf(float ownerX = 320, float ownerY = 600, bool tenant = true, bool duplicate = false, bool content = false)
    {
        using var stream = new MemoryStream();
        using (var pdf = new PdfDocument(new PdfWriter(stream)))
        {
            var page = pdf.AddNewPage(); var canvas = new PdfCanvas(page); var font = PdfFontFactory.CreateFont(StandardFonts.HELVETICA);
            void Text(string value, float x, float y) => canvas.BeginText().SetFontAndSize(font, 10).MoveText(x, y).ShowText(value).EndText();
            Text(DocxPlaceholderProcessor.OwnerMarker, ownerX, ownerY);
            if (tenant) Text(DocxPlaceholderProcessor.TenantMarker, 60, 600);
            if (content) Text("Contract clause", ownerX, ownerY - 25);
            if (duplicate) Text(DocxPlaceholderProcessor.OwnerMarker, 320, 400);
        }
        return stream.ToArray();
    }
    [Fact]
    public void ResolvesBothAnchorsIntoExistingSignatureSlotFormat()
    {
        var slots = ContractTemplatePdfProof.ResolveSlots(Pdf());
        Assert.Equal(2, slots.Count); Assert.Equal(1, slots[ContractSignatureSlots.Owner].Page);
        Assert.True(slots[ContractSignatureSlots.Owner].X > slots[ContractSignatureSlots.Tenant].X);
        Assert.Equal(4, slots[ContractSignatureSlots.Owner].Format().Split(';').Length);
    }
    [Fact]
    public void RejectsSigningRegionThatWouldCoverContractText()
    {
        var error = Assert.Throws<TemplateEngineException>(() => ContractTemplatePdfProof.ResolveSlots(Pdf(content: true)));
        Assert.Contains(error.Errors, e => e.Code == "signature_box_overlaps_content");
    }
    [Theory]
    [InlineData(320, 600, false, false, "signature_anchor_unresolved")]
    [InlineData(320, 600, true, true, "signature_anchor_unresolved")]
    [InlineData(60, 600, true, false, "signature_boxes_overlap")]
    [InlineData(320, 50, true, false, "signature_box_outside_page")]
    [InlineData(550, 600, true, false, "signature_box_outside_page")]
    public void RejectsUnusableSigningRegions(float x, float y, bool tenant, bool duplicate, string code)
    {
        var ex = Assert.Throws<TemplateEngineException>(() => ContractTemplatePdfProof.ResolveSlots(Pdf(x, y, tenant, duplicate)));
        Assert.Contains(ex.Errors, e => e.Code == code);
    }

    private static byte[] Geometry(bool clean = false, float drift = 0, bool missingOwner = false, bool splitAnchor = false, bool headingOtherPage = false, bool splitGlyphs = false)
    {
        using var s = new MemoryStream(); using (var pdf = new PdfDocument(new PdfWriter(s)))
        {
            var page = pdf.AddNewPage(); var font = PdfFontFactory.CreateFont(StandardFonts.HELVETICA);
            void Text(string t, float x, float y) => new PdfCanvas(page).BeginText().SetFontAndSize(font, 10).MoveText(x, y).ShowText(t).EndText();
            if (splitGlyphs) { foreach (var (c, i) in "OWNER".Select((c, i) => (c, i))) Text(c.ToString(), 320 + i * 9, 619.4f + (i % 2) * .2f); } else Text("OWNER", 320, 620);
            Text("TENANT", 60, 620); Text("Preserved clause", 60 + drift, 760);
            if (headingOtherPage) page = pdf.AddNewPage();
            if (!clean) { if (!missingOwner) { if (splitAnchor) { Text("BHOMEANCHOR", 320, 600); Text("OWNER", 320, 580); } else Text(DocxPlaceholderProcessor.OwnerMarker, 320, 600); } Text(DocxPlaceholderProcessor.TenantMarker, 60, 600); }
        }
        return s.ToArray();
    }
    [Fact]
    public void FallbackGlyphDescentsDoNotSplitOneHeadingIntoRoundedBuckets()
    {
        var hints = new Dictionary<string, string> { { ContractSignatureSlots.Owner, "OWNER" }, { ContractSignatureSlots.Tenant, "TENANT" } };
        Assert.Equal(2, ContractTemplatePdfProof.ResolveSlots(Geometry(splitGlyphs: true), hints).Count);
    }
    [Theory]
    [InlineData(true, false, false, "signature_anchor_unresolved")]
    [InlineData(false, true, false, "signature_anchor_wrapped")]
    [InlineData(false, false, true, "signature_heading_unresolved")]
    public void MissingOwnerWrappedAnchorAndDifferentPageHeadingStayBlocked(bool missing, bool split, bool otherPage, string code)
    {
        var hints = new Dictionary<string, string> { { ContractSignatureSlots.Owner, "OWNER" }, { ContractSignatureSlots.Tenant, "TENANT" } };
        var e = Assert.Throws<TemplateEngineException>(() => ContractTemplatePdfProof.ResolveSlots(Geometry(missingOwner: missing, splitAnchor: split, headingOtherPage: otherPage), hints)); Assert.Contains(e.Errors, x => x.Code == code);
    }
    [Fact]
    public void MarkerRemainderAndCleanLayoutDriftStayBlocked()
    {
        var marked = Geometry(); ContractTemplatePdfProof.VerifyCleanLayout(marked, Geometry(clean: true));
        Assert.Contains(Assert.Throws<TemplateEngineException>(() => ContractTemplatePdfProof.VerifyCleanLayout(marked, marked)).Errors, x => x.Code == "signature_marker_remaining");
        Assert.Contains(Assert.Throws<TemplateEngineException>(() => ContractTemplatePdfProof.VerifyCleanLayout(marked, Geometry(clean: true, drift: 3))).Errors, x => x.Code == "signature_layout_changed");
    }
}
