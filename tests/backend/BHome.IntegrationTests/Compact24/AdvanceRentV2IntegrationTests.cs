using System.Net.Http.Json;
using System.Text.Json;
using BHome.Application.Billing;
using BHome.Application.Contracts;
using BHome.Application.PaymentsDebt;
using BHome.Domain.Billing;
using BHome.Domain.PaymentsDebt;
using BHome.Domain.PropertyManagement;
using BHome.Domain.TenantContracts;
using BHome.Infrastructure.Persistence;
using BHome.Infrastructure.Persistence.Compact24;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace BHome.IntegrationTests.Compact24;

public sealed partial class SePayIntegrationTests
{
    [CompactPostgresFact]
    public async Task DraftAdjustmentShowsFundedRentAndRemainingBalanceWithoutConsumingItTwice()
    {
        await using var scenario = await Create(isolatedDatabase: true);
        var (contract, _) = await AdvanceV2Contract(scenario, months: 12, requestedPeriods: 3);
        using var owner = await scenario.Client(scenario.Owner);
        using var tenant = await scenario.Client(scenario.Tenants[0]);
        using var outsider = await scenario.Client(scenario.Tenants[1]);
        await using var scope = scenario.Host.Services.CreateAsyncScope();
        var archive = scope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
        var runtime = scope.ServiceProvider.GetRequiredService<BHomePersistenceContext>();
        var period = contract.StartDate.AddMonths(1);
        var source = new FixedChargeSource(period, "RENT", "Rent", null, null, 3000000,
            "synthetic-signed", PartialMonthRule.FullMonth, VndRounding.AwayFromZero, 31, 31,
            3000000, 0, RentCycleId: contract.Id);
        var electricity = new InvoiceItem
        {
            ChargeCode = "ELECTRICITY",
            Category = ChargeCategory.Electricity,
            Name = "SYNTHETIC ELECTRICITY",
            Rate = 3500,
            Quantity = 1,
            Amount = 3500,
            RateDate = period
        };
        var invoice = new Invoice
        {
            LocationId = scenario.Location,
            RoomId = contract.RoomId,
            RoomNumber = "SYNTHETIC",
            LocationName = "SYNTHETIC",
            RepresentativeContractId = contract.Id,
            RepresentativeTenantUserId = scenario.Tenants[0],
            BillingPeriod = new(period.Year, period.Month, 1),
            Total = 3063500,
            CreatedByUserId = scenario.Owner,
            ScheduledFinalDate = period,
            DueDate = period.AddMonths(1),
            ScheduleSnapshot = "{}",
            Recipients = [new InvoiceRecipient { TenantUserId = scenario.Tenants[0] }],
            Lines = [new InvoiceItem { ChargeCode = "RENT", Category = ChargeCategory.Rent, Name = "SYNTHETIC RENT",
                Rate = 3000000, Quantity = 1, Amount = 3000000, RateDate = period,
                UtilityCalculationSnapshot = JsonSerializer.Serialize(new { kind = "FixedChargeCoverage/v1", source }) },
                electricity,
                new InvoiceItem { ChargeCode = "SERVICE", Category = ChargeCategory.ServiceFee,
                    Name = "SYNTHETIC SERVICE", Rate = 60000, Quantity = 1, Amount = 60000, RateDate = period }]
        };
        archive.Add(invoice); await archive.SaveChangesAsync();
        var invoiceRoute = $"/api/v1/invoices/{invoice.Id}";
        Assert.Equal(0, (await tenant.GetFromJsonAsync<InvoiceView>(invoiceRoute))!.PrepaidRentAmount);
        var response = await owner.PostAsync($"/api/v1/contracts/{contract.Id}/initial-payment/transfer-instructions", null);
        response.EnsureSuccessStatusCode();
        var checkout = (await response.Content.ReadFromJsonAsync<MainInitialPaymentView>())!;
        (await scenario.Send(9100000, code: checkout.TransferReference)).EnsureSuccessStatusCode();
        static async Task<HttpResponseMessage> Post(HttpClient client, string route, object body)
        {
            using var message = new HttpRequestMessage(HttpMethod.Post, route) { Content = JsonContent.Create(body) };
            message.Headers.Add("Idempotency-Key", Guid.NewGuid().ToString());
            return await client.SendAsync(message);
        }
        response = await Post(tenant, invoiceRoute + "/adjustment-requests",
            new AdjustmentSubmit(electricity.Id, 2000, "SYNTHETIC ELECTRICITY CORRECTION", [], 1));
        response.EnsureSuccessStatusCode();
        var request = (await response.Content.ReadFromJsonAsync<AdjustmentView>())!;
        response = await Post(owner, $"/api/v1/invoice-adjustments/{request.Id}/approve",
            new AdjustmentDecisionInput(1, 1, 0, 2000, null, "SYNTHETIC APPROVAL", true));
        response.EnsureSuccessStatusCode();
        foreach (var client in new[] { owner, tenant })
        {
            var detail = (await client.GetFromJsonAsync<AdjustmentView>($"/api/v1/invoice-adjustments/{request.Id}"))!;
            Assert.Equal(3062000m, detail.Financials!.EffectivePayableAmount);
            Assert.Equal(3000000m, detail.Financials.PrepaidRentApplied);
            Assert.Equal(0, detail.Financials.AllocatedPayments);
            Assert.Equal(62000m, detail.Financials.OutstandingAmount);
            Assert.Equal(3000000m, detail.CurrentInvoice!.PrepaidRentAmount);
            Assert.Equal(62000m, detail.CurrentInvoice.DraftRemainingAfterPrepaidRent);
        }
        Assert.Equal(System.Net.HttpStatusCode.NotFound,
            (await outsider.GetAsync($"/api/v1/invoice-adjustments/{request.Id}")).StatusCode);
        Assert.Equal(0, await runtime.Database.SqlQuery<int>($"""
            SELECT count(*)::integer AS "Value" FROM advance_rent_usages WHERE invoice_id={invoice.Id}
            """).SingleAsync());
        var advance = scope.ServiceProvider.GetRequiredService<IAdvanceRentPayments>();
        Assert.Equal(6000000m, (await advance.ReadAsync(contract.Id, false, default))!.UnusedAmount);
        var invoices = scope.ServiceProvider.GetRequiredService<IInvoiceRepository>();
        await invoices.WithRoomLockAsync(contract.RoomId, async () =>
        {
            var current = (await invoices.ForPeriodAsync(contract.RoomId, invoice.BillingPeriod, default))!;
            current.Status = InvoiceStatus.Final; current.Version++;
            current.FinalizedAt = DateTimeOffset.UtcNow; current.FinalizedByUserId = scenario.Owner;
            return true;
        }, default);
        var final = (await tenant.GetFromJsonAsync<AdjustmentView>($"/api/v1/invoice-adjustments/{request.Id}"))!;
        Assert.Equal(3000000m, final.Financials!.AllocatedPayments);
        Assert.Equal(3000000m, final.Financials.PrepaidRentApplied);
        Assert.Equal(62000m, final.Financials.OutstandingAmount);
        Assert.Null(final.CurrentInvoice!.DraftRemainingAfterPrepaidRent);
    }

