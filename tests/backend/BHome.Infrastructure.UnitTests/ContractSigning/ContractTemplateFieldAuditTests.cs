using BHome.Application.Contracts;
using System.IO.Compression;
using System.Reflection;
using System.Security.Cryptography;
using System.Text.Json;
using System.Xml.Linq;
using BHome.Domain.TenantContracts;
using BHome.Infrastructure.Contracts;
using BHome.Infrastructure.Contracts.TemplateEngine;

namespace BHome.Infrastructure.UnitTests.ContractSigning;

// Audit probes only: never changes production rules or accesses a live database.
public sealed class ContractTemplateFieldAuditTests
{
    private static string Output => Environment.GetEnvironmentVariable("BHOME_FIELD_AUDIT_OUTPUT")
        ?? Path.Combine(DynamicDocxEngineTests.Root(), "artifacts", "contract-template-field-audit-current");
    private static readonly JsonSerializerOptions Json = new() { WriteIndented = true };
    private static byte[] Sample(ContractKind kind, string? omit = null)
    {
        var source = (byte[])typeof(DocxTemplateRecognitionTests).GetMethod("BuildSample", BindingFlags.NonPublic | BindingFlags.Static)!.Invoke(null, [kind, "paragraphs", omit])!;
        // Test fixture only: give each signer a separate page so field probes are
        // not masked by the intentionally compact unit fixture's overlapping slots.
        return Change(source, body =>
        {
            foreach (var p in body.Elements().Where(p => DocxTemplateValidator.Text(p).StartsWith("Chữ ký ", StringComparison.Ordinal)).ToArray())
                p.AddFirst(new XElement(DocxTemplateValidator.W + "pPr", new XElement(DocxTemplateValidator.W + "pageBreakBefore")));
        });
    }
    private static byte[] Change(byte[] bytes, Action<XElement> change)
    {
        using var output = new MemoryStream(); output.Write(bytes);
        using (var zip = new ZipArchive(output, ZipArchiveMode.Update, true))
        {
            var entry = zip.GetEntry("word/document.xml")!;
            var xml = DocxTemplateValidator.Read(entry); var body = xml.Root!.Element(DocxTemplateValidator.W + "body")!; change(body);
            var signatures = body.Elements().Where(p => DocxTemplateValidator.Text(p).StartsWith("Chữ ký ", StringComparison.Ordinal)).ToArray();
            foreach (var signature in signatures) signature.Remove();
            var section = body.Element(DocxTemplateValidator.W + "sectPr");
            section?.Remove(); body.Add(signatures); if (section is not null) body.Add(section);
            using var stream = entry.Open(); stream.SetLength(0); xml.Save(stream);
        }
        return output.ToArray();
    }
    private static XElement P(string text) => new(DocxTemplateValidator.W + "p", new XElement(DocxTemplateValidator.W + "r", new XElement(DocxTemplateValidator.W + "t", text)));
    private static void Replace(XElement body, string key, string text) => body.Elements().First(p => DocxTemplateValidator.Text(p).StartsWith(ContractPlaceholderAliases.Presentation(key)!.Label + " :", StringComparison.Ordinal)).ReplaceWith(P(text));

    [Fact]
    public void RecordsRecognitionForEveryCatalogLabelAndContractKind()
    {
        Directory.CreateDirectory(Output); var results = new List<object>();
        foreach (var f in ContractPlaceholderCatalog.All)
            foreach (var kind in f.Kinds)
            {
                var label = ContractPlaceholderAliases.Presentation(f.Key)!.Label;
                var source = Sample(kind);
                if (!f.RequiredInTemplate) source = Change(source, b => b.Add(P(label + ": ................")));
                var analysis = new DocxTemplateRecognitionEngine().Analyze(source, kind);
                results.Add(new
                {
                    fieldId = f.Key,
                    kind = kind.ToString(),
                    example = label + ": ................",
                    recognized = analysis.RecognizedFields.Any(x => ContractPlaceholderCatalog.BaseKey(x.CanonicalKey) == f.Key),
                    templateAccepted = analysis.IsValid,
                    issues = analysis.RecognitionIssues,
                    errors = analysis.Validation.Errors,
                    scope = "friendly label with dotted blank, required baseline; other aliases not individually exercised"
                });
            }
        File.WriteAllText(Path.Combine(Output, "label-probes.json"), JsonSerializer.Serialize(results, Json));
        Assert.Equal(ContractPlaceholderCatalog.All.Sum(x => x.Kinds.Length), results.Count);
    }

