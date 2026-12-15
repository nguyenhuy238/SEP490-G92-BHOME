using BHome.IntegrationTests.Compact24;

namespace BHome.IntegrationTests.Ocr;

// Reuse business assertions with real PostgreSQL and explicit storage substitute.
// Verify manual capture and evidence persistence.
[Trait("Category", "CompactPostgres")]
public sealed class CompactMeterOcrWorkflowTests
{
    private static async Task Run(Func<CaptureWorkflowTests, Task> scenario)
    {
        var fixture = new Compact24WorkflowFixture();
        await fixture.InitializeAsync();
        try { await scenario(new CaptureWorkflowTests(fixture.Capture)); }
        finally { await fixture.DisposeAsync(); }
    }

    [CompactPostgresFact] public Task ConfirmationEvidenceAndReplay() => Run(t => t.ConfirmMeterWorkflowAsync(verifyMinioObject: false));
}
