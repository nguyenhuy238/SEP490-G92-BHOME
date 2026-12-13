using System.IO.Compression;
using System.Text.Json;
using System.Xml.Linq;
using BHome.Application.Contracts;
using BHome.Domain.TenantContracts;
using BHome.Domain.PropertyManagement;
using BHome.Infrastructure.Contracts;
using BHome.Infrastructure.Contracts.TemplateEngine;
using iText.Kernel.Pdf;
using Microsoft.Extensions.Configuration;

namespace BHome.IntegrationTests.Contracts;

public sealed class HouseholdContractDocumentTests
{
    private static readonly XNamespace W = DocxTemplateValidator.W;
    private static string Text(XElement e) => DocxTemplateValidator.Text(e);
    private static XDocument Xml(byte[] bytes)
    {
        using var zip = new ZipArchive(new MemoryStream(bytes));
        return DocxTemplateValidator.Read(zip.GetEntry("word/document.xml")!);
    }
    private static MainDraftRenderData Data(int count)
    {
        var data = TableTemplateRepairTests.Data();
        data.Contract.RepresentativeResidentId = data.State.Input.RepresentativeResidentId;
        var members = Enumerable.Range(1, count).Select(i => new ContractHouseholdMember(Guid.NewGuid(),
            "Thành viên tổng hợp " + i, new(2000, 1, 1), i % 2 == 0 ? null : (900000000000L + i).ToString())).ToArray();
        data.Contract.Residents = new[] { data.Contract.RepresentativeResidentId }.Concat(members.Select(m => m.ResidentId))
            .Select(id => new ContractResident
            {
                ContractId = data.Contract.Id,
                ResidentId = id,
                Role = id == data.Contract.RepresentativeResidentId ? ResidentType.Representative : ResidentType.CoOccupant
            }).ToList();
        return data with
        {
            State = data.State with
            {
                Charges = data.State.Charges.Select(p => p.ChargeCode == "WATER" ? p with { Method = ChargingMethod.Metered } : p).ToArray(),
                Household = new(1, data.Contract.RepresentativeResidentId, members)
            },
            Occupants = members.Select(m => m.FullName).ToArray()
        };
    }
    private static async Task<byte[]> Dynamic(MainDraftRenderData data, int version = 2, byte[]? template = null) =>
        new DocxPlaceholderProcessor().Process(template ?? await SystemContractTemplates.ReadAsync("Main", default, version), ContractKind.Main,
            ContractTemplateData.ForMain(data, new(2026, 12, 12))).Bytes;
    private static XElement MemberTable(XDocument xml) => Assert.Single(xml.Descendants(W + "tbl"), t => Text(t).Contains("Số CCCD/Giấy tờ định danh"));

    [Theory]
    [InlineData(1, 1)]
    [InlineData(4, 1)]
    [InlineData(1, 2)]
    [InlineData(4, 2)]
    public async Task TC02_TC03_DefaultTemplatesRenderFullRowsImmediatelyAfterRepresentative(int count, int version)
    {
        var data = Data(count);
        var xml = Xml(await Dynamic(data, version));
        var table = MemberTable(xml);
        Assert.Equal(count + 1, table.Elements(W + "tr").Count());
        Assert.Contains($"Tổng số người cư trú: {count + 1} người", Text(xml.Root!));
        foreach (var member in data.State.Household!.Members)
        {
            Assert.Contains(member.FullName, Text(table));
            Assert.Contains("01/01/2000", Text(table));
            Assert.Contains(member.CitizenNumber ?? "Chưa cung cấp", Text(table));
        }
        Assert.DoesNotContain(data.Tenant.FullName, Text(table));
        Assert.DoesNotContain("Thành viên cùng ở:", Text(xml.Root!));
        var before = table.ElementsBeforeSelf().OfType<XElement>().Select(Text).ToArray();
        Assert.Contains("2.1. Người thuê chính – Đại diện bên thuê", before);
        Assert.Equal("2.2. Danh sách thành viên cùng ở", before.Last());
        Assert.All(ContractHouseholdDocx.Terms, term => Assert.Contains(term, Text(xml.Root!)));
        Assert.Equal(2300000, data.Contract.RentAmount);
        Assert.Equal(2300000, data.Contract.RequiredDeposit);
        Assert.Null(data.Contract.TenantUserId);
    }

