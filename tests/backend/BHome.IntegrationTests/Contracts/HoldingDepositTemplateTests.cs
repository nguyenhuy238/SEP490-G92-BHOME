using BHome.Application.Contracts;
using BHome.Application.Ocr;
using BHome.Domain.Locations;
using BHome.Domain.PropertyManagement;
using BHome.Domain.TenantContracts;
using BHome.Infrastructure.Contracts;
using iText.Kernel.Pdf;
using Microsoft.Extensions.Configuration;
using System.IO.Compression;
using System.Xml.Linq;

namespace BHome.IntegrationTests.Contracts;

public sealed class HoldingDepositTemplateTests
{
    [Fact]
    public void HoldingDisplayCodeIsPrintedInTheDocument()
    {
        var c = Draft();
        c.ContractCode = "ST - P.201 - 07/12/2026 - GC - 001";
        using var archive = new ZipArchive(new MemoryStream(HoldingDepositRenderer.Docx(c, Owner, Tenant, null)));
        using var stream = archive.GetEntry("word/document.xml")!.Open();
        XNamespace w = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
        var text = string.Concat(XDocument.Load(stream).Descendants(w + "t").Select(n => n.Value));
        Assert.Contains("Mã hợp đồng: " + c.ContractCode, text);
        Assert.DoesNotContain(c.Id.ToString(), text);
    }

    private static readonly LessorProfile Owner = new("Chủ nhà kiểm thử", new(1980, 1, 1), "000000000001",
        new(2020, 1, 1), "Cơ quan kiểm thử", "Địa chỉ chủ nhà", "0900000000");
    private static readonly IdentityConfirmation Tenant = new(true, "000000000002", "Người thuê kiểm thử",
        new(2000, 1, 1), "Địa chỉ người thuê", null, null, null, new(2021, 6, 15), null);

    private static Contract Draft()
    {
        var contract = new Contract
        {
            Kind = ContractKind.Holding,
            StartDate = new(2026, 11, 22),
            EndDate = new(2027, 1, 22),
            HoldingExpiryAt = new DateTimeOffset(2026, 11, 24, 17, 0, 0, TimeSpan.Zero),
            RentAmount = 2300000,
            RequiredDeposit = 2300000,
            Terms = "Điều khoản bổ sung kiểm thử.",
            Room = new Room
            {
                RoomNumber = "P.102",
                Location = new Location("Cơ sở kiểm thử") { Address = "Địa chỉ phòng kiểm thử" },
                RoomType = new RoomType { AreaM2 = 23 }
            }
        };
        var createdAt = new DateTimeOffset(2026, 11, 22, 3, 0, 0, TimeSpan.Zero);
        contract.AgreedPriceSnapshot = System.Text.Json.JsonSerializer.Serialize(new HoldingPriceSnapshot(
            contract.RentAmount, contract.RequiredDeposit, contract.StartDate, contract.EndDate,
            contract.HoldingExpiryAt!.Value, "HoldingDraft", createdAt,
            [new HoldingPriceCharge(Guid.NewGuid(), "RENT", (int)ChargeCategory.Rent,
                (int)ChargingMethod.FixedPerRoomPerMonth, contract.RentAmount, contract.StartDate, null, 1)]));
        contract.Stamp(createdAt, isNew: true);
        return contract;
    }

    [Fact]
    public void UnconfirmedIdentityCannotAppearOnTheContract()
    {
        var error = Assert.Throws<ContractException>(() => HoldingDepositRenderer.Docx(Draft(), Owner, Tenant with { HumanConfirmed = false }, null));
        Assert.Equal("confirmed_identity_required", error.Code);
    }

