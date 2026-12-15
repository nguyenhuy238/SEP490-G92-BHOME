namespace BHome.IntegrationTests.Compact24;

public sealed class HoldingPaidExpiryPhase21Tests
{
    [CompactPostgresFact]
    public async Task Phase21PaidInitialRentExpiresToReviewWithoutRefundOrActivation()
    {
        await using var fixture = new Compact24Fixture();
        await fixture.InitializeAsync();
        await new AnonymousSigningTests(fixture).AnonymousHoldingWorkflow(ownerSession: true, deferredContacts: true,
            qrPreview: true, configuredPolicy: true, rentPaymentPeriods: 2, expireLinkedMainSigned: true, expiryScenario: "funded");
    }
}
