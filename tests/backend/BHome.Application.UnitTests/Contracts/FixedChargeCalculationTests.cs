using System.Text.Json;
using BHome.Application.Billing;
using BHome.Application.PropertyManagement;
using BHome.Domain.Billing;
using BHome.Domain.PropertyManagement;

namespace BHome.Application.UnitTests.Contracts;

public sealed class FixedChargeCalculationTests
{
    [Fact]
    public void ContractServicesKeepExactCrossMonthRangeAndAreNotChargedAgainAtSettlement()
    {
        var from = new DateOnly(2026, 12, 25);
        var through = new DateOnly(2027, 1, 24);
        var fee = Rent with { Category = ChargeCategory.ServiceFee, ChargeCode = "CLEANING", Method = ChargingMethod.FixedPerPersonPerMonth, Rate = 100000 };
        var schedule = new BillingSchedule { PartialMonth = PartialMonthRule.FullMonth };
        var people = PersonMonthOccupancy.ForRoomCapacity(3, 31);
        var invoice = FixedChargeCalculation.CalculateContractService(from, through, fee, schedule, "signed", [], people);
        Assert.Equal(300000m, invoice.Amount);
        Assert.Equal(from, invoice.Source.BillingPeriod);
        Assert.Equal(31, invoice.Source.PeriodDays);
        var settlement = FixedChargeCalculation.CalculateContractService(from, through, fee, schedule, "signed",
            [new(Guid.NewGuid(), invoice.Source)], people);
        Assert.Equal(0m, settlement.Amount);
        Assert.Empty(settlement.MissingInputs);
    }
    [Fact]
    public void CapacityBasedFeeIsUnchangedWhenANewOccupantJoinsAndNeverRecollected()
    {
        var fee = Rent with { Category = ChargeCategory.ServiceFee, ChargeCode = "CLEANING", Method = ChargingMethod.FixedPerPersonPerMonth, Rate = 100000 };
        var schedule = new BillingSchedule { PartialMonth = PartialMonthRule.FullMonth };
        var twoOccupants = PersonMonthOccupancy.ForRoomCapacity(3, 30);
        var initial = FixedChargeCalculation.Calculate(Period, fee, schedule, "hash", 30, [], twoOccupants);
        Assert.Equal(300000, initial.Amount); Assert.Equal(3, initial.Source.RoomCapacity);
        var threeOccupants = PersonMonthOccupancy.ForRoomCapacity(3, 30);
        var afterJoin = FixedChargeCalculation.Calculate(Period, fee, schedule, "hash", 30, [new(Guid.NewGuid(), initial.Source)], threeOccupants);
        Assert.Equal(0, afterJoin.Amount); Assert.Empty(afterJoin.MissingInputs);
        var legacy = initial.Source with { RoomCapacity = null, ResidentCount = 2, PersonDays = 60, CumulativePricedAmount = 200000 };
        var review = FixedChargeCalculation.Calculate(Period, fee, schedule, "hash", 30, [new(Guid.NewGuid(), legacy)], threeOccupants);
        Assert.Null(review.Amount); Assert.Contains("fixed_charge_policy_changed", review.MissingInputs);
    }