    // Use the same isolated Compact24 host, synthetic Owner/Tenant and signed
    // SePay webhook as the existing PA1 tests. The V2 source is a new signed
    // cycle; historical contracts in the existing fixture remain V1.
    private async Task<(Contract Contract, AdvanceRentSummary Quote)> AdvanceV2Contract(
        Scenario scenario, int months, int requestedPeriods)
    {
        await using var scope = scenario.Host.Services.CreateAsyncScope();
        var archive = scope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
        var runtime = scope.ServiceProvider.GetRequiredService<BHomePersistenceContext>();
        var advance = scope.ServiceProvider.GetRequiredService<IAdvanceRentPayments>();
        var today = DateOnly.FromDateTime(DateTime.UtcNow.AddHours(7));
        var start = new DateOnly(today.Year, today.Month, 15).AddMonths(1);
        var end = start.AddMonths(months).AddDays(-1); // Inclusive fixed term.
        var room = new Room
        {
            LocationId = scenario.Location,
            RoomNumber = "PA2-" + Guid.NewGuid().ToString("N")[..8],
            Capacity = 2,
            Status = RoomStatus.Available
        };
        var resident = new Resident
        {
            RoomId = room.Id,
            OwnerUserId = scenario.Owner,
            TenantUserId = scenario.Tenants[0],
            DisplayLabel = "SYNTHETIC V2 TENANT",
            ContactEmail = $"pa2-{Guid.NewGuid():N}@example.invalid",
            VerificationStatus = IdentityVerificationStatus.Verified
        };
        var contract = new Contract
        {
            RoomId = room.Id,
            OwnerSignerId = scenario.Owner,
            TenantUserId = scenario.Tenants[0],
            RepresentativeResidentId = resident.Id,
            Kind = ContractKind.Main,
            StartDate = start,
            EndDate = end,
            RentAmount = 3_000_000,
            RequiredDeposit = 100_000,
            Terms = "SYNTHETIC V2 ANNIVERSARY RENT",
            SigningMode = ContractSigningModes.Internal,
            Status = ContractStatus.Draft,
            InitialPaymentRequired = true,
            IsDevelopmentDemo = true,
            PaymentMode = "Test",
            Residents = [new ContractResident { ResidentId = resident.Id, Role = ResidentType.Representative, ResidenceFrom = start }]
        };
        var cycle = RentCycle.New(start, contract.Id);
        ContractChargeSnapshot.Store(contract,
            [new HoldingPriceCharge(Guid.Empty, "RENT", (int)ChargeCategory.Rent,
                (int)ChargingMethod.FixedPerRoomPerMonth, contract.RentAmount, start, null, 0)],
            "SyntheticMain", DateTimeOffset.UtcNow, rentCycle: cycle);
        archive.AddRange(room, resident, contract);
        await archive.SaveChangesAsync();

        var resolved = await advance.ResolveCycleAsync(room.Id, start, end, "Test", contract.Id, default);
        Assert.Equal(cycle, resolved);
        var quote = await advance.QuoteAsync(room.Id, start, end, contract.RentAmount, requestedPeriods,
            "Test", contract.Id, default, contract.RequiredDeposit, cycle: resolved);
        Assert.Equal(2, quote.RentPeriodVersion);
        Assert.Equal(months, quote.ContractMonths);
        Assert.Equal(months * 3_000_000m, quote.TotalBaseRent);
        Assert.Equal(months, quote.MaxPeriods);
        Assert.True(quote.RegistrationAllowed);
        Assert.Equal(3_100_000m, quote.MandatoryAmount);
        Assert.Equal((requestedPeriods - 1) * 3_000_000m, quote.OptionalAmount);
        Assert.Equal(3_100_000m + quote.OptionalAmount, quote.TotalAmount);
        Assert.Equal(requestedPeriods, quote.Periods.Count);
        for (var index = 0; index < requestedPeriods; index++)
        {
            Assert.Equal(start.AddMonths(index), quote.Periods[index].StartDate);
            Assert.Equal(start.AddMonths(index + 1).AddDays(-1), quote.Periods[index].EndDate);
        }

        await using (var transaction = await runtime.Database.BeginTransactionAsync())
        {
            await advance.RegisterAsync(contract, requestedPeriods, default);
            contract.SnapshotHashOrEmpty = ContractDocumentSnapshot.Hash(ContractService.Document(contract));
            await advance.BindSnapshotAsync(contract, default);
            await transaction.CommitAsync();
        }
        contract.InternalAcceptance = JsonSerializer.Serialize(new InternalAcceptanceEvidence(Guid.NewGuid(), resident.Id,
            contract.SnapshotHashOrEmpty, "synthetic-source", "synthetic-stroke", "synthetic-tenant.pdf",
            "synthetic-tenant-hash", DateTimeOffset.UtcNow, scenario.Owner, DateTimeOffset.UtcNow,
            "synthetic-final.pdf", "synthetic-final-hash"));
        contract.Status = ContractStatus.PendingActivation;
        await archive.SaveChangesAsync();
        return (contract, quote);
    }

