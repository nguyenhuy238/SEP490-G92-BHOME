using System.Text.Json;
using BHome.Application.Contracts;
using BHome.Domain.IdentityAccess;
using BHome.Domain.TenantContracts;
using NSubstitute;

namespace BHome.Application.UnitTests.Contracts;

public sealed partial class ContractServiceTests
{
    [Theory]
    [InlineData(Roles.Owner, false)]
    [InlineData(Roles.Staff, true)]
    [InlineData(Roles.Tenant, false)]
    public async Task HistoricalHoldingFinancialDispositionIsMaskedForStaff(string role, bool masked)
    {
        var rig = new Rig();
        var contract = await rig.Create();
        var disposition = new HoldingExpiryDisposition(HoldingExpiryDisposition.RecordKind, contract.Id, null,
            600000, 1500000, 3000000, 4500000, true, "PendingManualReview", DateTimeOffset.UtcNow, [], []);
        rig.Repo.SettlementReviewsAsync(contract.Id, default).Returns(Task.FromResult<IReadOnlyList<ContractSettlementReview>>(
            [new() { ContractId = contract.Id, Decision = HoldingExpiryDisposition.Decision,
                FinancialSnapshot = JsonSerializer.Serialize(disposition) }]));
        rig.Staff.IsAssignedAsync(default, default, default).ReturnsForAnyArgs(true);
        rig.User.Role = role;
        if (role == Roles.Tenant) rig.User.UserId = contract.TenantUserId;
        var view = await rig.Service.GetAsync(contract.Id, default);
        if (masked) Assert.Null(view.HoldingExpiry);
        else
        {
            Assert.NotNull(view.HoldingExpiry);
            Assert.Equal(contract.Id, view.HoldingExpiry.HoldingContractId);
            Assert.Equal(600000, view.HoldingExpiry.ForfeitedHolding);
            Assert.Equal(4500000, view.HoldingExpiry.RefundOrReviewRequired);
        }
    }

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
        Assert.Null(view.HoldingDays);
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