    [Fact]
    public void ExportsCatalogAndTwentyRuntimeProbesWithoutChangingRules()
    {
        Directory.CreateDirectory(Output);
        var catalog = ContractPlaceholderCatalog.All.Select(f => new
        {
            fieldId = f.Key,
            displayName = ContractPlaceholderAliases.Presentation(f.Key)!.Label,
            group = ContractTemplateGuidance.Group(f.Key),
            aliasGroup = ContractPlaceholderAliases.Presentation(f.Key)!.Group,
            kinds = f.Kinds.Select(k => k.ToString()).ToArray(),
            type = f.Type.ToString(),
            f.Meaning,
            f.RequiredInTemplate,
            mainRequired = f.Kinds.Contains(ContractKind.Main) && f.RequiredInTemplate && f.Key is not ("Contract.Id" or "Location.Name"),
            holdingRequired = f.Kinds.Contains(ContractKind.Holding) && f.RequiredInTemplate && f.Key is not ("Contract.Id" or "Location.Name"),
            mainRequiresData = f.RequiresData(ContractKind.Main),
            holdingRequiresData = f.RequiresData(ContractKind.Holding),
            f.RequiredDataCondition,
            f.EmptyValue,
            f.Source,
            f.Formatter,
            labels = new[] { ContractPlaceholderAliases.Presentation(f.Key)!.Label }.Concat(ContractPlaceholderAliases.Presentation(f.Key)!.Aliases),
            example = ContractTemplateGuidance.Example(f.Key),
            standard = f.Kinds.Select(k => new { kind = k.ToString(), field = ContractTemplateGuidance.Standard(k).Fields.First(x => x.Name == ContractPlaceholderAliases.Presentation(f.Key)!.Label) }).ToArray()
        }).ToArray();
        File.WriteAllText(Path.Combine(Output, "catalog-raw.json"), JsonSerializer.Serialize(catalog, Json));

        var cases = new (string Id, ContractKind Kind, string? Omit, Action<XElement>? Edit, Action<Dictionary<string, object?>>? Runtime, bool ExpectedTemplate, bool ExpectedRuntime)[] {
            ("TC-01", ContractKind.Main, null, null, null, true, true),
            ("TC-02", ContractKind.Holding, null, null, null, true, true),
            ("TC-03", ContractKind.Main, "Room.Number", null, null, false, false),
            ("TC-04", ContractKind.Main, null, b => b.Add(P("Người bảo lãnh: ........")), null, false, false),
            ("TC-05", ContractKind.Main, null, b => b.Add(P("Thời điểm bàn giao: ........")), null, false, false),
            ("TC-06", ContractKind.Main, null, b => b.Add(P("Ngày thanh toán thực tế: ........")), null, false, false),
            ("TC-07", ContractKind.Main, null, b => b.Add(P("Ngày đến hạn thanh toán định kỳ: ........")), v => v["Contract.PaymentDueDay"] = null, true, false),
            ("TC-08", ContractKind.Main, null, b => b.Add(P("Diện tích phòng: ........")), v => v["Room.Area"] = null, true, true),
            ("TC-09", ContractKind.Holding, null, null, v => v["Tenant.IdentityIssueDate"] = null, true, true),
            ("TC-10", ContractKind.Holding, null, null, v => v["Tenant.Address"] = null, true, true),
            ("TC-11", ContractKind.Main, null, b => b.Add(P("Quy định bàn giao: Các bên kiểm tra phòng trước khi bàn giao.")), null, true, true),
            ("TC-12", ContractKind.Main, null, b => b.Add(P("Mã dữ liệu tự do XYZ: ........")), null, false, false),
            ("TC-13", ContractKind.Main, null, b => Replace(b, "Contract.MonthlyRent", "Giá thuê: 9.900.000 đồng/tháng"), null, true, false),
            ("TC-14", ContractKind.Main, null, b => Replace(b, "Contract.SecurityDeposit", "Tiền đặt cọc: 9.900.000 đồng"), null, true, false),
            ("TC-15", ContractKind.Main, null, null, v => v["Owner.FullName"] = null, true, false),
            ("TC-16", ContractKind.Main, null, b => b.Add(P("Người bảo lãnh: ........"), P("Thời điểm bàn giao: ........"), P("Ngày thanh toán thực tế: ........")), null, false, false),
            ("TC-17", ContractKind.Main, "Contract.Id", b => b.Elements().Where(p => DocxTemplateValidator.Text(p).StartsWith("Tên cơ sở :", StringComparison.Ordinal)).Remove(), null, true, true),
            ("TC-18", ContractKind.Main, null, b => b.Add(P("Số phòng: ........")), null, true, true),
            ("TC-19", ContractKind.Main, null, b => b.Add(P("{{Holding.DepositAmount}}")), null, false, false),
            ("TC-20", ContractKind.Holding, null, b => b.Add(P("{{Utilities.ElectricityRate}}")), null, false, false),
            ("TC-21", ContractKind.Main, null, b => b.Add(P("Thông tin tự do XYZ ........")), null, true, true),
            ("TC-22", ContractKind.Main, null, b => b.Add(P("Người thực hiện bàn giao: ........")), null, false, false),
            ("TC-23", ContractKind.Main, null, b => b.Add(P("{{Unknown.Field}}")), null, false, false),
            ("TC-24", ContractKind.Main, null, b => b.Add(P("{{Signature.Owner}}")), null, false, false),
            ("TC-25", ContractKind.Main, null, b => b.Add(P("Internet: ........")), null, false, false),
            ("TC-26", ContractKind.Holding, null, b => b.Add(P("Nơi cấp CCCD người thuê: ........")), null, false, false),
            ("TC-27", ContractKind.Main, null, b => Replace(b, "Contract.MonthlyRent", "Giá thuê: 9.900.000 đồng/tháng"), v => v["Contract.MonthlyRent"] = 9900000m, true, true),
        };
        var results = new List<object>(); var mismatches = new List<string>();
        foreach (var test in cases)
        {
            var source = Sample(test.Kind, test.Omit); if (test.Edit is not null) source = Change(source, test.Edit);
            var originalHash = Convert.ToHexString(SHA256.HashData(source));
            var result = new DocxTemplateRecognitionEngine().Analyze(source, test.Kind);
            var prepared = ContractTemplateManagementService.PrepareUpload(source, test.Kind);
            var validation = new DocxTemplateValidator().Validate(prepared.Bytes, test.Kind);
            var ready = prepared.Issues.All(i => !i.Blocking);
            Dictionary<string, object?> values = ContractPlaceholderCatalog.All.Where(f => f.Kinds.Contains(test.Kind) && f.Type != PlaceholderType.Signature)
                .ToDictionary(f => f.Key, f => f.Type switch
                {
                    PlaceholderType.Date => f.Key == "Holding.ExpiresAt" ? (object?)new DateTimeOffset(2026, 12, 31, 17, 0, 0, TimeSpan.Zero) : new DateOnly(2026, 12, 1),
                    PlaceholderType.Currency => 2300000m,
                    PlaceholderType.List => Array.Empty<string>(),
                    _ => "Dữ liệu tổng hợp"
                });
            values["Utilities.WaterUnit"] = test.Kind == ContractKind.Main ? "metered" : null;
            if (test.Kind == ContractKind.Holding) values.Remove("Utilities.WaterUnit");
            var syntheticMethod = typeof(ContractTemplateManagementService).GetMethod("SyntheticValues", BindingFlags.NonPublic | BindingFlags.Static)!;
            string previewProcess = "BLOCKED", runtime = "BLOCKED"; TemplateError[] runtimeErrors = []; string? renderedText = null;
            if (ready)
            {
                try
                {
                    var synthetic = (IReadOnlyDictionary<string, object?>)syntheticMethod.Invoke(null, [test.Kind, validation.Placeholders, prepared.Bytes])!;
                    var processed = new DocxPlaceholderProcessor().Process(prepared.Bytes, test.Kind, synthetic);
                    File.WriteAllBytes(Path.Combine(Output, test.Id + "-preview.docx"), processed.Bytes); previewProcess = "PASS";
                }
                catch (Exception ex) { previewProcess = ex is TargetInvocationException tie ? tie.InnerException!.Message : ex.Message; }
                test.Runtime?.Invoke(values);
                try { var processed = new DocxPlaceholderProcessor().Process(prepared.Bytes, test.Kind, values); runtime = "PASS"; renderedText = DocumentRecognitionPolicy.Text(processed.Bytes); File.WriteAllBytes(Path.Combine(Output, test.Id + "-runtime.docx"), processed.Bytes); }
                catch (TemplateEngineException ex) { runtime = "FAIL"; runtimeErrors = ex.Errors.ToArray(); }
            }
            var matches = ready == test.ExpectedTemplate && (runtime == "PASS") == test.ExpectedRuntime;
            if (!matches) mismatches.Add(test.Id);
            File.WriteAllBytes(Path.Combine(Output, test.Id + "-source.docx"), source);
            results.Add(new
            {
                test.Id,
                kind = test.Kind.ToString(),
                expectedTemplate = test.ExpectedTemplate,
                expectedRuntime = test.ExpectedRuntime,
                assertion = matches ? "PASS" : "FAIL",
                templateAccepted = ready,
                rawValidatorValid = validation.IsValid,
                recognition = result.RecognizedFields,
                recognitionIssues = result.RecognitionIssues,
                issues = prepared.Issues,
                previewProcess,
                pdfPreview = "NOT RUN",
                confirmation = "NOT RUN",
                runtime,
                runtimeErrors,
                renderedText,
                runtimeScope = "processor with synthetic typed values; not database adapter",
                originalHash,
                sourceUnchanged = originalHash == Convert.ToHexString(SHA256.HashData(source))
            });
        }
        File.WriteAllText(Path.Combine(Output, "probe-results.json"), JsonSerializer.Serialize(results, Json));
        // Task 2 fixes TC-26. Preserve Task 1 evidence; current runs must meet
        // the original business expectation instead of expecting the defect.
        Assert.Empty(mismatches);
    }
}
