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
using Minio;
using Minio.DataModel.Args;
using iText.Kernel.Pdf;
using iText.Kernel.Pdf.Canvas.Parser;

namespace BHome.IntegrationTests.Compact24;

public sealed partial class Compact24OwnerSetupTests
{
    [CompactPostgresFact]
    public async Task Phase1SuppliedCorpusRealApiEvidence()
    {
        // Evidence collector: findings are exported, never made green by changing expected behavior.
        var root = new DirectoryInfo(AppContext.BaseDirectory);
        while (root is not null && !File.Exists(Path.Combine(root.FullName, "AGENTS.md"))) root = root.Parent;
        Assert.NotNull(root);
        var phase = Environment.GetEnvironmentVariable("BHOME_TEMPLATE_QA_PHASE") switch
        { "repair-phase-2" => "repair-phase-2", "phase-2" => "phase-2", "docx-repair" => "docx-repair", "corpus-analysis" => "corpus-analysis", "repair-phase-1" => "repair-phase-1", _ => "phase-1" };
        var output = Path.Combine(root.FullName, $"docs/contract-template-hardening/{phase}/evidence");
        Directory.CreateDirectory(output);
        var json = new JsonSerializerOptions { WriteIndented = true };
        await File.WriteAllTextAsync(Path.Combine(output, "catalog.json"), JsonSerializer.Serialize(ContractPlaceholderCatalog.All.Select(f => new
        {
            f.Key,
            f.Meaning,
            Type = f.Type.ToString(),
            Kinds = f.Kinds.Select(k => k.ToString()),
            f.RequiredInTemplate,
            f.RequiredWhenReferenced,
            f.RequiredDataCondition,
            f.EmptyValue,
            f.Source,
            f.Formatter,
            Presentation = ContractPlaceholderAliases.Presentation(f.Key)
        }), json));
        await using var isolated = new Compact24Fixture(); await isolated.InitializeAsync();
        await new Compact24OwnerSetupTests(isolated).CollectPhase1Async(root.FullName, output, json);
    }

