using BHome.Application.Billing;
using BHome.Application.PropertyManagement;
using BHome.Domain.Billing;
using BHome.Domain.PropertyManagement;
using BHome.Domain.TenantContracts;

namespace BHome.Application.UnitTests.Billing;

public sealed class PersonMonthOccupancyTests
{
    private static readonly DateOnly Period = new(2026, 11, 1);
    private static readonly PolicyDto Fee = new(Guid.NewGuid(), Guid.NewGuid(), null, ChargeCategory.ServiceFee,
        "CLEANING", "Synthetic cleaning", ChargingMethod.FixedPerPersonPerMonth, 100001m, Period, null, 1);

    private static Contract Tenancy(Guid representative, DateOnly start, DateOnly end, params ContractResident[] residents) =>
        new() { RepresentativeResidentId = representative, StartDate = start, EndDate = end, Residents = residents.ToList() };
    private static ContractResident Member(Guid id, DateOnly from, DateOnly? to = null) =>
        new() { ResidentId = id, ResidenceFrom = from, ResidenceTo = to };

    [Theory]
    [InlineData(PartialMonthRule.FullMonth, 200002)]
    [InlineData(PartialMonthRule.OccupiedCalendarDays, 150002)]
    public void DistinctResidentsAndDailyOccupancyDetermineTheFee(PartialMonthRule rule, decimal expected)
    {
        var a = Guid.NewGuid(); var b = Guid.NewGuid();
        var first = Tenancy(a, Period.AddDays(-5), Period.AddMonths(1),
            Member(a, Period.AddDays(-5)), Member(b, Period.AddDays(15)));
        var overlap = Tenancy(b, Period.AddDays(15), Period.AddMonths(1), Member(b, Period.AddDays(15)));
        var people = PersonMonthOccupancy.Read(Period, [first, overlap]);
        Assert.True(people.IsComplete); Assert.Equal(2, people.ResidentCount); Assert.Equal(45, people.PersonDays);
        var result = FixedChargeCalculation.Calculate(Period, Fee, new() { PartialMonth = rule }, "signed", 30, [], people);
        Assert.Empty(result.MissingInputs); Assert.Equal(expected, result.Amount);
        Assert.Equal(2, result.Source.ResidentCount); Assert.Equal(45, result.Source.PersonDays);
    }

    [Fact]
    public void AdjacentRenewalAndDepartureAreClippedAndCoverageBillsOnlyTheIncrement()
    {
        var a = Guid.NewGuid(); var b = Guid.NewGuid();
        var early = Tenancy(a, Period.AddDays(-5), Period.AddDays(14), Member(a, Period.AddDays(-5)));
        var renewal = Tenancy(a, Period.AddDays(15), Period.AddMonths(1),
            Member(a, Period.AddDays(15)), Member(b, Period.AddDays(15), Period.AddDays(24)));
        renewal.ActualEndDate = Period.AddDays(24);
        var schedule = new BillingSchedule { PartialMonth = PartialMonthRule.OccupiedCalendarDays };
        var initial = FixedChargeCalculation.Calculate(Period, Fee, schedule, "signed", 15, [],
            PersonMonthOccupancy.Read(Period, [early]));
        var people = PersonMonthOccupancy.Read(Period, [early, renewal]);
        Assert.Equal(2, people.ResidentCount); Assert.Equal(35, people.PersonDays);
        var next = FixedChargeCalculation.Calculate(Period, Fee, schedule, "signed", 25, [new(Guid.NewGuid(), initial.Source)], people);
        Assert.Empty(next.MissingInputs); Assert.Equal(66667m, next.Amount);
        Assert.Equal(116668m, next.Source.CumulativePricedAmount);
        var replay = FixedChargeCalculation.Calculate(Period, Fee, schedule, "signed", 25, [new(Guid.NewGuid(), next.Source)], people);
        Assert.Equal(0m, replay.Amount);
        var changed = FixedChargeCalculation.Calculate(Period, Fee with { Rate = 200000m }, schedule, "signed", 25, [new(Guid.NewGuid(), next.Source)], people);
        Assert.Null(changed.Amount); Assert.Contains("fixed_charge_policy_changed", changed.MissingInputs);
    }

