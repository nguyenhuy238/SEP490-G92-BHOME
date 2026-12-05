using System.Security.Cryptography;
using System.Text.Json;
using System.IO.Compression;
using System.Xml.Linq;
using BHome.Application.Contracts;
using BHome.TestFixtures;
using BHome.Domain.TenantContracts;
using BHome.Infrastructure.Contracts.TemplateEngine;
using BHome.Infrastructure.Contracts;

namespace BHome.Infrastructure.UnitTests.ContractSigning;

public sealed class TemplateRepairCorpusTests
{
    private static string Root
    {
        get
        {
            var root = new DirectoryInfo(AppContext.BaseDirectory);
            while (root is not null && !File.Exists(Path.Combine(root.FullName, "AGENTS.md"))) root = root.Parent;
            return root!.FullName;
        }
    }
    [Fact]
    public void CanonicalTemplateDoesNotHideNewOptionalWarningsOrLeaveTheirBlanks()
    {
        var canonical = new DocxTemplateRecognitionEngine().Analyze(RecognitionCorpus.Fixture(), ContractKind.Main).NormalizedDocx;
        using var stream = new MemoryStream(); stream.Write(canonical);
        using (var zip = new ZipArchive(stream, ZipArchiveMode.Update, true))
        {
            var entry = zip.GetEntry("word/document.xml")!; var xml = DocxTemplateValidator.Read(entry); var w = DocxTemplateValidator.W;
            xml.Root!.Element(w + "body")!.AddFirst(new XElement(w + "p", new XElement(w + "r", new XElement(w + "t", "Diện tích (m2): ____"))));
            using var target = entry.Open(); target.SetLength(0); xml.Save(target);
        }
        var prepared = ContractTemplateManagementService.PrepareUpload(stream.ToArray(), ContractKind.Main);
        Assert.Contains(prepared.Issues, issue => issue.FieldIdentifier == "Room.Area" && !issue.Blocking);
        Assert.Contains("{{Room.Area}}", DocumentRecognitionPolicy.Text(prepared.Bytes));
        var values = RecognitionCorpus.Values(); values["Room.Area"] = "25";
        var text = DocumentRecognitionPolicy.Text(new DocxPlaceholderProcessor().Process(prepared.Bytes, ContractKind.Main, values).Bytes);
        Assert.Contains("Diện tích (m2): 25", text); Assert.DoesNotContain("25 m²", text);
    }

    [Fact]
    public void OriginalTableTemplateRecognizesIndependentPaymentsAndOnlyWarnsForOptionalArea()
    {
        var source = File.ReadAllBytes(Path.Combine(Root, "tests/fixtures/contract-template-repair/02_dang_bang.docx"));
        Assert.Equal("4A687E89D6AD7DB25A30CE5A116E1A746D74CFE2A0EC1FB42CC0DE2D4F7B9104", Convert.ToHexString(SHA256.HashData(source)));
        var result = new DocxTemplateRecognitionEngine().Analyze(source, ContractKind.Main);
        Assert.True(result.IsValid, string.Join(",", result.Validation.Errors.Select(e => e.Code + "/" + e.Placeholder).Concat(result.RecognitionIssues.Select(e => e.Message))));
        Assert.Contains(result.RecognizedFields, f => f.CanonicalKey == "Contract.PaymentTerms" && f.Order == 51);
        Assert.Contains(result.RecognizedFields, f => f.CanonicalKey == "Contract.PaymentDueDay" && f.Order == 51);
        var warning = Assert.Single(result.RecognitionIssues);
        Assert.Equal("Room.Area", warning.Field); Assert.False(warning.Blocking); Assert.Equal("Warning", warning.Severity);
        Assert.Equal("Diện tích (m²)", warning.OriginalText); Assert.Contains("Điều 1", warning.Section);
        var prepared = ContractTemplateManagementService.PrepareUpload(source, ContractKind.Main);
        Assert.All(prepared.Issues, issue => Assert.False(issue.Blocking));
        Assert.False(source.SequenceEqual(prepared.Bytes));
        var values = RecognitionCorpus.Values(); values["Location.Name"] = "Cơ sở kiểm thử";
        values["Contract.Id"] = Guid.NewGuid();
        values["Contract.PaymentDueDay"] = "Ngày 05 của tháng thuộc kỳ hóa đơn";
        var rendered = new DocxPlaceholderProcessor().Process(prepared.Bytes, ContractKind.Main, values);
        var text = DocumentRecognitionPolicy.Text(rendered.Bytes);
        Assert.Contains("Chưa cung cấp", text); Assert.Contains("ngày thanh toán: Ngày 05", text);
        Assert.DoesNotContain("{{", text); Assert.DoesNotContain("0 m²", text);
        var report = TemplateRecognitionReport.Build(result, ContractKind.Main);
        Assert.Contains(report, item => item.Name == "Diện tích phòng" && item.Severity == "Warning" && !item.Blocking && item.OriginalText == "Diện tích (m²)");
    }

