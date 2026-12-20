using System.IO.Compression;
using System.Security.Claims;
using System.Xml.Linq;
using BHome.Api.Controllers;
using BHome.Api.IdentityAccess;
using BHome.Domain.IdentityAccess;
using BHome.Domain.TenantContracts;
using BHome.Infrastructure.Contracts.TemplateEngine;
using BHome.Infrastructure.Contracts;
using BHome.Application.Contracts;
using System.Security.Cryptography;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Configuration;

namespace BHome.IntegrationTests.Contracts;

public sealed class TraditionalDefaultTemplateTests
{
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task SettlementStaysBeforeSignatureHeadingRegardlessOfXmlWhitespace(bool indented)
    {
        using var output = new MemoryStream();
        output.Write(DynamicContractTemplatePdfTests.StructuredRowsTemplate(await SystemContractTemplates.ReadAsync("Main", default)));
        using (var package = new ZipArchive(output, ZipArchiveMode.Update, true))
        {
            var entry = package.GetEntry("word/document.xml")!;
            XDocument xml;
            using (var input = entry.Open()) xml = XDocument.Load(input);
            using var destination = entry.Open(); destination.SetLength(0);
            xml.Save(destination, indented ? SaveOptions.None : SaveOptions.DisableFormatting);
        }
        var template = output.ToArray();
        var validation = new DocxTemplateValidator().Validate(template, ContractKind.Main);
        var values = ContractTemplateManagementService.SyntheticValues(ContractKind.Main, validation.Placeholders, template).ToDictionary(x => x.Key, x => x.Value);
        values["Charges.Additional"] = new ContractChargeRows([], ["Synthetic settlement evidence"]);
        var processed = new DocxPlaceholderProcessor().Process(template, ContractKind.Main, values);
        using var zip = new ZipArchive(new MemoryStream(processed.Bytes));
        var paragraphs = DocxTemplateValidator.Read(zip.GetEntry("word/document.xml")!).Root!.Element(DocxTemplateValidator.W + "body")!.Elements().ToArray();
        var anchor = Array.FindIndex(paragraphs, p => DocxTemplateValidator.Text(p).Contains(DocxPlaceholderProcessor.OwnerMarker, StringComparison.Ordinal));
        Assert.True(anchor > 0);
        Assert.Contains("ĐẠI DIỆN BÊN", DocxTemplateValidator.Text(paragraphs[anchor - 1]));
        var settlement = Array.FindIndex(paragraphs, p => DocxTemplateValidator.Text(p) == "Synthetic settlement evidence");
        Assert.InRange(settlement, 0, anchor - 2);
    }

    [Theory]
    [InlineData("Main", 1)]
    [InlineData("Main", 2)]
    [InlineData("Holding", 1)]
    public async Task SealedBindingsResolveTheirOriginalVersion(string type, int version)
    {
        var bytes = await SystemContractTemplates.ReadAsync(type, default, version);
        var binding = new DynamicMainTemplateBinding.Binding(Guid.NewGuid(), Guid.NewGuid(), version,
            Convert.ToHexString(SHA256.HashData(bytes)), 1, 1, "SystemDefault", Guid.NewGuid(), new(2026, 12, 12), type);
        var service = new DynamicMainTemplateBinding(null!, null!, null!, null!, new ConfigurationBuilder().Build(), null!, TimeProvider.System, null!);
        Assert.Equal(bytes, await service.SourceAsync(binding, default));
        var error = await Assert.ThrowsAsync<ContractException>(() => service.SourceAsync(binding with { TemplateHash = new string('0', 64) }, default));
        Assert.Equal("contract_template_integrity_failed", error.Code);
    }

    [Fact]
    public async Task CurrentMainDefaultUsesTraditionalTemplateAndRendersBackendFields()
    {
        Assert.Equal(2, SystemContractTemplates.Version("Main"));
        Assert.Equal(1, SystemContractTemplates.Version("Holding"));
        var bytes = await SystemContractTemplates.ReadAsync("Main", default);
        var validation = new DocxTemplateValidator().Validate(bytes, ContractKind.Main);
        Assert.True(validation.IsValid);
        var processed = new DocxPlaceholderProcessor().Process(bytes, ContractKind.Main,
            ContractTemplateManagementService.SyntheticValues(ContractKind.Main, validation.Placeholders, bytes));
        using var zip = new ZipArchive(new MemoryStream(processed.Bytes));
        var text = DocxTemplateValidator.Text(DocxTemplateValidator.Read(zip.GetEntry("word/document.xml")!).Root!);
        Assert.Contains("Điều 1. Đối tượng và thời hạn thuê", text);
        Assert.Contains("Điều 2. Giá thuê, đặt cọc và thanh toán", text);
        Assert.Contains("Thỏa thuận bổ sung", text);
        Assert.DoesNotContain("{{", text);
        var preview = Environment.GetEnvironmentVariable("BHOME_STANDARD_MAIN_PREVIEW");
        if (!string.IsNullOrWhiteSpace(preview)) await File.WriteAllBytesAsync(preview, processed.Bytes);
    }

