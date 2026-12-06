using BHome.Application.Contracts;
using BHome.Domain.TenantContracts;

namespace BHome.Infrastructure.UnitTests.ContractSigning;

public sealed class LegacyHoldingDetectionTests
{
    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("{}")]
    public void LegacySnapshotDoesNotEnterDynamicLifecycleButStillRequiresExplicitPricing(string? snapshot)
    {
        var contract = new Contract { Kind = ContractKind.Holding, AgreedPriceSnapshot = snapshot! };
        Assert.Null(HoldingPaymentDeadline.ViewHoldingDays(contract));
        Assert.Throws<ContractException>(() => ContractChargeSnapshot.Read(contract));
    }

    [Fact]
    public void MalformedHoldingSnapshotIsRejectedInsteadOfTreatedAsLegacy()
    {
        var contract = new Contract { Kind = ContractKind.Holding, AgreedPriceSnapshot = "{invalid" };
        Assert.Throws<ContractException>(() => ContractChargeSnapshot.Read(contract));
    }
}
