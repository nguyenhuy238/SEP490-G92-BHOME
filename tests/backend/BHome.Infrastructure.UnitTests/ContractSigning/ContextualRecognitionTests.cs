using System.IO.Compression;
using BHome.Application.Contracts;
using System.Text;
using System.Xml.Linq;
using BHome.Domain.TenantContracts;
using BHome.Infrastructure.Contracts.TemplateEngine;

using static BHome.TestFixtures.RecognitionCorpus;

namespace BHome.Infrastructure.UnitTests.ContractSigning;

public sealed class ContextualRecognitionTests
{
    [Fact]
    public void AdvanceMonthCaptionKeepsHistoricalTokensCompatible()
    {
        const string key = "Contract.RentPaymentPeriods";
        Assert.Equal("Số tháng trả trước", ContractPlaceholderAliases.Presentation(key)!.Label);
        Assert.Equal("{{Số tháng trả trước}}", ContractPlaceholderAliases.FriendlyToken(key));
        foreach (var label in new[] { "Số tháng trả trước", "Kỳ thanh toán", "Chu kỳ thanh toán", "Chu kỳ thanh toán tiền thuê" })
            Assert.Equal(key, ContractPlaceholderAliases.Resolve(label)!.Key);
    }

    [Fact]
    public void UnderlinedSpacesRetainOriginalRunAndSemanticOffsets()
    {
        XNamespace w = DocxTemplateValidator.W;
        var p = new XElement(w + "p", new XElement(w + "r", new XElement(w + "t", "Giá thuê:")),
            new XElement(w + "r", new XElement(w + "rPr", new XElement(w + "u", new XAttribute(w + "val", "single"))), new XElement(w + "t", "        ")));
        var spans = ContextualDocxFields.Find(new(p), ContractKind.Main, "None", out var issues);
        var span = Assert.Single(spans); Assert.Equal("Contract.MonthlyRent", span.Key); Assert.Empty(issues);
        DocxPlaceholderProcessor.Replace(p, span.Start, span.End - span.Start, "2300000");
        Assert.Contains(p.Descendants(w + "u"), node => (string?)node.Attribute(w + "val") == "single");
        Assert.Equal("Giá thuê:2300000", DocxTemplateValidator.Text(p));
    }

    [Theory]
    [InlineData(0)]
    [InlineData(1)]
    [InlineData(2)]
    [InlineData(3)]
    [InlineData(4)]
    [InlineData(5)]
    [InlineData(6)]
    [InlineData(7)]
    [InlineData(8)]
    [InlineData(12)]
    [InlineData(13)]
    public void GeneralizesMultiFieldDatesAndRoles(int variant)
    {
        var source = Fixture(variant); var result = new DocxTemplateRecognitionEngine().Analyze(source, ContractKind.Main);
        Assert.True(result.IsValid, string.Join(", ", result.Validation.Errors.Select(e => e.Code + "/" + e.Placeholder).Concat(result.RecognitionIssues.Select(e => e.Code))));
        var processed = new DocxPlaceholderProcessor().Process(result.NormalizedDocx, ContractKind.Main, Values());
        var text = DocumentRecognitionPolicy.Text(processed.Bytes);
        Assert.Contains("Nguyễn Chủ Nhà (MINH HỌA)", text); Assert.Contains("Trần Người Thuê (MINH HỌA)", text);
        Assert.Contains("06/05/2020", text); Assert.Contains("08/07/2021", text);
        Assert.Contains("ngay 05 thang 12 nam 2026", LogicalDocxParagraph.Fold(text));
        Assert.DoesNotContain("202026", text); Assert.DoesNotContain("{{", text);
        Assert.Contains("ben thue bao quan tai san", LogicalDocxParagraph.Fold(text));
        Assert.Contains("Địa chỉ cơ sở minh họa", text);
        Assert.Equal(2, result.RecognizedFields.Count(f => f.CanonicalKey.StartsWith("Signature.", StringComparison.Ordinal)));
    }

