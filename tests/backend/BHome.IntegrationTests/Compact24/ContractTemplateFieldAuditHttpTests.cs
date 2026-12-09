using System.Net.Http.Json;
using System.Text.Json;
using BHome.Application.Contracts;
using BHome.Application.Storage;
using BHome.Infrastructure.Persistence.Compact24;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;

namespace BHome.IntegrationTests.Compact24;

public sealed partial class Compact24OwnerSetupTests
{
    [CompactPostgresFact]
    public async Task FieldAuditRunsEveryProbeThroughRealUploadPreviewAndConfirmation()
    {
        await using var isolated = new Compact24Fixture(); await isolated.InitializeAsync();
        await new Compact24OwnerSetupTests(isolated).FieldAuditCore();
    }
    private async Task FieldAuditCore()
    {
        var root = Directory.GetCurrentDirectory(); while (!File.Exists(Path.Combine(root, "AGENTS.md"))) root = Directory.GetParent(root)!.FullName;
        var output = Path.Combine(root, "docs", "contract-template-field-audit", "evidence");
        var probes = JsonDocument.Parse(await File.ReadAllTextAsync(Path.Combine(output, "probe-results.json"))).RootElement;
        await using (var connection = new NpgsqlConnection(fixture.Connection))
        {
            await connection.OpenAsync(); using var stream = typeof(Compact24DbContext).Assembly.GetManifestResourceStream("BHome.Compact24.ContractTemplateManagement.sql")!;
            using var reader = new StreamReader(stream); await using var command = new NpgsqlCommand(await reader.ReadToEndAsync(), connection); await command.ExecuteNonQueryAsync();
        }
        var workspace = await Seed(); var storage = new FaultFiles();
        using var host = Host().WithWebHostBuilder(builder => builder.ConfigureServices(services => services.AddSingleton<IObjectStorage>(storage))
            .ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(new Dictionary<string, string?> { ["MainDraft:LibreOfficeContainerImage"] = "bhome/contract-converter:local" })));
        using var owner = await Client(workspace.Owner, host);
        var results = new List<object>(); const string api = "/api/v1/contract-templates";
        foreach (var probe in probes.EnumerateArray())
        {
            var id = probe.GetProperty("Id").GetString()!; var kind = probe.GetProperty("kind").GetString()!;
            using var form = new MultipartFormDataContent(); form.Add(new StringContent("Synthetic field audit " + id), "name");
            form.Add(new ByteArrayContent(await File.ReadAllBytesAsync(Path.Combine(output, id + "-source.docx"))), "file", id + ".docx");
            var upload = await owner.PostAsync(api + "/" + kind, form);
            if (!upload.IsSuccessStatusCode) { results.Add(new { id, kind, upload = (int)upload.StatusCode, uploadError = await upload.Content.ReadAsStringAsync(), pdf = "BLOCKED", confirm = "BLOCKED" }); continue; }
            var library = (await upload.Content.ReadFromJsonAsync<ManagedContractTemplateView>())!;
            var version = Assert.Single(library.Versions);
            var checklistResponse = await owner.GetAsync($"{api}/versions/{version.Id}/checklist");
            await File.WriteAllTextAsync(Path.Combine(output, id + "-checklist.json"), await checklistResponse.Content.ReadAsStringAsync());
            var preview = await owner.PostAsync($"{api}/versions/{version.Id}/preview", null);
            string? previewError = null, confirmError = null; int? confirmCode = null; int? pdfCode = null;
            if (preview.IsSuccessStatusCode)
            {
                var hashes = (await preview.Content.ReadFromJsonAsync<TemplatePreviewView>())!;
                var pdf = await owner.GetAsync($"{api}/versions/{version.Id}/preview"); pdfCode = (int)pdf.StatusCode;
                if (pdf.IsSuccessStatusCode) await File.WriteAllBytesAsync(Path.Combine(output, id + "-library-preview.pdf"), await pdf.Content.ReadAsByteArrayAsync());
                var confirmation = await owner.PostAsJsonAsync($"{api}/versions/{version.Id}/confirm", new TemplateConfirmation(hashes.TemplateHash, hashes.PreviewHash, true, true));
                confirmCode = (int)confirmation.StatusCode; if (!confirmation.IsSuccessStatusCode) confirmError = await confirmation.Content.ReadAsStringAsync();
            }
            else previewError = await preview.Content.ReadAsStringAsync();
            results.Add(new
            {
                id,
                kind,
                upload = (int)upload.StatusCode,
                version.Status,
                issues = version.Validation,
                preview = (int)preview.StatusCode,
                previewError,
                pdf = pdfCode,
                confirm = confirmCode,
                confirmError,
                scope = "real API + disposable PostgreSQL + in-memory private object storage + real Docker converter; not live tenant data"
            });
        }
        await File.WriteAllTextAsync(Path.Combine(output, "http-results.json"), JsonSerializer.Serialize(results, new JsonSerializerOptions { WriteIndented = true }));
        Assert.Equal(probes.GetArrayLength(), results.Count);
    }
}
