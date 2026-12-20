using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using BHome.Application.Contracts;
using BHome.Application.Billing;
using BHome.Application.Finance;
using BHome.Application.PaymentsDebt.SePay;
using BHome.Application.PaymentsDebt;
using BHome.Application.PropertyManagement;
using BHome.Application.Storage;
using BHome.Application.Ocr;
using BHome.Domain.Billing;
using BHome.Domain.PaymentsDebt;
using BHome.Domain.PropertyManagement;
using BHome.Domain.TenantContracts;
using BHome.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.AspNetCore.TestHost;

namespace BHome.IntegrationTests.Contracts;

public sealed partial class ContractLifecycleApiTests
{
    [Theory]
    [InlineData(3500000, "Payable", 500000)]
    [InlineData(2800000, "RefundEligible", 200000)]
    [InlineData(3000000, "Settled", 0)]
    [InlineData(655000, "Payable", 655000, false, true)]
    public Task TenantAcceptedVerifiedMoveOutQuotePostsOnlyNetMoneyAndSePaySettlesOnce(
        int proposedFee, string expectedStatus, int expectedAmount, bool recoverPreviousConsent = false, bool earlyTermination = false,
        bool verifiedInitialRent = false, bool sharedDeposit = false, bool revisedUnavailable = false) =>
        ExerciseVerifiedMoveOutQuoteAsync(proposedFee, expectedStatus, expectedAmount, recoverPreviousConsent, earlyTermination,
            verifiedInitialRent, sharedDeposit, revisedUnavailable);

