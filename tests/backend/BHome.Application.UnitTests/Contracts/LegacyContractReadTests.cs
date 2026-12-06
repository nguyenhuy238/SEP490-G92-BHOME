using BHome.Domain.TenantContracts;

namespace BHome.Application.UnitTests.Contracts;

public sealed partial class ContractServiceTests
{
    [Theory]
    [InlineData(ContractKind.Main)]
    [InlineData(ContractKind.Holding)]
    [InlineData(ContractKind.Renewal)]
    public async Task LegacyContractCanBeReadWithoutManufacturingPriceOrDynamicPolicy(ContractKind kind)
    {
        var rig = new Rig();
        var contract = await rig.Create();
        contract.Kind = kind;
        contract.AgreedPriceSnapshot = "{}";
        var view = await rig.Service.GetAsync(contract.Id, default);
        Assert.Equal(contract.Id, view.Id);
        Assert.Null(view.AgreedCharges);
        Assert.Equal(1, view.PolicySchemaVersion);
        Assert.Null(view.HoldingDays);
        Assert.Null(view.PaymentDeadlineHours);
        Assert.Equal("{}", contract.AgreedPriceSnapshot);
    }

    [Theory]
    [InlineData(ContractStatus.Cancelled)]
    [InlineData(ContractStatus.Expired)]
    public async Task SigningSyncReturnsTerminalStateWithoutPollingOrReopening(ContractStatus status)
    {
        var rig = new Rig();
        var contract = await rig.Create();
        contract.Status = status;
        contract.AgreedPriceSnapshot = "{}";
        var view = await rig.Service.SyncSigningAsync(contract.Id, default);
        Assert.Equal(status.ToString(), view.Status);
        Assert.Equal(status, contract.Status);
        Assert.Empty(contract.Signatures);
    }
}
