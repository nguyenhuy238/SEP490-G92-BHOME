using System.IO.Compression;
using BHome.Application.Contracts;
using System.Text;
using System.Xml.Linq;
using BHome.Domain.TenantContracts;
using BHome.Infrastructure.Contracts.TemplateEngine;

namespace BHome.Infrastructure.UnitTests.ContractSigning;

public sealed class DynamicDocxEngineTests
{
    private static readonly XNamespace W = DocxTemplateValidator.W;
    private static readonly XNamespace R = DocxTemplateValidator.R;
    private static readonly XNamespace Rel = "http://schemas.openxmlformats.org/package/2006/relationships";
    private static XElement P(string text) => new(W + "p", new XElement(W + "r", new XElement(W + "t", text)));
    private static byte[] Package(Action<XElement>? change = null, bool headerFooter = false)
    {
        var body = new XElement(W + "body", ContractPlaceholderCatalog.All.Where(f => f.Kinds.Contains(ContractKind.Main) && f.RequiredInTemplate).Select(f => P("{{" + f.Key + "}}")));
        change?.Invoke(body);
        using var output = new MemoryStream();
        using (var zip = new ZipArchive(output, ZipArchiveMode.Create, true))
        {
            void Add(string path, string value) { using var writer = new StreamWriter(zip.CreateEntry(path).Open(), new UTF8Encoding(false)); writer.Write(value); }
            Add("[Content_Types].xml", "<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Override PartName=\"/word/document.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml\"/></Types>");
            Add("_rels/.rels", $"<Relationships xmlns=\"{Rel}\"><Relationship Id=\"r1\" Type=\"{R}/officeDocument\" Target=\"word/document.xml\"/></Relationships>");
            if (headerFooter)
            {
                body.Add(new XElement(W + "sectPr", new XElement(W + "headerReference", new XAttribute(R + "id", "h")), new XElement(W + "footerReference", new XAttribute(R + "id", "f"))));
                Add("word/_rels/document.xml.rels", $"<Relationships xmlns=\"{Rel}\"><Relationship Id=\"h\" Type=\"{R}/header\" Target=\"header1.xml\"/><Relationship Id=\"f\" Type=\"{R}/footer\" Target=\"footer1.xml\"/></Relationships>");
                Add("word/header1.xml", new XElement(W + "hdr", P("Header {{Owner.Phone}}")).ToString());
                Add("word/footer1.xml", new XElement(W + "ftr", P("Footer {{Tenant.Phone}}")).ToString());
            }
            Add("word/document.xml", new XElement(W + "document", body).ToString());
        }
        return output.ToArray();
    }
    private static Dictionary<string, object?> Values(ContractKind kind = ContractKind.Main) => ContractPlaceholderCatalog.All.Where(f => f.Kinds.Contains(kind) && f.Type != PlaceholderType.Signature)
        .ToDictionary(f => f.Key, f => (object?)(f.Type switch
        {
            PlaceholderType.Date => (object)(f.Key == "Holding.ExpiresAt" ? new DateTimeOffset(2026, 12, 1, 18, 0, 0, TimeSpan.Zero) : new DateOnly(2026, 12, 1)),
            PlaceholderType.Currency => 2300000m,
            PlaceholderType.List => Array.Empty<string>(),
            _ => "DỮ LIỆU KIỂM THỬ"
        }));
    private static XDocument Xml(byte[] bytes, string path = "word/document.xml")
    { using var zip = new ZipArchive(new MemoryStream(bytes)); return DocxTemplateValidator.Read(zip.GetEntry(path)!); }
    private static string Text(byte[] bytes, string path = "word/document.xml") => string.Concat(Xml(bytes, path).Descendants(W + "t").Select(n => n.Value));

