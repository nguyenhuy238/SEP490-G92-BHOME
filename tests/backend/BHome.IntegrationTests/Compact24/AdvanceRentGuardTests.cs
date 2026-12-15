using System.Net.Http.Json;
using BHome.Application.PaymentsDebt;
using BHome.Domain.Billing;
using BHome.Domain.PropertyManagement;
using BHome.Domain.TenantContracts;
using BHome.Infrastructure.Persistence;
using BHome.Infrastructure.Persistence.Compact24;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;

namespace BHome.IntegrationTests.Compact24;

public sealed partial class SePayIntegrationTests
{
    [CompactPostgresFact]
    public async Task AdvanceRentDatabaseGuardsRejectServicesDraftsWrongMonthsOverspendingAndSourceModeChanges()
    {
        await using var scenario = await Create();
        var contract = await AdvanceContract(scenario);
        using var owner = await scenario.Client(scenario.Owner);
        var instructions = await owner.PostAsync($"/api/v1/contracts/{contract.Id}/initial-payment/transfer-instructions", null);
        instructions.EnsureSuccessStatusCode();
        var quote = (await instructions.Content.ReadFromJsonAsync<MainInitialPaymentView>())!;
        (await scenario.Send(12100000, code: quote.TransferReference)).EnsureSuccessStatusCode();
        await using var scope = scenario.Host.Services.CreateAsyncScope();
        var archive = scope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
        var runtime = scope.ServiceProvider.GetRequiredService<BHomePersistenceContext>();
        var firstMonth = new DateOnly(contract.StartDate.Year, contract.StartDate.Month, 1);
        async Task<Invoice> InvoiceFor(DateOnly month, string code, bool final)
        {
            var invoice = new Invoice
            {
                LocationId = scenario.Location,
                RoomId = contract.RoomId,
                RoomNumber = "SYNTHETIC PA1 GUARD",
                LocationName = "SYNTHETIC",
                RepresentativeContractId = contract.Id,
                RepresentativeTenantUserId = scenario.Tenants[0],
                BillingPeriod = month,
                Total = 3000000,
                CreatedByUserId = scenario.Owner,
                ScheduledFinalDate = month,
                DueDate = month.AddMonths(1),
                ScheduleSnapshot = "{}",
                Recipients = [new InvoiceRecipient { TenantUserId = scenario.Tenants[0] }],
                Lines = [new InvoiceItem { ChargeCode = code, Category = code == "RENT" ? ChargeCategory.Rent : ChargeCategory.ServiceFee,
                    Name = "SYNTHETIC GUARD", Rate = 3000000, Quantity = 1, Amount = 3000000, RateDate = month, OccupiedDays = 30, PeriodDays = 30 }]
            };
            archive.Add(invoice); await archive.SaveChangesAsync();
            if (final)
            {
                invoice.Status = InvoiceStatus.Final; invoice.FinalizedAt = DateTimeOffset.UtcNow; invoice.FinalizedByUserId = scenario.Owner;
                await archive.SaveChangesAsync();
            }
            return invoice;
        }
        var paidMonth = firstMonth.AddMonths(1);
        var draft = await InvoiceFor(paidMonth, "RENT", false);
        var services = await InvoiceFor(paidMonth.AddMonths(1), "INTERNET", true);
        var wrongMonth = await InvoiceFor(paidMonth.AddMonths(2), "RENT", true);
        var period = await runtime.Database.SqlQuery<Guid>($"""
            SELECT p.id AS "Value" FROM advance_rent_periods p JOIN advance_rent_batches b ON b.id=p.batch_id
            WHERE b.source_contract_id={contract.Id} AND p.ordinal=2
            """).SingleAsync();
        async Task Insert(Guid invoice, decimal amount)
        {
            await runtime.Database.ExecuteSqlInterpolatedAsync($"""
                INSERT INTO advance_rent_usages(id,period_id,invoice_id,amount,created_at,operation_key)
                VALUES({Guid.NewGuid()},{period},{invoice},{amount},{DateTimeOffset.UtcNow},{Guid.NewGuid()})
                """);
        }
        foreach (var invoice in new[] { draft.Id, services.Id, wrongMonth.Id })
            Assert.Equal("23514", (await Assert.ThrowsAsync<PostgresException>(() => Insert(invoice, 1))).SqlState);
        draft.Status = InvoiceStatus.Final; draft.FinalizedAt = DateTimeOffset.UtcNow; draft.FinalizedByUserId = scenario.Owner;
        await archive.SaveChangesAsync();
        await Insert(draft.Id, 3000000);
        Assert.Equal("23514", (await Assert.ThrowsAsync<PostgresException>(() => Insert(draft.Id, 1))).SqlState);
        Assert.Equal("23514", (await Assert.ThrowsAsync<PostgresException>(() => runtime.Database.ExecuteSqlInterpolatedAsync($"""
            UPDATE advance_rent_usages SET amount=1 WHERE period_id={period}
            """))).SqlState);
        Assert.Equal("23514", (await Assert.ThrowsAsync<PostgresException>(() => runtime.Database.ExecuteSqlInterpolatedAsync($"""
            UPDATE advance_rent_batches SET payment_mode='Live' WHERE source_contract_id={contract.Id}
            """))).SqlState);
        Assert.Equal(3000000m, await runtime.Database.SqlQuery<decimal>($"SELECT sum(amount) AS \"Value\" FROM advance_rent_usages WHERE period_id={period}").SingleAsync());
        Assert.Equal(0, await runtime.Database.SqlQuery<int>($"SELECT count(*)::integer AS \"Value\" FROM payment_allocations WHERE target_invoice_id={draft.Id}").SingleAsync());
    }
}