    [Fact]
    public async Task TraditionalSourceNormalizesWithoutLosingClausesOrFormatting()
    {
        var root = new DirectoryInfo(AppContext.BaseDirectory);
        while (root is not null && !File.Exists(Path.Combine(root.FullName, "AGENTS.md"))) root = root.Parent;
        var source = await File.ReadAllBytesAsync(Path.Combine(root!.FullName, "docs/contract-templates/main-traditional-source.docx"));
        var context = new DefaultHttpContext
        {
            User = new ClaimsPrincipal(new ClaimsIdentity(
                [new Claim("sub", Guid.NewGuid().ToString()), new Claim(ClaimTypes.Role, Roles.Owner)], "test"))
        };
        var user = new HttpCurrentUser(new HttpContextAccessor { HttpContext = context });
        var service = new ContractTemplateManagementService(null!, null!, user, null!, null!, TimeProvider.System, null!, null!);
        var controller = new ContractTemplatesController(service, null!);
        var original = Assert.IsType<FileContentResult>(await controller.DefaultFile("Main", default, original: true));
        Assert.Equal("01_truyen_thong.docx", original.FileDownloadName);
        Assert.Equal(source, original.FileContents);
        var runtime = Assert.IsType<FileContentResult>(await controller.DefaultFile("Main", default));
        Assert.Equal(await SystemContractTemplates.ReadAsync("Main", default), runtime.FileContents);
        var result = new DocxTemplateRecognitionEngine().Analyze(source, ContractKind.Main);
        Assert.True(result.IsValid, string.Join("; ", result.Validation.Errors.Select(e => e.Code + ": " + e.Message)) +
            string.Join("; ", result.RecognitionIssues.Where(e => e.Blocking).Select(e => e.Code + ": " + e.Message)));
        var candidate = AddExistingBhomeFields(result.NormalizedDocx);
        Assert.True(new DocxTemplateValidator().Validate(candidate, ContractKind.Main).IsValid);
        using var originalPackage = new ZipArchive(new MemoryStream(source));
        using var normalized = new ZipArchive(new MemoryStream(candidate));
        XNamespace w = DocxTemplateValidator.W;
        var originalXml = DocxTemplateValidator.Read(originalPackage.GetEntry("word/document.xml")!);
        var xml = DocxTemplateValidator.Read(normalized.GetEntry("word/document.xml")!);
        var text = DocxTemplateValidator.Text(xml.Root!);
        foreach (var p in originalXml.Descendants(w + "p"))
        {
            var clause = DocxTemplateValidator.Text(p);
            if (clause.StartsWith("- ") || clause.StartsWith("Tiền cọc được hoàn trả") || clause.StartsWith("Hợp đồng lập thành"))
                Assert.Contains(clause, text);
        }
        Assert.Equal(originalXml.Descendants(w + "sectPr").Single().ToString(), xml.Descendants(w + "sectPr").Single().ToString());
        Assert.Contains("{{Contract.MonthlyRent}}", text);
        Assert.Contains("{{Signature.Owner}}", text);
        Assert.Contains("{{Signature.Tenant}}", text);
        Assert.Contains("{{Contract.Terms}}", text);
        Assert.Contains("{{Charges.Additional}}", text);
        var destination = Environment.GetEnvironmentVariable("BHOME_STANDARD_MAIN_OUTPUT");
        if (!string.IsNullOrWhiteSpace(destination)) await File.WriteAllBytesAsync(destination, candidate);
    }

    // Keep BHOME's existing contract code, extra charges, occupants and agreed terms
    // in the new visual template; these are existing snapshot fields, not new policies.
    private static byte[] AddExistingBhomeFields(byte[] normalized)
    {
        using var output = new MemoryStream(); output.Write(normalized);
        using (var zip = new ZipArchive(output, ZipArchiveMode.Update, true))
        {
            var entry = zip.GetEntry("word/document.xml")!;
            var xml = DocxTemplateValidator.Read(entry);
            var w = DocxTemplateValidator.W;
            XElement Paragraph(XElement source, string text)
            {
                var p = new XElement(source);
                MainDraftRenderer.Text(p, text);
                return p;
            }
            var title = xml.Descendants(w + "p").Single(p => DocxTemplateValidator.Text(p) == "HỢP ĐỒNG THUÊ PHÒNG TRỌ");
            var anchor = xml.Descendants(w + "p").Single(p => DocxTemplateValidator.Text(p).StartsWith("Tiền cọc được hoàn trả"));
            title.AddAfterSelf(Paragraph(anchor, "Mã hợp đồng: {{Contract.Id}}"));
            anchor.AddAfterSelf(Paragraph(anchor, "{{Charges.Additional}}"),
                Paragraph(anchor, "Thành viên cùng ở: {{Occupants.Names}}"),
                Paragraph(anchor, "Thỏa thuận bổ sung:\n{{Contract.Terms}}"));
            using var destination = entry.Open(); destination.SetLength(0); xml.Save(destination, SaveOptions.DisableFormatting);
        }
        return output.ToArray();
    }
}
