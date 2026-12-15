using BHome.Application.Contracts;
using BHome.Application.PaymentsDebt;
using iText.Kernel.Pdf;
using Microsoft.Extensions.DependencyInjection;
using BHome.Infrastructure.Contracts;
using Microsoft.Extensions.Configuration;
using System.IO.Compression;
using System.Xml.Linq;

namespace BHome.IntegrationTests.Contracts;

[Trait("Category", "Unit")]
public sealed class ContractAdvanceRentPresentationTests
{
    [Theory]
    [InlineData(1)]
    [InlineData(7)]
    public async Task MainTemplateFormatsPaymentScheduleAndPreservesTerms(int count)
    {
        var data = TableTemplateRepairTests.Data();
        var quote = new AdvanceRentSummary(count, 0, true, count, 4600000, 0, 4600000, 0, 0, "REGISTERED",
            AdvanceRentPlan.Create(new(2026, 12, 3), new(2027, 6, 3), 2300000, count));
        var terms = "Điều khoản trước.\n" + AdvanceRentPlan.Terms(quote) + "\nNỘI QUY CƠ SỞ ĐƯỢC THỎA THUẬN\nĐiều khoản sau.";
        data.Contract.Terms = terms;
        var renderer = new MainDraftRenderer(new ConfigurationBuilder().Build(), TimeProvider.System);
        var bytes = await renderer.DocxAsync(data, default);
        XNamespace w = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
        using var archive = new ZipArchive(new MemoryStream(bytes));
        using var input = archive.GetEntry("word/document.xml")!.Open();
        var xml = XDocument.Load(input);
        string Text(XElement e) => string.Concat(e.Descendants(w + "t").Select(t => t.Value));
        var schedule = Assert.Single(xml.Descendants(w + "tbl"), e => Text(e).Contains("Số tiền (VNĐ)"));
        Assert.Equal(count + 1, schedule.Elements(w + "tr").Count());
        Assert.NotNull(schedule.Descendants(w + "tblHeader").SingleOrDefault());
        Assert.Contains("2.300.000 VNĐ", Text(schedule));
        var totals = Assert.Single(xml.Descendants(w + "tbl"), e => Text(e).Contains("Tổng thanh toán"));
        Assert.Contains("4.600.000 VNĐ", Text(totals));
        Assert.Contains("0 VNĐ", Text(totals));
        Assert.All(totals.Elements(w + "tr"), row => Assert.Equal("right",
            row.Elements(w + "tc").Last().Descendants(w + "jc").Single().Attribute(w + "val")?.Value));
        Assert.Contains(xml.Descendants(w + "p"), p => Text(p) == "Điều khoản trước.");
        Assert.Contains(xml.Descendants(w + "p"), p => Text(p) == "NỘI QUY CƠ SỞ ĐƯỢC THỎA THUẬN");
        Assert.Contains(xml.Descendants(w + "p"), p => Text(p) == "Điều khoản sau.");
        Assert.Equal(terms, data.Contract.Terms);
        Assert.Equal(bytes, ContractTermsPresentation.FormatDocx(bytes));
        var preview = Environment.GetEnvironmentVariable("BHOME_SYNTHETIC_DOCX_PREVIEW");
        if (!string.IsNullOrWhiteSpace(preview)) await File.WriteAllBytesAsync(preview.Replace(".docx", $"-{count}.docx"), bytes);
    }

    [Fact]
    public async Task StoredScheduleRendersAsRowsWithGroupedAmountsWithoutChangingSnapshot()
    {
        var periods = AdvanceRentPlan.Create(new(2026, 12, 3), new(2027, 6, 3), 2300000, 7);
        var quote = new AdvanceRentSummary(7, 0, true, 7, 4600000, 13800000, 18400000, 0, 0, "REGISTERED", periods);
        var terms = "Điều khoản trước lịch thanh toán.\n" + AdvanceRentPlan.Terms(quote) + "\nĐiều khoản cuối giữ nguyên.";
        var snapshot = ContractPdfRendererTests.Seal(ContractPdfRendererTests.Snapshot() with
        {
            Terms = terms,
            StartDate = new(2026, 12, 3),
            EndDate = new(2027, 6, 3),
            MonthlyRent = 2300000,
            RequiredDeposit = 2300000
        });
        using var backend = ContractPdfRendererTests.Backend();
        var bytes = await backend.GetRequiredService<IContractDocumentRenderer>().RenderAsync(snapshot, default);
        using var pdf = new PdfDocument(new PdfReader(new MemoryStream(bytes)));
        var text = System.Text.RegularExpressions.Regex.Replace(ContractPdfRendererTests.Text(pdf), @"\s+", " ");
        Assert.Contains("Thanh toán tiền thuê 7 kỳ", text);
        Assert.Contains("Số tiền (VNĐ)", text);
        Assert.Contains("03/12/2026", text);
        Assert.Contains("03/06/2027", text);
        Assert.Equal(7, text.Split("2.300.000 VNĐ").Length - 1);
        Assert.Contains("4.600.000 VNĐ", text);
        Assert.Contains("13.800.000 VNĐ", text);
        Assert.Contains("18.400.000 VNĐ", text);
        Assert.Contains("Điều khoản trước lịch thanh toán.", text);
        Assert.Contains("Điều khoản cuối giữ nguyên.", text);
        Assert.Contains("giao dịch nguồn", text);
        Assert.Equal(terms, snapshot.Terms);
        Assert.Equal(snapshot.SnapshotHash, pdf.GetDocumentInfo().GetMoreInfo("BHomeSnapshotHash"));
        var previewPath = Environment.GetEnvironmentVariable("BHOME_SYNTHETIC_PDF_PREVIEW");
        if (!string.IsNullOrWhiteSpace(previewPath)) await File.WriteAllBytesAsync(previewPath, bytes);
    }

    [Theory]
    [InlineData("Thanh toán tiền thuê 2 kỳ: 03/12/2026–31/12/2026: 2300000 VNĐ. Khoản bắt buộc: 4600000 VNĐ; trả trước tự nguyện bổ sung: 0 VNĐ; tổng: 4600000 VNĐ.")]
    [InlineData("Điều khoản tự nhập: tiền thuê 2300000 VNĐ; <b>không phải HTML</b>.")]
    public async Task UnrecognizedOrIncompleteSchedulesRemainVerbatim(string terms)
    {
        var snapshot = ContractPdfRendererTests.Seal(ContractPdfRendererTests.Snapshot() with { Terms = terms });
        using var backend = ContractPdfRendererTests.Backend();
        var bytes = await backend.GetRequiredService<IContractDocumentRenderer>().RenderAsync(snapshot, default);
        using var pdf = new PdfDocument(new PdfReader(new MemoryStream(bytes)));
        var text = ContractPdfRendererTests.Text(pdf);
        Assert.Contains(System.Text.RegularExpressions.Regex.Replace(terms, @"\s", ""),
            System.Text.RegularExpressions.Regex.Replace(text, @"\s", ""));
        Assert.DoesNotContain("Số tiền (VNĐ)", text);
    }
}