    private static readonly DateOnly Period = new(2026, 11, 1);
    private static readonly PolicyDto Rent = new(Guid.NewGuid(), Guid.NewGuid(), null, ChargeCategory.Rent, "RENT", "Synthetic rent",
        ChargingMethod.FixedPerRoomPerMonth, 3000000, Period, null, 1);
    [Fact]
    public void SignedRentCoverageIgnoresTheInvoiceDecimalScaleButNotTheAgreedAmountOrHash()
    {
        var signed = Rent with { Id = Guid.Empty, Version = 0 };
        var schedule = new BillingSchedule { PartialMonth = PartialMonthRule.FullMonth };
        var invoice = FixedChargeCalculation.Calculate(Period, signed with { Rate = 3000000.0000m }, schedule, "signed-hash", 30, []);
        var covered = FixedChargeCalculation.Calculate(Period, signed, schedule, "signed-hash", 30, [new(Guid.NewGuid(), invoice.Source)]);
        Assert.Empty(covered.MissingInputs); Assert.Equal(0, covered.Amount);
        Assert.Contains("fixed_charge_policy_changed", FixedChargeCalculation.Calculate(Period, signed with { Rate = 3000001m }, schedule, "signed-hash", 30, [new(Guid.NewGuid(), invoice.Source)]).MissingInputs);
        Assert.Contains("fixed_charge_policy_changed", FixedChargeCalculation.Calculate(Period, signed, schedule, "different-hash", 30, [new(Guid.NewGuid(), invoice.Source)]).MissingInputs);
    }
    [Theory]
    [InlineData(PartialMonthRule.FullMonth, 3000000)]
    [InlineData(PartialMonthRule.OccupiedCalendarDays, 1500000)]
    public void PartialMonthUsesTheExplicitPolicy(PartialMonthRule partial, decimal expected)
    {
        var result = FixedChargeCalculation.Calculate(Period, Rent, new() { PartialMonth = partial }, "synthetic-signed-hash", 15, []);
        Assert.Empty(result.MissingInputs); Assert.Equal(expected, result.Amount);
    }
    [Fact]
    public void EarlierDepartureRequiresASufficientOwnerApprovedReductionAndDoesNotRecollectIt()
    {
        var schedule = new BillingSchedule { PartialMonth = PartialMonthRule.OccupiedCalendarDays };
        var original = FixedChargeCalculation.Calculate(Period, Rent, schedule, "hash", 30, []);
        var adjustment = Guid.NewGuid();
        var pending = FixedChargeCalculation.Calculate(Period, Rent, schedule, "hash", 15, [new(Guid.NewGuid(), original.Source)]);
        Assert.Null(pending.Amount);
        var insufficient = FixedChargeCalculation.Calculate(Period, Rent, schedule, "hash", 15, [new(Guid.NewGuid(), original.Source, 1000000, [adjustment])]);
        Assert.Null(insufficient.Amount);
        var approved = FixedChargeCalculation.Calculate(Period, Rent, schedule, "hash", 15, [new(Guid.NewGuid(), original.Source, 1500000, [adjustment])]);
        Assert.Empty(approved.MissingInputs); Assert.Equal(0, approved.Amount);
        Assert.Equal(1500000, approved.Source.PolicyCalculatedAmount); Assert.Equal(3000000, approved.Source.CumulativePricedAmount);
        Assert.Equal(adjustment, Assert.Single(approved.Source.ApprovedAdjustmentIds!));
        var later = FixedChargeCalculation.Calculate(Period, Rent, schedule, "hash", 30, [new(Guid.NewGuid(), approved.Source)]);
        Assert.Empty(later.MissingInputs); Assert.Equal(0, later.Amount);
    }
    [Fact]
    public void FullMonthAlreadyPricedRemainsCoveredWhenTheActualDepartureIsEarlier()
    {
        var schedule = new BillingSchedule { PartialMonth = PartialMonthRule.FullMonth };
        var original = FixedChargeCalculation.Calculate(Period, Rent, schedule, "hash", 30, []);
        var departure = FixedChargeCalculation.Calculate(Period, Rent, schedule, "hash", 15, [new(Guid.NewGuid(), original.Source)]);
        Assert.Empty(departure.MissingInputs); Assert.Equal(0, departure.Amount);
    }
    [Fact]
    public void FurtherOccupancyChargesOnlyTheIncrementWithoutRecollectingAnApprovedDiscount()
    {
        var schedule = new BillingSchedule { PartialMonth = PartialMonthRule.OccupiedCalendarDays };
        var first = FixedChargeCalculation.Calculate(Period, Rent, schedule, "hash", 15, []);
        // Coverage stores the original policy price, not the discounted payable.
        var next = FixedChargeCalculation.Calculate(Period, Rent, schedule, "hash", 30, [new(Guid.NewGuid(), first.Source)]);
        Assert.Equal(1500000, next.Amount);
        var same = FixedChargeCalculation.Calculate(Period, Rent, schedule, "hash", 15, [new(Guid.NewGuid(), first.Source)]);
        Assert.Equal(0, same.Amount);
        var changed = FixedChargeCalculation.Calculate(Period, Rent with { Rate = 3500000 }, schedule, "hash", 30, [new(Guid.NewGuid(), first.Source)]);
        Assert.Null(changed.Amount); Assert.Contains("fixed_charge_policy_changed", changed.MissingInputs);
        var backwards = FixedChargeCalculation.Calculate(Period, Rent, schedule, "hash", 10, [new(Guid.NewGuid(), first.Source)]);
        Assert.Null(backwards.Amount);
    }

