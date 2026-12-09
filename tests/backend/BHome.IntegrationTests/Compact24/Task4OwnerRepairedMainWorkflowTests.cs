using BHome.IntegrationTests.Contracts;

namespace BHome.IntegrationTests.Compact24;

public sealed class Task4OwnerRepairedMainWorkflowTests(PropertyContractDockerFixture fixture) : IClassFixture<PropertyContractDockerFixture>
{
    [Fact]
    public Task OwnerRepairedMainFinancialLifecycle()
    {
        var root = new DirectoryInfo(AppContext.BaseDirectory);
        while (root is not null && !File.Exists(Path.Combine(root.FullName, "AGENTS.md"))) root = root.Parent;
        Assert.NotNull(root);
        return new MainDraftApiTests(fixture.Contracts).FinancialAcceptance("ordinary", ownerTemplatePath:
            Path.Combine(root.FullName, "docs/contract-template-final-acceptance/evidence/followup-retry/01-guided-copy.docx"));
    }

    [Fact]
    public Task SingleOwnerConfirmedTemplateRejectsStaffTenantAndAnonymousAccess() => new MainDraftApiTests(fixture.Contracts).Task4CrossOwnerTemplateAccessIsRejected();

    [Fact]
    public Task OwnerRepairedMainWithConfiguredCalendar()
    {
        var root = new DirectoryInfo(AppContext.BaseDirectory);
        while (root is not null && !File.Exists(Path.Combine(root.FullName, "AGENTS.md"))) root = root.Parent;
        Assert.NotNull(root);
        return new MainDraftApiTests(fixture.Contracts).DynamicMainDraftPinsCustomVersionAndUsesRealPdf(templatePath:
            Path.Combine(root.FullName, "docs/contract-template-final-acceptance/evidence/followup-retry/01-guided-copy.docx"), configureCalendar: true);
    }

    [Fact]
    public Task OwnerRepairedMainThroughActualDraftBindingAndPdf()
    {
        var root = new DirectoryInfo(AppContext.BaseDirectory);
        while (root is not null && !File.Exists(Path.Combine(root.FullName, "AGENTS.md"))) root = root.Parent;
        Assert.NotNull(root);
        return new MainDraftApiTests(fixture.Contracts).DynamicMainDraftPinsCustomVersionAndUsesRealPdf(templatePath:
            Path.Combine(root.FullName, "docs/contract-template-final-acceptance/evidence/followup-retry/01-guided-copy.docx"), configureCalendar: true);
    }
}
