using System.IO.Compression;
using BHome.Application.Contracts;
using System.Text.Json;
using BHome.Domain.TenantContracts;
using BHome.Infrastructure.Contracts;
using BHome.Infrastructure.Contracts.TemplateEngine;
using Microsoft.Extensions.Configuration;

namespace BHome.IntegrationTests.Contracts;

public sealed class RepairPhase2EvidenceTests
{
    [DynamicContractTemplatePdfTests.ConverterTheory]
    [InlineData("13")]
    [InlineData("14")]
    [InlineData("15")]
    [InlineData("22")]
    public async Task CaptureUnmodifiedVersionTwoProof(string id)
    {
        var root = new DirectoryInfo(AppContext.BaseDirectory); while (root is not null && !File.Exists(Path.Combine(root.FullName, "AGENTS.md"))) root = root.Parent;
        var phase = Environment.GetEnvironmentVariable("BHOME_REPAIR2_STAGE") ?? "before";
        var output = Path.Combine(root!.FullName, "docs/contract-template-hardening/repair-phase-2", phase, id); Directory.CreateDirectory(output);
        var path = Directory.GetFiles(Path.Combine(root.FullName, "docs/contract-template-hardening/repair-phase-1/corrected"), id + "_*.docx").Single();
        var bytes = await File.ReadAllBytesAsync(path); await File.WriteAllBytesAsync(Path.Combine(output, "original.docx"), bytes);
        var result = new DocxTemplateRecognitionEngine().Analyze(bytes, ContractKind.Main); Assert.True(result.IsValid);
        await File.WriteAllBytesAsync(Path.Combine(output, "normalized.docx"), result.NormalizedDocx);
        var values = ContractPlaceholderCatalog.All.Where(f => f.Kinds.Contains(ContractKind.Main) && f.Type != PlaceholderType.Signature).ToDictionary(f => f.Key, f => (object?)(f.Type switch { PlaceholderType.Date => (object)new DateOnly(2026, 12, 1), PlaceholderType.Currency => 2300000m, PlaceholderType.List => Array.Empty<string>(), _ => f.Key == "Utilities.WaterUnit" ? "metered" : "MINH HỌA" }));
        var processed = new DocxPlaceholderProcessor().Process(result.NormalizedDocx, ContractKind.Main, values);
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> { ["MainDraft:LibreOfficeContainerImage"] = Environment.GetEnvironmentVariable("BHOME_TEMPLATE_CONVERTER_IMAGE") }).Build();
        void Observe(string name, object value) { if (value is byte[] data) File.WriteAllBytes(Path.Combine(output, name), data); else File.WriteAllText(Path.Combine(output, name + ".json"), JsonSerializer.Serialize(value, new JsonSerializerOptions { WriteIndented = true })); }
        try { var pdf = await ContractTemplatePdfProof.RenderAsync(config, processed, default, Observe); await File.WriteAllBytesAsync(Path.Combine(output, "proof.pdf"), pdf); Observe("result", new { Status = "PASS" }); }
        catch (TemplateEngineException e) { Observe("result", new { Status = "BLOCKED", Errors = e.Errors }); Assert.True(phase != "after", string.Join(',', e.Errors.Select(x => x.Code))); }
    }
}
