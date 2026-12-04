using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using BHome.Application.Contracts;
using BHome.Infrastructure.Contracts;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Configuration;
using BHome.Infrastructure.Persistence.Compact24;

namespace BHome.IntegrationTests.Compact24;

public sealed partial class Compact24OwnerSetupTests
{
    [CompactPostgresFact]
    public async Task OrdinaryWordUploadAndNewVersionUseRecognizedDocument()
    {
        await using var isolated = new Compact24Fixture();
        await isolated.InitializeAsync();
        await new Compact24OwnerSetupTests(isolated).OrdinaryWordUploadAndNewVersionUseRecognizedDocumentCore();
    }

    private async Task OrdinaryWordUploadAndNewVersionUseRecognizedDocumentCore()
    {
        await using (var connection = new Npgsql.NpgsqlConnection(fixture.Connection))
        {
            await connection.OpenAsync();
            using var stream = typeof(Compact24DbContext).Assembly.GetManifestResourceStream("BHome.Compact24.ContractTemplateManagement.sql")!;
            using var reader = new StreamReader(stream);
            await using var command = new Npgsql.NpgsqlCommand(await reader.ReadToEndAsync(), connection);
            await command.ExecuteNonQueryAsync();
        }
        var a = await Seed();
        var files = new FaultFiles();
        using var host = Host().WithWebHostBuilder(builder => builder.ConfigureServices(services =>
            services.AddSingleton<BHome.Application.Storage.IObjectStorage>(files)));
        using var owner = await Client(a.Owner, host);
        const string api = "/api/v1/contract-templates";
        foreach (var suffix in new[] { "", "/file", "/preview" })
            Assert.Equal(HttpStatusCode.BadRequest, (await owner.GetAsync($"{api}/defaults/Unknown{suffix}")).StatusCode);
        foreach (var type in new[] { "Main", "Holding" })
        {
            var source = await owner.GetByteArrayAsync($"{api}/defaults/{type}/file");
            using var output = new MemoryStream(); output.Write(source);
            using (var zip = new System.IO.Compression.ZipArchive(output, System.IO.Compression.ZipArchiveMode.Update, true))
            {
                var entry = zip.GetEntry("word/document.xml")!;
                System.Xml.Linq.XDocument xml;
                using (var stream = entry.Open()) xml = System.Xml.Linq.XDocument.Load(stream);
                System.Xml.Linq.XNamespace w = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
                var paragraph = xml.Descendants(w + "p").First(p => string.Concat(p.Descendants(w + "t").Select(t => t.Value)).Contains("{{Contract.MonthlyRent}}"));
                paragraph.ReplaceNodes(new System.Xml.Linq.XElement(w + "r", new System.Xml.Linq.XElement(w + "t", "Giá thuê: ________")));
                using var destination = entry.Open(); destination.SetLength(0); xml.Save(destination);
            }
            async Task<HttpResponseMessage> Upload(string path)
            {
                using var form = new MultipartFormDataContent();
                form.Add(new StringContent("Synthetic ordinary Word"), "name");
                form.Add(new ByteArrayContent(output.ToArray()), "file", "ordinary.docx");
                return await owner.PostAsync(path, form);
            }
            var library = await Read<ManagedContractTemplateView>(await Upload($"{api}/{type}"));
            var first = Assert.Single(library.Versions);
            Assert.True(first.Status == "Validated", string.Join(",", first.Validation.Select(x => x.Code + "/" + x.Placeholder))); Assert.Empty(first.Validation);
            var normalized = await owner.GetByteArrayAsync($"{api}/versions/{first.Id}/file");
            Assert.Equal(output.ToArray(), await owner.GetByteArrayAsync($"{api}/versions/{first.Id}/original"));
            var report = await owner.GetFromJsonAsync<TemplateRecognitionItem[]>($"{api}/versions/{first.Id}/recognition");
            Assert.Contains(report!, item => item.State == "Detected" && item.Name == "Giá thuê");
            Assert.Equal(Convert.ToHexString(SHA256.HashData(normalized)), first.Sha256);
            Assert.False(normalized.SequenceEqual(output.ToArray()));
            var next = await Read<ContractTemplateVersionView>(await Upload($"{api}/{library.Id}/versions"));
            Assert.Equal("Validated", next.Status); Assert.Equal(2, next.VersionNumber);
            Assert.False((await owner.PostAsJsonAsync($"{api}/versions/{first.Id}/confirm", new TemplateConfirmation(first.Sha256, "BAD", true, true))).IsSuccessStatusCode);
        }
    }