    [Fact]
    public void SuppliedSampleOnlyBlocksUnidentifiedRoomRatherThanInternalFieldsOrFixedTerms()
    {
        var result = new DocxTemplateRecognitionEngine().Analyze(Fixture(room: false), ContractKind.Main);
        Assert.False(result.IsValid);
        Assert.Equal(new[] { "Room.Number" }, result.Validation.Errors.Select(e => e.Placeholder));
        Assert.Empty(result.RecognitionIssues);
    }

    [Theory]
    [InlineData(9)]
    [InlineData(10)]
    public void UnresolvedImportantInformationCannotBeConfirmed(int variant) => Assert.False(new DocxTemplateRecognitionEngine().Analyze(Fixture(variant), ContractKind.Main).IsValid);

    [Fact]
    public void MissingDataAndStaticConflictsAreNotRecognitionFailures()
    {
        var result = new DocxTemplateRecognitionEngine().Analyze(Fixture(), ContractKind.Main);
        var values = Values(); values.Remove("Document.SigningPlace");
        var error = Assert.Throws<TemplateEngineException>(() => new DocxPlaceholderProcessor().Process(result.NormalizedDocx, ContractKind.Main, values));
        Assert.Contains(error.Errors, e => e.Code == "placeholder_data_required" && e.Placeholder == "Document.SigningPlace");
        Assert.Single(StaticContractFacts.Check("Giá thuê: 5.000.000 đồng", Values()));
        Assert.Single(StaticContractFacts.Check("Hợp đồng kể từ ngày 01 tháng 01 năm 2020", Values()));
        var wrongUnit = Values(); wrongUnit["Utilities.WaterUnit"] = "other";
        var mismatch = Assert.Throws<TemplateEngineException>(() => new DocxPlaceholderProcessor().Process(result.NormalizedDocx, ContractKind.Main, wrongUnit));
        Assert.Contains(mismatch.Errors, e => e.Code == "water_unit_person_conflict" && e.Placeholder == "Utilities.WaterRate");
        var metered = Values(); metered["Utilities.WaterUnit"] = "metered";
        var methodMismatch = Assert.Throws<TemplateEngineException>(() => new DocxPlaceholderProcessor().Process(result.NormalizedDocx, ContractKind.Main, metered));
        Assert.Contains(methodMismatch.Errors, e => e.Code == "water_unit_person_vs_metered" && e.Placeholder == "Utilities.WaterRate");
    }

    [Theory]
    [InlineData("Giá điện: 4.000 đồng/kWh", "Utilities.ElectricityRate")]
    [InlineData("Đơn giá nước: 20.000 đồng/m³", "Utilities.WaterRate")]
    [InlineData("Đơn giá nước: 100.000 đồng/người/tháng", "Utilities.WaterRate")]
    public void ExplicitUtilityRateMustMatchActualContract(string text, string key)
    {
        var rate = Assert.Single(StaticContractFacts.FixedAmounts(text, key));
        var values = new Dictionary<string, object?> { [key] = rate };
        Assert.Empty(StaticContractFacts.Check(text, values));
        values[key] = rate + 1m;
        Assert.Contains(StaticContractFacts.Check(text, values), e => e.Code == "document_data_conflict" && e.Placeholder == key);
        Assert.Empty(StaticContractFacts.FixedAmounts("Tiền điện: 100.000 đồng", key));
    }

    [Theory]
    [InlineData("Ngày thanh toán: ngày 05 hàng tháng", "Contract.PaymentDueDay", "Ngày 05 của tháng thuộc kỳ hóa đơn", "Ngày 06 của tháng thuộc kỳ hóa đơn")]
    [InlineData("Chu kỳ thanh toán tiền thuê: 3 kỳ", "Contract.RentPaymentPeriods", "3", "2")]
    [InlineData("Số tháng trả trước: 3 tháng", "Contract.RentPaymentPeriods", "3", "2")]
    public void ExplicitPaymentScheduleMustMatchActualContract(string text, string key, string matching, string different)
    {
        Assert.Single(StaticContractFacts.FixedPaymentNumbers(text, key));
        var values = new Dictionary<string, object?> { [key] = matching };
        Assert.Empty(StaticContractFacts.Check(text, values));
        values[key] = different;
        Assert.Contains(StaticContractFacts.Check(text, values), e => e.Code == "document_data_conflict" && e.Placeholder == key);
    }

