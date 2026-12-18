using System.Net.Http.Json;
using System.Security.Cryptography;
using BHome.Application.Contracts;
using BHome.Application.Notifications;
using BHome.Application.Ocr;
using BHome.Domain.PropertyManagement;
using BHome.Domain.TenantContracts;
using BHome.Infrastructure.Contracts;
using BHome.Infrastructure.Contracts.TemplateEngine;
using System.IO.Compression;
using System.Text.Json;
using BHome.Infrastructure.Persistence.Compact24.Migrations;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.AspNetCore.TestHost;

namespace BHome.IntegrationTests.Contracts;
public sealed partial class MainDraftApiTests
{
    internal async Task DynamicMainDraftPinsCustomVersionAndUsesRealPdf(int rentPaymentPeriods = 1, string? templatePath = null, bool configureCalendar = false, bool probePinnedLegacy = false)
    {
        var w = await Setup();
        if (configureCalendar || templatePath is null)
            await Success(await w.Owner.PutAsJsonAsync($"/api/v1/billing-automation/{w.Location}/schedule",
                new BHome.Application.Billing.LocationBillingScheduleWrite(24, 26, 0, 27, 0, 28, 0, 5, 1, 0, 0)));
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
        var structured = !probePinnedLegacy && templatePath is null && rentPaymentPeriods == 1;
        var tenant = structured ? await User("Tenant") : ((HttpClient Client, Guid Id)?)null;
        using var tenantClient = tenant?.Client;
        var email = new AppendixSigningEmail();
        using var host = fixture.Factory.WithWebHostBuilder(b =>
        {
            var settings = new Dictionary<string, string?>
            {
                ["MainDraft:DynamicTemplates:Enabled"] = "true",
                ["MainDraft:DynamicTemplates:OwnerLegalContentApproved"] = "true",
                ["MainDraft:LibreOfficeContainerImage"] = "bhome/contract-converter:local"
            };
            if (structured)
            {
                settings["ContractWorkflow:SimulatedSigningEnabled"] = "false";
                settings["ContractSigning:Methods:Otp"] = "true";
                settings["ContractPdf:TemplateId"] = ContractPdfRendererTests.TemplateId;
                settings["ContractSigning:InvitationLink:PublicOpenUrl"] = "https://bhome.example/open/sign-contract";
                b.ConfigureTestServices(s =>
                {
                    s.RemoveAll<IContractSigningProvider>();
                    s.AddScoped<IContractSigningProvider, ContractSigningRouter>();
                    s.RemoveAll<INotificationChannelProvider>();
                    s.AddSingleton<INotificationChannelProvider>(email);
                });
            }
            b.ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(settings));
        });
        using var owner = host.CreateClient(); owner.DefaultRequestHeaders.Authorization = w.Owner.DefaultRequestHeaders.Authorization;
        using var staff = host.CreateClient(); staff.DefaultRequestHeaders.Authorization = w.Staff.DefaultRequestHeaders.Authorization;
        w = w with { Owner = owner, Staff = staff };
        const string api = "/api/v1/contract-templates";
        var defaultBytes = await owner.GetByteArrayAsync(api + "/defaults/Main/file");
        var bytes = templatePath is not null ? await File.ReadAllBytesAsync(templatePath) : structured ? DynamicContractTemplatePdfTests.StructuredRowsTemplate(defaultBytes) : defaultBytes;
        Guid? memberId = null;
        if (structured)
        {
            await using var scope = host.Services.CreateAsyncScope();
            var db = scope.ServiceProvider.GetFixturePersistence();
            var representative = await db.Set<Resident>().SingleAsync(r => r.Id == w.Resident);
            representative.TenantUserId = tenant!.Value.Id;
            var member = new Resident { RoomId = w.Room, OwnerUserId = w.OwnerId, DisplayLabel = "SYNTHETIC TABLE MEMBER", ResidentType = ResidentType.CoOccupant, VerificationStatus = IdentityVerificationStatus.Verified };
            var identity = JsonSerializer.SerializeToUtf8Bytes(new IdentityConfirmation(true, "000000000124", "THÀNH VIÊN BẢNG KIỂM THỬ", new(2000, 1, 1), "Địa chỉ kiểm thử", null, null, null, new(2021, 1, 1), null));
            try { member.IdentityData = JsonSerializer.Serialize(scope.ServiceProvider.GetRequiredService<IIdentityProtection>().Encrypt(identity, new(w.OwnerId, member.Id))); }
            finally { CryptographicOperations.ZeroMemory(identity); }
            memberId = member.Id;
            db.AddRange(
                member,
                new BillingPolicy { LocationId = w.Location, Category = ChargeCategory.ServiceFee, ChargeCode = "TEST_ROOM_FEE", Name = "Internet kiểm thử", Rate = 123000m, Method = ChargingMethod.FixedPerRoomPerMonth, EffectiveFrom = Today.AddDays(-1) },
                new BillingPolicy { LocationId = w.Location, Category = ChargeCategory.ServiceFee, ChargeCode = "TEST_PERSON_FEE", Name = "Vệ sinh kiểm thử", Rate = 57000m, Method = ChargingMethod.FixedPerPersonPerMonth, EffectiveFrom = Today.AddDays(-1) });
            await db.SaveChangesAsync();
        }
        async Task<HttpResponseMessage> Upload(string url) { using var form = new MultipartFormDataContent(); form.Add(new StringContent("Synthetic Main workflow"), "name"); form.Add(new ByteArrayContent(bytes), "file", "main.docx"); return await owner.PostAsync(url, form); }
        var created = await Upload(api + "/Main"); await Success(created); var library = (await created.Content.ReadFromJsonAsync<ManagedContractTemplateView>())!;
        async Task Confirm(ContractTemplateVersionView v)
        {
            var result = await owner.PostAsync($"{api}/versions/{v.Id}/preview", null); await Success(result); var preview = (await result.Content.ReadFromJsonAsync<TemplatePreviewView>())!;
            await owner.GetByteArrayAsync($"{api}/versions/{v.Id}/preview"); await Success(await owner.PostAsJsonAsync($"{api}/versions/{v.Id}/confirm", new TemplateConfirmation(preview.TemplateHash, preview.PreviewHash, true, true)));
        }
        var v1 = Assert.Single(library.Versions); await Confirm(v1);
        if (probePinnedLegacy)
        {
            // Seed a historical bad version + previously pinned contract exclusively in this
            // disposable fixture. Insert fresh records; never disable immutability triggers.
            await using var scope = host.Services.CreateAsyncScope(); var db = scope.ServiceProvider.GetFixturePersistence();
            var legacyObjects = scope.ServiceProvider.GetRequiredService<BHome.Application.Storage.IObjectStorage>();
            using var buffer = new MemoryStream(); buffer.Write(bytes);
            using (var zip = new System.IO.Compression.ZipArchive(buffer, System.IO.Compression.ZipArchiveMode.Update, true))
            {
                var entry = zip.GetEntry("word/document.xml")!; var xml = BHome.Infrastructure.Contracts.TemplateEngine.DocxTemplateValidator.Read(entry);
                var word = BHome.Infrastructure.Contracts.TemplateEngine.DocxTemplateValidator.W;
                xml.Root!.Element(word + "body")!.AddFirst(new System.Xml.Linq.XElement(word + "p", new System.Xml.Linq.XElement(word + "r", new System.Xml.Linq.XElement(word + "t", "Ngày cấp CCCD người thuê: {{Tenant.CitizenNumber}}"))));
                using var stream = entry.Open(); stream.SetLength(0); xml.Save(stream);
            }
            var badBytes = buffer.ToArray(); var badHash = Convert.ToHexString(SHA256.HashData(badBytes)); var badId = Guid.NewGuid();
            var legacyKey = "synthetic-task5-legacy/" + badId + "/source.docx";
            await legacyObjects.PutAsync(legacyKey, new MemoryStream(badBytes), badBytes.Length, "application/vnd.openxmlformats-officedocument.wordprocessingml.document", default);
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                INSERT INTO bhome_templates.versions(id,template_id,version_number,original_filename,storage_key,file_size,sha256,validation,status,preview_key,preview_hash,preview_size,preview_viewed_by,preview_viewed_at,created_at,confirmed_at,confirmed_by,history)
                SELECT {badId},template_id,2,'synthetic-legacy.docx',{legacyKey},{badBytes.Length},{badHash},validation,'Archived',{legacyKey + ".preview"},preview_hash,preview_size,preview_viewed_by,preview_viewed_at,created_at,confirmed_at,confirmed_by,history
                FROM bhome_templates.versions WHERE id={v1.Id}
                """);
            var binding = new DynamicMainTemplateBinding.Binding(library.Id, badId, 2, badHash, 1, 1, "Custom", w.Location, Today, "Main");
            var encoded = scope.ServiceProvider.GetRequiredService<BHome.Application.Ocr.IIdentityProtection>()
                .Encrypt(System.Text.Encoding.UTF8.GetBytes("{}"), new(w.OwnerId, legacy.Id));
            var state = System.Text.Json.JsonSerializer.Serialize(encoded); var bindingJson = System.Text.Json.JsonSerializer.Serialize(binding);
            await db.Database.ExecuteSqlInterpolatedAsync($"INSERT INTO bhome_templates.main_bindings(contract_id,owner_id,binding,render_state,recorded_by) VALUES({legacy.Id},{w.OwnerId},CAST({bindingJson} AS jsonb),{state},{w.OwnerId})");
            var adapter = scope.ServiceProvider.GetRequiredService<DynamicMainTemplateBinding>();
            var contract = await db.Set<BHome.Domain.TenantContracts.Contract>().SingleAsync(c => c.Id == legacy.Id);
            var error = await Assert.ThrowsAsync<ContractException>(() => adapter.ProcessContractAsync(contract, true, default));
            Assert.Contains("placeholder_semantic_mismatch", error.Code);
            Assert.Equal(binding, await adapter.ReadAsync(legacy.Id, default));
            Assert.Equal(badBytes, await adapter.SourceAsync(binding, default));
            var documents = await staff.PostAsync($"{Root}/{legacy.Id}/documents", null);
            Assert.Equal(System.Net.HttpStatusCode.Conflict, documents.StatusCode);
            var documentError = await documents.Content.ReadAsStringAsync();
            Assert.True(documentError.Contains("placeholder_semantic_mismatch", StringComparison.Ordinal), documentError);
            Assert.Equal(binding, await adapter.ReadAsync(legacy.Id, default));
            var report = Path.Combine(Environment.GetEnvironmentVariable("BHOME_CONTRACT_QA_DIR") ?? Path.Combine(Path.GetTempPath(), "bhome-contract-qa", legacy.Id.ToString("N")), "pinned-legacy-semantic.json");
            Directory.CreateDirectory(Path.GetDirectoryName(report)!);
            await File.WriteAllTextAsync(report, System.Text.Json.JsonSerializer.Serialize(new { syntheticHistoricalFixture = true, status = "Archived", runtimeBlocked = true, documentsHttp = (int)documents.StatusCode, hashUnchanged = true, bindingUnchanged = true }));
            return;
        }
        await Success(await owner.PutAsJsonAsync($"{api}/locations/{w.Location}/Main", new TemplateAssignmentInput(v1.Id, 0)));
        var draftKey = Guid.NewGuid();
        var input = Input(w) with { RentPaymentPeriods = rentPaymentPeriods, ResidentIds = memberId is { } id ? [w.Resident, id] : [w.Resident] };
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
        if (structured)
        {
            using var docx = new ZipArchive(new MemoryStream(await staff.GetByteArrayAsync($"{Root}/{draft.Id}/documents/{docs.Docx.Id}")));
            var ns = DocxTemplateValidator.W;
            var xml = DocxTemplateValidator.Read(docx.GetEntry("word/document.xml")!);
            var rows = xml.Descendants(ns + "tr").Select(row => row.Elements(ns + "tc").Select(DocxTemplateValidator.Text).ToArray()).ToArray();
            Assert.Single(rows, row => row.SequenceEqual(new[] { "Internet kiểm thử", "123.000", "phòng/tháng", "Cố định" }));
            Assert.Single(rows, row => row.SequenceEqual(new[] { "Vệ sinh kiểm thử", "57.000", "người/tháng", "Theo số cư dân thực tế" }));
            Assert.Single(rows, row => row.SequenceEqual(new[] { "1", "THÀNH VIÊN BẢNG KIỂM THỬ" }));
        }
        using (var document = new iText.Kernel.Pdf.PdfDocument(new iText.Kernel.Pdf.PdfReader(new MemoryStream(pdf))))
        {
            var text = string.Concat(Enumerable.Range(1, document.GetNumberOfPages()).Select(n => iText.Kernel.Pdf.Canvas.Parser.PdfTextExtractor.GetTextFromPage(document.GetPage(n))));
            Assert.Contains("3.100.000", text); Assert.DoesNotContain("{{", text); Assert.DoesNotContain("BHOMEANCHOR", text);
            if (structured)
            {
                Assert.Contains("Internet kiểm thử", text);
                Assert.Contains("123.000", text);
                Assert.Contains("Vệ sinh kiểm thử", text);
                Assert.Contains("57.000", text);
                Assert.Contains("phòng/tháng", text);
                Assert.Contains("người/tháng", text);
                Assert.Contains("Theo số cư dân thực tế", System.Text.RegularExpressions.Regex.Replace(text, @"\s+", " "));
                Assert.Contains("THÀNH VIÊN BẢNG KIỂM THỬ", System.Text.RegularExpressions.Regex.Replace(text, @"\s+", " "));
            }
            if (rentPaymentPeriods > 1)
            {
                var normalized = System.Text.RegularExpressions.Regex.Replace(text, @"\s+", " ");
                Assert.Contains($"Thanh toán tiền thuê {rentPaymentPeriods} kỳ", normalized);
                Assert.DoesNotContain("Thanh toán tiền thuê 3 kỳ", normalized);
                Assert.Contains("Tổng thanh toán 15.500.000", normalized);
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
        if (configureCalendar || templatePath is null)
            await Success(await owner.PutAsJsonAsync($"/api/v1/billing-automation/{secondLocation.Location}/schedule",
                new BHome.Application.Billing.LocationBillingScheduleWrite(24, 26, 0, 27, 0, 28, 0, 5, 1, 0, 0)));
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
        if (structured)
        {
            // A synthetic preview accepts the fixed amount, but the actual room
            // has a different effective rent. Warning consent cannot override it.
            // Exercise binding before release locks the room for the Owner signature.
            using var buffer = new MemoryStream();
            buffer.Write(defaultBytes);
            using (var zip = new ZipArchive(buffer, ZipArchiveMode.Update, true))
            {
                var entry = zip.GetEntry("word/document.xml")!;
                var xml = DocxTemplateValidator.Read(entry);
                var ns = DocxTemplateValidator.W;
                const string token = "{{Contract.MonthlyRent}}";
                var paragraph = Assert.Single(xml.Descendants(ns + "p"), p => DocxTemplateValidator.Text(p).Contains(token, StringComparison.Ordinal));
                DocxPlaceholderProcessor.Replace(paragraph, DocxTemplateValidator.Text(paragraph).IndexOf(token, StringComparison.Ordinal), token.Length, "9.999.000");
                using var target = entry.Open(); target.SetLength(0); xml.Save(target);
            }
            bytes = buffer.ToArray();
            var fixedUpload = await Upload($"{api}/{library.Id}/versions");
            await Success(fixedUpload);
            var fixedVersion = (await fixedUpload.Content.ReadFromJsonAsync<ContractTemplateVersionView>())!;
            Assert.Equal("Validated", fixedVersion.Status);
            Assert.Contains(fixedVersion.Validation, issue => issue.Code == "document_fixed_amount" && issue.Severity == "Warning" && !issue.Blocking);
            var fixedPreviewResponse = await owner.PostAsync($"{api}/versions/{fixedVersion.Id}/preview", null);
            await Success(fixedPreviewResponse);
            var fixedPreview = (await fixedPreviewResponse.Content.ReadFromJsonAsync<TemplatePreviewView>())!;
            await owner.GetByteArrayAsync($"{api}/versions/{fixedVersion.Id}/preview");
            await Success(await owner.PostAsJsonAsync($"{api}/versions/{fixedVersion.Id}/confirm", new TemplateConfirmation(fixedPreview.TemplateHash, fixedPreview.PreviewHash, true, true, WarningsAccepted: true)));
            await Success(await owner.PutAsJsonAsync($"{api}/locations/{w.Location}/Main", new TemplateAssignmentInput(fixedVersion.Id, 0)));
            var rejectedInput = Input(w) with { StartDate = Today.AddYears(6), EndDate = Today.AddYears(7) };
            using var rejectedRequest = new HttpRequestMessage(HttpMethod.Post, Root) { Content = JsonContent.Create(rejectedInput) };
            rejectedRequest.Headers.Add("Idempotency-Key", Guid.NewGuid().ToString());
            var rejected = await staff.SendAsync(rejectedRequest);
            var rejectionBody = await rejected.Content.ReadAsStringAsync();
            Assert.True(rejected.StatusCode == System.Net.HttpStatusCode.Conflict &&
                rejectionBody.Contains("contract_template_document_data_conflict", StringComparison.Ordinal),
                $"Expected HTTP 409 contract_template_document_data_conflict; actual HTTP {(int)rejected.StatusCode}: {rejectionBody}");
            await using var scope = host.Services.CreateAsyncScope();
            var db = scope.ServiceProvider.GetFixturePersistence();
            Assert.False(await db.Set<Contract>().AnyAsync(c => c.RoomId == w.Room && c.StartDate == rejectedInput.StartDate));
        }
        using var release = new HttpRequestMessage(HttpMethod.Post, $"{Root}/{draft.Id}/release") { Content = JsonContent.Create(new MainDraftReleaseInput(tenant?.Id, draft.Version, reviewed.Id, true, EmailSigning: !structured)) }; release.Headers.Add("Idempotency-Key", Guid.NewGuid().ToString()); await Success(await owner.SendAsync(release));
        var canonical = (await owner.GetFromJsonAsync<ContractDocumentView[]>($"/api/v1/contracts/{draft.Id}/previews"))!.Single();
        if (rentPaymentPeriods > 1)
        {
            var contractDb = services.ServiceProvider.GetRequiredService<BHome.Infrastructure.Persistence.Compact24.Compact24DbContext>();
            var batch = await contractDb.Database.SqlQuery<string>($"SELECT snapshot_hash AS \"Value\" FROM advance_rent_batches WHERE source_contract_id={draft.Id}").SingleAsync();
            Assert.Equal(canonical.SnapshotHash, batch);
        }
        Assert.Equal(reviewedBytes, await owner.GetByteArrayAsync($"/api/v1/contracts/{draft.Id}/previews/{canonical.Id}"));
        if (structured)
        {
            using var signer = InHost(host, tenant!.Value.Client);
            var contractRoute = $"/api/v1/contracts/{draft.Id}";
            Assert.Equal(reviewedBytes, await signer.GetByteArrayAsync($"{contractRoute}/previews/{canonical.Id}"));
            async Task<HttpResponseMessage> SignRequest(HttpClient actor, string suffix, object payload)
            {
                using var request = new HttpRequestMessage(HttpMethod.Post, contractRoute + suffix) { Content = JsonContent.Create(payload) };
                request.Headers.Add("Idempotency-Key", Guid.NewGuid().ToString());
                return await actor.SendAsync(request);
            }
            var ownerSigned = await SignRequest(owner, "/signing", new SigningInput(Guid.Empty, Method: SigningMethods.OwnerSession, Consent: true));
            await Success(ownerSigned);
            Assert.Equal("Signed", (await ownerSigned.Content.ReadFromJsonAsync<SignatureView>())!.Status);
            await Success(await SignRequest(signer, "/signing", new SigningInput(Guid.Empty, Method: SigningMethods.Otp)));
            var otpMail = Assert.Single(email.Sent, m => m.EventType == "CONTRACT_SIGNING_OTP");
            var code = otpMail.Title[(otpMail.Title.LastIndexOf(' ') + 1)..];
            await Success(await SignRequest(signer, "/signing/otp/confirm", new SigningOtpConfirmation(code)));
            var final = await signer.GetByteArrayAsync(contractRoute + "/document");
            Assert.Equal(final, await owner.GetByteArrayAsync(contractRoute + "/document"));
            using var signedPdf = new iText.Kernel.Pdf.PdfDocument(new iText.Kernel.Pdf.PdfReader(new MemoryStream(final)));
            using var reviewPdf = new iText.Kernel.Pdf.PdfDocument(new iText.Kernel.Pdf.PdfReader(new MemoryStream(reviewedBytes)));
            Assert.Equal(reviewPdf.GetNumberOfPages(), signedPdf.GetNumberOfPages());
            var finalText = System.Text.RegularExpressions.Regex.Replace(ContractPdfRendererTests.Text(signedPdf), @"\s+", " ");
            foreach (var value in new[] { "Internet kiểm thử", "123.000", "phòng/tháng", "Vệ sinh kiểm thử", "57.000", "người/tháng", "Theo số cư dân thực tế", "THÀNH VIÊN BẢNG KIỂM THỬ" })
                Assert.Contains(value, finalText);
            var signatures = new iText.Signatures.SignatureUtil(signedPdf);
            var names = signatures.GetSignatureNames();
            Assert.Equal(2, names.Count);
            Assert.All(names, name => Assert.True(signatures.ReadSignatureData(name).VerifySignatureIntegrityAndAuthenticity()));
            Assert.True(signatures.SignatureCoversWholeDocument(names[^1]));
        }
    }
}
