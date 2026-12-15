namespace BHome.IntegrationTests.Compact24;

public sealed class FinancialClauseHoldingAcceptanceTests(Compact24Fixture fixture) : IClassFixture<Compact24Fixture>
{
    [CompactPostgresFact]
    public Task HoldingConversionFinancialClauseSurvivesSigningAndActivation() => new AnonymousSigningTests(fixture)
        .AnonymousHoldingWorkflow(ownerSession: true, deferredContacts: true, qrPreview: true, dynamicMain: true, finalFinancialAcceptance: true);
}
