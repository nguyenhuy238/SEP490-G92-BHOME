using System.Text.Json;
using BHome.Application.Contracts;
namespace BHome.Application.UnitTests.Contracts;

public sealed class HoldingExpiryDispositionTests
{
    [Theory]
    [InlineData(0, 0, 0)]
    [InlineData(2400000, 0, 2400000)]
    [InlineData(2400000, 3000000, 5400000)]
    public void ExpiryKeepsForfeitedHoldingSeparateFromAdditionalFunds(decimal deposit, decimal rent, decimal pending)
    {
        var value = new HoldingExpiryDisposition(HoldingExpiryDisposition.RecordKind, Guid.NewGuid(), Guid.NewGuid(),
            600000, deposit, rent, pending, true, pending == 0 ? "Forfeited" : "PendingManualReview",
            DateTimeOffset.UtcNow, [Guid.NewGuid()], [Guid.NewGuid()]);
        var restored = HoldingExpiryDisposition.Read(JsonSerializer.Serialize(value));
        Assert.NotNull(restored);
        Assert.Equal(600000, restored.ForfeitedHolding);
        Assert.Equal(pending, restored.RefundOrReviewRequired);
        Assert.Equal(deposit, restored.AdditionalDeposit); Assert.Equal(rent, restored.InitialRent);
        Assert.Null(HoldingExpiryDisposition.Read(JsonSerializer.Serialize(value with { RefundOrReviewRequired = pending + 1 })));
    }
}
