using System.Net;
using System.Net.Http.Json;
using BHome.Application.Contracts;
using BHome.Application.Storage;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace BHome.IntegrationTests.Compact24;

public sealed partial class Compact24OwnerSetupTests
{
    private static async Task EnsureRepairTemplateSchema(Npgsql.NpgsqlConnection connection)
    {
        await using var check = new Npgsql.NpgsqlCommand("SELECT to_regnamespace('bhome_templates') IS NOT NULL", connection);
        if ((bool)(await check.ExecuteScalarAsync())!) return;
        using var stream = typeof(BHome.Infrastructure.Persistence.Compact24.Compact24DbContext).Assembly.GetManifestResourceStream("BHome.Compact24.ContractTemplateManagement.sql")!;
        using var reader = new StreamReader(stream);
        await using var command = new Npgsql.NpgsqlCommand(await reader.ReadToEndAsync(), connection);
        await command.ExecuteNonQueryAsync();
    }
    [CompactPostgresFact]
    public async Task ThirteenCorrectedMainTemplatesCanBePreviewedAndConfirmed()
    {
        await using var connection = new Npgsql.NpgsqlConnection(fixture.Connection);
        await connection.OpenAsync();
        await EnsureRepairTemplateSchema(connection);
        var workspace = await Seed();
        using var host = Host().WithWebHostBuilder(builder => builder
            .ConfigureServices(services => services.AddSingleton<IObjectStorage>(new TableRepairFiles()))
            .ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(new Dictionary<string, string?>
            { ["MainDraft:LibreOfficeContainerImage"] = "bhome/contract-converter:local" })));
        using var owner = await Client(workspace.Owner, host);
        var root = new DirectoryInfo(AppContext.BaseDirectory);
        while (root is not null && !File.Exists(Path.Combine(root.FullName, "AGENTS.md"))) root = root.Parent;
        var files = Directory.GetFiles(Path.Combine(root!.FullName, "docs/contract-template-hardening/repair-phase-1/corrected"), "*.docx").Order().ToArray();
        Assert.Equal(13, files.Length);
        const string api = "/api/v1/contract-templates";
        foreach (var file in files)
        {
            var source = await File.ReadAllBytesAsync(file);
            using var form = new MultipartFormDataContent();
            form.Add(new StringContent(Path.GetFileNameWithoutExtension(file)), "name");
            form.Add(new ByteArrayContent(source), "file", Path.GetFileName(file));
            var version = Assert.Single((await Read<ManagedContractTemplateView>(await owner.PostAsync(api + "/Main", form))).Versions);
            Assert.Equal("Validated", version.Status);
            var preview = await Read<TemplatePreviewView>(await owner.PostAsync($"{api}/versions/{version.Id}/preview", null));
            Assert.Equal(HttpStatusCode.OK, (await owner.GetAsync($"{api}/versions/{version.Id}/preview")).StatusCode);
            var confirmed = await Read<ContractTemplateVersionView>(await owner.PostAsJsonAsync($"{api}/versions/{version.Id}/confirm", new TemplateConfirmation(preview.TemplateHash, preview.PreviewHash, true, true, WarningsAccepted: true)));
            Assert.Equal("Confirmed", confirmed.Status);
            Assert.Equal(source, await owner.GetByteArrayAsync($"{api}/versions/{version.Id}/original"));
            Assert.Equal(source, await File.ReadAllBytesAsync(file));
        }
    }

    [CompactPostgresFact]
    public async Task TableTemplateWarningCanBePreviewedAndConfirmedButErrorsCannot()
    {
        await using var scope = fixture.Factory!.Services.CreateAsyncScope();
        await using var connection = new Npgsql.NpgsqlConnection(fixture.Connection); await connection.OpenAsync();
        await EnsureRepairTemplateSchema(connection);
        var workspace = await Seed();
        var files = new TableRepairFiles();
        var apiPort = LoopbackBrowserApiBridge.AvailablePort(); var webPort = LoopbackBrowserApiBridge.AvailablePort();
        using var host = Host().WithWebHostBuilder(builder => builder
            .ConfigureServices(services => services.AddSingleton<IObjectStorage>(files))
            .ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["MainDraft:LibreOfficeContainerImage"] = "bhome/contract-converter:local",
                ["Cors:AllowedOrigins:0"] = $"http://127.0.0.1:{webPort}",
                ["AuthWeb:AllowedOrigins:0"] = $"http://127.0.0.1:{webPort}"
            })));
        using var owner = await Client(workspace.Owner, host);
        var root = new DirectoryInfo(AppContext.BaseDirectory);
        while (root is not null && !File.Exists(Path.Combine(root.FullName, "AGENTS.md"))) root = root.Parent;
        var source = await File.ReadAllBytesAsync(Path.Combine(root!.FullName, "tests/fixtures/contract-template-repair/02_dang_bang.docx"));
        const string api = "/api/v1/contract-templates";
        using var form = new MultipartFormDataContent(); form.Add(new StringContent("Mẫu bảng tổng hợp kiểm thử"), "name"); form.Add(new ByteArrayContent(source), "file", "table.docx");
        var library = await Read<ManagedContractTemplateView>(await owner.PostAsync(api + "/Main", form));
        var version = Assert.Single(library.Versions);
        Assert.Equal("Validated", version.Status);
        Assert.All(version.Validation, issue => Assert.False(issue.Blocking));
        Assert.Contains(version.Validation, issue => issue.Severity == "Warning" && issue.FieldIdentifier == "Room.Area");
        var preview = await Read<TemplatePreviewView>(await owner.PostAsync($"{api}/versions/{version.Id}/preview", null));
        Assert.Equal(HttpStatusCode.OK, (await owner.GetAsync($"{api}/versions/{version.Id}/preview")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await owner.PostAsJsonAsync($"{api}/versions/{version.Id}/confirm", new TemplateConfirmation(preview.TemplateHash, preview.PreviewHash, true, true))).StatusCode);
        var confirmed = await Read<ContractTemplateVersionView>(await owner.PostAsJsonAsync($"{api}/versions/{version.Id}/confirm", new TemplateConfirmation(preview.TemplateHash, preview.PreviewHash, true, true, WarningsAccepted: true)));
        Assert.Equal("Confirmed", confirmed.Status);
        Assert.Equal(source, await owner.GetByteArrayAsync($"{api}/versions/{version.Id}/original"));
        using var staff = await Client(workspace.Staff, host);
        Assert.Equal(HttpStatusCode.Forbidden, (await staff.GetAsync($"{api}/standards/Main")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await staff.GetAsync($"{api}/versions/{version.Id}/checklist")).StatusCode);
        var checklist = await owner.GetFromJsonAsync<TemplateChecklist>($"{api}/versions/{version.Id}/checklist");
        Assert.Equal(0, checklist!.ErrorCount); Assert.Equal(1, checklist.WarningCount);
        Assert.Equal(checklist.RequiredTotal, checklist.RequiredPassed);
        foreach (var type in new[] { "Main", "Holding" })
        {
            var standard = await owner.GetFromJsonAsync<TemplateStandard>($"{api}/standards/{type}");
            Assert.NotEmpty(standard!.Fields);
            var compositeKeys = new List<string> { "Owner.Information", "Tenant.Information", "Room.Information", "Contract.RentalPeriod" };
            if (type == "Main") compositeKeys.Add("Utilities.ServiceFees");
            var compositeExamples = compositeKeys.Select(key => "{{" + key + "}}").Order().ToArray();
            Assert.Equal(compositeExamples, standard.Fields.Where(f => f.Example.Contains("{{")).Select(f => f.Example).Order().ToArray());
            Assert.Contains(standard.Fields, f => f.Example == "Giá thuê: ................ đồng/tháng");
            Assert.Contains(standard.Fields, f => f.Example == "Họ và tên: ................................");
            var catalog = await owner.GetFromJsonAsync<TemplatePlaceholderView[]>($"{api}/catalog/{type}");
            foreach (var key in compositeKeys)
            {
                var field = Assert.Single(catalog!, f => f.Key == key);
                Assert.Equal("{{" + key + "}}", field.Example);
                Assert.NotEmpty(field.Covers!);
            }
            var word = await owner.GetByteArrayAsync($"{api}/standards/{type}/file");
            Assert.Equal(await File.ReadAllBytesAsync(Path.Combine(root.FullName, "src/backend/BHome.Api/Integrations/Contracts/TemplateEngine/OwnerSamples", type.ToLowerInvariant() + "-owner.docx")), word);
        }
        Assert.Equal(HttpStatusCode.Forbidden, (await staff.GetAsync($"{api}/versions/{version.Id}/recognition")).StatusCode);
        // A different unsupported event date remains an error; warning acceptance is not a bypass.
        using var bad = new MultipartFormDataContent(); bad.Add(new StringContent("Mẫu thiếu nguồn ngày thực tế"), "name");
        using var changed = new MemoryStream(); changed.Write(source);
        using (var zip = new System.IO.Compression.ZipArchive(changed, System.IO.Compression.ZipArchiveMode.Update, true))
        {
            var entry = zip.GetEntry("word/document.xml")!;
            string xml; using (var xmlReader = new StreamReader(entry.Open())) xml = await xmlReader.ReadToEndAsync();
            xml = xml.Replace("ngày thanh toán", "ngày thực tế thanh toán", StringComparison.Ordinal);
            using var target = entry.Open(); target.SetLength(0); using var writer = new StreamWriter(target); await writer.WriteAsync(xml);
        }
        bad.Add(new ByteArrayContent(changed.ToArray()), "file", "actual-date.docx");
        var invalid = Assert.Single((await Read<ManagedContractTemplateView>(await owner.PostAsync(api + "/Main", bad))).Versions);
        Assert.Equal("Draft", invalid.Status); Assert.Contains(invalid.Validation, issue => issue.Blocking);
        Assert.Equal(HttpStatusCode.Conflict, (await owner.PostAsync($"{api}/versions/{invalid.Id}/preview", null)).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await owner.PostAsJsonAsync($"{api}/versions/{invalid.Id}/confirm", new TemplateConfirmation(invalid.Sha256, preview.PreviewHash, true, true))).StatusCode);
        Assert.Equal(version.Sha256, (await owner.GetFromJsonAsync<ContractTemplateVersionView[]>($"{api}/{library.Id}/versions"))!.Single(v => v.Id == version.Id).Sha256);
        await using var bridge = new LoopbackBrowserApiBridge(host.CreateClient(), apiPort);
        var output = Path.Combine(root.FullName, ".tools/template-repair/browser"); Directory.CreateDirectory(output);
        var configFile = Path.Combine(output, "fixture.json");
        await File.WriteAllTextAsync(configFile, System.Text.Json.JsonSerializer.Serialize(new
        {
            root = root.FullName,
            output,
            api = $"http://127.0.0.1:{apiPort}",
            web = $"http://127.0.0.1:{webPort}",
            email = workspace.Owner.Email,
            password = Password
        }));
        var start = new System.Diagnostics.ProcessStartInfo("node") { WorkingDirectory = root.FullName, UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true };
        start.ArgumentList.Add(Path.Combine(root.FullName, "scripts/Test-ContractTemplateRepairBrowser.mjs")); start.ArgumentList.Add(configFile);
        using var process = System.Diagnostics.Process.Start(start)!;
        var stdout = process.StandardOutput.ReadToEndAsync(); var stderr = process.StandardError.ReadToEndAsync();
        using var timeout = new CancellationTokenSource(TimeSpan.FromMinutes(5));
        try { await process.WaitForExitAsync(timeout.Token); } finally { if (!process.HasExited) process.Kill(true); }
        var browserError = await stderr;
        await File.WriteAllTextAsync(Path.Combine(output, "browser.log"), await stdout + "\n" + browserError);
        Assert.True(process.ExitCode == 0, "Browser verification failed; inspect .tools/template-repair/browser/browser.log.\n" + browserError);
    }
    private sealed class TableRepairFiles : IObjectStorage
    {
        private readonly Dictionary<string, byte[]> data = [];
        public async Task PutAsync(string key, Stream stream, long length, string type, CancellationToken token)
        {
            using var bytes = new MemoryStream();
            await stream.CopyToAsync(bytes, token);
            data[key] = bytes.ToArray();
        }
        public Task CopyToAsync(string key, Stream destination, CancellationToken token) => destination.WriteAsync(data[key], token).AsTask();
        public Task DeleteAsync(string key, CancellationToken token)
        {
            data.Remove(key);
            return Task.CompletedTask;
        }
    }
}
