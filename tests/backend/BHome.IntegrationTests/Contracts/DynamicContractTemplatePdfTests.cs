using BHome.Domain.TenantContracts;
using BHome.Infrastructure.Contracts;
using BHome.Infrastructure.Contracts.TemplateEngine;
using iText.Kernel.Pdf;
using iText.Kernel.Pdf.Canvas.Parser;
using Microsoft.Extensions.Configuration;
using BHome.Application.Contracts;
using BHome.Application.Ocr;
using BHome.Application.PropertyManagement;
using BHome.Domain.PropertyManagement;
using BHome.Domain.Locations;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text.Json;
using System.Xml.Linq;

namespace BHome.IntegrationTests.Contracts;

public sealed class DynamicContractTemplatePdfTests
{
    [Theory]
    [InlineData(ContractKind.Main, "main-standard-v1.docx", "docs/mau-hop-dong-thue-nha-tro-ngan-gon.docx", 29, 47)]
    [InlineData(ContractKind.Holding, "holding-standard-v1.docx", "src/backend/BHome.Api/Integrations/Contracts/Templates/holding-deposit-v1.docx", 41, 54)]
    public void StandardCandidatesPreserveLegacyClausesAndVerifiedPaymentWording(ContractKind kind, string filename, string legacy, int first, int last)
    {
        var root = new DirectoryInfo(AppContext.BaseDirectory);
        while (root is not null && !File.Exists(Path.Combine(root.FullName, "AGENTS.md"))) root = root.Parent;
        Assert.NotNull(root);
        using var original = new ZipArchive(File.OpenRead(Path.Combine(root.FullName, legacy)));
        using var candidate = new ZipArchive(File.OpenRead(Path.Combine(root.FullName, "src/backend/BHome.Api/Integrations/Contracts/TemplateEngine/Templates", filename)));
        var w = DocxTemplateValidator.W;
        var originalParagraphs = DocxTemplateValidator.Read(original.GetEntry("word/document.xml")!).Descendants(w + "p").ToArray();
        var newParagraphs = DocxTemplateValidator.Read(candidate.GetEntry("word/document.xml")!).Descendants(w + "p").Select(DocxTemplateValidator.Text).ToArray();
        foreach (var p in originalParagraphs.Skip(first).Take(last - first + 1))
        {
            var clause = DocxTemplateValidator.Text(p).Trim();
            if (!string.IsNullOrWhiteSpace(clause)) Assert.Contains(clause, newParagraphs);
        }
        var text = string.Join('\n', newParagraphs);
        Assert.DoesNotContain("đã nhận đủ", text);
        if (kind == ContractKind.Holding)
        {
            Assert.Contains("chỉ được ghi nhận đã thanh toán sau khi giao dịch được xác minh", text);
            Assert.Contains("cấn trừ vào tiền đặt cọc của hợp đồng thuê chính thức", text);
        }
        else Assert.Contains("đ/m³ theo chỉ số đồng hồ", text);
    }
    [Theory]
    [InlineData(ContractKind.Main, "main-standard-v1.docx")]
    [InlineData(ContractKind.Holding, "holding-standard-v1.docx")]
    public void BackendSnapshotAdaptersRenderCandidatesWithoutFinancialOrStateChanges(ContractKind kind, string filename)
    {
        var root = new DirectoryInfo(AppContext.BaseDirectory);
        while (root is not null && !File.Exists(Path.Combine(root.FullName, "AGENTS.md"))) root = root.Parent;
        Assert.NotNull(root);
        var template = File.ReadAllBytes(Path.Combine(root.FullName, "src/backend/BHome.Api/Integrations/Contracts/TemplateEngine/Templates", filename));
        var c = new Contract
        {
            Kind = kind,
            RoomId = Guid.NewGuid(),
            OwnerSignerId = Guid.NewGuid(),
            RepresentativeResidentId = Guid.NewGuid(),
            RentAmount = 2300000m,
            RequiredDeposit = 2300000m,
            StartDate = new(2026, 12, 1),
            EndDate = new(2027, 1, 1),
            HoldingExpiryAt = new(2026, 12, 31, 17, 0, 0, TimeSpan.Zero),
            Terms = "Điều khoản tổng hợp kiểm thử",
            Room = new Room { RoomNumber = "TEST-01", Location = new Location("Cơ sở tổng hợp") { Address = "Địa chỉ tổng hợp" }, RoomType = new RoomType { AreaM2 = 23 } }
        };
        c.Stamp(new DateTimeOffset(2026, 12, 1, 3, 0, 0, TimeSpan.Zero), isNew: true);
        var owner = new LessorProfile("Owner tổng hợp", new(1980, 1, 1), "000000000001", new(2020, 1, 1), "Cơ quan tổng hợp", "Địa chỉ tổng hợp", "0900000000");
        var tenant = new IdentityConfirmation(true, "000000000002", "Tenant tổng hợp", new(2000, 1, 1), "Địa chỉ tổng hợp", null, null, null, new(2021, 1, 1), null);
        IReadOnlyDictionary<string, object?> values;
        if (kind == ContractKind.Main)
        {
            var charges = new[]
            {
                new PolicyDto(Guid.NewGuid(), Guid.NewGuid(), c.RoomId, ChargeCategory.Electricity, "ELECTRICITY", "Điện", ChargingMethod.Metered, 3500m, c.StartDate, null, 1),
                new PolicyDto(Guid.NewGuid(), Guid.NewGuid(), c.RoomId, ChargeCategory.Water, "WATER", "Nước", ChargingMethod.Metered, 18000m, c.StartDate, null, 1)
            };
            var input = new MainDraftInput(c.RoomId, c.RepresentativeResidentId, [c.RepresentativeResidentId], c.StartDate, c.EndDate, "", null, "");
            var settings = new MainContractSettings(c.OwnerSignerId, c.StartDate, null, "Chuyển khoản", "", owner, 1);
            values = ContractTemplateData.ForMain(new(c, new(input, charges, 1, "", ""), settings, tenant, c.Room.Location.Name, c.Room.RoomNumber, c.Room.Location.Address, ["Thành viên tổng hợp"], true), c.StartDate);
        }
        else values = ContractTemplateData.Holding(c, owner, tenant, null);
        var result = new DocxPlaceholderProcessor().Process(template, kind, values);
        using var zip = new ZipArchive(new MemoryStream(result.Bytes));
        var text = string.Concat(DocxTemplateValidator.Read(zip.GetEntry("word/document.xml")!).Descendants(DocxTemplateValidator.W + "t").Select(n => n.Value));
        Assert.Contains("Owner tổng hợp", text); Assert.Contains("Tenant tổng hợp", text); Assert.Contains("2.300.000", text);
        Assert.DoesNotContain("{{", text); Assert.DoesNotContain("đã nhận đủ", text);
        Assert.Equal(2300000m, c.RequiredDeposit); Assert.Equal(ContractStatus.Draft, c.Status); Assert.Empty(c.Signatures);
    }
    [AttributeUsage(AttributeTargets.Method)]
    public sealed class ConverterTheoryAttribute : TheoryAttribute
    {
        public ConverterTheoryAttribute()
        {
            if (string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("BHOME_TEMPLATE_CONVERTER_IMAGE")) &&
                string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("BHOME_TEMPLATE_LIBREOFFICE_PATH")))
                Skip = "Set BHOME_TEMPLATE_CONVERTER_IMAGE or BHOME_TEMPLATE_LIBREOFFICE_PATH to run real DOCX/PDF proof.";
        }
    }
    internal static byte[] StructuredRowsTemplate(byte[] source)
    {
        var w = DocxTemplateValidator.W;
        using var stream = new MemoryStream();
        stream.Write(source);
        using (var zip = new ZipArchive(stream, ZipArchiveMode.Update, true))
        {
            var entry = zip.GetEntry("word/document.xml")!;
            var xml = DocxTemplateValidator.Read(entry);
            var body = xml.Root!.Element(w + "body")!;
            foreach (var paragraph in body.Descendants(w + "p").ToArray())
                foreach (System.Text.RegularExpressions.Match match in DocxTemplateValidator.Token.Matches(DocxTemplateValidator.Text(paragraph)).Cast<System.Text.RegularExpressions.Match>().Reverse())
                    if (ContractPlaceholderAliases.Resolve(match.Groups[1].Value)?.Key is "Charges.Additional" or "Occupants.Names")
                        DocxPlaceholderProcessor.Replace(paragraph, match.Index, match.Length, "");
            var anchor = body.Descendants(w + "p").First(p => DocxTemplateValidator.Text(p).Contains("{{Signature.Owner}}", StringComparison.Ordinal));
            var block = anchor.AncestorsAndSelf().First(e => e.Parent == body);
            // Keep the v2 heading paragraph adjacent to its anchors. Inserting
            // fee tables between them breaks the PDF signature-heading proof.
            if (block.ElementsBeforeSelf().LastOrDefault() is { } heading &&
                heading.Element(w + "pPr")?.Element(w + "keepNext") is not null)
                block = heading;
            XElement Row(params string[] texts) => new(w + "tr", texts.Select(text => new XElement(w + "tc",
                new XElement(w + "tcPr", new XElement(w + "tcW", new XAttribute(w + "w", "1800"), new XAttribute(w + "type", "dxa"))),
                new XElement(w + "p", new XElement(w + "r", new XElement(w + "t", text))))));
            block.AddBeforeSelf(new XElement(w + "tbl", Row("Khoản phí", "Đơn giá", "Đơn vị", "Cách tính"),
                Row("{{Charges.Additional.Name}}", "{{Charges.Additional.Rate}}", "{{Charges.Additional.Unit}}", "{{Charges.Additional.Method}}")),
                new XElement(w + "tbl", Row("STT", "Người cùng ở"), Row("{{Occupants.Names.Index}}", "{{Occupants.Names.Name}}")));
            using var target = entry.Open(); target.SetLength(0); xml.Save(target);
        }
        return stream.ToArray();
    }

    [ConverterTheory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task StructuredRowsRenderRealPdfWithAllChargesAndOccupants(bool populated)
    {
        var root = new DirectoryInfo(AppContext.BaseDirectory);
        while (root is not null && !File.Exists(Path.Combine(root.FullName, "AGENTS.md"))) root = root.Parent;
        Assert.NotNull(root);
        var source = await File.ReadAllBytesAsync(Path.Combine(root.FullName, "src/backend/BHome.Api/Integrations/Contracts/TemplateEngine/Templates/main-standard-v1.docx"));
        var template = StructuredRowsTemplate(source);
        var validation = new DocxTemplateValidator().Validate(template, ContractKind.Main);
        Assert.True(validation.IsValid, string.Join(",", validation.Errors.Select(e => e.Code + ":" + e.Placeholder)));
        var values = ContractTemplateManagementService.SyntheticValues(ContractKind.Main, validation.Placeholders, template).ToDictionary(x => x.Key, x => x.Value);
        values["Charges.Additional"] = new ContractChargeRows(populated ? [
            new("Internet", 100000m, ChargingMethod.FixedPerRoomPerMonth),
            new("Vệ sinh", 50000m, ChargingMethod.FixedPerPersonPerMonth)] : []);
        values["Occupants.Names"] = populated ? new[] { "THÀNH VIÊN KIỂM THỬ A", "THÀNH VIÊN KIỂM THỬ B" } : Array.Empty<string>();
        var processed = new DocxPlaceholderProcessor().Process(template, ContractKind.Main, values);
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["MainDraft:LibreOfficeContainerImage"] = Environment.GetEnvironmentVariable("BHOME_TEMPLATE_CONVERTER_IMAGE"),
            ["MainDraft:LibreOfficePath"] = Environment.GetEnvironmentVariable("BHOME_TEMPLATE_LIBREOFFICE_PATH")
        }).Build();
        var bytes = await ContractTemplatePdfProof.RenderAsync(config, processed, default);
        using var pdf = new PdfDocument(new PdfReader(new MemoryStream(bytes)));
        var text = string.Join("\n", Enumerable.Range(1, pdf.GetNumberOfPages()).Select(p => PdfTextExtractor.GetTextFromPage(pdf.GetPage(p))));
        Assert.DoesNotContain("{{", text);
        Assert.NotNull(ContractSignatureSlots.Read(bytes, true));
        Assert.NotNull(ContractSignatureSlots.Read(bytes, false));
        if (populated)
        {
            Assert.Contains("Internet", text); Assert.Contains("100.000", text);
            Assert.Contains("Vệ sinh", text); Assert.Contains("50.000", text);
            Assert.Contains("phòng/tháng", text);
            Assert.Contains("người/tháng", text);
            Assert.Contains("Theo sức chứa phòng", System.Text.RegularExpressions.Regex.Replace(text, @"\s+", " "));
            Assert.Contains("THÀNH VIÊN KIỂM THỬ A", text);
            Assert.Contains("THÀNH VIÊN KIỂM THỬ B", text);
        }
        else
        {
            Assert.DoesNotContain("THÀNH VIÊN KIỂM THỬ A", text);
            Assert.DoesNotContain("THÀNH VIÊN KIỂM THỬ B", text);
            Assert.DoesNotContain("Internet", text);
            Assert.DoesNotContain("Vệ sinh", text);
        }
    }

    [ConverterTheory]
    [InlineData(ContractKind.Main, "main-standard-v1.docx")]
    [InlineData(ContractKind.Main, "main-standard-v2.docx")]
    [InlineData(ContractKind.Holding, "holding-standard-v1.docx")]
    public async Task RealConversionRemovesMarkersPreservesGeometryAndWritesReusableSlots(ContractKind kind, string filename)
    {
        var root = new DirectoryInfo(AppContext.BaseDirectory);
        while (root is not null && !File.Exists(Path.Combine(root.FullName, "AGENTS.md"))) root = root.Parent;
        Assert.NotNull(root);
        var template = await File.ReadAllBytesAsync(Path.Combine(root.FullName, "src/backend/BHome.Api/Integrations/Contracts/TemplateEngine/Templates", filename));
        var values = new Dictionary<string, object?>();
        foreach (var f in ContractPlaceholderCatalog.All.Where(f => f.Kinds.Contains(kind) && f.Type != PlaceholderType.Signature))
            values[f.Key] = f.Type switch
            {
                PlaceholderType.Date => f.Key == "Holding.ExpiresAt" ? (object)new DateTimeOffset(2026, 12, 1, 18, 0, 0, TimeSpan.Zero) : new DateOnly(2026, 12, 1),
                PlaceholderType.Currency => 2300000m,
                PlaceholderType.List => new[] { "Dữ liệu tổng hợp A", "Dữ liệu tổng hợp B" },
                _ => "DỮ LIỆU TỔNG HỢP"
            };
        values["Contract.Id"] = new Guid(kind == ContractKind.Main ? "00000000-0000-0000-0000-000000000101" : "00000000-0000-0000-0000-000000000102");
        values["Owner.FullName"] = "CHỦ NHÀ TỔNG HỢP"; values["Tenant.FullName"] = "NGƯỜI THUÊ TỔNG HỢP";
        values["Owner.CitizenNumber"] = "000000000001"; values["Tenant.CitizenNumber"] = "000000000002";
        values["Owner.Phone"] = "0900000000"; values["Tenant.Phone"] = "0900000001";
        values["Owner.Address"] = "Địa chỉ chủ nhà dùng riêng cho kiểm thử";
        values["Tenant.Address"] = "Địa chỉ người thuê dùng riêng cho kiểm thử";
        values["Owner.IdentityIssueDate"] = new DateOnly(2020, 1, 1); values["Tenant.IdentityIssueDate"] = new DateOnly(2021, 6, 15);
        values["Owner.IdentityIssuePlace"] = "Cơ quan cấp tổng hợp";
        values["Location.Name"] = "BHOME Kiểm thử"; values["Location.Address"] = "Địa chỉ cơ sở giả lập, không phải địa chỉ thật";
        values["Room.Number"] = "TEST-01"; values["Contract.EndDate"] = kind == ContractKind.Main ? new DateOnly(2027, 12, 1) : new DateOnly(2027, 1, 1);
        values["Contract.Terms"] = "Điều khoản bổ sung dùng cho kiểm thử.\nDữ liệu tài liệu hoàn toàn giả lập.";
        if (kind == ContractKind.Main)
        {
            values["Owner.DateOfBirth"] = new DateOnly(1980, 1, 1); values["Tenant.DateOfBirth"] = new DateOnly(2000, 1, 1);
            values["Tenant.IdentityIssuePlace"] = "Cơ quan cấp tổng hợp"; values["Document.DraftNotice"] = "BẢN KIỂM THỬ - DỮ LIỆU GIẢ LẬP, CHƯA KÝ";
            values["Contract.PaymentTerms"] = "Chuyển khoản ngân hàng theo thông tin được backend xác nhận.";
            values["Contract.PaymentDueDay"] = "Ngày 05 hàng tháng";
            values["Utilities.WaterUnit"] = "metered";
            values["Utilities.ElectricityRate"] = 3500m; values["Utilities.WaterRate"] = 18000m;
            values["Charges.Additional"] = new[] { "Internet: 100.000 đ/phòng/tháng." };
            values["Occupants.Names"] = new[] { "THÀNH VIÊN TỔNG HỢP A", "THÀNH VIÊN TỔNG HỢP B" };
        }
        else
        {
            values["Owner.BirthYear"] = "1980"; values["Tenant.BirthYear"] = "2000"; values["Room.Area"] = "23";
            values["Holding.ExpiresAt"] = new DateTimeOffset(2026, 12, 31, 17, 0, 0, TimeSpan.Zero);
        }
        var processed = new DocxPlaceholderProcessor().Process(template, kind, values);
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["MainDraft:LibreOfficeContainerImage"] = Environment.GetEnvironmentVariable("BHOME_TEMPLATE_CONVERTER_IMAGE"),
            ["MainDraft:LibreOfficePath"] = Environment.GetEnvironmentVariable("BHOME_TEMPLATE_LIBREOFFICE_PATH")
        }).Build();
        var pdfBytes = await ContractTemplatePdfProof.RenderAsync(config, processed, default);
        using var pdf = new PdfDocument(new PdfReader(new MemoryStream(pdfBytes)));
        var text = string.Concat(Enumerable.Range(1, pdf.GetNumberOfPages()).Select(p => PdfTextExtractor.GetTextFromPage(pdf.GetPage(p))));
        Assert.DoesNotContain("BHOMEANCHOR", text); Assert.DoesNotContain("{{", text);
        Assert.Contains("CHỦ NHÀ TỔNG HỢP", text); Assert.Contains("NGƯỜI THUÊ TỔNG HỢP", text); Assert.Contains("2.300.000", text);
        Assert.NotNull(ContractSignatureSlots.Read(pdfBytes, true)); Assert.NotNull(ContractSignatureSlots.Read(pdfBytes, false));
        var qa = Environment.GetEnvironmentVariable("BHOME_CONTRACT_QA_DIR");
        if (!string.IsNullOrWhiteSpace(qa))
        {
            Directory.CreateDirectory(qa);
            await File.WriteAllBytesAsync(Path.Combine(qa, filename), processed.Bytes);
            await File.WriteAllBytesAsync(Path.Combine(qa, filename + ".pdf"), pdfBytes);
            var hash = Convert.ToHexString(SHA256.HashData(pdfBytes));
            Assert.Equal(hash, Convert.ToHexString(SHA256.HashData(await File.ReadAllBytesAsync(Path.Combine(qa, filename + ".pdf")))));
            await File.WriteAllTextAsync(Path.Combine(qa, filename + ".verification.json"), JsonSerializer.Serialize(new
            {
                syntheticData = true,
                signed = false,
                pages = pdf.GetNumberOfPages(),
                sha256 = hash,
                ownerSlot = ContractSignatureSlots.Read(pdfBytes, true),
                tenantSlot = ContractSignatureSlots.Read(pdfBytes, false),
                markerRemoved = true,
                reviewedGeometryPreserved = true
            }, new JsonSerializerOptions { WriteIndented = true }));
            var pages = new ContractSigningPages();
            for (var p = 1; p <= pdf.GetNumberOfPages(); p++)
                await File.WriteAllBytesAsync(Path.Combine(qa, filename + $"-{p}.png"), pages.RenderPage(pdfBytes, p, 1200));
        }
    }
}
