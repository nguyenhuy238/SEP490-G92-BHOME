using System.IO.Compression;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text.Json;
using BHome.Application.Contracts;
using BHome.Application.Storage;
using BHome.Domain.TenantContracts;
using BHome.Infrastructure.Contracts;
using BHome.Infrastructure.Contracts.TemplateEngine;
using BHome.Infrastructure.Persistence.Compact24;
using BHome.Infrastructure.Storage;
using DotNet.Testcontainers.Builders;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using Microsoft.EntityFrameworkCore;
using Minio;
using Minio.DataModel.Args;
using iText.Kernel.Pdf;
using iText.Kernel.Pdf.Canvas.Parser;

namespace BHome.IntegrationTests.Compact24;

public sealed partial class Compact24OwnerSetupTests
{
    [CompactPostgresFact]
    public async Task FinalAcceptanceOriginalThirtyUseRealApiStorageAndPdf()
    {
        var root = new DirectoryInfo(AppContext.BaseDirectory);
        while (root is not null && !File.Exists(Path.Combine(root.FullName, "AGENTS.md"))) root = root.Parent;
        Assert.NotNull(root);
        await using var isolated = new Compact24Fixture(); await isolated.InitializeAsync();
        await new Compact24OwnerSetupTests(isolated).FinalAcceptanceCorpusCore(root.FullName);
    }
    [CompactPostgresFact]
    public async Task FinalAcceptanceSemanticControlAndOwnerRepair()
    {
        var root = new DirectoryInfo(AppContext.BaseDirectory);
        while (root is not null && !File.Exists(Path.Combine(root.FullName, "AGENTS.md"))) root = root.Parent;
        Assert.NotNull(root);
        await using var isolated = new Compact24Fixture(); await isolated.InitializeAsync();
        await new Compact24OwnerSetupTests(isolated).FinalAcceptanceCorpusCore(root.FullName, true);
    }
    [CompactPostgresFact]
    public async Task FinalAcceptanceStaticPreviewAndRuntimeGates()
    {
        var root = new DirectoryInfo(AppContext.BaseDirectory);
        while (root is not null && !File.Exists(Path.Combine(root.FullName, "AGENTS.md"))) root = root.Parent;
        Assert.NotNull(root);
        await using var isolated = new Compact24Fixture(); await isolated.InitializeAsync();
        await new Compact24OwnerSetupTests(isolated).FinalAcceptanceCorpusCore(root.FullName, financialOnly: true);
    }
    private async Task FinalAcceptanceCorpusCore(string root, bool supplement = false, bool financialOnly = false)
    {
        var output = Path.Combine(root, financialOnly ? "docs/contract-template-final-acceptance/evidence/financial-checks" : supplement ? "docs/contract-template-final-acceptance/evidence/followup-retry" : "docs/contract-template-final-acceptance/evidence/pipeline");
        if (Environment.GetEnvironmentVariable("BHOME_FINAL_ACCEPTANCE_OUTPUT") is { Length: > 0 } redirected)
            output = Path.Combine(redirected, financialOnly ? "financial-checks" : supplement ? "followup-retry" : "pipeline");
        Directory.CreateDirectory(output);
        var json = new JsonSerializerOptions { WriteIndented = true };
        var workspace = await Seed();
        await using (var connection = new Npgsql.NpgsqlConnection(fixture.Connection))
        {
            await connection.OpenAsync();
            using var stream = typeof(Compact24DbContext).Assembly.GetManifestResourceStream("BHome.Compact24.ContractTemplateManagement.sql")!;
            using var reader = new StreamReader(stream);
            await using var command = new Npgsql.NpgsqlCommand(await reader.ReadToEndAsync(), connection);
            await command.ExecuteNonQueryAsync();
        }
        var secret = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32));
        await using var minio = new ContainerBuilder("bhome/minio-local:2025-10-15")
            .WithEnvironment("MINIO_ROOT_USER", "synthetic-phase1").WithEnvironment("MINIO_ROOT_PASSWORD", secret)
            .WithCommand("server", "/data").WithPortBinding(9000, true)
            .WithWaitStrategy(Wait.ForUnixContainer().UntilHttpRequestIsSucceeded(r => r.ForPort(9000).ForPath("/minio/health/live"))).Build();
        await minio.StartAsync();
        var endpoint = $"{minio.Hostname}:{minio.GetMappedPublicPort(9000)}";
        using var storageClient = new MinioClient().WithEndpoint(endpoint).WithCredentials("synthetic-phase1", secret).Build();
        await storageClient.MakeBucketAsync(new MakeBucketArgs().WithBucket("phase1-private"));
        var port = LoopbackBrowserApiBridge.AvailablePort(); var webPort = LoopbackBrowserApiBridge.AvailablePort();
        using var host = fixture.Factory!.WithWebHostBuilder(b =>
        {
            b.ConfigureAppConfiguration((_, c) => c.AddInMemoryCollection(new Dictionary<string, string?> { ["MainDraft:LibreOfficeContainerImage"] = "bhome/contract-converter:local", ["Cors:AllowedOrigins:0"] = $"http://127.0.0.1:{webPort}", ["AuthWeb:AllowedOrigins:0"] = $"http://127.0.0.1:{webPort}" }));
            b.ConfigureServices(s => s.AddSingleton<IObjectStorage>(new MinioObjectStorage(Options.Create(new ObjectStorageOptions
            {
                Endpoint = endpoint,
                AccessKey = "synthetic-phase1",
                SecretKey = secret,
                Bucket = "phase1-private",
                UseSsl = false
            }), Microsoft.Extensions.Logging.Abstractions.NullLogger<MinioObjectStorage>.Instance)));
        });
        using var owner = await Client(workspace.Owner, host);

        var manifest = JsonDocument.Parse(await File.ReadAllTextAsync(Path.Combine(root, "docs/contract-template-final-acceptance/evidence/original-manifest.json"))).RootElement;
        var sources = manifest.EnumerateArray().Select(c => (Id: c.GetProperty("id").GetString()!, Name: c.GetProperty("file").GetString()!, Kind: Enum.Parse<ContractKind>(c.GetProperty("kind").GetString()!), Expected: c.GetProperty("baselineSha256").GetString()!, Path: Path.Combine(root, "tests/fixtures/contract-template-phase1/originals", c.GetProperty("file").GetString()!))).ToList();
        if (supplement) sources = sources.Where(s => s.Id == "01").ToList();
        foreach (var kind in new[] { ContractKind.Main, ContractKind.Holding })
        {
            var name = kind == ContractKind.Main ? "main-standard-v1.docx" : "holding-standard-v1.docx";
            var path = Path.Combine(root, "src/backend/BHome.Api/Integrations/Contracts/TemplateEngine/Templates", name);
            sources.Add(("CONTROL-" + kind, name, kind, Convert.ToHexString(SHA256.HashData(await File.ReadAllBytesAsync(path))), path));
        }
        if (supplement)
        {
            var path = Path.Combine(root, ".tools/task4/semantic-negative.docx"); Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            using var buffer = new MemoryStream(); buffer.Write(await File.ReadAllBytesAsync(sources.Single(s => s.Id == "CONTROL-Holding").Path));
            using (var zip = new ZipArchive(buffer, ZipArchiveMode.Update, true))
            {
                var entry = zip.GetEntry("word/document.xml")!; var xml = DocxTemplateValidator.Read(entry); var w = DocxTemplateValidator.W;
                xml.Root!.Element(w + "body")!.AddFirst(new System.Xml.Linq.XElement(w + "p", new System.Xml.Linq.XElement(w + "r", new System.Xml.Linq.XElement(w + "t", "Nơi cấp CCCD người thuê: {{Tenant.CitizenNumber}}"))));
                using var stream = entry.Open(); stream.SetLength(0); xml.Save(stream);
            }
            if (Environment.GetEnvironmentVariable("BHOME_FINAL_ACCEPTANCE_OUTPUT") is not null)
                path = Path.Combine(root, "docs/contract-template-final-acceptance/evidence/negative-semantic-source.docx");
            else await File.WriteAllBytesAsync(path, buffer.ToArray());
            sources.Add(("NEGATIVE-HOLDING-SEMANTIC", "semantic-negative.docx", ContractKind.Holding, Convert.ToHexString(SHA256.HashData(await File.ReadAllBytesAsync(path))), path));
        }
        if (financialOnly)
        {
            var mainSource = sources.Single(s => s.Id == "CONTROL-Main").Path; sources.Clear();
            foreach (var id in new[] { "STATIC-MATCH", "STATIC-RENT-CONFLICT", "STATIC-DEPOSIT-CONFLICT" })
            {
                using var buffer = new MemoryStream(); buffer.Write(await File.ReadAllBytesAsync(mainSource));
                using (var zip = new ZipArchive(buffer, ZipArchiveMode.Update, true))
                {
                    var entry = zip.GetEntry("word/document.xml")!; var xml = DocxTemplateValidator.Read(entry); var w = DocxTemplateValidator.W;
                    var key = id == "STATIC-DEPOSIT-CONFLICT" ? "Contract.SecurityDeposit" : "Contract.MonthlyRent";
                    var paragraph = xml.Descendants(w + "p").Single(p => DocxTemplateValidator.Text(p).Contains("{{" + key + "}}", StringComparison.Ordinal));
                    paragraph.ReplaceNodes(new System.Xml.Linq.XElement(w + "r", new System.Xml.Linq.XElement(w + "t", id == "STATIC-DEPOSIT-CONFLICT" ? "Tiền đặt cọc: 9.900.000 đồng" : "Giá thuê: 9.900.000 đồng/tháng")));
                    using var stream = entry.Open(); stream.SetLength(0); xml.Save(stream);
                }
                var path = Path.Combine(root, ".tools/task4/" + id + ".docx"); Directory.CreateDirectory(Path.GetDirectoryName(path)!); await File.WriteAllBytesAsync(path, buffer.ToArray());
                sources.Add((id, id + ".docx", ContractKind.Main, Convert.ToHexString(SHA256.HashData(buffer.ToArray())), path));
            }
        }
        foreach (var source in sources)
        {
            var directory = Path.Combine(output, source.Id); Directory.CreateDirectory(directory);
            var bytes = await File.ReadAllBytesAsync(source.Path);
            Assert.Equal(source.Expected.ToUpperInvariant(), Convert.ToHexString(SHA256.HashData(bytes)));
            var analysis = new DocxTemplateRecognitionEngine().Analyze(bytes, source.Kind);
            await File.WriteAllTextAsync(Path.Combine(directory, "recognition.json"), JsonSerializer.Serialize(analysis, json));
            using var form = new MultipartFormDataContent(); form.Add(new StringContent("Task4 synthetic " + source.Id), "name"); form.Add(new ByteArrayContent(bytes), "file", source.Name);
            using var uploaded = await owner.PostAsync("/api/v1/contract-templates/" + source.Kind, form);
            var uploadText = await uploaded.Content.ReadAsStringAsync(); await File.WriteAllTextAsync(Path.Combine(directory, "upload.json"), uploadText);
            int? previewHttp = null, viewHttp = null, confirmHttp = null, assignmentHttp = null;
            string runtime = "BLOCKED", error = "", previewError = ""; object? checklistData = null; Guid? versionId = null;
            if (uploaded.IsSuccessStatusCode)
            {
                var library = JsonSerializer.Deserialize<ManagedContractTemplateView>(uploadText, new JsonSerializerOptions(JsonSerializerDefaults.Web))!;
                var version = Assert.Single(library.Versions); versionId = version.Id;
                var checklistResponse = await owner.GetAsync($"/api/v1/contract-templates/versions/{version.Id}/checklist");
                var checklistText = await checklistResponse.Content.ReadAsStringAsync(); await File.WriteAllTextAsync(Path.Combine(directory, "checklist.json"), checklistText);
                var checklist = JsonSerializer.Deserialize<TemplateChecklist>(checklistText, new JsonSerializerOptions(JsonSerializerDefaults.Web))!; checklistData = checklist;
                var original = await owner.GetByteArrayAsync($"/api/v1/contract-templates/versions/{version.Id}/original"); Assert.Equal(bytes, original);
                if (checklist.CanPreview)
                {
                    using var preview = await owner.PostAsync($"/api/v1/contract-templates/versions/{version.Id}/preview", null); previewHttp = (int)preview.StatusCode;
                    previewError = await preview.Content.ReadAsStringAsync();
                    await File.WriteAllTextAsync(Path.Combine(directory, "preview-response.json"), previewError);
                    if (preview.IsSuccessStatusCode)
                    {
                        var hashes = (await preview.Content.ReadFromJsonAsync<TemplatePreviewView>())!;
                        var viewed = await owner.GetAsync($"/api/v1/contract-templates/versions/{version.Id}/preview"); viewHttp = (int)viewed.StatusCode;
                        await File.WriteAllBytesAsync(Path.Combine(directory, "preview.pdf"), await viewed.Content.ReadAsByteArrayAsync());
                        var confirmed = await owner.PostAsJsonAsync($"/api/v1/contract-templates/versions/{version.Id}/confirm", new TemplateConfirmation(hashes.TemplateHash, hashes.PreviewHash, true, true, version.Validation.Any(issue => issue.Severity == "Warning"))); confirmHttp = (int)confirmed.StatusCode;
                        await File.WriteAllTextAsync(Path.Combine(directory, "confirm-response.json"), await confirmed.Content.ReadAsStringAsync());
                        if (confirmed.IsSuccessStatusCode)
                        {
                            var assignment = (await owner.GetFromJsonAsync<TemplateAssignmentView>($"/api/v1/contract-templates/locations/{workspace.Location}/{source.Kind}"))!;
                            var assigned = await owner.PutAsJsonAsync($"/api/v1/contract-templates/locations/{workspace.Location}/{source.Kind}", new TemplateAssignmentInput(version.Id, assignment.Revision)); assignmentHttp = (int)assigned.StatusCode;
                            if (assigned.IsSuccessStatusCode)
                            {
                                try
                                {
                                    var normalized = await owner.GetByteArrayAsync($"/api/v1/contract-templates/versions/{version.Id}/file");
                                    var values = Phase1Values(source.Kind);
                                    if (source.Id == "STATIC-MATCH") values["Contract.MonthlyRent"] = 9900000m;
                                    await File.WriteAllTextAsync(Path.Combine(directory, "runtime-input.json"), JsonSerializer.Serialize(values, json));
                                    var processed = new DocxPlaceholderProcessor().Process(normalized, source.Kind, values);
                                    var pdf = await ContractTemplatePdfProof.RenderAsync(new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> { ["MainDraft:LibreOfficeContainerImage"] = "bhome/contract-converter:local" }).Build(), processed, default);
                                    await File.WriteAllBytesAsync(Path.Combine(directory, "runtime.docx"), processed.Bytes); await File.WriteAllBytesAsync(Path.Combine(directory, "runtime.pdf"), pdf);
                                    using var document = new PdfDocument(new PdfReader(new MemoryStream(pdf)));
                                    var text = string.Join('\n', Enumerable.Range(1, document.GetNumberOfPages()).Select(p => PdfTextExtractor.GetTextFromPage(document.GetPage(p))));
                                    await File.WriteAllTextAsync(Path.Combine(directory, "runtime-pdf-text.txt"), text);
                                    var checks = new[] { "Owner.FullName", "Tenant.FullName", "Owner.CitizenNumber", "Tenant.CitizenNumber" }.ToDictionary(k => k, k => text.Contains(values[k]!.ToString()!, StringComparison.Ordinal));
                                    await File.WriteAllTextAsync(Path.Combine(directory, "runtime-comparison.json"), JsonSerializer.Serialize(new { checks, scope = "Typed predeclared data after confirmed assignment; full database lifecycle measured separately" }, json));
                                    runtime = checks.Values.All(v => v) ? "PASS" : "FAIL_DATA_COMPARISON";
                                }
                                catch (Exception e) { runtime = "FAIL"; error = e is TemplateEngineException te ? JsonSerializer.Serialize(te.Errors) : e.GetType().Name; }
                            }
                        }
                    }
                }
            }
            await File.WriteAllTextAsync(Path.Combine(directory, "execution.json"), JsonSerializer.Serialize(new { source.Id, source.Name, kind = source.Kind.ToString(), sha256 = source.Expected, uploadHttp = (int)uploaded.StatusCode, versionId, previewHttp, viewHttp, confirmHttp, assignmentHttp, runtime, error, previewError, checklistData, sourceUnchanged = source.Expected.Equals(Convert.ToHexString(SHA256.HashData(await File.ReadAllBytesAsync(source.Path))), StringComparison.OrdinalIgnoreCase) }, json));
            if (source.Id == "NEGATIVE-HOLDING-SEMANTIC" && Environment.GetEnvironmentVariable("BHOME_TASK5_VERIFY_BOUNDARIES") == "1")
            {
                Assert.Equal(200, (int)uploaded.StatusCode); Assert.Null(confirmHttp); Assert.Null(assignmentHttp);
                Assert.False(analysis.IsValid); Assert.Contains(analysis.Validation.Errors, e => e.Code == "recognition_data_unavailable");
                var runtimeError = Assert.Throws<TemplateEngineException>(() => new DocxPlaceholderProcessor().Process(bytes, source.Kind, Phase1Values(source.Kind)));
                Assert.Contains(runtimeError.Errors, e => e.Code == "recognition_data_unavailable");
                // Model a pre-hardening version ONLY in this fresh disposable fixture.
                // No trigger is disabled and no immutable content/hash is rewritten.
                await using var scope = host.Services.CreateAsyncScope(); var db = scope.ServiceProvider.GetFixturePersistence();
                var previewKey = await db.Database.SqlQuery<string>($"SELECT preview_key AS \"Value\" FROM bhome_templates.versions WHERE id={versionId}").SingleAsync();
                var historicalPdf = await File.ReadAllBytesAsync(Path.Combine(output, "CONTROL-Holding/preview.pdf"));
                await storageClient.PutObjectAsync(new PutObjectArgs().WithBucket("phase1-private").WithObject(previewKey).WithStreamData(new MemoryStream(historicalPdf)).WithObjectSize(historicalPdf.Length).WithContentType("application/pdf"));
                var previewHash = Convert.ToHexString(SHA256.HashData(historicalPdf)); var now = DateTimeOffset.UtcNow;
                await db.Database.ExecuteSqlInterpolatedAsync($"UPDATE bhome_templates.versions SET status='Validated',preview_hash={previewHash},preview_size={historicalPdf.Length},preview_viewed_by={workspace.Owner.Id},preview_viewed_at={now} WHERE id={versionId}");
                var deniedPreview = await owner.PostAsync($"/api/v1/contract-templates/versions/{versionId}/preview", null);
                var deniedConfirm = await owner.PostAsJsonAsync($"/api/v1/contract-templates/versions/{versionId}/confirm", new TemplateConfirmation(source.Expected, previewHash, true, true));
                Assert.Equal(409, (int)deniedPreview.StatusCode); Assert.Equal(409, (int)deniedConfirm.StatusCode);
                Assert.Contains("recognition_data_unavailable", await deniedPreview.Content.ReadAsStringAsync());
                Assert.Contains("recognition_data_unavailable", await deniedConfirm.Content.ReadAsStringAsync());
                await db.Database.ExecuteSqlInterpolatedAsync($"UPDATE bhome_templates.versions SET status='Confirmed',confirmed_at={now},confirmed_by={workspace.Owner.Id} WHERE id={versionId}");
                Assert.Contains("recognition_data_unavailable", await owner.GetStringAsync($"/api/v1/contract-templates/versions/{versionId}/validation"));
                var assigned = (await owner.GetFromJsonAsync<TemplateAssignmentView>($"/api/v1/contract-templates/locations/{workspace.Location}/Holding"))!;
                var deniedAssignment = await owner.PutAsJsonAsync($"/api/v1/contract-templates/locations/{workspace.Location}/Holding", new TemplateAssignmentInput(versionId!.Value, assigned.Revision));
                Assert.Equal(409, (int)deniedAssignment.StatusCode); Assert.Contains("recognition_data_unavailable", await deniedAssignment.Content.ReadAsStringAsync());
                Assert.Equal(historicalPdf, await owner.GetByteArrayAsync($"/api/v1/contract-templates/versions/{versionId}/preview"));
                Assert.Equal(bytes, await owner.GetByteArrayAsync($"/api/v1/contract-templates/versions/{versionId}/file"));
                var stillAssigned = (await owner.GetFromJsonAsync<TemplateAssignmentView>($"/api/v1/contract-templates/locations/{workspace.Location}/Holding"))!;
                Assert.Equal(assigned, stillAssigned);
                await db.Database.ExecuteSqlInterpolatedAsync($"UPDATE bhome_templates.versions SET status='Archived' WHERE id={versionId}");
                Assert.Equal(historicalPdf, await owner.GetByteArrayAsync($"/api/v1/contract-templates/versions/{versionId}/preview"));
                Assert.Throws<TemplateEngineException>(() => new DocxPlaceholderProcessor().Process(bytes, source.Kind, Phase1Values(source.Kind)));
                await File.WriteAllTextAsync(Path.Combine(directory, "legacy-boundaries.json"), JsonSerializer.Serialize(new { syntheticLegacyFixture = true, preview = (int)deniedPreview.StatusCode, confirm = (int)deniedConfirm.StatusCode, assignment = (int)deniedAssignment.StatusCode, runtimeBlocked = true, historyPreviewDownload = "unchanged", originalAndNormalizedBytesUnchanged = true, assignmentUnchanged = true, archivedRuntimeBlocked = true }, json));
            }
            if (financialOnly)
            {
                Assert.Equal(200, previewHttp); Assert.Equal(200, confirmHttp); Assert.Equal(200, assignmentHttp);
                if (source.Id == "STATIC-MATCH") Assert.Equal("PASS", runtime);
                else { Assert.Equal("FAIL", runtime); Assert.Contains("document_data_conflict", error); }
            }
            if (source.Id == "CONTROL-Main" && Environment.GetEnvironmentVariable("BHOME_TASK6_VERIFY_PERMISSIONS") == "1")
            {
                using var staff = await Client(workspace.Staff, host);
                using var tenant = await Client(workspace.Tenant, host);
                using var anonymous = host.CreateClient();
                var checks = new List<object>();
                foreach (var operation in new[] { "file", "original", "preview", "checklist", "recognition", "validation" })
                {
                    var path = $"/api/v1/contract-templates/versions/{versionId}/{operation}";
                    var a = await staff.GetAsync(path); var b = await tenant.GetAsync(path); var c = await anonymous.GetAsync(path);
                    Assert.Equal(403, (int)a.StatusCode); Assert.Equal(403, (int)b.StatusCode); Assert.Equal(401, (int)c.StatusCode);
                    checks.Add(new { operation, staff = (int)a.StatusCode, tenant = (int)b.StatusCode, anonymous = (int)c.StatusCode });
                }
                await using var permissionScope = host.Services.CreateAsyncScope(); var db = permissionScope.ServiceProvider.GetFixturePersistence();
                var objectKey = await db.Database.SqlQuery<string>($"SELECT storage_key AS \"Value\" FROM bhome_templates.versions WHERE id={versionId}").SingleAsync();
                using var publicStorageClient = new HttpClient();
                var denied = await publicStorageClient.GetAsync($"http://{endpoint}/phase1-private/{objectKey}");
                Assert.Equal(403, (int)denied.StatusCode);
                await File.WriteAllTextAsync(Path.Combine(output, "private-access-checks.json"), JsonSerializer.Serialize(new { checks, anonymousMinioObjectGet = (int)denied.StatusCode, storage = "real private disposable MinIO", scope = "Template management, not Tenant contract file access" }, json));
            }
        }
        if (financialOnly || Environment.GetEnvironmentVariable("BHOME_FINAL_ACCEPTANCE_SKIP_BROWSER") == "1") return;
        await using var bridge = new LoopbackBrowserApiBridge(host.CreateClient(), port);
        var privateDir = Path.Combine(root, ".tools/task4"); Directory.CreateDirectory(privateDir); var browserConfig = Path.Combine(privateDir, "browser-fixture.json");
        await File.WriteAllTextAsync(browserConfig, JsonSerializer.Serialize(new { root, output, task5 = Environment.GetEnvironmentVariable("BHOME_FINAL_ACCEPTANCE_OUTPUT") is not null, api = $"http://127.0.0.1:{port}", web = $"http://127.0.0.1:{webPort}", email = workspace.Owner.Email, password = Password }));
        var start = new System.Diagnostics.ProcessStartInfo("node") { WorkingDirectory = root, UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true }; start.ArgumentList.Add(Path.Combine(root, Environment.GetEnvironmentVariable("BHOME_FINAL_ACCEPTANCE_BROWSER_SCRIPT") ?? "scripts/Test-ContractTemplateFinalAcceptanceBrowser.mjs")); start.ArgumentList.Add(browserConfig);
        using var process = System.Diagnostics.Process.Start(start)!; var stdout = process.StandardOutput.ReadToEndAsync(); var stderr = process.StandardError.ReadToEndAsync(); using var timeout = new CancellationTokenSource(TimeSpan.FromMinutes(12));
        try { await process.WaitForExitAsync(timeout.Token); } finally { if (!process.HasExited) process.Kill(true); }
        await File.WriteAllTextAsync(Path.Combine(output, "browser.log"), await stdout + "\n" + await stderr);
        Assert.True(process.ExitCode == 0, "Inspect Task4 browser.log.");
    }
}
