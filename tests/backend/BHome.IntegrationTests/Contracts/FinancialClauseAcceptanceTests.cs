using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using BHome.Application.Contracts;
using BHome.Application.PaymentsDebt;
using BHome.Domain.TenantContracts;
using BHome.Domain.PaymentsDebt;
using BHome.Infrastructure.Contracts;
using BHome.Infrastructure.Persistence.Compact24;
using BHome.Infrastructure.Persistence.Compact24.Migrations;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Configuration;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;

namespace BHome.IntegrationTests.Contracts;

public sealed partial class MainDraftApiTests
{
    internal async Task FinancialAcceptance(string kind, string? departure = null, bool browser = false, string? ownerTemplatePath = null, bool missingDataBrowser = false)
    {
        var w = await Setup(); var tenantA = await User("Tenant"); var tenantB = await User("Tenant");
        MainDraftView? historicalMissingDraft = missingDataBrowser ? await Save(w) : null;
        ContractTemplateVersionView? ownerVersion = null; Guid ownerLibraryId = Guid.Empty;
        if (ownerTemplatePath is not null)
        {
            if (!missingDataBrowser) await Success(await w.Owner.PutAsJsonAsync($"/api/v1/billing-automation/{w.Location}/schedule",
                new BHome.Application.Billing.LocationBillingScheduleWrite(24, 26, 0, 27, 0, 28, 0, 5, 1, 0, 0)));
            await using var scope = fixture.Factory.Services.CreateAsyncScope();
            var db = scope.ServiceProvider.GetFixturePersistence();
            if (!await db.Database.SqlQuery<bool>($"SELECT to_regclass('bhome_templates.main_bindings') IS NOT NULL AS \"Value\"").SingleAsync())
            {
                using var sql = typeof(MainTemplateBindingsMigration).Assembly.GetManifestResourceStream("BHome.Compact24.ContractTemplateManagement.sql")!;
                using var reader = new StreamReader(sql); var connection = db.Database.GetDbConnection(); await connection.OpenAsync();
                await using var command = connection.CreateCommand(); command.CommandText = await reader.ReadToEndAsync() + MainTemplateBindingsMigration.Sql; await command.ExecuteNonQueryAsync();
            }
        }
        var apiPort = BHome.IntegrationTests.Compact24.LoopbackBrowserApiBridge.AvailablePort();
        var webPort = BHome.IntegrationTests.Compact24.LoopbackBrowserApiBridge.AvailablePort();
        var providerGate = new AcceptanceProviderGate();
        await using var host = ReleaseHost(w.Location).WithWebHostBuilder(b =>
        {
            b.ConfigureAppConfiguration((_, c) => c.AddInMemoryCollection(new Dictionary<string, string?> { ["ContractPdf:TemplateId"] = "main-contract-development-v1", ["Cors:AllowedOrigins:0"] = $"http://127.0.0.1:{webPort}", ["AuthWeb:AllowedOrigins:0"] = $"http://127.0.0.1:{webPort}" }));
            if (ownerTemplatePath is not null) b.ConfigureAppConfiguration((_, c) => c.AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["MainDraft:DynamicTemplates:Enabled"] = "true",
                ["MainDraft:DynamicTemplates:OwnerLegalContentApproved"] = "true",
                ["MainDraft:LibreOfficeContainerImage"] = "bhome/contract-converter:local"
            }));
            if (departure == "during-provider") b.ConfigureTestServices(services => services.AddScoped<IContractSigningProvider>(sp => new AcceptanceProvider((IContractSigningProvider)ActivatorUtilities.CreateInstance(sp, typeof(ContractSigningRouter).Assembly.GetType("BHome.Infrastructure.Contracts.DevelopmentContractSigningAdapter", true)!), providerGate)));
        });
        using var owner = InHost(host, w.Owner); using var staff = InHost(host, w.Staff);
        using var signerA = InHost(host, tenantA.Client); using var signerB = InHost(host, tenantB.Client);
        w = w with { Owner = owner, Staff = staff };
        await using (var scope = host.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetFixturePersistence();
            (await db.Set<Resident>().SingleAsync(r => r.Id == w.Resident)).TenantUserId = tenantA.Id;
            db.Add(new ReceivingBankAccount { LocationId = w.Location, BankIdentifier = "970416", AccountNumber = "0000000001", AccountHolder = "SYNTHETIC TEST", Enabled = true, IsDevelopmentDemo = true, Version = 1, ConfirmedByUserId = w.OwnerId, ConfirmedAt = DateTimeOffset.UtcNow });
            await db.SaveChangesAsync();
        }
        if (ownerTemplatePath is not null)
        {
            const string templates = "/api/v1/contract-templates";
            using var form = new MultipartFormDataContent(); form.Add(new StringContent("Synthetic repaired owner copy"), "name");
            form.Add(new ByteArrayContent(await File.ReadAllBytesAsync(ownerTemplatePath)), "file", "owner-copy.docx");
            var uploaded = await owner.PostAsync(templates + "/Main", form); await Success(uploaded);
            var library = (await uploaded.Content.ReadFromJsonAsync<ManagedContractTemplateView>())!;
            var version = Assert.Single(library.Versions); ownerVersion = version; ownerLibraryId = library.Id;
            var generated = await owner.PostAsync($"{templates}/versions/{version.Id}/preview", null); await Success(generated);
            var preview = (await generated.Content.ReadFromJsonAsync<TemplatePreviewView>())!;
            await owner.GetByteArrayAsync($"{templates}/versions/{version.Id}/preview");
            await Success(await owner.PostAsJsonAsync($"{templates}/versions/{version.Id}/confirm", new TemplateConfirmation(preview.TemplateHash, preview.PreviewHash, true, true)));
            await Success(await owner.PutAsJsonAsync($"{templates}/locations/{w.Location}/Main", new TemplateAssignmentInput(version.Id, 0)));
        }
        if (missingDataBrowser)
        {
            var missingDraft = historicalMissingDraft!;
            await using (var stateScope = host.Services.CreateAsyncScope())
            {
                var stateDb = stateScope.ServiceProvider.GetFixturePersistence();
                var protector = stateScope.ServiceProvider.GetRequiredService<BHome.Application.Ocr.IIdentityProtection>();
                var binding = new DynamicMainTemplateBinding.Binding(ownerLibraryId, ownerVersion!.Id, ownerVersion.VersionNumber, ownerVersion.Sha256, 1, 1, "Custom", w.Location, Today, "Main");
                var bindingJson = JsonSerializer.Serialize(binding);
                var encoded = JsonSerializer.Serialize(protector.Encrypt(System.Text.Encoding.UTF8.GetBytes("{}"), new(w.OwnerId, missingDraft.Id)));
                // Synthetic preexisting draft pinned to exact copy 01, before data capture.
                // UI save must capture actual supported data and fail on absent calendar.
                await stateDb.Database.ExecuteSqlInterpolatedAsync($"INSERT INTO bhome_templates.main_bindings(contract_id,owner_id,binding,render_state,recorded_by) VALUES({missingDraft.Id},{w.OwnerId},CAST({bindingJson} AS jsonb),{encoded},{w.OwnerId})");
            }
            var rootDirectory = new DirectoryInfo(AppContext.BaseDirectory); while (rootDirectory is not null && !File.Exists(Path.Combine(rootDirectory.FullName, "AGENTS.md"))) rootDirectory = rootDirectory.Parent;
            var output = Path.Combine(Environment.GetEnvironmentVariable("BHOME_FINANCIAL_ACCEPTANCE_OUTPUT") ?? Path.Combine(Path.GetTempPath(), "bhome-financial-acceptance", missingDraft.Id.ToString("N")), "missing-calendar-ui"); Directory.CreateDirectory(output);
            await using var bridge = new BHome.IntegrationTests.Compact24.LoopbackBrowserApiBridge(host.CreateClient(), apiPort);
            await using var scope = host.Services.CreateAsyncScope(); var db = scope.ServiceProvider.GetFixturePersistence();
            var config = Path.Combine(rootDirectory!.FullName, ".tools", "task5-runtime-" + missingDraft.Id.ToString("N") + ".json");
            Directory.CreateDirectory(Path.GetDirectoryName(config)!);
            await File.WriteAllTextAsync(config, JsonSerializer.Serialize(new { root = rootDirectory.FullName, output, api = $"http://127.0.0.1:{apiPort}", web = $"http://127.0.0.1:{webPort}", email = await db.Users.Where(u => u.Id == w.OwnerId).Select(u => u.Email).SingleAsync(), password = BHome.IntegrationTests.Compact24.WorkflowTestUsers.Password, id = missingDraft.Id, location = w.Location, room = w.Room, resident = w.Resident, start = Today.ToString("yyyy-MM-dd"), end = Today.AddYears(1).ToString("yyyy-MM-dd") }));
            var start = new System.Diagnostics.ProcessStartInfo("node") { WorkingDirectory = rootDirectory.FullName, UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true };
            start.ArgumentList.Add(Path.Combine(rootDirectory.FullName, "scripts/Test-Task5RuntimeGuidance.mjs")); start.ArgumentList.Add(config);
            using var process = System.Diagnostics.Process.Start(start)!; var stdout = process.StandardOutput.ReadToEndAsync(); var stderr = process.StandardError.ReadToEndAsync();
            using var timeout = new CancellationTokenSource(TimeSpan.FromMinutes(4)); try { await process.WaitForExitAsync(timeout.Token); } finally { if (!process.HasExited) process.Kill(true); File.Delete(config); }
            var log = await stdout + "\n" + await stderr; await File.WriteAllTextAsync(Path.Combine(output, "browser.log"), log); Assert.True(process.ExitCode == 0, log); return;
        }
        async Task<HttpResponseMessage> Command(HttpClient client, string path, object? value = null)
        {
            using var request = new HttpRequestMessage(HttpMethod.Post, path) { Content = JsonContent.Create(value ?? new { }) };
            request.Headers.Add("Idempotency-Key", Guid.NewGuid().ToString()); return await client.SendAsync(request);
        }
        async Task Sign(Guid id, HttpClient signer)
        {
            await Success(await Command(signer, $"/api/v1/contracts/{id}/signing", new SigningInput(Guid.Empty)));
            await Success(await Command(signer, $"/api/v1/contracts/{id}/signing/sync"));
        }
        async Task Pay(Guid id, decimal? amount = null)
        {
            var response = await owner.PostAsync($"/api/v1/contracts/{id}/initial-payment/transfer-instructions", null); await Success(response);
            var quote = (await response.Content.ReadFromJsonAsync<MainInitialPaymentView>())!;
            var body = JsonSerializer.Serialize(new { id = Guid.NewGuid().ToString(), gateway = "ACB", transactionDate = DateTimeOffset.UtcNow.ToOffset(TimeSpan.FromHours(7)).ToString("yyyy-MM-dd HH:mm:ss"), accountNumber = "0000000001", transferType = "in", transferAmount = amount ?? quote.OutstandingAmount, code = quote.TransferReference, content = "Synthetic acceptance " + quote.TransferReference, referenceCode = "SYN-FINAL-" + Guid.NewGuid(), subAccount = "", description = "Synthetic only", accumulated = amount ?? quote.OutstandingAmount });
            using var request = new HttpRequestMessage(HttpMethod.Post, "/api/v1/integrations/sepay/webhook") { Content = new StringContent(body, Encoding.UTF8, "application/json") };
            var timestamp = DateTimeOffset.UtcNow.ToUnixTimeSeconds().ToString();
            request.Headers.Add("X-SePay-Timestamp", timestamp);
            request.Headers.Add("X-SePay-Signature", "sha256=" + Convert.ToHexString(HMACSHA256.HashData(Encoding.UTF8.GetBytes("synthetic-release-webhook-secret-not-a-real-key"), Encoding.UTF8.GetBytes(timestamp + "." + body))));
            using var anonymous = host.CreateClient(); await Success(await anonymous.SendAsync(request));
        }
        async Task<ContractDocumentView> Review(MainDraftView draft)
        { var response = await owner.PostAsync($"{Root}/{draft.Id}/signing-review", null); await Success(response); return (await response.Content.ReadFromJsonAsync<ContractDocumentView>())!; }
        async Task Publish(MainDraftView draft, ContractDocumentView review, Guid tenant)
            => await Success(await Release(owner, draft.Id, new(tenant, draft.Version, review.Id, true), Guid.NewGuid()));
        var shared = kind is "shared" or "partial" or "legacy";
        Guid? sourceId = null;
        if (shared)
        {
            if (kind == "legacy")
            {
                var legacyDraft = await Save(w); var legacyReview = await Review(legacyDraft); await Publish(legacyDraft, legacyReview, tenantA.Id);
                await using var scope = host.Services.CreateAsyncScope(); var db = scope.ServiceProvider.GetFixturePersistence();
                var source = await db.Set<Contract>().SingleAsync(c => c.Id == legacyDraft.Id);
                source.Status = ContractStatus.Active; source.ActivatedAt = DateTimeOffset.UtcNow; source.ActivatedByUserId = w.OwnerId; source.InitialPaymentRequired = false;
                await db.SaveChangesAsync(); sourceId = source.Id;
            }
            else
            {
                var a = await Save(w); sourceId = a.Id; var ar = await Review(a); await Publish(a, ar, tenantA.Id);
                await Sign(a.Id, owner); await Sign(a.Id, signerA);
                await Pay(a.Id, kind == "partial" ? 5200000 : null);
                if (kind == "partial")
                {
                    // Historical Active source with a remaining balance is a fixture precondition,
                    // never an assertion that current activation permits underpayment.
                    await using var scope = host.Services.CreateAsyncScope(); var db = scope.ServiceProvider.GetFixturePersistence();
                    var c = await db.Set<Contract>().SingleAsync(c => c.Id == a.Id); c.Status = ContractStatus.Active; c.ActivatedAt = DateTimeOffset.UtcNow; c.ActivatedByUserId = w.OwnerId; await db.SaveChangesAsync();
                }
                else await Success(await Command(owner, $"/api/v1/contracts/{a.Id}/activate"));
            }
            await using var seed = host.Services.CreateAsyncScope(); var archive = seed.ServiceProvider.GetFixturePersistence();
            var person = new Resident { RoomId = w.Room, OwnerUserId = w.OwnerId, TenantUserId = tenantB.Id, DisplayLabel = "SYNTHETIC TENANT B", VerificationStatus = IdentityVerificationStatus.Verified };
            var identity = JsonSerializer.SerializeToUtf8Bytes(new BHome.Application.Ocr.IdentityConfirmation(true, "000000000124", "TENANT B TỔNG HỢP", new(2000, 1, 2), "Synthetic address", null, null, null, new(2021, 1, 1), null));
            person.IdentityData = JsonSerializer.Serialize(seed.ServiceProvider.GetRequiredService<BHome.Application.Ocr.IIdentityProtection>().Encrypt(identity, new(w.OwnerId, person.Id))); CryptographicOperations.ZeroMemory(identity);
            archive.Add(person); await archive.SaveChangesAsync(); w = w with { Resident = person.Id };
        }
        var input = Input(w);
        if (kind == "renewal") input = input with { EndDate = Today.AddDays(1) };
        if (kind == "household")
        {
            await using var scope = host.Services.CreateAsyncScope(); var db = scope.ServiceProvider.GetFixturePersistence();
            var person = new Resident { RoomId = w.Room, OwnerUserId = w.OwnerId, DisplayLabel = "SYNTHETIC CO OCCUPANT", VerificationStatus = IdentityVerificationStatus.Verified, ResidentType = ResidentType.CoOccupant };
            var identity = JsonSerializer.SerializeToUtf8Bytes(new BHome.Application.Ocr.IdentityConfirmation(true, "000000000125", "CO OCCUPANT TỔNG HỢP", new(2000, 1, 2), "Synthetic address", null, null, null, new(2021, 1, 1), null));
            person.IdentityData = JsonSerializer.Serialize(scope.ServiceProvider.GetRequiredService<BHome.Application.Ocr.IIdentityProtection>().Encrypt(identity, new(w.OwnerId, person.Id))); CryptographicOperations.ZeroMemory(identity);
            db.Add(person); await db.SaveChangesAsync(); input = input with { ResidentIds = [w.Resident, person.Id] };
        }
        var b = await Save(w, input); var expected = kind switch { "shared" => "SharedSatisfied", "partial" => "SharedOutstanding", "legacy" => "Legacy", "household" => "Household", _ => "Ordinary" };
        Assert.Equal(expected, b.Preparation.InitialFinancialSummary!.Kind);
        async Task<string> Ledger()
        {
            await using var scope = host.Services.CreateAsyncScope(); var db = scope.ServiceProvider.GetRequiredService<Compact24DbContext>();
            return await db.Database.SqlQuery<string>($"SELECT jsonb_build_object('payments',(SELECT count(*) FROM payments),'allocations',(SELECT count(*) FROM payment_allocations),'amount',(SELECT coalesce(sum(amount),0) FROM payment_allocations))::text AS \"Value\"").SingleAsync();
        }
        async Task Depart()
        {
            await using var scope = host.Services.CreateAsyncScope(); var db = scope.ServiceProvider.GetFixturePersistence();
            var c = await db.Set<Contract>().SingleAsync(c => c.Id == sourceId); c.Status = ContractStatus.Terminated; c.ActualEndDate = Today; await db.SaveChangesAsync();
        }
        async Task Blocked(HttpResponseMessage response, string code = "financial_clause_source_changed")
        { Assert.Equal(HttpStatusCode.Conflict, response.StatusCode); var body = await response.Content.ReadAsStringAsync(); Assert.True(body.Contains(code), body); }
        var before = await Ledger();
        if (browser)
        {
            var rootDirectory = new DirectoryInfo(AppContext.BaseDirectory); while (rootDirectory is not null && !File.Exists(Path.Combine(rootDirectory.FullName, "AGENTS.md"))) rootDirectory = rootDirectory.Parent;
            var output = Path.Combine(rootDirectory!.FullName, "docs/contract-template-hardening/conditional-financial-clause/final-acceptance/owner-web"); if (Environment.GetEnvironmentVariable("BHOME_FINANCIAL_ACCEPTANCE_OUTPUT") is { Length: > 0 } redirected) output = Path.Combine(redirected, "owner-web"); Directory.CreateDirectory(output);
            await using var bridge = new BHome.IntegrationTests.Compact24.LoopbackBrowserApiBridge(host.CreateClient(), apiPort);
            await using var scope = host.Services.CreateAsyncScope(); var db = scope.ServiceProvider.GetFixturePersistence();
            var config = Path.Combine(rootDirectory.FullName, ".tools/final-acceptance-browser-private.json");
            Directory.CreateDirectory(Path.GetDirectoryName(config)!);
            await File.WriteAllTextAsync(config, JsonSerializer.Serialize(new { root = rootDirectory.FullName, output, api = $"http://127.0.0.1:{apiPort}", web = $"http://127.0.0.1:{webPort}", email = await db.Users.Where(u => u.Id == w.OwnerId).Select(u => u.Email).SingleAsync(), tenantEmail = await db.Users.Where(u => u.Id == tenantB.Id).Select(u => u.Email).SingleAsync(), password = BHome.IntegrationTests.Compact24.WorkflowTestUsers.Password, id = b.Id, location = w.Location, room = w.Room, resident = w.Resident, start = Today.ToString("yyyy-MM-dd"), end = Today.AddYears(1).ToString("yyyy-MM-dd") }));
            var start = new System.Diagnostics.ProcessStartInfo("node") { WorkingDirectory = rootDirectory.FullName, UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true };
            start.ArgumentList.Add(Path.Combine(rootDirectory.FullName, "scripts/Test-FinancialClauseApiBrowser.mjs")); start.ArgumentList.Add(config);
            using var process = System.Diagnostics.Process.Start(start)!; var stdout = process.StandardOutput.ReadToEndAsync(); var stderr = process.StandardError.ReadToEndAsync();
            using var timeout = new CancellationTokenSource(TimeSpan.FromMinutes(6)); try { await process.WaitForExitAsync(timeout.Token); } finally { if (!process.HasExited) process.Kill(true); File.Delete(config); }
            var log = await stdout + "\n" + await stderr; await File.WriteAllTextAsync(Path.Combine(output, "browser.log"), log); Assert.True(process.ExitCode == 0, log);
            Assert.Equal("Active", (await owner.GetFromJsonAsync<ContractView>($"/api/v1/contracts/{b.Id}"))!.Status); Assert.Equal(before, await Ledger()); return;
        }
        if (departure == "before-review") { await Depart(); await Blocked(await owner.PostAsync($"{Root}/{b.Id}/signing-review", null)); return; }
        var filesResponse = await staff.PostAsync($"{Root}/{b.Id}/documents", null); await Success(filesResponse);
        var files = (await filesResponse.Content.ReadFromJsonAsync<MainDraftFiles>())!;
        var docx = await owner.GetByteArrayAsync($"{Root}/{b.Id}/documents/{files.Docx.Id}");
        var review = await Review(b); var pdf = await owner.GetByteArrayAsync($"{Root}/{b.Id}/documents/{review.Id}");
        Assert.Contains(b.Preparation.InitialFinancialSummary.Clause, BHome.Infrastructure.Contracts.TemplateEngine.DocumentRecognitionPolicy.Text(docx));
        if (kind == "shared") Assert.Equal(0, b.Preparation.InitialFinancialSummary.Outstanding);
        Assert.DoesNotContain("Bên thuê đã thanh toán", b.Preparation.InitialFinancialSummary.Clause);
        var path = Path.Combine(Directory.GetCurrentDirectory(), "docs/contract-template-hardening/conditional-financial-clause/final-acceptance", (ownerTemplatePath is null ? kind : kind + "-owner-copy") + (departure is null ? "" : "-" + departure));
        // Tests run from repository root through the acceptance command.
        var root = new DirectoryInfo(AppContext.BaseDirectory); while (root is not null && !File.Exists(Path.Combine(root.FullName, "AGENTS.md"))) root = root.Parent;
        path = Path.Combine(root!.FullName, "docs/contract-template-hardening/conditional-financial-clause/final-acceptance", (ownerTemplatePath is null ? kind : kind + "-owner-copy") + (departure is null ? "" : "-" + departure)); if (Environment.GetEnvironmentVariable("BHOME_FINANCIAL_ACCEPTANCE_OUTPUT") is { Length: > 0 } redirectedPath) path = Path.Combine(redirectedPath, (ownerTemplatePath is null ? kind : Path.GetFileNameWithoutExtension(ownerTemplatePath)) + (departure is null ? "" : "-" + departure)); Directory.CreateDirectory(path);
        await File.WriteAllBytesAsync(Path.Combine(path, "generated.docx"), docx); await File.WriteAllBytesAsync(Path.Combine(path, "reviewed.pdf"), pdf);
        await Publish(b, review, shared ? tenantB.Id : tenantA.Id);
        var endpoint = $"/api/v1/contracts/{b.Id}";
        var canonical = Assert.Single((await owner.GetFromJsonAsync<ContractDocumentView[]>(endpoint + "/previews"))!);
        Assert.Equal(pdf, await owner.GetByteArrayAsync(endpoint + $"/previews/{canonical.Id}"));
        if (departure == "during-provider")
        {
            providerGate.Armed = true;
            var pending = Command(signerB, endpoint + "/signing", new SigningInput(Guid.Empty));
            try { await providerGate.Entered.Task.WaitAsync(TimeSpan.FromSeconds(30)); await Depart(); }
            finally { providerGate.Resume.TrySetResult(); }
            await Success(await pending);
            await Blocked(await Command(signerB, endpoint + "/signing/sync"));
            var view = (await owner.GetFromJsonAsync<ContractView>(endpoint))!;
            Assert.Equal("PendingSigning", view.Status); Assert.DoesNotContain(view.Signatures, s => s.Status is "Signed" or "Simulated");
            Assert.Equal(pdf, await owner.GetByteArrayAsync(endpoint + $"/previews/{canonical.Id}")); Assert.Equal(before, await Ledger());
            await File.WriteAllTextAsync(Path.Combine(path, "provider-evidence.json"), JsonSerializer.Serialize(new { stage = departure, provider = "controlled Development adapter gate, not external provider", view.Status, ledgerBefore = before, ledgerAfter = await Ledger(), canonicalPdfUnchanged = true, syncBlocked = true }, new JsonSerializerOptions { WriteIndented = true })); return;
        }
        if (departure == "after-release") { await Depart(); await Blocked(await Command(signerB, endpoint + "/signing", new SigningInput(Guid.Empty))); Assert.Equal(pdf, await owner.GetByteArrayAsync(endpoint + $"/previews/{canonical.Id}")); return; }
        await Sign(b.Id, shared ? signerB : signerA);
        if (departure == "after-tenant-signing") { await Depart(); await Blocked(await Command(owner, endpoint + "/signing", new SigningInput(Guid.Empty))); Assert.Equal(pdf, await owner.GetByteArrayAsync(endpoint + $"/previews/{canonical.Id}")); return; }
        await Sign(b.Id, owner);
        // The current workflow initializes the checkout through this API before activation.
        var checkoutResponse = await owner.GetAsync(endpoint + "/initial-payment"); await Success(checkoutResponse);
        var checkout = (await checkoutResponse.Content.ReadFromJsonAsync<MainInitialPaymentView>())!;
        if (kind == "shared") { Assert.True(checkout.Paid); Assert.Equal(0, checkout.OutstandingAmount); }
        if (departure == "before-activation")
        {
            await Depart();
            var readiness = (await owner.GetFromJsonAsync<ActivationReadiness>(endpoint + "/activation-readiness"))!;
            Assert.False(readiness.Ready); Assert.Contains("financial_clause_source_changed", readiness.Blockers);
            await Blocked(await Command(owner, endpoint + "/activate"), "contract_not_ready_for_activation");
            Assert.Equal(pdf, await owner.GetByteArrayAsync(endpoint + $"/previews/{canonical.Id}")); return;
        }
        Assert.Equal(before, await Ledger());
        if (kind is "ordinary" or "household" or "partial" or "renewal")
        { Assert.Equal(HttpStatusCode.Conflict, (await Command(owner, endpoint + "/activate")).StatusCode); await Pay(b.Id); }
        if (kind == "legacy")
        {
            var readiness = (await owner.GetFromJsonAsync<ActivationReadiness>(endpoint + "/activation-readiness"))!;
            Assert.False(readiness.Ready); Assert.Contains("security_deposit_insufficient", readiness.Blockers);
            await Blocked(await Command(owner, endpoint + "/activate"), "contract_not_ready_for_activation");
            Assert.Equal(before, await Ledger());
            await File.WriteAllTextAsync(Path.Combine(path, "evidence.json"), JsonSerializer.Serialize(new { kind, sourceId, contractId = b.Id, financial = b.Preparation.InitialFinancialSummary, ledgerBefore = before, ledgerAfter = await Ledger(), readiness, status = "PendingActivation: legacy recognition does not create verified deposit" }, new JsonSerializerOptions { WriteIndented = true })); return;
        }
        var beforeActivation = await Ledger(); var activateResponse = await Command(owner, endpoint + "/activate");
        if (!activateResponse.IsSuccessStatusCode) throw new Exception(await owner.GetStringAsync(endpoint + "/activation-readiness"));
        await Success(activateResponse);
        var active = (await owner.GetFromJsonAsync<ContractView>(endpoint))!; Assert.Equal("Active", active.Status);
        Assert.Equal(beforeActivation, await Ledger());
        if (kind is "shared" or "legacy") Assert.Equal(before, await Ledger());
        if (kind == "shared")
        {
            await using var scope = host.Services.CreateAsyncScope(); var db = scope.ServiceProvider.GetRequiredService<Compact24DbContext>();
            var order = await scope.ServiceProvider.GetRequiredService<IMainInitialPaymentLedger>().ReadAsync(b.Id, default);
            Assert.NotNull(order); Assert.Equal(sourceId, order.SharedDepositContractId); Assert.Equal(sourceId, order.SharedRentContractId);
            var attributed = await db.Database.SqlQuery<int>($"SELECT count(*)::int AS \"Value\" FROM payment_allocations WHERE target_deposit_contract_id={b.Id} OR target_initial_contract_id={b.Id}").SingleAsync();
            Assert.Equal(0, attributed);
            await File.WriteAllTextAsync(Path.Combine(path, "ledger-source-evidence.json"), JsonSerializer.Serialize(new { sourceId, order.SharedDepositContractId, order.SharedRentContractId, checkout.Paid, checkout.OutstandingAmount, allocationsAttributedToTenantBContract = attributed, receiptQueryTargetRows = attributed, receiptScope = "NotificationEmailContent.MainAttachmentsAsync queries verified allocations targeting this contract; simulated contracts do not send production confirmation email", ledgerBefore = before, ledgerAfter = await Ledger() }, new JsonSerializerOptions { WriteIndented = true }));
        }
        await File.WriteAllTextAsync(Path.Combine(path, "evidence.json"), JsonSerializer.Serialize(new { kind, sourceId, contractId = b.Id, financial = b.Preparation.InitialFinancialSummary, ledgerBefore = before, ledgerAfter = await Ledger(), active.Status, signing = "Development simulated provider; not a legal signature" }, new JsonSerializerOptions { WriteIndented = true }));
        if (kind == "renewal")
        {
            var renewedResponse = await Command(owner, endpoint + "/renewals", new RenewalInput(Today.AddYears(1), 3100000, "Synthetic renewal acceptance")); await Success(renewedResponse);
            var renewed = (await renewedResponse.Content.ReadFromJsonAsync<ContractId>())!; var renewalEndpoint = $"/api/v1/contracts/{renewed.Id}";
            var renewalView = (await owner.GetFromJsonAsync<ContractView>(renewalEndpoint))!;
            Assert.Equal("Renewal", renewalView.InitialFinancialSummary!.Kind);
            var response = await Command(owner, renewalEndpoint + "/previews"); await Success(response); var preview = (await response.Content.ReadFromJsonAsync<ContractDocumentView>())!;
            var renewalPdf = await owner.GetByteArrayAsync(renewalEndpoint + $"/previews/{preview.Id}"); await File.WriteAllBytesAsync(Path.Combine(path, "renewal.pdf"), renewalPdf);
            await Sign(renewed.Id, signerA); await Sign(renewed.Id, owner);
            Assert.Equal(HttpStatusCode.Conflict, (await Command(owner, renewalEndpoint + "/activate")).StatusCode);
            await using var future = host.WithWebHostBuilder(builder => builder.ConfigureTestServices(services => services.AddSingleton<TimeProvider>(new AcceptanceClock(DateTimeOffset.UtcNow.AddDays(2)))));
            using var futureOwner = InHost(future, owner); var beforeRenewal = await Ledger(); await Success(await Command(futureOwner, renewalEndpoint + "/activate"));
            Assert.Equal("Active", (await futureOwner.GetFromJsonAsync<ContractView>(renewalEndpoint))!.Status); Assert.Equal(beforeRenewal, await Ledger());
            Assert.Equal(pdf, await owner.GetByteArrayAsync(endpoint + $"/previews/{canonical.Id}"));
            await File.WriteAllTextAsync(Path.Combine(path, "renewal-evidence.json"), JsonSerializer.Serialize(new { contractId = renewed.Id, previous = b.Id, financial = renewalView.InitialFinancialSummary, ledgerBefore = beforeRenewal, ledgerAfter = await Ledger(), status = "Active", clockAdvanceDays = 2 }, new JsonSerializerOptions { WriteIndented = true }));
        }
    }
    private sealed class AcceptanceClock(DateTimeOffset now) : TimeProvider { public override DateTimeOffset GetUtcNow() => now; }
    private sealed class AcceptanceProviderGate
    {
        public bool Armed;
        public TaskCompletionSource Entered { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource Resume { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
    }
    private sealed class AcceptanceProvider(IContractSigningProvider inner, AcceptanceProviderGate gate) : IContractSigningProvider
    {
        public Task<SigningPreparation> PrepareAsync(ContractDocument d, Guid id, byte[]? previous, CancellationToken t) => inner.PrepareAsync(d, id, previous, t);
        public async Task<string> RequestAsync(ContractSigning s, CancellationToken t)
        { if (gate.Armed) { gate.Entered.TrySetResult(); await gate.Resume.Task.WaitAsync(t); } return await inner.RequestAsync(s, t); }
        public Task<SigningOutcome> PollAsync(ContractSigning s, byte[] pdf, CancellationToken t) => inner.PollAsync(s, pdf, t);
    }
}

public sealed class FinancialClauseFinalAcceptanceTests(BHome.IntegrationTests.Compact24.PropertyContractDockerFixture fixture) : IClassFixture<BHome.IntegrationTests.Compact24.PropertyContractDockerFixture>
{
    [Fact]
    public async Task OwnerWebUsesRealApiForSharedMain()
    {
        await using var isolated = new BHome.IntegrationTests.Compact24.PropertyContractDockerFixture();
        await isolated.InitializeAsync();
        await new MainDraftApiTests(isolated.Contracts).FinancialAcceptance("shared", browser: true);
    }
    [Theory]
    [InlineData("shared")]
    [InlineData("ordinary")]
    [InlineData("household")]
    [InlineData("partial")]
    [InlineData("legacy")]
    [InlineData("renewal")]
    public Task FinancialWorkflow(string kind) => new MainDraftApiTests(fixture.Contracts).FinancialAcceptance(kind);
    [Theory]
    [InlineData("before-review")]
    [InlineData("after-release")]
    [InlineData("after-tenant-signing")]
    [InlineData("before-activation")]
    [InlineData("during-provider")]
    public Task SourceDepartureBlocksNextTransition(string stage) => new MainDraftApiTests(fixture.Contracts).FinancialAcceptance("shared", stage);
}
