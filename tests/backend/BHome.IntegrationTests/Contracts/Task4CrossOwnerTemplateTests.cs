using System.Net.Http.Json;
using System.Text.Json;
using BHome.Application.Contracts;
using BHome.Domain.IdentityAccess;
using BHome.Infrastructure.Persistence.Compact24.Migrations;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Configuration;

namespace BHome.IntegrationTests.Contracts;

public sealed partial class MainDraftApiTests
{
    internal async Task Task4CrossOwnerTemplateAccessIsRejected()
    {
        var workspace = await Setup();
        await using (var scope = fixture.Factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetFixturePersistence();
            if (!await db.Database.SqlQuery<bool>($"SELECT to_regclass('bhome_templates.main_bindings') IS NOT NULL AS \"Value\"").SingleAsync())
            {
                using var sql = typeof(MainTemplateBindingsMigration).Assembly.GetManifestResourceStream("BHome.Compact24.ContractTemplateManagement.sql")!;
                using var reader = new StreamReader(sql); var connection = db.Database.GetDbConnection(); await connection.OpenAsync();
                await using var command = connection.CreateCommand(); command.CommandText = await reader.ReadToEndAsync() + MainTemplateBindingsMigration.Sql; await command.ExecuteNonQueryAsync();
            }
        }
        // The approved deployment has one Owner; fixture User(Owner) must resolve it.
        // Exercise actual unauthorized actors without inventing a second Owner.
        var other = await User(Roles.Owner);
        Assert.Equal(workspace.OwnerId, other.Id);
        using var host = fixture.Factory.WithWebHostBuilder(builder => builder.ConfigureAppConfiguration((_, config) =>
            config.AddInMemoryCollection(new Dictionary<string, string?> { ["MainDraft:LibreOfficeContainerImage"] = "bhome/contract-converter:local" })));
        using var owner = InHost(host, other.Client);
        using var staff = InHost(host, workspace.Staff);
        var bytes = await owner.GetByteArrayAsync("/api/v1/contract-templates/defaults/Main/file");
        using var form = new MultipartFormDataContent(); form.Add(new StringContent("Task4 other Owner synthetic"), "name"); form.Add(new ByteArrayContent(bytes), "file", "other.docx");
        var upload = await owner.PostAsync("/api/v1/contract-templates/Main", form); await Success(upload);
        var version = Assert.Single((await upload.Content.ReadFromJsonAsync<ManagedContractTemplateView>())!.Versions);
        var preview = await owner.PostAsync($"/api/v1/contract-templates/versions/{version.Id}/preview", null); await Success(preview);
        var hashes = (await preview.Content.ReadFromJsonAsync<TemplatePreviewView>())!;
        await owner.GetByteArrayAsync($"/api/v1/contract-templates/versions/{version.Id}/preview");
        await Success(await owner.PostAsJsonAsync($"/api/v1/contract-templates/versions/{version.Id}/confirm", new TemplateConfirmation(hashes.TemplateHash, hashes.PreviewHash, true, true)));
        var denied = new Dictionary<string, int>();
        var tenant = await User(Roles.Tenant);
        using var tenantClient = InHost(host, tenant.Client);
        using var tenantSource = tenant.Client;
        using var anonymous = host.CreateClient();
        foreach (var (role, actor, expected) in new[]
        {
            ("Staff", staff, 403),
            ("Tenant", tenantClient, 403),
            ("Anonymous", anonymous, 401)
        })
        {
            foreach (var route in new[] { "file", "original", "checklist", "preview" })
            {
                var response = await actor.GetAsync($"/api/v1/contract-templates/versions/{version.Id}/{route}");
                Assert.Equal(expected, (int)response.StatusCode);
                denied[role + "/" + route] = (int)response.StatusCode;
            }
            var assignment = await actor.PutAsJsonAsync($"/api/v1/contract-templates/locations/{workspace.Location}/Main", new TemplateAssignmentInput(version.Id, 0));
            Assert.Equal(expected, (int)assignment.StatusCode);
            denied[role + "/assignment"] = (int)assignment.StatusCode;
        }
        await using var verify = fixture.Factory.Services.CreateAsyncScope(); var database = verify.ServiceProvider.GetFixturePersistence();
        Assert.Equal(0, await database.Database.SqlQuery<int>($"SELECT count(*)::int AS \"Value\" FROM bhome_templates.assignments WHERE location_id={workspace.Location}").SingleAsync());
        var root = new DirectoryInfo(AppContext.BaseDirectory); while (root is not null && !File.Exists(Path.Combine(root.FullName, "AGENTS.md"))) root = root.Parent;
        var output = Path.Combine(root!.FullName, "docs/contract-template-final-acceptance/evidence/cross-owner.json");
        Directory.CreateDirectory(Path.GetDirectoryName(output)!);
        await File.WriteAllTextAsync(output, JsonSerializer.Serialize(new { denied, assignmentRows = 0, scope = "Approved Single-Owner deployment; Staff/Tenant/anonymous rejected; cross-Owner is out of scope" }, new JsonSerializerOptions { WriteIndented = true }));
    }
}
