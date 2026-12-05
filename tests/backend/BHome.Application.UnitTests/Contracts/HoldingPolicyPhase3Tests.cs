using System.Text.Json;
using BHome.Application.Contracts;

namespace BHome.Application.UnitTests.Contracts;

public sealed class HoldingPolicyPhase3Tests
{
    [Theory]
    [InlineData("Testing", true, true)]
    [InlineData("Testing", false, false)]
    [InlineData("Development", true, false)]
    [InlineData("Production", true, false)]
    [InlineData("Staging", true, false)]
    public void DynamicDraftTestSwitchIsRestrictedToTesting(string environment, bool enabled, bool expected) =>
        Assert.Equal(expected, HoldingPolicyRules.DynamicDraftEnabled(environment, enabled));

    private static HoldingSettings Policy(int maximum = 15, int percentage = 30, int hours = 24) =>
        new(Guid.NewGuid(), 0, 0, "Synthetic terms", 5, DateTimeOffset.UtcNow, Guid.NewGuid(), 2, maximum, percentage, hours);

    [Theory]
    [InlineData(1, 100000, 900000)]
    [InlineData(3, 300000, 900000)]
    [InlineData(7, 700000, 900000)]
    [InlineData(9, 900000, 900000)]
    [InlineData(10, 1000000, 1000000)]
    [InlineData(15, 1500000, 1500000)]
    public void MaxFormula(int days, decimal daily, decimal required)
    {
        var q = HoldingPolicyRules.Quote(Policy(), 3000000, days);
        Assert.Equal(daily, q.DailyBasedDeposit); Assert.Equal(900000, q.MinimumDeposit);
        Assert.Equal(required, q.RequiredHoldingDeposit); Assert.Equal(30, q.DailyRentDivisor);
        Assert.Equal("MAX_DAILY_AND_MINIMUM", q.CalculationRule);
    }

    [Theory]
    [InlineData(3000001, 1, 5, 150000)]
    [InlineData(3000001, 10, 5, 1000000)]
    [InlineData(3000005, 1, 10, 300001)]
    [InlineData(3000001, 1, 100, 3000001)]
    [InlineData(3000001, 30, 5, 3000001)]
    public void RoundsOnlyFinalVndAndNeverExceedsMain(decimal rent, int days, int percent, decimal expected)
    {
        var q = HoldingPolicyRules.Quote(Policy(30, percent), rent, days);
        Assert.Equal(expected, q.RequiredHoldingDeposit);
        Assert.InRange(q.RequiredHoldingDeposit, 1, rent);
        Assert.Equal("AwayFromZero", q.RoundingRule);
    }

    [Theory]
    [InlineData(0)]
    [InlineData(-1)]
    [InlineData(16)]
    public void RejectsDaysRatherThanClamping(int days) => Assert.Throws<ContractException>(() => HoldingPolicyRules.Quote(Policy(), 3000000, days));

    [Theory]
    [InlineData(0)]
    [InlineData(-1)]
    [InlineData(0.5)]
    [InlineData(1000000000000000000)]
    public void RejectsInvalidRent(decimal rent) => Assert.Throws<ContractException>(() => HoldingPolicyRules.Quote(Policy(), rent, 7));

    [Theory]
    [InlineData(0, 30, 24)]
    [InlineData(31, 30, 24)]
    [InlineData(15, 4, 24)]
    [InlineData(15, 101, 24)]
    [InlineData(15, 30, 36)]
    public void RejectsInvalidPolicy(int days, int percentage, int hours) => Assert.Throws<ContractException>(() => HoldingPolicyRules.Validate(days, percentage, hours));

    [Theory]
    [InlineData(12)]
    [InlineData(24)]
    [InlineData(48)]
    [InlineData(72)]
    public void AcceptsSupportedPaymentHours(int hours) => HoldingPolicyRules.Validate(30, 5, hours);

    [Fact]
    public void TermsOnlyPreservesDynamicAndLegacyDoesNotUpgrade()
    {
        var current = Policy();
        var next = HoldingPolicyRules.Next(current, current.OwnerUserId, new("New terms", 5), current.OwnerUserId, DateTimeOffset.UtcNow);
        Assert.Equal(2, next.PolicySchemaVersion); Assert.Equal(15, next.MaxHoldingDays);
        Assert.Equal(30, next.MinimumDepositPercentage); Assert.Equal(24, next.PaymentDeadlineHours);
        var legacy = HoldingPolicyRules.Next(null, current.OwnerUserId, new("Legacy", 0), current.OwnerUserId, DateTimeOffset.UtcNow);
        Assert.Equal(1, legacy.PolicySchemaVersion); Assert.Equal(1, legacy.HoldingMonths); Assert.Equal(1m, legacy.DepositRentMonths);
        Assert.Null(legacy.MaxHoldingDays);
    }