    [Theory]
    [InlineData("Hình thức thanh toán: ____; ngày thanh toán: ____")]
    [InlineData("Phương thức thanh toán: ____ ngày thanh toán: ____")]
    [InlineData("Cách thức thanh toán: ____\nngày thanh toán: ____")]
    public void PaymentLabelsHaveIndependentSpans(string text)
    {
        var w = DocxTemplateValidator.W;
        var paragraph = new XElement(w + "p", new XElement(w + "r", new XElement(w + "t", text)));
        var spans = ContextualDocxFields.Find(new(paragraph), ContractKind.Main, "None", out var issues);
        Assert.Empty(issues); Assert.Equal(2, spans.Count);
        Assert.Equal(new[] { "Contract.PaymentTerms", "Contract.PaymentDueDay" }, spans.Select(s => s.Key));
        Assert.True(spans[0].End <= spans[1].Start);
    }

    [Theory]
    [InlineData("Diện tích")]
    [InlineData("Diện tích phòng")]
    [InlineData("Diện tích phòng thuê")]
    [InlineData("Diện tích sử dụng")]
    [InlineData("Diện tích (m²)")]
    [InlineData("Diện tích (m2)")]
    public void OptionalAreaAliasesWarnWithoutInventingData(string label)
    {
        var result = new DocxTemplateRecognitionEngine().Analyze(Extra(label + ": ____"), ContractKind.Main);
        Assert.True(result.IsValid);
        Assert.Contains(result.RecognitionIssues, issue => issue.Field == "Room.Area" && !issue.Blocking);
        Assert.Contains(result.RecognizedFields, field => field.CanonicalKey == "Room.Area");
    }

    [Theory]
    [InlineData("Ngày thực tế thanh toán")]
    [InlineData("Thời hạn thanh toán ban đầu")]
    [InlineData("Thời hạn thanh toán")]
    [InlineData("Hạn thanh toán")]
    [InlineData("Ngày giao cọc")]
    [InlineData("Diện tích ban công")]
    public void SimilarLabelsNeverBorrowRecurringPaymentOrRoomArea(string label)
    {
        var result = new DocxTemplateRecognitionEngine().Analyze(Extra(label + ": ____"), ContractKind.Main);
        Assert.False(result.IsValid);
        Assert.Contains(result.RecognitionIssues, issue => issue.Blocking && issue.Field == label);
    }

    [Fact]
    public void RequiredDueDateDataStillBlocksRenderingAndStaticClausesArePreserved()
    {
        var result = new DocxTemplateRecognitionEngine().Analyze(Extra("Ngày thanh toán: ____"), ContractKind.Main);
        Assert.True(result.IsValid);
        var error = Assert.Throws<TemplateEngineException>(() => new DocxPlaceholderProcessor().Process(result.NormalizedDocx, ContractKind.Main, RecognitionCorpus.Values()));
        Assert.Contains(error.Errors, e => e.Code == "placeholder_data_required" && e.Placeholder == "Contract.PaymentDueDay");
    }

