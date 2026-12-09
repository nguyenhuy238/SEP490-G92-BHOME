using BHome.IntegrationTests.Contracts;

namespace BHome.IntegrationTests.Compact24;

public sealed class Task5OwnerRepairedWorkflowTests(PropertyContractDockerFixture fixture) : IClassFixture<PropertyContractDockerFixture>
{
    [Fact]
    public Task PinnedHistoricalWrongSemanticCannotRenderNewDocument() =>
        new MainDraftApiTests(fixture.Contracts).DynamicMainDraftPinsCustomVersionAndUsesRealPdf(probePinnedLegacy: true);

    [Fact]
    public Task MissingCalendarGuidanceUsesActualOwnerWeb()
    {
        var root = new DirectoryInfo(AppContext.BaseDirectory);
        while (root is not null && !File.Exists(Path.Combine(root.FullName, "AGENTS.md"))) root = root.Parent;
        return new MainDraftApiTests(fixture.Contracts).FinancialAcceptance("ordinary", ownerTemplatePath:
            Path.Combine(root!.FullName, "docs/contract-template-final-acceptance/evidence/followup-retry/01-guided-copy.docx"), missingDataBrowser: true);
    }
    [Theory]
    [InlineData("01")]
    [InlineData("03")]
    [InlineData("10")]
    public Task ExactOwnerCopyFullLifecycle(string id)
    {
        var root = new DirectoryInfo(AppContext.BaseDirectory);
        while (root is not null && !File.Exists(Path.Combine(root.FullName, "AGENTS.md"))) root = root.Parent;
        return new MainDraftApiTests(fixture.Contracts).FinancialAcceptance("ordinary", ownerTemplatePath:
            Path.Combine(root!.FullName, $"docs/contract-template-final-acceptance/evidence/followup-retry/{id}-guided-copy.docx"));
    }
}
