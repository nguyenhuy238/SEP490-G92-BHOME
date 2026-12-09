using System.Net.Http.Json;
using System.Text.Json;
using BHome.Application.Contracts;
using BHome.Domain.IdentityAccess;
using BHome.Infrastructure.Persistence.Compact24.Migrations;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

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
        var other = await User(Roles.Owner); Assert.NotEqual(workspace.OwnerId, other.Id);
        var bytes = await other.Client.GetByteArrayAsync("/api/v1/contract-templates/defaults/Main/file");
        using var form = new MultipartFormDataContent(); form.Add(new StringContent("Task4 other Owner synthetic"), "name"); form.Add(new ByteArrayContent(bytes), "file", "other.docx");
        var upload = await other.Client.PostAsync("/api/v1/contract-templates/Main", form); await Success(upload);
        var version = Assert.Single((await upload.Content.ReadFromJsonAsync<ManagedContractTemplateView>())!.Versions);
        var preview = await other.Client.PostAsync($"/api/v1/contract-templates/versions/{version.Id}/preview", null); await Success(preview);
        var hashes = (await preview.Content.ReadFromJsonAsync<TemplatePreviewView>())!;
        await other.Client.GetByteArrayAsync($"/api/v1/contract-templates/versions/{version.Id}/preview");
        await Success(await other.Client.PostAsJsonAsync($"/api/v1/contract-templates/versions/{version.Id}/confirm", new TemplateConfirmation(hashes.TemplateHash, hashes.PreviewHash, true, true)));
        var denied = new Dictionary<string, int>();
        foreach (var route in new[] { "file", "original", "checklist", "preview" })
        {
            var response = await workspace.Owner.GetAsync($"/api/v1/contract-templates/versions/{version.Id}/{route}");
            Assert.Contains((int)response.StatusCode, new[] { 403, 404 }); denied[route] = (int)response.StatusCode;
        }
        var assigned = await workspace.Owner.PutAsJsonAsync($"/api/v1/contract-templates/locations/{workspace.Location}/Main", new TemplateAssignmentInput(version.Id, 0));
        Assert.False(assigned.IsSuccessStatusCode);
        await using var verify = fixture.Factory.Services.CreateAsyncScope(); var database = verify.ServiceProvider.GetFixturePersistence();
        Assert.Equal(0, await database.Database.SqlQuery<int>($"SELECT count(*)::int AS \"Value\" FROM bhome_templates.assignments WHERE location_id={workspace.Location}").SingleAsync());
        var root = new DirectoryInfo(AppContext.BaseDirectory); while (root is not null && !File.Exists(Path.Combine(root.FullName, "AGENTS.md"))) root = root.Parent;
        var output = Path.Combine(root!.FullName, "docs/contract-template-final-acceptance/evidence/cross-owner.json");
        await File.WriteAllTextAsync(output, JsonSerializer.Serialize(new { denied, assignment = (int)assigned.StatusCode, assignmentBody = await assigned.Content.ReadAsStringAsync(), assignmentRows = 0, scope = "Two real synthetic Owner accounts in disposable database; no production data" }, new JsonSerializerOptions { WriteIndented = true }));
    }
}