    [Fact]
    public async Task TC01_IndividualKeepsLegacyNamesAndRequiresNoOccupantSlot()
    {
        var data = Data(1);
        data = data with { State = data.State with { Household = null } };
        var renderer = new MainDraftRenderer(new ConfigurationBuilder().Build(), TimeProvider.System);
        var legacy = Text(Xml(await renderer.DocxAsync(data, default)).Root!);
        Assert.Contains("Thành viên cùng ở: " + data.Occupants![0], legacy);
        Assert.DoesNotContain("2.1. Người thuê chính", legacy);
        Assert.DoesNotContain("Số CCCD/Giấy tờ định danh", legacy);
        var source = await SystemContractTemplates.ReadAsync("Main", default);
        source = Edit(source, xml => xml.Descendants(W + "p").Where(p => Text(p).Contains("{{Occupants.Names}}")).ToArray().Remove());
        var individual = data with { Occupants = [] };
        var output = Xml(await Dynamic(individual, template: source));
        Assert.DoesNotContain("Danh sách thành viên cùng ở", Text(output.Root!));
        Assert.DoesNotContain("Tổng số người cư trú", Text(output.Root!));
        Assert.DoesNotContain("Household", JsonSerializer.Serialize(individual.State, ContractInputJson.HashOptions));
    }

    [Fact]
    public async Task TC04_InvalidRepresentativeOrDuplicateMemberCannotRender()
    {
        var data = Data(1);
        foreach (var members in new[] {
            new[] { data.State.Household!.Members[0] with { ResidentId = data.Contract.RepresentativeResidentId } },
            new[] { data.State.Household!.Members[0], data.State.Household!.Members[0] }
        })
        {
            var invalid = data with { State = data.State with { Household = data.State.Household! with { Members = members } } };
            await Assert.ThrowsAsync<TemplateEngineException>(() => Dynamic(invalid));
        }
    }

    [Fact]
    public async Task TC05_OptionalIdentityIsExplicitAndMissingRequiredIdentityFails()
    {
        var data = Data(2);
        Assert.Contains("Chưa cung cấp", Text(MemberTable(Xml(await Dynamic(data)))));
        var missing = data with
        {
            State = data.State with
            {
                Household = data.State.Household! with
                { Members = [data.State.Household!.Members[0] with { DateOfBirth = default }] }
            }
        };
        await Assert.ThrowsAsync<TemplateEngineException>(() => Dynamic(missing));
    }

    [Fact]
    public async Task TC06_LongNamesStayInFlowingCellsAndSignatureMarkupIsUntouched()
    {
        var data = Data(1);
        data = data with
        {
            State = data.State with
            {
                Household = data.State.Household! with
                { Members = [data.State.Household!.Members[0] with { FullName = string.Join(" ", Enumerable.Repeat("Người tổng hợp &", 8)) }] }
            }
        };
        var bytes = await SystemContractTemplates.ReadAsync("Main", default);
        var individual = data with { State = data.State with { Household = null }, Occupants = [] };
        var before = Xml(await Dynamic(individual, template: bytes));
        var after = Xml(await Dynamic(data, template: bytes));
        var table = MemberTable(after);
        Assert.NotNull(table.Descendants(W + "tblHeader").SingleOrDefault());
        Assert.Empty(table.Descendants(W + "trHeight"));
        Assert.Empty(table.Descendants(W + "noWrap"));
        Assert.Contains(data.State.Household!.Members[0].FullName, Text(table));
        string Signatures(XDocument xml) => string.Join("\n", xml.Descendants(W + "p").Where(p =>
            Text(p).Contains(DocxPlaceholderProcessor.OwnerMarker) || Text(p).Contains(DocxPlaceholderProcessor.TenantMarker) ||
            p.Attributes().Any(a => a.Name.Namespace == DocumentRecognitionPolicy.Namespace && a.Name.LocalName is "ownerHeading" or "tenantHeading")));
        Assert.Equal(Signatures(before), Signatures(after));
    }