    [Fact]
    public async Task SuppliedTemplateKeepsPenaltyClausesAndPlacesBothSignersOnTheSamePdf()
    {
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["MainDraft:LibreOfficeContainerImage"] = "bhome/contract-converter:local"
        }).Build();
        var contract = Draft();
        var policyId = Guid.NewGuid();
        var policyHash = new string('D', 64);
        contract.Terms += $"\nNỘI QUY ĐƯỢC THỎA THUẬN {policyId:D} / phiên bản 1 / SHA256 {policyHash}\n" +
            "NQ-01 – Nội quy sinh hoạt chung\n" +
            "Giữ vệ sinh phòng và khu vực chung.\nHạn chế tiếng ồn từ 22h đến 6h.";
        var docx = HoldingDepositRenderer.Docx(contract, Owner, Tenant, "0911111111");
        using (var archive = new ZipArchive(new MemoryStream(docx)))
        {
            using var stream = archive.GetEntry("word/document.xml")!.Open();
            XNamespace w = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
            var content = string.Concat(XDocument.Load(stream).Descendants(w + "t").Select(node => node.Value));
            Assert.Contains($"Mã hợp đồng: {contract.Id:D}", content);
        }
        var bytes = await new HoldingDepositRenderer(config).PdfAsync(contract, Owner, Tenant, "0911111111", default);
        using var pdf = new PdfDocument(new PdfReader(new MemoryStream(bytes)));
        var accepted = new InternalAcceptanceRenderer().Accept(bytes, [[new(.1, .1), new(.8, .8)]],
            Guid.NewGuid(), DateTimeOffset.UtcNow, "synthetic");
        using (var acceptedPdf = new PdfDocument(new PdfReader(new MemoryStream(accepted.Pdf))))
        {
            Assert.Equal(pdf.GetNumberOfPages(), acceptedPdf.GetNumberOfPages());
            Assert.DoesNotContain("INTERNAL ELECTRONIC ACCEPTANCE", ContractPdfRendererTests.Text(acceptedPdf));
            Assert.DoesNotContain("Reviewed source SHA-256", ContractPdfRendererTests.Text(acceptedPdf));
        }
        var qa = Environment.GetEnvironmentVariable("BHOME_CONTRACT_QA_DIR");
        if (!string.IsNullOrWhiteSpace(qa))
        {
            Directory.CreateDirectory(qa);
            await File.WriteAllBytesAsync(Path.Combine(qa, "holding-template.docx"), docx);
            await File.WriteAllBytesAsync(Path.Combine(qa, "holding-template.pdf"), bytes);
            var pages = new ContractSigningPages();
            for (var page = 1; page <= pdf.GetNumberOfPages(); page++)
                await File.WriteAllBytesAsync(Path.Combine(qa, $"holding-template-{page}.png"), pages.RenderPage(bytes, page, 1100));
        }
        // Line wrapping in a formatted PDF may insert line breaks within a clause.
        var text = System.Text.RegularExpressions.Regex.Replace(ContractPdfRendererTests.Text(pdf), @"\s+", " ");
        Assert.Contains("HỢP ĐỒNG NHẬN TIỀN ĐẶT CỌC", text);
        Assert.Contains($"Mã hợp đồng: {contract.Id:D}", text);
        Assert.Contains("000000000001", text);
        Assert.Contains("000000000002", text);
        Assert.Contains("P.102", text);
        Assert.Contains("2.300.000", text);
        Assert.Contains("cấn trừ vào tiền đặt cọc", text);
        Assert.Contains("Bên A vi phạm cam kết sẽ phải trả lại", text);
        Assert.Contains("Bên B vi phạm cam kết sẽ bị mất toàn bộ số tiền", text);
        Assert.Contains("NỘI QUY CƠ SỞ ĐƯỢC THỎA THUẬN", text);
        Assert.Contains("NQ-01 – Nội quy sinh hoạt chung", text);
        Assert.Contains("Giữ vệ sinh phòng và khu vực chung", text);
        Assert.Contains("Hạn chế tiếng ồn từ 22h đến 6h", text);
        Assert.DoesNotContain(policyId.ToString(), text);
        Assert.DoesNotContain(policyHash, text);
        Assert.DoesNotContain("SHA256", text);
        Assert.DoesNotContain("phiên bản", text, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("Bên A đã nhận đủ", text);
        Assert.DoesNotContain("Tp. Hồ Chí Minh", text);
        var owner = Assert.IsType<SignaturePlacementInput>(ContractSignatureSlots.Read(bytes, true));
        var tenant = Assert.IsType<SignaturePlacementInput>(ContractSignatureSlots.Read(bytes, false));
        Assert.Equal(owner.Page, tenant.Page);
        Assert.True(owner.X + owner.Width < tenant.X);
        Assert.True(owner.Y < .85);
    }

    [Fact]
    public void ConfiguredHoldingDocumentBindsRelativeDurationAndPaymentWindow()
    {
        var contract = Draft();
        var policy = new HoldingPolicyFields(15, 20, 50, 24);
        var amounts = policy.Calculate(contract.RentAmount, 3);
        contract.RequiredDeposit = amounts.Deposit;
        ContractChargeSnapshot.Store(contract,
            [new(Guid.Empty, "RENT", (int)ChargeCategory.Rent, (int)ChargingMethod.FixedPerRoomPerMonth,
                contract.RentAmount, contract.StartDate, null, 0)],
            "HoldingDraft", contract.CreatedAt, holdingPolicy: new(policy, 3, contract.HoldingExpiryAt!.Value,
                amounts.Minimum, amounts.Daily, contract.RentAmount));
        var docx = HoldingDepositRenderer.Docx(contract, Owner, Tenant, "0911111111");
        using var archive = new ZipArchive(new MemoryStream(docx));
        using var stream = archive.GetEntry("word/document.xml")!.Open();
        XNamespace w = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
        var text = string.Concat(XDocument.Load(stream).Descendants(w + "t").Select(node => node.Value));
        Assert.Contains("trong 3 ngày kể từ khi hợp đồng giữ chỗ được kích hoạt", text);
        Assert.Contains("thanh toán trong 24 giờ kể từ khi hai bên hoàn tất ký", text);
        Assert.Contains("hoàn tất ký trước 00:00 25/11/2026", text);
    }

    [Fact]
    public void LegacyPolicyBindingMetadataIsReplacedByReadablePolicyHeadingAndContentIsKept()
    {
        var contract = Draft();
        var policyId = Guid.NewGuid();
        var hash = new string('A', 64);
        contract.Terms = $"Điều khoản giữ chỗ.\nNỘI QUY ĐƯỢC THỎA THUẬN {policyId:D} / phiên bản 1 / SHA256 {hash}\nNQ-01 – Nội quy sinh hoạt chung\nGiữ vệ sinh phòng và khu vực chung.\nHạn chế tiếng ồn từ 22h đến 6h.";

        var docx = HoldingDepositRenderer.Docx(contract, Owner, Tenant, "0911111111");
        using var archive = new ZipArchive(new MemoryStream(docx));
        using var stream = archive.GetEntry("word/document.xml")!.Open();
        XNamespace w = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
        var text = string.Concat(XDocument.Load(stream).Descendants(w + "t").Select(node => node.Value));

        Assert.Contains("NỘI QUY CƠ SỞ ĐƯỢC THỎA THUẬN", text);
        Assert.Contains("NQ-01 – Nội quy sinh hoạt chung", text);
        Assert.Contains("Giữ vệ sinh phòng và khu vực chung.", text);
        Assert.Contains("Hạn chế tiếng ồn từ 22h đến 6h.", text);
        Assert.DoesNotContain(policyId.ToString(), text);
        Assert.DoesNotContain(hash, text);
        Assert.DoesNotContain("phiên bản", text, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("Điều khoản giữ chỗ.", text);
    }
}