    [CompactPostgresTheory]
    [InlineData(1, 1)]
    [InlineData(6, 6)]
    public async Task AnniversaryQuoteAndRegistrationUseInclusiveContractMonths(int months, int requestedPeriods)
    {
        await using var scenario = await Create();
        var (contract, quote) = await AdvanceV2Contract(scenario, months, requestedPeriods);
        await using var scope = scenario.Host.Services.CreateAsyncScope();
        var runtime = scope.ServiceProvider.GetRequiredService<BHomePersistenceContext>();
        var advance = scope.ServiceProvider.GetRequiredService<IAdvanceRentPayments>();
        Assert.Equal(2, await runtime.Database.SqlQuery<int>($"SELECT bhome24_advance_rent_period_version({contract.Id}) AS \"Value\"").SingleAsync());
        Assert.Equal(requestedPeriods == 1 ? 0 : 1, await runtime.Database.SqlQuery<int>($"""
            SELECT count(*)::integer AS "Value" FROM advance_rent_batches WHERE source_contract_id={contract.Id}
            """).SingleAsync());
        if (requestedPeriods > 1)
        {
            var stored = (await advance.ReadAsync(contract.Id, true, default))!;
            Assert.Equal("REGISTERED", stored.Status);
            Assert.Equal(quote.Periods.Select(p => (p.StartDate, p.EndDate)),
                stored.Periods.Select(p => (p.StartDate, p.EndDate)));
            Assert.All(stored.Periods, period => Assert.Equal("REGISTERED", period.Status));
        }
        else
        {
            Assert.Null(await advance.ReadAsync(contract.Id, true, default));
            using var owner = await scenario.Client(scenario.Owner);
            var response = await owner.PostAsync($"/api/v1/contracts/{contract.Id}/initial-payment/transfer-instructions", null);
            Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync());
            var checkout = (await response.Content.ReadFromJsonAsync<MainInitialPaymentView>())!;
            Assert.Equal(3_100_000m, checkout.OutstandingAmount);
            Assert.NotNull(checkout.AdvanceRent);
            Assert.Equal(2, checkout.AdvanceRent!.RentPeriodVersion);
            Assert.Equal(0, checkout.AdvanceRent.PaidPeriods);
            Assert.Equal(contract.StartDate, checkout.AdvanceRent.Periods.Single().StartDate);
            Assert.Equal(contract.EndDate, checkout.AdvanceRent.Periods.Single().EndDate);
            var transfer = await scenario.Send(3_100_000, code: checkout.TransferReference);
            Assert.True(transfer.IsSuccessStatusCode, await transfer.Content.ReadAsStringAsync());
            var verified = (await advance.ReadAsync(contract.Id, true, default))!;
            Assert.Equal(1, verified.PaidPeriods);
            Assert.Equal(3_000_000m, verified.ReceivedAmount);
            Assert.Equal("INITIAL", verified.Periods.Single().Status);
            Assert.Equal(0, verified.OutstandingDeposit);
        }
    }

    [CompactPostgresTheory]
    [InlineData(0)]
    [InlineData(3)]
    public async Task AnniversaryOptionalFundingPaysActualRentPeriodOnlyAndDuplicateCallbacksRemainIdempotent(int calendarInvoiceDelay)
    {
        await using var scenario = await Create(isolatedDatabase: true);
        var (contract, quote) = await AdvanceV2Contract(scenario, months: 6, requestedPeriods: 6);
        using var owner = await scenario.Client(scenario.Owner);
        using var tenant = await scenario.Client(scenario.Tenants[0]);
        var route = $"/api/v1/contracts/{contract.Id}/initial-payment";
        var response = await owner.PostAsync(route + "/transfer-instructions", null);
        Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync());
        var checkout = (await response.Content.ReadFromJsonAsync<MainInitialPaymentView>())!;
        Assert.Equal(quote.TotalAmount, checkout.OutstandingAmount);
        Assert.NotNull(checkout.TransferReference);

        const decimal received = 6_100_000m; // Mandatory + exactly one optional month.
        var providerId = Guid.NewGuid().ToString();
        var bankReference = "SYN-PA2-" + Guid.NewGuid().ToString("N");
        for (var attempt = 0; attempt < 2; attempt++)
        {
            var callback = await scenario.Send(received, bankReference, checkout.TransferReference, eventId: providerId);
            Assert.True(callback.IsSuccessStatusCode, await callback.Content.ReadAsStringAsync());
        }
        await using var scope = scenario.Host.Services.CreateAsyncScope();
        var advance = scope.ServiceProvider.GetRequiredService<IAdvanceRentPayments>();
        var funded = (await advance.ReadAsync(contract.Id, true, default))!;
        Assert.Equal(2, funded.PaidPeriods);
        Assert.Equal(3_000_000m, funded.UnusedAmount);
        Assert.Equal("INITIAL", funded.Periods[0].Status);
        Assert.Equal("AVAILABLE", funded.Periods[1].Status);
        Assert.All(funded.Periods.Skip(2), period => Assert.Equal("REGISTERED", period.Status));
        var archive = scope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
        var initialAllocations = await archive.Set<PaymentAllocation>()
            .Where(a => a.TargetInitialContractId == contract.Id || a.TargetDepositContractId == contract.Id).ToArrayAsync();
        Assert.Equal(2, initialAllocations.Length);
        Assert.Single(initialAllocations.Select(a => a.TransferId).Distinct());
        Assert.Equal(received, initialAllocations.Sum(a => a.Amount));

        // Include a missed anniversary caught up by a later calendar invoice.
        var invoiceMonth = new DateOnly(contract.StartDate.Year, contract.StartDate.Month, 1).AddMonths(calendarInvoiceDelay);
        var rentPeriod = contract.StartDate.AddMonths(1);
        var rentEnd = contract.StartDate.AddMonths(2).AddDays(-1);
        var rentDays = rentEnd.DayNumber - rentPeriod.DayNumber + 1;
        var source = new FixedChargeSource(rentPeriod, "RENT", "Rent", null, null, 3_000_000,
            "synthetic-signed", PartialMonthRule.FullMonth, VndRounding.AwayFromZero,
            rentDays, rentDays, 3_000_000, 0, RentCycleId: contract.Id);
        var invoice = new Invoice
        {
            LocationId = scenario.Location,
            RoomId = contract.RoomId,
            RoomNumber = "SYNTHETIC V2",
            LocationName = "SYNTHETIC",
            RepresentativeContractId = contract.Id,
            RepresentativeTenantUserId = scenario.Tenants[0],
            BillingPeriod = invoiceMonth,
            Total = 3_500_000,
            CreatedByUserId = scenario.Owner,
            ScheduledFinalDate = invoiceMonth,
            DueDate = invoiceMonth.AddMonths(1),
            ScheduleSnapshot = "{}",
            Recipients = [new InvoiceRecipient { TenantUserId = scenario.Tenants[0] }],
            Lines =
            [
                new InvoiceItem
                {
                    ChargeCode = "RENT", Category = ChargeCategory.Rent, Name = "SYNTHETIC ANNIVERSARY RENT",
                    Rate = 3_000_000, Quantity = 1, Amount = 3_000_000, RateDate = rentPeriod,
                    OccupiedDays = rentDays, PeriodDays = rentDays,
                    // V2 requires signed-cycle PascalCase source fields.
                    UtilityCalculationSnapshot = JsonSerializer.Serialize(new { kind = "FixedChargeCoverage/v2", source })
                },
                new InvoiceItem
                {
                    ChargeCode = "INTERNET", Category = ChargeCategory.ServiceFee, Name = "SYNTHETIC SERVICE",
                    Rate = 500_000, Quantity = 1, Amount = 500_000, RateDate = invoiceMonth,
                    OccupiedDays = 30, PeriodDays = 30
                }
            ]
        };
        archive.Add(invoice);
        await archive.SaveChangesAsync();
        var detailRoute = $"/api/v1/invoices/{invoice.Id}";
        var draftView = (await tenant.GetFromJsonAsync<InvoiceView>(detailRoute))!;
        Assert.Equal("Draft", draftView.Status);
        Assert.Equal(3_500_000m, draftView.Total);
        Assert.Equal(3_000_000m, draftView.PrepaidRentAmount);
        Assert.Equal(500_000m, draftView.DraftRemainingAfterPrepaidRent);
        var draftRent = Assert.Single(draftView.Lines, line => line.ChargeCode == "RENT");
        Assert.Equal(rentPeriod, draftRent.RentPeriodStart);
        Assert.Equal(rentEnd, draftRent.RentPeriodEnd);
        Assert.Equal(3_000_000m, (await advance.ReadAsync(contract.Id, true, default))!.UnusedAmount);
        var invoices = scope.ServiceProvider.GetRequiredService<IInvoiceRepository>();
        async Task FinalizeOnce()
        {
            await invoices.WithRoomLockAsync(contract.RoomId, async () =>
            {
                var current = (await invoices.ForPeriodAsync(contract.RoomId, invoiceMonth, default))!;
                if (current.Status == InvoiceStatus.Final) return true;
                current.Status = InvoiceStatus.Final;
                current.Version++;
                current.FinalizedAt = DateTimeOffset.UtcNow;
                current.FinalizedByUserId = scenario.Owner;
                return true;
            }, default);
        }
        await FinalizeOnce();
        await FinalizeOnce(); // A retried invoice finalization cannot double-use money.
        var coverage = scope.ServiceProvider.GetRequiredService<IFixedChargeCoverage>();
        var covered = Assert.Single(await coverage.ReadAsync(contract.RoomId, rentPeriod, "RENT", default, contract.Id));
        Assert.Equal(rentPeriod, covered.Source.BillingPeriod);
        Assert.Equal(contract.Id, covered.Source.RentCycleId);
        Assert.Equal(3_000_000m, covered.Source.CumulativePricedAmount);
        Assert.Empty(await coverage.ReadAsync(contract.RoomId, rentPeriod.AddMonths(1), "RENT", default, contract.Id));
        var payments = scope.ServiceProvider.GetRequiredService<IPaymentRepository>();
        var financial = await payments.FinancialsAsync(invoice.Id, default);
        Assert.Equal(3_000_000m, financial.PrepaidRentApplied);
        Assert.Equal(500_000m, financial.OutstandingAmount);
        var tenantView = (await tenant.GetFromJsonAsync<InvoicePaymentView>($"/api/v1/invoices/{invoice.Id}/payment"))!;
        Assert.Equal(3_000_000m, tenantView.PrepaidRentAmount);
        Assert.Equal(500_000m, tenantView.OutstandingAmount);
        var finalView = (await tenant.GetFromJsonAsync<InvoiceView>(detailRoute))!;
        Assert.Equal("Final", finalView.Status);
        Assert.Equal(3_500_000m, finalView.Total);
        Assert.Equal(tenantView.PrepaidRentAmount, finalView.PrepaidRentAmount);
        Assert.Null(finalView.DraftRemainingAfterPrepaidRent);
        var finalRent = Assert.Single(finalView.Lines, line => line.ChargeCode == "RENT");
        Assert.Equal(rentPeriod, finalRent.RentPeriodStart);
        Assert.Equal(rentEnd, finalRent.RentPeriodEnd);
        var runtime = scope.ServiceProvider.GetRequiredService<BHomePersistenceContext>();
        Assert.Equal(1, await runtime.Database.SqlQuery<int>($"""
            SELECT count(*)::integer AS "Value" FROM advance_rent_usages WHERE invoice_id={invoice.Id}
            """).SingleAsync());
        Assert.Equal(0, await archive.Set<PaymentAllocation>().CountAsync(a => a.InvoiceId == invoice.Id));
        Assert.Equal(0, (await advance.ReadAsync(contract.Id, true, default))!.UnusedAmount);
        // Even if the calendar invoice was finalized after a shorter quoted
        // term, the already paid second anniversary cannot be sold again.
        var shortEnd = contract.StartDate.AddMonths(2).AddDays(-1);
        var duplicatePeriod = await Assert.ThrowsAsync<ContractException>(() => advance.QuoteAsync(
            contract.RoomId, contract.StartDate, shortEnd, contract.RentAmount, 2,
            "Test", contract.Id, default, contract.RequiredDeposit,
            cycle: ContractChargeSnapshot.RentCycleOf(contract)));
        Assert.Equal("advance_rent_period_already_paid", duplicatePeriod.Code);

        // A late second transfer cannot reopen the registered six-month plan.
        var late = await scenario.Send(3_000_000, code: checkout.TransferReference);
        Assert.True(late.IsSuccessStatusCode, await late.Content.ReadAsStringAsync());
        Assert.Equal(2, (await advance.ReadAsync(contract.Id, true, default))!.PaidPeriods);
        Assert.Equal(1, await runtime.Database.SqlQuery<int>($"""
            SELECT count(*)::integer AS "Value" FROM advance_rent_usages WHERE invoice_id={invoice.Id}
            """).SingleAsync());
    }

    [CompactPostgresFact]
    public async Task AnniversaryRegistrationCoexistsWithHistoricalCalendarPeriodContract()
    {
        await using var scenario = await Create();
        var legacy = await AdvanceContract(scenario, periods: 2);
        var (current, _) = await AdvanceV2Contract(scenario, months: 6, requestedPeriods: 2);
        await using var scope = scenario.Host.Services.CreateAsyncScope();
        var runtime = scope.ServiceProvider.GetRequiredService<BHomePersistenceContext>();
        Assert.Equal(1, await runtime.Database.SqlQuery<int>($"SELECT bhome24_advance_rent_period_version({legacy.Id}) AS \"Value\"").SingleAsync());
        Assert.Equal(2, await runtime.Database.SqlQuery<int>($"SELECT bhome24_advance_rent_period_version({current.Id}) AS \"Value\"").SingleAsync());
        var advance = scope.ServiceProvider.GetRequiredService<IAdvanceRentPayments>();
        var v1 = (await advance.ReadAsync(legacy.Id, true, default))!;
        var v2 = (await advance.ReadAsync(current.Id, true, default))!;
        Assert.Equal(new DateOnly(legacy.StartDate.Year, legacy.StartDate.Month, 1).AddMonths(1), v1.Periods[1].StartDate);
        Assert.Equal(current.StartDate.AddMonths(1), v2.Periods[1].StartDate);
        Assert.Equal(current.StartDate.AddMonths(2).AddDays(-1), v2.Periods[1].EndDate);
        Assert.Equal("REGISTERED", v1.Status);
        Assert.Equal("REGISTERED", v2.Status);
    }
}
