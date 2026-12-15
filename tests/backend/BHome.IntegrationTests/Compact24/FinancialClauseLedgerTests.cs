using System.Net.Http.Json;
using System.Text.Json;
using BHome.Application.Contracts;
using BHome.Application.PaymentsDebt;
using BHome.Domain.TenantContracts;
using BHome.Infrastructure.Persistence;
using BHome.Infrastructure.Persistence.Compact24;
using BHome.Infrastructure.Modules.PropertyManagement.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace BHome.IntegrationTests.Compact24;

public sealed partial class SePayIntegrationTests
{
    [CompactPostgresFact]
    public async Task FinancialClauseReadsSharedVerifiedLedgerWithoutWritingAndRejectsSourceDeparture()
    {
        await using var scenario = await Create(); var source = await AdvanceContract(scenario, 1);
        using var owner = await scenario.Client(scenario.Owner);
        var response = await owner.PostAsync($"/api/v1/contracts/{source.Id}/initial-payment/transfer-instructions", null);
        Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync());
        var order = (await response.Content.ReadFromJsonAsync<MainInitialPaymentView>())!;
        (await scenario.Send(3100000, code: order.TransferReference)).EnsureSuccessStatusCode();
        await using var scope = scenario.Host.Services.CreateAsyncScope(); var archive = scope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
        var runtime = scope.ServiceProvider.GetRequiredService<BHomePersistenceContext>();
        var paid = await archive.Set<Contract>().SingleAsync(c => c.Id == source.Id); paid.Status = ContractStatus.Active; paid.ActivatedAt = DateTimeOffset.UtcNow; paid.ActivatedByUserId = scenario.Owner; await archive.SaveChangesAsync();
        var newcomer = await AdvanceContract(scenario, 1, source.RoomId, 1);
        var financial = scope.ServiceProvider.GetRequiredService<IMainContractFinancialClauses>();
        async Task<string> LedgerFingerprint() => await runtime.Database.SqlQuery<string>($"""
            SELECT jsonb_build_object('payments',(SELECT count(*) FROM payments),'allocations',(SELECT count(*) FROM payment_allocations),
            'orders',(SELECT count(*) FROM operational_tasks WHERE task_data->>'recordType'='MainInitialPaymentV1'))::text AS "Value"
            """).SingleAsync();
        var before = await LedgerFingerprint(); var captured = await financial.CaptureAsync(newcomer, default);
        Assert.Equal("SharedSatisfied", captured.Kind); Assert.Equal(0, captured.Facts.CheckoutOutstanding);
        Assert.Contains(captured.Facts.Sources, s => s.ContractId == source.Id && !s.LegacyWithoutReceipt);
        Assert.Equal(before, await LedgerFingerprint()); Assert.DoesNotContain("Bên thuê đã thanh toán", captured.Text);
        var c = await archive.Set<Contract>().SingleAsync(c => c.Id == newcomer.Id);
        c.AgreedPriceSnapshot = JsonSerializer.Serialize(new HoldingPriceSnapshot(c.RentAmount, c.RequiredDeposit, c.StartDate, c.EndDate, default, "Synthetic", DateTimeOffset.UtcNow,
            [new(Guid.NewGuid(), "RENT", 0, 0, c.RentAmount, c.StartDate, null, 1)])
        { SnapshotVersion = 1, FinancialClause = captured });
        // Use the actual RENT enum values, independent of their numeric encoding.
        var snapshot = JsonSerializer.Deserialize<HoldingPriceSnapshot>(c.AgreedPriceSnapshot)!;
        c.AgreedPriceSnapshot = JsonSerializer.Serialize(snapshot with { Charges = [snapshot.Charges[0] with { Category = (int)BHome.Domain.PropertyManagement.ChargeCategory.Rent, Method = (int)BHome.Domain.PropertyManagement.ChargingMethod.FixedPerRoomPerMonth }] });
        await archive.SaveChangesAsync();
        var native = await NativeContractSnapshot.LoadAsync((Compact24DbContext)runtime, c.Id, default); Assert.NotNull(native);
        await financial.ValidateAsync(native!, false, default);
        paid.ActualEndDate = source.StartDate; paid.Status = ContractStatus.Terminated; await archive.SaveChangesAsync();
        Assert.Equal("financial_clause_source_changed", (await Assert.ThrowsAsync<ContractException>(() => financial.ValidateAsync(native!, false, default))).Code);
        Assert.Equal(before, await LedgerFingerprint());
    }
}
