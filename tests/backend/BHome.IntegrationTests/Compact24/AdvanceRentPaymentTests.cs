using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using BHome.Application.Billing;
using BHome.Application.Contracts;
using BHome.Application.Finance;
using BHome.Application.PaymentsDebt;
using BHome.Domain.PaymentsDebt;
using BHome.Domain.Billing;
using BHome.Domain.PropertyManagement;
using BHome.Domain.TenantContracts;
using BHome.Infrastructure.Persistence;
using BHome.Infrastructure.Persistence.Compact24;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace BHome.IntegrationTests.Compact24;

public sealed partial class SePayIntegrationTests
{
    private async Task<Contract> AdvanceContract(Scenario scenario, int periods = 4, Guid? roomId = null, int tenantIndex = 0)
    {
        await using var scope = scenario.Host.Services.CreateAsyncScope();
        var archive = scope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
        var today = DateOnly.FromDateTime(DateTime.UtcNow.AddHours(7));
        var room = roomId is { } existingRoom
            ? await archive.Set<Room>().SingleAsync(r => r.Id == existingRoom)
            : new Room { LocationId = scenario.Location, RoomNumber = "PA1-" + Guid.NewGuid().ToString("N")[..8], Capacity = 4, Status = RoomStatus.Available };
        var resident = new Resident
        {
            RoomId = room.Id,
            OwnerUserId = scenario.Owner,
            TenantUserId = scenario.Tenants[tenantIndex],
            DisplayLabel = "SYNTHETIC PA1 TENANT",
            ContactEmail = $"pa1-{Guid.NewGuid():N}@example.invalid",
            VerificationStatus = IdentityVerificationStatus.Verified
        };
        var contract = new Contract
        {
            RoomId = room.Id,
            OwnerSignerId = scenario.Owner,
            TenantUserId = scenario.Tenants[tenantIndex],
            RepresentativeResidentId = resident.Id,
            StartDate = today,
            EndDate = today.AddMonths(6),
            RentAmount = 3000000,
            RequiredDeposit = 100000,
            Terms = "SYNTHETIC PA1 TERMS",
            SigningMode = ContractSigningModes.Internal,
            Status = ContractStatus.Draft,
            InitialPaymentRequired = true,
            IsDevelopmentDemo = true,
            PaymentMode = "Test",
            Residents = [new ContractResident { ResidentId = resident.Id, Role = ResidentType.Representative, ResidenceFrom = today }]
        };
        if (roomId is null) archive.Add(room);
        archive.AddRange(resident, contract);
        await archive.SaveChangesAsync();
        var runtime = scope.ServiceProvider.GetRequiredService<BHomePersistenceContext>();
        var advance = scope.ServiceProvider.GetRequiredService<IAdvanceRentPayments>();
        await using (var transaction = await runtime.Database.BeginTransactionAsync())
        {
            await advance.RegisterAsync(contract, periods, default);
            contract.SnapshotHashOrEmpty = ContractDocumentSnapshot.Hash(new ContractDocument(contract.Id,
                contract.RoomId, contract.OwnerSignerId, Guid.Empty, contract.RepresentativeResidentId,
                [resident.Id], contract.StartDate, contract.EndDate, contract.RentAmount, contract.RequiredDeposit,
                null, 0, contract.Terms, "")
            { IsInternalResidentAcceptance = true });
            await advance.BindSnapshotAsync(contract, default);
            await transaction.CommitAsync();
        }
        contract.InternalAcceptance = JsonSerializer.Serialize(new InternalAcceptanceEvidence(Guid.NewGuid(), resident.Id,
            contract.SnapshotHashOrEmpty, "synthetic-source", "synthetic-stroke", "synthetic-tenant.pdf", "synthetic-tenant-hash",
            DateTimeOffset.UtcNow, scenario.Owner, DateTimeOffset.UtcNow, "synthetic-final.pdf", "synthetic-final-hash"));
        contract.Status = ContractStatus.PendingActivation;
        await archive.SaveChangesAsync();
        return contract;
    }

