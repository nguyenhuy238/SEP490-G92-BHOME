using BHome.IntegrationTests.PaymentsDebt;
namespace BHome.IntegrationTests.Compact24;
public sealed class MainWholeExcessRegressionTests
{
    private static async Task Run(bool external)
    {
        var fixture = new Compact24WorkflowFixture(); await fixture.InitializeAsync();
        try { await new PaymentLedgerTests(fixture.Capture).MainWholeExcessRemainsRefundableWhileClosureIsBlocked(external); }
        finally { await fixture.DisposeAsync(); }
    }
    [CompactPostgresFact] public Task MainDepositWholeExcessReturnsToResidentBeforeClosure() => Run(false);
    [CompactPostgresFact] public Task MainDepositWholeExcessReturnsToExternalPayerBeforeClosure() => Run(true);
    [CompactPostgresFact]
    public async Task CancelledMainCanReturnAnAccidentalReceiptBeforeAnyAccountExists()
    {
        var fixture = new Compact24WorkflowFixture(); await fixture.InitializeAsync();
        try { await new PaymentLedgerTests(fixture.Capture).ClosedDepositExcessCanReturnToVerifiedResidentWithoutAnAccount(true); }
        finally { await fixture.DisposeAsync(); }
    }
}