    // Keep the decorated theory signature stable: its measured xUnit identities are retained by CI.
    // Extend the shared scenario here, not the theory entry point, when adding optional scenario flags.
    internal async Task ExerciseVerifiedMoveOutQuoteAsync(
        int proposedFee, string expectedStatus, int expectedAmount, bool recoverPreviousConsent = false, bool earlyTermination = false,
        bool verifiedInitialRent = false, bool sharedDeposit = false, bool revisedUnavailable = false, bool forced = false,
        bool staffInitiated = false, bool recoverAfterClockReset = false, int? earlyDepositReturn = null,
        bool depositReturnAtApproval = false)
    {
        BeginNoticePeriod();
        if (!await UsesCompact24()) return;
        if (verifiedInitialRent)
            AdvanceTo(new DateOnly(Today.Year, Today.Month, 2));
        const string account = "123456789012";
        const string secret = "SYNTHETIC-BHOME-SEPAY-TEST-SIGNING-KEY-12345678";
        var w = await Setup();
        if (sharedDeposit) await ConfigureProperty(w);
        await ConfigureMoveOutBillingAsync(w, verifiedInitialRent && earlyTermination);
        await using (var scope = fixture.Factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetFixturePersistence();
            db.Add(new BillingPolicy
            {
                LocationId = w.Location,
                Category = ChargeCategory.ServiceFee,
                ChargeCode = "CLEANING",
                Name = "Synthetic monthly service",
                Method = ChargingMethod.FixedPerRoomPerMonth,
                Rate = 30000,
                EffectiveFrom = Today.AddMonths(-1)
            });
            await db.SaveChangesAsync();
        }
        var firstPeriod = new DateOnly(Today.Year, Today.Month, 1).AddMonths(1);
        var returnDate = verifiedInitialRent && earlyTermination
            ? Today.AddMonths(1).AddDays(5)
            : Today.AddDays(verifiedInitialRent && !earlyTermination ? 18 : 30);
        var earlyMeters = verifiedInitialRent && earlyTermination ? await InstallHandoverMeters(w) : [];
        var contractId = verifiedInitialRent
            ? (await Success<ContractId>(await Post(w.Staff, "/api/v1/contracts", Input(w) with
            { StartDate = Today, EndDate = earlyTermination ? Today.AddDays(90) : sharedDeposit ? Today.AddDays(10) : returnDate }))).Id
            : await Active(w, earlyTermination ? null : returnDate);
        // These existing exact settlement assertions cover calendar-month V1.
        // Only change the unsigned synthetic fixture; payment remains real.
        if (verifiedInitialRent) await RestoreHistoricalDraftAsync(contractId, Input(w).Terms);
        // A testing bank account and a marked synthetic contract keep every
        // test webhook out of the real/Live SePay payment environment.
        await using (var scope = fixture.Factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetFixturePersistence();
            var contract = await db.Set<Contract>().SingleAsync(c => c.Id == contractId);
            contract.PaymentMode = "Test";
            contract.IsDevelopmentDemo = !verifiedInitialRent;
            // Synthetic integration fixture only: opt the unsigned draft into
            // the initial-payment workflow. No paid/active state or allocation
            // is seeded. Signing, QR issuance, payment and activation use APIs.
            if (verifiedInitialRent) contract.InitialPaymentRequired = true;
            if (verifiedInitialRent) await RefreshUnsignedFinancialFixture(scope.ServiceProvider, contract);
            db.Add(new ReceivingBankAccount
            {
                LocationId = w.Location,
                BankIdentifier = "970416",
                AccountNumber = account,
                AccountHolder = "SYNTHETIC BHOME ACCOUNT",
                Enabled = true,
                IsDevelopmentDemo = true,
                Version = 1,
                ConfirmedByUserId = w.Owner.Id,
                ConfirmedAt = DateTimeOffset.UtcNow
            });
            await db.SaveChangesAsync();
        }
        await using var sepayHost = fixture.Factory.WithWebHostBuilder(builder => builder.ConfigureAppConfiguration((_, config) =>
            config.AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["SePay:Enabled"] = "true",
                ["SePay:Mode"] = "Test",
                ["SePay:WebhookSecret"] = secret,
                ["SePay:ReceivingAccounts:0:LocationId"] = w.Location.ToString(),
                ["SePay:ReceivingAccounts:0:BankIdentifier"] = "970416",
                ["SePay:ReceivingAccounts:0:Gateway"] = "ACB",
                ["SePay:ReceivingAccounts:0:AccountNumber"] = account
            })));
        using var tenant = sepayHost.CreateClient();
        tenant.DefaultRequestHeaders.Authorization = w.Tenant.Client.DefaultRequestHeaders.Authorization;
        if (verifiedInitialRent)
        {
            await Signed(w, contractId);
            var order = await Success<MainInitialPaymentView>(await tenant.PostAsync(
                Path(contractId, "initial-payment/transfer-instructions"), null));
            Assert.Equal(6000000m, order.OutstandingAmount);
            Assert.False(order.Paid);
            Assert.NotNull(order.TransferReference);
            using var initialWebhook = sepayHost.CreateClient();
            await SendVerifiedTestReceipt(initialWebhook, secret, account, order.TransferReference!, order.OutstandingAmount);
            var initialPaid = await Success<MainInitialPaymentView>(await tenant.GetAsync(Path(contractId, "initial-payment")));
            Assert.True(initialPaid.Paid);
            Assert.Equal(3000000m, initialPaid.VerifiedRentAndFees);
            Assert.Equal(3000000m, initialPaid.VerifiedDeposit);
            await Success<ContractView>(await Post(w.Owner, Path(contractId, "activate")));
        }
        Guid? sharedAnchor = null;
        Actor? previousTenant = null;
        if (sharedDeposit)
        {
            sharedAnchor = contractId;
            var first = w;
            previousTenant = first.Tenant;
            var secondTenant = await User(BHome.Domain.IdentityAccess.Roles.Tenant);
            var secondResident = new Resident
            {
                RoomId = w.Room,
                OwnerUserId = w.Owner.Id,
                DisplayLabel = "Synthetic second occupant",
                VerificationStatus = IdentityVerificationStatus.Verified
            };
            await using (var setup = fixture.Factory.Services.CreateAsyncScope())
            {
                var db = setup.ServiceProvider.GetFixturePersistence();
                db.Add(secondResident);
                await db.SaveChangesAsync();
            }
            w = w with { Tenant = secondTenant, Resident = secondResident.Id };
            var firstEnd = Today.AddDays(10);
            AdvanceTo(Today.AddDays(1));
            contractId = (await Success<ContractId>(await Post(w.Staff, "/api/v1/contracts",
                Input(w) with { StartDate = Today, EndDate = returnDate }))).Id;
            await RestoreHistoricalDraftAsync(contractId, Input(w).Terms);
            await using (var setup = fixture.Factory.Services.CreateAsyncScope())
            {
                var db = setup.ServiceProvider.GetFixturePersistence();
                var draftContract = await db.Set<Contract>().SingleAsync(c => c.Id == contractId);
                draftContract.PaymentMode = "Test";
                draftContract.InitialPaymentRequired = true;
                await RefreshUnsignedFinancialFixture(setup.ServiceProvider, draftContract);
                await db.SaveChangesAsync();
            }
            await Signed(w, contractId);
            tenant.DefaultRequestHeaders.Authorization = w.Tenant.Client.DefaultRequestHeaders.Authorization;
            var shared = await Success<MainInitialPaymentView>(await tenant.PostAsync(
                Path(contractId, "initial-payment/transfer-instructions"), null));
            Assert.True(shared.Paid);
            Assert.Equal(0m, shared.OutstandingAmount);
            Assert.Null(shared.QrImageDataUri);
            await Success<ContractView>(await Post(w.Owner, Path(contractId, "activate")));
            await using (var verify = fixture.Factory.Services.CreateAsyncScope())
            {
                var order = await verify.ServiceProvider.GetRequiredService<IMainInitialPaymentLedger>()
                    .ReadAsync(contractId, default);
                Assert.Equal(sharedAnchor, order!.SharedDepositContractId);
                Assert.Equal(sharedAnchor, order.SharedRentContractId);
            }
            AdvanceTo(firstEnd);
            var firstMove = await Success<MoveOutView>(await Post(first.Owner, Path(sharedAnchor.Value, "expiry-move-out"),
                new TerminationInput(firstEnd, "Synthetic individual expiry")));
            Assert.Equal("Completed", firstMove.Status);
            Assert.Equal("Terminated", (await Success<ContractView>(await first.Tenant.Client.GetAsync(Path(sharedAnchor.Value)))).Status);
            Assert.Equal("Active", (await Success<ContractView>(await tenant.GetAsync(Path(contractId)))).Status);
            var firstSummary = await Success<ContractSettlementSummary>(await w.Owner.Client.GetAsync(Path(sharedAnchor.Value, "move-out/settlement-summary")));
            Assert.Equal(0m, firstSummary.Calculation!.AvailableSecurityDeposit);
            Assert.Equal(RoomStatus.Occupied, (await Success<RoomDto>(await w.Owner.Client.GetAsync($"/api/v1/rooms/{w.Room}"))).Status);
        }
        var termination = new TerminationInput(returnDate, "Synthetic verified move-out quote");
        if (forced)
        {
            AdvanceTo(returnDate);
            var requested = await Success<MoveOutView>(await Post(staffInitiated ? w.Staff : w.Owner,
                Path(contractId, staffInitiated ? "forced-move-out" : "owner-move-out"), termination));
            Assert.Equal("Requested", requested.Status);
            await Success<MoveOutView>(await Post(w.Owner, Path(contractId, "move-out/approve")));
        }
        else if (earlyTermination)
        {
            await Success<MoveOutView>(await Post(w.Tenant, Path(contractId, "termination-requests"), termination));
            if (verifiedInitialRent)
            {
                if (depositReturnAtApproval)
                {
                    var reviewBefore = await Success<TerminationReview>(await w.Owner.Client.GetAsync(Path(contractId, "move-out/review")));
                    Assert.True(reviewBefore.CanChooseDepositReturn);
                    Assert.Equal(3000000m, reviewBefore.AvailableDeposit);
                    await Success<MoveOutView>(await Post(w.Owner,
                        Path(contractId, $"move-out/approve?expectedVersion={reviewBefore.Version}"), new TerminationApproval(earlyDepositReturn)));
                    var approvedReview = await Success<TerminationReview>(await w.Owner.Client.GetAsync(Path(contractId, "move-out/review")));
                    Assert.Equal((decimal?)earlyDepositReturn, approvedReview.ApprovedEarlyTerminationDepositReturn);
                }
                else
                    await Success<MoveOutView>(await Post(w.Owner, Path(contractId, "move-out/approve")));
                // A real paid periodic invoice covers next month's rent and
                // the completed preceding usage period. Do not seed Final or
                // payment allocations directly.
                foreach (var meter in earlyMeters)
                {
                    await using var scope = fixture.Factory.Services.CreateAsyncScope();
                    var db = scope.ServiceProvider.GetFixturePersistence();
                    var initial = await db.Set<OperationalTask>().SingleAsync(task =>
                        task.MeterId == meter.Id && task.ContractId == contractId && task.Purpose == ReadingPurpose.Initial);
                    await ConfirmInitialTask(w, initial.Id, 100);
                }
                AdvanceTo(returnDate.AddDays(-1));
                foreach (var meter in earlyMeters)
                {
                    var periodic = await Success<IdResult>(await Post(w.Owner, "/api/v1/capture/meter-tasks",
                        new MeterTaskInput(meter.Id, ReadingPurpose.Periodic, Today, firstPeriod)));
                    await ConfirmInitialTask(w, periodic.Id, 100);
                }
                AdvanceTo(returnDate);
                using var ownerClient = sepayHost.CreateClient();
                ownerClient.DefaultRequestHeaders.Authorization = w.Owner.Client.DefaultRequestHeaders.Authorization;
                var owner = new Actor(ownerClient, w.Owner.Id);
                var invoice = await Success<InvoiceView>(await Post(owner, "/api/v1/invoices/drafts",
                    new DraftInvoiceInput(w.Room, firstPeriod, contractId)));
                Assert.Empty(invoice.MissingInputs);
                var finalized = await Success<InvoiceView>(await Post(owner, $"/api/v1/invoices/{invoice.Id}/finalize",
                    new InvoiceFinalizeInput(invoice.Version)));
                Assert.Equal("Final", finalized.Status);
                Assert.Equal(3030000m, finalized.Total);
                var invoiceQr = await Success<TransferInstructions>(await tenant.GetAsync($"/api/v1/invoices/{invoice.Id}/transfer-instructions"));
                Assert.Equal(finalized.Total, invoiceQr.OutstandingAmount);
                using var invoiceWebhook = sepayHost.CreateClient();
                await SendVerifiedTestReceipt(invoiceWebhook, secret, account, invoiceQr.TransferReference, invoiceQr.OutstandingAmount);
                Assert.Equal(0m, (await Success<InvoicePaymentView>(await tenant.GetAsync($"/api/v1/invoices/{invoice.Id}/payment"))).OutstandingAmount);
            }
            else
                await ApproveDueMoveOut(w, contractId);
        }
        else
        {
            AdvanceTo(returnDate);
            await Success<MoveOutView>(await Post(w.Owner, Path(contractId, "expiry-move-out"), termination));
        }
        await StartMoveOutTaskForInspection(w, contractId);
        var electricity = await FinalReading(w, contractId, UtilityType.Electricity);
        var water = await FinalReading(w, contractId, UtilityType.Water);
        // A later occupant of an already occupied room has no separate
        // move-in task. Exercise the real final-inspection path with unknown
        // opening quantities; never fabricate a handover or a zero baseline.
        if (!sharedDeposit)
        {
            var opening = await EmptyRoomHandoverChoices(w, contractId);
            await PrepareHistoricalHandoverFixture(contractId);
            using (var photo = new ByteArrayContent(Image()))
            {
                photo.Headers.ContentType = new("image/png");
                var openingProof = (await Success<ContractId>(await w.Staff.Client.PostAsync(
                    Path(contractId, "handover/evidence"), photo))).Id;
                await Success<HandoverView>(await Post(w.Staff, Path(contractId, "handover"),
                    new HandoverInput(0, opening.Readings.First(r => r.UtilityType == 0).Date,
                        "Synthetic initial condition", "Synthetic original keys", "", [],
                        opening.Readings.First(r => r.UtilityType == 0).Id,
                        opening.Readings.First(r => r.UtilityType == 1).Id,
                        [openingProof], opening.InventoryToken)));
            }
            await Success<HandoverView>(await Post(w.Tenant, Path(contractId, "handover/tenant-confirmation"),
                new HandoverDecision(1, "Synthetic tenant confirmed")));
            await Success<HandoverView>(await Post(w.Staff, Path(contractId, "handover/staff-confirmation"),
                new HandoverDecision(1, "Synthetic staff confirmed")));
        }
        using var photoProof = new ByteArrayContent(Image());
        photoProof.Headers.ContentType = new("image/png");
        var proof = (await Success<ContractId>(await w.Staff.Client.PostAsync(
            Path(contractId, "move-out/evidence"), photoProof))).Id;
        using var roomProofPhoto = new ByteArrayContent(Image());
        roomProofPhoto.Headers.ContentType = new("image/png");
        var roomProof = (await Success<ContractId>(await w.Staff.Client.PostAsync(
            Path(contractId, "move-out/evidence"), roomProofPhoto))).Id;
        var preparation = await Success<InspectionPreparation>(await w.Staff.Client.GetAsync(
            Path(contractId, "move-out/inspection-preparation")));
        var roomChecks = await PassedMoveOutRoomChecks(w.Staff, contractId, "cleanliness");
        roomChecks = roomChecks.Select(check => check.Code == "cleanliness"
            ? check with { Notes = "Synthetic cleaning damage", EvidenceIds = [roomProof] } : check).ToArray();
        var inspection = new InspectionInput(electricity, water, "Synthetic final condition", [proof], [],
            "Synthetic room final", "Synthetic returned keys", InventoryToken: preparation.Inventory?.StateToken,
            RoomChecks: roomChecks, AccessItems: [new HandoverAccessItem("RoomKey", 0, "")],
            KeyEvidenceIds: [await MoveOutPhoto(w.Staff, contractId)]);
        var draft = await Success<MoveOutInspectionDraftView>(await w.Staff.Client.GetAsync(
            Path(contractId, "move-out/inspection-draft")));
        using (var request = new HttpRequestMessage(HttpMethod.Patch,
                   Path(contractId, "move-out/inspection-draft"))
        {
            Content = JsonContent.Create(new MoveOutInspectionDraftWrite(draft.Version,
                   RoomCondition: inspection.RoomCondition, EvidenceIds: [proof],
                   ElectricityReadingId: electricity, WaterReadingId: water))
        })
        {
            request.Headers.Add("Idempotency-Key", Guid.NewGuid().ToString());
            await Success<MoveOutInspectionDraftView>(await w.Staff.Client.SendAsync(request));
        }
        await Success<MoveOutView>(await Post(w.Staff, Path(contractId, "move-out/inspection"), inspection));
        if (!forced && verifiedInitialRent && expectedStatus == "Settled" && !sharedDeposit)
        {
            // Even legacy Owner physical review cannot authorize a canonical
            // contract to close before its financial proposal.
            var finalInspection = (await Success<FinalInspectionView[]>(await w.Owner.Client.GetAsync(
                Path(contractId, "move-out/inspections")))).First();
            await Success<MoveOutView>(await Post(w.Owner, Path(contractId, "move-out/inspection-review"),
                new InspectionReviewInput(finalInspection.Version, true, "Synthetic physical review",
                    TenantException: true, TenantExceptionReason: "Synthetic test exception")));
            Assert.Equal(HttpStatusCode.Conflict, (await Post(w.Owner, Path(contractId, "move-out/complete"),
                new CompletionInput(Today, "Available"))).StatusCode);
        }
        var path = Path(contractId, "move-out/receivables/proposal");
        var preview = await Success<MoveOutChargeProposalPreview>(await w.Owner.Client.GetAsync(path));
        if (sharedAnchor is not null)
        {
            Assert.Equal(3000000m, preview.AvailableDeposit);
            var summary = await Success<ContractSettlementSummary>(await w.Owner.Client.GetAsync(Path(contractId, "move-out/settlement-summary")));
            Assert.Equal(sharedAnchor.Value, summary.DepositContractId);
        }
        var automatic = Assert.IsType<MoveOutAutomaticCharge[]>(preview.AutomaticCharges);
        if (depositReturnAtApproval)
            Assert.Equal((decimal?)earlyDepositReturn, preview.ApprovedEarlyTerminationDepositReturn);
        Assert.All(automatic, row => Assert.Empty(row.MissingInputs));
        Assert.Equal(70000m, Assert.Single(automatic, row => row.Code == "Electricity").Amount);
        Assert.Equal(300000m, Assert.Single(automatic, row => row.Code == "Water").Amount);
        Assert.Equal(30000m, Assert.Single(automatic, row => row.Code == "CLEANING").Amount);
        var defaultRetainedDeposit = earlyTermination ? 3000000m : 0m;
        var retainedDeposit = earlyTermination ? 3000000m - (earlyDepositReturn ?? 0) : 0m;
        if (earlyTermination)
        {
            Assert.True(preview.TenantEarlyTermination);
            Assert.Equal(defaultRetainedDeposit, Assert.Single(automatic, row => row.Kind == MoveOutProposalSettlementRules.EarlyTerminationDepositKind).Amount);
            var review = await Success<SettlementChargeReviewPreview>(await w.Owner.Client.GetAsync(
                Path(contractId, "move-out/receivables/charge-review")));
            Assert.Contains("early_termination_deposit_requires_proposal", review.MissingInputs);
        }
        else
            Assert.DoesNotContain(automatic, row => row.Kind == MoveOutProposalSettlementRules.EarlyTerminationDepositKind);
        var manualFee = proposedFee + defaultRetainedDeposit - automatic.Sum(row => row.Amount!.Value);
        var cleaning = Assert.Single(preview.Items, i => i.Kind == "RoomCheck" && i.RoomCheckCode == "cleanliness");
        Assert.Contains(roomProof, cleaning.EvidenceIds);
        var quoteInput = new MoveOutChargeProposalInput(preview.Reference, preview.InspectionId,
            preview.InspectionVersion,
            [new MoveOutProposedCharge("RoomCheck", null, "cleanliness", null, manualFee,
                "Synthetic Owner verified cleaning loss")], EarlyTerminationDepositReturn: earlyDepositReturn);
        if (earlyDepositReturn is not null)
        {
            Assert.Equal(HttpStatusCode.Forbidden, (await Post(w.Staff, path, quoteInput)).StatusCode);
            foreach (var invalid in new[] { -1m, 3000001m, 1.5m })
                Assert.Equal(HttpStatusCode.BadRequest, (await Post(w.Owner, path,
                    quoteInput with { EarlyTerminationDepositReturn = invalid })).StatusCode);
            Assert.Equal(HttpStatusCode.Conflict, (await Post(w.Owner, path,
                quoteInput with { ExpectedReference = "stale" })).StatusCode);
        }
        // The later proposal can omit the amount: the server must reload the
        // immutable approval decision rather than defaulting to forfeiture.
        if (depositReturnAtApproval) quoteInput = quoteInput with { EarlyTerminationDepositReturn = null };
        if (forced)
        {
            // This fixture has a verified initial-payment receipt covering the
            // same month as final inspection. It must not be charged again.
            Assert.DoesNotContain(automatic, row => row.Code == "RENT" && row.Amount > 0);
            Assert.Equal(400000m, automatic.Sum(row => row.Amount!.Value));
            Assert.True(manualFee > 0);
            var closePath = Path(contractId, "move-out/receivables/forced-close");
            Assert.Equal(HttpStatusCode.Conflict, (await Post(w.Owner, Path(contractId, "move-out/complete"),
                new CompletionInput(Today, "Available"))).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await Post(w.Tenant, closePath, quoteInput)).StatusCode);
            using var stale = await Post(w.Owner, closePath, quoteInput with { ExpectedReference = "stale" });
            Assert.True(stale.StatusCode == HttpStatusCode.Conflict,
                $"Stale forced close: {stale.StatusCode}, {await stale.Content.ReadAsStringAsync()}; " +
                $"date={Today}; automatic={string.Join(",", automatic.Select(line => $"{line.Code}:{line.Amount}"))}; manual={manualFee}");
            var keyForced = Guid.NewGuid();
            var closed = await Success<SettlementFinancialClose>(await Post(w.Owner, closePath, quoteInput, keyForced));
            Assert.Equal(closed.Id, (await Success<SettlementFinancialClose>(
                await Post(w.Owner, closePath, quoteInput, keyForced))).Id);
            var net = preview.AvailableDeposit - proposedFee - preview.ExistingOutstanding;
            Assert.Equal(Math.Max(0, -net), closed.OutstandingAmount);
            Assert.Equal(Math.Max(0, net), closed.RemainingDeposit);
            Assert.Null(closed.RefundRequestId);
            Assert.Equal(preview.InspectionId, closed.ForcedInspectionId);
            var after = await Success<MoveOutChargeProposalPreview>(await w.Owner.Client.GetAsync(path));
            Assert.Null(after.LatestProposal);
            Assert.Equal(closed.Id, after.ForcedSettlement!.Id);
            await Success<ContractView>(await Post(w.Owner, Path(contractId, "move-out/complete"),
                new CompletionInput(Today, "Available")));
            Assert.Equal("Terminated", (await Success<ContractView>(await w.Owner.Client.GetAsync(Path(contractId)))).Status);
            Assert.Equal(RoomStatus.Available, (await Success<RoomDto>(await w.Owner.Client.GetAsync($"/api/v1/rooms/{w.Room}"))).Status);
            var remaining = await Success<SettlementReceivablesView>(await w.Owner.Client.GetAsync(Path(contractId, "move-out/receivables")));
            Assert.Equal(closed.RemainingDeposit, remaining.AvailableDeposit);
            Assert.DoesNotContain(remaining.Receivables, row => row.Charge.FixedCharge?.ChargeCode == "RENT" && row.Charge.Amount > 0);
            Assert.Equal(closed.OutstandingAmount, remaining.Receivables.Sum(row => row.Outstanding) +
                (remaining.Invoices?.Sum(row => row.Outstanding) ?? 0));
            var finalSummary = await Success<ContractSettlementSummary>(await w.Owner.Client.GetAsync(Path(contractId, "move-out/settlement-summary")));
            Assert.True(ForcedMoveOutSettlementRules.CanClose(finalSummary), string.Join(",", finalSummary.UnresolvedItems));
            if (closed.OutstandingAmount > 0 || closed.RemainingDeposit > 0)
                Assert.False(finalSummary.Resolved);
            // Actual isolated Test-mode receipts can still settle an approved
            // receivable after physical release; no Tenant consent is fabricated.
            using var forcedWebhook = sepayHost.CreateClient();
            foreach (var row in remaining.Receivables.Where(row => row.Outstanding > 0))
            {
                var forcedInstructions = await Success<SettlementTransferInstructions>(await tenant.GetAsync(
                    Path(contractId, $"move-out/receivables/{row.Charge.Id}/transfer-instructions")));
                Assert.Equal("Available", forcedInstructions.Availability);
                Assert.Equal(row.Outstanding, forcedInstructions.OutstandingAmount);
                await SendVerifiedTestReceipt(forcedWebhook, secret, account, forcedInstructions.TransferReference, row.Outstanding);
            }
            var paid = await Success<SettlementReceivablesView>(await w.Owner.Client.GetAsync(Path(contractId, "move-out/receivables")));
            Assert.All(paid.Receivables, row => Assert.Equal(0m, row.Outstanding));
            Assert.Equal(closed.RemainingDeposit, paid.AvailableDeposit);
            Assert.Equal("Terminated", (await Success<ContractView>(await w.Owner.Client.GetAsync(Path(contractId)))).Status);
            return;
        }
        MoveOutChargeProposal proposal;
        if (recoverPreviousConsent)
        {
            // The database enforces append-only history. Seed the old-format
            // Owner-approved quote once rather than altering a modern record.
            proposal = new MoveOutChargeProposal(Guid.NewGuid(), contractId, preview.Reference,
                preview.InspectionId, preview.InspectionVersion, quoteInput.Items,
                preview.VerifiedDeposit, preview.AvailableDeposit, proposedFee,
                preview.AvailableDeposit - proposedFee - preview.ExistingOutstanding,
                null, w.Owner.Id, DateTimeOffset.UtcNow, [w.Tenant.Id], Guid.NewGuid(),
                "synthetic-original-owner-financial-approval", true,
                ExistingOutstanding: preview.ExistingOutstanding, PhysicalReference: "", AutomaticCharges: automatic);
            await using var scope = fixture.Factory.Services.CreateAsyncScope();
            var db = scope.ServiceProvider.GetFixturePersistence();
            var json = JsonSerializer.Serialize(new
            {
                schemaVersion = 1,
                recordType = "MoveOutChargeProposalV1",
                recordKey = proposal.Id,
                state = proposal
            }, new JsonSerializerOptions(JsonSerializerDefaults.Web));
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                UPDATE contracts SET history=history||jsonb_build_array(CAST({json} AS jsonb))
                WHERE id={contractId}
                """);
        }
        else
            proposal = await Success<MoveOutChargeProposal>(await Post(w.Owner, path, quoteInput));
        if (revisedUnavailable)
        {
            var original = proposal;
            var disputed = await Success<MoveOutChargeProposalFeedback>(await Post(w.Tenant,
                path + "/tenant-feedback", new MoveOutChargeProposalFeedbackInput(original.Id,
                    original.SourceReference, false, "Synthetic dispute of quoted cleaning charge",
                    [new("RoomCheck", null, "cleanliness", null, "Synthetic request for reconsideration")])));
            Assert.False(disputed.Confirmed);
            Assert.Null(disputed.Settlement);
            Assert.Equal("Disputed", (await Success<MoveOutChargeProposalPreview>(await w.Owner.Client.GetAsync(path))).Status);
            Assert.Empty((await Success<SettlementReceivablesView>(await w.Owner.Client.GetAsync(
                Path(contractId, "move-out/receivables")))).Receivables);
            var revised = await Success<MoveOutChargeProposalPreview>(await w.Owner.Client.GetAsync(path));
            proposal = await Success<MoveOutChargeProposal>(await Post(w.Owner, path, quoteInput with
            {
                ExpectedReference = revised.Reference,
                Items = [quoteInput.Items[0] with { Reason = "Synthetic revised explanation following dispute" }]
            }));
            Assert.NotEqual(original.Id, proposal.Id);
            Assert.Equal(HttpStatusCode.Conflict, (await Post(w.Tenant, path + "/tenant-feedback",
                new MoveOutChargeProposalFeedbackInput(original.Id, original.SourceReference, true))).StatusCode);
        }
        Assert.Equal(proposedFee + retainedDeposit, proposal.TotalCharges);
        if (fixture.RealSettlement)
            Assert.Equal(HttpStatusCode.Conflict, (await Post(w.Owner, Path(contractId, "move-out/complete"),
                new CompletionInput(Today, "Available"))).StatusCode);
        var feedbackInput = new MoveOutChargeProposalFeedbackInput(proposal.Id, proposal.SourceReference, true);
        var key = Guid.NewGuid();
        MoveOutChargeProposalFeedback accepted;
        if (recoverPreviousConsent)
        {
            // Simulate an earlier authenticated Tenant confirmation persisted
            // while the obsolete OwnerDecision gate existed. Reconcile that
            // original immutable consent through the real authorized API.
            var prior = new MoveOutChargeProposalFeedback(Guid.NewGuid(), contractId, proposal.Id,
                true, "", w.Tenant.Id, DateTimeOffset.UtcNow, key,
                "synthetic-existing-tenant-consent", Settlement: new MoveOutProposalSettlement(
                    "PendingOwnerReview", 0, 0, null, [], [], "owner_confirmed_inspection_required"));
            await using (var scope = fixture.Factory.Services.CreateAsyncScope())
            {
                var db = scope.ServiceProvider.GetFixturePersistence();
                var record = JsonSerializer.Serialize(new
                {
                    schemaVersion = 1,
                    recordType = "MoveOutChargeProposalFeedbackV1",
                    recordKey = prior.Id,
                    state = prior
                }, new JsonSerializerOptions(JsonSerializerDefaults.Web));
                await db.Database.ExecuteSqlInterpolatedAsync($"""
                    UPDATE contracts SET history=history||jsonb_build_array(CAST({record} AS jsonb))
                    WHERE id={contractId}
                    """);
            }
            Assert.Equal(HttpStatusCode.Forbidden, (await Post(w.Owner, path + "/reconcile",
                new MoveOutChargeProposalReconcileInput(proposal.Id))).StatusCode);
            Assert.Equal(HttpStatusCode.Conflict, (await Post(w.Tenant, path + "/reconcile",
                new MoveOutChargeProposalReconcileInput(Guid.NewGuid()))).StatusCode);
            accepted = await Success<MoveOutChargeProposalFeedback>(await Post(w.Tenant,
                path + "/reconcile", new MoveOutChargeProposalReconcileInput(proposal.Id)));
            Assert.Equal(prior.Id, accepted.Id);
            Assert.Equal(prior.RespondedAt, accepted.RespondedAt);
            var replayedReconciliation = await Success<MoveOutChargeProposalFeedback>(await Post(w.Tenant,
                path + "/reconcile", new MoveOutChargeProposalReconcileInput(proposal.Id)));
            Assert.Equal(accepted.Id, replayedReconciliation.Id);
            Assert.Equal(accepted.Settlement!.Status, replayedReconciliation.Settlement?.Status);
            Assert.Equal(accepted.Settlement.PayableAmount, replayedReconciliation.Settlement?.PayableAmount);
            Assert.Equal(accepted.Settlement.PayableReceivableId, replayedReconciliation.Settlement?.PayableReceivableId);
            Assert.Equal(accepted.Settlement.CreatedReceivableIds,
                replayedReconciliation.Settlement?.CreatedReceivableIds);
            Assert.StartsWith("PHYSICAL-", accepted.VerifiedPhysicalReference);
            var persisted = await Success<MoveOutChargeProposalPreview>(await w.Tenant.Client.GetAsync(path));
            Assert.Equal(string.Empty, persisted.LatestProposal?.PhysicalReference);
            Assert.Equal(accepted.VerifiedPhysicalReference,
                persisted.LatestProposal?.TenantFeedback?.VerifiedPhysicalReference);
        }
        else
        {
            var started = System.Diagnostics.Stopwatch.GetTimestamp();
            accepted = await Success<MoveOutChargeProposalFeedback>(await Post(w.Tenant,
                path + "/tenant-feedback", feedbackInput, key));
            Console.WriteLine($"Tenant move-out acceptance endpoint elapsed {System.Diagnostics.Stopwatch.GetElapsedTime(started).TotalMilliseconds:F0} ms (isolated test)");
            var replay = await Success<MoveOutChargeProposalFeedback>(await Post(w.Tenant,
                path + "/tenant-feedback", feedbackInput, key));
            Assert.Equal(accepted.Id, replay.Id);
        }
        Assert.True(expectedStatus == accepted.Settlement?.Status,
            $"Expected {expectedStatus}, received {accepted.Settlement?.Status}: {accepted.Settlement?.Reason}");
        // Agreement is not proof of payment. Never vacate the room while any
        // accepted settlement still requires a real verified transfer.
        var beforePayment = await Success<ContractView>(await w.Tenant.Client.GetAsync(
            Path(contractId, "")));
        Assert.Equal(verifiedInitialRent && expectedStatus == "Settled" ? "Terminated" : "Active", beforePayment.Status);
        Assert.Equal(expectedStatus == "RefundEligible" ? expectedAmount : 0, accepted.Settlement!.RefundAmount);
        Assert.Equal(expectedStatus == "Payable" ? expectedAmount : 0, accepted.Settlement.PayableAmount);
        Assert.Equal("Accepted", (await Success<MoveOutChargeProposalPreview>(
            await w.Tenant.Client.GetAsync(path))).Status);
        var view = await Success<SettlementReceivablesView>(await w.Owner.Client.GetAsync(
            Path(contractId, "move-out/receivables")));
        var charge = sharedDeposit
            ? Assert.Single(view.Receivables, row => row.Charge.Kind == "TenantDamage")
            : Assert.Single(view.Receivables, row => row.Charge.Kind == MoveOutProposalSettlementRules.ConsolidatedKind);
        var lines = sharedDeposit ? view.Receivables.Select(row => row.Charge).ToArray()
            : Assert.IsType<SettlementReceivable[]>(charge.Charge.Lines);
        Assert.Equal(2, lines.Count(row => row.Kind == "FinalUtility"));
        var fixedCharge = Assert.Single(lines, row => row.Kind == "FinalFixed" && row.FixedCharge?.ChargeCode == "CLEANING");
        if (verifiedInitialRent && earlyTermination)
            Assert.Equal(0m, Assert.Single(lines, row => row.Kind == "FinalFixed" && row.FixedCharge?.ChargeCode == "RENT").Amount);
        else
            Assert.Single(lines, row => row.Kind == "FinalFixed");
        Assert.Equal(30000m, fixedCharge.Amount);
        Assert.True(fixedCharge.Evidence.Count > 5);
        Assert.Contains(fixedCharge.Evidence, file => file.Id == proof);
        Assert.Contains(fixedCharge.Evidence, file => file.Id == roomProof);
        Assert.Equal(manualFee, Assert.Single(lines, row => row.Kind == "TenantDamage").Amount);
        Assert.Equal(proposedFee, lines.Sum(line => line.Amount));
        Assert.Equal(sharedDeposit ? 4 : retainedDeposit > 0 ? 2 : 1, view.Receivables.Count);
        if (sharedDeposit)
        {
            Assert.NotNull(previousTenant);
            Assert.All(lines, line => Assert.Null(line.Lines));
            Assert.Equal(new[] { w.Tenant.Id }, charge.Charge.RecipientUserIds);
            var historical = lines.Where(line => line.Kind is "FinalUtility" or "FinalFixed").ToArray();
            Assert.Contains(historical, line => line.RecipientUserIds.Contains(previousTenant.Id));
            Assert.All(historical, line => Assert.Contains(w.Tenant.Id, line.RecipientUserIds));
            var priorView = await Success<SettlementReceivablesView>(await previousTenant.Client.GetAsync(Path(contractId, "move-out/receivables")));
            Assert.Equal(historical.Where(line => line.RecipientUserIds.Contains(previousTenant.Id)).Select(line => line.Id).Order(),
                priorView.Receivables.Select(row => row.Charge.Id).Order());
            Assert.Equal(HttpStatusCode.NotFound, (await previousTenant.Client.GetAsync(path)).StatusCode);
            Assert.Equal(HttpStatusCode.NotFound, (await previousTenant.Client.GetAsync(
                Path(contractId, $"move-out/receivables/{charge.Charge.Id}/payment-status"))).StatusCode);
            Assert.All(view.Offsets, offset => Assert.Equal(sharedAnchor, offset.SourceDepositContractId));
        }
        if (expectedStatus == "Payable")
        {
            Assert.Equal(charge.Charge.Id, accepted.Settlement.PayableReceivableId);
            var payable = Assert.Single(accepted.Settlement.PayableReceivables!);
            Assert.Equal(charge.Charge.Id, payable.Id);
            Assert.Equal(expectedAmount, payable.Amount);
        }
        Assert.Equal(proposedFee + retainedDeposit, view.Receivables.Sum(row => row.Charge.Amount));
        var paymentStatusPath = Path(contractId, $"move-out/receivables/{charge.Charge.Id}/payment-status");
        var paymentStatus = await Success<SettlementPaymentStatus>(await tenant.GetAsync(paymentStatusPath));
        Assert.Equal(contractId, paymentStatus.ContractId);
        Assert.Equal(charge.Charge.Id, paymentStatus.ReceivableId);
        Assert.Equal(charge.Outstanding, paymentStatus.OutstandingAmount);
        Assert.Equal(charge.Status, paymentStatus.Status);
        if (!sharedDeposit)
            Assert.Equal(HttpStatusCode.NotFound, (await tenant.GetAsync(
                Path(contractId, $"move-out/receivables/{lines[0].Id}/payment-status"))).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await w.Staff.Client.GetAsync(paymentStatusPath)).StatusCode);
        if (earlyTermination && earlyDepositReturn is null)
        {
            var retained = Assert.Single(view.Receivables, row => row.Charge.Kind == MoveOutProposalSettlementRules.EarlyTerminationDepositKind);
            Assert.Equal(retainedDeposit, retained.Charge.Amount);
            Assert.Equal(fixedCharge.Evidence.OrderBy(e => e.Id).ToArray(), retained.Charge.Evidence.OrderBy(e => e.Id).ToArray());
            Assert.Equal(0m, retained.Outstanding);
            Assert.Equal(retainedDeposit, Assert.Single(view.Offsets).Amount);
            Assert.Equal(retained.Charge.Id, Assert.Single(view.Offsets).ReceivableId);
            Assert.Equal(0m, view.AvailableDeposit);
            Assert.Equal(proposedFee, view.Receivables.Sum(row => row.Outstanding));
            Assert.Equal(proposedFee, charge.Outstanding);
            Assert.Equal(0m, accepted.Settlement.RefundAmount);
            Assert.DoesNotContain(accepted.Settlement.PayableReceivables!, row => row.Id == retained.Charge.Id);
            Assert.Equal(HttpStatusCode.Conflict, (await Post(w.Tenant, "/api/v1/tenant/refund-requests",
                new TenantRefundPetitionInput(1000, "Synthetic invalid refund", null, contractId, proposal.Id,
                    "Test Bank", "000123456", "Test Recipient"))).StatusCode);
            if (!verifiedInitialRent) return;
            using var earlyWebhook = sepayHost.CreateClient();
            var outstanding = view.Receivables.Where(r => r.Outstanding > 0).ToArray();
            Assert.Single(outstanding);
            foreach (var row in outstanding)
            {
                Assert.Equal("Active", (await Success<ContractView>(await tenant.GetAsync(Path(contractId)))).Status);
                var qr = await Success<SettlementTransferInstructions>(await tenant.GetAsync(
                    Path(contractId, $"move-out/receivables/{row.Charge.Id}/transfer-instructions")));
                Assert.Equal(row.Outstanding, qr.OutstandingAmount);
                await SendVerifiedTestReceipt(earlyWebhook, secret, account, qr.TransferReference!, row.Outstanding);
            }
            var paidStatus = await Success<SettlementPaymentStatus>(await tenant.GetAsync(paymentStatusPath));
            Assert.Equal("Paid", paidStatus.Status);
            Assert.Equal(0m, paidStatus.OutstandingAmount);
            var settledEarly = await Success<ContractSettlementSummary>(await w.Owner.Client.GetAsync(Path(contractId, "move-out/settlement-summary")));
            Assert.True(settledEarly.Resolved, string.Join(",", settledEarly.UnresolvedItems));
            Assert.Equal(3000000m, settledEarly.Calculation!.DepositAllocated);
            Assert.Equal(0m, settledEarly.Calculation.DepositRefunded);
            Assert.Equal(0m, settledEarly.Calculation.AvailableSecurityDeposit);
            await AssertCompletedMoveOut();
            return;
        }
        Assert.Equal(expectedStatus == "Payable" ? expectedAmount : 0, charge.Outstanding);
        Assert.Equal(Math.Min(3000000, proposedFee + retainedDeposit), view.Offsets.Sum(row => row.Amount));
        if (earlyDepositReturn is not null)
        {
            var retainedRows = view.Receivables.Where(row => row.Charge.Kind == MoveOutProposalSettlementRules.EarlyTerminationDepositKind).ToArray();
            Assert.Equal(retainedDeposit, retainedRows.Sum(row => row.Charge.Amount));
            Assert.All(retainedRows, row => Assert.Equal(0m, row.Outstanding));
            Assert.Equal(retainedDeposit, view.Offsets.Where(offset => retainedRows.Any(row => row.Charge.Id == offset.ReceivableId)).Sum(offset => offset.Amount));
            Assert.Equal(Math.Min(earlyDepositReturn.Value, proposedFee), view.Offsets.Where(offset => offset.ReceivableId == charge.Charge.Id).Sum(offset => offset.Amount));
            Assert.Equal(expectedStatus == "RefundEligible" ? expectedAmount : 0, view.AvailableDeposit);
        }

        if (expectedStatus == "RefundEligible")
        {
            // The Tenant must ask for the actual refundable balance, and the
            // Owner must approve the petition. This is NOT an executable
            // second refund outside the classified deposit ledger.
            var petitionPath = "/api/v1/tenant/refund-requests";
            var refundPath = Path(contractId, "deposit-refunds");
            if (fixture.RealSettlement)
            {
                var blocked = await Success<RefundSource>(await w.Owner.Client.GetAsync(refundPath));
                Assert.Contains("move_out_refund_petition_approval_required", blocked.Blockers!);
                Assert.Equal(0m, blocked.RefundedAmount);
            }
            var request = new TenantRefundPetitionInput(expectedAmount,
                "Synthetic request for remaining move-out deposit", null, contractId, proposal.Id, "Test Bank", "000123456", "Test Recipient");
            var requestKey = Guid.NewGuid();
            var petition = await Success<TenantRefundPetitionView>(await Post(w.Tenant,
                petitionPath, request, requestKey));
            Assert.Equal("REQUESTED", petition.Status);
            Assert.Equal(proposal.Id, petition.MoveOutProposalId);
            Assert.Equal(contractId, petition.SourceContractId);
            Assert.Equal(expectedAmount, petition.Amount);
            Assert.Equal("000123456", petition.RecipientAccountNumber);
            Assert.Equal("Test Bank", petition.RecipientBankName);
            Assert.Equal("Test Recipient", petition.RecipientAccountHolder);
            var ownerPetitions = await w.Owner.Client.GetFromJsonAsync<PagedResult<TenantRefundPetitionView>>(
                "/api/v1/owner/tenant-refund-requests?page=1&pageSize=20");
            var ownerPetition = Assert.Single(ownerPetitions!.Items, row => row.Id == petition.Id);
            Assert.Equal("Test Bank", ownerPetition.RecipientBankName);
            Assert.Equal("000123456", ownerPetition.RecipientAccountNumber);
            Assert.Equal("Test Recipient", ownerPetition.RecipientAccountHolder);
            Assert.Equal(petition.Id, (await Success<TenantRefundPetitionView>(await Post(w.Tenant,
                petitionPath, request, requestKey))).Id);
            Assert.Equal(HttpStatusCode.Conflict, (await Post(w.Tenant, petitionPath,
                request, Guid.NewGuid())).StatusCode);
            Assert.Equal(HttpStatusCode.Conflict, (await Post(w.Tenant, petitionPath,
                request with { Amount = expectedAmount + 1000 }, Guid.NewGuid())).StatusCode);
            var decisionPath = $"/api/v1/owner/tenant-refund-requests/{petition.Id}/decision";
            var decisionKey = Guid.NewGuid();
            var approval = new TenantRefundPetitionDecision(petition.Version, true,
                "Synthetic Owner approved verified deposit refund", true);
            Assert.Equal("Active", (await Success<ContractView>(await tenant.GetAsync(Path(contractId)))).Status);
            var response = await Post(w.Owner, decisionPath, approval, decisionKey);
            if (!verifiedInitialRent && fixture.RealSettlement)
            {
                Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
                Assert.Equal("Active", (await Success<ContractView>(await tenant.GetAsync(Path(contractId)))).Status);
                return;
            }
            var decision = await Success<TenantRefundPetitionView>(response);
            Assert.Equal("APPROVED", decision.Status);
            if (verifiedInitialRent)
            {
                await AssertCompletedMoveOut();
                Assert.Null(decision.ExecutedAt);
                Assert.Equal(decision.Version, (await Success<TenantRefundPetitionView>(
                    await Post(w.Owner, decisionPath, approval, decisionKey))).Version);
                var source = await Success<RefundSource>(await w.Owner.Client.GetAsync(refundPath));
                Assert.Empty(source.Blockers!);
                Assert.Equal(expectedAmount, source.AvailableAmount);
                Assert.Equal(0m, source.RefundedAmount);
                var beneficiary = Assert.Single(source.Beneficiaries);
                Assert.Equal(w.Resident, beneficiary.Id);
                Assert.NotNull(source.MoveOutPetition);
                Assert.Equal(petition.Id, source.MoveOutPetition.Id);
                Assert.Equal(proposal.Id, source.MoveOutPetition.ProposalId);
                Assert.Equal(decision.Version, source.MoveOutPetition.Version);
                Assert.Equal("000123456", source.MoveOutPetition.RecipientAccountNumber);
                var input = new DepositRefundInput(new(beneficiary.Id, expectedAmount, "Synthetic agreed return", true),
                    source.FinancialReference!, true, false, DeductionsConfirmed: true);
                Assert.Equal(HttpStatusCode.Forbidden, (await Post(w.Staff, refundPath, input)).StatusCode);
                Assert.Equal(HttpStatusCode.Conflict, (await Post(w.Owner, refundPath,
                    input with { ExpectedFinancialReference = "stale" })).StatusCode);
                Assert.Equal(HttpStatusCode.Conflict, (await Post(w.Owner, refundPath,
                    input with { Refund = input.Refund with { BeneficiaryResidentId = Guid.NewGuid() } })).StatusCode);
                Assert.Equal(HttpStatusCode.Conflict, (await Post(w.Owner, refundPath,
                    input with { Refund = input.Refund with { Amount = expectedAmount - 1 } })).StatusCode);
                var createKey = Guid.NewGuid();
                var competing = await Task.WhenAll(Post(w.Owner, refundPath, input, createKey),
                    Post(w.Owner, refundPath, input, Guid.NewGuid()));
                var winner = Assert.Single(competing, r => r.IsSuccessStatusCode);
                Assert.Single(competing, r => r.StatusCode == HttpStatusCode.Conflict);
                var refund = await Success<RefundView>(winner);
                Assert.Equal(source.MoveOutPetition, refund.MoveOutPetition);
                // The winner may be either operation. Discover its persisted key.
                createKey = refund.History.First().Key;
                Assert.Equal(refund.Id, (await Success<RefundView>(await Post(w.Owner, refundPath, input, createKey))).Id);
                Assert.Equal(HttpStatusCode.Conflict, (await Post(w.Owner, refundPath, input)).StatusCode);
                var approved = await Success<RefundView>(await Post(w.Owner, $"/api/v1/refund-requests/{refund.Id}/decision",
                    new RefundDecision(refund.Version, true, "Synthetic Owner verified beneficiary", true)));
                var pending = await Success<ContractSettlementSummary>(await w.Owner.Client.GetAsync(
                    Path(contractId, "move-out/settlement-summary")));
                Assert.False(pending.Resolved);
                Assert.Equal(expectedAmount, pending.Calculation!.DepositReserved);
                Assert.Equal(0m, pending.Calculation.DepositRefunded);
                var pendingPetitions = await Success<PagedResult<TenantRefundPetitionView>>(await w.Tenant.Client.GetAsync(petitionPath + "?page=1&pageSize=20"));
                var pendingLink = Assert.Single(pendingPetitions.Items, r => r.Id == petition.Id);
                Assert.Equal(refund.Id, pendingLink.ClassifiedRefundId);
                Assert.Equal("APPROVED", pendingLink.ClassifiedRefundStatus);
                Assert.Equal(HttpStatusCode.Conflict, (await Post(w.Owner, Path(contractId, "move-out/complete"),
                    new CompletionInput(Today, "Available"))).StatusCode);
                var executionKey = Guid.NewGuid();
                var executedAt = DateTimeOffset.UtcNow;
                var bytes = Image();
                var reference = "SYN-REFUND-" + Guid.NewGuid();
                Assert.Equal(HttpStatusCode.Forbidden, (await ExecuteRefund(w.Tenant, approved.Version, bytes, executionKey)).StatusCode);
                Assert.Equal(HttpStatusCode.Conflict, (await ExecuteRefund(w.Owner, refund.Version, bytes, executionKey)).StatusCode);
                // Corrupt payout proof must block financial resolution without reopening occupancy.
                await using (var evidenceScope = fixture.Factory.Services.CreateAsyncScope())
                {
                    var storage = evidenceScope.ServiceProvider.GetRequiredService<IObjectStorage>();
                    var objectKey = PrivateImageKeys.Entity("refunds", refund.Id, executionKey);
                    var altered = (byte[])bytes.Clone();
                    altered[^1] ^= 1;
                    var fault = new CorruptSecondRefundRead(storage, objectKey, altered);
                    await using var faultHost = fixture.Factory.WithWebHostBuilder(builder =>
                        builder.ConfigureTestServices(services => services.Replace(ServiceDescriptor.Singleton<IObjectStorage>(fault))));
                    using var faultClient = faultHost.CreateClient();
                    faultClient.DefaultRequestHeaders.Authorization = w.Owner.Client.DefaultRequestHeaders.Authorization;
                    var committed = await Success<RefundView>(await ExecuteRefund(new Actor(faultClient, w.Owner.Id), approved.Version, bytes, executionKey));
                    Assert.Equal("COMPLETED", committed.Status);
                    Assert.Equal("Terminated", (await Success<ContractView>(await tenant.GetAsync(Path(contractId)))).Status);
                    var blockedClosure = await Success<ContractSettlementSummary>(await faultClient.GetAsync(Path(contractId, "move-out/settlement-summary")));
                    Assert.True(fault.Injected);
                    Assert.False(blockedClosure.Resolved);
                    Assert.Contains("refund_evidence_integrity_failed", blockedClosure.UnresolvedItems);
                    Assert.Equal(expectedAmount, blockedClosure.Calculation!.DepositRefunded);
                    Assert.Equal(0m, blockedClosure.Calculation.DepositReserved);
                    Assert.Equal(HttpStatusCode.Conflict, (await Post(w.Owner, Path(contractId, "move-out/complete"), new CompletionInput(Today, "Available"))).StatusCode);
                    Assert.Equal(HttpStatusCode.Conflict, (await w.Owner.Client.GetAsync($"/api/v1/refund-requests/{refund.Id}/evidence")).StatusCode);
                    Assert.False((await ExecuteRefund(w.Owner, approved.Version, bytes, executionKey)).IsSuccessStatusCode);
                    await storage.DeleteAsync(objectKey, default);
                    var missingClosure = await Success<ContractSettlementSummary>(await w.Owner.Client.GetAsync(Path(contractId, "move-out/settlement-summary")));
                    Assert.False(missingClosure.Resolved);
                    Assert.Contains("refund_evidence_integrity_failed", missingClosure.UnresolvedItems);
                    Assert.Equal("Terminated", (await Success<ContractView>(await tenant.GetAsync(Path(contractId)))).Status);
                    using var restored = new MemoryStream(bytes);
                    await storage.PutAsync(objectKey, restored, bytes.Length, "image/png", default);
                }
                var completedRefund = await Success<RefundView>(await ExecuteRefund(w.Owner, approved.Version, bytes, executionKey));
                Assert.Equal("COMPLETED", completedRefund.Status);
                Assert.Equal(completedRefund.Id, (await Success<RefundView>(await ExecuteRefund(w.Owner, approved.Version, bytes, executionKey))).Id);
                Assert.Equal(HttpStatusCode.Conflict, (await ExecuteRefund(w.Owner, approved.Version, bytes, Guid.NewGuid())).StatusCode);
                Assert.Equal(bytes, await w.Owner.Client.GetByteArrayAsync($"/api/v1/refund-requests/{refund.Id}/evidence"));
                Assert.Equal(HttpStatusCode.Forbidden, (await w.Tenant.Client.GetAsync($"/api/v1/refund-requests/{refund.Id}/evidence")).StatusCode);
                var final = await Success<ContractSettlementSummary>(await w.Owner.Client.GetAsync(
                    Path(contractId, "move-out/settlement-summary")));
                Assert.True(final.Resolved, string.Join(",", final.UnresolvedItems));
                Assert.Equal(expectedAmount, final.Calculation!.DepositRefunded);
                Assert.Equal(0m, final.Calculation.DepositReserved);
                Assert.Equal(0m, final.Calculation.AvailableSecurityDeposit);
                await AssertCompletedMoveOut();
                var petitionReadback = await Success<PagedResult<TenantRefundPetitionView>>(await w.Tenant.Client.GetAsync(petitionPath + "?page=1&pageSize=20"));
                var linked = Assert.Single(petitionReadback.Items, r => r.Id == petition.Id);
                Assert.Equal("APPROVED", linked.Status);
                Assert.Equal(refund.Id, linked.ClassifiedRefundId);
                Assert.Equal("COMPLETED", linked.ClassifiedRefundStatus);
                Assert.Single(completedRefund.History, e => e.Action == "Completed");
                // Deliberately alter only the uniquely owned disposable
                // evidence object. The accounting row is never rewritten.
                await using (var evidenceScope = fixture.Factory.Services.CreateAsyncScope())
                {
                    var db = evidenceScope.ServiceProvider.GetFixturePersistence();
                    var objectKey = await db.Database.SqlQuery<string>($"""
                        SELECT execution_evidence_key AS "Value" FROM refund_requests WHERE id={refund.Id}
                        """).SingleAsync();
                    var storage = evidenceScope.ServiceProvider.GetRequiredService<IObjectStorage>();
                    var altered = (byte[])bytes.Clone();
                    altered[^1] ^= 1;
                    using (var stream = new MemoryStream(altered))
                        await storage.PutAsync(objectKey, stream, altered.Length, "image/png", default);
                    Assert.Equal(HttpStatusCode.Conflict, (await w.Owner.Client.GetAsync($"/api/v1/refund-requests/{refund.Id}/evidence")).StatusCode);
                    var corrupt = await Success<ContractSettlementSummary>(await w.Owner.Client.GetAsync(Path(contractId, "move-out/settlement-summary")));
                    Assert.False(corrupt.Resolved);
                    Assert.Contains("refund_evidence_integrity_failed", corrupt.UnresolvedItems);
                    Assert.False((await ExecuteRefund(w.Owner, approved.Version, bytes, executionKey)).IsSuccessStatusCode);
                    await storage.DeleteAsync(objectKey, default);
                    var missing = await Success<ContractSettlementSummary>(await w.Owner.Client.GetAsync(Path(contractId, "move-out/settlement-summary")));
                    Assert.False(missing.Resolved);
                    Assert.Contains("refund_evidence_integrity_failed", missing.UnresolvedItems);
                    using (var restored = new MemoryStream(bytes))
                        await storage.PutAsync(objectKey, restored, bytes.Length, "image/png", default);
                    Assert.True((await Success<ContractSettlementSummary>(await w.Owner.Client.GetAsync(Path(contractId, "move-out/settlement-summary")))).Resolved);
                    Assert.Equal(refund.Id, (await Success<RefundView>(await ExecuteRefund(w.Owner, approved.Version, bytes, executionKey))).Id);
                }
                async Task<HttpResponseMessage> ExecuteRefund(Actor actor, int version, byte[] evidence, Guid operation)
                {
                    using var body = new MultipartFormDataContent
                    {
                        { new StringContent(version.ToString()), "expectedVersion" },
                        { new StringContent(executedAt.ToString("O")), "executedAt" },
                        { new StringContent(reference), "externalReference" },
                        { new StringContent("Synthetic manually recorded transfer"), "reason" },
                        { new StringContent("true"), "humanConfirmed" },
                        { new ByteArrayContent(evidence) { Headers = { ContentType = new("image/png") } }, "evidence", "synthetic.png" }
                    };
                    using var req = new HttpRequestMessage(HttpMethod.Post, $"/api/v1/refund-requests/{refund.Id}/execution") { Content = body };
                    req.Headers.Add("Idempotency-Key", operation.ToString());
                    return await actor.Client.SendAsync(req);
                }
            }
            return;
        }
        if (expectedStatus != "Payable")
        {
            if (verifiedInitialRent) await AssertCompletedMoveOut();
            return;
        }
        var instructions = await Success<SettlementTransferInstructions>(await tenant.GetAsync(
            Path(contractId, $"move-out/receivables/{charge.Charge.Id}/transfer-instructions")));
        Assert.Equal("Available", instructions.Availability);
        Assert.Equal(expectedAmount, instructions.OutstandingAmount);
        Assert.Matches("^BH[0-9]{8}$", instructions.TransferReference);
        Assert.StartsWith("data:image/png;base64,", instructions.QrImageDataUri);
        if (revisedUnavailable)
        {
            // Historical physical-state fixture only. No payment, receivable,
            // proposal, deposit or contract status is seeded or overridden.
            // A verified settlement must not reopen an unavailable room.
            await using var setup = fixture.Factory.Services.CreateAsyncScope();
            var db = setup.ServiceProvider.GetFixturePersistence();
            var room = await db.Set<Room>().SingleAsync(r => r.Id == w.Room);
            room.Status = RoomStatus.Unavailable;
            await db.SaveChangesAsync();
        }
        var receiptRef = "SYN-" + Guid.NewGuid();
        var content = JsonSerializer.Serialize(new
        {
            id = Guid.NewGuid().ToString(),
            gateway = "ACB",
            transactionDate = DateTimeOffset.UtcNow.AddSeconds(-5).ToOffset(TimeSpan.FromHours(7))
                .ToString("yyyy-MM-dd HH:mm:ss"),
            accountNumber = account,
            subAccount = "",
            code = instructions.TransferReference,
            content = "Synthetic " + instructions.TransferReference,
            transferType = "in",
            transferAmount = expectedAmount,
            referenceCode = receiptRef,
            description = "Synthetic settlement bank transfer",
            accumulated = expectedAmount
        });
        using var unsigned = sepayHost.CreateClient();
        async Task<HttpResponseMessage> SendWebhook()
        {
            var timestamp = DateTimeOffset.UtcNow.ToUnixTimeSeconds().ToString(System.Globalization.CultureInfo.InvariantCulture);
            var signature = "sha256=" + Convert.ToHexString(HMACSHA256.HashData(
                Encoding.UTF8.GetBytes(secret), Encoding.UTF8.GetBytes(timestamp + "." + content)));
            using var request = new HttpRequestMessage(HttpMethod.Post, SePayOptions.WebhookRoute)
            { Content = new StringContent(content, Encoding.UTF8, "application/json") };
            request.Headers.Add("X-SePay-Timestamp", timestamp);
            request.Headers.Add("X-SePay-Signature", signature);
            return await unsigned.SendAsync(request);
        }
        var approvedInspectionDate = Today;
        if (recoverAfterClockReset) AdvanceTo(approvedInspectionDate.AddDays(-1));
        Assert.Equal(HttpStatusCode.OK, (await SendWebhook()).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await SendWebhook()).StatusCode);
        view = await Success<SettlementReceivablesView>(await w.Owner.Client.GetAsync(
            Path(contractId, "move-out/receivables")));
        Assert.All(view.Receivables, row => Assert.Equal(0, row.Outstanding));
        var finalStatus = await Success<SettlementPaymentStatus>(await tenant.GetAsync(paymentStatusPath));
        Assert.Equal("Paid", finalStatus.Status);
        Assert.Equal(0m, finalStatus.OutstandingAmount);
        var paidProposal = await Success<MoveOutChargeProposalPreview>(await tenant.GetAsync(
            Path(contractId, "move-out/receivables/proposal")));
        Assert.True(paidProposal.PayablePaid);
        if (recoverAfterClockReset)
        {
            Assert.Equal("Terminated", (await Success<ContractView>(await tenant.GetAsync(Path(contractId)))).Status);
            await using var recovery = sepayHost.Services.CreateAsyncScope();
            Assert.Equal(0, await recovery.ServiceProvider.GetRequiredService<SePayService>().RecoverPreviouslyVerifiedMoveOutsAsync(default));
        }
        await using var verification = sepayHost.Services.CreateAsyncScope();
        var dbVerified = verification.ServiceProvider.GetFixturePersistence();
        // A zero return leaves no deposit offset on the fee invoice; only
        // the verified bank receipt allocates money to that obligation.
        Assert.Equal(earlyDepositReturn == 0 ? 1 : 2, await dbVerified.Set<PaymentAllocation>().CountAsync(a =>
            a.TargetSettlementContractId == contractId && a.SettlementReceivableId == charge.Charge.Id));
        var afterPayment = await Success<SettlementTransferInstructions>(await tenant.GetAsync(
            Path(contractId, $"move-out/receivables/{charge.Charge.Id}/transfer-instructions")));
        Assert.Equal("Settled", afterPayment.Availability);
        Assert.Null(afterPayment.QrImageDataUri);
        if (verifiedInitialRent) await AssertCompletedMoveOut();
        else
        {
            Assert.Equal("Active", (await Success<ContractView>(await tenant.GetAsync(Path(contractId, "")))).Status);
            if (fixture.RealSettlement)
            {
                var blocked = await Success<ContractSettlementSummary>(await w.Owner.Client.GetAsync(Path(contractId, "move-out/settlement-summary")));
                Assert.False(blocked.Resolved);
                Assert.Contains(blocked.UnresolvedItems, code => code.StartsWith("final_invoice_coverage_required:"));
            }
        }
        async Task AssertCompletedMoveOut()
        {
            var completed = await Success<ContractView>(await tenant.GetAsync(Path(contractId, "")));
            Assert.Equal("Terminated", completed.Status);
            Assert.Equal(Today, completed.ActualEndDate);
            var move = await Success<MoveOutView>(await tenant.GetAsync(Path(contractId, "move-out")));
            Assert.Equal("Completed", move.Status);
            await using var scope = fixture.Factory.Services.CreateAsyncScope();
            var db = scope.ServiceProvider.GetFixturePersistence();
            var closedRoom = await db.Set<Room>().AsNoTracking().SingleAsync(r => r.Id == completed.RoomId);
            Assert.Equal(revisedUnavailable ? RoomStatus.Unavailable : RoomStatus.Available, closedRoom.Status);
            Assert.Single(await db.Set<ContractMoveOutHistory>().AsNoTracking().Where(h =>
                h.ContractId == contractId && h.Action == "Completed").ToArrayAsync());
            if (sharedAnchor is not null)
            {
                var summary = await Success<ContractSettlementSummary>(await w.Owner.Client.GetAsync(Path(contractId, "move-out/settlement-summary")));
                Assert.True(summary.Resolved, string.Join(",", summary.UnresolvedItems));
                Assert.Equal(sharedAnchor.Value, summary.DepositContractId);
                Assert.Equal(3000000m, summary.Calculation!.DepositAllocated);
                Assert.Equal(0m, summary.Calculation.AvailableSecurityDeposit);
            }
        }
    }
    // Fault injection against the actual disposable storage, scoped to one
    // unique refund object. All financial and contract services stay real.
    private sealed class CorruptSecondRefundRead(IObjectStorage inner, string objectKey, byte[] altered) : IObjectStorage
    {
        private int reads;
        public bool Injected { get; private set; }
        public Task PutAsync(string key, Stream content, long length, string contentType, CancellationToken token) =>
            inner.PutAsync(key, content, length, contentType, token);
        public async Task CopyToAsync(string key, Stream output, CancellationToken token)
        {
            if (key == objectKey && Interlocked.Increment(ref reads) == 2)
            {
                using var content = new MemoryStream(altered);
                await inner.PutAsync(key, content, altered.Length, "image/png", token);
                Injected = true;
            }
            await inner.CopyToAsync(key, output, token);
        }
        public Task EnsureExistsAsync(string key, CancellationToken token) => inner.EnsureExistsAsync(key, token);
        public Task DeleteAsync(string key, CancellationToken token) => inner.DeleteAsync(key, token);
    }
    private static async Task SendVerifiedTestReceipt(HttpClient webhook, string secret, string account, string code, decimal amount)
    {
        var content = JsonSerializer.Serialize(new
        {
            id = Guid.NewGuid().ToString(),
            gateway = "ACB",
            transactionDate = DateTimeOffset.UtcNow.AddSeconds(-5).ToOffset(TimeSpan.FromHours(7)).ToString("yyyy-MM-dd HH:mm:ss"),
            accountNumber = account,
            subAccount = "",
            code,
            content = "Synthetic " + code,
            transferType = "in",
            transferAmount = amount,
            referenceCode = "SYN-" + Guid.NewGuid(),
            description = "Synthetic Test receipt",
            accumulated = amount
        });
        for (var attempt = 0; attempt < 2; attempt++)
        {
            var timestamp = DateTimeOffset.UtcNow.ToUnixTimeSeconds().ToString(System.Globalization.CultureInfo.InvariantCulture);
            var signature = "sha256=" + Convert.ToHexString(HMACSHA256.HashData(
                Encoding.UTF8.GetBytes(secret), Encoding.UTF8.GetBytes(timestamp + "." + content)));
            using var request = new HttpRequestMessage(HttpMethod.Post, SePayOptions.WebhookRoute)
            { Content = new StringContent(content, Encoding.UTF8, "application/json") };
            request.Headers.Add("X-SePay-Timestamp", timestamp);
            request.Headers.Add("X-SePay-Signature", signature);
            using var response = await webhook.SendAsync(request);
            Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync());
        }
    }
    private async Task ConfigureMoveOutBillingAsync(Workspace w, bool finalizeInScheduledMonth = false) =>
        _ = await Success<BillingSchedule>(await w.Owner.Client.PutAsJsonAsync("/test-probe/billing-schedules",
            new BillingScheduleWrite(w.Location, BillingRateDate.PeriodStart, BillingRentSource.RepresentativeContract,
                PartialMonthRule.FullMonth, VndRounding.AwayFromZero, 1, 0, finalizeInScheduledMonth ? 2 : 1, finalizeInScheduledMonth ? 0 : 1, 10, 1, 0)));
}
