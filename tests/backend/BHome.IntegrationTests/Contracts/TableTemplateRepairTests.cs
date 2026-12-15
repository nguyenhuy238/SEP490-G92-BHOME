using System.Security.Cryptography;
using System.IO.Compression;
using System.Xml.Linq;
using System.Text.Json;
using BHome.Application.Contracts;
using BHome.Application.Ocr;
using BHome.Application.PropertyManagement;
using BHome.Domain.Locations;
using BHome.Domain.PropertyManagement;
using BHome.Domain.TenantContracts;
using BHome.Infrastructure.Contracts;
using BHome.Infrastructure.Contracts.TemplateEngine;
using iText.Kernel.Pdf;
using iText.Kernel.Pdf.Canvas.Parser;
using Microsoft.Extensions.Configuration;

namespace BHome.IntegrationTests.Contracts;

public sealed class TableTemplateRepairTests
{
    internal static MainDraftRenderData Data(string roomNumber = "TEST-01", int dueDay = 5)
    {
        var location = new Location("Cơ sở tổng hợp " + roomNumber) { Address = "Địa chỉ giả lập " + roomNumber };
        var room = new Room { Location = location, LocationId = location.Id, RoomNumber = roomNumber };
        var contract = new Contract { Room = room, RoomId = room.Id, StartDate = new(2026, 12, 1), EndDate = new(2027, 12, 1), RentAmount = 2300000m, RequiredDeposit = 2300000m, Terms = "Điều khoản tổng hợp kiểm thử" };
        var owner = new LessorProfile("CHỦ NHÀ TỔNG HỢP", new(1980, 1, 1), "000000000001", new(2020, 1, 1), "Nơi cấp giả lập", "Địa chỉ chủ nhà giả lập", "0900000000");
        var tenant = new IdentityConfirmation(true, "000000000002", "NGƯỜI THUÊ TỔNG HỢP", new(2000, 1, 1), "Địa chỉ người thuê giả lập", null, null, null, new(2021, 1, 1), null);
        var input = new MainDraftInput(room.Id, Guid.NewGuid(), [], contract.StartDate, contract.EndDate, "", "0900000001", "Nơi cấp giả lập");
        var charges = new[] {
            new PolicyDto(Guid.NewGuid(), location.Id, room.Id, ChargeCategory.Electricity, "ELECTRICITY", "Điện", ChargingMethod.Metered, 3500m, contract.StartDate, null, 1),
            new PolicyDto(Guid.NewGuid(), location.Id, room.Id, ChargeCategory.Water, "WATER", "Nước", ChargingMethod.FixedPerPersonPerMonth, 50000m, contract.StartDate, null, 1)
        };
        var state = new MainDraftState(input, charges, 1, "settings-test-hash", "template-test-hash", new(location.Id, contract.StartDate, dueDay, 0, 1));
        return new(contract, state, new(contract.OwnerSignerId, contract.StartDate, null, "Chuyển khoản", "", owner, 1), tenant, location.Name, roomNumber, location.Address);
    }

    [Fact]
    public void ProviderUsesSealedDueScheduleAndRejectsCrossLocationOrMissingData()
    {
        var first = Data(); var second = Data("TEST-02", 20);
        var values = ContractTemplateData.ForMain(first, first.Contract.StartDate);
        Assert.Contains("Ngày 05", values["Contract.PaymentDueDay"]!.ToString());
        Assert.Null(values["Room.Area"]);
        Assert.Equal("TEST-01", values["Room.Number"]);
        Assert.Equal("TEST-02", ContractTemplateData.ForMain(second, second.Contract.StartDate)["Room.Number"]);
        Assert.Contains("Ngày 20", ContractTemplateData.ForMain(second, second.Contract.StartDate)["Contract.PaymentDueDay"]!.ToString());
        Assert.Throws<TemplateEngineException>(() => ContractTemplateData.ForMain(first with { State = first.State with { PaymentSchedule = second.State.PaymentSchedule } }, first.Contract.StartDate));
        Assert.Null(ContractTemplateData.ForMain(first with { State = first.State with { PaymentSchedule = null } }, first.Contract.StartDate)["Contract.PaymentDueDay"]);
        var old = first.State with { PaymentSchedule = null };
        var legacy = new { old.Input, old.Charges, old.SettingsVersion, old.SettingsHash, old.TemplateHash };
        Assert.Equal(JsonSerializer.Serialize(legacy, ContractInputJson.HashOptions), JsonSerializer.Serialize(old, ContractInputJson.HashOptions));
    }