    [Fact]
    public void FixedPaymentClauseRequiresMatchingBackendTermsAtRender()
    {
        using var stream = new MemoryStream(); stream.Write(RecognitionCorpus.Fixture());
        using (var zip = new ZipArchive(stream, ZipArchiveMode.Update, true))
        {
            var entry = zip.GetEntry("word/document.xml")!; var xml = DocxTemplateValidator.Read(entry);
            var paragraph = xml.Descendants(DocxTemplateValidator.W + "p").Single(p => DocxTemplateValidator.Text(p).StartsWith("Hình thức thanh toán:"));
            paragraph.ReplaceNodes(new XElement(DocxTemplateValidator.W + "r", new XElement(DocxTemplateValidator.W + "t", "Hình thức thanh toán: Chuyển khoản")));
            using var target = entry.Open(); target.SetLength(0); xml.Save(target);
        }
        var result = new DocxTemplateRecognitionEngine().Analyze(stream.ToArray(), ContractKind.Main);
        Assert.True(result.IsValid);
        var values = RecognitionCorpus.Values();
        var rendered = new DocxPlaceholderProcessor().Process(result.NormalizedDocx, ContractKind.Main, values);
        Assert.Contains("Hình thức thanh toán: Chuyển khoản", DocumentRecognitionPolicy.Text(rendered.Bytes));
        values["Contract.PaymentTerms"] = "Điều kiện khác";
        Assert.Contains(Assert.Throws<TemplateEngineException>(() => new DocxPlaceholderProcessor().Process(result.NormalizedDocx, ContractKind.Main, values)).Errors, error => error.Code == "document_data_conflict");
    }

    private static byte[] Extra(string text)
    {
        using var stream = new MemoryStream(); stream.Write(RecognitionCorpus.Fixture());
        using (var zip = new ZipArchive(stream, ZipArchiveMode.Update, true))
        {
            var entry = zip.GetEntry("word/document.xml")!; var xml = DocxTemplateValidator.Read(entry);
            var w = DocxTemplateValidator.W;
            xml.Root!.Element(w + "body")!.AddFirst(new XElement(w + "p", new XElement(w + "r", new XElement(w + "t", text))));
            using var target = entry.Open(); target.SetLength(0); xml.Save(target);
        }
        return stream.ToArray();
    }

    [Fact]
    public void FrozenCorpusHasNoUnhandledRecognitionFailure()
    {
        var root = new DirectoryInfo(AppContext.BaseDirectory);
        while (root is not null && !File.Exists(Path.Combine(root.FullName, "AGENTS.md"))) root = root.Parent;
        Assert.NotNull(root);
        var manifestPath = Path.Combine(root.FullName, "docs/contract-template-hardening/phase-1/INPUT_MANIFEST.json");
        using var manifest = JsonDocument.Parse(File.ReadAllText(manifestPath));
        var results = new List<object>();
        foreach (var item in manifest.RootElement.EnumerateArray())
        {
            var name = item.GetProperty("file").GetString()!;
            var bytes = File.ReadAllBytes(Path.Combine(root.FullName, "tests/fixtures/contract-template-phase1/originals", name));
            var hash = Convert.ToHexString(SHA256.HashData(bytes));
            Assert.Equal(item.GetProperty("sha256").GetString()!.ToUpperInvariant(), hash);
            var kind = Enum.Parse<ContractKind>(item.GetProperty("kind").GetString()!);
            var result = new DocxTemplateRecognitionEngine().Analyze(bytes, kind);
            results.Add(new { name, hash, result.IsValid, result.RecognizedFields, result.RecognitionIssues, result.Validation });
        }
        Assert.Equal(30, results.Count);
        var destination = Environment.GetEnvironmentVariable("BHOME_TEMPLATE_REPAIR_EVIDENCE");
        if (!string.IsNullOrWhiteSpace(destination))
        {
            Directory.CreateDirectory(destination);
            File.WriteAllText(Path.Combine(destination, "corpus.json"), JsonSerializer.Serialize(results, new JsonSerializerOptions { WriteIndented = true }));
        }
    }
}