    [Fact]
    public void ExplicitNamedServiceFeeRejectsRateAndUnitConflict()
    {
        const string text = "Phí Internet: 100.000 đồng/phòng/tháng";
        var fees = new Dictionary<string, object?>
        {
            ["Charges.Additional"] = new ContractChargeRows([
            new("Internet", 100000m, BHome.Domain.PropertyManagement.ChargingMethod.FixedPerRoomPerMonth)])
        };
        Assert.Empty(StaticContractFacts.Check(text, fees));
        Assert.Contains(StaticContractFacts.Check("Phí Internet: 120.000 đồng/phòng/tháng", fees), e => e.Code == "document_data_conflict" && e.Placeholder == "Charges.Additional");
        Assert.Contains(StaticContractFacts.Check("Phí Internet: 100.000 đồng/người/tháng", fees), e => e.Code == "document_data_conflict" && e.Placeholder == "Charges.Additional");
        Assert.Empty(StaticContractFacts.Check("Phí Internet khác: 100.000 đồng/người/tháng", fees));
    }

    [Theory]
    [InlineData("nguoi/thang", "person", null)]
    [InlineData("phong/thang", "room", "water_unit_room_conflict")]
    [InlineData("d/m3", "metered", "water_unit_metered_vs_person")]
    [InlineData("dong ho", "metered", "water_unit_metered_vs_person")]
    [InlineData("muc co dinh", "fixed", "water_unit_fixed_conflict")]
    public void RecognizesExplicitWaterUnitsAndRejectsOnlyMismatches(string unitText, string matchingUnit, string? expectedConflict)
    {
        var source = ReplaceDocumentText(Fixture(), "\u0111/ng\u01b0\u1eddi", "d/" + unitText);
        var analyzed = new DocxTemplateRecognitionEngine().Analyze(source, ContractKind.Main);
        Assert.True(analyzed.IsValid, string.Join(",", analyzed.Validation.Errors.Select(x => x.Code)));
        var values = Values(); values["Utilities.WaterUnit"] = matchingUnit;
        Assert.NotEmpty(new DocxPlaceholderProcessor().Process(analyzed.NormalizedDocx, ContractKind.Main, values).Bytes);
        if (expectedConflict is not null)
        {
            values["Utilities.WaterUnit"] = "person";
            var error = Assert.Throws<TemplateEngineException>(() => new DocxPlaceholderProcessor().Process(analyzed.NormalizedDocx, ContractKind.Main, values));
            Assert.Contains(error.Errors, e => e.Code == expectedConflict && e.Placeholder == "Utilities.WaterRate");
        }
    }

    [Theory]
    [InlineData("So phong: ........", "Room.Number")]
    [InlineData("Phong thue: ........", "Room.Number")]
    public void RecognizesRoomIdentifiersWithoutMappingAddressLabels(string paragraph, string key)
    {
        XNamespace w = DocxTemplateValidator.W;
        var p = new XElement(w + "p", new XElement(w + "r", new XElement(w + "t", paragraph)));
        var spans = ContextualDocxFields.Find(new(p), ContractKind.Main, "None", out var issues);
        Assert.Empty(issues);
        Assert.Contains(spans, span => span.Key == key);
        Assert.DoesNotContain(spans, span => span.Key == "Location.Address");
    }