    [DynamicContractTemplatePdfTests.ConverterTheory]
    [InlineData("02_dang_bang.docx")]
    public async Task OriginalTableTemplateRendersBackendSnapshotWithVerifiedPdf(string name)
    {
        var root = new DirectoryInfo(AppContext.BaseDirectory);
        while (root is not null && !File.Exists(Path.Combine(root.FullName, "AGENTS.md"))) root = root.Parent;
        var source = await File.ReadAllBytesAsync(Path.Combine(root!.FullName, "tests/fixtures/contract-template-repair", name));
        var recognized = new DocxTemplateRecognitionEngine().Analyze(source, ContractKind.Main);
        Assert.True(recognized.IsValid);
        var data = Data();
        var processed = new DocxPlaceholderProcessor().Process(recognized.NormalizedDocx, ContractKind.Main, ContractTemplateData.ForMain(data, data.Contract.StartDate));
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["MainDraft:LibreOfficeContainerImage"] = Environment.GetEnvironmentVariable("BHOME_TEMPLATE_CONVERTER_IMAGE"),
            ["MainDraft:LibreOfficePath"] = Environment.GetEnvironmentVariable("BHOME_TEMPLATE_LIBREOFFICE_PATH")
        }).Build();
        var pdfBytes = await ContractTemplatePdfProof.RenderAsync(config, processed, default);
        using var pdf = new PdfDocument(new PdfReader(new MemoryStream(pdfBytes)));
        var text = string.Join('\n', Enumerable.Range(1, pdf.GetNumberOfPages()).Select(p => PdfTextExtractor.GetTextFromPage(pdf.GetPage(p))));
        Assert.Contains("CHỦ NHÀ TỔNG HỢP", text); Assert.Contains("NGƯỜI THUÊ TỔNG HỢP", text);
        Assert.Contains("TEST-01", text); Assert.Contains("Ngày 05", text); Assert.Contains("Chưa cung cấp", text);
        Assert.DoesNotContain("{{", text); Assert.DoesNotContain("BHOMEANCHOR", text);
        Assert.Contains("Bên cho thuê bàn giao phòng đúng thỏa thuận.", text);
        var output = Path.Combine(root.FullName, ".tools/template-repair/rendered"); Directory.CreateDirectory(output);
        // Export a human-review DOCX with empty signing lines. Internal PDF
        // measurement markers are never part of the deliverable document.
        using var review = new MemoryStream(); review.Write(processed.Bytes);
        using (var zip = new ZipArchive(review, ZipArchiveMode.Update, true))
        {
            foreach (var (part, xml) in DocxTemplateValidator.Stories(zip))
            {
                var w = DocxTemplateValidator.W;
                foreach (var p in xml.Descendants(w + "p").Where(p => p.Attributes().Any(a => a.Name.Namespace == DocumentRecognitionPolicy.Namespace && a.Name.LocalName is "ownerHeading" or "tenantHeading")))
                {
                    var spacing = p.Element(w + "pPr")!.Element(w + "spacing")!;
                    spacing.SetAttributeValue(w + "line", "240"); spacing.SetAttributeValue(w + "lineRule", "exact");
                }
                foreach (var t in xml.Descendants(w + "t").Where(t => t.Value is DocxPlaceholderProcessor.OwnerMarker or DocxPlaceholderProcessor.TenantMarker)) t.Value = " ";
                using var target = zip.GetEntry(part)!.Open(); target.SetLength(0); xml.Save(target, SaveOptions.DisableFormatting);
            }
        }
        Assert.DoesNotContain("BHOMEANCHOR", DocumentRecognitionPolicy.Text(review.ToArray()));
        await File.WriteAllBytesAsync(Path.Combine(output, "02_dang_bang-filled.docx"), review.ToArray());
        await File.WriteAllBytesAsync(Path.Combine(output, "02_dang_bang-filled.pdf"), pdfBytes);
        var pages = new ContractSigningPages();
        for (var page = 1; page <= pdf.GetNumberOfPages(); page++)
            await File.WriteAllBytesAsync(Path.Combine(output, $"page-{page}.png"), pages.RenderPage(pdfBytes, page, 1200));
        await File.WriteAllTextAsync(Path.Combine(output, "render-evidence.json"), JsonSerializer.Serialize(new { SourceSha256 = Convert.ToHexString(SHA256.HashData(source)), Pages = pdf.GetNumberOfPages(), SyntheticBackendSnapshot = true, recognized.RecognitionIssues, Text = text }, new JsonSerializerOptions { WriteIndented = true }));
    }
}
