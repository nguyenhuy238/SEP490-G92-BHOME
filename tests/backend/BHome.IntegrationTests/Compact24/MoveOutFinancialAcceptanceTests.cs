using BHome.IntegrationTests.Contracts;
using System.Net;
using System.Net.Http.Json;
using BHome.Application.Contracts;
using BHome.Application.Billing;
using BHome.Application.Finance;
using BHome.Application.Ocr;
using BHome.Application.PaymentsDebt;
using BHome.Application.PaymentsDebt.SePay;
using BHome.Application.PropertyManagement;
using BHome.Domain.Billing;
using BHome.Domain.IdentityAccess;
using BHome.Domain.PaymentsDebt;
using BHome.Domain.PropertyManagement;
using BHome.Domain.TenantContracts;
using BHome.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace BHome.IntegrationTests.Compact24
{

    // Each scenario owns its disposable PostgreSQL database and actual MinIO
    // bucket. Only the document-signing adapter is a synthetic test boundary;
    // the settlement ledger, payment allocation and refund evidence are real.
    [Trait("Category", "CompactPostgres")]
    public sealed class MoveOutFinancialAcceptanceTests
    {
        [CompactPostgresTheory]
        [InlineData(3500000, true)]
        [InlineData(2800000, false)]
        public async Task ForcedMoveOutClosesWithoutTenantConsentAndPreservesResidualBalances(int charges, bool staffInitiated)
        {
            var runtime = new PublicPhotoMinioFixture();
            try
            {
                await runtime.InitializeAsync();
                await runtime.AssertReadyAsync();
                await using var fixture = new ContractFixture(runtime.Workflow.Capture, realSettlement: true);
                await fixture.InitializeAsync();
                await new ContractLifecycleApiTests(fixture).ExerciseVerifiedMoveOutQuoteAsync(
                    charges, "Forced", 0, verifiedInitialRent: true, forced: true, staffInitiated: staffInitiated);
            }
            finally { await runtime.DisposeAsync(); }
        }

        [CompactPostgresTheory]
        [InlineData(2800000, "RefundEligible", 200000, true)]
        [InlineData(3000000, "Settled", 0, true)]
        [InlineData(3500000, "Payable", 500000, true)]
        [InlineData(3500000, "Payable", 500000, false)]
        [InlineData(655000, "Payable", 655000, true, true)]
        [InlineData(3000000, "Settled", 0, true, false, true)]
        [InlineData(3500000, "Payable", 500000, true, false, false, true)]
        public async Task AcceptedProposalRequiresActualVerifiedFinancialClosure(
            int charges, string status, int balance, bool verifiedInitialRent, bool earlyTermination = false,
            bool sharedDeposit = false, bool revisedUnavailable = false)
        {
            var runtime = new PublicPhotoMinioFixture();
            try
            {
                await runtime.InitializeAsync();
                await runtime.AssertReadyAsync();
                await using var fixture = new ContractFixture(runtime.Workflow.Capture, realSettlement: true);
                await fixture.InitializeAsync();
                await new ContractLifecycleApiTests(fixture)
                    .ExerciseVerifiedMoveOutQuoteAsync(
                        charges, status, balance, earlyTermination: earlyTermination, verifiedInitialRent: verifiedInitialRent,
                        sharedDeposit: sharedDeposit, revisedUnavailable: revisedUnavailable);
            }
            finally { await runtime.DisposeAsync(); }
        }

        [CompactPostgresTheory]
        [InlineData(1000000, "RefundEligible", 345000)]
        [InlineData(3000000, "RefundEligible", 2345000)]
        [InlineData(500000, "Payable", 155000)]
        [InlineData(655000, "Settled", 0)]
        [InlineData(0, "Payable", 655000, true)]
        [InlineData(1000000, "RefundEligible", 345000, true)]
        [InlineData(3000000, "RefundEligible", 2345000, true)]
        public async Task EarlyTerminationOwnerReturnUsesOnlyReleasedDepositForFeesAndVerifiedRefund(int returned, string status, int balance, bool depositReturnAtApproval = false)
        {
            var runtime = new PublicPhotoMinioFixture();
            try
            {
                await runtime.InitializeAsync();
                await runtime.AssertReadyAsync();
                await using var fixture = new ContractFixture(runtime.Workflow.Capture, realSettlement: true);
                await fixture.InitializeAsync();
                await new ContractLifecycleApiTests(fixture).ExerciseVerifiedMoveOutQuoteAsync(
                    655000, status, balance, earlyTermination: true, verifiedInitialRent: true, earlyDepositReturn: returned,
                    depositReturnAtApproval: depositReturnAtApproval);
            }
            finally { await runtime.DisposeAsync(); }
        }

        [CompactPostgresFact]
        public async Task VerifiedMoveOutRecoversAfterBusinessClockResetWithoutAnotherPayment()
        {
            var runtime = new PublicPhotoMinioFixture();
            try
            {
                await runtime.InitializeAsync();
                await runtime.AssertReadyAsync();
                await using var fixture = new ContractFixture(runtime.Workflow.Capture, realSettlement: true);
                await fixture.InitializeAsync();
                await new ContractLifecycleApiTests(fixture).ExerciseVerifiedMoveOutQuoteAsync(
                    655000, "Payable", 655000, earlyTermination: true, verifiedInitialRent: true, recoverAfterClockReset: true);
            }
            finally { await runtime.DisposeAsync(); }
        }

        [CompactPostgresTheory]
        [InlineData(false, false)]
        [InlineData(true, false)]
        [InlineData(true, true)]
        public async Task ThreeTenantsShareOnlyOneDepositAcrossRenewalAndPartialPayment(bool renew, bool historicalMissingAccount)
        {
            var runtime = new PublicPhotoMinioFixture();
            try
            {
                await runtime.InitializeAsync();
                await runtime.AssertReadyAsync();
                await using var fixture = new ContractFixture(runtime.Workflow.Capture, realSettlement: true);
                await fixture.InitializeAsync();
                await new ContractLifecycleApiTests(fixture).ExerciseThreeTenantDepositAsync(renew, historicalMissingAccount);
            }
            finally { await runtime.DisposeAsync(); }
        }

        [CompactPostgresFact]
        public async Task AnniversaryRoomKeepsOriginalPaidRentAcrossCalendarBoundaryAndRenewalsUntilSettlement()
        {
            var runtime = new PublicPhotoMinioFixture();
            try
            {
                await runtime.InitializeAsync();
                await runtime.AssertReadyAsync();
                await using var fixture = new ContractFixture(runtime.Workflow.Capture, realSettlement: true);
                await fixture.InitializeAsync();
                await new ContractLifecycleApiTests(fixture).ExerciseThreeTenantDepositAsync(
                    renew: true, historicalMissingAccount: false, anniversary: true);
            }
            finally { await runtime.DisposeAsync(); }
        }
    }
}