    [CompactPostgresFact]
    public async Task ContextualUploadSeparatesRoomPolicyRecognitionAndPermissions()
    {
        await using var isolated = new Compact24Fixture();
        await isolated.InitializeAsync();
        await new Compact24OwnerSetupTests(isolated).ContextualUploadSeparatesRoomPolicyRecognitionAndPermissionsCore();
    }

    private async Task ContextualUploadSeparatesRoomPolicyRecognitionAndPermissionsCore()
    {
        await using (var connection = new Npgsql.NpgsqlConnection(fixture.Connection))
        {
            await connection.OpenAsync();
            using var stream = typeof(Compact24DbContext).Assembly.GetManifestResourceStream("BHome.Compact24.ContractTemplateManagement.sql")!;
            using var reader = new StreamReader(stream);
            await using var command = new Npgsql.NpgsqlCommand(await reader.ReadToEndAsync(), connection); await command.ExecuteNonQueryAsync();
        }
        var a = await Seed(); var b = await Seed(); var files = new FaultFiles();
        using var host = Host().WithWebHostBuilder(builder => builder.ConfigureServices(services => services.AddSingleton<BHome.Application.Storage.IObjectStorage>(files)));
        using var owner = await Client(a.Owner, host); using var other = await Client(b.Owner, host); using var staff = await Client(a.Staff, host);
        const string api = "/api/v1/contract-templates";
        foreach (var hasRoom in new[] { false, true })
        {
            var source = BHome.TestFixtures.RecognitionCorpus.Fixture(room: hasRoom);
            using var form = new MultipartFormDataContent(); form.Add(new StringContent("Synthetic ordinary agreement"), "name"); form.Add(new ByteArrayContent(source), "file", "ordinary.docx");
            var library = await Read<ManagedContractTemplateView>(await owner.PostAsync(api + "/Main", form));
            var version = Assert.Single(library.Versions);
            Assert.Equal(hasRoom ? "Validated" : "Draft", version.Status);
            var report = await owner.GetFromJsonAsync<TemplateRecognitionItem[]>($"{api}/versions/{version.Id}/recognition");
            Assert.Contains(report!, item => item.State == "StaticContent");
            Assert.Equal(!hasRoom, report!.Any(item => item.Blocking));
            Assert.Equal(source, await owner.GetByteArrayAsync($"{api}/versions/{version.Id}/original"));
            Assert.Equal(HttpStatusCode.Forbidden, (await staff.GetAsync($"{api}/versions/{version.Id}/recognition")).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await staff.GetAsync($"{api}/versions/{version.Id}/original")).StatusCode);
            Assert.False((await owner.PostAsJsonAsync($"{api}/versions/{version.Id}/confirm", new TemplateConfirmation(version.Sha256, "BAD", true, true))).IsSuccessStatusCode);
        }
    }

    [CompactPostgresFact]
    public async Task TemplateManagementHttpPreviewVersionsAssignmentsAndConflicts()
    {
        await using var isolated = new Compact24Fixture();
        await isolated.InitializeAsync();
        await new Compact24OwnerSetupTests(isolated).TemplateManagementHttpPreviewVersionsAssignmentsAndConflictsCore();
    }

    private async Task TemplateManagementHttpPreviewVersionsAssignmentsAndConflictsCore()
    {
        await using (var scope = fixture.Factory!.Services.CreateAsyncScope())
        { using var stream = typeof(Compact24DbContext).Assembly.GetManifestResourceStream("BHome.Compact24.ContractTemplateManagement.sql")!; using var reader = new StreamReader(stream); await using var connection = new Npgsql.NpgsqlConnection(fixture.Connection); await connection.OpenAsync(); await using var command = new Npgsql.NpgsqlCommand(await reader.ReadToEndAsync(), connection); await command.ExecuteNonQueryAsync(); }
        var a = await Seed(); var b = await Seed(); var c = await Seed();
        var files = new FaultFiles();
        using var host = Host().WithWebHostBuilder(builder => builder.ConfigureServices(services => { services.AddSingleton<BHome.Application.Storage.IObjectStorage>(files); services.AddSingleton<Microsoft.Extensions.Logging.ILogger<ContractTemplateManagementService>>(files); }).ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(new Dictionary<string, string?> { ["MainDraft:LibreOfficeContainerImage"] = "bhome/contract-converter:local" })));
        using var owner = await Client(a.Owner, host); using var staff = await Client(a.Staff, host); using var tenant = await Client(a.Tenant, host);
        const string api = "/api/v1/contract-templates";
        var runtime = await owner.GetFromJsonAsync<System.Text.Json.JsonElement>(api + "/runtime-status");
        Assert.False(runtime.GetProperty("mainEnabled").GetBoolean());
        Assert.False(runtime.GetProperty("holdingEnabled").GetBoolean());
        Assert.Equal(HttpStatusCode.Forbidden, (await staff.GetAsync(api + "/runtime-status")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await tenant.GetAsync(api + "/runtime-status")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await staff.GetAsync(api)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await tenant.GetAsync(api)).StatusCode);
        foreach (var type in new[] { "Main", "Holding" })
        {
            Assert.NotEmpty((await owner.GetFromJsonAsync<TemplatePlaceholderView[]>($"{api}/catalog/{type}"))!);
            var bytes = await owner.GetByteArrayAsync($"{api}/defaults/{type}/file");
            async Task<HttpResponseMessage> Upload(string path, byte[] content)
            {
                using var form = new MultipartFormDataContent(); form.Add(new StringContent("Synthetic API template"), "name"); form.Add(new ByteArrayContent(content), "file", "template.docx");
                return await owner.PostAsync(path, form);
            }
            Assert.Equal("Draft", Assert.Single((await Read<ManagedContractTemplateView>(await Upload($"{api}/{type}", [0, 1, 2]))).Versions).Status);
            var required = (await owner.GetFromJsonAsync<TemplatePlaceholderView[]>($"{api}/catalog/{type}"))!.First(x => x.RequiredInTemplate && x.Type != "Signature").Key;
            using var modified = new MemoryStream(); modified.Write(bytes);
            using (var zip = new System.IO.Compression.ZipArchive(modified, System.IO.Compression.ZipArchiveMode.Update, true))
                foreach (var entry in zip.Entries.Where(e => e.FullName.EndsWith(".xml")).ToArray()) { string xml; using (var reader = new StreamReader(entry.Open())) xml = await reader.ReadToEndAsync(); xml = xml.Replace(required, "Removed.Required.Field"); using var writer = new StreamWriter(entry.Open()); await writer.WriteAsync(xml); }
            var invalid = Assert.Single((await Read<ManagedContractTemplateView>(await Upload($"{api}/{type}", modified.ToArray()))).Versions);
            Assert.Equal("Draft", invalid.Status); Assert.Contains(invalid.Validation, x => x.Code == "placeholder_unsupported");
            Assert.False((await owner.PostAsJsonAsync($"{api}/versions/{invalid.Id}/confirm", new TemplateConfirmation(invalid.Sha256, "BAD", true, true))).IsSuccessStatusCode);
            Assert.False((await owner.PutAsJsonAsync($"{api}/locations/{a.Location}/{type}", new TemplateAssignmentInput(invalid.Id, 0))).IsSuccessStatusCode);
            var library = await Read<ManagedContractTemplateView>(await Upload($"{api}/{type}", bytes));
            var v1 = Assert.Single(library.Versions); Assert.Equal("Validated", v1.Status);
            Assert.True((await owner.GetAsync($"{api}/versions/{v1.Id}/validation")).IsSuccessStatusCode);
            async Task Confirm(ContractTemplateVersionView v, bool negative)
            {
                var preview = await Read<TemplatePreviewView>(await owner.PostAsync($"{api}/versions/{v.Id}/preview", null));
                var input = new TemplateConfirmation(preview.TemplateHash, preview.PreviewHash, true, true);
                if (negative) Assert.False((await owner.PostAsJsonAsync($"{api}/versions/{v.Id}/confirm", input)).IsSuccessStatusCode);
                var pdf = await owner.GetByteArrayAsync($"{api}/versions/{v.Id}/preview");
                Assert.Equal(preview.PreviewHash, Convert.ToHexString(SHA256.HashData(pdf)));
                var root = Environment.GetEnvironmentVariable("BHOME_CONTRACT_QA_DIR");
                if (!string.IsNullOrWhiteSpace(root))
                {
                    Directory.CreateDirectory(root);
                    await File.WriteAllBytesAsync(Path.Combine(root, $"{type}-v{v.VersionNumber}.pdf"), pdf);
                }
                if (negative) Assert.False((await owner.PostAsJsonAsync($"{api}/versions/{v.Id}/confirm", input with { TemplateHash = "BAD" })).IsSuccessStatusCode);
                Assert.False((await owner.PostAsJsonAsync($"{api}/versions/{v.Id}/confirm", input with { PreviewHash = new string('0', 64) })).IsSuccessStatusCode);
                Assert.DoesNotContain((await owner.GetFromJsonAsync<ContractTemplateVersionView[]>($"{api}/{v.TemplateId}/versions"))!, x => x.Id == v.Id && x.Status == "Confirmed");
                await Read<ContractTemplateVersionView>(await owner.PostAsJsonAsync($"{api}/versions/{v.Id}/confirm", input));
            }
            Assert.False((await owner.PutAsJsonAsync($"{api}/locations/{a.Location}/{type}", new TemplateAssignmentInput(v1.Id, 0))).IsSuccessStatusCode);
            files.FailPdfWrites = true; Assert.False((await owner.PostAsync($"{api}/versions/{v1.Id}/preview", null)).IsSuccessStatusCode); files.FailPdfWrites = false;
            await Confirm(v1, true);
            Assert.False((await owner.PutAsJsonAsync($"{api}/locations/{a.Location}/{(type == "Main" ? "Holding" : "Main")}", new TemplateAssignmentInput(v1.Id, 0))).IsSuccessStatusCode);
            foreach (var loc in new[] { a.Location, b.Location }) await Read<TemplateAssignmentView>(await owner.PutAsJsonAsync($"{api}/locations/{loc}/{type}", new TemplateAssignmentInput(v1.Id, 0)));
            foreach (var loc in new[] { a.Location, b.Location }) Assert.Equal(v1.Id, (await owner.GetFromJsonAsync<TemplateResolveView>($"{api}/locations/{loc}/{type}/resolve"))!.TemplateVersionId);
            Assert.True((await owner.GetFromJsonAsync<TemplateResolveView>($"{api}/locations/{c.Location}/{type}/resolve"))!.IsDefault);
            Assert.False((await owner.PostAsync($"{api}/versions/{v1.Id}/archive", null)).IsSuccessStatusCode);
            var v2 = await Read<ContractTemplateVersionView>(await Upload($"{api}/{library.Id}/versions", bytes)); await Confirm(v2, false);
            var requests = await Task.WhenAll(Enumerable.Range(0, 2).Select(_ => owner.PutAsJsonAsync($"{api}/locations/{a.Location}/{type}", new TemplateAssignmentInput(v2.Id, 1))));
            Assert.Single(requests, r => r.IsSuccessStatusCode); Assert.Single(requests, r => r.StatusCode == HttpStatusCode.Conflict);
            Assert.Equal(v1.Id, (await owner.GetFromJsonAsync<TemplateResolveView>($"{api}/locations/{b.Location}/{type}/resolve"))!.TemplateVersionId);
            Assert.False((await owner.PutAsJsonAsync($"{api}/locations/{a.Location}/{type}", new TemplateAssignmentInput(v1.Id, 1))).IsSuccessStatusCode);
            Assert.Equal(bytes, await owner.GetByteArrayAsync($"{api}/versions/{v1.Id}/file"));
            Assert.True((await Read<TemplateAssignmentView>(await owner.DeleteAsync($"{api}/locations/{a.Location}/{type}?expectedRevision=2"))).IsDefault); await using var connection = new Npgsql.NpgsqlConnection(fixture.Connection); await connection.OpenAsync();
            await using var keyCommand = new Npgsql.NpgsqlCommand("SELECT storage_key FROM bhome_templates.versions WHERE id=@id", connection); keyCommand.Parameters.AddWithValue("id", v1.Id); var key = (string)(await keyCommand.ExecuteScalarAsync())!;
            files.Corrupt(key);
            Assert.False((await owner.GetAsync($"{api}/locations/{b.Location}/{type}/resolve")).IsSuccessStatusCode);
            await files.DeleteAsync(key, default);
            Assert.False((await owner.GetAsync($"{api}/locations/{b.Location}/{type}/resolve")).IsSuccessStatusCode);
            await using var inject = new Npgsql.NpgsqlCommand("CREATE OR REPLACE FUNCTION bhome_templates.test_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic persistence fault'; END $$; CREATE TRIGGER test_fail BEFORE INSERT ON bhome_templates.versions FOR EACH ROW EXECUTE FUNCTION bhome_templates.test_fail()", connection); await inject.ExecuteNonQueryAsync();
            try
            {
                var count = files.Count;
                Assert.False((await Upload($"{api}/{library.Id}/versions", bytes)).IsSuccessStatusCode); Assert.Equal(count, files.Count);
                files.FailDelete = true;
                Assert.False((await Upload($"{api}/{library.Id}/versions", bytes)).IsSuccessStatusCode); Assert.Equal(count + 2, files.Count);
                Assert.Contains(files.Logs, x => x.Contains("compensation failed") && !x.Contains("synthetic persistence fault"));
                Assert.Equal(2, (await owner.GetFromJsonAsync<ContractTemplateVersionView[]>($"{api}/{library.Id}/versions"))!.Length);
            }
            finally { files.FailDelete = false; await using var cleanup = new Npgsql.NpgsqlCommand("DROP TRIGGER test_fail ON bhome_templates.versions; DROP FUNCTION bhome_templates.test_fail()", connection); await cleanup.ExecuteNonQueryAsync(); }

        }
    }
    private sealed class FaultFiles : BHome.Application.Storage.IObjectStorage, Microsoft.Extensions.Logging.ILogger<ContractTemplateManagementService>
    {
        private readonly Dictionary<string, byte[]> data = [];
        public int Count => data.Count; public bool FailPdfWrites; public bool FailDelete; public List<string> Logs = [];
        public void Corrupt(string key) => data[key] = [0, 1, 2];
        public async Task PutAsync(string key, Stream stream, long length, string type, CancellationToken token) { if (FailPdfWrites && type == "application/pdf") throw new IOException("synthetic"); using var bytes = new MemoryStream(); await stream.CopyToAsync(bytes, token); data[key] = bytes.ToArray(); }
        public Task CopyToAsync(string key, Stream destination, CancellationToken token) => destination.WriteAsync(data[key], token).AsTask();
        public Task DeleteAsync(string key, CancellationToken token) { if (FailDelete) throw new IOException("synthetic"); data.Remove(key); return Task.CompletedTask; }
        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
        public bool IsEnabled(Microsoft.Extensions.Logging.LogLevel level) => true;
        public void Log<TState>(Microsoft.Extensions.Logging.LogLevel level, Microsoft.Extensions.Logging.EventId id, TState state, Exception? error, Func<TState, Exception?, string> formatter) => Logs.Add(formatter(state, error));
    }
}
