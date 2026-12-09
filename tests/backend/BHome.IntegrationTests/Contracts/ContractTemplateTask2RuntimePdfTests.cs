using System.Text.Json;
using BHome.Infrastructure.Contracts.TemplateEngine;
using Microsoft.Extensions.Configuration;

namespace BHome.IntegrationTests.Contracts;

public sealed class ContractTemplateTask2RuntimePdfTests
{
    [Fact]
    public async Task ProvesSuccessfulTask2RuntimeDocuments()
    {
        var root = Directory.GetCurrentDirectory(); while (!File.Exists(Path.Combine(root, "AGENTS.md"))) root = Directory.GetParent(root)!.FullName;
        var output = Path.Combine(root, "docs", "contract-template-task2", "evidence");
        var probes = JsonDocument.Parse(await File.ReadAllTextAsync(Path.Combine(output, "probe-results.json"))).RootElement;
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> { ["MainDraft:LibreOfficeContainerImage"] = "bhome/contract-converter:local" }).Build();
        var results = new List<object>(); var failures = new List<string>();
        foreach (var probe in probes.EnumerateArray().Where(p => p.GetProperty("runtime").GetString() == "PASS"))
        {
            var id = probe.GetProperty("Id").GetString()!;
            try
            {
                var bytes = await File.ReadAllBytesAsync(Path.Combine(output, id + "-runtime.docx"));
                var pdf = await ContractTemplatePdfProof.RenderAsync(config, new ProcessedDocx(bytes, []), default);
                await File.WriteAllBytesAsync(Path.Combine(output, id + "-runtime.pdf"), pdf);
                results.Add(new { id, pdf = "PASS", bytes = pdf.Length });
            }
            catch (Exception error) { failures.Add(id); results.Add(new { id, pdf = "FAIL", error = error.Message, codes = error is TemplateEngineException e ? e.Errors.Select(x => x.Code).ToArray() : [] }); }
        }
        await File.WriteAllTextAsync(Path.Combine(output, "runtime-pdf-results.json"), JsonSerializer.Serialize(results, new JsonSerializerOptions { WriteIndented = true }));
        Assert.Equal(10, results.Count); Assert.Empty(failures);
    }
}