namespace BHome.IntegrationTests.Contracts
{
    public sealed partial class ContractLifecycleApiTests
    {
        // A real Test-mode initial transfer is issued once; every later occupant
        // and renewal must retain the original deposit and reject early closure.
        internal async Task ExerciseThreeTenantDepositAsync(bool renew, bool historicalMissingAccount, bool anniversary = false)
        {
            BeginNoticePeriod();
            Assert.True(await UsesCompact24());
            // The V2 checkout crosses a calendar boundary without reaching the
            // next anniversary. Legacy scenarios retain their original dates.
            AdvanceTo(new DateOnly(Today.Year, Today.Month, anniversary ? 20 : 2));
            var start = Today;
            var w = await Setup();
            await ConfigureProperty(w);
            await ConfigureMoveOutBillingAsync(w);
            var meters = await InstallHandoverMeters(w);
            const string account = "123456789012";
            const string secret = "SYNTHETIC-THREE-TENANT-WEBHOOK-KEY-12345678";
            await using (var scope = fixture.Factory.Services.CreateAsyncScope())
            {
                var db = scope.ServiceProvider.GetFixturePersistence();
                var room = await db.Set<Room>().SingleAsync(r => r.Id == w.Room);
                room.Capacity = 3;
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
            using var webhook = sepayHost.CreateClient();
            var occupants = new List<(Workspace Workspace, Guid ContractId, DateOnly End)>();
            var anniversaryContracts = new List<Guid>();
            async Task AssertAnniversaryAsync(Guid id, Guid anchor)
            {
                await using var scope = fixture.Factory.Services.CreateAsyncScope();
                var db = scope.ServiceProvider.GetFixturePersistence();
                var persisted = await db.Set<Contract>().SingleAsync(c => c.Id == id);
                Assert.Equal(new RentCycle(2, start, anchor), ContractChargeSnapshot.RentCycleOf(persisted));
                Assert.Equal("Test", ContractPaymentModes.Of(persisted));
            }
            async Task AssertSingleInitialReceiptAsync(Guid anchor)
            {
                await using var scope = fixture.Factory.Services.CreateAsyncScope();
                var ledger = scope.ServiceProvider.GetRequiredService<IMainInitialPaymentLedger>();
                Assert.Equal((3000000m, 3000000m), await ledger.VerifiedAmountsAsync(anchor, default));
                foreach (var id in anniversaryContracts.Where(id => id != anchor))
                    Assert.Equal((0m, 0m), await ledger.VerifiedAmountsAsync(id, default));
            }
            var finalDate = start.AddDays(18);
            // Renew while the verified source is still active; an ended source must not authorize new documents.
            var ends = new[] { start.AddDays(renew ? 16 : 6), start.AddDays(renew ? 17 : 10), renew ? start.AddDays(12) : finalDate };
            for (var index = 0; index < 3; index++)
            {
                AdvanceTo(start.AddDays(index));
                var member = w;
                if (index > 0)
                {
                    var actor = await User(Roles.Tenant);
                    var resident = new Resident
                    {
                        RoomId = w.Room,
                        OwnerUserId = w.Owner.Id,
                        DisplayLabel = $"Synthetic occupant {index + 1}",
                        VerificationStatus = IdentityVerificationStatus.Verified
                    };
                    await using var scope = fixture.Factory.Services.CreateAsyncScope();
                    var db = scope.ServiceProvider.GetFixturePersistence();
                    db.Add(resident);
                    await db.SaveChangesAsync();
                    member = w with { Tenant = actor, Resident = resident.Id };
                }
                var draftInput = Input(member) with { StartDate = Today, EndDate = ends[index] };
                using var configuredStaff = sepayHost.CreateClient();
                configuredStaff.DefaultRequestHeaders.Authorization = member.Staff.Client.DefaultRequestHeaders.Authorization;
                var draftActor = anniversary ? new Actor(configuredStaff, member.Staff.Id) : member.Staff;
                var id = (await Success<ContractId>(await Post(draftActor, "/api/v1/contracts", draftInput))).Id;
                if (anniversary)
                {
                    // Freeze the actual configured Test mode and V2 cycle through
                    // the normal creation endpoint; no fixture rewrites the document.
                    await AssertAnniversaryAsync(id, index == 0 ? id : occupants[0].ContractId);
                    Assert.True((await Success<ContractView>(await member.Owner.Client.GetAsync(Path(id)))).InitialPaymentRequired);
                    anniversaryContracts.Add(id);
                }
                else
                {
                    await RestoreHistoricalDraftAsync(id, Input(member).Terms);
                    await using var scope = fixture.Factory.Services.CreateAsyncScope();
                    var db = scope.ServiceProvider.GetFixturePersistence();
                    var draft = await db.Set<Contract>().SingleAsync(c => c.Id == id);
                    draft.PaymentMode = "Test";
                    draft.InitialPaymentRequired = true;
                    await RefreshUnsignedFinancialFixture(scope.ServiceProvider, draft);
                    await db.SaveChangesAsync();
                }
                await Signed(member, id);
                using var tenant = sepayHost.CreateClient();
                tenant.DefaultRequestHeaders.Authorization = member.Tenant.Client.DefaultRequestHeaders.Authorization;
                var order = await Success<MainInitialPaymentView>(await tenant.PostAsync(Path(id, "initial-payment/transfer-instructions"), null));
                if (index == 0)
                {
                    Assert.Equal(6000000m, order.OutstandingAmount);
                    Assert.False(order.Paid);
                    await SendVerifiedTestReceipt(webhook, secret, account, order.TransferReference!, order.OutstandingAmount);
                    var paid = await Success<MainInitialPaymentView>(await tenant.GetAsync(Path(id, "initial-payment")));
                    Assert.True(paid.Paid);
                    Assert.Equal(3000000m, paid.VerifiedDeposit);
                    Assert.Equal(3000000m, paid.VerifiedRentAndFees);
                    if (anniversary)
                    {
                        var advance = Assert.IsType<AdvanceRentSummary>(paid.AdvanceRent);
                        Assert.Equal(2, advance.RentPeriodVersion);
                        Assert.Equal(1, advance.PaidPeriods);
                        var period = Assert.Single(advance.Periods);
                        Assert.Equal(start, period.StartDate);
                        Assert.Equal(ends[0], period.EndDate);
                        Assert.Equal(3000000m, period.Amount);
                        Assert.Equal("INITIAL", period.Status);
                    }
                }
                else
                {
                    Assert.True(order.Paid);
                    Assert.Equal(0m, order.OutstandingAmount);
                    Assert.Null(order.QrImageDataUri);
                    await using var scope = fixture.Factory.Services.CreateAsyncScope();
                    var ledger = scope.ServiceProvider.GetRequiredService<IMainInitialPaymentLedger>();
                    var source = await ledger.ReadAsync(id, default);
                    // Allow a pointer to either already active member, but every
                    // source chain must resolve to the one verified original.
                    var visited = new HashSet<Guid> { id };
                    while (source?.SharedDepositContractId is { } parent)
                    {
                        Assert.True(visited.Add(parent));
                        if (parent == occupants[0].ContractId) break;
                        source = await ledger.ReadAsync(parent, default);
                    }
                    Assert.Contains(occupants[0].ContractId, visited);
                    if (anniversary)
                    {
                        Assert.Equal(0m, order.OutstandingRentAndFees);
                        var advance = Assert.IsType<AdvanceRentSummary>(order.AdvanceRent);
                        Assert.Equal(2, advance.RentPeriodVersion);
                        Assert.Equal(0, advance.PaidPeriods);
                        var period = Assert.Single(advance.Periods);
                        Assert.Equal(start, period.StartDate);
                        Assert.Equal("SHARED", period.Status);
                    }
                }
                await Success<ContractView>(await Post(member.Owner, Path(id, "activate")));
                if (index == 0)
                {
                    var initialTasks = (await Success<MeterTaskSummary[]>(await member.Staff.Client.GetAsync("/api/v1/capture/meter-tasks")))
                        .Where(task => task.ContractId == id).ToArray();
                    Assert.Equal(2, initialTasks.Length);
                    foreach (var task in initialTasks)
                        Assert.Null((await ConfirmInitialTask(member, task.Id, 100)).Consumption);
                }
                occupants.Add((member, id, ends[index]));
            }
            var anchor = occupants[0].ContractId;
            var last = occupants[2].Workspace;
            var lastId = occupants[2].ContractId;
            if (anniversary)
            {
                // Calendar usage must still be finalized for the completed
                // month, even though the first anniversary rent is paid.
                var calendar = new DateOnly(start.Year, start.Month, 1);
                AdvanceTo(calendar.AddMonths(1).AddDays(-1));
                foreach (var meter in meters)
                {
                    var periodic = await Success<IdResult>(await Post(w.Owner, "/api/v1/capture/meter-tasks",
                        new MeterTaskInput(meter.Id, ReadingPurpose.Periodic, Today, calendar)));
                    Assert.Equal(1m, (await ConfirmInitialTask(w, periodic.Id, 101)).Consumption);
                }
                AdvanceTo(calendar.AddMonths(1));
                using var ownerClient = sepayHost.CreateClient();
                ownerClient.DefaultRequestHeaders.Authorization = w.Owner.Client.DefaultRequestHeaders.Authorization;
                var owner = new Actor(ownerClient, w.Owner.Id);
                var invoice = await Success<InvoiceView>(await Post(owner, "/api/v1/invoices/drafts",
                    new DraftInvoiceInput(w.Room, calendar, anchor)));
                Assert.Empty(invoice.MissingInputs);
                Assert.DoesNotContain(invoice.Lines, line => line.ChargeCode == "RENT");
                var finalized = await Success<InvoiceView>(await Post(owner, $"/api/v1/invoices/{invoice.Id}/finalize",
                    new InvoiceFinalizeInput(invoice.Version)));
                Assert.Equal("Final", finalized.Status);
                Assert.DoesNotContain(finalized.Lines, line => line.ChargeCode == "RENT");
                Assert.True(finalized.Total > 0);
                using var invoiceTenant = sepayHost.CreateClient();
                invoiceTenant.DefaultRequestHeaders.Authorization = last.Tenant.Client.DefaultRequestHeaders.Authorization;
                var instructions = await Success<TransferInstructions>(await invoiceTenant.GetAsync(
                    $"/api/v1/invoices/{invoice.Id}/transfer-instructions"));
                Assert.Equal(finalized.Total, instructions.OutstandingAmount);
                await SendVerifiedTestReceipt(webhook, secret, account, instructions.TransferReference!, instructions.OutstandingAmount);
                Assert.Equal(0m, (await Success<InvoicePaymentView>(await invoiceTenant.GetAsync(
                    $"/api/v1/invoices/{invoice.Id}/payment"))).OutstandingAmount);
            }
            if (renew)
            {
                var firstRenewalEnd = start.AddDays(15);
                foreach (var end in new[] { firstRenewalEnd, finalDate })
                {
                    var previousId = lastId;
                    var previousEnd = (await Success<ContractView>(await last.Tenant.Client.GetAsync(Path(previousId)))).EndDate;
                    lastId = (await Success<ContractId>(await Post(last.Owner, Path(previousId, "renewals"),
                        new RenewalInput(end, 3000000, "Synthetic renewal at same monthly rent")))).Id;
                    await Signed(last, lastId);
                    Assert.Equal(HttpStatusCode.Conflict, (await Post(last.Owner, Path(lastId, "activate"))).StatusCode);
                    AdvanceTo(previousEnd.AddDays(1));
                    await Success<ContractView>(await Post(last.Owner, Path(lastId, "activate")));
                    Assert.Equal("Superseded", (await Success<ContractView>(await last.Tenant.Client.GetAsync(Path(previousId)))).Status);
                    if (anniversary)
                    {
                        anniversaryContracts.Add(lastId);
                        await AssertAnniversaryAsync(lastId, anchor);
                    }
                }
                Assert.Equal(3, (await Success<ContractVersionView[]>(await last.Tenant.Client.GetAsync(Path(lastId, "versions")))).Length);
            }
            foreach (var departing in occupants.Take(2))
            {
                AdvanceTo(departing.End);
                var moved = await Success<MoveOutView>(await Post(departing.Workspace.Owner, Path(departing.ContractId, "expiry-move-out"),
                    new TerminationInput(Today, "Synthetic individual expiry")));
                Assert.Equal("Completed", moved.Status);
                var deferred = await Success<ContractSettlementSummary>(await w.Owner.Client.GetAsync(Path(departing.ContractId, "move-out/settlement-summary")));
                Assert.Equal(0m, deferred.Calculation!.AvailableSecurityDeposit);
                Assert.Equal(0m, deferred.Calculation.DepositRefunded);
                Assert.Equal(RoomStatus.Occupied, (await Success<RoomDto>(await w.Owner.Client.GetAsync($"/api/v1/rooms/{w.Room}"))).Status);
                Assert.Equal("Active", (await Success<ContractView>(await last.Tenant.Client.GetAsync(Path(lastId)))).Status);
            }
            AdvanceTo(finalDate);
            if (anniversary)
            {
                Assert.NotEqual(start.Month, Today.Month);
                Assert.True(Today < start.AddMonths(1));
                await AssertSingleInitialReceiptAsync(anchor);
                await using var scope = fixture.Factory.Services.CreateAsyncScope();
                var details = Assert.IsAssignableFrom<IContractSettlementDetails>(
                    scope.ServiceProvider.GetRequiredService<IContractSettlementLedger>());
                Assert.True(await details.VerifiedInitialRentCoveredAsync(lastId, start, 3000000m, default));
                Assert.False(await details.VerifiedInitialRentCoveredAsync(lastId, start.AddMonths(1), 3000000m, default));
            }
            var ready = await Success<ContractSettlementSummary>(await last.Owner.Client.GetAsync(Path(lastId, "move-out/settlement-summary")));
            Assert.Equal(anchor, ready.DepositContractId);
            Assert.Equal(3000000m, ready.VerifiedSecurityDeposit);
            Assert.Equal(3000000m, ready.Calculation!.AvailableSecurityDeposit);
            Assert.Equal(HttpStatusCode.NotFound, (await occupants[0].Workspace.Tenant.Client.GetAsync(Path(lastId, "move-out/settlement-summary"))).StatusCode);
            await Success<MoveOutView>(await Post(last.Owner, Path(lastId, "expiry-move-out"), new TerminationInput(Today, "Synthetic last occupant expiry")));
            await StartMoveOutTaskForInspection(last, lastId);
            async Task<Guid> FinalReadingForMeter(UtilityType type)
            {
                var meter = Assert.Single(meters, item => item.UtilityType == type);
                var task = await Success<IdResult>(await last.Owner.Client.PostAsJsonAsync("/api/v1/capture/meter-tasks",
                    new MeterTaskInput(meter.Id, ReadingPurpose.Final, Today, null, lastId)));
                var reading = await ConfirmInitialTask(last, task.Id, anniversary ? 121 : 120);
                Assert.Equal(20m, reading.Consumption);
                return reading.Id;
            }
            var electricity = await FinalReadingForMeter(UtilityType.Electricity);
            var water = await FinalReadingForMeter(UtilityType.Water);
            var proof = await MoveOutPhoto(last.Staff, lastId);
            var checks = await PassedMoveOutRoomChecks(last.Staff, lastId, "cleanliness");
            var preparation = await Success<InspectionPreparation>(await last.Staff.Client.GetAsync(Path(lastId, "move-out/inspection-preparation")));
            var inspection = new InspectionInput(electricity, water, "Synthetic final condition", [proof], [],
                "Synthetic room final", "Synthetic returned keys", InventoryToken: preparation.Inventory?.StateToken,
                RoomChecks: checks, AccessItems: [new HandoverAccessItem("RoomKey", 0, "")],
                KeyEvidenceIds: [await MoveOutPhoto(last.Staff, lastId)]);
            await Success<MoveOutView>(await Post(last.Staff, Path(lastId, "move-out/inspection"), inspection));
            var proposalPath = Path(lastId, "move-out/receivables/proposal");
            var preview = await Success<MoveOutChargeProposalPreview>(await last.Owner.Client.GetAsync(proposalPath));
            Assert.Equal(3000000m, preview.AvailableDeposit);
            var automatic = Assert.IsType<MoveOutAutomaticCharge[]>(preview.AutomaticCharges);
            Assert.All(automatic, row => Assert.Empty(row.MissingInputs));
            if (anniversary)
                Assert.DoesNotContain(automatic, row => row.Code == "RENT");
            var fee = (historicalMissingAccount ? 2800000m : 3500000m) - automatic.Sum(row => row.Amount!.Value);
            var proposal = await Success<MoveOutChargeProposal>(await Post(last.Owner, proposalPath,
                new MoveOutChargeProposalInput(preview.Reference, preview.InspectionId, preview.InspectionVersion,
                    [new MoveOutProposedCharge("RoomCheck", null, "cleanliness", null, fee, "Synthetic damage")])));
            var responseInput = new MoveOutChargeProposalFeedbackInput(proposal.Id, proposal.SourceReference, true);
            Assert.Equal(HttpStatusCode.NotFound, (await Post(occupants[0].Workspace.Tenant, proposalPath + "/tenant-feedback", responseInput)).StatusCode);
            var accepted = await Success<MoveOutChargeProposalFeedback>(await Post(last.Tenant, proposalPath + "/tenant-feedback", responseInput));
            if (historicalMissingAccount)
            {
                Assert.Equal("RefundEligible", accepted.Settlement!.Status);
                Assert.Equal(200000m, accepted.Settlement.RefundAmount);
                const string petitions = "/api/v1/tenant/refund-requests";
                var request = new TenantRefundPetitionInput(200000m, "Synthetic historical refund", null,
                    lastId, proposal.Id, "Synthetic bank", "000123456", "Synthetic recipient");
                var petition = await Success<TenantRefundPetitionView>(await Post(last.Tenant, petitions, request));
                var decisionPath = $"/api/v1/owner/tenant-refund-requests/{petition.Id}/decision";
                var approved = await Success<TenantRefundPetitionView>(await Post(last.Owner, decisionPath,
                    new TenantRefundPetitionDecision(petition.Version, true, "Synthetic approved refund", true)));
                var refundPath = Path(lastId, "deposit-refunds");
                var before = await Success<RefundSource>(await last.Owner.Client.GetAsync(refundPath));
                Assert.NotNull(before.MoveOutPetition);
                Assert.Equal("000123456", before.MoveOutPetition.RecipientAccountNumber);
                // Model a legacy writer appending a state without the newer fields.
                // Preserve every previous history entry and the actual approval.
                // This disposable synthetic fixture is not a production migration.
                await using (var scope = fixture.Factory.Services.CreateAsyncScope())
                {
                    var db = scope.ServiceProvider.GetFixturePersistence();
                    Assert.Equal(1, await db.Database.ExecuteSqlInterpolatedAsync($"""
                    UPDATE refund_requests SET history=history || (SELECT jsonb_build_array(
                        jsonb_set(h, ARRAY['state'], (h->'state') - 'recipientBankName' - 'recipientAccountNumber' - 'recipientAccountHolder'))
                        FROM jsonb_array_elements(history) WITH ORDINALITY e(h,n)
                        WHERE h->>'recordType'='TenantRefundPetitionV1' ORDER BY n DESC LIMIT 1)
                    WHERE id={petition.Id} AND status='APPROVED' AND source_deposit_contract_id IS NULL
                    """));
                }
                var legacy = await Success<RefundSource>(await last.Owner.Client.GetAsync(refundPath));
                Assert.Contains("move_out_refund_petition_approval_required", legacy.Blockers!);
                Assert.Null(legacy.MoveOutPetition);
                Assert.Equal(0m, legacy.RefundedAmount);
                var ownerList = await Success<PagedResult<TenantRefundPetitionView>>(await last.Owner.Client.GetAsync(
                    "/api/v1/owner/tenant-refund-requests?page=1&pageSize=20"));
                var historical = Assert.Single(ownerList.Items, row => row.Id == petition.Id);
                Assert.Equal("APPROVED", historical.Status);
                Assert.Null(historical.RecipientBankName);
                Assert.Null(historical.RecipientAccountNumber);
                Assert.Null(historical.RecipientAccountHolder);
                Assert.Null(historical.ClassifiedRefundId);
                var payout = new DepositRefundInput(new(last.Resident, 200000m, "Synthetic blocked payout", true),
                    legacy.FinancialReference!, true, false, DeductionsConfirmed: true);
                Assert.Equal(HttpStatusCode.Conflict, (await Post(last.Owner, refundPath, payout)).StatusCode);
                Assert.Equal(HttpStatusCode.Conflict, (await Post(last.Owner, decisionPath,
                    new TenantRefundPetitionDecision(approved.Version, false, "Synthetic re-decision", true))).StatusCode);
                Assert.Equal(HttpStatusCode.Conflict, (await Post(last.Tenant, petitions, request)).StatusCode);
                Assert.Equal(HttpStatusCode.Conflict, (await Post(last.Owner, Path(lastId, "move-out/complete"),
                    new CompletionInput(Today, "Available"))).StatusCode);
                var pending = await Success<ContractSettlementSummary>(await last.Owner.Client.GetAsync(Path(lastId, "move-out/settlement-summary")));
                Assert.False(pending.Resolved);
                Assert.Equal(0m, pending.Calculation!.DepositRefunded);
                Assert.Equal(0m, pending.Calculation.DepositReserved);
                Assert.Equal("Active", (await Success<ContractView>(await last.Tenant.Client.GetAsync(Path(lastId)))).Status);
                Assert.Equal(RoomStatus.Occupied, (await Success<RoomDto>(await w.Owner.Client.GetAsync($"/api/v1/rooms/{w.Room}"))).Status);
                return;
            }
            Assert.Equal("Payable", accepted.Settlement!.Status);
            Assert.Equal(500000m, accepted.Settlement.PayableAmount);
            var receivableId = accepted.Settlement.PayableReceivableId!.Value;
            using var lastTenant = sepayHost.CreateClient();
            lastTenant.DefaultRequestHeaders.Authorization = last.Tenant.Client.DefaultRequestHeaders.Authorization;
            var qrPath = Path(lastId, $"move-out/receivables/{receivableId}/transfer-instructions");
            var qr = await Success<SettlementTransferInstructions>(await lastTenant.GetAsync(qrPath));
            Assert.Equal(500000m, qr.OutstandingAmount);
            Assert.Equal(HttpStatusCode.NotFound, (await occupants[1].Workspace.Tenant.Client.GetAsync(qrPath)).StatusCode);
            Assert.Equal("Active", (await Success<ContractView>(await lastTenant.GetAsync(Path(lastId)))).Status);
            Assert.Equal(HttpStatusCode.Conflict, (await Post(last.Owner, Path(lastId, "move-out/complete"), new CompletionInput(Today, "Available"))).StatusCode);
            if (!renew)
            {
                // The authenticated underpayment needs Owner review before the
                // remaining balance can be settled by an exact provider payment.
                await SendVerifiedTestReceipt(webhook, secret, account, qr.TransferReference!, 200000m);
                Assert.Equal(500000m, (await Success<SettlementTransferInstructions>(await lastTenant.GetAsync(qrPath))).OutstandingAmount);
                var transfers = await Success<PagedResult<TransferView>>(await last.Owner.Client.GetAsync("/api/v1/payment-transactions?page=1&pageSize=100"));
                var partial = Assert.Single(transfers.Items, row => row.Amount == 200000m && row.TransferDescription.Contains(qr.TransferReference));
                Assert.Equal("PendingReview", partial.Status);
                Assert.Equal("payment_amount_requires_review", partial.Reason);
                Assert.Equal(0m, partial.AllocatedAmount);
                var pending = await Success<ContractSettlementSummary>(await last.Owner.Client.GetAsync(Path(lastId, "move-out/settlement-summary")));
                Assert.False(pending.Resolved);
                Assert.Contains("settlement_receivable_outstanding", pending.UnresolvedItems);
                Assert.Equal("Active", (await Success<ContractView>(await lastTenant.GetAsync(Path(lastId)))).Status);
                Assert.Equal(RoomStatus.Occupied, (await Success<RoomDto>(await w.Owner.Client.GetAsync($"/api/v1/rooms/{w.Room}"))).Status);
                var route = Path(lastId, $"move-out/receivables/{receivableId}/bank-allocations");
                var receivables = await Success<SettlementReceivablesView>(await last.Owner.Client.GetAsync(Path(lastId, "move-out/receivables")));
                var input = new SettlementBankAllocationInput(receivables.Reference, partial.Id, last.Tenant.Id, true);
                Assert.Equal(HttpStatusCode.Forbidden, (await Post(last.Tenant, route, input)).StatusCode);
                Assert.Equal(HttpStatusCode.BadRequest, (await Post(last.Owner, route, input with { PaidByUserId = occupants[0].Workspace.Tenant.Id })).StatusCode);
                Assert.Equal(HttpStatusCode.Conflict, (await Post(last.Owner, route, input with { ExpectedReference = "STALE" })).StatusCode);
                var key = Guid.NewGuid();
                var allocation = await Success<SettlementBankAllocationResult>(await Post(last.Owner, route, input, key));
                Assert.Equal("Allocated", allocation.Status);
                Assert.Equal("verified_partial_settlement_payment", allocation.Reason);
                Assert.Equal(200000m, allocation.AllocatedAmount);
                Assert.Equal(0m, allocation.UnallocatedAmount);
                var replay = await Success<SettlementBankAllocationResult>(await Post(last.Owner, route, input, key));
                Assert.Equal(allocation.Id, replay.Id);
                Assert.Equal(HttpStatusCode.Conflict, (await Post(last.Owner, route, input with { ExpectedReference = "OTHER" }, key)).StatusCode);
                var remaining = await Success<SettlementTransferInstructions>(await lastTenant.GetAsync(qrPath));
                Assert.Equal(300000m, remaining.OutstandingAmount);
                Assert.Equal(qr.TransferReference, remaining.TransferReference);
                Assert.Equal(HttpStatusCode.Conflict, (await Post(last.Owner, Path(lastId, "move-out/complete"), new CompletionInput(Today, "Available"))).StatusCode);
                await SendVerifiedTestReceipt(webhook, secret, account, remaining.TransferReference!, 300000m);
            }
            else await SendVerifiedTestReceipt(webhook, secret, account, qr.TransferReference!, 500000m);
            var closed = await Success<ContractSettlementSummary>(await last.Owner.Client.GetAsync(Path(lastId, "move-out/settlement-summary")));
            Assert.True(closed.Resolved, string.Join(",", closed.UnresolvedItems));
            Assert.Equal(anchor, closed.DepositContractId);
            Assert.Equal(3000000m, closed.Calculation!.DepositAllocated);
            Assert.Equal(0m, closed.Calculation.AvailableSecurityDeposit);
            Assert.Equal(0m, (await Success<SettlementTransferInstructions>(await lastTenant.GetAsync(qrPath))).OutstandingAmount);
            Assert.Equal("Terminated", (await Success<ContractView>(await lastTenant.GetAsync(Path(lastId)))).Status);
            Assert.Equal(RoomStatus.Available, (await Success<RoomDto>(await w.Owner.Client.GetAsync($"/api/v1/rooms/{w.Room}"))).Status);
            if (anniversary)
            {
                var persisted = await Success<SettlementReceivablesView>(await last.Owner.Client.GetAsync(Path(lastId, "move-out/receivables")));
                var lines = persisted.Receivables.SelectMany(row => row.Charge.ChargeLines()).ToArray();
                Assert.NotEmpty(lines);
                Assert.DoesNotContain(lines, row => row.FixedCharge?.ChargeCode == "RENT");
                await AssertSingleInitialReceiptAsync(anchor);
            }
        }
    }
}
