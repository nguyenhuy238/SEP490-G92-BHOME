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
}
