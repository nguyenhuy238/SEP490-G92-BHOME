using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.RegularExpressions;
using BHome.Application.Contracts;
using BHome.Application.IdentityAccess;
using BHome.Application.Jobs;
using BHome.Application.Notifications;
using BHome.Application.Storage;
using BHome.Domain.TenantContracts;
using BHome.Infrastructure.Persistence.Compact24;
using BHome.Infrastructure.Contracts;
using iText.Kernel.Pdf;
using iText.Kernel.Pdf.Canvas.Parser;
using iText.Kernel.Pdf.Canvas.Parser.Data;
using iText.Kernel.Pdf.Canvas.Parser.Listener;
using iText.Signatures;
using BHome.LocalDevelopment;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace BHome.IntegrationTests.Compact24;

public sealed class AnonymousSigningTests(Compact24Fixture fixture) : IClassFixture<Compact24Fixture>
{
    private static readonly string IdentityTestKey = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32));
    internal string? LiveRecipient { get; init; }
    private sealed class Diagnostic : Microsoft.AspNetCore.Diagnostics.IExceptionHandler
    {
        public static ConcurrentQueue<string> Errors { get; } = new();
        public ValueTask<bool> TryHandleAsync(Microsoft.AspNetCore.Http.HttpContext context, Exception e, CancellationToken t)
        { if (e is not ContractException) Errors.Enqueue(e.ToString()); return ValueTask.FromResult(false); }
    }
    private sealed class Delivery : INotificationChannelProvider, IPasswordResetDelivery
    {
        public Func<ChannelMessage, CancellationToken, Task<string>>? LiveSend { get; set; }
        public ConcurrentQueue<ChannelMessage> Messages { get; } = new();
        public ConcurrentDictionary<Guid, string> AccountTokens { get; } = new();
        public int AccountSendCount { get; private set; }
        public bool IsAvailable => true;
        public bool IsConfigured(string channel) => channel == "EMAIL";
        public bool SupportsIdempotency(string channel) => true;
        public async Task<string> SendAsync(ChannelMessage message, CancellationToken t)
        {
            Messages.Enqueue(message);
            return LiveSend is null ? "test-only" : await LiveSend(message, t);
        }
        public Task SendAsync(Guid id, string destination, string token, CancellationToken t) { AccountTokens[id] = token; AccountSendCount++; return Task.CompletedTask; }
    }
    private static DateOnly Today => DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeBySystemTimeZoneId(DateTimeOffset.UtcNow, "Asia/Ho_Chi_Minh").DateTime);
    private static async Task<HttpResponseMessage> Post(HttpClient client, string path, object input, Guid? key = null)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, path) { Content = JsonContent.Create(input) };
        request.Headers.Add("Idempotency-Key", (key ?? Guid.NewGuid()).ToString()); return await client.SendAsync(request);
    }
    private static async Task<T> Result<T>(HttpResponseMessage response)
    {
        Assert.True(response.IsSuccessStatusCode, $"{response.StatusCode}: {await response.Content.ReadAsStringAsync()} {string.Join("\n", Diagnostic.Errors.TakeLast(1))}");
        return (await response.Content.ReadFromJsonAsync<T>())!;
    }
    private static async Task SignOwnerWithOtp(HttpClient owner, HttpClient staff, string path, Delivery delivery, bool retiredUpload = false, bool ownerSession = false)
    {
        var before = await owner.GetFromJsonAsync<ContractView>(path);
        Assert.Equal("PendingSigning", before!.Status);
        var tenantPdf = await owner.GetByteArrayAsync(path + "/document");
        Assert.Equal(HttpStatusCode.Forbidden, (await Post(staff, path + "/signing", new SigningInput(Guid.Empty, Method: SigningMethods.Otp))).StatusCode);
        if (retiredUpload)
        {
            var rejected = await Post(owner, path + "/signing", new SigningInput(Guid.Empty, Method: SigningMethods.UploadProof));
            Assert.Equal(HttpStatusCode.BadRequest, rejected.StatusCode);
            Assert.Contains("signing_method_invalid", await rejected.Content.ReadAsStringAsync());
            Assert.Equal(HttpStatusCode.NotFound, (await owner.GetAsync(path + "/signing/upload-source")).StatusCode);
            using var request = new HttpRequestMessage(HttpMethod.Put, path + "/signing/upload") { Content = new ByteArrayContent(tenantPdf) };
            request.Content.Headers.ContentType = new("application/pdf");
            request.Headers.Add("Idempotency-Key", Guid.NewGuid().ToString());
            Assert.Equal(HttpStatusCode.NotFound, (await owner.SendAsync(request)).StatusCode);
            var unchanged = (await owner.GetFromJsonAsync<ContractView>(path))!;
            Assert.Equal(before.Status, unchanged.Status);
            Assert.Equal(before.Signatures.Count, unchanged.Signatures.Count);
            Assert.Equal(tenantPdf, await owner.GetByteArrayAsync(path + "/document"));
            ownerSession = true;
        }
        var requestKey = Guid.NewGuid();
        if (ownerSession)
        {
            var input = new SigningInput(Guid.Empty, Method: SigningMethods.OwnerSession, Consent: true);
            Assert.Equal(HttpStatusCode.Forbidden, (await Post(staff, path + "/signing", input)).StatusCode);
            Assert.Equal(HttpStatusCode.BadRequest, (await Post(owner, path + "/signing", input with { Consent = false })).StatusCode);
            // Exercise conversion of a legacy OTP prompt without touching the accepted representative PDF.
            if (!retiredUpload)
                await Result<SignatureView>(await Post(owner, path + "/signing", new SigningInput(Guid.Empty, Method: SigningMethods.Otp)));
            var otpCount = delivery.Messages.Count(m => m.EventType == "CONTRACT_SIGNING_OTP");
            var immediate = await Result<SignatureView>(await Post(owner, path + "/signing", input, requestKey));
            Assert.Equal("Signed", immediate.Status);
            Assert.Equal(SigningMethods.OwnerSession, immediate.Method);
            var repeated = await Result<SignatureView>(await Post(owner, path + "/signing", input, requestKey));
            Assert.Equal(immediate.Id, repeated.Id);
            Assert.Equal(otpCount, delivery.Messages.Count(m => m.EventType == "CONTRACT_SIGNING_OTP"));
            var done = (await owner.GetFromJsonAsync<ContractView>(path))!;
            Assert.Equal("PendingActivation", done.Status); Assert.Null(done.ActivatedAt);
            Assert.Single(done.Signatures, s => s.Status == "Signed");
            Assert.Equal(HttpStatusCode.Conflict, (await Post(owner, path + "/signing", input)).StatusCode);
            var statusNow = (await owner.GetFromJsonAsync<InternalSigningStatus>(path + "/internal-signing"))!;
            Assert.True(statusNow.CanContinue); Assert.NotNull(statusNow.OwnerAcceptedAt);
            var final = await owner.GetByteArrayAsync(path + "/document");
            Assert.True(final.AsSpan(0, tenantPdf.Length).SequenceEqual(tenantPdf));
            using var document = new PdfDocument(new PdfReader(new MemoryStream(final)));
            var signatures = new SignatureUtil(document);
            var field = Assert.Single(signatures.GetSignatureNames());
            Assert.True(signatures.ReadSignatureData(field).VerifySignatureIntegrityAndAuthenticity());
            Assert.True(signatures.SignatureCoversWholeDocument(field));
            return;
        }
        var started = await Result<SignatureView>(await Post(owner, path + "/signing", new SigningInput(Guid.Empty, Method: SigningMethods.Otp), requestKey));
        var replay = await Result<SignatureView>(await Post(owner, path + "/signing", new SigningInput(Guid.Empty, Method: SigningMethods.Otp), requestKey));
        Assert.Equal(started.Id, replay.Id);
        var mail = delivery.Messages.Last(m => m.EventType == "CONTRACT_SIGNING_OTP");
        var code = mail.Title[(mail.Title.LastIndexOf(' ') + 1)..];
        var wrong = code == "000000" ? "111111" : "000000";
        Assert.Equal(HttpStatusCode.BadRequest, (await Post(owner, path + "/signing/otp/confirm", new SigningOtpConfirmation(wrong))).StatusCode);
        var key = Guid.NewGuid();
        var signed = await Result<ContractView>(await Post(owner, path + "/signing/otp/confirm", new SigningOtpConfirmation(code), key));
        Assert.Equal("PendingActivation", signed.Status);
        Assert.Null(signed.ActivatedAt);
        Assert.Null(signed.TenantUserId);
        Assert.Equal("Signed", Assert.Single(signed.Signatures).Status);
        (await Post(owner, path + "/signing/otp/confirm", new SigningOtpConfirmation(code), key)).EnsureSuccessStatusCode();
        var status = (await owner.GetFromJsonAsync<InternalSigningStatus>(path + "/internal-signing"))!;
        Assert.NotNull(status.TenantAcceptedAt); Assert.NotNull(status.OwnerAcceptedAt); Assert.True(status.CanContinue);
        var finalPdf = await owner.GetByteArrayAsync(path + "/document");
        Assert.True(finalPdf.AsSpan(0, tenantPdf.Length).SequenceEqual(tenantPdf));
        using var pdf = new PdfDocument(new PdfReader(new MemoryStream(finalPdf)));
        var util = new SignatureUtil(pdf);
        var name = Assert.Single(util.GetSignatureNames());
        Assert.True(util.ReadSignatureData(name).VerifySignatureIntegrityAndAuthenticity());
        Assert.True(util.SignatureCoversWholeDocument(name));
    }
    [CompactPostgresFact]
    public async Task AnonymousOtpDrawnAcceptanceRequiresExactPdfThenOwnerAndDepositBeforeAtomicAccountsAndOneTimePassword()
        => await AnonymousMainWorkflow();
    [CompactPostgresFact]
    public async Task HouseholdMemberWithoutCccdPersistsThroughSigningActivationAndRepresentativeLoginWithoutAnotherAccount()
    {
        await using var isolated = new Compact24Fixture();
        await isolated.InitializeAsync();
        await new AnonymousSigningTests(isolated).AnonymousMainWorkflow(householdMembers: true);
    }

    [CompactPostgresFact]
    public async Task MainOwnerSessionSignsAcceptedPdfWithoutAnotherOtp()
    {
        await using var isolated = new Compact24Fixture();
        await isolated.InitializeAsync();
        await new AnonymousSigningTests(isolated).AnonymousMainWorkflow(ownerSession: true);
    }

    [CompactPostgresFact]
    public async Task EmailsStayOnInvitationUntilMainActivationAndDoNotReserveDraftProfiles()
    {
        await using var isolated = new Compact24Fixture();
        await isolated.InitializeAsync();
        await new AnonymousSigningTests(isolated).AnonymousMainWorkflow(ownerSession: true, deferredContacts: true);
    }

    private async Task AnonymousMainWorkflow(bool ownerSession = false, bool deferredContacts = false, bool householdMembers = false)
    {
        var delivery = new Delivery();
        using var host = fixture.Factory!.WithWebHostBuilder(b =>
        {
            b.ConfigureAppConfiguration((_, c) => c.AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["MainDraft:LibreOfficeContainerImage"] = "bhome/contract-converter:local",
                ["IdentityProtection:ActiveEncryptionVersion"] = "test",
                ["IdentityProtection:EncryptionKeys:test"] = IdentityTestKey,
                ["AnonymousSigning:OtpHmacKey"] = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32)),
                // Development can keep other notifications in Sandbox while SMTP is configured.
                // Delivery below is explicitly replaced; these synthetic credentials never leave the test host.
                ["NotificationChannels:Mode"] = "Sandbox",
                ["Email:Enabled"] = "true",
                ["Email:Username"] = "sender@example.invalid",
                ["Email:FromEmail"] = "sender@example.invalid",
                ["Email:AppPassword"] = "synthetic-password",
                // The injected fake delivery captures messages; SMTP cannot send outside this sentinel allowlist.
                ["Email:AllowedRecipients:0"] = "sender@example.invalid",
                ["ContractPdf:TemplateId"] = "main-contract-development-v1",
                ["ContractSigning:Methods:Otp"] = "true"
            }));
            b.ConfigureTestServices(s =>
            {

                s.Insert(0, ServiceDescriptor.Singleton<Microsoft.AspNetCore.Diagnostics.IExceptionHandler, Diagnostic>());
                s.AddSingleton<IObjectStorage>(new Compact24WorkflowFixture.TestObjectStorage());
                s.RemoveAll<INotificationChannelProvider>(); s.AddSingleton<INotificationChannelProvider>(delivery);
                s.RemoveAll<IContractSigningProvider>(); s.AddScoped<IContractSigningProvider, ContractSigningRouter>();
                s.RemoveAll<IPasswordResetDelivery>(); s.AddSingleton<IPasswordResetDelivery>(delivery);
            });
        });
        await Compact24SampleSeed.RunAsync(host.Services, "Development", WorkflowTestUsers.Password);
        using var owner = host.CreateClient(); using var staff = host.CreateClient(); using var anonymous = host.CreateClient();
        async Task Login(HttpClient client, string email, string password)
        {
            var login = await Result<LoginResult>(await client.PostAsJsonAsync("/api/v1/auth/login", new { email, password }));
            client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", login.AccessToken);
        }
        await Login(owner, "owner.sample@example.invalid", WorkflowTestUsers.Password);
        await Login(staff, "staff.sample@example.invalid", WorkflowTestUsers.Password);
        Guid representative, coOccupant; int usersBefore;
        var email = $"anon-{Guid.NewGuid():N}@example.invalid";
        var familyEmail = $"family-{Guid.NewGuid():N}@example.invalid";
        if (deferredContacts)
        {
            var profile = new BHome.Application.Ocr.ResidentInput(Compact24SampleSeed.Id(41), "Synthetic deferred contact", ResidentType.Representative, email);
            await Result<BHome.Application.Ocr.IdResult>(await Post(staff, "/api/v1/capture/residents", profile));
            await Result<BHome.Application.Ocr.IdResult>(await Post(staff, "/api/v1/capture/residents", profile));
            await using var scope = host.Services.CreateAsyncScope();
            Assert.False(await scope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>().Set<Resident>().AnyAsync(r => r.ContactEmail == email));
        }
        await using (var scope = host.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>(); usersBefore = await db.Users.CountAsync();
            var first = new Resident { RoomId = Compact24SampleSeed.Id(41), OwnerUserId = Compact24SampleSeed.Id(1), DisplayLabel = "Synthetic representative", ContactEmail = deferredContacts ? null : email, VerificationStatus = IdentityVerificationStatus.Verified };
            var second = new Resident { RoomId = first.RoomId, OwnerUserId = first.OwnerUserId, DisplayLabel = "Synthetic family", ContactEmail = deferredContacts ? null : familyEmail, ResidentType = ResidentType.CoOccupant, VerificationStatus = IdentityVerificationStatus.Verified };
            foreach (var person in new[] { first, second })
            {
                var identity = new BHome.Application.Ocr.IdentityConfirmation(true, "000000000009", person.DisplayLabel, new(2000, 1, 1),
                    "Synthetic tenant address", null, null, null, new(2021, 1, 1), null);
                var plain = JsonSerializer.SerializeToUtf8Bytes(identity);
                person.IdentityData = JsonSerializer.Serialize(scope.ServiceProvider.GetRequiredService<BHome.Application.Ocr.IIdentityProtection>()
                    .Encrypt(plain, new(person.OwnerUserId, person.Id)));
                System.Security.Cryptography.CryptographicOperations.ZeroMemory(plain);
            }
            db.Add(first); if (!householdMembers) db.Add(second);
            await db.SaveChangesAsync(); representative = first.Id; coOccupant = second.Id;
            var mainData = scope.ServiceProvider.GetRequiredService<IMainDraftData>();
            if (await mainData.OwnerSettingsAsync(Compact24SampleSeed.Id(10), default) is null)
                await mainData.SetSettingsAsync(Compact24SampleSeed.Id(10), new(Compact24SampleSeed.Id(1), Today.AddDays(-1), null,
                    "Synthetic bank transfer terms", "", new("SYNTHETIC OWNER", new(1980, 1, 1), "000000000008", new(2020, 1, 1),
                        "Synthetic issuing authority", "Synthetic owner address", "0900000000"), 0), Compact24SampleSeed.Id(1), default);
        }
        if (householdMembers)
        {
            var requestKey = Guid.NewGuid().ToString();
            var familyInput = new BHome.Application.Ocr.HouseholdSaveInput(0, true, [new("child-1", "SYNTHETIC HOUSEHOLD CHILD", new(2015, 1, 1), "Con")]);
            async Task<BHome.Application.Ocr.HouseholdView> SaveFamily()
            {
                var message = new HttpRequestMessage(HttpMethod.Put, $"/api/v1/capture/residents/{representative}/household") { Content = JsonContent.Create(familyInput) };
                message.Headers.Add("Idempotency-Key", requestKey);
                return await Result<BHome.Application.Ocr.HouseholdView>(await staff.SendAsync(message));
            }
            var family = await SaveFamily();
            coOccupant = Assert.Single(family.Members).ResidentId;
            Assert.Equal(coOccupant, Assert.Single((await SaveFamily()).Members).ResidentId);
            var reload = await staff.GetFromJsonAsync<BHome.Application.Ocr.HouseholdView>($"/api/v1/capture/residents/{representative}/household");
            Assert.Equal("Con", Assert.Single(reload!.Members).Relationship);
            await using var check = host.Services.CreateAsyncScope();
            var db = check.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
            var savedMember = await db.Set<Resident>().AsNoTracking().SingleAsync(r => r.Id == coOccupant);
            Assert.Equal(representative, savedMember.HouseholdRepresentativeId);
            Assert.DoesNotContain("SYNTHETIC HOUSEHOLD CHILD", savedMember.HouseholdProfile);
            Assert.Equal(IdentityVerificationStatus.Pending, savedMember.VerificationStatus);
            Assert.Null(savedMember.TenantUserId);
        }
        await BHome.IntegrationTests.Fixtures.OwnerInventoryTestSetup.ConfirmSampleEmptyRoomAsync(owner, 41);
        var draft = await Result<ContractId>(await Post(staff, "/api/v1/contracts", new ContractDraftInput(Compact24SampleSeed.Id(41), Compact24SampleSeed.Id(1), null,
            representative, [representative, coOccupant], Today, Today.AddMonths(6), 3000000, 1000000, "SYNTHETIC ACCEPTANCE TERMS")));
        var root = $"/api/v1/contracts/{draft.Id}";
        var view = await owner.GetFromJsonAsync<ContractView>(root);
        Assert.Null(view!.TenantUserId); Assert.Equal(ContractSigningModes.Internal, view.SigningMode);
        Assert.Equal(HttpStatusCode.NotFound, (await Post(owner, $"/api/v1/residents/{representative}/invitation", new TenantInvitationRequest(email))).StatusCode);
        var invitationInput = new SigningInvitationInput(DateTimeOffset.UtcNow.AddHours(1), view.SnapshotHash,
            deferredContacts ? email : null, deferredContacts ? [new(representative, email), new(coOccupant, familyEmail)] : null);
        if (deferredContacts)
        {
            Assert.Equal(HttpStatusCode.BadRequest, (await Post(owner, root + "/signing-invitations", invitationInput with { Contacts = [new(Guid.NewGuid(), email)] })).StatusCode);
        }
        Assert.Equal(HttpStatusCode.OK, (await Post(staff, root + "/signing-invitations", invitationInput)).StatusCode);
        Assert.Equal("Lời mời ký hợp đồng thuê chính thức", delivery.Messages.Last().Title);
        var firstInvite = await Result<SigningInvitationResult>(await Post(owner, root + "/signing-invitations", invitationInput));
        // Replaying the Staff-created invitation deliberately does not disclose its bearer token.
        firstInvite = firstInvite with { Token = Regex.Match(delivery.Messages.Last().Body, @"\b[A-F0-9]{64}\b").Value };
        await using (var scope = host.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
            var expired = await db.Set<ContractSigningInvitation>().SingleAsync(i => i.Id == firstInvite.Id);
            expired.ExpiresAt = DateTimeOffset.UtcNow.AddMinutes(-1);
            await db.SaveChangesAsync();
        }
        Assert.Equal(HttpStatusCode.NotFound, (await Post(anonymous, "/api/v1/contract-signing/info", new AnonymousSigningToken(firstInvite.Token!))).StatusCode);
        var invite = await Result<SigningInvitationResult>(await Post(owner, root + "/signing-invitations", invitationInput));
        Assert.Equal(HttpStatusCode.NotFound, (await Post(anonymous, "/api/v1/contract-signing/info", new AnonymousSigningToken(firstInvite.Token!))).StatusCode);
        var resendInput = invitationInput with { Resend = true };
        Assert.Equal(HttpStatusCode.TooManyRequests, (await Post(owner, root + "/signing-invitations", resendInput)).StatusCode);
        DateTimeOffset storedExpiry;
        await using (var scope = host.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
            var previous = await db.Set<ContractSigningInvitation>().SingleAsync(i => i.Id == firstInvite.Id);
            var current = await db.Set<ContractSigningInvitation>().SingleAsync(i => i.Id == invite.Id);
            storedExpiry = current.ExpiresAt;
            previous.OtpSendCount = 5;
            previous.OtpSentAt = current.OtpSentAt = DateTimeOffset.UtcNow.AddMinutes(-2);
            await db.SaveChangesAsync();
        }
        Assert.Equal(HttpStatusCode.TooManyRequests, (await Post(owner, root + "/signing-invitations", resendInput)).StatusCode);
        await using (var scope = host.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
            var previous = await db.Set<ContractSigningInvitation>().SingleAsync(i => i.Id == firstInvite.Id);
            previous.OtpSendCount = 1;
            await db.SaveChangesAsync();
        }
        var resent = await Result<SigningInvitationResult>(await Post(owner, root + "/signing-invitations", resendInput));
        Assert.Equal(invite.Id, resent.Id);
        Assert.Equal(storedExpiry, resent.ExpiresAt);
        Assert.Equal(HttpStatusCode.NotFound, (await Post(anonymous, "/api/v1/contract-signing/info", new AnonymousSigningToken(invite.Token!))).StatusCode);
        invite = resent;
        Assert.Equal(HttpStatusCode.Unauthorized, (await Post(anonymous, "/api/v1/contract-signing/document", new AnonymousSigningSession(invite.Token!, new string('A', 64)))).StatusCode);
        Assert.Contains("Mã OTP của bạn:", delivery.Messages.Last().Body);
        Assert.Equal(HttpStatusCode.TooManyRequests, (await Post(anonymous, "/api/v1/contract-signing/otp", new AnonymousSigningToken(invite.Token!))).StatusCode);
        var otp = Regex.Match(delivery.Messages.Last().Body, @"\b[0-9]{6}\b").Value;
        await using (var scope = host.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
            var expired = await db.Set<ContractSigningInvitation>().SingleAsync(i => i.Id == invite.Id);
            Assert.Equal(2, expired.OtpSendCount);
            Assert.NotEqual(otp, expired.OtpHash);
            Assert.Equal(6, otp.Length);
            expired.OtpExpiresAt = DateTimeOffset.UtcNow.AddMinutes(-1);
            await db.SaveChangesAsync();
        }
        Assert.Equal(HttpStatusCode.BadRequest, (await Post(anonymous, "/api/v1/contract-signing/verify", new AnonymousOtpInput(invite.Token!, otp))).StatusCode);
        var currentToken = invite.Token;
        invite = (await Result<SigningInvitationResult>(await Post(owner, root + "/signing-invitations", invitationInput))) with { Token = currentToken };
        await using (var scope = host.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
            var pending = await db.Set<ContractSigningInvitation>().SingleAsync(i => i.Id == invite.Id);
            pending.OtpSentAt = DateTimeOffset.UtcNow.AddMinutes(-2);
            await db.SaveChangesAsync();
        }
        (await Post(anonymous, "/api/v1/contract-signing/otp", new AnonymousSigningToken(invite.Token!))).EnsureSuccessStatusCode();
        otp = Regex.Match(delivery.Messages.Last().Body, @"\b[0-9]{6}\b").Value;
        var wrong = otp == "000000" ? "111111" : "000000";
        for (var n = 0; n < 5; n++)
            Assert.Equal(HttpStatusCode.BadRequest, (await Post(anonymous, "/api/v1/contract-signing/verify", new AnonymousOtpInput(invite.Token!, wrong))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await Post(anonymous, "/api/v1/contract-signing/verify", new AnonymousOtpInput(invite.Token!, otp))).StatusCode);
        (await owner.DeleteAsync(root + "/signing-invitations/" + invite.Id)).EnsureSuccessStatusCode();
        invite = await Result<SigningInvitationResult>(await Post(owner, root + "/signing-invitations", invitationInput));
        Assert.Contains("Mã OTP của bạn:", delivery.Messages.Last().Body);
        otp = Regex.Match(delivery.Messages.Last().Body, @"\b[0-9]{6}\b").Value;
        var access = await Result<AnonymousSigningAccess>(await Post(anonymous, "/api/v1/contract-signing/verify", new AnonymousOtpInput(invite.Token!, otp)));
        Assert.Equal(HttpStatusCode.BadRequest, (await Post(anonymous, "/api/v1/contract-signing/verify", new AnonymousOtpInput(invite.Token!, otp))).StatusCode);
        var document = await Post(anonymous, "/api/v1/contract-signing/document", new AnonymousSigningSession(invite.Token!, access.Session));
        document.EnsureSuccessStatusCode(); var pdf = await document.Content.ReadAsByteArrayAsync();
        Assert.Equal(access.DocumentHash, Convert.ToHexString(SHA256.HashData(pdf))); Assert.Equal("%PDF-", System.Text.Encoding.ASCII.GetString(pdf[..5]));
        var acceptance = new AnonymousAcceptanceInput(invite.Token!, access.Session, access.DocumentHash, access.ConsentVersion, true,
            [[new(.1, .2), new(.7, .4), new(.4, .9)]]);
        if (deferredContacts)
        {
            await using var scope = host.Services.CreateAsyncScope();
            var db = scope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
            var unrelated = new Resident
            {
                OwnerUserId = Compact24SampleSeed.Id(1),
                DisplayLabel = "Synthetic resident without a contract",
                ContactEmail = email.ToUpperInvariant()
            };
            db.Add(unrelated);
            await db.SaveChangesAsync();
            var blockedResend = await Post(owner, root + "/signing-invitations", resendInput);
            Assert.Equal(HttpStatusCode.Conflict, blockedResend.StatusCode);
            Assert.Equal("signing_email_already_in_use", (await blockedResend.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("code").GetString());
            var blocked = await Post(anonymous, "/api/v1/contract-signing/accept", acceptance);
            Assert.Equal(HttpStatusCode.Conflict, blocked.StatusCode);
            Assert.Equal("signing_email_already_in_use", (await blocked.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("code").GetString());
            unrelated.ContactEmail = null;
            await db.SaveChangesAsync();
        }
        Assert.Equal(HttpStatusCode.BadRequest, (await Post(anonymous, "/api/v1/contract-signing/accept", acceptance with { Consent = false })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await Post(anonymous, "/api/v1/contract-signing/accept", acceptance with { DocumentHash = "changed" })).StatusCode);
        foreach (var response in await Task.WhenAll(Post(anonymous, "/api/v1/contract-signing/accept", acceptance), Post(anonymous, "/api/v1/contract-signing/accept", acceptance)))
            Assert.True(response.IsSuccessStatusCode,
                $"{response.StatusCode}: {await response.Content.ReadAsStringAsync()} {string.Join("\n", Diagnostic.Errors.TakeLast(1))}");
        Assert.Equal(HttpStatusCode.Conflict, (await Post(owner, root + "/activate", new { })).StatusCode);
        var ownerConsent = new InternalOwnerAcceptance(access.DocumentHash, access.ConsentVersion, true);
        Assert.Equal(HttpStatusCode.Forbidden, (await Post(staff, root + "/internal-signing/owner-confirmation", ownerConsent)).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await Post(owner, root + "/internal-signing/owner-confirmation", ownerConsent)).StatusCode);
        await SignOwnerWithOtp(owner, staff, root, delivery, ownerSession: ownerSession);
        if (deferredContacts)
        {
            await using var scope = host.Services.CreateAsyncScope();
            var db = scope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
            Assert.Equal(email, (await db.Set<Resident>().SingleAsync(r => r.Id == representative)).ContactEmail);
            Assert.Null((await db.Set<Resident>().SingleAsync(r => r.Id == coOccupant)).ContactEmail);
            Assert.Equal(usersBefore, await db.Users.CountAsync());
        }
        Assert.Equal(HttpStatusCode.Conflict, (await Post(owner, root + "/activate", new { })).StatusCode);
        await using (var scope = host.Services.CreateAsyncScope())
            Assert.Equal(usersBefore, await scope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>().Users.CountAsync());
        (await Post(owner, root + "/deposit-verifications", new DepositInput("SYNTHETIC-" + Guid.NewGuid(), view.RequiredDeposit, "Synthetic bank statement verified"))).EnsureSuccessStatusCode();
        var active = await Result<ContractView>(await Post(owner, root + "/activate", new { }));
        Assert.Equal("Active", active.Status); Assert.NotNull(active.TenantUserId);
        var dispatches = new List<(Guid Id, string Key, string Payload)>();
        await using (var scope = host.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
            Assert.Equal(usersBefore + 1, await db.Users.CountAsync());
            var people = await db.Set<Resident>().Where(r => r.Id == representative || r.Id == coOccupant).ToArrayAsync();
            Assert.NotNull(people.Single(p => p.Id == representative).TenantUserId);
            Assert.Null(people.Single(p => p.Id == coOccupant).TenantUserId);
            Assert.False(string.IsNullOrWhiteSpace(people.Single(p => p.Id == representative).ContactEmail));
            Assert.Equal(view.SnapshotHash, (await db.Set<Contract>().SingleAsync(c => c.Id == draft.Id)).SnapshotHashOrEmpty);
            var stored = await db.Set<ContractSigningInvitation>().SingleAsync(i => i.Id == invite.Id);
            Assert.Null(stored.OtpHash); Assert.NotEqual(invite.Token, stored.TokenHash); Assert.NotEqual(access.Session, stored.SessionHash);
            var rows = await db.Database.SqlQueryRaw<DispatchRow>("SELECT id AS \"Id\",task_data->>'idempotencyKey' AS \"Key\",(task_data->'payload')::text AS \"Payload\" FROM operational_tasks WHERE task_type='SYSTEM_JOB' AND task_data->>'name'='post-activation-account-invitation'").ToArrayAsync();
            dispatches.AddRange(rows.Select(r => (r.Id, r.Key, r.Payload)));
        }
        Assert.Single(dispatches);
        foreach (var job in dispatches)
        {
            await using var scope = host.Services.CreateAsyncScope();
            var handler = scope.ServiceProvider.GetServices<IBackgroundJobHandler>().Single(h => h.Name == "post-activation-account-invitation");
            await handler.ExecuteAsync(new(job.Id, job.Key, job.Payload), default);
            await handler.ExecuteAsync(new(job.Id, job.Key, job.Payload), default);
        }
        Assert.Single(delivery.AccountTokens);
        Assert.Equal(1, delivery.AccountSendCount);
        var accountToken = delivery.AccountTokens[active.TenantUserId!.Value];
        var password = "Synthetic!NewPassword-493";
        var setup = new AcceptInvitationRequest(email, accountToken, password);
        (await anonymous.PostAsJsonAsync("/api/v1/auth/accept-invitation", setup)).EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.BadRequest, (await anonymous.PostAsJsonAsync("/api/v1/auth/accept-invitation", setup)).StatusCode);
        await Login(anonymous, email, password);
        (await anonymous.GetAsync(root)).EnsureSuccessStatusCode();
        if (householdMembers)
        {
            var family = await anonymous.GetFromJsonAsync<BHome.Application.Ocr.HouseholdView>(root + "/household");
            Assert.Equal("SYNTHETIC HOUSEHOLD CHILD", Assert.Single(family!.Members).FullName);
            Assert.Null(family.Members[0].CitizenNumber);
            Assert.Equal("Con", family.Members[0].Relationship);
            Assert.Equal(representative, family.RepresentativeResidentId);
        }
        await using (var cleanup = host.Services.CreateAsyncScope())
            await BHome.Infrastructure.Contracts.ContractFileCleanup.CleanupAsync(
                cleanup.ServiceProvider.GetRequiredService<Compact24ArchiveContext>(), cleanup.ServiceProvider.GetRequiredService<IObjectStorage>(),
                DateTimeOffset.UtcNow.AddDays(2), default);
        // Technical orphan cleanup must retain every linked acceptance artifact.
        (await anonymous.GetAsync(root + "/document")).EnsureSuccessStatusCode();
        // Repeated activation cannot duplicate Users or dispatch intents.
        Assert.Equal(HttpStatusCode.Conflict, (await Post(owner, root + "/activate", new { })).StatusCode);
        await using var final = host.Services.CreateAsyncScope();
        Assert.Equal(usersBefore + 1, await final.ServiceProvider.GetRequiredService<Compact24ArchiveContext>().Users.CountAsync());
    }
    public sealed class DispatchRow { public Guid Id { get; set; } public string Key { get; set; } = ""; public string Payload { get; set; } = ""; }

    [CompactPostgresFact]
    public async Task AnonymousHoldingTransfersAllVerifiedDepositOnceAndProvisionsOnlyAfterMainActivation()
        => await AnonymousHoldingWorkflow();

    [CompactPostgresFact]
    public async Task AnonymousHoldingAndMainSupportOwnerExternalPdfWithoutTenantAccount()
    {
        await using var isolated = new Compact24Fixture();
        await isolated.InitializeAsync();
        await new AnonymousSigningTests(isolated).AnonymousHoldingWorkflow(externalOwner: true);
    }

    [CompactPostgresFact]
    public async Task HoldingAndConvertedMainOwnerSessionSignWithoutAnotherOtp()
    {
        await using var isolated = new Compact24Fixture();
        await isolated.InitializeAsync();
        await new AnonymousSigningTests(isolated).AnonymousHoldingWorkflow(ownerSession: true);
    }

    [CompactPostgresFact]
    public async Task HoldingEmailsRemainDeferredThroughHoldingAndBecomeAccountsOnlyOnMainActivation()
    {
        await using var isolated = new Compact24Fixture();
        await isolated.InitializeAsync();
        await new AnonymousSigningTests(isolated).AnonymousHoldingWorkflow(ownerSession: true, deferredContacts: true);
    }

    [CompactPostgresFact]
    public async Task GenuinelySignedHoldingExposesSandboxQrToAssignedStaffWithoutSimulationOrPaymentEffects()
    {
        await using var isolated = new Compact24Fixture();
        await isolated.InitializeAsync();
        await new AnonymousSigningTests(isolated).AnonymousHoldingWorkflow(ownerSession: true, deferredContacts: true, qrPreview: true);
    }

    [CompactPostgresFact]
    public async Task HoldingAndConvertedMainKeepBothSignaturesWhenOwnerSignsFirst()
    {
        await using var isolated = new Compact24Fixture();
        await isolated.InitializeAsync();
        await new AnonymousSigningTests(isolated).AnonymousHoldingWorkflow(ownerSession: true, ownerFirst: true);
    }

    [CompactPostgresFact]
    public async Task DynamicMainPreservesHoldingAllocationSigningPaymentActivationAndEmail()
    {
        await using var isolated = new Compact24Fixture(); await isolated.InitializeAsync();
        await new AnonymousSigningTests(isolated).AnonymousHoldingWorkflow(ownerSession: true, deferredContacts: true, qrPreview: true, dynamicMain: true);
    }

    [CompactPostgresTheory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task DynamicHoldingPreservesConversionAndPayment(bool mainDynamic)
    {
        await using var isolated = new Compact24Fixture(); await isolated.InitializeAsync();
        await new AnonymousSigningTests(isolated).AnonymousHoldingWorkflow(ownerSession: true, deferredContacts: true, qrPreview: true, dynamicMain: mainDynamic, dynamicHolding: true);
    }

    [CompactPostgresFact]
    public async Task DynamicHoldingPaymentAfterDeadlineRemainsUnallocatedAndPending()
    {
        await using var isolated = new Compact24Fixture(); await isolated.InitializeAsync();
        await new AnonymousSigningTests(isolated).AnonymousHoldingWorkflow(ownerSession: true, qrPreview: true,
            dynamicHolding: true, lateHoldingPayment: true);
    }

    [CompactPostgresFact]
    public async Task DynamicHoldingPaymentRollbackDoesNotPersistPartialLedgerOrLifecycle()
    {
        await using var isolated = new Compact24Fixture(); await isolated.InitializeAsync();
        await new AnonymousSigningTests(isolated).AnonymousHoldingWorkflow(ownerSession: true, qrPreview: true,
            dynamicHolding: true, rollbackHoldingPayment: true);
    }

    [CompactPostgresFact]
    public async Task DynamicHoldingManualVerificationAndSePayDoNotDoubleAllocate()
    {
        await using var isolated = new Compact24Fixture(); await isolated.InitializeAsync();
        await new AnonymousSigningTests(isolated).AnonymousHoldingWorkflow(ownerSession: true, qrPreview: true,
            dynamicHolding: true, manualPaymentThenSePay: true);
    }

    [CompactPostgresTheory]
    [InlineData(HoldingCancellationCause.TenantVoluntary)]
    [InlineData(HoldingCancellationCause.OwnerCannotProvideRoom)]
    public async Task DynamicHoldingPreservesCancellationSettlement(HoldingCancellationCause cause)
    {
        await using var isolated = new Compact24Fixture(); await isolated.InitializeAsync();
        await new AnonymousSigningTests(isolated).AnonymousHoldingWorkflow(cancellationCause: cause, ownerSession: true, dynamicHolding: true);
    }

    [CompactPostgresFact]
    public async Task DynamicHoldingFinalHttpAndExpiryChecks()
    {
        await using var isolated = new Compact24Fixture(); await isolated.InitializeAsync();
        await new AnonymousSigningTests(isolated).AnonymousHoldingWorkflow(ownerSession: true, qrPreview: true, dynamicHolding: true);
    }

    internal async Task AnonymousHoldingWorkflow(HoldingCancellationCause? cancellationCause = null, bool externalOwner = false, bool ownerSession = false, bool deferredContacts = false, bool qrPreview = false, bool ownerFirst = false, bool dynamicMain = false, bool dynamicHolding = false, bool finalChecks = false, bool expireAfterInitialPayment = false, bool lateHoldingPayment = false, bool rollbackHoldingPayment = false, bool manualPaymentThenSePay = false)
    {
        if (dynamicMain || dynamicHolding)
        {
            await using var connection = new Npgsql.NpgsqlConnection(fixture.Connection); await connection.OpenAsync();
            using var input = typeof(BHome.Infrastructure.Persistence.Compact24.Migrations.MainTemplateBindingsMigration).Assembly.GetManifestResourceStream("BHome.Compact24.ContractTemplateManagement.sql")!;
            using var reader = new StreamReader(input); await using var command = new Npgsql.NpgsqlCommand(await reader.ReadToEndAsync() + BHome.Infrastructure.Persistence.Compact24.Migrations.MainTemplateBindingsMigration.Sql, connection); await command.ExecuteNonQueryAsync();
        }
        var delivery = new Delivery();
        var latePaymentClock = lateHoldingPayment ? new MutableWorkflowClock(DateTimeOffset.UtcNow) : null;
        const string sandboxSecret = "SYNTHETIC-SANDBOX-WEBHOOK-SECRET-ONLY-123456";
        var sandboxDate = DateTimeOffset.UtcNow.AddSeconds(-5).ToOffset(TimeSpan.FromHours(7)).ToString("yyyy-MM-dd HH:mm:ss");
        using var host = fixture.Factory!.WithWebHostBuilder(b =>
        {
            if (dynamicHolding) b.ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(new Dictionary<string, string?> { ["HoldingDraft:DynamicLifecycleTestEnabled"] = "true" }));
            if (dynamicMain) b.ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(new Dictionary<string, string?> { ["MainDraft:DynamicTemplates:Enabled"] = "true", ["MainDraft:DynamicTemplates:OwnerLegalContentApproved"] = "true" }));
            if (qrPreview) b.ConfigureAppConfiguration((_, c) => c.AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["NotificationChannels:Enabled"] = "true",
                ["SePay:Enabled"] = "false",
                ["SePay:Mode"] = "Test",
                ["SePay:WebhookSecret"] = sandboxSecret,
                ["SePay:ReceivingAccounts:0:LocationId"] = Compact24SampleSeed.Id(10).ToString(),
                ["SePay:ReceivingAccounts:0:BankIdentifier"] = "970416",
                ["SePay:ReceivingAccounts:0:Gateway"] = "ACB",
                ["SePay:ReceivingAccounts:0:AccountNumber"] = "12345678"
            }));
            b.ConfigureAppConfiguration((_, c) => c.AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["MainDraft:LibreOfficeContainerImage"] = "bhome/contract-converter:local",
                ["IdentityProtection:ActiveEncryptionVersion"] = "test",
                ["IdentityProtection:EncryptionKeys:test"] = IdentityTestKey,
                ["AnonymousSigning:OtpHmacKey"] = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32)),
                ["ContractPdf:TemplateId"] = "main-contract-development-v1",
                ["ContractSigning:Methods:Otp"] = "true"
            }));
            b.ConfigureTestServices(s =>
            {
                if (latePaymentClock is not null) s.AddSingleton<TimeProvider>(latePaymentClock);
                else if (finalChecks || expireAfterInitialPayment) s.AddSingleton<TimeProvider>(fixture.Clock);
                s.Insert(0, ServiceDescriptor.Singleton<Microsoft.AspNetCore.Diagnostics.IExceptionHandler, Diagnostic>());
                s.AddSingleton<IObjectStorage>(new Compact24WorkflowFixture.TestObjectStorage());
                s.RemoveAll<INotificationChannelProvider>(); s.AddSingleton<INotificationChannelProvider>(delivery);
                s.RemoveAll<IContractSigningProvider>(); s.AddScoped<IContractSigningProvider, ContractSigningRouter>();
            });
        });
        await Compact24SampleSeed.RunAsync(host.Services, "Development", WorkflowTestUsers.Password);
        using var owner = host.CreateClient(); using var guest = host.CreateClient(); using var assignedStaff = host.CreateClient();
        async Task RunAutomaticActivation(Guid id)
        {
            await using (var scope = host.Services.CreateAsyncScope())
            {
                Assert.True(await scope.ServiceProvider.GetRequiredService<ContractService>().AutomaticActivationReadyAsync(id, default));
                var scheduling = scope.ServiceProvider.GetRequiredService<BHome.Infrastructure.PaymentsDebt.MainContractActivationScheduling>();
                await scheduling.EnqueueDueAsync(default);
                await scheduling.EnqueueDueAsync(default);
            }
            await host.Services.GetRequiredService<BHome.Infrastructure.Jobs.PostgresJobWorker>().ProcessAllowedAsync(default, ["activate-paid-main-contract"]);
            await using var retry = host.Services.CreateAsyncScope();
            var service = retry.ServiceProvider.GetRequiredService<ContractService>();
            await service.AutoActivatePaidMainAsync(id, default);
            var db = retry.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
            var contract = await db.Set<Contract>().AsNoTracking().SingleAsync(c => c.Id == id);
            var activatedAt = contract.ActivatedAt;
            var roomVersion = (await db.Set<BHome.Domain.PropertyManagement.Room>().AsNoTracking().SingleAsync(r => r.Id == contract.RoomId)).Version;
            await service.AutoActivatePaidMainAsync(id, default);
            Assert.Equal(activatedAt, (await db.Set<Contract>().AsNoTracking().SingleAsync(c => c.Id == id)).ActivatedAt);
            Assert.Equal(roomVersion, (await db.Set<BHome.Domain.PropertyManagement.Room>().AsNoTracking().SingleAsync(r => r.Id == contract.RoomId)).Version);
        }
        async Task<HttpResponseMessage> SendSandbox(string code, decimal amount, string suffix = "")
        {
            var eventId = new Guid(SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(code + suffix))[..16]).ToString();
            var body = JsonSerializer.Serialize(new
            {
                id = eventId,
                gateway = "ACB",
                transactionDate = sandboxDate,
                accountNumber = "12345678",
                subAccount = "",
                code,
                content = "Synthetic transfer " + code,
                transferType = "in",
                transferAmount = amount,
                referenceCode = "SYN-" + code + suffix,
                description = "Synthetic transfer",
                accumulated = amount
            });
            var timestamp = host.Services.GetRequiredService<TimeProvider>().GetUtcNow().ToUnixTimeSeconds().ToString();
            using var request = new HttpRequestMessage(HttpMethod.Post, "/api/v1/integrations/sepay/webhook") { Content = new StringContent(body, System.Text.Encoding.UTF8, "application/json") };
            request.Headers.Add("X-SePay-Timestamp", timestamp);
            request.Headers.Add("X-SePay-Signature", "sha256=" + Convert.ToHexString(HMACSHA256.HashData(System.Text.Encoding.UTF8.GetBytes(sandboxSecret), System.Text.Encoding.UTF8.GetBytes(timestamp + "." + body))));
            return await guest.SendAsync(request);
        }
        if (LiveRecipient is not null)
        {
            await using var scope = host.Services.CreateAsyncScope();
            var db = scope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
            var user = await db.Users.SingleAsync(u => u.Id == Compact24SampleSeed.Id(1));
            user.Email = LiveRecipient; user.NormalizedEmail = LiveRecipient.ToUpperInvariant();
            user.UserName = LiveRecipient; user.NormalizedUserName = LiveRecipient.ToUpperInvariant();
            await db.SaveChangesAsync();
            var mail = scope.ServiceProvider.GetRequiredService<BHome.Infrastructure.Modules.Notifications.MailKitEmailSender>();
            Assert.True(mail.IsConfigured);
            delivery.LiveSend = (message, t) => message.Destination.Equals(LiveRecipient, StringComparison.OrdinalIgnoreCase)
                ? mail.SendAsync(message with { Title = "[TEST BHOME Step 6] " + message.Title }, t)
                : Task.FromResult("test-only-other-recipient");
        }
        var login = await Result<LoginResult>(await owner.PostAsJsonAsync("/api/v1/auth/login", new { email = LiveRecipient ?? "owner.sample@example.invalid", password = WorkflowTestUsers.Password }));
        owner.DefaultRequestHeaders.Authorization = new("Bearer", login.AccessToken);
        var staffLogin = await Result<LoginResult>(await assignedStaff.PostAsJsonAsync("/api/v1/auth/login", new { email = "staff.sample@example.invalid", password = WorkflowTestUsers.Password }));
        assignedStaff.DefaultRequestHeaders.Authorization = new("Bearer", staffLogin.AccessToken);
        Guid residentId; int usersBefore;
        var deliveryEmail = LiveRecipient ?? $"holding-{Guid.NewGuid():N}@example.invalid";
        await using (var scope = host.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>(); usersBefore = await db.Users.CountAsync();
            var person = new Resident
            {
                RoomId = Compact24SampleSeed.Id(40),
                OwnerUserId = Compact24SampleSeed.Id(1),
                ContactEmail = deferredContacts ? null : deliveryEmail,
                DisplayLabel = "Synthetic holding",
                VerificationStatus = IdentityVerificationStatus.Verified
            };
            var identity = new BHome.Application.Ocr.IdentityConfirmation(true, "000000000009", "SYNTHETIC HOLDING TENANT", new(2000, 1, 1),
                "Synthetic tenant address", null, null, null, new(2021, 1, 1), null);
            var plain = JsonSerializer.SerializeToUtf8Bytes(identity);
            person.IdentityData = JsonSerializer.Serialize(scope.ServiceProvider.GetRequiredService<BHome.Application.Ocr.IIdentityProtection>()
                .Encrypt(plain, new(person.OwnerUserId, person.Id)));
            System.Security.Cryptography.CryptographicOperations.ZeroMemory(plain);
            db.Add(person); await db.SaveChangesAsync(); residentId = person.Id;
            var mainData = scope.ServiceProvider.GetRequiredService<IMainDraftData>();
            if (await mainData.OwnerSettingsAsync(Compact24SampleSeed.Id(10), default) is null)
                await mainData.SetSettingsAsync(Compact24SampleSeed.Id(10), new(Compact24SampleSeed.Id(1), Today.AddDays(-1), null,
                    "Synthetic bank transfer terms", "", new("SYNTHETIC OWNER", new(1980, 1, 1), "000000000008", new(2020, 1, 1),
                        "Synthetic issuing authority", "Synthetic owner address", "0900000000"), 0), Compact24SampleSeed.Id(1), default);
            if (qrPreview)
            {
                db.Add(new BHome.Domain.PropertyManagement.BillingPolicy { LocationId = Compact24SampleSeed.Id(10), ChargeCode = "SYN_INTERNET", Name = "Synthetic Internet", Category = BHome.Domain.PropertyManagement.ChargeCategory.ServiceFee, Method = BHome.Domain.PropertyManagement.ChargingMethod.FixedPerRoomPerMonth, Rate = 50000, EffectiveFrom = Today });
                db.Add(new BHome.Domain.PropertyManagement.BillingPolicy { LocationId = Compact24SampleSeed.Id(10), ChargeCode = "SYN_PERSON", Name = "Synthetic person fee", Category = BHome.Domain.PropertyManagement.ChargeCategory.ServiceFee, Method = BHome.Domain.PropertyManagement.ChargingMethod.FixedPerPersonPerMonth, Rate = 10000, EffectiveFrom = Today });
                await db.SaveChangesAsync();
            }
        }
        Assert.Equal(HttpStatusCode.NoContent, (await owner.PutAsJsonAsync("/api/v1/contracts/holding-settings", dynamicHolding
            ? new HoldingSettingsInput("Synthetic holding terms", 0, 15, 30, 24)
            : new HoldingSettingsInput("Synthetic holding terms", 0))).StatusCode);
        await BHome.IntegrationTests.Fixtures.OwnerInventoryTestSetup.ConfirmSampleEmptyRoomAsync(owner, 40);
        ManagedContractTemplateView? holdingLibrary = null;
        ContractTemplateVersionView? holdingVersion = null;
        async Task ConfirmHoldingTemplate(ContractTemplateVersionView version)
        {
            var preview = await Result<TemplatePreviewView>(await owner.PostAsync($"/api/v1/contract-templates/versions/{version.Id}/preview", null));
            await owner.GetByteArrayAsync($"/api/v1/contract-templates/versions/{version.Id}/preview");
            await Result<ContractTemplateVersionView>(await owner.PostAsJsonAsync($"/api/v1/contract-templates/versions/{version.Id}/confirm", new TemplateConfirmation(preview.TemplateHash, preview.PreviewHash, true, true)));
        }
        async Task<HttpResponseMessage> UploadHoldingTemplate(string path)
        {
            var bytes = await owner.GetByteArrayAsync("/api/v1/contract-templates/defaults/Holding/file");
            using var form = new MultipartFormDataContent(); form.Add(new StringContent("Synthetic Holding custom"), "name"); form.Add(new ByteArrayContent(bytes), "file", "holding.docx"); return await owner.PostAsync(path, form);
        }
        // Dynamic lifecycle fixtures leave Holding unassigned so schema 2 exercises
        // HoldingDepositRenderer.DynamicPdf. Custom DOCX rejection is tested separately.
        var holdingQuote = (await owner.GetFromJsonAsync<HoldingPreparation>($"/api/v1/contracts/holdings/preparation?roomId={Compact24SampleSeed.Id(40)}{(dynamicHolding ? "&holdingDays=7" : "")}"))!;
        ContractId? finalRecovered = null;
        var draftInput = new HoldingDraftInput(Compact24SampleSeed.Id(40), Compact24SampleSeed.Id(1), null, residentId, [residentId],
            holdingQuote.StartDate, holdingQuote.EndDate ?? holdingQuote.StartDate, holdingQuote.ExpiresAt ?? default,
            holdingQuote.HoldingDeposit, holdingQuote.Terms, 1, holdingQuote.SettingsVersion,
            dynamicHolding ? holdingQuote.HoldingDays : null, dynamicHolding ? 2 : 1);

        if (finalChecks)
        {
            await using var checkScope = host.Services.CreateAsyncScope(); var checkDb = checkScope.ServiceProvider.GetRequiredService<Compact24DbContext>();
            var objects = checkScope.ServiceProvider.GetRequiredService<IObjectStorage>();
            for (var index = 0; index < 3; index++)
            {
                var location = new BHome.Domain.Locations.Location("Synthetic isolated Holding " + index) { Address = "Synthetic address" };
                var room = new BHome.Domain.PropertyManagement.Room { LocationId = location.Id, RoomNumber = "SYN-" + index, Capacity = 2, Status = BHome.Domain.PropertyManagement.RoomStatus.Available };
                var person = new Resident { RoomId = room.Id, OwnerUserId = Compact24SampleSeed.Id(1), DisplayLabel = "Synthetic", VerificationStatus = IdentityVerificationStatus.Verified };
                var identity = new BHome.Application.Ocr.IdentityConfirmation(true, "000000000009", "SYNTHETIC", new(2000, 1, 1), "Synthetic address", null, null, null, new(2021, 1, 1), null);
                var plain = JsonSerializer.SerializeToUtf8Bytes(identity);
                person.IdentityData = JsonSerializer.Serialize(checkScope.ServiceProvider.GetRequiredService<BHome.Application.Ocr.IIdentityProtection>().Encrypt(plain, new(person.OwnerUserId, person.Id))); CryptographicOperations.ZeroMemory(plain);
                var archive = checkScope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>(); archive.AddRange(location, room, person);
                foreach (var tuple in new[] { ("RENT", BHome.Domain.PropertyManagement.ChargeCategory.Rent, 3000000m), ("ELECTRICITY", BHome.Domain.PropertyManagement.ChargeCategory.Electricity, 3500m), ("WATER", BHome.Domain.PropertyManagement.ChargeCategory.Water, 15000m) }) archive.Add(new BHome.Domain.PropertyManagement.BillingPolicy { LocationId = location.Id, ChargeCode = tuple.Item1, Name = tuple.Item1, Category = tuple.Item2, Rate = tuple.Item3, Method = tuple.Item1 == "RENT" ? BHome.Domain.PropertyManagement.ChargingMethod.FixedPerRoomPerMonth : BHome.Domain.PropertyManagement.ChargingMethod.Metered, EffectiveFrom = Today.AddDays(-1) });
                await archive.SaveChangesAsync();
                ContractTemplateVersionView? custom = null;
                if (index > 0) { var library = await Result<ManagedContractTemplateView>(await UploadHoldingTemplate("/api/v1/contract-templates/Holding")); custom = Assert.Single(library.Versions); await ConfirmHoldingTemplate(custom); await Result<TemplateAssignmentView>(await owner.PutAsJsonAsync($"/api/v1/contract-templates/locations/{location.Id}/Holding", new TemplateAssignmentInput(custom.Id, 0))); }
                var quote = (await owner.GetFromJsonAsync<HoldingPreparation>($"/api/v1/contracts/holdings/preparation?roomId={room.Id}"))!;
                var input = new HoldingDraftInput(room.Id, Compact24SampleSeed.Id(1), null, person.Id, [person.Id], quote.StartDate, quote.EndDate!.Value, quote.ExpiresAt!.Value, quote.HoldingDeposit, quote.Terms, 1, quote.SettingsVersion);
                Assert.False((await Post(assignedStaff, "/api/v1/contracts/holdings", input)).IsSuccessStatusCode);
                var created = await Result<ContractId>(await Post(owner, "/api/v1/contracts/holdings", input));
                var binding = await checkScope.ServiceProvider.GetRequiredService<BHome.Infrastructure.Contracts.DynamicMainTemplateBinding>().ReadAsync(created.Id, default); Assert.NotNull(binding); Assert.Equal(location.Id, binding.LocationId); Assert.Equal("Holding", binding.ContractType);
                if (custom is null) { var defaults = (await owner.GetFromJsonAsync<ContractTemplateDefaultView>("/api/v1/contract-templates/defaults/Holding"))!; Assert.Equal(defaults.Id, binding.TemplateVersionId); Assert.Equal(defaults.Sha256, binding.TemplateHash); Assert.Equal("SystemDefault", binding.TemplateSource); }
                else Assert.Equal(custom.Id, binding.TemplateVersionId);
                var createdPreview = await Result<ContractDocumentView>(await Post(owner, $"/api/v1/contracts/{created.Id}/previews", new { })); Assert.StartsWith("%PDF-", System.Text.Encoding.ASCII.GetString(await owner.GetByteArrayAsync($"/api/v1/contracts/{created.Id}/previews/{createdPreview.Id}")));
            }

            var key = await checkDb.Database.SqlQuery<string>($"SELECT storage_key AS \"Value\" FROM bhome_templates.versions WHERE id={holdingVersion!.Id}").SingleAsync();
            using var original = new MemoryStream(); await objects.CopyToAsync(key, original, default); var originalBytes = original.ToArray();
            var beforeContracts = await checkDb.Database.SqlQuery<int>($"SELECT count(*)::int AS \"Value\" FROM contracts").SingleAsync();
            var beforePayments = await checkDb.Database.SqlQuery<int>($"SELECT count(*)::int AS \"Value\" FROM payments").SingleAsync();
            var retryKey = Guid.NewGuid();
            foreach (var corrupt in new[] { false, true })
            {
                await objects.DeleteAsync(key, default);
                if (corrupt) await objects.PutAsync(key, new MemoryStream([0, 1, 2]), 3, "application/octet-stream", default);
                var failed = await Post(owner, "/api/v1/contracts/holdings", draftInput, retryKey); Assert.False(failed.IsSuccessStatusCode);
                Assert.Equal(beforeContracts, await checkDb.Database.SqlQuery<int>($"SELECT count(*)::int AS \"Value\" FROM contracts").SingleAsync());
                Assert.Equal(3, await checkDb.Database.SqlQuery<int>($"SELECT count(*)::int AS \"Value\" FROM bhome_templates.main_bindings").SingleAsync());
                Assert.Equal(beforePayments, await checkDb.Database.SqlQuery<int>($"SELECT count(*)::int AS \"Value\" FROM payments").SingleAsync());
                Assert.Equal(BHome.Domain.PropertyManagement.RoomStatus.Available, (await checkScope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>().Set<BHome.Domain.PropertyManagement.Room>().AsNoTracking().SingleAsync(r => r.Id == Compact24SampleSeed.Id(40))).Status);
                await objects.PutAsync(key, new MemoryStream(originalBytes), originalBytes.Length, "application/vnd.openxmlformats-officedocument.wordprocessingml.document", default);
            }
            // Unknown client fields cannot override the server's Room-derived Location or binding.
            var payload = System.Text.Json.JsonSerializer.SerializeToNode(draftInput)!;
            payload["LocationId"] = Guid.NewGuid(); payload["TemplateVersionId"] = Guid.NewGuid();
            var recovered = await Result<ContractId>(await Post(owner, "/api/v1/contracts/holdings", payload, retryKey));
            Assert.Equal(recovered.Id, (await Result<ContractId>(await Post(owner, "/api/v1/contracts/holdings", payload, retryKey))).Id);
            var selected = await checkScope.ServiceProvider.GetRequiredService<BHome.Infrastructure.Contracts.DynamicMainTemplateBinding>().ReadAsync(recovered.Id, default);
            Assert.Equal(Compact24SampleSeed.Id(10), selected!.LocationId); Assert.Equal(holdingVersion.Id, selected.TemplateVersionId);
            // Use this successful retry as the normal workflow's Holding below.
            finalRecovered = recovered;
        }
        var holding = finalRecovered ?? await Result<ContractId>(await Post(owner, "/api/v1/contracts/holdings", draftInput));
        var root = $"/api/v1/contracts/{holding.Id}";
        if (dynamicHolding)
        {
            var view = (await owner.GetFromJsonAsync<ContractView>(root))!;
            Assert.Equal(2, view.PolicySchemaVersion); Assert.Equal(7, view.HoldingDays); Assert.Equal(900000m, view.RequiredDeposit);
            Assert.Null(view.PaymentDeadlineAt); Assert.Null(view.FullPaymentConfirmedAt); Assert.Null(view.HoldingExpiresAt);
            await using var persistedScope = host.Services.CreateAsyncScope();
            var persistedDb = persistedScope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
            var history = await persistedDb.Database.SqlQuery<string>($"SELECT history::text AS \"Value\" FROM contracts WHERE id={holding.Id}").SingleAsync();
            using var historyDoc = JsonDocument.Parse(history);
            var state = historyDoc.RootElement.EnumerateArray().Last(x => x.GetProperty("recordType").GetString() == "Contract").GetProperty("state");
            using var priceDoc = JsonDocument.Parse(state.GetProperty("agreedPriceSnapshot").GetString()!);
            Assert.True(priceDoc.RootElement.TryGetProperty("HoldingPolicy", out var policySnapshot), priceDoc.RootElement.ToString());
            Assert.Equal(2, policySnapshot.GetProperty("PolicySchemaVersion").GetInt32());
            Assert.Equal(7, policySnapshot.GetProperty("HoldingDays").GetInt32());
            Assert.Equal("900000", policySnapshot.GetProperty("RequiredHoldingDeposit").GetString());
            Assert.Equal(JsonValueKind.Null, state.GetProperty("holdingExpiryAt").ValueKind);
            Assert.True(string.IsNullOrEmpty(state.GetProperty("holdingLifecycleSnapshot").GetString()));
            Assert.Equal(0, await persistedDb.Database.SqlQuery<int>($"SELECT count(*)::int AS \"Value\" FROM payment_allocations WHERE target_deposit_contract_id={holding.Id}").SingleAsync());
            Assert.Equal(BHome.Domain.PropertyManagement.RoomStatus.Available,
                (await persistedDb.Set<BHome.Domain.PropertyManagement.Room>().AsNoTracking().SingleAsync(r => r.Id == Compact24SampleSeed.Id(40))).Status);
        }
        else
        {
            var settings = (await owner.GetFromJsonAsync<HoldingSettings>("/api/v1/contracts/holding-settings"))!;
            Assert.Equal(1, settings.PolicySchemaVersion);
            Assert.Equal(1, settings.HoldingMonths);
            Assert.Equal(1m, settings.DepositRentMonths);
            Assert.Equal(1, settings.Version);
            Assert.Equal(1, holdingQuote.PolicySchemaVersion);
            Assert.Equal(holdingQuote.MonthlyRent, holdingQuote.HoldingDeposit);
            Assert.Equal(Today.AddMonths(1), holdingQuote.EndDate);
            Assert.NotNull(holdingQuote.ExpiresAt);

            var legacyView = (await owner.GetFromJsonAsync<ContractView>(root))!;
            Assert.Equal(1, legacyView.PolicySchemaVersion);
            Assert.Equal(holdingQuote.StartDate, legacyView.StartDate);
            Assert.Equal(holdingQuote.EndDate, legacyView.EndDate);
            Assert.Equal(holdingQuote.HoldingDeposit, legacyView.RequiredDeposit);
            Assert.Equal(holdingQuote.ExpiresAt, legacyView.HoldingExpiresAt);
            Assert.Null(legacyView.HoldingDays);
            Assert.Null(legacyView.PaymentDeadlineHours);
            Assert.Null(legacyView.PaymentDeadlineAt);
            Assert.Null(legacyView.FullPaymentConfirmedAt);

            await using var legacyScope = host.Services.CreateAsyncScope();
            var legacyDb = legacyScope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
            var history = await legacyDb.Database.SqlQuery<string>($"SELECT history::text AS \"Value\" FROM contracts WHERE id={holding.Id}").SingleAsync();
            using var historyDoc = JsonDocument.Parse(history);
            var state = historyDoc.RootElement.EnumerateArray().Last(x => x.GetProperty("recordType").GetString() == "Contract").GetProperty("state");
            Assert.Equal(holdingQuote.ExpiresAt, state.GetProperty("holdingExpiryAt").GetDateTimeOffset());
            Assert.True(string.IsNullOrEmpty(state.GetProperty("holdingLifecycleSnapshot").GetString()));
            using var priceDoc = JsonDocument.Parse(state.GetProperty("agreedPriceSnapshot").GetString()!);
            Assert.False(priceDoc.RootElement.TryGetProperty("HoldingPolicy", out _));
        }
        if (dynamicHolding && holdingLibrary is not null)
        {
            var next = await Result<ContractTemplateVersionView>(await UploadHoldingTemplate($"/api/v1/contract-templates/{holdingLibrary!.Id}/versions")); await ConfirmHoldingTemplate(next);
            await Result<TemplateAssignmentView>(await owner.PutAsJsonAsync($"/api/v1/contract-templates/locations/{Compact24SampleSeed.Id(10)}/Holding", new TemplateAssignmentInput(next.Id, 1)));
            await Result<ContractTemplateVersionView>(await owner.PostAsync($"/api/v1/contract-templates/versions/{holdingVersion!.Id}/archive", null));
            await using var bindingScope = host.Services.CreateAsyncScope();
            var binding = await bindingScope.ServiceProvider.GetRequiredService<BHome.Infrastructure.Contracts.DynamicMainTemplateBinding>().ReadAsync(holding.Id, default);
            Assert.Equal(holdingVersion.Id, binding!.TemplateVersionId); Assert.Equal("Custom", binding.TemplateSource);
        }
        var qrPath = $"/api/v1/contracts/{holding.Id}/deposit-payment/transfer-instructions";
        if (qrPreview)
        {
            // Model a previously genuinely signed contract when sandbox QR is enabled later.
            // Request/job selections are scoped. This fixture changes the startup configuration
            // so later requests observe enablement without sharing mutable selected credentials.
            host.Services.GetRequiredService<Microsoft.Extensions.Options.IOptions<BHome.Application.PaymentsDebt.SePay.SePayOptions>>().Value.Enabled = true;
            await using var scope = host.Services.CreateAsyncScope();
            var db = scope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
            (await db.Set<Contract>().SingleAsync(c => c.Id == holding.Id)).PaymentMode = "Test";
            db.Add(new BHome.Domain.PaymentsDebt.ReceivingBankAccount { LocationId = Compact24SampleSeed.Id(10), BankIdentifier = "970416", AccountNumber = "12345678", AccountHolder = "SYNTHETIC TEST", Enabled = true, IsDevelopmentDemo = true, Version = 1, ConfirmedByUserId = Compact24SampleSeed.Id(1), ConfirmedAt = DateTimeOffset.UtcNow });
            await db.SaveChangesAsync();
            Assert.Equal(HttpStatusCode.Conflict, (await assignedStaff.GetAsync(qrPath)).StatusCode);
            var publisher = scope.ServiceProvider.GetRequiredService<INotificationEventPublisher>();
            await publisher.PublishPendingAsync(default);
            await publisher.PublishPendingAsync(default);
            var draftNotice = Assert.Single(await db.Set<BHome.Domain.Notifications.UserNotification>().AsNoTracking()
                .Where(n => n.RelatedObjectId == holding.Id && n.EventType == "HOLDING_DRAFT_CREATED").ToArrayAsync());
            Assert.Equal(Compact24SampleSeed.Id(1), draftNotice.RecipientUserId);
        }
        (await Post(owner, root + "/holding-approval", new HoldingDecisionInput("Synthetic Owner review"))).EnsureSuccessStatusCode();
        var holdingDeposit = dynamicHolding ? holdingQuote.HoldingDeposit : 3000000m;
        async Task Sign(string path)
        {
            (await owner.PostAsJsonAsync("/api/v1/digital-signing/signature-image/drawn",
                new BHome.Infrastructure.Contracts.DrawnSignatureInput(300, 100, [[[10, 70], [80, 20], [145, 65], [220, 50], [270, 30]]])))
                .EnsureSuccessStatusCode();
            var view = await owner.GetFromJsonAsync<ContractView>(path);
            var invitationInput = new SigningInvitationInput(DateTimeOffset.UtcNow.AddHours(1), view!.SnapshotHash, deferredContacts && path == root ? deliveryEmail : null);
            var invite = await Result<SigningInvitationResult>(await Post(owner, path + "/signing-invitations", invitationInput));
            var inviteToken = invite.Token!;
            if (path == root)
            {
                (await owner.DeleteAsync(path + "/signing-invitations/" + invite.Id)).EnsureSuccessStatusCode();
                var sent = await Result<SigningInvitationResult>(await Post(assignedStaff, path + "/signing-invitations", invitationInput));
                Assert.Null(sent.Token); Assert.Equal("InvitationAcceptedByProvider", sent.Status);
                inviteToken = Regex.Match(delivery.Messages.Last().Body, @"\b[A-F0-9]{64}\b").Value;
                Assert.Equal(64, inviteToken.Length);
                var staffStatus = await assignedStaff.GetFromJsonAsync<InternalSigningStatus>(path + "/internal-signing");
                Assert.Null(staffStatus!.DocumentHash); Assert.Contains("***", staffStatus.MaskedEmail!); Assert.False(staffStatus.CanContinue);
                var sentCount = delivery.Messages.Count;
                var retry = await Result<SigningInvitationResult>(await Post(assignedStaff, path + "/signing-invitations", new SigningInvitationInput(DateTimeOffset.UtcNow.AddHours(1), view.SnapshotHash)));
                Assert.Equal(sent.Id, retry.Id); Assert.Equal(sentCount, delivery.Messages.Count);
            }
            Assert.Contains("Mã OTP của bạn:", delivery.Messages.Last().Body);
            var otp = Regex.Match(delivery.Messages.Last().Body, @"\b[0-9]{6}\b").Value;
            var access = await Result<AnonymousSigningAccess>(await Post(guest, "/api/v1/contract-signing/verify", new AnonymousOtpInput(inviteToken, otp)));
            {
                if (ownerFirst && path == root)
                {
                    // Older invitations can have a reviewed PDF without a matching preview row.
                    await using var legacyScope = host.Services.CreateAsyncScope();
                    var legacyDb = legacyScope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
                    var stored = await legacyDb.Set<ContractDocumentFile>().SingleAsync(f => f.ContractId == holding.Id &&
                        f.Kind == ContractFileKind.Preview && f.TemplateId == HoldingDepositRenderer.TemplateId);
                    legacyDb.Remove(stored);
                    await legacyDb.SaveChangesAsync();
                }
                var preview = await Result<ContractDocumentView>(await Post(owner, path + "/previews", new { }));
                var ownerPdf = await owner.GetByteArrayAsync(path + $"/previews/{preview.Id}");
                var tenantDocument = await Post(guest, "/api/v1/contract-signing/document", new AnonymousSigningSession(inviteToken, access.Session));
                tenantDocument.EnsureSuccessStatusCode();
                Assert.Equal(ownerPdf, await tenantDocument.Content.ReadAsByteArrayAsync());
                Assert.Equal(access.DocumentHash, Convert.ToHexString(SHA256.HashData(ownerPdf)));
                using var pdf = new PdfDocument(new PdfReader(new MemoryStream(ownerPdf)));
                Assert.Equal(path == root ? HoldingDepositRenderer.TemplateId : "main-tenancy-docx-v1",
                    pdf.GetDocumentInfo().GetMoreInfo("BHomeSourceTemplate"));
            }
            if (path == root)
            {
                var otpOnly = await assignedStaff.GetFromJsonAsync<InternalSigningStatus>(path + "/internal-signing");
                Assert.Null(otpOnly!.TenantAcceptedAt); Assert.False(otpOnly.CanContinue);
                Assert.Equal(HttpStatusCode.Forbidden, (await Post(assignedStaff, path + "/internal-signing/owner-confirmation", new InternalOwnerAcceptance(access.DocumentHash, access.ConsentVersion, true))).StatusCode);
            }
            byte[]? ownerPdfBeforeTenant = null;
            if (ownerFirst)
            {
                var signed = await Result<SignatureView>(await Post(owner, path + "/signing",
                    new SigningInput(Guid.Empty, Method: SigningMethods.OwnerSession, Consent: true)));
                Assert.Equal("Signed", signed.Status);
                Assert.Equal("PendingSigning", (await owner.GetFromJsonAsync<ContractView>(path))!.Status);
                ownerPdfBeforeTenant = await owner.GetByteArrayAsync(path + "/document");
            }
            (await Post(guest, "/api/v1/contract-signing/accept", new AnonymousAcceptanceInput(inviteToken, access.Session, access.DocumentHash, access.ConsentVersion, true, [[new(.1, .2), new(.7, .6)]]))).EnsureSuccessStatusCode();
            if (!ownerFirst)
                await SignOwnerWithOtp(owner, assignedStaff, path, delivery, retiredUpload: externalOwner, ownerSession: ownerSession);

            var finalPdf = await owner.GetByteArrayAsync(path + "/document");
            if (ownerPdfBeforeTenant is not null)
                Assert.True(finalPdf.AsSpan().StartsWith(ownerPdfBeforeTenant));
            AssertBothSignatures(finalPdf, path == root ? HoldingDepositRenderer.TemplateId : MainTemplateSignatureSlots.TemplateId, ownerFirst);
        }
        // Payment before signing must not mark the room held or create a login.
        string? signedHoldingSnapshotHash = null;
        string? signedHoldingDocumentHash = null;
        if (!dynamicHolding && !qrPreview && !manualPaymentThenSePay)
            (await Post(owner, root + "/deposit-verifications", new DepositInput("HOLD-SYNTHETIC-" + Guid.NewGuid(), holdingDeposit, "Synthetic statement verified"))).EnsureSuccessStatusCode();
        await using (var scope = host.Services.CreateAsyncScope())
        {
            var service = scope.ServiceProvider.GetRequiredService<ContractService>();
            Assert.False(await service.AutomaticActivationReadyAsync(holding.Id, default));
            await Assert.ThrowsAsync<ContractException>(() => service.AutoActivatePaidMainAsync(holding.Id, default));
        }
        Assert.Equal(HttpStatusCode.Conflict, (await Post(owner, root + "/holding-activation", new { })).StatusCode);
        await Sign(root);
        if (dynamicHolding && !qrPreview && !manualPaymentThenSePay)
        {
            using var signedPayment = await Post(owner, root + "/deposit-verifications", new DepositInput("HOLD-SYNTHETIC-" + Guid.NewGuid(), holdingDeposit,
                "Synthetic statement verified after signing"));
            var signedPaymentBody = await signedPayment.Content.ReadAsStringAsync();
            Assert.True(signedPayment.IsSuccessStatusCode, $"Dynamic Holding manual verification failed: {(int)signedPayment.StatusCode} {signedPaymentBody}");
        }
        if (manualPaymentThenSePay)
        {
            var manualQr = (await assignedStaff.GetFromJsonAsync<BHome.Application.PaymentsDebt.ContractDepositInstructions>(qrPath))!;
            using var manualResponse = await Post(owner, root + "/deposit-verifications", new DepositInput("HOLD-MANUAL-" + Guid.NewGuid(), holdingDeposit,
                "Synthetic manual statement verification"));
            var manualResponseBody = await manualResponse.Content.ReadAsStringAsync();
            Assert.True(manualResponse.IsSuccessStatusCode, $"Manual Holding verification failed: {(int)manualResponse.StatusCode} {manualResponseBody}");
            var manuallyPaid = (await owner.GetFromJsonAsync<ContractView>(root))!;
            Assert.Equal(ContractStatus.Active.ToString(), manuallyPaid.Status);
            Assert.NotNull(manuallyPaid.FullPaymentConfirmedAt);
            Assert.NotNull(manuallyPaid.HoldingExpiresAt);
            Assert.NotNull(manuallyPaid.PriceLockedAt);
            var manualPaymentTimestamp = manuallyPaid.FullPaymentConfirmedAt;
            var manualExpiry = manuallyPaid.HoldingExpiresAt;
            var manualPriceLock = manuallyPaid.PriceLockedAt;
            Assert.Equal(holdingDeposit, (await owner.GetFromJsonAsync<HoldingDepositStatus>(root + "/holding-deposit"))!.Verified);
            await using (var manualScope = host.Services.CreateAsyncScope())
            {
                var manualDb = manualScope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
                var allocations = await manualDb.Database.SqlQuery<decimal>($"""
                    SELECT amount AS "Value" FROM payment_allocations WHERE target_deposit_contract_id={holding.Id}
                    """).ToArrayAsync();
                Assert.Equal(new[] { holdingDeposit }, allocations);
                var entries = await manualScope.ServiceProvider.GetRequiredService<BHome.Application.Contracts.IContractRepository>()
                    .DepositEntriesAsync(holding.Id, default);
                Assert.Single(entries);
            }
            (await SendSandbox(manualQr.TransferReference, holdingDeposit)).EnsureSuccessStatusCode();
            var afterSePay = (await owner.GetFromJsonAsync<ContractView>(root))!;
            Assert.Equal(manualPaymentTimestamp, afterSePay.FullPaymentConfirmedAt);
            Assert.Equal(manualExpiry, afterSePay.HoldingExpiresAt);
            Assert.Equal(manualPriceLock, afterSePay.PriceLockedAt);
            await using var mixedScope = host.Services.CreateAsyncScope();
            var mixedDb = mixedScope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
            Assert.Equal(1, await mixedDb.Database.SqlQuery<int>($"""
                SELECT count(*)::int AS "Value" FROM payment_allocations WHERE target_deposit_contract_id={holding.Id}
                """).SingleAsync());
            var sepayReference = "SP:" + Convert.ToHexString(SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(
                JsonSerializer.Serialize(new[] { "Test", "ACB", "12345678", "SYN-" + manualQr.TransferReference }))));
            Assert.Equal(1, await mixedDb.Database.SqlQuery<int>($"""
                SELECT count(*)::int AS "Value" FROM payments p
                WHERE p.provider_code='SEPAY:TEST' AND p.transaction_reference={sepayReference}
                  AND NOT EXISTS(SELECT 1 FROM payment_allocations a WHERE a.source_payment_id=p.id)
                """).SingleAsync());
            return;
        }
        if (qrPreview)
        {
            var qr = (await assignedStaff.GetFromJsonAsync<BHome.Application.PaymentsDebt.ContractDepositInstructions>(qrPath))!;
            Assert.False(qr.PreviewOnly); Assert.Equal("Test", qr.Mode);
            Assert.Equal(holdingDeposit.ToString(System.Globalization.CultureInfo.InvariantCulture), qr.OutstandingAmount);
            Assert.StartsWith("data:image/png;base64,", qr.QrImageDataUri);
            Assert.Matches("^BH[0-9]{8}$", qr.TransferReference);
            var repeat = (await assignedStaff.GetFromJsonAsync<BHome.Application.PaymentsDebt.ContractDepositInstructions>(qrPath))!;
            Assert.Equal(qr.TransferReference, repeat.TransferReference);
            Assert.Equal(HttpStatusCode.NotFound, (await assignedStaff.PostAsync($"/api/v1/integrations/sepay/testing/holdings/{holding.Id}/simulation/activate", null)).StatusCode);
            Assert.Equal("PendingActivation", (await owner.GetFromJsonAsync<ContractView>(root))!.Status);
            var unpaid = (await owner.GetFromJsonAsync<HoldingDepositStatus>(root + "/holding-deposit"))!;
            Assert.Equal(0m, unpaid.Verified);
            await using (var scope = host.Services.CreateAsyncScope())
                Assert.False(await scope.ServiceProvider.GetRequiredService<ContractService>().AutomaticActivationReadyAsync(holding.Id, default));
            var signedDocumentBeforePayment = await owner.GetByteArrayAsync(root + "/document");
            var signedDocumentHashBeforePayment = Convert.ToHexString(SHA256.HashData(signedDocumentBeforePayment));
            if (lateHoldingPayment)
            {
                var beforeLatePayment = (await owner.GetFromJsonAsync<ContractView>(root))!;
                Assert.NotNull(beforeLatePayment.PaymentDeadlineAt);
                latePaymentClock!.Set(beforeLatePayment.PaymentDeadlineAt.Value.AddSeconds(1));
                (await SendSandbox(qr.TransferReference, holdingDeposit)).EnsureSuccessStatusCode();
                var afterLatePayment = (await owner.GetFromJsonAsync<ContractView>(root))!;
                Assert.Equal(ContractStatus.PendingActivation.ToString(), afterLatePayment.Status);
                Assert.Null(afterLatePayment.FullPaymentConfirmedAt);
                Assert.Null(afterLatePayment.HoldingExpiresAt);
                Assert.Null(afterLatePayment.PriceLockedAt);
                Assert.Equal(0m, (await owner.GetFromJsonAsync<HoldingDepositStatus>(root + "/holding-deposit"))!.Verified);
                await using var lateScope = host.Services.CreateAsyncScope();
                var lateDb = lateScope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
                Assert.Equal(0, await lateDb.Database.SqlQuery<int>($"""
                    SELECT count(*)::int AS "Value" FROM payment_allocations WHERE target_deposit_contract_id={holding.Id}
                    """).SingleAsync());
                Assert.Equal(BHome.Domain.PropertyManagement.RoomStatus.Available,
                    (await lateDb.Set<BHome.Domain.PropertyManagement.Room>().AsNoTracking().SingleAsync(r => r.Id == Compact24SampleSeed.Id(40))).Status);
                var expiryJob = lateScope.ServiceProvider.GetServices<BHome.Application.Jobs.IBackgroundJobHandler>()
                    .Single(j => j.Name == "contract-expiry");
                await expiryJob.ExecuteAsync(new(Guid.NewGuid(), "synthetic-unpaid-deadline", "{}"), default);
                var deadlineExpired = (await owner.GetFromJsonAsync<ContractView>(root))!;
                Assert.Equal(ContractStatus.Cancelled.ToString(), deadlineExpired.Status);
                Assert.Equal(beforeLatePayment.PaymentDeadlineAt, deadlineExpired.PaymentDeadlineAt);
                Assert.Null(deadlineExpired.FullPaymentConfirmedAt);
                Assert.Null(deadlineExpired.HoldingExpiresAt);
                Assert.Equal(beforeLatePayment.SnapshotHash, deadlineExpired.SnapshotHash);
                Assert.Equal(signedDocumentHashBeforePayment,
                    Convert.ToHexString(SHA256.HashData(await owner.GetByteArrayAsync(root + "/document"))));
                await expiryJob.ExecuteAsync(new(Guid.NewGuid(), "synthetic-unpaid-deadline-retry", "{}"), default);
                Assert.Equal(ContractStatus.Cancelled.ToString(), (await owner.GetFromJsonAsync<ContractView>(root))!.Status);
                Assert.Equal(0, await lateDb.Database.SqlQuery<int>($"""
                    SELECT count(*)::int AS "Value" FROM payment_allocations WHERE target_deposit_contract_id={holding.Id}
                    """).SingleAsync());
                return;
            }
            if (rollbackHoldingPayment)
            {
                var triggerSuffix = Guid.NewGuid().ToString("N");
                var triggerName = "bhome_test_fail_contract_" + triggerSuffix;
                var functionName = "bhome_test_fail_contract_fn_" + triggerSuffix;
                var bankReference = "SP:" + Convert.ToHexString(SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(
                    JsonSerializer.Serialize(new[] { "Test", "ACB", "12345678", "SYN-" + qr.TransferReference }))));
                await using (var triggerConnection = new Npgsql.NpgsqlConnection(fixture.Connection))
                {
                    await triggerConnection.OpenAsync();
                    await using var install = new Npgsql.NpgsqlCommand($"""
                        CREATE FUNCTION public.{functionName}() RETURNS trigger LANGUAGE plpgsql AS $$
                        BEGIN
                          IF NEW.id = '{holding.Id:D}'::uuid THEN
                            RAISE EXCEPTION 'synthetic contract write failure for payment rollback' USING ERRCODE='23514';
                          END IF;
                          RETURN NEW;
                        END $$;
                        CREATE TRIGGER {triggerName} BEFORE UPDATE ON contracts
                          FOR EACH ROW EXECUTE FUNCTION public.{functionName}();
                        """, triggerConnection);
                    await install.ExecuteNonQueryAsync();
                }
                try
                {
                    using var failedCallback = await SendSandbox(qr.TransferReference, holdingDeposit);
                    var failureBody = await failedCallback.Content.ReadAsStringAsync();
                    Assert.False(failedCallback.IsSuccessStatusCode,
                        $"Expected the disposable contract-write trigger to fail the payment transaction; response={(int)failedCallback.StatusCode} {failureBody}");
                    Assert.Equal(ContractStatus.PendingActivation.ToString(), (await owner.GetFromJsonAsync<ContractView>(root))!.Status);
                    var unchanged = (await owner.GetFromJsonAsync<ContractView>(root))!;
                    Assert.Null(unchanged.FullPaymentConfirmedAt);
                    Assert.Null(unchanged.HoldingExpiresAt);
                    Assert.Null(unchanged.PriceLockedAt);
                    Assert.Equal(0m, (await owner.GetFromJsonAsync<HoldingDepositStatus>(root + "/holding-deposit"))!.Verified);
                    await using var rollbackScope = host.Services.CreateAsyncScope();
                    var rollbackDb = rollbackScope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
                    Assert.Equal(0, await rollbackDb.Database.SqlQuery<int>($"""
                        SELECT count(*)::int AS "Value" FROM payments
                        WHERE provider_code='SEPAY:TEST' AND transaction_reference={bankReference}
                        """).SingleAsync());
                    Assert.Equal(0, await rollbackDb.Database.SqlQuery<int>($"""
                        SELECT count(*)::int AS "Value" FROM payment_allocations WHERE target_deposit_contract_id={holding.Id}
                        """).SingleAsync());
                    Assert.Equal(BHome.Domain.PropertyManagement.RoomStatus.Available,
                        (await rollbackDb.Set<BHome.Domain.PropertyManagement.Room>().AsNoTracking().SingleAsync(r => r.Id == Compact24SampleSeed.Id(40))).Status);
                }
                finally
                {
                    await using var cleanup = new Npgsql.NpgsqlConnection(fixture.Connection);
                    await cleanup.OpenAsync();
                    await using var drop = new Npgsql.NpgsqlCommand($"DROP TRIGGER IF EXISTS {triggerName} ON contracts; DROP FUNCTION IF EXISTS public.{functionName}();", cleanup);
                    await drop.ExecuteNonQueryAsync();
                }
                using var retryCallback = await SendSandbox(qr.TransferReference, holdingDeposit);
                Assert.True(retryCallback.IsSuccessStatusCode, await retryCallback.Content.ReadAsStringAsync());
                var recovered = (await owner.GetFromJsonAsync<ContractView>(root))!;
                Assert.Equal(ContractStatus.Active.ToString(), recovered.Status);
                Assert.NotNull(recovered.FullPaymentConfirmedAt);
                Assert.Equal(recovered.FullPaymentConfirmedAt.Value.AddDays(7), recovered.HoldingExpiresAt);
                await using var recoveredScope = host.Services.CreateAsyncScope();
                var recoveredDb = recoveredScope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
                Assert.Equal(1, await recoveredDb.Database.SqlQuery<int>($"""
                    SELECT count(*)::int AS "Value" FROM payments
                    WHERE provider_code='SEPAY:TEST' AND transaction_reference={bankReference}
                    """).SingleAsync());
                Assert.Equal(1, await recoveredDb.Database.SqlQuery<int>($"""
                    SELECT count(*)::int AS "Value" FROM payment_allocations WHERE target_deposit_contract_id={holding.Id}
                    """).SingleAsync());
                Assert.Equal(BHome.Domain.PropertyManagement.RoomStatus.OnHold,
                    (await recoveredDb.Set<BHome.Domain.PropertyManagement.Room>().AsNoTracking().SingleAsync(r => r.Id == Compact24SampleSeed.Id(40))).Status);
                return;
            }
            if (dynamicHolding)
            {
                (await SendSandbox(qr.TransferReference, holdingDeposit - 1m, "-PARTIAL")).EnsureSuccessStatusCode();
                var partial = (await owner.GetFromJsonAsync<ContractView>(root))!;
                Assert.Equal(ContractStatus.PendingActivation.ToString(), partial.Status);
                Assert.Null(partial.FullPaymentConfirmedAt);
                Assert.Null(partial.HoldingExpiresAt);
                Assert.Null(partial.PriceLockedAt);
                await using var partialScope = host.Services.CreateAsyncScope();
                var partialDb = partialScope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
                Assert.Equal(0, await partialDb.Database.SqlQuery<int>($"""
                    SELECT count(*)::int AS "Value" FROM payment_allocations WHERE target_deposit_contract_id={holding.Id}
                    """).SingleAsync());
            }
            (await SendSandbox(qr.TransferReference, holdingDeposit)).EnsureSuccessStatusCode();
            var paidOnce = (await owner.GetFromJsonAsync<ContractView>(root))!;
            (await SendSandbox(qr.TransferReference, holdingDeposit)).EnsureSuccessStatusCode();
            Assert.Equal(holdingDeposit, (await owner.GetFromJsonAsync<HoldingDepositStatus>(root + "/holding-deposit"))!.Verified);
            if (dynamicHolding)
            {
                var paid = (await owner.GetFromJsonAsync<ContractView>(root))!;
                signedHoldingSnapshotHash = paid.SnapshotHash;
                signedHoldingDocumentHash = signedDocumentHashBeforePayment;
                Assert.Equal(ContractStatus.Active.ToString(), paid.Status);
                Assert.NotNull(paid.FullPaymentConfirmedAt);
                Assert.NotNull(paid.PaymentDeadlineAt);
                Assert.Equal(paidOnce.FullPaymentConfirmedAt, paid.FullPaymentConfirmedAt);
                Assert.Equal(paidOnce.HoldingExpiresAt, paid.HoldingExpiresAt);
                Assert.Equal(paidOnce.PriceLockedAt, paid.PriceLockedAt);
                Assert.Equal(paidOnce.ActivatedAt, paid.ActivatedAt);
                Assert.Equal(paid.FullPaymentConfirmedAt!.Value.AddDays(7), paid.HoldingExpiresAt);
                Assert.NotNull(paid.PriceLockedAt);
                Assert.NotNull(paid.BothPartiesSignedAt);
                Assert.True(paid.PaymentDeadlineAt > paid.BothPartiesSignedAt);
                var signedDocumentAfterPayment = await owner.GetByteArrayAsync(root + "/document");
                Assert.Equal(signedDocumentHashBeforePayment, Convert.ToHexString(SHA256.HashData(signedDocumentAfterPayment)));
                await using var paymentScope = host.Services.CreateAsyncScope();
                var paymentDb = paymentScope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
                Assert.Equal(BHome.Domain.PropertyManagement.RoomStatus.OnHold,
                    (await paymentDb.Set<BHome.Domain.PropertyManagement.Room>().AsNoTracking().SingleAsync(r => r.Id == Compact24SampleSeed.Id(40))).Status);
                var allocationCount = await paymentDb.Database.SqlQuery<int>($"""
                    SELECT count(*)::int AS "Value" FROM payment_allocations
                    WHERE target_deposit_contract_id={holding.Id}
                    """).SingleAsync();
                var verifiedPaymentCount = await paymentDb.Database.SqlQuery<int>($"""
                    SELECT count(DISTINCT p.id)::int AS "Value" FROM payment_allocations a
                    JOIN payments p ON p.id=a.source_payment_id
                    WHERE a.target_deposit_contract_id={holding.Id} AND p.status='VERIFIED'
                    """).SingleAsync();
                var receiptAmount = await paymentDb.Database.SqlQuery<decimal>($"""
                    SELECT COALESCE(max(p.amount),0) AS "Value" FROM payment_allocations a
                    JOIN payments p ON p.id=a.source_payment_id
                    WHERE a.target_deposit_contract_id={holding.Id} AND p.status='VERIFIED'
                    """).SingleAsync();
                var receiptVerifiedAt = await paymentDb.Database.SqlQuery<DateTimeOffset>($"""
                    SELECT max(p.verified_at) AS "Value" FROM payment_allocations a
                    JOIN payments p ON p.id=a.source_payment_id
                    WHERE a.target_deposit_contract_id={holding.Id} AND p.status='VERIFIED'
                    """).SingleAsync();
                var receiptOccurredAt = await paymentDb.Database.SqlQuery<DateTimeOffset>($"""
                    SELECT max(p.received_at) AS "Value" FROM payment_allocations a
                    JOIN payments p ON p.id=a.source_payment_id
                    WHERE a.target_deposit_contract_id={holding.Id} AND p.status='VERIFIED'
                    """).SingleAsync();
                var allocated = await paymentDb.Database.SqlQuery<decimal>($"""
                    SELECT COALESCE(sum(a.amount),0) AS "Value" FROM payment_allocations a
                    JOIN payments p ON p.id=a.source_payment_id
                    WHERE a.target_deposit_contract_id={holding.Id} AND p.status='VERIFIED'
                    """).SingleAsync();
                var legacyVerificationEntries = await paymentScope.ServiceProvider.GetRequiredService<BHome.Application.Contracts.IContractRepository>()
                    .DepositEntriesAsync(holding.Id, default);
                var diagnostic = $"SePay payment ledger: verifiedPayments={verifiedPaymentCount}, receiptAmount={receiptAmount}, allocationCount={allocationCount}, allocated={allocated}; " +
                    $"legacy NativeDepositVerification entries={legacyVerificationEntries.Count}; PaymentDeadlineAt={paid.PaymentDeadlineAt:O}, receiptOccurredAt={receiptOccurredAt:O}, receiptVerifiedAt={receiptVerifiedAt:O}, " +
                    $"FullPaymentConfirmedAt={paid.FullPaymentConfirmedAt:O}, HoldingExpiresAt={paid.HoldingExpiresAt:O}, PriceLockedAt={paid.PriceLockedAt:O}";
                Assert.True(allocationCount == 1 && verifiedPaymentCount == 1 && receiptAmount == holdingDeposit && allocated == holdingDeposit &&
                    receiptOccurredAt < paid.PaymentDeadlineAt.Value && receiptVerifiedAt < paid.PaymentDeadlineAt.Value, diagnostic);
                Assert.Empty(legacyVerificationEntries);
            }
        }
        if (!dynamicHolding)
        {
            var ready = await owner.GetFromJsonAsync<ActivationReadiness>(root + "/activation-readiness");
            if (!ready!.Ready && qrPreview)
            {
                await using var legacyDiagnosticScope = host.Services.CreateAsyncScope();
                var legacyRepository = legacyDiagnosticScope.ServiceProvider.GetRequiredService<BHome.Application.Contracts.IContractRepository>();
                var legacyContract = await legacyRepository.FindAsync(holding.Id, default);
                var verifiedAmount = await legacyRepository.DepositTotalAsync(holding.Id, default);
                var accepted = legacyContract is not null && BHome.Application.Contracts.AnonymousContractSigningService.Complete(legacyContract);
                var entries = await legacyRepository.DepositEntriesAsync(holding.Id, default);
                Assert.True(ready.Ready, $"Activation blockers: {string.Join(",", ready.Blockers)}; verified={verifiedAmount}; legacyEntries={entries.Count}; " +
                    $"internalAcceptanceComplete={accepted}; schema={legacyContract?.AgreedPriceSnapshot}; lifecycle={legacyContract?.HoldingLifecycleSnapshot}; " +
                    $"expiry={legacyContract?.HoldingExpiryAt:O}; terms={legacyContract?.Terms}; view={JsonSerializer.Serialize(await owner.GetFromJsonAsync<ContractView>(root))}");
            }
            Assert.True(ready.Ready, $"Activation blockers: {string.Join(",", ready.Blockers)}; view={JsonSerializer.Serialize(await owner.GetFromJsonAsync<ContractView>(root))}");
            await RunAutomaticActivation(holding.Id);
        }
        await using (var scope = host.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
            Assert.Equal(ContractStatus.Active, (await db.Set<Contract>().SingleAsync(c => c.Id == holding.Id)).Status);
            Assert.Equal(BHome.Domain.PropertyManagement.RoomStatus.OnHold,
                (await db.Set<BHome.Domain.PropertyManagement.Room>().SingleAsync(r => r.Id == Compact24SampleSeed.Id(40))).Status);
            Assert.Equal(usersBefore, await db.Users.CountAsync());
            Assert.Null((await db.Set<Resident>().SingleAsync(r => r.Id == residentId)).TenantUserId);
            var mailContent = scope.ServiceProvider.GetRequiredService<BHome.Infrastructure.Modules.Notifications.NotificationEmailContent>();
            var confirmation = await mailContent.HoldingConfirmationAsync(holding.Id, Compact24SampleSeed.Id(1), default);
            Assert.NotNull(confirmation);
            var attachment = Assert.Single(confirmation.Value.Attachments, a => a.FileName.StartsWith("Hop-dong-", StringComparison.Ordinal));
            Assert.Equal(await owner.GetByteArrayAsync(root + "/document"), attachment.Content);
            if (deferredContacts) Assert.Equal(deliveryEmail, (await db.Set<Resident>().SingleAsync(r => r.Id == residentId)).ContactEmail);
        }
        if (finalChecks)
        {
            var beforeSigned = await owner.GetByteArrayAsync(root + "/document");
            await using var expiryScope = host.Services.CreateAsyncScope();
            var bindingService = expiryScope.ServiceProvider.GetRequiredService<BHome.Infrastructure.Contracts.DynamicMainTemplateBinding>(); var binding = await bindingService.ReadAsync(holding.Id, default);
            fixture.Clock.Change(DateOnly.FromDateTime(holdingQuote.ExpiresAt!.Value.ToOffset(TimeSpan.FromHours(7)).DateTime).AddDays(1), fixture.Clock.Read().Version);
            async Task Expire() { await using var scope = host.Services.CreateAsyncScope(); await scope.ServiceProvider.GetServices<BHome.Application.Jobs.IBackgroundJobHandler>().Single(j => j.Name == "contract-expiry").ExecuteAsync(new(Guid.NewGuid(), "synthetic-expiry", "{}"), default); }
            var raceConversion = Post(owner, root + "/holding-conversion", new HoldingConversionInput());
            await Task.WhenAll(Expire(), raceConversion); Assert.False((await raceConversion).IsSuccessStatusCode); await Expire();
            Assert.Equal("Expired", (await owner.GetFromJsonAsync<ContractView>(root))!.Status);
            Assert.False((await Post(owner, root + "/holding-conversion", new HoldingConversionInput())).IsSuccessStatusCode);
            Assert.Equal(binding, await bindingService.ReadAsync(holding.Id, default));
            var expiryDb = expiryScope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
            Assert.Equal(BHome.Domain.PropertyManagement.RoomStatus.Available, (await expiryDb.Set<BHome.Domain.PropertyManagement.Room>().AsNoTracking().SingleAsync(r => r.Id == Compact24SampleSeed.Id(40))).Status);
            var repository = expiryScope.ServiceProvider.GetRequiredService<IContractRepository>();
            var review = Assert.Single(await repository.SettlementReviewsAsync(holding.Id, default)); Assert.Equal("PendingManualReview", review.Decision);
            Assert.Equal(holdingDeposit, await repository.DepositTotalAsync(holding.Id, default));
            Assert.Equal(beforeSigned, await owner.GetByteArrayAsync(root + "/document"));
            Assert.Equal(holdingDeposit, (await owner.GetFromJsonAsync<HoldingDepositStatus>(root + "/holding-deposit"))!.Verified);
            return;
        }
        if (cancellationCause is { } cause)
        {
            var cancel = new HoldingCancellationInput("Synthetic verified cancellation cause and original depositor", cause, true); var cancellationKey = Guid.NewGuid();
            Assert.Equal(HttpStatusCode.BadRequest, (await Post(owner, root + "/holding-cancellation", cancel with { HumanConfirmed = false })).StatusCode);
            Assert.Equal(HttpStatusCode.Unauthorized, (await Post(guest, root + "/holding-cancellation", cancel)).StatusCode);
            Assert.Equal(HttpStatusCode.BadRequest, (await Post(owner, root + "/holding-cancellation", new { reason = "Synthetic unspecified cause", humanConfirmed = true })).StatusCode);
            var commands = await Task.WhenAll(Post(owner, root + "/holding-cancellation", cancel, cancellationKey), Post(owner, root + "/holding-cancellation", cancel, cancellationKey));
            var cancelled = await Result<ContractView>(commands[0]); Assert.Equal(cancelled.Id, (await Result<ContractView>(commands[1])).Id);
            Assert.Equal("Cancelled", cancelled.Status);
            Assert.Equal(cancelled.Id, (await Result<ContractView>(await Post(owner, root + "/holding-cancellation", cancel, cancellationKey))).Id);
            Assert.Equal(HttpStatusCode.Conflict, (await Post(owner, root + "/holding-cancellation", cancel with { Cause = cause == HoldingCancellationCause.TenantVoluntary ? HoldingCancellationCause.OwnerCannotProvideRoom : HoldingCancellationCause.TenantVoluntary }, cancellationKey)).StatusCode);
            var status = await owner.GetFromJsonAsync<HoldingDepositStatus>(root + "/holding-deposit");
            Assert.Equal(cause == HoldingCancellationCause.TenantVoluntary ? "Forfeited" : "RefundPending", status!.Disposition!.Status);
            Assert.Equal(cause == HoldingCancellationCause.TenantVoluntary ? holdingDeposit : 0, status.Disposition.ForfeitedAmount);
            await using (var savedScope = host.Services.CreateAsyncScope())
            {
                var savedReview = await savedScope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>().Set<ContractSettlementReview>().SingleAsync(r => r.ContractId == holding.Id);
                Assert.Equal(status.Disposition.FinancialReference, savedReview.LedgerReference);
                Assert.Equal(HoldingCancellationRules.Reference(holding.Id, savedReview), savedReview.LedgerReference);
            }
            var source = await Result<BHome.Application.Finance.RefundSource>(await owner.GetAsync(root + "/deposit-refunds"));
            var refundInput = new BHome.Application.Finance.DepositRefundInput(new(residentId, holdingDeposit, "Synthetic verified original depositor", true), source.FinancialReference!, true, true);
            if (cause == HoldingCancellationCause.TenantVoluntary)
            {
                Assert.Contains("holding_deposit_forfeited", source.Blockers!);
                Assert.Equal(HttpStatusCode.Conflict, (await Post(owner, root + "/deposit-refunds", refundInput)).StatusCode);
                Assert.Empty(source.Requests);
            }
            else
            {
                Assert.Empty(source.Blockers!); Assert.Equal(holdingDeposit, source.AvailableAmount);
                var refund = await Result<BHome.Application.Finance.RefundView>(await Post(owner, root + "/deposit-refunds", refundInput)); Assert.Equal("REQUESTED", refund.Status);
                var decision = await Result<BHome.Application.Finance.RefundView>(await Post(owner, $"/api/v1/refund-requests/{refund.Id}/decision", new BHome.Application.Finance.RefundDecision(1, true, "Synthetic verified external refund obligation", true)));
                Assert.Equal("APPROVED", decision.Status);
                Assert.Equal("RefundReserved", (await owner.GetFromJsonAsync<HoldingDepositStatus>(root + "/holding-deposit"))!.Disposition!.Status);
                using var image = new OpenCvSharp.Mat(40, 100, OpenCvSharp.MatType.CV_8UC3, OpenCvSharp.Scalar.White); var bytes = image.ImEncode(".png");
                var executeKey = Guid.NewGuid(); var executedAt = DateTimeOffset.UtcNow;
                async Task<HttpResponseMessage> Execute()
                {
                    var form = new MultipartFormDataContent { { new StringContent(decision.Version.ToString()), "expectedVersion" }, { new StringContent(executedAt.ToString("O")), "executedAt" }, { new StringContent("SYN-HOLD-" + executeKey), "externalReference" }, { new StringContent("Synthetic verified bank refund evidence"), "reason" }, { new StringContent("true"), "humanConfirmed" } };
                    var photo = new ByteArrayContent(bytes); photo.Headers.ContentType = new("image/png"); form.Add(photo, "evidence", "synthetic.png");
                    var request = new HttpRequestMessage(HttpMethod.Post, $"/api/v1/refund-requests/{refund.Id}/execution") { Content = form }; request.Headers.Add("Idempotency-Key", executeKey.ToString()); return await owner.SendAsync(request);
                }
                foreach (var result in await Task.WhenAll(Execute(), Execute())) Assert.Equal("COMPLETED", (await Result<BHome.Application.Finance.RefundView>(result)).Status);
                Assert.Equal("RefundCompleted", (await owner.GetFromJsonAsync<HoldingDepositStatus>(root + "/holding-deposit"))!.Disposition!.Status);
                Assert.Equal(0, (await Result<BHome.Application.Finance.RefundSource>(await owner.GetAsync(root + "/deposit-refunds"))).AvailableAmount);
            }
            await using var cancellationScope = host.Services.CreateAsyncScope(); var cancelledDb = cancellationScope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
            Assert.Equal(usersBefore, await cancelledDb.Users.CountAsync()); Assert.Null((await cancelledDb.Set<Resident>().SingleAsync(r => r.Id == residentId)).TenantUserId);
            Assert.Equal(BHome.Domain.PropertyManagement.RoomStatus.Available, (await cancelledDb.Set<BHome.Domain.PropertyManagement.Room>().SingleAsync(r => r.Id == cancelled.RoomId)).Status);
            Assert.Equal(1, await cancelledDb.Set<ContractSettlementReview>().CountAsync(r => r.ContractId == holding.Id));
            var finances = await cancellationScope.ServiceProvider.GetRequiredService<BHome.Application.Finance.IFinancialReportRepository>()
                .ReadAsync(new(Today.AddDays(-1), Today, RoomId: cancelled.RoomId), default);
            Assert.False(finances.HasUnclassifiedRefunds); Assert.Equal(cause == HoldingCancellationCause.OwnerCannotProvideRoom ? holdingDeposit : 0, finances.VerifiedDepositReturns);
            Assert.Equal(cause == HoldingCancellationCause.TenantVoluntary ? holdingDeposit : 0, Assert.Single(finances.Locations).HoldingForfeitures);
            for (var pass = 0; pass < 3; pass++)
                await cancellationScope.ServiceProvider.GetRequiredService<INotificationEventPublisher>().PublishPendingAsync(default);
            var notices = (await owner.GetFromJsonAsync<BHome.Application.PropertyManagement.PagedResult<NotificationView>>("/api/v1/notifications?category=Contract&pageSize=100"))!.Items;
            Assert.Single(notices, n => n.RelatedObjectId == holding.Id && n.Title == (cause == HoldingCancellationCause.TenantVoluntary ? "Giữ chỗ đã hủy theo yêu cầu Tenant, cọc không hoàn" : "Giữ chỗ đã hủy do không cung cấp được phòng, chờ xử lý hoàn cọc"));
            if (cause == HoldingCancellationCause.OwnerCannotProvideRoom) Assert.Single(notices, n => n.RelatedObjectId == holding.Id && n.Title == "Giao dịch hoàn cọc đã được xác minh thủ công");
            Assert.Equal(HttpStatusCode.Conflict, (await Post(owner, root + "/holding-conversion", new HoldingConversionInput(200000))).StatusCode);
            return;
        }
        byte[]? originalHolding = null;
        if (dynamicHolding && holdingLibrary is not null)
        {
            var records = (await owner.GetFromJsonAsync<ContractDocumentView[]>(root + "/previews"))!;
            originalHolding = await owner.GetByteArrayAsync(root + $"/previews/{records[0].Id}");
            await using var snapshotScope = host.Services.CreateAsyncScope();
            var holdingBinding = await snapshotScope.ServiceProvider.GetRequiredService<BHome.Infrastructure.Contracts.DynamicMainTemplateBinding>().ReadAsync(holding.Id, default);
            Assert.NotNull(holdingBinding); Assert.Equal("Holding", holdingBinding.ContractType);
            var path = Path.Combine(Environment.GetEnvironmentVariable("BHOME_CONTRACT_QA_DIR") ?? Path.GetTempPath(), $"dynamic-holding-main-{dynamicMain}.pdf"); Directory.CreateDirectory(Path.GetDirectoryName(path)!); await File.WriteAllBytesAsync(path, originalHolding);
        }
        var conversion = new HoldingConversionInput(RequireInitialPayment: qrPreview, StartDate: Today, EndDate: Today.AddMonths(6));
        var main = await Result<ContractId>(await Post(owner, root + "/holding-conversion", conversion));
        var convertedAgain = await Result<ContractId>(await Post(owner, root + "/holding-conversion", conversion));
        Assert.Equal(main.Id, convertedAgain.Id);
        if (dynamicHolding)
        {
            var holdingAfterConversion = (await owner.GetFromJsonAsync<ContractView>(root))!;
            Assert.Equal(signedHoldingSnapshotHash, holdingAfterConversion.SnapshotHash);
            Assert.Equal(2, holdingAfterConversion.PolicySchemaVersion);
            Assert.Equal(7, holdingAfterConversion.HoldingDays);
            Assert.Equal(signedHoldingDocumentHash,
                Convert.ToHexString(SHA256.HashData(await owner.GetByteArrayAsync(root + "/document"))));
        }
        if (originalHolding is not null)
        {
            var records = (await owner.GetFromJsonAsync<ContractDocumentView[]>(root + "/previews"))!;
            Assert.Equal(originalHolding, await owner.GetByteArrayAsync(root + $"/previews/{records[0].Id}"));
        }
        var mainRoot = $"/api/v1/contracts/{main.Id}";
        var preview = await Result<ContractDocumentView>(await Post(assignedStaff, mainRoot + "/previews", new { }));
        var previews = await assignedStaff.GetFromJsonAsync<ContractDocumentView[]>(mainRoot + "/previews");
        Assert.Contains(previews!, p => p.Id == preview.Id);
        var previewPdf = await assignedStaff.GetByteArrayAsync(mainRoot + $"/previews/{preview.Id}");
        Assert.StartsWith("%PDF-", System.Text.Encoding.ASCII.GetString(previewPdf));
        if (dynamicMain)
        {
            await using var boundScope = host.Services.CreateAsyncScope();
            var bound = await boundScope.ServiceProvider.GetRequiredService<BHome.Infrastructure.Contracts.DynamicMainTemplateBinding>().ReadAsync(main.Id, default); Assert.NotNull(bound); Assert.Equal("SystemDefault", bound.TemplateSource);
            using var pdf = new iText.Kernel.Pdf.PdfDocument(new iText.Kernel.Pdf.PdfReader(new MemoryStream(previewPdf)));
            var text = string.Concat(Enumerable.Range(1, pdf.GetNumberOfPages()).Select(n => iText.Kernel.Pdf.Canvas.Parser.PdfTextExtractor.GetTextFromPage(pdf.GetPage(n))));
            Assert.Contains("Tiền giữ chỗ đã cấn trừ", text); Assert.DoesNotContain("BHOMEANCHOR", text);
            var output = Path.Combine(Environment.GetEnvironmentVariable("BHOME_CONTRACT_QA_DIR") ?? Path.GetTempPath(), "dynamic-holding-to-main.pdf"); Directory.CreateDirectory(Path.GetDirectoryName(output)!); await File.WriteAllBytesAsync(output, previewPdf);
        }
        Assert.Equal(System.Net.HttpStatusCode.Forbidden, (await assignedStaff.GetAsync(mainRoot + "/deposit-verifications")).StatusCode);
        if (deferredContacts)
        {
            await using var scope = host.Services.CreateAsyncScope();
            var db = scope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
            var resident = await db.Set<Resident>().SingleAsync(r => r.Id == residentId);
            resident.ContactEmail = "updated-profile@example.invalid";
            await db.SaveChangesAsync();

            var signing = await assignedStaff.GetFromJsonAsync<InternalSigningStatus>(mainRoot + "/internal-signing");
            Assert.True(signing!.UsesHoldingEmail);
            Assert.Equal(deliveryEmail[..1] + "***" + deliveryEmail[deliveryEmail.IndexOf('@')..], signing.MaskedEmail);
        }
        await Sign(mainRoot);
        if (deferredContacts)
            Assert.Equal(deliveryEmail, delivery.Messages.Last(m => m.EventType == "CONTRACT_SIGNING_INVITATION").Destination);
        if (qrPreview)
        {
            var quote = await Result<BHome.Application.PaymentsDebt.MainInitialPaymentView>(await owner.PostAsync(mainRoot + "/initial-payment/transfer-instructions", null));
            Assert.True(quote.IsDevelopmentDemo);
            Assert.Equal(3_000_000m, quote.RequiredDeposit);
            Assert.Equal(holdingDeposit, quote.HoldingCredit);
            Assert.Equal(holdingDeposit, quote.VerifiedDeposit);
            Assert.Equal(Math.Max(0m, quote.RequiredDeposit - holdingDeposit), quote.OutstandingDeposit);
            Assert.Equal(3_000_000m, quote.FirstMonthRent);
            Assert.Equal(quote.FirstMonthRent + quote.OutstandingDeposit, quote.OutstandingAmount);
            Assert.DoesNotContain(quote.Charges, p => p.Code is "SYN_INTERNET" or "SYN_PERSON" or "ELECTRICITY" or "WATER");
            Assert.Empty(quote.MeteredRates);
            var mainView = (await owner.GetFromJsonAsync<ContractView>(mainRoot))!;
            Assert.Equal(mainView.MonthlyRent, quote.FirstMonthRent);
            Assert.Equal(quote.RequiredDeposit - quote.VerifiedDeposit + quote.FirstMonthRent, quote.OutstandingAmount);
            Assert.Equal(mainView.MonthlyRent, Assert.Single(quote.Charges, p => p.Code == "RENT").Amount);
            Assert.StartsWith("data:image/png;base64,", quote.QrImageDataUri);
            (await SendSandbox(quote.TransferReference!, quote.OutstandingAmount)).EnsureSuccessStatusCode();
            (await SendSandbox(quote.TransferReference!, quote.OutstandingAmount)).EnsureSuccessStatusCode();
            var paid = (await owner.GetFromJsonAsync<BHome.Application.PaymentsDebt.MainInitialPaymentView>(mainRoot + "/initial-payment"))!;
            Assert.True(paid.Paid); Assert.Equal(0m, paid.OutstandingAmount);
            if (expireAfterInitialPayment)
            {
                fixture.Clock.Change(DateOnly.FromDateTime(holdingQuote.ExpiresAt!.Value.ToOffset(TimeSpan.FromHours(7)).DateTime).AddDays(1), fixture.Clock.Read().Version);
                await using var expiryScope = host.Services.CreateAsyncScope();
                var expiryTask = expiryScope.ServiceProvider.GetServices<BHome.Application.Jobs.IBackgroundJobHandler>()
                    .Single(j => j.Name == "contract-expiry").ExecuteAsync(new(Guid.NewGuid(), "synthetic-paid-expiry", "{}"), default);
                var activationTask = Post(owner, mainRoot + "/activate", new { });
                await Task.WhenAll(expiryTask, activationTask);
                Assert.Equal(HttpStatusCode.Conflict, (await activationTask).StatusCode);
                var cancelled = (await owner.GetFromJsonAsync<ContractView>(mainRoot))!;
                Assert.Equal("Cancelled", cancelled.Status);
                Assert.Equal(holdingDeposit, cancelled.HoldingExpiry!.ForfeitedHolding);
                Assert.Equal(paid.FirstMonthRent, cancelled.HoldingExpiry.InitialRent);
                Assert.Equal(quote.OutstandingAmount, cancelled.HoldingExpiry.RefundOrReviewRequired);
                Assert.Equal("PendingManualReview", cancelled.HoldingExpiry.FinancialStatus);
                Assert.Equal(HttpStatusCode.Conflict, (await Post(owner, mainRoot + "/activate", new { })).StatusCode);
                (await SendSandbox(quote.TransferReference!, quote.OutstandingAmount, "-LATE")).EnsureSuccessStatusCode();
                Assert.Equal("Cancelled", (await owner.GetFromJsonAsync<ContractView>(mainRoot))!.Status);
                var expiryDb = expiryScope.ServiceProvider.GetRequiredService<BHome.Infrastructure.Persistence.Compact24.Compact24DbContext>();
                var lateReference = "SP:" + Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(
                    System.Text.Json.JsonSerializer.Serialize(new[] { "Test", "ACB", "12345678", "SYN-" + quote.TransferReference + "-LATE" }))));
                Assert.Equal(1, await expiryDb.Database.SqlQuery<int>($"SELECT count(*)::int AS \"Value\" FROM payments WHERE transaction_reference={lateReference} AND status='VERIFIED'").SingleAsync());
                Assert.Equal(0, await expiryDb.Database.SqlQuery<int>($"SELECT count(*)::int AS \"Value\" FROM payment_allocations a JOIN payments p ON p.id=a.source_payment_id WHERE p.transaction_reference={lateReference}").SingleAsync());
                return;
            }
            await RunAutomaticActivation(main.Id);
            var activated = (await owner.GetFromJsonAsync<ContractView>(mainRoot))!;
            Assert.Equal("Active", activated.Status);
            await using var scope = host.Services.CreateAsyncScope();
            var db = scope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
            Assert.Equal(usersBefore + 1, await db.Users.CountAsync());
            var convertedHolding = await db.Set<Contract>().AsNoTracking().SingleAsync(c => c.Id == holding.Id);
            Assert.Equal(ContractStatus.Converted, convertedHolding.Status);
            Assert.Equal(holdingQuote.StartDate, convertedHolding.StartDate);
            Assert.Equal(holdingQuote.EndDate ?? holdingQuote.StartDate, convertedHolding.EndDate);
            var persistedMain = await db.Set<Contract>().AsNoTracking().SingleAsync(c => c.Id == main.Id);
            Assert.Equal(3_000_000m, persistedMain.RequiredDeposit);
            Assert.Equal(holdingDeposit, persistedMain.AppliedHoldingDeposit);
            Assert.Equal(Today, persistedMain.StartDate);
            Assert.Equal(Today.AddMonths(6), persistedMain.EndDate);
            Assert.NotEqual(convertedHolding.EndDate, persistedMain.EndDate);
            Assert.Equal(BHome.Domain.PropertyManagement.RoomStatus.Occupied, (await db.Set<BHome.Domain.PropertyManagement.Room>().SingleAsync(r => r.Id == activated.RoomId)).Status);
            var expectedTransferAllocations = 1 + (persistedMain.RequiredDeposit > holdingDeposit ? 1 : 0);
            Assert.Equal(expectedTransferAllocations,
                await db.Set<BHome.Domain.PaymentsDebt.PaymentAllocation>().CountAsync(a => a.TransferId != null &&
                    (a.TargetDepositContractId == main.Id || a.TargetInitialContractId == main.Id)));
            var mainDepositAllocations = await db.Set<BHome.Domain.PaymentsDebt.PaymentAllocation>()
                .Where(a => a.TargetDepositContractId == main.Id).Select(a => a.Amount).ToArrayAsync();
            Assert.Equal(persistedMain.RequiredDeposit > holdingDeposit ? 2 : 1, mainDepositAllocations.Length);
            Assert.Contains(holdingDeposit, mainDepositAllocations);
            if (activated.RequiredDeposit > holdingDeposit)
                Assert.Contains(activated.RequiredDeposit - holdingDeposit, mainDepositAllocations);
            var holdingCreditAllocations = await db.Set<BHome.Domain.PaymentsDebt.PaymentAllocation>()
                .Where(a => a.SourceDepositContractId == holding.Id && a.TargetDepositContractId == main.Id).ToArrayAsync();
            Assert.Single(holdingCreditAllocations);
            Assert.Equal(holdingDeposit, holdingCreditAllocations[0].Amount);
            Assert.Equal(3_000_000m, mainDepositAllocations.Sum());
            var initialRentAllocated = await db.Set<BHome.Domain.PaymentsDebt.PaymentAllocation>()
                .Where(a => a.TargetInitialContractId == main.Id).SumAsync(a => (decimal?)a.Amount) ?? 0m;
            Assert.Equal(3_000_000m, initialRentAllocated);
            var tenant = (await db.Set<Contract>().SingleAsync(c => c.Id == main.Id)).TenantUserId!.Value;
            var mailContent = scope.ServiceProvider.GetRequiredService<BHome.Infrastructure.Modules.Notifications.NotificationEmailContent>();
            var attachments = await mailContent.MainAttachmentsAsync(main.Id, tenant, deliveryEmail, default);
            Assert.Equal(2, attachments.Count);
            var receipt = Assert.Single(attachments, a => a.FileName.StartsWith("Bien-nhan-thanh-toan-", StringComparison.Ordinal));
            Assert.StartsWith("%PDF-", System.Text.Encoding.ASCII.GetString(receipt.Content));
            Assert.False((await db.Users.SingleAsync(u => u.Id == tenant)).EmailConfirmed);
            var events = scope.ServiceProvider.GetRequiredService<BHome.Infrastructure.Modules.Notifications.CompactNotificationEvents>();
            await events.PublishMainActivationsAsync(default);
            var notice = await db.Set<BHome.Domain.Notifications.UserNotification>().SingleAsync(n =>
                n.RelatedObjectId == main.Id && n.RecipientUserId == tenant && n.EventType == "CONTRACT_ACTIVATED");
            var worker = scope.ServiceProvider.GetRequiredService<BHome.Infrastructure.Modules.Notifications.NotificationChannelWorker>();
            await worker.EnqueueDueAsync(default);
            var emailDelivery = await db.Database.SqlQuery<Guid>($"""
                SELECT id AS "Value" FROM notifications WHERE record_kind='OUTBOX'
                AND event_data->>'notificationId'={notice.Id.ToString()} AND event_data->>'channel'='EMAIL'
                """).SingleAsync();
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                INSERT INTO notifications(id,record_kind,event_key,notification_type,event_data,event_at,delivery_status,next_delivery_at)
                SELECT gen_random_uuid(),'OUTBOX','synthetic-push:'||gen_random_uuid(),'CHANNEL_DELIVERY',
                  jsonb_build_object('schemaVersion',1,'recordType','ChannelDelivery','notificationId',{notice.Id},
                    'recipient',{tenant},'role','Tenant','channel','PUSH','eventType','CONTRACT_ACTIVATED'),
                  now()-interval '1 day','Pending',now()-interval '1 day'
                FROM generate_series(1,51)
                """);
            await worker.ProcessPendingAsync(default, businessEmailOnly: true);
            var confirmation = Assert.Single(delivery.Messages, m => m.EventType == "MAIN_CONFIRMED");
            Assert.Equal(deliveryEmail, confirmation.Destination);
            Assert.Equal(2, confirmation.Attachments!.Count);
            Assert.Equal(await owner.GetByteArrayAsync(mainRoot + "/document"),
                Assert.Single(confirmation.Attachments, a => a.FileName.StartsWith("Hop-dong-", StringComparison.Ordinal)).Content);
            await events.PublishMainActivationsAsync(default);
            await worker.DeliverAsync(emailDelivery, default);
            Assert.Single(delivery.Messages, m => m.EventType == "MAIN_CONFIRMED");
            return;
        }
        if (LiveRecipient is not null)
        {
            Assert.Equal("PendingActivation", (await owner.GetFromJsonAsync<ContractView>(mainRoot))!.Status);
            return; // Live SMTP smoke stops before account provisioning; all data is disposable.
        }
        // A legacy false flag can no longer skip the initial rent on a newly converted Main.
        Assert.Equal(HttpStatusCode.Conflict, (await Post(owner, mainRoot + "/activate", new { })).StatusCode);
        var active = (await owner.GetFromJsonAsync<ContractView>(mainRoot))!;
        Assert.Equal(holdingDeposit, active.RequiredDeposit);
        Assert.Equal("PendingActivation", active.Status); Assert.Equal(holdingDeposit, active.AppliedHoldingDeposit);
        await using var final = host.Services.CreateAsyncScope();
        var context = final.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
        Assert.Equal(usersBefore, await context.Users.CountAsync());
        Assert.Equal(1, await context.Set<BHome.Domain.PaymentsDebt.PaymentAllocation>().CountAsync(a => a.SourceDepositContractId == holding.Id));
        Assert.Equal(ContractStatus.Active, (await context.Set<Contract>().SingleAsync(c => c.Id == holding.Id)).Status);
        Assert.Equal(BHome.Domain.PropertyManagement.RoomStatus.OnHold, (await context.Set<BHome.Domain.PropertyManagement.Room>().SingleAsync(r => r.Id == active.RoomId)).Status);
    }

    private sealed class MutableWorkflowClock(DateTimeOffset initial) : TimeProvider
    {
        private DateTimeOffset current = initial;
        public override DateTimeOffset GetUtcNow() => current;
        internal void Set(DateTimeOffset value) => current = value;
    }

    private static void AssertBothSignatures(byte[] bytes, string template, bool ownerFirst)
    {
        using var document = new PdfDocument(new PdfReader(new MemoryStream(bytes)));
        Assert.Equal(template, document.GetDocumentInfo().GetMoreInfo(MainTemplateSignatureSlots.SourceTemplate));
        var tenant = Assert.IsType<SignaturePlacementInput>(ContractSignatureSlots.Read(document, owner: false));
        var page = document.GetPage(tenant.Page);
        var ink = new TenantInkListener();
        new PdfCanvasProcessor(ink).ProcessPageContent(page);
        var size = page.GetPageSize();
        Assert.Contains(ink.Images, image =>
            Math.Abs(image.Get(iText.Kernel.Geom.Matrix.I31) - (size.GetLeft() + tenant.X * size.GetWidth())) < 1 &&
            Math.Abs(image.Get(iText.Kernel.Geom.Matrix.I32) + image.Get(iText.Kernel.Geom.Matrix.I22) -
                (size.GetTop() - tenant.Y * size.GetHeight())) < 1);
        var signatures = new SignatureUtil(document);
        var field = Assert.Single(signatures.GetSignatureNames());
        Assert.True(signatures.ReadSignatureData(field).VerifySignatureIntegrityAndAuthenticity());
        Assert.Equal(!ownerFirst, signatures.SignatureCoversWholeDocument(field));
        var owner = Assert.IsType<SignaturePlacementInput>(ContractSignatureSlots.Read(document, owner: true));
        var widget = Assert.Single(iText.Forms.PdfAcroForm.GetAcroForm(document, false).GetField(field).GetWidgets());
        Assert.Contains(document.GetPage(owner.Page).GetAnnotations(), a => a.GetPdfObject().Equals(widget.GetPdfObject()));
        Assert.True(widget.GetRectangle().ToRectangle().GetWidth() > 0);
        Assert.NotNull(widget.GetNormalAppearanceObject());
        var qa = Environment.GetEnvironmentVariable("BHOME_CONTRACT_QA_DIR");
        if (!string.IsNullOrWhiteSpace(qa))
        {
            Directory.CreateDirectory(qa);
            File.WriteAllBytes(Path.Combine(qa, $"{template}-{(ownerFirst ? "owner-first" : "tenant-first")}.png"),
                new ContractSigningPages().RenderPage(bytes, tenant.Page, 1400));
        }
    }

    private sealed class TenantInkListener : IEventListener
    {
        public List<iText.Kernel.Geom.Matrix> Images { get; } = [];
        public void EventOccurred(IEventData data, EventType type) => Images.Add(((ImageRenderInfo)data).GetImageCtm());
        public ICollection<EventType> GetSupportedEvents() => [EventType.RENDER_IMAGE];
    }
}
