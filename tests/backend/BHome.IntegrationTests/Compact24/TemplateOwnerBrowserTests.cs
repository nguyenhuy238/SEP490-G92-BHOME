using System.Diagnostics;
using System.Text.Json;
using BHome.Application.Storage;
using BHome.Infrastructure.Persistence.Compact24;
using BHome.Infrastructure.Storage;
using DotNet.Testcontainers.Builders;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using Microsoft.Extensions.Configuration;
using Minio;
using Minio.DataModel.Args;

namespace BHome.IntegrationTests.Compact24;
public sealed partial class Compact24OwnerSetupTests
{
    [CompactPostgresFact]
    public async Task TemplateOwnerBrowserRealApi()
    {
        await using var isolated = new Compact24Fixture();
        await isolated.InitializeAsync();
        await new Compact24OwnerSetupTests(isolated).RunTemplateOwnerBrowserAsync();
    }

    private async Task RunTemplateOwnerBrowserAsync()
    {
        var workspace = await Seed();
        await using (var scope = fixture.Factory!.Services.CreateAsyncScope())
        {
            using var stream = typeof(Compact24DbContext).Assembly.GetManifestResourceStream("BHome.Compact24.ContractTemplateManagement.sql")!; using var reader = new StreamReader(stream);
            await using var connection = new Npgsql.NpgsqlConnection(fixture.Connection); await connection.OpenAsync();
            await using var command = new Npgsql.NpgsqlCommand(await reader.ReadToEndAsync(), connection); await command.ExecuteNonQueryAsync();
        }
        var secret = Convert.ToBase64String(System.Security.Cryptography.RandomNumberGenerator.GetBytes(32));
        await using var minio = new ContainerBuilder("bhome/minio-local:2025-10-15").WithEnvironment("MINIO_ROOT_USER", "synthetic-owner").WithEnvironment("MINIO_ROOT_PASSWORD", secret).WithCommand("server", "/data").WithPortBinding(9000, true).WithWaitStrategy(Wait.ForUnixContainer().UntilHttpRequestIsSucceeded(r => r.ForPort(9000).ForPath("/minio/health/live"))).Build();
        await minio.StartAsync();
        var endpoint = $"{minio.Hostname}:{minio.GetMappedPublicPort(9000)}";
        using var objectClient = new MinioClient().WithEndpoint(endpoint).WithCredentials("synthetic-owner", secret).Build(); await objectClient.MakeBucketAsync(new MakeBucketArgs().WithBucket("phase6-private"));
        var port = LoopbackBrowserApiBridge.AvailablePort(); var webPort = LoopbackBrowserApiBridge.AvailablePort();
        using var host = fixture.Factory!.WithWebHostBuilder(b =>
        {
            b.ConfigureAppConfiguration((_, c) => c.AddInMemoryCollection(new Dictionary<string, string?> { ["MainDraft:LibreOfficeContainerImage"] = "bhome/contract-converter:local", ["Cors:AllowedOrigins:0"] = $"http://127.0.0.1:{webPort}", ["AuthWeb:AllowedOrigins:0"] = $"http://127.0.0.1:{webPort}" }));
            b.ConfigureServices(s =>
            {
                var files = new Phase6BrowserStorage(new MinioObjectStorage(Options.Create(new ObjectStorageOptions { Endpoint = endpoint, AccessKey = "synthetic-owner", SecretKey = secret, Bucket = "phase6-private", UseSsl = false }), Microsoft.Extensions.Logging.Abstractions.NullLogger<MinioObjectStorage>.Instance));
                s.AddSingleton(files); s.AddSingleton<IObjectStorage>(files);
            });
        });
        await using var bridge = new LoopbackBrowserApiBridge(host.CreateClient(), port);
        var root = Directory.GetCurrentDirectory(); while (!Directory.Exists(Path.Combine(root, "src", "owner-web"))) root = Directory.GetParent(root)!.FullName;
        var output = Path.Combine(root, "artifacts", "phase6"); Directory.CreateDirectory(output);
        var config = Path.Combine(output, "fixture.json");
        await File.WriteAllTextAsync(config, JsonSerializer.Serialize(new { api = $"http://127.0.0.1:{port}", web = $"http://127.0.0.1:{webPort}", email = workspace.Owner.Email, staffEmail = workspace.Staff.Email, tenantEmail = workspace.Tenant.Email, password = Password, output, root, locationId = workspace.Location }));
        var node = Environment.GetEnvironmentVariable("BHOME_TEST_NODE") ??
            (OperatingSystem.IsWindows() ? Path.Combine(root, ".tools", "node-v22.23.4-win-x64", "node.exe") : "node");
        var start = new ProcessStartInfo(node) { WorkingDirectory = root, UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true };
        start.ArgumentList.Add(Path.Combine(root, "scripts", "Test-ContractTemplatesBrowser.mjs")); start.ArgumentList.Add(config);
        using var child = Process.Start(start)!; var stdout = child.StandardOutput.ReadToEndAsync(); var stderr = child.StandardError.ReadToEndAsync();
        using var timeout = new CancellationTokenSource(TimeSpan.FromMinutes(10));
        try { await child.WaitForExitAsync(timeout.Token); } finally { if (!child.HasExited) child.Kill(true); }
        await File.WriteAllTextAsync(Path.Combine(output, "browser.log"), await stdout + "\n" + await stderr);
        Assert.True(child.ExitCode == 0, await stderr);
    }
}

public sealed class Phase6BrowserStorage(IObjectStorage storage) : IObjectStorage
{
    public bool FailPdf { get; set; }
    public Task PutAsync(string key, Stream stream, long length, string type, CancellationToken token) =>
        FailPdf && type == "application/pdf" ? Task.FromException(new BHome.Application.Common.IntegrationUnavailableException("object storage")) : storage.PutAsync(key, stream, length, type, token);
    public Task CopyToAsync(string key, Stream output, CancellationToken token) => storage.CopyToAsync(key, output, token);
    public Task DeleteAsync(string key, CancellationToken token) => storage.DeleteAsync(key, token);
}

[Microsoft.AspNetCore.Mvc.ApiController, Microsoft.AspNetCore.Mvc.Route("api/v1/test/template-preview-failure"), Microsoft.AspNetCore.Authorization.Authorize(Roles = "Owner")]
public sealed class Phase6PreviewFaultController(Phase6BrowserStorage storage) : Microsoft.AspNetCore.Mvc.ControllerBase
{
    [Microsoft.AspNetCore.Mvc.HttpPost]
    public Microsoft.AspNetCore.Mvc.IActionResult Set([Microsoft.AspNetCore.Mvc.FromBody] bool fail) { storage.FailPdf = fail; return NoContent(); }
}
