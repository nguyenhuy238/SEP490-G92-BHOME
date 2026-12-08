using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using BHome.Application.Operations;
using BHome.Application.Storage;
using BHome.Infrastructure.Persistence.Compact24;
using iText.Kernel.Pdf;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace BHome.IntegrationTests.Compact24;

public sealed partial class Compact24NotificationMvpTests
{
    private sealed class EmploymentStorage : IObjectStorage
    {
        public ConcurrentDictionary<string, byte[]> Files { get; } = new();
        public bool FailNext;
        public async Task PutAsync(string key, Stream content, long length, string contentType, CancellationToken t)
        {
            using var buffer = new MemoryStream(); await content.CopyToAsync(buffer, t);
            Files[key] = buffer.ToArray();
            if (FailNext) { FailNext = false; throw new IOException("Synthetic interrupted upload"); }
        }
        public Task CopyToAsync(string key, Stream destination, CancellationToken t) =>
            Files.TryGetValue(key, out var bytes) ? destination.WriteAsync(bytes, t).AsTask() : throw new FileNotFoundException();
        public Task DeleteAsync(string key, CancellationToken t) { Files.TryRemove(key, out _); return Task.CompletedTask; }
    }

    private static byte[] EmploymentPdf()
    {
        using var buffer = new MemoryStream();
        using (var pdf = new PdfDocument(new PdfWriter(buffer))) pdf.AddNewPage();
        return buffer.ToArray();
    }

    private static async Task<HttpResponseMessage> UploadEmploymentDocument(HttpClient client, string route, Guid id,
        byte[] bytes, int order = 0, string name = "employment.pdf", string type = "application/pdf")
    {
        using var form = new MultipartFormDataContent();
        using var file = new ByteArrayContent(bytes); file.Headers.ContentType = new(type);
        form.Add(file, "file", name); form.Add(new StringContent(id.ToString()), "documentId");
        form.Add(new StringContent(order.ToString(System.Globalization.CultureInfo.InvariantCulture)), "sortOrder");
        return await client.PostAsync(route, form);
    }

