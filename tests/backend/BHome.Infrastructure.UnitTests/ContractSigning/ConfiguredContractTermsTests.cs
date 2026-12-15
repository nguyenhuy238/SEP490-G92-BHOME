using BHome.Application.Contracts;
using BHome.Domain.TenantContracts;

namespace BHome.Infrastructure.UnitTests.ContractSigning;

public sealed class ConfiguredContractTermsTests
{
    [Fact]
    public void MainTermsResolveBackendDatesMoneyAndPeriods()
    {
        var result = ConfiguredContractTerms.Resolve(
            "Từ {{Contract.StartDate}} đến {{Contract.EndDate}}; thuê {{Contract.MonthlyRent}}; cọc {{Contract.SecurityDeposit}}; trả {{Contract.RentPaymentPeriods}} kỳ.",
            ContractKind.Main, new(2026, 12, 9), new(2027, 6, 9), 3000000m, 3000000m, 2);
        Assert.Equal("Từ 09/12/2026 đến 09/06/2027; thuê 3.000.000; cọc 3.000.000; trả 2 kỳ.", result);
    }

    [Fact]
    public void HoldingTermsUseHoldingDepositNotSecurityDeposit()
    {
        Assert.Equal("Giữ chỗ 750.000", ConfiguredContractTerms.Resolve("Giữ chỗ {{Holding.DepositAmount}}",
            ContractKind.Holding, new(2026, 12, 9), new(2027, 1, 9), 3000000m, 750000m));
    }

    [Theory]
    [InlineData("{{Unknown.Field}}")]
    [InlineData("{{Contract.Terms}}")]
    [InlineData("{{Owner.CitizenNumber}}")]
    [InlineData("{{Signature.Owner}}")]
    [InlineData("{{Holding.DepositAmount}}")]
    [InlineData("{{Contract.MonthlyRent|script}}")]
    [InlineData("{{Contract.MonthlyRent}")]
    public void RejectsUnknownRecursiveCrossKindAndMalformedVariables(string terms)
    {
        Assert.Equal("contract_configuration_placeholder_invalid",
            Assert.Throws<ContractException>(() => ConfiguredContractTerms.Validate(terms, ContractKind.Main)).Code);
    }
}