    [Fact]
    public void ReplacesSplitRunsMultipleTokensAndPreservesFormattingAndOriginalBytes()
    {
        var template = Package(body => body.Add(new XElement(W + "p", new XElement(W + "pPr", new XElement(W + "jc", new XAttribute(W + "val", "center"))),
            new XElement(W + "r", new XElement(W + "rPr", new XElement(W + "b")), new XElement(W + "t", "Trước {{Tenant.")),
            new XElement(W + "r", new XElement(W + "rPr", new XElement(W + "i")), new XElement(W + "t", "FullName}} giữa {{Owner.FullName}} sau")))));
        var original = template.ToArray(); var values = Values(); values["Tenant.FullName"] = "Người thuê <Tổng hợp> & Tiếng Việt";
        var result = new DocxPlaceholderProcessor().Process(template, ContractKind.Main, values).Bytes;
        Assert.Equal(original, template);
        Assert.Contains("Trước Người thuê <Tổng hợp> & Tiếng Việt giữa DỮ LIỆU KIỂM THỬ sau", Text(result));
        Assert.NotEmpty(Xml(result).Descendants(W + "b")); Assert.NotEmpty(Xml(result).Descendants(W + "i"));
        Assert.Equal("center", (string?)Xml(result).Descendants(W + "jc").Single().Attribute(W + "val"));
        Assert.DoesNotContain("{{", Text(result));
    }
    [Fact]
    public void ReplacesTablesLinkedHeadersFootersMultilineAndLists()
    {
        var template = Package(b => b.Add(new XElement(W + "tbl", new XElement(W + "tr", new XElement(W + "tc", P("{{Occupants.Names}}"), P("{{Charges.Additional}}"))))), true);
        var values = Values(); values["Occupants.Names"] = new[] { "Thành viên A", "Thành viên B" }; values["Contract.Terms"] = "Dòng 1\r\nDòng 2";
        var result = new DocxPlaceholderProcessor().Process(template, ContractKind.Main, values).Bytes;
        Assert.Contains("Thành viên A", Text(result)); Assert.Contains("Thành viên B", Text(result));
        Assert.NotEmpty(Xml(result).Descendants(W + "br"));
        Assert.Contains("Header DỮ LIỆU KIỂM THỬ", Text(result, "word/header1.xml")); Assert.Contains("Footer DỮ LIỆU KIỂM THỬ", Text(result, "word/footer1.xml"));
    }
    [Theory]
    [InlineData("{{Unknown.Field}}", "placeholder_unsupported")]
    [InlineData("{{Holding.DepositAmount}}", "placeholder_contract_kind_invalid")]
    [InlineData("{{Tenant.FullName}", "placeholder_syntax_invalid")]
    [InlineData("{{Tenant.FullName|script}}", "placeholder_syntax_invalid")]
    public void RejectsBadPlaceholders(string text, string code) => Assert.Contains(new DocxTemplateValidator().Validate(Package(b => b.Add(P(text))), ContractKind.Main).Errors, e => e.Code == code);
    [Theory]
    [InlineData("Charges.Additional")]
    [InlineData("Occupants.Names")]
    public void ExplicitRowListsRepeatOneValidatedWordRow(string key)
    {
        var token = "{{" + key + ".Rows}}";
        var template = Package(b => b.Add(new XElement(W + "tbl", new XElement(W + "tr", new XElement(W + "tc", P(token))))));
        var values = Values();
        values[key] = new[] { "Nội dung A", "Nội dung B" };
        var result = new DocxPlaceholderProcessor().Process(template, ContractKind.Main, values);
        Assert.Equal(new[] { "Nội dung A", "Nội dung B" }, Xml(result.Bytes).Descendants(W + "tr").Select(DocxTemplateValidator.Text));
        values[key] = Array.Empty<string>();
        Assert.Single(Xml(new DocxPlaceholderProcessor().Process(template, ContractKind.Main, values).Bytes).Descendants(W + "tr"));
        Assert.Contains(new DocxTemplateValidator().Validate(Package(b => b.Add(P(token))), ContractKind.Main).Errors,
            e => e.Code == "placeholder_list_row_invalid");
    }
    [Fact]
    public void StructuredTablesUseSnapshotColumnsAndPreserveSplitRunsAndCellFormatting()
    {
        var template = Package(body =>
        {
            XElement Row(params string[] keys) => new(W + "tr", keys.Select(key => new XElement(W + "tc",
                new XElement(W + "tcPr", new XElement(W + "tcW", new XAttribute(W + "w", "1200"))),
                new XElement(W + "p", new XElement(W + "r", new XElement(W + "rPr", new XElement(W + "b")), new XElement(W + "t", "{{" + key[..key.LastIndexOf('.')] + ".")),
                    new XElement(W + "r", new XElement(W + "t", key[(key.LastIndexOf('.') + 1)..] + "}}"))))));
            body.Add(new XElement(W + "tbl",
                Row("Charges.Additional.Name", "Charges.Additional.Rate", "Charges.Additional.Unit", "Charges.Additional.Method")),
                new XElement(W + "tbl", Row("Occupants.Names.Index", "Occupants.Names.Name")));
        });
        var recognition = new DocxTemplateRecognitionEngine().Analyze(template, ContractKind.Main);
        Assert.True(recognition.IsValid, string.Join(",", recognition.Validation.Errors.Select(e => e.Code + ":" + e.Placeholder)));
        var values = Values();
        values["Charges.Additional"] = new ContractChargeRows([
            new("Internet", 100000m, BHome.Domain.PropertyManagement.ChargingMethod.FixedPerRoomPerMonth),
            new("Vệ sinh", 50000m, BHome.Domain.PropertyManagement.ChargingMethod.FixedPerPersonPerMonth)]);
        values["Occupants.Names"] = new[] { "Người A", "Người B" };
        var rendered = new DocxPlaceholderProcessor().Process(recognition.NormalizedDocx, ContractKind.Main, values).Bytes;
        var tables = Xml(rendered).Descendants(W + "tbl").ToArray();
        string[][] Rows(XElement table) => table.Elements(W + "tr").Select(row => row.Elements(W + "tc").Select(DocxTemplateValidator.Text).ToArray()).ToArray();
        Assert.Equal(new[] { "Internet", "100.000", "phòng/tháng", "Cố định" }, Rows(tables[0])[0]);
        Assert.Equal(new[] { "Vệ sinh", "50.000", "người/tháng", "Theo sức chứa phòng" }, Rows(tables[0])[1]);
        Assert.Equal(new[] { "1", "Người A" }, Rows(tables[1])[0]);
        Assert.Equal(new[] { "2", "Người B" }, Rows(tables[1])[1]);
        Assert.Equal(12, Xml(rendered).Descendants(W + "tcW").Count());
        Assert.Equal(12, Xml(rendered).Descendants(W + "b").Count());
        Assert.DoesNotContain("{{", Text(rendered));
        values["Charges.Additional"] = new ContractChargeRows([]);
        values["Occupants.Names"] = Array.Empty<string>();
        Assert.Empty(Xml(new DocxPlaceholderProcessor().Process(template, ContractKind.Main, values).Bytes).Descendants(W + "tbl"));
        values["Charges.Additional"] = new[] { "Internet: 100.000 đồng" };
        Assert.Contains(Assert.Throws<TemplateEngineException>(() => new DocxPlaceholderProcessor().Process(template, ContractKind.Main, values)).Errors,
            e => e.Code == "placeholder_data_type_invalid");
    }

