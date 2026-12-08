using System.Net.Http.Json;
using System.Security.Cryptography;
using BHome.Application.Contracts;
using BHome.Infrastructure.Contracts;
using BHome.Infrastructure.Persistence.Compact24.Migrations;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace BHome.IntegrationTests.Contracts;
public sealed partial class MainDraftApiTests
{
    internal async Task DynamicMainDraftPinsCustomVersionAndUsesRealPdf(int rentPaymentPeriods = 1)
    {
        var w = await Setup();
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
        var legacy = await Save(w, Input(w) with { StartDate = Today.AddYears(10), EndDate = Today.AddYears(11) });
        using var host = fixture.Factory.WithWebHostBuilder(b => b.ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["MainDraft:DynamicTemplates:Enabled"] = "true",
            ["MainDraft:DynamicTemplates:OwnerLegalContentApproved"] = "true",
            ["MainDraft:LibreOfficeContainerImage"] = "bhome/contract-converter:local"
        })));
        using var owner = host.CreateClient(); owner.DefaultRequestHeaders.Authorization = w.Owner.DefaultRequestHeaders.Authorization;
        using var staff = host.CreateClient(); staff.DefaultRequestHeaders.Authorization = w.Staff.DefaultRequestHeaders.Authorization;
        w = w with { Owner = owner, Staff = staff };
        const string api = "/api/v1/contract-templates";
        var bytes = await owner.GetByteArrayAsync(api + "/defaults/Main/file");
        async Task<HttpResponseMessage> Upload(string url) { using var form = new MultipartFormDataContent(); form.Add(new StringContent("Synthetic Main workflow"), "name"); form.Add(new ByteArrayContent(bytes), "file", "main.docx"); return await owner.PostAsync(url, form); }
        var created = await Upload(api + "/Main"); await Success(created); var library = (await created.Content.ReadFromJsonAsync<ManagedContractTemplateView>())!;
        async Task Confirm(ContractTemplateVersionView v)
        {
            var result = await owner.PostAsync($"{api}/versions/{v.Id}/preview", null); await Success(result); var preview = (await result.Content.ReadFromJsonAsync<TemplatePreviewView>())!;
            await owner.GetByteArrayAsync($"{api}/versions/{v.Id}/preview"); await Success(await owner.PostAsJsonAsync($"{api}/versions/{v.Id}/confirm", new TemplateConfirmation(preview.TemplateHash, preview.PreviewHash, true, true)));
        }
        var v1 = Assert.Single(library.Versions); await Confirm(v1);
        await Success(await owner.PutAsJsonAsync($"{api}/locations/{w.Location}/Main", new TemplateAssignmentInput(v1.Id, 0)));
        var draftKey = Guid.NewGuid();
        var input = Input(w) with { RentPaymentPeriods = rentPaymentPeriods };
        var concurrent = await Task.WhenAll(Save(w, input, key: draftKey), Save(w, input, key: draftKey));
        Assert.Equal(concurrent[0].Id, concurrent[1].Id);
        var draft = concurrent[0];
        await using var services = host.Services.CreateAsyncScope(); var bindings = services.ServiceProvider.GetRequiredService<DynamicMainTemplateBinding>();
        Assert.Null(await bindings.ReadAsync(legacy.Id, default));
        await Save(w, Input(w) with { StartDate = Today.AddYears(10), EndDate = Today.AddYears(12), ExpectedVersion = legacy.Version }, id: legacy.Id);
        Assert.Null(await bindings.ReadAsync(legacy.Id, default));
        var first = (await bindings.ReadAsync(draft.Id, default))!; Assert.Equal(v1.Id, first.TemplateVersionId); Assert.Equal(v1.Sha256, first.TemplateHash);
        if (rentPaymentPeriods > 1)
        {
            rentPaymentPeriods++;
            draft = await Save(w, input with { RentPaymentPeriods = rentPaymentPeriods, ExpectedVersion = draft.Version }, id: draft.Id);
            Assert.Equal(rentPaymentPeriods, draft.Preparation.AdvanceRent!.RequestedPeriods);
            Assert.Equal(first, await bindings.ReadAsync(draft.Id, default));
        }
        var uploaded = await Upload($"{api}/{library.Id}/versions"); await Success(uploaded); var v2 = (await uploaded.Content.ReadFromJsonAsync<ContractTemplateVersionView>())!; await Confirm(v2);
        await Success(await owner.PutAsJsonAsync($"{api}/locations/{w.Location}/Main", new TemplateAssignmentInput(v2.Id, 1)));
        Assert.Equal(first, await bindings.ReadAsync(draft.Id, default));
        var next = await Save(w, Input(w) with { StartDate = Today.AddYears(2), EndDate = Today.AddYears(3) });
        Assert.Equal(v2.Id, (await bindings.ReadAsync(next.Id, default))!.TemplateVersionId);
        await Success(await owner.PostAsync($"{api}/versions/{v1.Id}/archive", null));
        var resultDocs = await staff.PostAsync($"{Root}/{draft.Id}/documents", null); await Success(resultDocs); var docs = (await resultDocs.Content.ReadFromJsonAsync<MainDraftFiles>())!;
        Assert.NotNull(docs.Pdf); var pdf = await staff.GetByteArrayAsync($"{Root}/{draft.Id}/documents/{docs.Pdf.Id}");
        using (var document = new iText.Kernel.Pdf.PdfDocument(new iText.Kernel.Pdf.PdfReader(new MemoryStream(pdf))))
        {
            var text = string.Concat(Enumerable.Range(1, document.GetNumberOfPages()).Select(n => iText.Kernel.Pdf.Canvas.Parser.PdfTextExtractor.GetTextFromPage(document.GetPage(n))));
            Assert.Contains("3.100.000", text); Assert.DoesNotContain("{{", text); Assert.DoesNotContain("BHOMEANCHOR", text);
            if (rentPaymentPeriods > 1)
            {
                var normalized = System.Text.RegularExpressions.Regex.Replace(text, @"\s+", " ");
                Assert.Contains($"Thanh toán tiền thuê {rentPaymentPeriods} kỳ", normalized);
                Assert.DoesNotContain("Thanh toán tiền thuê 3 kỳ", normalized);
                Assert.Contains("15500000 VNĐ", normalized);
                Assert.Equal(1, normalized.Split($"Thanh toán tiền thuê {rentPaymentPeriods} kỳ").Length - 1);
            }
            Assert.NotNull(document.GetDocumentInfo().GetMoreInfo("BHomeSignatureSlotOwner")); Assert.NotNull(document.GetDocumentInfo().GetMoreInfo("BHomeSignatureSlotTenant"));
        }
        var output = Path.Combine(Environment.GetEnvironmentVariable("BHOME_CONTRACT_QA_DIR") ?? Path.GetTempPath(), "dynamic-main-workflow.pdf"); Directory.CreateDirectory(Path.GetDirectoryName(output)!); await File.WriteAllBytesAsync(output, pdf);
        var review = await owner.PostAsync($"{Root}/{draft.Id}/signing-review", null); await Success(review);
        var reviewed = (await review.Content.ReadFromJsonAsync<ContractDocumentView>())!;
        var reviewedBytes = await owner.GetByteArrayAsync($"{Root}/{draft.Id}/documents/{reviewed.Id}");
        using (var financialPdf = new iText.Kernel.Pdf.PdfDocument(new iText.Kernel.Pdf.PdfReader(new MemoryStream(reviewedBytes))))
            Assert.Contains(MainContractFinancialClauseBuilder.Heading, ContractPdfRendererTests.Text(financialPdf));
        var secondLocation = await Setup();
        using var secondStaff = host.CreateClient(); secondStaff.DefaultRequestHeaders.Authorization = secondLocation.Staff.DefaultRequestHeaders.Authorization;
        await Success(await owner.PutAsJsonAsync($"{api}/locations/{secondLocation.Location}/Main", new TemplateAssignmentInput(v2.Id, 0)));
        var shared = await Save(secondLocation with { Staff = secondStaff });
        Assert.Equal(v2.Id, (await bindings.ReadAsync(shared.Id, default))!.TemplateVersionId);

        Assert.Equal(System.Net.HttpStatusCode.NotFound, (await w.Outside.GetAsync($"{Root}/{draft.Id}")).StatusCode);
        await Success(await owner.DeleteAsync($"{api}/locations/{w.Location}/Main?expectedRevision=2"));
        var fallback = await Save(w, Input(w) with { StartDate = Today.AddYears(4), EndDate = Today.AddYears(5) });
        Assert.Equal("SystemDefault", (await bindings.ReadAsync(fallback.Id, default))!.TemplateSource);
        var bindingDb = services.ServiceProvider.GetRequiredService<BHome.Infrastructure.Persistence.Compact24.Compact24DbContext>();
        await Assert.ThrowsAsync<Npgsql.PostgresException>(() => bindingDb.Database.ExecuteSqlInterpolatedAsync($"UPDATE bhome_templates.main_bindings SET binding=CAST({"{}"} AS jsonb) WHERE contract_id={draft.Id}"));
        var key = await bindingDb.Database.SqlQuery<string>($"SELECT storage_key AS \"Value\" FROM bhome_templates.versions WHERE id={v2.Id}").SingleAsync();
        var objects = services.ServiceProvider.GetRequiredService<BHome.Application.Storage.IObjectStorage>();
        await objects.PutAsync(key, new MemoryStream([0, 1, 2]), 3, "application/octet-stream", default);
        Assert.False((await staff.PostAsync($"{Root}/{next.Id}/documents", null)).IsSuccessStatusCode);
        await objects.DeleteAsync(key, default);
        var missing = await staff.PostAsync($"{Root}/{next.Id}/documents", null); Assert.False(missing.IsSuccessStatusCode);
        Assert.Equal(v2.Id, (await bindings.ReadAsync(next.Id, default))!.TemplateVersionId);
        using var release = new HttpRequestMessage(HttpMethod.Post, $"{Root}/{draft.Id}/release") { Content = JsonContent.Create(new MainDraftReleaseInput(null, draft.Version, reviewed.Id, true, EmailSigning: true)) }; release.Headers.Add("Idempotency-Key", Guid.NewGuid().ToString()); await Success(await owner.SendAsync(release));
        var canonical = (await owner.GetFromJsonAsync<ContractDocumentView[]>($"/api/v1/contracts/{draft.Id}/previews"))!.Single();
        if (rentPaymentPeriods > 1)
        {
            var contractDb = services.ServiceProvider.GetRequiredService<BHome.Infrastructure.Persistence.Compact24.Compact24DbContext>();
            var batch = await contractDb.Database.SqlQuery<string>($"SELECT snapshot_hash AS \"Value\" FROM advance_rent_batches WHERE source_contract_id={draft.Id}").SingleAsync();
            Assert.Equal(canonical.SnapshotHash, batch);
        }
        Assert.Equal(reviewedBytes, await owner.GetByteArrayAsync($"/api/v1/contracts/{draft.Id}/previews/{canonical.Id}"));
    }
}