    [Fact]
    public async Task TC08_TC10_CapturedValuesRoundTripAndOldBindingsRemainNameLists()
    {
        var data = Data(2);
        var values = ContractTemplateData.ForMain(data, new(2026, 12, 12));
        var restored = DynamicMainTemplateBinding.DecodeRenderValues(DynamicMainTemplateBinding.EncodeRenderValues(values));
        var rows = Assert.IsType<ContractHouseholdRows>(restored["Occupants.Names"]);
        Assert.Equal(JsonSerializer.Serialize(data.State.Household), JsonSerializer.Serialize(rows.Snapshot));
        var source = await SystemContractTemplates.ReadAsync("Main", default);
        var draft = new DocxPlaceholderProcessor().Process(source, ContractKind.Main, restored);
        restored["Document.DraftNotice"] = "";
        var official = new DocxPlaceholderProcessor().Process(source, ContractKind.Main, restored);
        Assert.Equal(MemberTable(Xml(draft.Bytes)).ToString(), MemberTable(Xml(official.Bytes)).ToString());
        var old = new Dictionary<string, object?> { ["Occupants.Names"] = new[] { "Tên từ binding cũ" } };
        var legacy = DynamicMainTemplateBinding.DecodeRenderValues(DynamicMainTemplateBinding.EncodeRenderValues(old));
        Assert.IsNotType<ContractHouseholdRows>(legacy["Occupants.Names"]);
        Assert.Equal("Tên từ binding cũ", Assert.IsType<string[]>(legacy["Occupants.Names"])[0]);
    }

    [Fact]
    public async Task TC12_CustomTemplateCannotSilentlyOmitOrMisplaceMembers()
    {
        var data = Data(1);
        var source = await SystemContractTemplates.ReadAsync("Main", default);
        var missing = Edit(source, xml => xml.Descendants(W + "p").Where(p => Text(p).Contains("{{Occupants.Names}}")).ToArray().Remove());
        var error = await Assert.ThrowsAsync<TemplateEngineException>(() => Dynamic(data, template: missing));
        Assert.Contains(error.Errors, e => e.Code == "placeholder_data_would_be_omitted");
        var misplaced = Edit(source, xml => MainDraftRenderer.Text(xml.Descendants(W + "p").Single(p => Text(p) == "BÊN THUÊ (BÊN B)"), "Tiêu đề không xác định vai trò"));
        error = await Assert.ThrowsAsync<TemplateEngineException>(() => Dynamic(data, template: misplaced));
        Assert.Contains(error.Errors, e => e.Code == "household_section_location_invalid");
    }

    [Fact]
    public async Task TC12_CustomStructuredListMapsToFullHouseholdTable()
    {
        var source = DynamicContractTemplatePdfTests.StructuredRowsTemplate(await SystemContractTemplates.ReadAsync("Main", default, 1));
        var xml = Xml(await Dynamic(Data(2), template: source));
        Assert.Equal(3, MemberTable(xml).Elements(W + "tr").Count());
        Assert.DoesNotContain("{{Occupants.Names", Text(xml.Root!));
    }

    [Fact]
    public async Task LegacyRendererUsesTheSameSnapshotWithoutChangingFinancialInputs()
    {
        var data = Data(3);
        var state = JsonSerializer.Serialize(data.State);
        var renderer = new MainDraftRenderer(new ConfigurationBuilder().Build(), TimeProvider.System);
        var xml = Xml(await renderer.DocxAsync(data, default));
        Assert.Equal(4, MemberTable(xml).Elements(W + "tr").Count());
        Assert.DoesNotContain("Thành viên cùng ở:", Text(xml.Root!));
        Assert.Equal(state, JsonSerializer.Serialize(data.State));
    }