    [Fact]
    public void StructuredChargeSnapshotRoundTripsAndKeepsHoldingSettlementInSignedContent()
    {
        var values = Values();
        values["Charges.Additional"] = new ContractChargeRows([
            new("Internet", 100000m, BHome.Domain.PropertyManagement.ChargingMethod.FixedPerRoomPerMonth)])
            .WithSupplementary("Tiền giữ chỗ đã cấn trừ: 750.000 đ.", "Tiền cọc còn phải thanh toán: 2.250.000 đ.");
        var decoded = BHome.Infrastructure.Contracts.DynamicMainTemplateBinding.DecodeRenderValues(
            BHome.Infrastructure.Contracts.DynamicMainTemplateBinding.EncodeRenderValues(values));
        var charges = Assert.IsType<ContractChargeRows>(decoded["Charges.Additional"]);
        Assert.Equal(1, charges.RowCount);
        Assert.Equal(3, charges.Count);
        Assert.Equal(100000m, charges.Row(0).Rate);
        var template = Package(body => body.Add(new XElement(W + "tbl", new XElement(W + "tr",
            new[] { "Name", "Rate", "Unit", "Method" }.Select(key => new XElement(W + "tc", P("{{Charges.Additional." + key + "}}")))))));
        var result = new DocxPlaceholderProcessor().Process(template, ContractKind.Main, decoded).Bytes;
        Assert.Single(Xml(result).Descendants(W + "tr"));
        var rendered = Text(result);
        Assert.Contains("Internet100.000phòng/thángCố định", rendered);
        Assert.Contains("Tiền giữ chỗ đã cấn trừ: 750.000 đ.", rendered);
        Assert.Contains("Tiền cọc còn phải thanh toán: 2.250.000 đ.", rendered);
        Assert.True(rendered.IndexOf("Tiền giữ chỗ đã cấn trừ", StringComparison.Ordinal) < rendered.IndexOf(DocxPlaceholderProcessor.OwnerMarker, StringComparison.Ordinal));
        var legacy = Package(body => body.Add(P("{{Charges.Additional}}")));
        rendered = Text(new DocxPlaceholderProcessor().Process(legacy, ContractKind.Main, decoded).Bytes);
        Assert.Equal(1, rendered.Split("Tiền giữ chỗ đã cấn trừ", StringSplitOptions.None).Length - 1);
        values["Charges.Additional"] = new[] { "Phí cũ đã chốt" };
        decoded = BHome.Infrastructure.Contracts.DynamicMainTemplateBinding.DecodeRenderValues(
            BHome.Infrastructure.Contracts.DynamicMainTemplateBinding.EncodeRenderValues(values));
        Assert.Equal(new[] { "Phí cũ đã chốt" }, Assert.IsType<string[]>(decoded["Charges.Additional"]));
        Assert.Contains("Phí cũ đã chốt", Text(new DocxPlaceholderProcessor().Process(legacy, ContractKind.Main, decoded).Bytes));
        Assert.Throws<BHome.Application.Contracts.ContractException>(() =>
            BHome.Infrastructure.Contracts.DynamicMainTemplateBinding.DecodeRenderValues(
                Encoding.UTF8.GetBytes("{\"Charges.Additional\":{\"Version\":2,\"Rows\":[],\"SupplementaryLines\":[]}}")));
    }

