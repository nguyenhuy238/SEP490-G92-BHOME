using BHome.IntegrationTests.Contracts;
namespace BHome.IntegrationTests.Compact24;
public sealed class DynamicMainWorkflowTests(PropertyContractDockerFixture fixture) : IClassFixture<PropertyContractDockerFixture>
{
    [Fact]
    public Task MainDraftPinsVersionAndRendersRealPdf() => new MainDraftApiTests(fixture.Contracts).DynamicMainDraftPinsCustomVersionAndUsesRealPdf();
}
