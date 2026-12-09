using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Collections.Concurrent;
using BHome.Application.Contracts;
using BHome.Application.Notifications;
using BHome.Domain.TenantContracts;
using BHome.Infrastructure.Contracts;
using iText.Kernel.Geom;
using iText.Kernel.Pdf;
using iText.Kernel.Pdf.Canvas;
using iText.Signatures;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace BHome.IntegrationTests.Contracts;

public sealed partial class MainDraftApiTests
{
    private static async Task<HttpResponseMessage> UploadAppendix(HttpClient actor, Guid draftId, int version, byte[] bytes, Guid key, string name = "appendix.pdf")
    {
        using var content = new MultipartFormDataContent();
        content.Add(new StringContent(version.ToString(System.Globalization.CultureInfo.InvariantCulture)), "expectedVersion");
        using var file = new ByteArrayContent(bytes);
        file.Headers.ContentType = new MediaTypeHeaderValue("application/pdf");
        content.Add(file, "file", name);
        using var request = new HttpRequestMessage(HttpMethod.Post, $"{Root}/{draftId}/appendices") { Content = content };
        request.Headers.Add("Idempotency-Key", key.ToString());
        return await actor.SendAsync(request);
    }

    private static async Task<HttpResponseMessage> RemoveAppendix(HttpClient actor, Guid draftId, Guid fileId, int version, Guid key)
    {
        using var request = new HttpRequestMessage(HttpMethod.Delete, $"{Root}/{draftId}/appendices/{fileId}?expectedVersion={version}");
        request.Headers.Add("Idempotency-Key", key.ToString());
        return await actor.SendAsync(request);
    }

    private static byte[] AppendixFixture(float width)
    {
        using var output = new MemoryStream();
        using (var pdf = new PdfDocument(new PdfWriter(output)))
        {
            var page = pdf.AddNewPage(new PageSize(width, 600));
            new PdfCanvas(page).Rectangle(20, 40, 100, 150).Fill();
            pdf.GetDocumentInfo().SetMoreInfo(ContractSignatureSlots.Owner, "1;0.2;0.2;0.2");
        }
        return output.ToArray();
    }

    private sealed class AppendixSigningEmail : INotificationChannelProvider
    {
        internal ConcurrentQueue<ChannelMessage> Sent { get; } = new();
        public bool IsConfigured(string channel) => channel == "EMAIL";
        public bool SupportsIdempotency(string channel) => false;
        public Task<string> SendAsync(ChannelMessage message, CancellationToken t)
        {
            Sent.Enqueue(message);
            return Task.FromResult("synthetic-appendix-email:" + Guid.NewGuid());
        }
    }