    [Fact]
    public void MissingResidentMembershipCannotBeReplacedWithRoomCapacityOrOnePerson()
    {
        var a = Guid.NewGuid();
        var missing = PersonMonthOccupancy.Read(Period, [Tenancy(a, Period, Period.AddDays(29))]);
        Assert.False(missing.IsComplete);
        var result = FixedChargeCalculation.Calculate(Period, Fee, new(), "signed", 30, [], missing);
        Assert.Null(result.Amount); Assert.Contains("fixed_charge_resident_occupancy_required", result.MissingInputs);
    }

    [Fact]
    public void NewFeesCountActualResidentsAndFreezeAgeAtTenancyStart()
    {
        var adult = Guid.NewGuid(); var child = Guid.NewGuid(); var unknown = Guid.NewGuid(); var boundary = Guid.NewGuid();
        var contract = Tenancy(adult, Period, Period.AddYears(1), Member(adult, Period), Member(child, Period), Member(unknown, Period), Member(boundary, Period));
        var people = new BillingOccupancy(contract, [], BirthDates: new Dictionary<Guid, DateOnly?>
        { [adult] = Period.AddYears(-30), [child] = Period.AddYears(-6).AddDays(1), [unknown] = null, [boundary] = Period.AddYears(-6) });
        var capacity = PersonMonthOccupancy.ForRoomCapacity(5, 30);
        var policy = Fee with { UseActualResidents = true, MinimumChargeAge = 6 };
        var first = PersonMonthOccupancy.ForPolicy(Period, [people], policy, capacity);
        var later = PersonMonthOccupancy.ForPolicy(Period.AddMonths(1), [people], policy, capacity);
        Assert.Equal(1, first.ExemptResidentCount); Assert.Equal(3, first.ResidentCount); Assert.Equal(3, later.ResidentCount);
        var renewalStart = Period.AddYears(1);
        var renewal = Tenancy(adult, renewalStart, renewalStart.AddYears(1), Member(adult, renewalStart), Member(child, renewalStart), Member(unknown, renewalStart), Member(boundary, renewalStart));
        Assert.Equal(4, PersonMonthOccupancy.ForPolicy(renewalStart, [people with { Contract = renewal }], policy, capacity).ResidentCount);
        Assert.Equal(4, PersonMonthOccupancy.ForPolicy(Period, [people], policy with { MinimumChargeAge = null }, capacity).ResidentCount);
        Assert.Equal(5, PersonMonthOccupancy.ForPolicy(Period, [people], Fee, capacity).ResidentCount);
        var result = FixedChargeCalculation.Calculate(Period, policy, new() { PartialMonth = PartialMonthRule.FullMonth }, "signed", 30, [], first);
        Assert.Empty(result.MissingInputs); Assert.Equal(300003m, result.Amount); Assert.Equal(1, result.Source.ExemptResidentCount); Assert.Equal(6, result.Source.MinimumChargeAge);
    }

    [Fact]
    public void AllExemptResidentsProduceZeroAndCanBeReconciled()
    {
        var child = Guid.NewGuid();
        var contract = Tenancy(child, Period, Period.AddMonths(1), Member(child, Period));
        var policy = Fee with { UseActualResidents = true, MinimumChargeAge = 6 };
        var people = PersonMonthOccupancy.ForPolicy(Period,
            [new(contract, [], BirthDates: new Dictionary<Guid, DateOnly?> { [child] = Period.AddYears(-4) })], policy,
            PersonMonthOccupancy.ForRoomCapacity(3, 30));
        Assert.True(people.IsComplete); Assert.Equal(0, people.ResidentCount);
        var schedule = new BillingSchedule { PartialMonth = PartialMonthRule.FullMonth };
        var result = FixedChargeCalculation.Calculate(Period, policy, schedule, "signed", 30, [], people);
        Assert.Empty(result.MissingInputs); Assert.Equal(0m, result.Amount);
        Assert.Equal(0m, FixedChargeCalculation.Calculate(Period, policy, schedule, "signed", 30, [new(Guid.NewGuid(), result.Source)], people).Amount);
        Assert.NotEqual(FixedChargeCalculation.PolicyReference(Fee, schedule, "signed"), FixedChargeCalculation.PolicyReference(policy, schedule, "signed"));
    }
}