    private async Task CollectPhase1Async(string root, string output, JsonSerializerOptions json)
    {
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
        var sources = Directory.GetFiles(Path.Combine(root, "tests/fixtures/contract-template-phase1/originals"), "*.docx").Order().ToList();
        sources.AddRange(new[] { "main-standard-v1.docx", "holding-standard-v1.docx" }.Select(n => Path.Combine(root, "src/backend/BHome.Api/Integrations/Contracts/TemplateEngine/Templates", n)));
        if (Environment.GetEnvironmentVariable("BHOME_TEMPLATE_QA_PHASE") == "phase-2")
        {
            // Separate synthetic controls; never repair or replace the supplied 30 originals.
            foreach (var negative in new[] { false, true })
            {
                var path = Path.Combine(output, negative ? "supplement-guarantor.docx" : "supplement-ordinary.docx");
                using var stream = new MemoryStream(); stream.Write(BHome.TestFixtures.RecognitionCorpus.Fixture(3));
                using (var zip = new ZipArchive(stream, ZipArchiveMode.Update, true))
                {
                    var entry = zip.GetEntry("word/document.xml")!; var xml = DocxTemplateValidator.Read(entry);
                    foreach (var text in xml.Descendants(DocxTemplateValidator.W + "t"))
                        text.Value = text.Value.Replace("đ/người", "đ/m³", StringComparison.Ordinal);
                    // Variant3 splits each character: edit the one water-label paragraph explicitly.
                    var water = xml.Descendants(DocxTemplateValidator.W + "p").Single(p => DocxTemplateValidator.Text(p).StartsWith("Tiền nước:", StringComparison.Ordinal));
                    water.ReplaceNodes(new System.Xml.Linq.XElement(DocxTemplateValidator.W + "r", new System.Xml.Linq.XElement(DocxTemplateValidator.W + "t", "Tiền nước: ………… đ/m³")));
                    if (negative) xml.Descendants(DocxTemplateValidator.W + "sectPr").Single().AddBeforeSelf(
                        new System.Xml.Linq.XElement(DocxTemplateValidator.W + "p", new System.Xml.Linq.XElement(DocxTemplateValidator.W + "r", new System.Xml.Linq.XElement(DocxTemplateValidator.W + "t", "Họ tên người bảo lãnh: ______"))));
                    using var target = entry.Open(); target.SetLength(0); xml.Save(target);
                }
                await File.WriteAllBytesAsync(path, stream.ToArray()); sources.Add(path);
            }
        }
        var repairTwo = Environment.GetEnvironmentVariable("BHOME_TEMPLATE_QA_PHASE") == "repair-phase-2";
        var repairPhase = repairTwo || Environment.GetEnvironmentVariable("BHOME_TEMPLATE_QA_PHASE") == "repair-phase-1";
        if (repairPhase)
        {
            sources.AddRange(Directory.GetFiles(Path.Combine(root, "docs/contract-template-hardening/repair-phase-1/corrected"), "*.docx").Order());
            sources.AddRange(Directory.GetFiles(Path.Combine(root, "src/backend/BHome.Api/Integrations/Contracts/TemplateEngine/OwnerSamples"), "*-owner.docx").Order());
            if (repairTwo)
            {
                sources.AddRange(Directory.GetFiles(Path.Combine(root, "docs/contract-template-hardening/repair-phase-2/required-corrected"), "*.docx").Order());
                sources.AddRange(Directory.GetFiles(Path.Combine(root, "docs/contract-template-hardening/repair-phase-2/owner-correction"), "*.docx").Order());
            }
        }
        var repairLibraries = new Dictionary<string, ManagedContractTemplateView>();
        var repairSecondVersions = new Dictionary<string, ContractTemplateVersionView>();
        foreach (var source in sources)
        {
            var name = Path.GetFileName(source); var id = char.IsDigit(name[0]) ? name[..2] : name.StartsWith("main", StringComparison.Ordinal) ? "BASE-MAIN" : name.StartsWith("holding", StringComparison.Ordinal) ? "BASE-HOLDING" : name.Contains("guarantor", StringComparison.Ordinal) ? "SUP-GUARANTOR" : "SUP-ORDINARY";
            if (repairPhase && source.Contains("corrected")) id = "COR-" + id;
            if (repairTwo && source.Contains("owner-correction")) id = "FIX-" + id;
            if (repairPhase && name.EndsWith("-owner.docx", StringComparison.Ordinal)) id = name.StartsWith("main", StringComparison.Ordinal) ? "OWNER-MAIN" : "OWNER-HOLDING";
            var kind = id is "02" or "08" or "BASE-HOLDING" or "OWNER-HOLDING" ? ContractKind.Holding : ContractKind.Main;
            var directory = Path.Combine(output, id); Directory.CreateDirectory(directory);
            var bytes = await File.ReadAllBytesAsync(source);
            DocxRecognitionResult? recognized = null; string? recognitionException = null;
            byte[] preparedBytes = bytes; IReadOnlyList<TemplateIssue> preparedIssues = [];
            try { recognized = new DocxTemplateRecognitionEngine().Analyze(bytes, kind); }
            catch (Exception error) { recognitionException = error.GetType().Name; }
            try { var preparation = ContractTemplateManagementService.PrepareUpload(bytes, kind); preparedBytes = preparation.Bytes; preparedIssues = preparation.Issues; }
            catch (Exception error) { recognitionException = error.GetType().Name; }
            if (recognized is not null) await File.WriteAllBytesAsync(Path.Combine(directory, "normalized.docx"), recognized.NormalizedDocx);
            await File.WriteAllTextAsync(Path.Combine(directory, "recognition.json"), JsonSerializer.Serialize(new
            {
                id,
                name,
                Kind = kind.ToString(),
                Sha256 = Convert.ToHexString(SHA256.HashData(bytes)),
                IsValid = recognized?.IsValid,
                RecognizedFields = recognized?.RecognizedFields,
                RecognitionIssues = recognized?.RecognitionIssues,
                Validation = recognized?.Validation,
                PreparedIssues = preparedIssues,
                PreparedSourceUnchanged = preparedBytes.SequenceEqual(bytes),
                recognitionException,
                OwnerReport = recognized is null ? null : TemplateRecognitionReport.Build(recognized, kind)
            }, json));
            var values = Phase1Values(kind);
            string processing = "NOT RUN"; string? processingError = null;
            try
            {
                var processed = new DocxPlaceholderProcessor().Process(preparedBytes, kind, values);
                await File.WriteAllBytesAsync(Path.Combine(directory, "filled.docx"), processed.Bytes);
                var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> { ["MainDraft:LibreOfficeContainerImage"] = "bhome/contract-converter:local" }).Build();
                var pdf = await ContractTemplatePdfProof.RenderAsync(config, processed, default);
                await File.WriteAllBytesAsync(Path.Combine(directory, "filled.pdf"), pdf);
                using var document = new PdfDocument(new PdfReader(new MemoryStream(pdf)));
                var text = string.Join('\n', Enumerable.Range(1, document.GetNumberOfPages()).Select(p => PdfTextExtractor.GetTextFromPage(document.GetPage(p))));
                await File.WriteAllTextAsync(Path.Combine(directory, "filled-pdf-text.txt"), text);
                if (Environment.GetEnvironmentVariable("BHOME_TEMPLATE_QA_PHASE") == "phase-2")
                {
                    string Compact(string value) => System.Text.RegularExpressions.Regex.Replace(value, @"\s+", " ").Trim();
                    var compact = Compact(text);
                    foreach (var sentinel in new[] { "CHỦ NHÀ GIẢ LẬP AN", "NGƯỜI THUÊ GIẢ LẬP BÌNH", "000000000001", "000000000002", "03/02/2020", "08/07/2021", "3.500.000", id == "SUP-ORDINARY" ? "10 tháng 12 năm 2026" : "10/12/2026", id == "SUP-ORDINARY" ? "09 tháng 12 năm 2027" : "09/12/2027", kind == ContractKind.Main ? "5.000.000" : "700.000" })
                        Assert.Contains(sentinel, compact);
                    var ownerAt = compact.IndexOf("CHỦ NHÀ GIẢ LẬP AN", StringComparison.Ordinal);
                    var tenantAt = compact.IndexOf("NGƯỜI THUÊ GIẢ LẬP BÌNH", StringComparison.Ordinal);
                    Assert.True(ownerAt >= 0 && tenantAt > ownerAt);
                    var ownerRegion = compact[ownerAt..tenantAt]; var tenantRegion = compact[tenantAt..];
                    foreach (var expected in new[] { "000000000001", "03/02/2020", "GIẢ LẬP Owner.Address", "0900000000" }) Assert.Contains(expected, ownerRegion);
                    foreach (var expected in new[] { "000000000002", "08/07/2021", "GIẢ LẬP Tenant.Address", "0900000001" }) Assert.Contains(expected, tenantRegion);
                    Assert.DoesNotContain("000000000002", ownerRegion); Assert.DoesNotContain("000000000001", tenantRegion);
                    using var originalZip = new ZipArchive(new MemoryStream(bytes));
                    var originalXml = DocxTemplateValidator.Read(originalZip.GetEntry("word/document.xml")!);
                    foreach (var clause in originalXml.Descendants(DocxTemplateValidator.W + "p").Select(DocxTemplateValidator.Text)
                        .Where(t => !string.IsNullOrWhiteSpace(t) && !t.Contains("{{", StringComparison.Ordinal) &&
                            !System.Text.RegularExpressions.Regex.IsMatch(t, @"[.…_]{2,}")))
                        Assert.Contains(Compact(clause), compact);
                    Assert.DoesNotContain("{{", text);
                    await File.WriteAllTextAsync(Path.Combine(directory, "data-verification.json"), JsonSerializer.Serialize(new { sentinelPresence = true, partyRegionsVerified = true, staticClausesPreserved = true, scope = "Extracted text; visual review recorded separately" }, json));
                }
                var pages = new ContractSigningPages();
                for (var p = 1; p <= document.GetNumberOfPages(); p++) await File.WriteAllBytesAsync(Path.Combine(directory, $"filled-page-{p}.png"), pages.RenderPage(pdf, p, 1000));
                processing = "PDF_RENDERED";
            }
            catch (TemplateEngineException e) { processing = "BLOCKED_BY_ENGINE"; processingError = JsonSerializer.Serialize(e.Errors); }
            catch (Exception e) { processing = "ERROR"; processingError = e.GetType().Name; }
            using var form = new MultipartFormDataContent(); form.Add(new StringContent("Phase1 synthetic " + id), "name"); form.Add(new ByteArrayContent(bytes), "file", name);
            var priorLibrary = repairPhase && (id.StartsWith("COR-", StringComparison.Ordinal) || id.StartsWith("FIX-", StringComparison.Ordinal)) ? repairLibraries[id[4..]] : null;
            using var upload = await owner.PostAsync(priorLibrary is null ? $"/api/v1/contract-templates/{kind}" : $"/api/v1/contract-templates/{priorLibrary.Id}/versions", form);
            if (Environment.GetEnvironmentVariable("BHOME_TEMPLATE_QA_PHASE") == "phase-2" && id == "12")
                Assert.Equal(System.Net.HttpStatusCode.OK, upload.StatusCode);
            var uploadBody = await upload.Content.ReadAsStringAsync();
            await File.WriteAllTextAsync(Path.Combine(directory, "upload.json"), uploadBody);
            int? previewStatus = null, confirmStatus = null, assignmentStatus = null; string? previewBody = null, confirmBody = null;
            if (upload.IsSuccessStatusCode)
            {
                var library = priorLibrary ?? JsonSerializer.Deserialize<ManagedContractTemplateView>(uploadBody, new JsonSerializerOptions(JsonSerializerDefaults.Web))!;
                var version = priorLibrary is null ? Assert.Single(library.Versions) : JsonSerializer.Deserialize<ContractTemplateVersionView>(uploadBody, new JsonSerializerOptions(JsonSerializerDefaults.Web))!;
                if (repairPhase && id.Length == 2) repairLibraries[id] = library;
                if (priorLibrary is not null)
                {
                    var versions = await owner.GetFromJsonAsync<ContractTemplateVersionView[]>($"/api/v1/contract-templates/{library.Id}/versions");
                    Assert.Equal(Assert.Single(priorLibrary.Versions).Sha256, versions!.Single(v => v.Id == priorLibrary.Versions[0].Id).Sha256);
                    Assert.Equal(id.StartsWith("FIX-", StringComparison.Ordinal) ? 3 : 2, version.VersionNumber);
                    if (id.StartsWith("COR-", StringComparison.Ordinal)) repairSecondVersions[id[4..]] = version;
                    if (id.StartsWith("FIX-", StringComparison.Ordinal)) Assert.Equal(repairSecondVersions[id[4..]].Sha256, versions!.Single(v => v.Id == repairSecondVersions[id[4..]].Id).Sha256);
                }
                if (repairPhase)
                {
                    var checklist = await owner.GetFromJsonAsync<TemplateChecklist>($"/api/v1/contract-templates/versions/{version.Id}/checklist");
                    await File.WriteAllTextAsync(Path.Combine(directory, "checklist.json"), JsonSerializer.Serialize(checklist, json));
                    var original = await owner.GetByteArrayAsync($"/api/v1/contract-templates/versions/{version.Id}/original");
                    Assert.Equal(bytes, original);
                    var target = Path.Combine(root, "docs/contract-template-hardening", repairTwo ? "repair-phase-2" : "repair-phase-1", "originals"); Directory.CreateDirectory(target);
                    if (id.Length == 2) await File.WriteAllBytesAsync(Path.Combine(target, name), original);
                    if (id.StartsWith("COR-", StringComparison.Ordinal) || id.StartsWith("FIX-", StringComparison.Ordinal))
                    {
                        var originalPath = Path.Combine(root, "tests/fixtures/contract-template-phase1/originals", name);
                        var originalParagraphs = DocumentRecognitionPolicy.Text(await File.ReadAllBytesAsync(originalPath)).Split('\n');
                        var copiedParagraphs = DocumentRecognitionPolicy.Text(bytes).Split('\n').ToList();
                        var cursor = 0;
                        foreach (var originalPassage in originalParagraphs)
                        {
                            var passage = id.StartsWith("FIX-", StringComparison.Ordinal) ? originalPassage switch { "CHỦ NHÀ" => "CHỦ NHÀ (BÊN A)", "KHÁCH THUÊ" => "KHÁCH THUÊ (BÊN B)", _ => originalPassage } : originalPassage;
                            var found = copiedParagraphs.FindIndex(cursor, text => text == passage);
                            Assert.True(found >= cursor, "Correction copy changed original text: " + name);
                            cursor = found + 1;
                        }
                    }
                }
                if (phaseForAudit())
                {
                    var downloaded = await owner.GetByteArrayAsync($"/api/v1/contract-templates/versions/{version.Id}/original");
                    Assert.Equal(bytes, downloaded);
                    await File.WriteAllTextAsync(Path.Combine(directory, "original-download.json"), JsonSerializer.Serialize(new
                    {
                        Http = 200,
                        Preserved = true,
                        Sha256 = Convert.ToHexString(SHA256.HashData(downloaded))
                    }, json));
                }
                using var preview = await owner.PostAsync($"/api/v1/contract-templates/versions/{version.Id}/preview", null);
                previewStatus = (int)preview.StatusCode; previewBody = await preview.Content.ReadAsStringAsync();
                string previewHash = "unavailable";
                if (preview.IsSuccessStatusCode)
                {
                    var proof = (await preview.Content.ReadFromJsonAsync<TemplatePreviewView>())!; previewHash = proof.PreviewHash;
                    var pdf = await owner.GetByteArrayAsync($"/api/v1/contract-templates/versions/{version.Id}/preview");
                    await File.WriteAllBytesAsync(Path.Combine(directory, "api-preview.pdf"), pdf);
                }
                using var confirm = await owner.PostAsJsonAsync($"/api/v1/contract-templates/versions/{version.Id}/confirm", new TemplateConfirmation(version.Sha256, previewHash, true, true));
                confirmStatus = (int)confirm.StatusCode; confirmBody = await confirm.Content.ReadAsStringAsync();
                if (confirm.IsSuccessStatusCode)
                {
                    var assignment = (await owner.GetFromJsonAsync<TemplateAssignmentView>($"/api/v1/contract-templates/locations/{workspace.Location}/{kind}"))!;
                    using var assigned = await owner.PutAsJsonAsync($"/api/v1/contract-templates/locations/{workspace.Location}/{kind}", new TemplateAssignmentInput(version.Id, assignment.Revision));
                    assignmentStatus = (int)assigned.StatusCode;
                }
            }
            await File.WriteAllTextAsync(Path.Combine(directory, "execution.json"), JsonSerializer.Serialize(new { id, name, UploadStatus = (int)upload.StatusCode, previewStatus, previewBody, confirmStatus, confirmBody, assignmentStatus, processing, processingError }, json));
            if (repairTwo)
            {
                if (id.StartsWith("COR-", StringComparison.Ordinal) && id != "COR-18" || id is "FIX-18" or "BASE-MAIN" or "BASE-HOLDING" or "OWNER-MAIN" or "OWNER-HOLDING")
                { Assert.Equal("PDF_RENDERED", processing); Assert.Equal(200, previewStatus); Assert.Equal(200, confirmStatus); Assert.Equal(200, assignmentStatus); }
                if (id.Length == 2 || id == "COR-18") { Assert.Equal(409, previewStatus); Assert.Equal(409, confirmStatus); }
            }
            if (id == "SUP-ORDINARY")
            {
                Assert.Equal("PDF_RENDERED", processing); Assert.Equal(200, previewStatus); Assert.Equal(200, confirmStatus); Assert.Equal(200, assignmentStatus);
            }
            if (id == "SUP-GUARANTOR")
            {
                Assert.Equal(409, previewStatus); Assert.Equal(409, confirmStatus);
                Assert.Contains(preparedIssues, i => i.Code == "recognition_data_unavailable" && i.Source is not null);
            }
        }
        await using var bridge = new LoopbackBrowserApiBridge(host.CreateClient(), port);
        var privateDir = Path.Combine(root, ".tools/phase1"); Directory.CreateDirectory(privateDir);
        var browserConfig = Path.Combine(privateDir, "browser-fixture.json");
        await File.WriteAllTextAsync(browserConfig, JsonSerializer.Serialize(new { root, output, api = $"http://127.0.0.1:{port}", web = $"http://127.0.0.1:{webPort}", email = workspace.Owner.Email, password = Password }));
        var start = new System.Diagnostics.ProcessStartInfo("node") { WorkingDirectory = root, UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true };
        start.ArgumentList.Add(Path.Combine(root, "scripts/Test-ContractTemplatePhase1Browser.mjs")); start.ArgumentList.Add(browserConfig);
        using var process = System.Diagnostics.Process.Start(start)!;
        var stdout = process.StandardOutput.ReadToEndAsync(); var stderr = process.StandardError.ReadToEndAsync();
        using var timeout = new CancellationTokenSource(TimeSpan.FromMinutes(10));
        try { await process.WaitForExitAsync(timeout.Token); } finally { if (!process.HasExited) process.Kill(true); }
        await File.WriteAllTextAsync(Path.Combine(output, "browser.log"), await stdout + "\n" + await stderr);
        Assert.True(process.ExitCode == 0, "Browser evidence failed; inspect browser.log.");
    }

    private static bool phaseForAudit() => Environment.GetEnvironmentVariable("BHOME_TEMPLATE_QA_PHASE") == "corpus-analysis";

    private static Dictionary<string, object?> Phase1Values(ContractKind kind)
    {
        var values = new Dictionary<string, object?>();
        foreach (var f in ContractPlaceholderCatalog.All.Where(f => f.Kinds.Contains(kind) && f.Type != PlaceholderType.Signature))
            values[f.Key] = f.Type switch { PlaceholderType.Date => f.Key == "Holding.ExpiresAt" ? (object)new DateTimeOffset(2026, 12, 9, 10, 0, 0, TimeSpan.FromHours(7)) : new DateOnly(2026, 12, 4), PlaceholderType.Currency => 3500000m, PlaceholderType.List => Array.Empty<string>(), _ => "GIẢ LẬP " + f.Key };
        values["Owner.FullName"] = "CHỦ NHÀ GIẢ LẬP AN"; values["Tenant.FullName"] = "NGƯỜI THUÊ GIẢ LẬP BÌNH";
        values["Owner.CitizenNumber"] = "000000000001"; values["Tenant.CitizenNumber"] = "000000000002";
        values["Owner.IdentityIssueDate"] = new DateOnly(2020, 2, 3); values["Tenant.IdentityIssueDate"] = new DateOnly(2021, 7, 8);
        values["Owner.Phone"] = "0900000000"; values["Tenant.Phone"] = "0900000001";
        values["Contract.StartDate"] = new DateOnly(2026, 12, 10); values["Contract.EndDate"] = new DateOnly(2027, 12, 9);
        values["Contract.Terms"] = "ĐIỀU KHOẢN GIẢ LẬP - không thay nội quy tĩnh.";
        if (kind == ContractKind.Main) { values["Owner.DateOfBirth"] = new DateOnly(1980, 1, 2); values["Tenant.DateOfBirth"] = new DateOnly(2000, 5, 6); values["Contract.SecurityDeposit"] = 5000000m; values["Utilities.ElectricityRate"] = 3500m; values["Utilities.WaterRate"] = 18000m; values["Utilities.WaterUnit"] = "metered"; }
        else { values["Holding.DepositAmount"] = 700000m; values["Owner.BirthYear"] = "1980"; values["Tenant.BirthYear"] = "2000"; }
        return values;
    }
}