    [DynamicContractTemplatePdfTests.ConverterTheory]
    [InlineData(1, false)]
    [InlineData(49, false)]
    [InlineData(3, true)]
    public async Task TC07_TC08_RealPdfHasAllMembersAndVerifiedSignatureSlots(int count, bool longName)
    {
        var data = Data(count);
        if (longName) data = data with
        {
            State = data.State with
            {
                Household = data.State.Household! with
                {
                    Members = data.State.Household!.Members.Select((m, i) => i == 0 ? m with { FullName = string.Join(" ", Enumerable.Repeat("Người tổng hợp", 9)) } : m).ToArray()
                }
            }
        };
        var template = await SystemContractTemplates.ReadAsync("Main", default);
        var processed = new DocxPlaceholderProcessor().Process(template, ContractKind.Main, ContractTemplateData.ForMain(data, new(2026, 12, 12)));
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        { ["MainDraft:LibreOfficeContainerImage"] = Environment.GetEnvironmentVariable("BHOME_TEMPLATE_CONVERTER_IMAGE") }).Build();
        var bytes = await ContractTemplatePdfProof.RenderAsync(configuration, processed, default);
        using var pdf = new PdfDocument(new PdfReader(new MemoryStream(bytes)));
        var text = ContractPdfRendererTests.Text(pdf);
        var names = string.Join("\n", Enumerable.Range(1, pdf.GetNumberOfPages()).Select(page =>
            iText.Kernel.Pdf.Canvas.Parser.PdfTextExtractor.GetTextFromPage(pdf.GetPage(page),
                new iText.Kernel.Pdf.Canvas.Parser.Listener.FilteredTextEventListener(
                    new iText.Kernel.Pdf.Canvas.Parser.Listener.LocationTextExtractionStrategy(),
                    new iText.Kernel.Pdf.Canvas.Parser.Filter.TextRegionEventFilter(new iText.Kernel.Geom.Rectangle(80, 0, 143, 842))))));
        foreach (var member in data.State.Household!.Members) Assert.Contains(
            System.Text.RegularExpressions.Regex.Replace(member.FullName, @"\s", ""),
            System.Text.RegularExpressions.Regex.Replace(names, @"\s", ""));
        Assert.Contains($"Tổng số người cư trú: {count + 1} người", text);
        Assert.DoesNotContain(DocxPlaceholderProcessor.OwnerMarker, text);
        if (count > 10) Assert.True(pdf.GetNumberOfPages() > 2);
        Assert.NotNull(pdf.GetDocumentInfo().GetMoreInfo(ContractSignatureSlots.Owner));
        Assert.NotNull(pdf.GetDocumentInfo().GetMoreInfo(ContractSignatureSlots.Tenant));
        var directory = Environment.GetEnvironmentVariable("BHOME_HOUSEHOLD_DOCUMENT_EVIDENCE");
        if (!string.IsNullOrWhiteSpace(directory))
        {
            Directory.CreateDirectory(directory);
            await File.WriteAllBytesAsync(Path.Combine(directory, $"household-{count}.docx"), processed.Bytes);
            await File.WriteAllBytesAsync(Path.Combine(directory, $"household-{count}.pdf"), bytes);
            if (count == 1)
            {
                var old = data with { State = data.State with { Household = null } };
                var before = new DocxPlaceholderProcessor().Process(template, ContractKind.Main, ContractTemplateData.ForMain(old, new(2026, 12, 12)));
                await File.WriteAllBytesAsync(Path.Combine(directory, "before.docx"), before.Bytes);
                await File.WriteAllBytesAsync(Path.Combine(directory, "before.pdf"), await ContractTemplatePdfProof.RenderAsync(configuration, before, default));
            }
        }
    }

    private static byte[] Edit(byte[] bytes, Action<XDocument> edit)
    {
        using var output = new MemoryStream(); output.Write(bytes);
        using (var zip = new ZipArchive(output, ZipArchiveMode.Update, true))
        {
            var entry = zip.GetEntry("word/document.xml")!; var xml = DocxTemplateValidator.Read(entry); edit(xml);
            using var stream = entry.Open(); stream.SetLength(0); xml.Save(stream, SaveOptions.DisableFormatting);
        }
        return output.ToArray();
    }
}