    [Fact]
    public void DoesNotTreatRoomCodeAsRoomNumberWhenBackendHasNoSeparateCodeField()
    {
        XNamespace w = DocxTemplateValidator.W;
        var paragraph = new XElement(w + "p", new XElement(w + "r", new XElement(w + "t", "Ma phong: ........")));
        var spans = ContextualDocxFields.Find(new(paragraph), ContractKind.Main, "None", out _);
        Assert.DoesNotContain(spans, span => span.Key is "Room.Number" or "Location.Address");
    }

    [Fact]
    public void RecognizesReversedPartiesBoundedNameSpacesHkttAndPunctuatedDocumentDate()
    {
        var source = Fixture();
        source = ReplaceDocumentText(source, "Đại diện bên cho thuê phòng trọ (Bên A):", "BÊN THUÊ (BÊN A)");
        source = ReplaceDocumentText(source, "Bên thuê phòng trọ (Bên B):", "BÊN CHO THUÊ (BÊN B)");
        source = ReplaceDocumentText(source, "Ông/bà: ………… Sinh ngày:", "Họ và tên:                 Sinh ngày:");
        source = ReplaceDocumentText(source, "Nơi đăng ký HK: …………", "HKTT: …………");
        source = ReplaceDocumentText(source, "Nơi đăng ký HK thường trú: …………", "HKTT: …………");
        source = ReplaceDocumentText(source, "Hôm nay ngày", "Hôm nay, ngày");

        var result = new DocxTemplateRecognitionEngine().Analyze(source, ContractKind.Main);
        var keys = result.RecognizedFields.Select(field => field.CanonicalKey).ToHashSet(StringComparer.Ordinal);
        Assert.Contains("Tenant.FullName", keys);
        Assert.Contains("Owner.FullName", keys);
        Assert.Contains("Tenant.Address", keys);
        Assert.Contains("Owner.Address", keys);
        Assert.Contains("Document.Date.Day", keys);
        Assert.Contains("Document.Date.Month", keys);
        Assert.Contains("Document.Date.Year", keys);
        Assert.DoesNotContain(result.Validation.Errors, error => error.Code == "placeholder_required" &&
            error.Placeholder is "Tenant.FullName" or "Owner.FullName" or "Tenant.Address" or "Owner.Address" or "Document.Date");

        var rendered = new DocxPlaceholderProcessor().Process(result.NormalizedDocx, ContractKind.Main, Values());
        var text = DocumentRecognitionPolicy.Text(rendered.Bytes);
        Assert.Contains((string)Values()["Tenant.FullName"]!, text);
        Assert.Contains((string)Values()["Tenant.Address"]!, text);
        Assert.Contains("Hôm nay, ngày 03 tháng 12 năm 2026", text);
    }

    [Theory]
    [InlineData("person", "nguoi/thang")]
    [InlineData("room", "phong/thang")]
    [InlineData("metered", "dong ho/chi so (m³)")]
    public void FormatsWaterUnitsForOwners(string value, string expected)
    {
        var displayed = ContractPlaceholderCatalog.Format(ContractPlaceholderCatalog.Find("Utilities.WaterUnit")!, value);
        Assert.Equal(expected, LogicalDocxParagraph.Fold(displayed));
    }

    private static byte[] ReplaceDocumentText(byte[] source, string oldText, string newText)
    {
        using var input = new MemoryStream(source); using var original = new ZipArchive(input, ZipArchiveMode.Read);
        using var output = new MemoryStream(); using (var rewritten = new ZipArchive(output, ZipArchiveMode.Create, true))
        {
            foreach (var entry in original.Entries)
            {
                var copy = rewritten.CreateEntry(entry.FullName);
                using var target = copy.Open(); using var stream = entry.Open();
                if (entry.FullName != "word/document.xml") { stream.CopyTo(target); continue; }
                using var reader = new StreamReader(stream, Encoding.UTF8); using var writer = new StreamWriter(target, new UTF8Encoding(false));
                writer.Write(reader.ReadToEnd().Replace(oldText, newText, StringComparison.Ordinal));
            }
        }
        return output.ToArray();
    }
}
