using System.Text.Json;
using BHome.Application.Contracts;
using BHome.Domain.PropertyManagement;
using BHome.Domain.TenantContracts;

namespace BHome.Application.UnitTests.Contracts;

// The 06/12/2026 merge decision keeps the configurable daily percentage and
// completed lifecycle from member/QHuy. No environment-only creation gate applies.
public sealed class HoldingPolicyPhase3Tests
{
    [Theory]
    [InlineData(1, 50000, 600000)]
    [InlineData(7, 350000, 600000)]
    [InlineData(12, 600000, 600000)]
    [InlineData(13, 650000, 650000)]
    [InlineData(15, 750000, 750000)]
    public void MaxFormulaIncludesConfiguredDailyPercentage(int days, decimal byDays, decimal required)
    {
        var q = new HoldingPolicyFields(15, 20, 50, 36).Calculate(3000000, days);
        Assert.Equal(byDays, q.Daily);
        Assert.Equal(600000, q.Minimum);
        Assert.Equal(required, q.Deposit);
    }

    [Theory]
    [InlineData(3000001, 1, 5, 150000)]
    [InlineData(3000001, 10, 5, 1000000)]
    [InlineData(3000005, 1, 10, 300001)]
    [InlineData(3000001, 1, 100, 3000001)]
    [InlineData(3000001, 30, 5, 3000001)]
    public void RoundsFinalVndAndNeverExceedsMain(decimal rent, int days, int percent, decimal expected)
    {
        var q = new HoldingPolicyFields(30, percent, 100, 24).Calculate(rent, days);
        Assert.Equal(expected, q.Deposit);
        Assert.InRange(q.Deposit, 1, rent);
    }

    [Theory]
    [InlineData(0)]
    [InlineData(-1)]
    [InlineData(16)]
    public void RejectsDaysRatherThanClamping(int days) =>
        Assert.Throws<ContractException>(() => HoldingPolicyFields.Defaults.Calculate(3000000, days));

    [Theory]
    [InlineData(0)]
    [InlineData(-1)]
    public void RejectsNonPositiveRent(decimal rent) =>
        Assert.Throws<ContractException>(() => HoldingPolicyFields.Defaults.Calculate(rent, 7));

    [Theory]
    [InlineData(0, 30, 50, 24)]
    [InlineData(31, 30, 50, 24)]
    [InlineData(15, 4, 50, 24)]
    [InlineData(15, 101, 50, 24)]
    [InlineData(15, 30, -1, 24)]
    [InlineData(15, 30, 101, 24)]
    [InlineData(15, 30, 50, 0)]
    public void RejectsInvalidPolicy(int days, int minimum, int daily, int hours) =>
        Assert.False(new HoldingPolicyFields(days, minimum, daily, hours).Valid());

    [Theory]
    [InlineData(1)]
    [InlineData(12)]
    [InlineData(24)]
    [InlineData(36)]
    [InlineData(48)]
    [InlineData(72)]
    public void AcceptsCustomPositivePaymentHours(int hours) =>
        Assert.True(new HoldingPolicyFields(30, 5, 50, hours).Valid());

    [Fact]
    public void ZeroDailyPercentageStillRequiresMinimumDeposit()
    {
        var q = new HoldingPolicyFields(30, 20, 0, 24).Calculate(3000000, 30);
        Assert.Equal(0, q.Daily);
        Assert.Equal(600000, q.Deposit);
    }

    [Fact]
    public void SnapshotRoundtripDoesNotReadMutablePolicy()
    {
        var policy = new HoldingPolicyFields(15, 20, 50, 36);
        var q = policy.Calculate(3000000, 15);
        var snapshot = new HoldingPolicySnapshot(policy, 15, DateTimeOffset.UtcNow.AddDays(15), q.Minimum, q.Daily, 3000000);
        var json = JsonSerializer.Serialize(snapshot);
        _ = policy with { MinDepositPercent = 100 };
        Assert.Equal(snapshot, JsonSerializer.Deserialize<HoldingPolicySnapshot>(json));
        Assert.Equal(2250000, snapshot.ExpectedSecurityDeposit - q.Deposit);
    }

    [Fact]
    public void ConfiguredTermsAreHashBoundAndSnapshotTamperingIsRejected()
    {
        var expiry = DateTimeOffset.UtcNow.AddDays(15);
        var policy = new HoldingPolicySnapshot(new(15, 20, 50, 36), 15, expiry, 600000, 750000, 3000000);
        var c = new Contract
        {
            Kind = ContractKind.Holding,
            RentAmount = 3000000,
            RequiredDeposit = 750000,
            TenantUserId = Guid.NewGuid(),
            Terms = "Synthetic terms",
            HoldingExpiryAt = expiry
        };
        HoldingPriceCharge[] charges = [new(Guid.NewGuid(), "RENT", (int)ChargeCategory.Rent,
            (int)ChargingMethod.FixedPerRoomPerMonth, 3000000, new(2026, 12, 6), null, 1)];
        var snapshot = new HoldingPriceSnapshot(c.RentAmount, c.RequiredDeposit, default, default, expiry,
            "Fixture", DateTimeOffset.UtcNow, charges)
        { HoldingPolicy = policy };
        c.AgreedPriceSnapshot = JsonSerializer.Serialize(snapshot);
        Assert.Equal(policy, ContractChargeSnapshot.Read(c).HoldingPolicy);
        var document = new ContractDocument(c.Id, c.RoomId, c.OwnerSignerId, c.TenantUserId!.Value, c.RepresentativeResidentId,
            [], default, default, c.RentAmount, c.RequiredDeposit, null, 0, c.Terms, "")
        { AgreedCharges = charges, HoldingPolicy = policy };
        var hash = ContractDocumentSnapshot.Hash(document);
        Assert.NotEqual(hash, ContractDocumentSnapshot.Hash(document with { HoldingPolicy = null }));
        c.AgreedPriceSnapshot = JsonSerializer.Serialize(snapshot with { HoldingPolicy = policy with { HoldingDays = 1 } });
        Assert.Throws<ContractException>(() => ContractChargeSnapshot.Read(c));
    }

    [Fact]
    public void HistoricalJsonRemainsCalendarMonthPolicy()
    {
        var json = JsonSerializer.Serialize(new
        {
            OwnerUserId = Guid.NewGuid(),
            HoldingMonths = 1,
            DepositRentMonths = 1m,
            Terms = "Synthetic terms",
            Version = 1,
            UpdatedAt = DateTimeOffset.UtcNow,
            UpdatedByUserId = Guid.NewGuid()
        });
        var legacy = JsonSerializer.Deserialize<HoldingSettings>(json)!;
        Assert.True(legacy.IsLegacyPolicy);
        Assert.Null(legacy.MaxHoldingDays);
        Assert.Equal(1, legacy.HoldingMonths);
    }
}