    [Fact]
    public void StructuredRowsRejectPartialMixedOrMergedColumnsAndBoundExpansion()
    {
        byte[] Table(params string[] fields) => Package(body => body.Add(new XElement(W + "tbl", new XElement(W + "tr",
            fields.Select(key => new XElement(W + "tc", P("{{" + key + "}}")))))));
        foreach (var invalid in new[] { Table("Charges.Additional.Name", "Charges.Additional.Rate"), Table("Occupants.Names.Index", "Charges.Additional.Name"), Table("Occupants.Names.Index"), Table("Occupants.Names.Name", "Occupants.Names.Name") })
            Assert.Contains(new DocxTemplateValidator().Validate(invalid, ContractKind.Main).Errors, e => e.Code == "placeholder_list_row_invalid");
        var merged = Package(body => body.Add(new XElement(W + "tbl", new XElement(W + "tr",
            new XElement(W + "tc", new XElement(W + "tcPr", new XElement(W + "gridSpan", new XAttribute(W + "val", "2"))), P("{{Occupants.Names.Name}}"))))));
        Assert.Contains(new DocxTemplateValidator().Validate(merged, ContractKind.Main).Errors, e => e.Code == "placeholder_list_row_invalid");
        var nested = Package(body => body.Add(new XElement(W + "tbl", new XElement(W + "tr", new XElement(W + "tc",
            P("Danh sách"), new XElement(W + "tbl", new XElement(W + "tr", new XElement(W + "tc", P("{{Occupants.Names.Name}}")))))))));
        Assert.Contains(new DocxTemplateValidator().Validate(nested, ContractKind.Main).Errors, e => e.Code == "placeholder_list_row_invalid");
        var template = Table("Occupants.Names.Index", "Occupants.Names.Name");
        var values = Values();
        values["Occupants.Names"] = Enumerable.Repeat("Người", 101).ToArray();
        Assert.Contains(Assert.Throws<TemplateEngineException>(() => new DocxPlaceholderProcessor().Process(template, ContractKind.Main, values)).Errors, e => e.Code == "placeholder_list_row_limit");
        values["Occupants.Names"] = new[] { new string('x', 2 * 1024 * 1024) };
        Assert.Contains(Assert.Throws<TemplateEngineException>(() => new DocxPlaceholderProcessor().Process(template, ContractKind.Main, values)).Errors, e => e.Code == "docx_expanded_too_large");
        values["Occupants.Names"] = new[] { "{{Signature.Owner}}" };
        Assert.Contains(Assert.Throws<TemplateEngineException>(() => new DocxPlaceholderProcessor().Process(template, ContractKind.Main, values)).Errors, e => e.Code == "placeholder_data_type_invalid");
        var repeated = Package(body =>
        {
            for (var i = 0; i < 3; i++)
                body.Add(new XElement(W + "tbl", new XElement(W + "tr", new XElement(W + "tc", P("{{Occupants.Names.Name}}")))));
        });
        values["Occupants.Names"] = Enumerable.Repeat("Người", 67).ToArray();
        Assert.Contains(Assert.Throws<TemplateEngineException>(() => new DocxPlaceholderProcessor().Process(repeated, ContractKind.Main, values)).Errors,
            e => e.Code == "placeholder_list_row_limit");
    }

