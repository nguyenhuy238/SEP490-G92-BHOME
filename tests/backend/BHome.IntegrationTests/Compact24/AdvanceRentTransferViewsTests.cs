using System.Net;
using System.Net.Http.Json;
using BHome.Application.PaymentsDebt;
using BHome.Application.PropertyManagement;
using Microsoft.Extensions.DependencyInjection;

namespace BHome.IntegrationTests.Compact24;

public sealed partial class SePayIntegrationTests
{
    [CompactPostgresTheory]
    [InlineData(12100000, 0)]
    [InlineData(13100000, 1000000)]
    public async Task AdvanceRentTransferDetailAndListAggregateDepositAndRentWithoutDuplicatingReceipt(
        decimal received, decimal excess)
    {
        await using var scenario = await Create();
        var contract = await AdvanceContract(scenario);
        using var owner = await scenario.Client(scenario.Owner);
        var instructions = await owner.PostAsync($"/api/v1/contracts/{contract.Id}/initial-payment/transfer-instructions", null);
        instructions.EnsureSuccessStatusCode();
        var quote = (await instructions.Content.ReadFromJsonAsync<MainInitialPaymentView>())!;
        (await scenario.Send(received, code: quote.TransferReference)).EnsureSuccessStatusCode();
        await using var scope = scenario.Host.Services.CreateAsyncScope();
        var summary = (await scope.ServiceProvider.GetRequiredService<IAdvanceRentPayments>().ReadAsync(contract.Id, true, default))!;
        var receipt = Assert.IsType<Guid>(summary.SourcePaymentId);
        var detail = (await owner.GetFromJsonAsync<TransferView>($"/api/v1/payment-transactions/{receipt}"))!;
        Assert.Equal(12100000m, detail.AllocatedAmount);
        Assert.Equal(excess, detail.UnallocatedAmount);
        Assert.Equal(received, detail.AllocatedAmount + detail.UnallocatedAmount);
        Assert.Equal(contract.Id, detail.AllocatedDepositContractId);
        var page = (await owner.GetFromJsonAsync<PagedResult<TransferView>>(
            $"/api/v1/payment-transactions?LocationId={scenario.Location}&RoomId={contract.RoomId}&DepositContractId={contract.Id}"))!;
        Assert.Equal(1, page.TotalCount);
        var listed = Assert.Single(page.Items);
        Assert.Equal(receipt, listed.Id);
        Assert.Equal(detail.AllocatedAmount, listed.AllocatedAmount);
        Assert.Equal(detail.UnallocatedAmount, listed.UnallocatedAmount);
        Assert.Equal(contract.Id, listed.AllocatedDepositContractId);
        using var tenant = await scenario.Client(scenario.Tenants[0]);
        Assert.Equal(HttpStatusCode.Forbidden, (await tenant.GetAsync($"/api/v1/payment-transactions/{receipt}")).StatusCode);
    }
}