    [CompactPostgresTheory]
    [InlineData(3100000, 1, 0)]
    [InlineData(6100000, 2, 3000000)]
    [InlineData(9100000, 3, 6000000)]
    [InlineData(12100000, 4, 9000000)]
    [InlineData(13100000, 4, 9000000)]
    public async Task AdvanceRentClosesCheckoutAfterMandatoryAndWholeOptionalPeriodsWithoutChangingActivation(
        decimal received, int paidPeriods, decimal unused)
    {
        await using var scenario = await Create();
        var contract = await AdvanceContract(scenario);
        using var owner = await scenario.Client(scenario.Owner);
        using var tenant = await scenario.Client(scenario.Tenants[0]);
        using var unrelated = await scenario.Client(scenario.Tenants[1]);
        var route = $"/api/v1/contracts/{contract.Id}/initial-payment";
        Assert.Equal(HttpStatusCode.NotFound, (await unrelated.GetAsync(route)).StatusCode);
        var response = await owner.PostAsync(route + "/transfer-instructions", null);
        Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync());
        var quote = (await response.Content.ReadFromJsonAsync<MainInitialPaymentView>())!;
        Assert.Equal(12100000m, quote.OutstandingAmount);
        Assert.NotNull(quote.TransferReference);
        var eventId = Guid.NewGuid().ToString();
        var reference = "SYN-PA1-" + Guid.NewGuid().ToString("N");
        foreach (var callback in await Task.WhenAll(
            scenario.Send(received, reference, quote.TransferReference, eventId: eventId),
            scenario.Send(received, reference, quote.TransferReference, eventId: eventId)))
            Assert.True(callback.IsSuccessStatusCode, await callback.Content.ReadAsStringAsync());
        await using var scope = scenario.Host.Services.CreateAsyncScope();
        var advance = scope.ServiceProvider.GetRequiredService<IAdvanceRentPayments>();
        var summary = (await advance.ReadAsync(contract.Id, true, default))!;
        Assert.Equal(4, summary.RequestedPeriods);
        Assert.Equal(paidPeriods, summary.PaidPeriods);
        Assert.Equal(unused, summary.UnusedAmount);
        Assert.NotNull(summary.SourcePaymentId);
        Assert.Null((await advance.ReadAsync(contract.Id, false, default))!.SourcePaymentId);
        Assert.Equal(0, await advance.OptionalOutstandingAsync(contract.Id, default));
        Assert.True(await scope.ServiceProvider.GetRequiredService<IMainInitialPaymentLedger>().SatisfiedAsync(contract.Id, default));
        var settled = (await tenant.GetFromJsonAsync<MainInitialPaymentView>(route))!;
        Assert.True(settled.Paid);
        Assert.Equal(0, settled.OutstandingAmount);
        Assert.Null(settled.QrImageDataUri);
        Assert.Null(settled.TransferReference);
        var db = scope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
        Assert.Equal(ContractStatus.PendingActivation, (await db.Set<Contract>().SingleAsync(c => c.Id == contract.Id)).Status);
        var allocations = await db.Set<PaymentAllocation>().Where(a => a.TransferId == summary.SourcePaymentId).ToArrayAsync();
        Assert.Equal(100000m, Assert.Single(allocations, a => a.TargetDepositContractId == contract.Id).Amount);
        Assert.Equal(3000000m * paidPeriods, Assert.Single(allocations, a => a.TargetInitialContractId == contract.Id).Amount);
        Assert.True(allocations.Sum(a => a.Amount) <= received);
        // SePay scopes its stored bank reference by receiving-account identity.
        // The room QR remains the stable reference shared by both callback copies.
        Assert.Equal(1, await db.Set<Payment>().CountAsync(p => p.TransferDescription.Contains(quote.TransferReference!)));
        // A different late bank transaction cannot reopen the signed plan or buy more periods.
        (await scenario.Send(3000000, code: quote.TransferReference)).EnsureSuccessStatusCode();
        var afterLate = (await advance.ReadAsync(contract.Id, true, default))!;
        Assert.Equal(summary.PaidPeriods, afterLate.PaidPeriods);
        Assert.Equal(summary.UnusedAmount, afterLate.UnusedAmount);
        Assert.Equal(summary.SourcePaymentId, afterLate.SourcePaymentId);
    }

    [CompactPostgresFact]
    public async Task AdvanceRentRejectsUnderMandatoryAndSecondOpenBatchWithoutConsumingMoney()
    {
        await using var scenario = await Create();
        var contract = await AdvanceContract(scenario);
        using var owner = await scenario.Client(scenario.Owner);
        var response = await owner.PostAsync($"/api/v1/contracts/{contract.Id}/initial-payment/transfer-instructions", null);
        response.EnsureSuccessStatusCode();
        var quote = (await response.Content.ReadFromJsonAsync<MainInitialPaymentView>())!;
        (await scenario.Send(3099999, code: quote.TransferReference)).EnsureSuccessStatusCode();
        await using var scope = scenario.Host.Services.CreateAsyncScope();
        Assert.False(await scope.ServiceProvider.GetRequiredService<IMainInitialPaymentLedger>().SatisfiedAsync(contract.Id, default));
        var summary = (await scope.ServiceProvider.GetRequiredService<IAdvanceRentPayments>().ReadAsync(contract.Id, true, default))!;
        Assert.Equal(0, summary.PaidPeriods);
        Assert.Null(summary.SourcePaymentId);
        var db = scope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
        Assert.Empty(await db.Set<PaymentAllocation>().Where(a => a.TargetInitialContractId == contract.Id || a.TargetDepositContractId == contract.Id).ToArrayAsync());
        var error = await Assert.ThrowsAsync<ContractException>(() => AdvanceContract(scenario, 2, contract.RoomId));
        Assert.Equal("advance_rent_batch_open", error.Code);
    }

    [CompactPostgresFact]
    public async Task InitialPaymentReviewRollsBackAllocationsAndAdvanceRentEffectsAfterInvoiceConflict()
    {
        await using var scenario = await Create(isolatedDatabase: true);
        var contract = await AdvanceContract(scenario, periods: 3);
        using var owner = await scenario.Client(scenario.Owner);
        var route = $"/api/v1/contracts/{contract.Id}/initial-payment";
        var instructions = await owner.PostAsync(route + "/transfer-instructions", null);
        instructions.EnsureSuccessStatusCode();
        var quote = (await instructions.Content.ReadFromJsonAsync<MainInitialPaymentView>())!;
        Assert.Equal(9100000m, quote.OutstandingAmount);
        Assert.NotNull(quote.TransferReference);

        await using var scope = scenario.Host.Services.CreateAsyncScope();
        var archive = scope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
        var runtime = scope.ServiceProvider.GetRequiredService<BHomePersistenceContext>();
        var month = new DateOnly(contract.StartDate.Year, contract.StartDate.Month, 1);
        Invoice HistoricalInvoice(DateOnly period, string calculationSnapshot) => new()
        {
            LocationId = scenario.Location,
            RoomId = contract.RoomId,
            RoomNumber = "SYNTHETIC PA1",
            LocationName = "SYNTHETIC",
            RepresentativeContractId = contract.Id,
            RepresentativeTenantUserId = scenario.Tenants[0],
            BillingPeriod = period,
            Total = 3000000,
            CreatedByUserId = scenario.Owner,
            ScheduledFinalDate = period,
            DueDate = period.AddMonths(1),
            ScheduleSnapshot = "{}",
            Recipients = [new InvoiceRecipient { TenantUserId = scenario.Tenants[0] }],
            Lines = [new InvoiceItem
            {
                ChargeCode = "RENT", Category = ChargeCategory.Rent, Name = "SYNTHETIC RENT",
                Rate = 3000000, Quantity = 1, Amount = 3000000, RateDate = period,
                OccupiedDays = 30, PeriodDays = 30, UtilityCalculationSnapshot = calculationSnapshot
            }]
        };
        // Simulate imported final invoices arriving after the checkout was issued.
        // The first consumes one funded optional period; the next is invalid and
        // raises a PaymentException 409 after allocation and funding have written.
        var valid = HistoricalInvoice(month.AddMonths(1), "{}");
        var invalid = HistoricalInvoice(month.AddMonths(2), """{"kind":"FixedChargeCoverage/v1","source":null}""");
        archive.AddRange(valid, invalid);
        await archive.SaveChangesAsync();
        foreach (var invoice in new[] { valid, invalid })
        {
            invoice.Status = InvoiceStatus.Final;
            invoice.FinalizedAt = DateTimeOffset.UtcNow;
            invoice.FinalizedByUserId = scenario.Owner;
        }
        await archive.SaveChangesAsync();
        var eventId = Guid.NewGuid().ToString();
        var reference = "SYN-PA1-REVIEW-" + Guid.NewGuid().ToString("N");
        for (var attempt = 0; attempt < 2; attempt++)
        {
            var callback = await scenario.Send(quote.OutstandingAmount, reference, quote.TransferReference, eventId: eventId);
            Assert.True(callback.IsSuccessStatusCode, await callback.Content.ReadAsStringAsync());
        }

        var eventJson = await runtime.Database.SqlQuery<string>($"""
            SELECT task_data::text AS "Value" FROM operational_tasks
            WHERE task_data->>'recordType'='SePayEventV1' AND task_data->'transaction'->>'id'={eventId}
            """).SingleAsync();
        using var evidence = JsonDocument.Parse(eventJson);
        Assert.Equal("ManualReview", evidence.RootElement.GetProperty("status").GetString());
        Assert.Equal("advance_rent_charge_period_invalid", evidence.RootElement.GetProperty("reason").GetString());
        archive.ChangeTracker.Clear();
        var receipt = Assert.Single(await archive.Set<Payment>().Where(p => p.TransferDescription.Contains(quote.TransferReference!)).ToArrayAsync());
        Assert.Equal(quote.OutstandingAmount, receipt.Amount);
        Assert.Empty(await archive.Set<PaymentAllocation>().Where(a => a.TransferId == receipt.Id ||
            a.TargetInitialContractId == contract.Id || a.TargetDepositContractId == contract.Id).ToArrayAsync());
        Assert.False(await runtime.Database.SqlQuery<bool>($"""
            SELECT EXISTS(SELECT 1 FROM payments p CROSS JOIN LATERAL jsonb_array_elements(p.history) h
                WHERE p.id={receipt.Id} AND h->>'recordType' IN ('BankReferenceClaim','PaymentAllocation')) AS "Value"
            """).SingleAsync());
        var advance = scope.ServiceProvider.GetRequiredService<IAdvanceRentPayments>();
        var summary = (await advance.ReadAsync(contract.Id, true, default))!;
        Assert.Equal("REGISTERED", summary.Status);
        Assert.Equal(0, summary.PaidPeriods);
        Assert.Null(summary.SourcePaymentId);
        Assert.All(summary.Periods, period => Assert.Equal("REGISTERED", period.Status));
        Assert.Empty(summary.Allocations!);
        Assert.Equal(0, await runtime.Database.SqlQuery<int>($"""
            SELECT count(*)::integer AS "Value" FROM advance_rent_usages WHERE invoice_id IN ({valid.Id},{invalid.Id})
            """).SingleAsync());
        Assert.Equal(0, (await scope.ServiceProvider.GetRequiredService<IPaymentRepository>().FinancialsAsync(valid.Id, default)).PrepaidRentApplied);
        Assert.False(await scope.ServiceProvider.GetRequiredService<IMainInitialPaymentLedger>().SatisfiedAsync(contract.Id, default));
        Assert.Equal(ContractStatus.PendingActivation, (await archive.Set<Contract>().SingleAsync(c => c.Id == contract.Id)).Status);
    }

    [CompactPostgresFact]
    public async Task TwoDistinctBankTransfersForTheSameAdvanceQrCannotFundTheRoomTwice()
    {
        await using var scenario = await Create();
        var contract = await AdvanceContract(scenario);
        using var owner = await scenario.Client(scenario.Owner);
        var response = await owner.PostAsync($"/api/v1/contracts/{contract.Id}/initial-payment/transfer-instructions", null);
        response.EnsureSuccessStatusCode();
        var quote = (await response.Content.ReadFromJsonAsync<MainInitialPaymentView>())!;
        foreach (var callback in await Task.WhenAll(
            scenario.Send(12100000, code: quote.TransferReference),
            scenario.Send(12100000, code: quote.TransferReference)))
            Assert.True(callback.IsSuccessStatusCode, await callback.Content.ReadAsStringAsync());
        await using var scope = scenario.Host.Services.CreateAsyncScope();
        var summary = (await scope.ServiceProvider.GetRequiredService<IAdvanceRentPayments>().ReadAsync(contract.Id, true, default))!;
        Assert.Equal(4, summary.PaidPeriods);
        Assert.Equal(9000000m, summary.UnusedAmount);
        var db = scope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
        var allocations = await db.Set<PaymentAllocation>().Where(a => a.TargetInitialContractId == contract.Id || a.TargetDepositContractId == contract.Id).ToArrayAsync();
        Assert.Equal(2, allocations.Length);
        Assert.Single(allocations.Select(a => a.TransferId).Distinct());
        Assert.Equal(12100000m, allocations.Sum(a => a.Amount));
        Assert.Equal(0, await scope.ServiceProvider.GetRequiredService<IAdvanceRentPayments>().OptionalOutstandingAsync(contract.Id, default));
    }

    [CompactPostgresFact]
    public async Task AdvanceRentUsesActualRentChargeMonthAndReversesApprovedReductionWithoutPayingServices()
    {
        await using var scenario = await Create(isolatedDatabase: true);
        var contract = await AdvanceContract(scenario);
        using var owner = await scenario.Client(scenario.Owner);
        using var tenant = await scenario.Client(scenario.Tenants[0]);
        var instructions = await owner.PostAsync($"/api/v1/contracts/{contract.Id}/initial-payment/transfer-instructions", null);
        instructions.EnsureSuccessStatusCode();
        var quote = (await instructions.Content.ReadFromJsonAsync<MainInitialPaymentView>())!;
        (await scenario.Send(12100000, code: quote.TransferReference)).EnsureSuccessStatusCode();
        await using var scope = scenario.Host.Services.CreateAsyncScope();
        var archive = scope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
        var billingPeriod = new DateOnly(contract.StartDate.Year, contract.StartDate.Month, 1);
        var rentPeriod = billingPeriod.AddMonths(1);
        var invoice = new Invoice
        {
            LocationId = scenario.Location,
            RoomId = contract.RoomId,
            RoomNumber = "SYNTHETIC PA1",
            LocationName = "SYNTHETIC",
            RepresentativeContractId = contract.Id,
            RepresentativeTenantUserId = scenario.Tenants[0],
            BillingPeriod = billingPeriod,
            Total = 3500000,
            CreatedByUserId = scenario.Owner,
            ScheduledFinalDate = billingPeriod,
            DueDate = billingPeriod.AddMonths(1),
            ScheduleSnapshot = "{}",
            Recipients = scenario.Tenants.Select(id => new InvoiceRecipient { TenantUserId = id }).ToList(),
            Lines =
            [
                new InvoiceItem
                {
                    ChargeCode = "RENT", Category = ChargeCategory.Rent, Name = "SYNTHETIC NEXT MONTH RENT",
                    Rate = 3000000, Quantity = 1, Amount = 3000000, RateDate = rentPeriod,
                    OccupiedDays = 30, PeriodDays = 30,
                    UtilityCalculationSnapshot = JsonSerializer.Serialize(new
                    {
                        kind = "FixedChargeCoverage/v1",
                        source = new FixedChargeSource(rentPeriod, "RENT", "Rent", null, null, 3000000,
                            "synthetic-signed", PartialMonthRule.FullMonth, VndRounding.AwayFromZero, 30, 30, 3000000, 0)
                    }, new JsonSerializerOptions(JsonSerializerDefaults.Web))
                },
                new InvoiceItem
                {
                    ChargeCode = "INTERNET", Category = ChargeCategory.ServiceFee, Name = "SYNTHETIC MONTHLY SERVICE",
                    Rate = 500000, Quantity = 1, Amount = 500000, RateDate = billingPeriod, OccupiedDays = 30, PeriodDays = 30
                }
            ]
        };
        archive.Add(invoice);
        await archive.SaveChangesAsync();
        var invoices = scope.ServiceProvider.GetRequiredService<IInvoiceRepository>();
        async Task FinalizeStoredDraft()
        {
            await invoices.WithRoomLockAsync(contract.RoomId, async () =>
            {
                var current = (await invoices.ForPeriodAsync(contract.RoomId, billingPeriod, default))!;
                if (current.Status == InvoiceStatus.Final) return true;
                current.Status = InvoiceStatus.Final; current.Version++;
                current.FinalizedAt = DateTimeOffset.UtcNow; current.FinalizedByUserId = scenario.Owner;
                return true;
            }, default);
        }
        var payments = scope.ServiceProvider.GetRequiredService<IPaymentRepository>();
        Assert.Equal(0, (await payments.FinancialsAsync(invoice.Id, default)).PrepaidRentApplied);
        await FinalizeStoredDraft();
        await FinalizeStoredDraft();
        var financial = await payments.FinancialsAsync(invoice.Id, default);
        Assert.Equal(3500000m, financial.OriginalIssuedAmount);
        Assert.Equal(3000000m, financial.PrepaidRentApplied);
        Assert.Equal(500000m, financial.OutstandingAmount);
        var tenantPayment = (await tenant.GetFromJsonAsync<InvoicePaymentView>($"/api/v1/invoices/{invoice.Id}/payment"))!;
        Assert.Equal(3000000m, tenantPayment.PrepaidRentAmount);
        Assert.Equal(3500000m, tenantPayment.OriginalIssuedAmount);
        Assert.Equal(500000m, tenantPayment.OutstandingAmount);
        using (var paymentJson = JsonDocument.Parse(await tenant.GetStringAsync($"/api/v1/invoices/{invoice.Id}/payment")))
            Assert.Equal("3000000", paymentJson.RootElement.GetProperty("prepaidRentAmount").GetString());
        var advance = scope.ServiceProvider.GetRequiredService<IAdvanceRentPayments>();
        var alreadyPaid = await Assert.ThrowsAsync<ContractException>(() => advance.QuoteAsync(contract.RoomId,
            contract.StartDate, contract.EndDate, contract.RentAmount, 2, "Test", contract.Id, default));
        Assert.Equal("advance_rent_period_already_paid", alreadyPaid.Code);
        Assert.Equal(1, (await advance.QuoteAsync(contract.RoomId, contract.StartDate, contract.EndDate,
            contract.RentAmount, 1, "Test", contract.Id, default)).MaxPeriods);
        var runtime = scope.ServiceProvider.GetRequiredService<BHomePersistenceContext>();
        Assert.Equal(1, await runtime.Database.SqlQuery<int>($"SELECT count(*)::integer AS \"Value\" FROM advance_rent_usages WHERE invoice_id={invoice.Id}").SingleAsync());
        Assert.Equal(0, await archive.Set<PaymentAllocation>().CountAsync(a => a.InvoiceId == invoice.Id));
        var signedRentLine = invoice.Lines.Single(l => l.ChargeCode == "RENT");
        async Task<HttpResponseMessage> Command(HttpClient actor, string path, object input)
        {
            using var request = new HttpRequestMessage(HttpMethod.Post, path) { Content = JsonContent.Create(input) };
            request.Headers.Add("Idempotency-Key", Guid.NewGuid().ToString());
            return await actor.SendAsync(request);
        }
        var requested = await Command(tenant, $"/api/v1/invoices/{invoice.Id}/adjustment-requests",
            new AdjustmentSubmit(signedRentLine.Id, 2000000, "SYNTHETIC RENT CORRECTION", [], 2));
        Assert.True(requested.IsSuccessStatusCode, await requested.Content.ReadAsStringAsync());
        var adjustment = (await requested.Content.ReadFromJsonAsync<AdjustmentView>())!;
        var approved = await Command(owner, $"/api/v1/invoice-adjustments/{adjustment.Id}/approve",
            new AdjustmentDecisionInput(1, 2, 0, 2000000, "RENT", "SYNTHETIC OWNER VERIFIED RENT", true));
        Assert.True(approved.IsSuccessStatusCode, await approved.Content.ReadAsStringAsync());
        financial = await payments.FinancialsAsync(invoice.Id, default);
        Assert.Equal(3500000m, financial.OriginalIssuedAmount);
        Assert.Equal(-1000000m, financial.ApprovedAdjustmentTotal);
        Assert.Equal(2000000m, financial.PrepaidRentApplied);
        Assert.Equal(500000m, financial.OutstandingAmount);
        tenantPayment = (await tenant.GetFromJsonAsync<InvoicePaymentView>($"/api/v1/invoices/{invoice.Id}/payment"))!;
        Assert.Equal(2000000m, tenantPayment.PrepaidRentAmount);
        Assert.Equal(500000m, tenantPayment.OutstandingAmount);
        Assert.Equal(3, await runtime.Database.SqlQuery<int>($"SELECT count(*)::integer AS \"Value\" FROM advance_rent_usages WHERE invoice_id={invoice.Id}").SingleAsync());
        Assert.Equal(2000000m, await runtime.Database.SqlQuery<decimal>($"SELECT sum(amount) AS \"Value\" FROM advance_rent_usages WHERE invoice_id={invoice.Id}").SingleAsync());
        archive.ChangeTracker.Clear();
        Assert.Equal(3000000m, (await archive.Set<InvoiceItem>().SingleAsync(l => l.Id == signedRentLine.Id)).Amount);
        Assert.Equal(7000000m, (await scope.ServiceProvider.GetRequiredService<IAdvanceRentPayments>().ReadAsync(contract.Id, true, default))!.UnusedAmount);
        var report = (await owner.GetFromJsonAsync<FinancialReport>(
            $"/api/v1/financial-reports?from=2000-01-01&to=2100-12-31&roomId={contract.RoomId}"))!;
        // The existing report separates invoice-bank collections from initial
        // contract cash. Advance usage is neither a second bank collection nor
        // another receipt of the security deposit.
        Assert.Equal("0", report.Total.VerifiedCollections);
        Assert.NotNull(report.Total.Management);
        Assert.Equal("12000000", report.Total.Management.ActualBusinessCollections);
        Assert.Equal("12000000", report.Total.Management.InitialRentAndFeeCollections);
        Assert.Null(report.ReceiptReconciliation); // Bank receipts have no reliable room attribution.
        var bankReport = (await owner.GetFromJsonAsync<FinancialReport>(
            "/api/v1/financial-reports?from=2000-01-01&to=2100-12-31"))!;
        Assert.NotNull(bankReport.ReceiptReconciliation);
        Assert.Equal("12100000", bankReport.ReceiptReconciliation.VerifiedBankReceipts);
    }
}