    [Fact]
    public void StructuredRowsCannotExpandInLinkedHeaderOrFooter()
    {
        using var buffer = new MemoryStream();
        buffer.Write(Package(headerFooter: true));
        using (var zip = new ZipArchive(buffer, ZipArchiveMode.Update, true))
        {
            foreach (var path in new[] { "word/header1.xml", "word/footer1.xml" })
            {
                var entry = zip.GetEntry(path)!;
                var xml = DocxTemplateValidator.Read(entry);
                xml.Root!.Add(new XElement(W + "tbl", new XElement(W + "tr", new XElement(W + "tc", P("{{Occupants.Names.Name}}")))));
                using var stream = entry.Open();
                stream.SetLength(0);
                xml.Save(stream);
            }
        }
        var errors = new DocxTemplateValidator().Validate(buffer.ToArray(), ContractKind.Main).Errors;
        Assert.Contains(errors, e => e.Code == "placeholder_list_row_invalid" && e.Part == "word/header1.xml");
        Assert.Contains(errors, e => e.Code == "placeholder_list_row_invalid" && e.Part == "word/footer1.xml");
    }

    [Fact]
    public void FixedAmountIsOnlySyntheticInLibraryAndMustMatchActualContract()
    {
        var template = Package(b => b.Add(P("Giá thuê hàng tháng là 9.000.000 đồng.")));
        var validation = new DocxTemplateValidator().Validate(template, ContractKind.Main);
        Assert.True(validation.IsValid);
        var synthetic = BHome.Infrastructure.Contracts.ContractTemplateManagementService.SyntheticValues(ContractKind.Main, validation.Placeholders, template);
        Assert.Equal(9000000m, synthetic["Contract.MonthlyRent"]);
        new DocxPlaceholderProcessor().Process(template, ContractKind.Main, synthetic);
        Assert.Contains(Assert.Throws<TemplateEngineException>(() => new DocxPlaceholderProcessor().Process(template, ContractKind.Main, Values())).Errors,
            e => e.Code == "document_data_conflict");
    }
    [Fact]
    public void LegacyStaticTermsDoNotSuppressCapturedAdditionalTerms()
    {
        var template = Package(b =>
        {
            b.Parent?.SetAttributeValue(DocumentRecognitionPolicy.Namespace + "policy", "2");
            b.Elements().Single(p => p.Value == "{{Contract.Terms}}").ReplaceWith(P("Điều khoản và trách nhiệm"), P("Giữ gìn tài sản và vệ sinh chung."));
        });
        using var buffer = new MemoryStream();
        buffer.Write(template);
        using (var zip = new ZipArchive(buffer, ZipArchiveMode.Update, true))
        {
            var entry = zip.GetEntry("word/document.xml")!;
            var xml = DocxTemplateValidator.Read(entry);
            DocumentRecognitionPolicy.Mark(xml);
            using var stream = entry.Open();
            stream.SetLength(0);
            xml.Save(stream);
        }
        var values = Values();
        values["Contract.Terms"] = "Điều khoản MAIN đã chốt";
        var text = Text(new DocxPlaceholderProcessor().Process(buffer.ToArray(), ContractKind.Main, values).Bytes);
        Assert.Contains("Giữ gìn tài sản và vệ sinh chung.", text);
        Assert.Contains("Điều khoản MAIN đã chốt", text);
        Assert.True(text.IndexOf("Điều khoản MAIN đã chốt", StringComparison.Ordinal) < text.IndexOf(DocxPlaceholderProcessor.OwnerMarker, StringComparison.Ordinal));
    }
    [Fact]
    public void ResolvesVietnameseAndSpacedAliasesToCanonicalCatalogKey()
    {
        var result = new DocxTemplateValidator().Validate(Package(b => b.Add(P("{{  Họ tên người thuê  }}"))), ContractKind.Main);
        Assert.True(result.IsValid, string.Join(",", result.Errors.Select(x => x.Code)));
        Assert.Contains("Tenant.FullName", result.Placeholders);
    }
    [Theory]
    [InlineData("Owner.FullName", "placeholder_required")]
    [InlineData("Owner.DateOfBirth", "placeholder_required")]
    [InlineData("Tenant.DateOfBirth", "placeholder_required")]
    [InlineData("Owner.IdentityIssueDate", "placeholder_required")]
    [InlineData("Tenant.IdentityIssueDate", "placeholder_required")]
    [InlineData("Owner.IdentityIssuePlace", "placeholder_required")]
    [InlineData("Signature.Owner", "placeholder_required")]
    public void ReportsMissingFields(string key, string code)
    {
        var template = Package(b => b.Elements().Single(p => p.Value == "{{" + key + "}}").Remove());
        Assert.Contains(new DocxTemplateValidator().Validate(template, ContractKind.Main).Errors, e => e.Code == code && e.Placeholder == key);
    }
    [Theory]
    [InlineData(ContractKind.Main, 24)]
    [InlineData(ContractKind.Holding, 22)]
    public void DevelopIntegrationPreservesApprovedRequiredFieldPolicy(ContractKind kind, int count)
    {
        Assert.Equal(count, ContractPlaceholderCatalog.All.Count(field =>
            field.Kinds.Contains(kind) && DocumentRecognitionPolicy.IsRequired(field, "")));
    }
    [Fact]
    public void MinimalTemplateAllowsOmittingOptionalFieldsButDoesNotRelaxDataRequirements()
    {
        var template = Package();
        var values = Values();
        foreach (var key in new[] { "Owner.Phone", "Tenant.Phone", "Tenant.IdentityIssuePlace", "Room.Area" })
        {
            Assert.False(ContractPlaceholderCatalog.Find(key)!.RequiredInTemplate);
            Assert.DoesNotContain(key, new DocxTemplateValidator().Validate(template, ContractKind.Main).Placeholders);
        }
        Assert.True(new DocxTemplateValidator().Validate(template, ContractKind.Main).IsValid);
        values["Owner.Phone"] = null;
        new DocxPlaceholderProcessor().Process(template, ContractKind.Main, values);
        Assert.Contains(Assert.Throws<TemplateEngineException>(() => new DocxPlaceholderProcessor().Process(
            Package(b => b.Add(P("{{Owner.Phone}}"))), ContractKind.Main, values)).Errors, e => e.Code == "placeholder_data_required");
    }
    [Fact]
    public void AggregateFieldsCoverOnlyTheirComponentsAndRenderTrustedValues()
    {
        var aggregateKeys = new[] { "Owner.Information", "Tenant.Information", "Room.Information", "Contract.RentalPeriod", "Utilities.ServiceFees" };
        var template = Package(b =>
        {
            foreach (var p in b.Elements().Where(p => aggregateKeys.Any(k => ContractPlaceholderCatalog.Components(k).Any(c => p.Value == "{{" + c + "}}"))).ToArray()) p.Remove();
            foreach (var key in aggregateKeys) b.Add(P("{{" + key + "}}"));
        });
        var values = Values(); values["Owner.FullName"] = "Chủ nhà kiểm thử"; values["Owner.Information"] = "GIẢ MẠO";
        values["Utilities.WaterUnit"] = "metered"; values["Charges.Additional"] = new[] { "Internet: 150.000 đồng/tháng" };
        var result = new DocxPlaceholderProcessor().Process(template, ContractKind.Main, values);
        Assert.Contains("Chủ nhà kiểm thử", Text(result.Bytes));
        Assert.Contains("Internet: 150.000 đồng/tháng", Text(result.Bytes));
        Assert.DoesNotContain("GIẢ MẠO", Text(result.Bytes));
        Assert.DoesNotContain("{{", Text(result.Bytes));
        values["Owner.CitizenNumber"] = null;
        Assert.Contains(Assert.Throws<TemplateEngineException>(() => new DocxPlaceholderProcessor().Process(template, ContractKind.Main, values)).Errors,
            e => e.Code == "placeholder_data_required" && e.Placeholder == "Owner.CitizenNumber");
    }
    [Fact]
    public void LibraryPreviewSuppliesComponentsOfAggregateFields()
    {
        var aggregateKeys = new[] { "Owner.Information", "Tenant.Information", "Room.Information", "Contract.RentalPeriod", "Utilities.ServiceFees" };
        var template = Package(b =>
        {
            foreach (var p in b.Elements().Where(p => aggregateKeys.Any(k => ContractPlaceholderCatalog.Components(k).Any(c => p.Value == "{{" + c + "}}"))).ToArray()) p.Remove();
            foreach (var key in aggregateKeys) b.Add(P("{{" + key + "}}"));
        });
        var validation = new DocxTemplateValidator().Validate(template, ContractKind.Main);
        Assert.True(validation.IsValid);
        var values = BHome.Infrastructure.Contracts.ContractTemplateManagementService.SyntheticValues(ContractKind.Main, validation.Placeholders, template);
        Assert.Equal("Nguyễn Chủ Nhà (MINH HỌA)", values["Owner.FullName"]);
        var result = new DocxPlaceholderProcessor().Process(template, ContractKind.Main, values);
        Assert.Contains("Nguyễn Chủ Nhà (MINH HỌA)", Text(result.Bytes));
        Assert.DoesNotContain("{{", Text(result.Bytes));
    }
    [Fact]
    public void RejectsDuplicateAndInlineSignatureAnchors()
    {
        Assert.Contains(new DocxTemplateValidator().Validate(Package(b => b.Add(P("{{Signature.Owner}}"))), ContractKind.Main).Errors, e => e.Code == "signature_anchor_duplicate");
        Assert.Contains(new DocxTemplateValidator().Validate(Package(b => b.Add(P("Ký: {{Signature.Tenant}}"))), ContractKind.Main).Errors, e => e.Code == "signature_anchor_location_invalid");
    }
    [Theory]
    [InlineData("Charges.Additional")]
    [InlineData("Occupants.Names")]
    public void DoesNotSilentlyOmitPopulatedLists(string key)
    {
        var values = Values(); values[key] = new[] { "Nội dung phải hiển thị" };
        var ex = Assert.Throws<TemplateEngineException>(() => new DocxPlaceholderProcessor().Process(Package(), ContractKind.Main, values));
        Assert.Contains(ex.Errors, e => e.Code == "placeholder_data_would_be_omitted" && e.Placeholder == key);
    }
    [Fact]
    public void FormatsDatesCurrencyAndOptionalValuesWithoutInventingAmounts()
    {
        var values = Values(); values["Tenant.Phone"] = null; values["Contract.MonthlyRent"] = 1234567m;
        var bytes = new DocxPlaceholderProcessor().Process(Package(b => b.Add(P("{{Tenant.Phone}}"), P("{{Tenant.IdentityIssuePlace}}"))), ContractKind.Main, values).Bytes;
        Assert.Contains("1.234.567", Text(bytes)); Assert.Contains("01/12/2026", Text(bytes)); Assert.Contains("Chưa cung cấp", Text(bytes));
        values["Contract.MonthlyRent"] = "1234567";
        Assert.Contains(Assert.Throws<TemplateEngineException>(() => new DocxPlaceholderProcessor().Process(Package(), ContractKind.Main, values)).Errors, e => e.Code == "placeholder_data_type_invalid");
    }
    [Fact]
    public void RejectsMissingDataAndInjectedTemplateSyntax()
    {
        var values = Values(); values["Owner.FullName"] = null;
        Assert.Contains(Assert.Throws<TemplateEngineException>(() => new DocxPlaceholderProcessor().Process(Package(), ContractKind.Main, values)).Errors, e => e.Code == "placeholder_data_required");
        values["Owner.FullName"] = "{{Signature.Owner}}";
        Assert.Contains(Assert.Throws<TemplateEngineException>(() => new DocxPlaceholderProcessor().Process(Package(), ContractKind.Main, values)).Errors, e => e.Code == "placeholder_data_invalid");
    }
    [Theory]
    [InlineData("txbxContent")]
    [InlineData("object")]
    [InlineData("sdt")]
    [InlineData("instrText")]
    [InlineData("ins")]
    public void RejectsUnsupportedWordStructures(string element) => Assert.Contains(new DocxTemplateValidator().Validate(Package(b => b.Add(new XElement(W + element))), ContractKind.Main).Errors, e => e.Code == "docx_structure_unsupported");
    [Fact]
    public void RejectsInvalidXmlZipExternalRelationshipsAndExpandedPayloads()
    {
        Assert.False(new DocxTemplateValidator().Validate([1, 2, 3], ContractKind.Main).IsValid);
        Assert.Equal("docx_upload_too_large", new DocxTemplateValidator().Validate(new byte[DocxTemplateValidator.MaxUploadBytes + 1], ContractKind.Main).Errors[0].Code);
        using var output = new MemoryStream(); output.Write(Package());
        using (var zip = new ZipArchive(output, ZipArchiveMode.Update, true))
        {
            using var writer = new StreamWriter(zip.CreateEntry("word/_rels/document.xml.rels").Open());
            writer.Write($"<Relationships xmlns=\"{Rel}\"><Relationship Id=\"evil\" Type=\"{R}/hyperlink\" Target=\"https://example.invalid\" TargetMode=\"External\"/></Relationships>");
        }
        Assert.Contains(new DocxTemplateValidator().Validate(output.ToArray(), ContractKind.Main).Errors, e => e.Code == "docx_external_relationship");
        using var bad = new MemoryStream(); bad.Write(Package());
        using (var zip = new ZipArchive(bad, ZipArchiveMode.Update, true))
        { using var writer = new StreamWriter(zip.CreateEntry("evil.xml").Open()); writer.Write("<!DOCTYPE x [<!ENTITY a SYSTEM 'file:///private'>]><x>&a;</x>"); }
        Assert.Contains(new DocxTemplateValidator().Validate(bad.ToArray(), ContractKind.Main).Errors, e => e.Code == "docx_package_invalid");
        using var bomb = new MemoryStream(); bomb.Write(Package());
        using (var zip = new ZipArchive(bomb, ZipArchiveMode.Update, true))
        { using var stream = zip.CreateEntry("large.xml").Open(); stream.Write(new byte[9 * 1024 * 1024]); }
        Assert.Contains(new DocxTemplateValidator().Validate(bomb.ToArray(), ContractKind.Main).Errors, e => e.Code == "docx_expanded_too_large");
    }
    internal static string Root()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "AGENTS.md"))) dir = dir.Parent;
        return dir?.FullName ?? throw new InvalidOperationException("Repository root unavailable.");
    }
    [Fact]
    public void CatalogHasUniqueKeysAndSeparatesDataAndTemplateRequirements()
    {
        Assert.Equal(ContractPlaceholderCatalog.All.Count, ContractPlaceholderCatalog.All.Select(f => f.Key).Distinct().Count());
        var phone = ContractPlaceholderCatalog.Find("Owner.Phone")!;
        Assert.False(phone.RequiredInTemplate); Assert.True(phone.RequiresData(ContractKind.Main));
        Assert.True(ContractPlaceholderCatalog.Find("Tenant.Address")!.RequiresData(ContractKind.Main));
        Assert.False(ContractPlaceholderCatalog.Find("Tenant.Address")!.RequiresData(ContractKind.Holding));
    }
    [Theory]
    [InlineData("word/vbaProject.bin", "docx_unsafe_content")]
    [InlineData("word/embeddings/item.bin", "docx_unsafe_content")]
    [InlineData("../escape.xml", "docx_package_invalid")]
    public void RejectsMacroEmbeddedObjectsAndUnsafeZipPaths(string path, string code)
    {
        using var output = new MemoryStream(); output.Write(Package());
        using (var zip = new ZipArchive(output, ZipArchiveMode.Update, true))
        { using var writer = new StreamWriter(zip.CreateEntry(path).Open()); writer.Write("unsafe"); }
        Assert.Contains(new DocxTemplateValidator().Validate(output.ToArray(), ContractKind.Main).Errors, e => e.Code == code);
    }
    [Fact]
    public void RejectsBadListTypeEvenWhenTemplateOmitsTheList()
    {
        var values = Values(); values["Charges.Additional"] = "Không được bỏ dữ liệu này";
        Assert.Contains(Assert.Throws<TemplateEngineException>(() => new DocxPlaceholderProcessor().Process(Package(), ContractKind.Main, values)).Errors, e => e.Code == "placeholder_data_type_invalid");
    }
    [Fact]
    public void HoldingDeadlineUsesVietnamTimeAndCannotBeSuppliedAsDateOnly()
    {
        var field = ContractPlaceholderCatalog.Find("Holding.ExpiresAt")!;
        Assert.Equal("01:00 02/12/2026", ContractPlaceholderCatalog.Format(field, new DateTimeOffset(2026, 12, 1, 18, 0, 0, TimeSpan.Zero)));
        Assert.Throws<ArgumentException>(() => ContractPlaceholderCatalog.Format(field, new DateOnly(2026, 12, 1)));
    }
    [Theory]
    [InlineData(ContractKind.Main, "main-standard-v1.docx")]
    [InlineData(ContractKind.Holding, "holding-standard-v1.docx")]
    public void BothStandardCandidatesValidateAndRenderWithOnlySyntheticData(ContractKind kind, string file)
    {
        var template = File.ReadAllBytes(Path.Combine(Root(), "src/backend/BHome.Api/Integrations/Contracts/TemplateEngine/Templates", file));
        var validation = new DocxTemplateValidator().Validate(template, kind);
        Assert.True(validation.IsValid, string.Join(';', validation.Errors.Select(e => e.Code + ":" + e.Placeholder)));
        var values = Values(kind);
        if (kind == ContractKind.Holding) { values["Tenant.Address"] = null; values["Tenant.IdentityIssueDate"] = null; }
        var result = new DocxPlaceholderProcessor().Process(template, kind, values);
        Assert.DoesNotContain("{{", Text(result.Bytes)); Assert.Contains(DocxPlaceholderProcessor.OwnerMarker, Text(result.Bytes)); Assert.Contains(DocxPlaceholderProcessor.TenantMarker, Text(result.Bytes));
    }
}