    [Fact]
    public void ContractCycleRentUsesAnniversarySourceAndSameCycleCannotBeChargedTwice()
    {
        var from = new DateOnly(2026, 12, 15);
        var through = new DateOnly(2027, 1, 14);
        var cycleId = Guid.NewGuid();
        var signed = Rent with { Id = Guid.Empty, Version = 0 };
        var schedule = new BillingSchedule { PartialMonth = PartialMonthRule.FullMonth };
        var issued = FixedChargeCalculation.CalculateContractRent(from, through, cycleId, signed,
            schedule, []);
        Assert.Equal(3000000m, issued.Amount);
        Assert.Equal(from, issued.Source.BillingPeriod);
        Assert.Equal(cycleId, issued.Source.RentCycleId);
        Assert.Equal(31, issued.Source.PeriodDays);
        Assert.Equal(31, issued.Source.OccupiedDays);
        Assert.Empty(issued.MissingInputs);

        using var stored = JsonDocument.Parse(JsonSerializer.Serialize(new
        {
            kind = "FixedChargeCoverage/v1",
            source = issued.Source
        }));
        Assert.Equal(from.ToString("yyyy-MM-dd"), stored.RootElement.GetProperty("source").GetProperty("BillingPeriod").GetString());
        Assert.Equal(cycleId.ToString(), stored.RootElement.GetProperty("source").GetProperty("RentCycleId").GetString());

        var covered = FixedChargeCalculation.CalculateContractRent(from, through, cycleId, signed,
            schedule, [new(Guid.NewGuid(), issued.Source)]);
        Assert.Equal(0m, covered.Amount);
        Assert.Equal(issued.Source.PolicyReference, covered.Source.PolicyReference);
        Assert.Empty(covered.MissingInputs);
    }

    [Fact]
    public void ContractCycleRentRejectsForeignCycleAndKeepsSignedFullPeriodPrice()
    {
        var from = new DateOnly(2028, 2, 29);
        var through = new DateOnly(2028, 3, 30);
        var cycle = Guid.NewGuid();
        var signed = Rent with { Id = Guid.Empty, Version = 0 };
        var schedule = new BillingSchedule { PartialMonth = PartialMonthRule.OccupiedCalendarDays };
        var original = FixedChargeCalculation.CalculateContractRent(from, through, cycle, signed, schedule, []);
        Assert.Equal(31, original.Source.PeriodDays);
        Assert.Equal(PartialMonthRule.FullMonth, original.Source.PartialMonth);
        Assert.Equal(PartialMonthRule.OccupiedCalendarDays, schedule.PartialMonth);
        var foreign = FixedChargeCalculation.CalculateContractRent(from, through, Guid.NewGuid(), signed,
            schedule, [new(Guid.NewGuid(), original.Source)]);
        Assert.Null(foreign.Amount);
        Assert.Contains("fixed_charge_rent_cycle_conflict", foreign.MissingInputs);

        var early = FixedChargeCalculation.CalculateContractRent(from, through, cycle, signed, schedule,
            [new(Guid.NewGuid(), original.Source)], occupiedDays: 10);
        Assert.Equal(0m, early.Amount);
        Assert.Empty(early.MissingInputs);
        Assert.Equal(3000000m, early.Source.PolicyCalculatedAmount);
        Assert.Equal(original.Source.PolicyReference, early.Source.PolicyReference);
        var approved = FixedChargeCalculation.CalculateContractRent(from, through, cycle, signed, schedule,
            [new(Guid.NewGuid(), original.Source, 2_100_000m, [Guid.NewGuid()])], occupiedDays: 10);
        Assert.Equal(0m, approved.Amount);
        Assert.Empty(approved.MissingInputs);
    }
}