    [CompactPostgresFact]
    public async Task StaffEmploymentDocumentsArePrivateRetryableBoundedAndRetainedAcrossPeriodChanges()
    {
        var w = await Seed(); var other = await Seed(); var store = new EmploymentStorage();
        await using var host = fixture.Factory!.WithWebHostBuilder(builder => builder.ConfigureTestServices(services =>
        {
            services.RemoveAll<IObjectStorage>(); services.AddSingleton<IObjectStorage>(store);
        }));
        using var owner = await Client(w.Owner, host); using var staff = await Client(w.Staff, host);
        using var otherStaff = await Client(other.Staff, host); using var tenant = await Client(w.Tenants[0], host);
        var account = $"/api/v1/staff/{w.Staff.Id}";
        var staffView = (await owner.GetFromJsonAsync<StaffView>(account))!;
        const decimal exactRate = 999999999999999999m;
        var terms = new EmploymentWrite("DOC-1", null, Today.AddMonths(-1), null, "Monthly", exactRate, "Active");
        var periodResult = await owner.PostAsJsonAsync(account + "/employments", new EmploymentPeriodCreate(staffView.AccountVersion, terms, "private audit reason"));
        periodResult.EnsureSuccessStatusCode();
        var updated = (await periodResult.Content.ReadFromJsonAsync<StaffView>())!;
        using (var ownerJson = JsonDocument.Parse(await owner.GetStringAsync(account)))
        {
            var rate = ownerJson.RootElement.GetProperty("employment").GetProperty("baseRate");
            Assert.Equal(JsonValueKind.Number, rate.ValueKind);
            Assert.Equal(exactRate, rate.GetDecimal());
        }
        var periodId = updated.Employment!.Id;
        var route = $"{account}/employments/{periodId}/documents";
        var pdf = EmploymentPdf(); var id = Guid.NewGuid(); var fileRoute = $"/api/v1/employment-documents/{id}";

        Assert.Equal(HttpStatusCode.Forbidden, (await UploadEmploymentDocument(staff, route, id, pdf)).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await UploadEmploymentDocument(owner, route, id, "fake pdf"u8.ToArray())).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await UploadEmploymentDocument(owner, route, id, pdf, name: "wrong.png", type: "image/png")).StatusCode);
        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, (await UploadEmploymentDocument(owner, route, id, new byte[10 * 1024 * 1024 + 1])).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await UploadEmploymentDocument(owner, $"/api/v1/staff/{other.Staff.Id}/employments/{periodId}/documents", id, pdf)).StatusCode);
        store.FailNext = true;
        Assert.Equal(HttpStatusCode.InternalServerError, (await UploadEmploymentDocument(owner, route, id, pdf, 4)).StatusCode);
        Assert.Empty((await owner.GetFromJsonAsync<EmploymentDocumentView[]>(route))!);
        Assert.Equal(HttpStatusCode.NotFound, (await owner.GetAsync(fileRoute + "/file")).StatusCode);

        var results = await Task.WhenAll(UploadEmploymentDocument(owner, route, id, pdf, 4), UploadEmploymentDocument(owner, route, id, pdf, 4));
        foreach (var result in results) Assert.True(result.IsSuccessStatusCode, await result.Content.ReadAsStringAsync());
        var document = (await results[0].Content.ReadFromJsonAsync<EmploymentDocumentView>())!;
        Assert.Equal(document, (await results[1].Content.ReadFromJsonAsync<EmploymentDocumentView>())!);
        Assert.Equal(id, document.Id); Assert.Equal("Active", document.Status); Assert.Equal(4, document.SortOrder);
        Assert.Single(store.Files);
        Assert.Equal(HttpStatusCode.Conflict, (await UploadEmploymentDocument(owner, route, id, pdf, 5)).StatusCode);
        var ownerPeriod = Assert.Single((await owner.GetFromJsonAsync<EmploymentPeriodView[]>(account + "/employments"))!);
        Assert.Single(ownerPeriod.History); Assert.Equal(document, Assert.Single(ownerPeriod.Documents!));
        Assert.Equal(exactRate, ownerPeriod.History[0].After!.BaseRate);
        var self = Assert.Single((await staff.GetFromJsonAsync<OwnEmploymentPeriodView[]>("/api/v1/account/employments"))!);
        Assert.Equal(exactRate, self.BaseRate);
        Assert.Equal(document, Assert.Single(self.Documents));
        var selfJson = await staff.GetStringAsync("/api/v1/account/employments");
        using (var parsed = JsonDocument.Parse(selfJson))
        {
            var rate = parsed.RootElement[0].GetProperty("baseRate");
            Assert.Equal(JsonValueKind.String, rate.ValueKind);
            Assert.Equal("999999999999999999", rate.GetString());
        }
        Assert.DoesNotContain("private audit reason", selfJson); Assert.DoesNotContain("objectKey", selfJson); Assert.DoesNotContain("sha256", selfJson);
        Assert.Equal(HttpStatusCode.Forbidden, (await tenant.GetAsync("/api/v1/account/employments")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await otherStaff.GetAsync(fileRoute + "/file")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await otherStaff.GetAsync(fileRoute + "/preview")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await tenant.GetAsync(fileRoute + "/file")).StatusCode);
        Assert.Equal(pdf, await staff.GetByteArrayAsync(fileRoute + "/file"));
        Assert.Contains("\"pageCount\":1", await staff.GetStringAsync(fileRoute + "/preview"));
        Assert.Equal(HttpStatusCode.BadRequest, (await staff.GetAsync(fileRoute + "/preview/pages/2")).StatusCode);
        var page = await staff.GetByteArrayAsync(fileRoute + "/preview/pages/1");
        Assert.True(page.AsSpan().StartsWith(new byte[] { 137, 80, 78, 71, 13, 10, 26, 10 }));
        var key = Assert.Single(store.Files.Keys); store.Files[key] = "tampered"u8.ToArray();
        Assert.Equal(HttpStatusCode.ServiceUnavailable, (await staff.GetAsync(fileRoute + "/file")).StatusCode);
        store.Files[key] = pdf;

        using (var image = new OpenCvSharp.Mat(20, 30, OpenCvSharp.MatType.CV_8UC3, OpenCvSharp.Scalar.White))
        {
            var pngId = Guid.NewGuid(); var jpegId = Guid.NewGuid();
            var png = image.ImEncode(".png"); var jpeg = image.ImEncode(".jpg");
            (await UploadEmploymentDocument(owner, route, pngId, png, 1, "document.png", "image/png")).EnsureSuccessStatusCode();
            (await UploadEmploymentDocument(owner, route, jpegId, jpeg, 2, "document.jpg", "image/jpeg")).EnsureSuccessStatusCode();
            Assert.Equal(png, await staff.GetByteArrayAsync($"/api/v1/employment-documents/{pngId}/file"));
            Assert.Equal(jpeg, await staff.GetByteArrayAsync($"/api/v1/employment-documents/{jpegId}/file"));
            Assert.Equal(HttpStatusCode.BadRequest, (await staff.GetAsync($"/api/v1/employment-documents/{pngId}/preview")).StatusCode);
        }
        for (var n = 0; n < 7; n++)
            (await UploadEmploymentDocument(owner, route, Guid.NewGuid(), pdf, n)).EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.Conflict, (await UploadEmploymentDocument(owner, route, Guid.NewGuid(), pdf)).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await owner.DeleteAsync(route + "/" + id)).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await owner.DeleteAsync(route + "/" + id)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await staff.GetAsync(fileRoute + "/file")).StatusCode);
        Assert.Equal(pdf, await owner.GetByteArrayAsync(fileRoute + "/file"));
        Assert.Equal("Archived", (await owner.GetFromJsonAsync<EmploymentDocumentView[]>(route))!.Single(d => d.Id == id).Status);
        var replacementId = Guid.NewGuid();
        (await UploadEmploymentDocument(owner, route, replacementId, pdf, 10)).EnsureSuccessStatusCode();
        Assert.Equal(11, store.Files.Count);
        var ended = terms with { EndDate = Today, Status = "Ended" };
        var close = await owner.PutAsJsonAsync(account, new StaffUpdate(updated.AccountVersion, updated.Email, "Synthetic staff", updated.Phone,
            updated.IsActive, ended, "End employment"));
        Assert.True(close.IsSuccessStatusCode, await close.Content.ReadAsStringAsync());
        Assert.Equal(HttpStatusCode.Conflict, (await UploadEmploymentDocument(owner, route, Guid.NewGuid(), pdf)).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await owner.DeleteAsync(route + "/" + replacementId)).StatusCode);
        var after = Assert.Single((await owner.GetFromJsonAsync<EmploymentPeriodView[]>(account + "/employments"))!);
        Assert.Equal(11, after.Documents!.Count); Assert.Equal(2, after.History.Count);
        Assert.Equal(exactRate, after.History[1].Before!.BaseRate);
        Assert.Equal(exactRate, after.History[1].After!.BaseRate);
        Assert.Equal(pdf, await staff.GetByteArrayAsync($"/api/v1/employment-documents/{replacementId}/file"));
        await using var scope = fixture.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
        Assert.Equal("{}", await db.Database.SqlQuery<string>($"SELECT reward_penalty_policy::text AS \"Value\" FROM staff_employments WHERE id={periodId}").SingleAsync());
    }
}
