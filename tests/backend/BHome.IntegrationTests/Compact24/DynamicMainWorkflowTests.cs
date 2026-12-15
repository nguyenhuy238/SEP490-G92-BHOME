using BHome.IntegrationTests.Contracts;
namespace BHome.IntegrationTests.Compact24;
public sealed class DynamicMainWorkflowTests(PropertyContractDockerFixture fixture) : IClassFixture<PropertyContractDockerFixture>
{
    [Theory]
    [InlineData(1)]
    [InlineData(3)]
    public Task MainDraftPinsVersionAndRendersRealPdf(int rentPaymentPeriods) => new MainDraftApiTests(fixture.Contracts).DynamicMainDraftPinsCustomVersionAndUsesRealPdf(rentPaymentPeriods);
}