    [Fact]
    public void PartialOptInRejectedAndDynamicDraftAlwaysDisabled()
    {
        var p = Policy();
        Assert.Throws<ContractException>(() => HoldingPolicyRules.Next(p, p.OwnerUserId, new("Terms", 5, MaxHoldingDays: 10), p.OwnerUserId, DateTimeOffset.UtcNow));
        Assert.Throws<ContractException>(() => HoldingPolicyRules.Quote(p, 3000000, null));
        var e = Assert.Throws<ContractException>(() => HoldingPolicyRules.RequireDraftLifecycleReady(false));
        Assert.Contains("dynamic_holding_lifecycle_not_ready", e.Message);
    }

    [Fact]
    public void SnapshotRoundtripDoesNotReadMutablePolicy()
    {
        var settings = Policy(); var snapshot = HoldingPolicyRules.Quote(settings, 3000000, 7);
        var json = JsonSerializer.Serialize(snapshot);
        _ = HoldingPolicyRules.Next(settings, settings.OwnerUserId, new("Changed", 5, 30, 100, 72), settings.OwnerUserId, DateTimeOffset.UtcNow);
        Assert.Equal(snapshot, JsonSerializer.Deserialize<HoldingPolicySnapshot>(json));
        Assert.Contains("\"900000\"", json);
        Assert.Equal(2100000, snapshot.MonthlyRent - snapshot.RequiredHoldingDeposit);
        Assert.Equal(5100000, snapshot.MonthlyRent * 2 - snapshot.RequiredHoldingDeposit);
    }

    [Fact]
    public void DynamicTermsAreHashBoundAndSnapshotTamperingIsRejected()
    {
        var p = Policy();
        var c = new BHome.Domain.TenantContracts.Contract
        {
            Kind = BHome.Domain.TenantContracts.ContractKind.Holding,
            RentAmount = 3000000,
            RequiredDeposit = 900000,
            TenantUserId = Guid.NewGuid(),
            Terms = p.Terms
        };
        HoldingPriceCharge[] charges = [new(Guid.NewGuid(), "RENT", (int)BHome.Domain.PropertyManagement.ChargeCategory.Rent,
            (int)BHome.Domain.PropertyManagement.ChargingMethod.FixedPerRoomPerMonth, 3000000, new(2026, 12, 4), null, 1)];
        var snapshot = new HoldingPriceSnapshot(c.RentAmount, c.RequiredDeposit, default, default, default, "Fixture", DateTimeOffset.UtcNow, charges);
        var document = new ContractDocument(c.Id, c.RoomId, c.OwnerSignerId, c.TenantUserId.Value, c.RepresentativeResidentId,
            [], default, default, c.RentAmount, c.RequiredDeposit, null, 0, c.Terms, "")
        { AgreedCharges = charges };
        Assert.DoesNotContain("HoldingPolicy", JsonSerializer.Serialize(document));
        var policy = HoldingPolicyRules.Quote(p, 3000000, 7);
        c.AgreedPriceSnapshot = JsonSerializer.Serialize(snapshot with { HoldingPolicy = policy });
        Assert.Equal(policy, ContractChargeSnapshot.Read(c).HoldingPolicy);
        var hash = ContractDocumentSnapshot.Hash(document with { HoldingPolicy = policy });
        Assert.NotEqual(hash, ContractDocumentSnapshot.Hash(document));
        Assert.NotEqual(hash, ContractDocumentSnapshot.Hash(document with { HoldingPolicy = HoldingPolicyRules.Quote(p, 3000000, 1) }));
        c.AgreedPriceSnapshot = JsonSerializer.Serialize(snapshot with { HoldingPolicy = policy with { HoldingDays = 1 } });
        Assert.Throws<ContractException>(() => ContractChargeSnapshot.Read(c));
    }

    [Fact]
    public void AbsentSchemaInHistoricalJsonRemainsCalendarMonthPolicy()
    {
        var p = Policy();
        var json = JsonSerializer.Serialize(new { p.OwnerUserId, HoldingMonths = 1, DepositRentMonths = 1m, p.Terms, p.Version, p.UpdatedAt, p.UpdatedByUserId });
        var legacy = JsonSerializer.Deserialize<HoldingSettings>(json)!;
        Assert.Equal(1, legacy.PolicySchemaVersion); Assert.Null(legacy.MaxHoldingDays);
        Assert.Equal(1, legacy.HoldingMonths);
    }
}