    [Fact]
    public async Task AppendixMutationInvalidatesReviewAndReleasedPdfIncludesExactReviewedPages()
    {
        var w = await Setup();
        var tenant = await User("Tenant");
        var stranger = await User("Tenant");
        var email = new AppendixSigningEmail();
        await using var host = fixture.Factory.WithWebHostBuilder(b =>
        {
            b.ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["MainDraft:LibreOfficeContainerImage"] = "bhome/contract-converter:local",
                ["ContractWorkflow:SimulatedSigningEnabled"] = "false",
                ["ContractSigning:Methods:Otp"] = "true",
                ["ContractPdf:TemplateId"] = ContractPdfRendererTests.TemplateId,
                ["ContractSigning:InvitationLink:PublicOpenUrl"] = "https://bhome.example/open/sign-contract"
            }));
            b.ConfigureTestServices(s =>
            {
                s.RemoveAll<IContractSigningProvider>();
                s.AddScoped<IContractSigningProvider, ContractSigningRouter>();
                s.RemoveAll<INotificationChannelProvider>();
                s.AddSingleton<INotificationChannelProvider>(email);
            });
        });
        using var staff = InHost(host, w.Staff);
        using var owner = InHost(host, w.Owner);
        using var outside = InHost(host, w.Outside);
        using var signer = InHost(host, tenant.Client);
        using var otherTenant = InHost(host, stranger.Client);
        await using (var seed = host.Services.CreateAsyncScope())
        {
            var db = seed.ServiceProvider.GetFixturePersistence();
            var resident = await db.Set<Resident>().SingleAsync(r => r.Id == w.Resident);
            resident.TenantUserId = tenant.Id;
            await db.SaveChangesAsync();
        }
        var draft = await Save(w with { Staff = staff });
        var baseResponse = await staff.PostAsync($"{Root}/{draft.Id}/signing-review", null);
        await Success(baseResponse);
        var original = (await baseResponse.Content.ReadFromJsonAsync<ContractDocumentView>())!;
        using var originalPdf = new PdfDocument(new PdfReader(new MemoryStream(await staff.GetByteArrayAsync($"{Root}/{draft.Id}/documents/{original.Id}"))));
        var originalCount = originalPdf.GetNumberOfPages();
        var signatureSlot = originalPdf.GetDocumentInfo().GetMoreInfo(ContractSignatureSlots.Owner);
        var source = AppendixFixture(420);
        Assert.Equal(HttpStatusCode.Forbidden, (await UploadAppendix(signer, draft.Id, draft.Version, source, Guid.NewGuid())).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await UploadAppendix(outside, draft.Id, draft.Version, source, Guid.NewGuid())).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await UploadAppendix(staff, draft.Id, draft.Version, "%PDF-invalid"u8.ToArray(), Guid.NewGuid())).StatusCode);
        var key = Guid.NewGuid();
        var uploads = await Task.WhenAll(UploadAppendix(staff, draft.Id, draft.Version, source, key),
            UploadAppendix(staff, draft.Id, draft.Version, source, key));
        foreach (var uploaded in uploads) await Success(uploaded);
        var change = (await uploads[0].Content.ReadFromJsonAsync<MainDraftAppendixChange>())!;
        var concurrentReplay = (await uploads[1].Content.ReadFromJsonAsync<MainDraftAppendixChange>())!;
        Assert.Equal(draft.Version + 1, change.Version);
        var attachment = Assert.Single(change.Appendices);
        Assert.Equal(attachment.FileId, Assert.Single(concurrentReplay.Appendices).FileId);
        Assert.Equal(change.Version, concurrentReplay.Version);
        Assert.Equal(Convert.ToHexString(SHA256.HashData(source)), attachment.SourceHash);
        Assert.Equal(1, attachment.PageCount);
        var downloadRoute = $"{Root}/{draft.Id}/appendices/{attachment.FileId}";
        var normalized = await owner.GetByteArrayAsync(downloadRoute + $"?expectedVersion={change.Version}");
        Assert.Equal(attachment.FileHash, Convert.ToHexString(SHA256.HashData(normalized)));
        Assert.Equal(normalized, await staff.GetByteArrayAsync(downloadRoute + $"?expectedVersion={change.Version}"));
        Assert.Equal(HttpStatusCode.Forbidden, (await signer.GetAsync(downloadRoute + $"?expectedVersion={change.Version}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await outside.GetAsync(downloadRoute + $"?expectedVersion={change.Version}")).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await staff.GetAsync(downloadRoute + $"?expectedVersion={draft.Version}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await staff.GetAsync($"{Root}/{draft.Id}/appendices/{Guid.NewGuid()}?expectedVersion={change.Version}")).StatusCode);
        var replay = await UploadAppendix(staff, draft.Id, draft.Version, source, key);
        await Success(replay);
        Assert.Equal(change.Version, (await replay.Content.ReadFromJsonAsync<MainDraftAppendixChange>())!.Version);
        Assert.Equal(HttpStatusCode.Conflict, (await UploadAppendix(staff, draft.Id, change.Version, source, Guid.NewGuid())).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await staff.GetAsync($"{Root}/{draft.Id}/documents/{original.Id}")).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await Release(owner, draft.Id, new(tenant.Id, change.Version, original.Id, true), Guid.NewGuid())).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await RemoveAppendix(staff, draft.Id, attachment.FileId, draft.Version, Guid.NewGuid())).StatusCode);
        var race = await Task.WhenAll(UploadAppendix(staff, draft.Id, change.Version, AppendixFixture(430), Guid.NewGuid(), "remove.pdf"),
            UploadAppendix(staff, draft.Id, change.Version, AppendixFixture(440), Guid.NewGuid(), "remove-other.pdf"));
        var second = Assert.Single(race, response => response.IsSuccessStatusCode);
        Assert.Equal(HttpStatusCode.Conflict, Assert.Single(race, response => !response.IsSuccessStatusCode).StatusCode);
        await Success(second);
        var two = (await second.Content.ReadFromJsonAsync<MainDraftAppendixChange>())!;
        var removed = await RemoveAppendix(staff, draft.Id, two.Appendices[1].FileId, two.Version, Guid.NewGuid());
        await Success(removed);
        var current = (await removed.Content.ReadFromJsonAsync<MainDraftAppendixChange>())!;
        Assert.Equal(attachment.FileId, Assert.Single(current.Appendices).FileId);
        Assert.Equal(HttpStatusCode.NotFound, (await staff.GetAsync($"{Root}/{draft.Id}/appendices/{two.Appendices[1].FileId}?expectedVersion={current.Version}")).StatusCode);
        var saved = await Save(w with { Staff = staff }, draft.Input with { ExpectedVersion = current.Version }, id: draft.Id);
        Assert.Equal(attachment.FileId, Assert.Single(saved.Appendices!).FileId);
        var reviewResponse = await staff.PostAsync($"{Root}/{draft.Id}/signing-review", null);
        await Success(reviewResponse);
        var review = (await reviewResponse.Content.ReadFromJsonAsync<ContractDocumentView>())!;
        var reviewed = await staff.GetByteArrayAsync($"{Root}/{draft.Id}/documents/{review.Id}");
        using (var bundle = new PdfDocument(new PdfReader(new MemoryStream(reviewed))))
        using (var appendix = new PdfDocument(new PdfReader(new MemoryStream(normalized))))
        {
            Assert.Equal(originalCount + 1, bundle.GetNumberOfPages());
            Assert.Equal(420f, bundle.GetPage(originalCount + 1).GetPageSize().GetWidth());
            Assert.Equal(signatureSlot, bundle.GetDocumentInfo().GetMoreInfo(ContractSignatureSlots.Owner));
            Assert.True(bundle.GetPage(originalCount + 1).GetContentBytes().Length > 0);
            Assert.Equal(appendix.GetPage(1).GetContentBytes(), bundle.GetPage(originalCount + 1).GetContentBytes());
        }
        await Success(await Release(owner, draft.Id, new(tenant.Id, saved.Version, review.Id, true), Guid.NewGuid()));
        var previews = await signer.GetFromJsonAsync<ContractDocumentView[]>($"/api/v1/contracts/{draft.Id}/previews");
        var canonical = Assert.Single(previews!);
        Assert.Equal(reviewed, await signer.GetByteArrayAsync($"/api/v1/contracts/{draft.Id}/previews/{canonical.Id}"));
        Assert.Equal(HttpStatusCode.Conflict, (await RemoveAppendix(staff, draft.Id, attachment.FileId, saved.Version, Guid.NewGuid())).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await staff.GetAsync(downloadRoute + $"?expectedVersion={saved.Version}")).StatusCode);

        var contractRoute = $"/api/v1/contracts/{draft.Id}";
        async Task<HttpResponseMessage> SignRequest(HttpClient actor, string suffix, object input)
        {
            using var request = new HttpRequestMessage(HttpMethod.Post, contractRoute + suffix) { Content = JsonContent.Create(input) };
            request.Headers.Add("Idempotency-Key", Guid.NewGuid().ToString());
            return await actor.SendAsync(request);
        }
        var ownerSigned = await SignRequest(owner, "/signing", new SigningInput(Guid.Empty, Method: SigningMethods.OwnerSession, Consent: true));
        await Success(ownerSigned);
        Assert.Equal("Signed", (await ownerSigned.Content.ReadFromJsonAsync<SignatureView>())!.Status);
        var tenantRequested = await SignRequest(signer, "/signing", new SigningInput(Guid.Empty, Method: SigningMethods.Otp));
        await Success(tenantRequested);
        var otpMail = Assert.Single(email.Sent, m => m.EventType == "CONTRACT_SIGNING_OTP");
        var code = otpMail.Title[(otpMail.Title.LastIndexOf(' ') + 1)..];
        await Success(await SignRequest(signer, "/signing/otp/confirm", new SigningOtpConfirmation(code)));
        var final = await signer.GetByteArrayAsync(contractRoute + "/document");
        Assert.Equal(final, await owner.GetByteArrayAsync(contractRoute + "/document"));
        Assert.Equal(HttpStatusCode.Forbidden, (await outside.GetAsync(contractRoute + "/document")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await otherTenant.GetAsync(contractRoute + "/document")).StatusCode);
        using (var signedPdf = new PdfDocument(new PdfReader(new MemoryStream(final))))
        using (var reviewPdf = new PdfDocument(new PdfReader(new MemoryStream(reviewed))))
        {
            Assert.Equal(originalCount + 1, signedPdf.GetNumberOfPages());
            Assert.Equal(reviewPdf.GetPage(originalCount + 1).GetContentBytes(), signedPdf.GetPage(originalCount + 1).GetContentBytes());
            var signatures = new SignatureUtil(signedPdf);
            var names = signatures.GetSignatureNames();
            Assert.Equal(2, names.Count);
            Assert.All(names, name => Assert.True(signatures.ReadSignatureData(name).VerifySignatureIntegrityAndAuthenticity()));
            Assert.True(signatures.SignatureCoversWholeDocument(names[^1]));
        }
        // Fresh scoped clients retrieve persisted signed evidence, without rendering from current settings.
        using var reopened = InHost(host, tenant.Client);
        Assert.Equal(final, await reopened.GetByteArrayAsync(contractRoute + "/document"));
        var policy = (await owner.GetFromJsonAsync<MainContractSettings>($"{Root}/settings"))!;
        await Success(await owner.PutAsJsonAsync($"{Root}/settings", new MainContractSettingsInput(
            policy.OwnerSignerId, policy.EffectiveFrom, policy.EffectiveTo, policy.PaymentTerms,
            "Later configuration must not alter signed evidence.", policy.Owner, policy.Version)));
        Assert.Equal(final, await reopened.GetByteArrayAsync(contractRoute + "/document"));
    }

    [Fact]
    public async Task LegacyLocationSettingsValidateLocationAndPreparationUsesEffectiveRent()
    {
        var w = await Setup();
        var current = (await w.Owner.GetFromJsonAsync<MainContractSettings>($"{Root}/settings"))!;
        var locationRoute = $"{Root}/settings/{w.Location}";
        Assert.Equal(current, await w.Owner.GetFromJsonAsync<MainContractSettings>(locationRoute));
        var unknown = $"{Root}/settings/{Guid.NewGuid()}";
        var input = new MainContractSettingsInput(w.OwnerId, current.EffectiveFrom, current.EffectiveTo,
            "Thuê {{Contract.MonthlyRent}}; cọc {{Contract.SecurityDeposit}}.", current.AdditionalTerms, current.Owner, current.Version);
        Assert.Equal(HttpStatusCode.NotFound, (await w.Owner.GetAsync(unknown)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await w.Owner.PutAsJsonAsync(unknown, input)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await w.Staff.GetAsync(locationRoute)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await w.Staff.PutAsJsonAsync(locationRoute, input)).StatusCode);
        await Success(await w.Owner.PutAsJsonAsync(locationRoute, input));
        Assert.Equal(current.Version + 1, (await w.Owner.GetFromJsonAsync<MainContractSettings>($"{Root}/settings"))!.Version);
        var preparation = await w.Staff.GetFromJsonAsync<MainDraftPreparation>($"{Root}/preparation?roomId={w.Room}&representativeResidentId={w.Resident}&residentIds={w.Resident}&effectiveOn={Today:yyyy-MM-dd}&endDate={Today.AddYears(1):yyyy-MM-dd}");
        Assert.NotNull(preparation);
        Assert.Equal(3100000m, preparation.Charges.Single(p => p.ChargeCode == "RENT").Rate);
        Assert.Equal("Thuê 3.100.000; cọc 3.100.000.", preparation.PaymentTerms);
    }
}
