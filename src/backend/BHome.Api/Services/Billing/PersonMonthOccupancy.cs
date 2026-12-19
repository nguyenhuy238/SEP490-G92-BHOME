using BHome.Domain.TenantContracts;
using BHome.Application.PropertyManagement;

namespace BHome.Application.Billing;

// Count actual contract members, including co-occupants, once per room/day.
// Neither Room.Capacity nor the billing notification audience is an occupancy source.
public sealed record PersonMonthOccupancy(int ResidentCount, int PersonDays, bool IsComplete, int? RoomCapacity = null, int? ExemptResidentCount = null)
{
    // Preserve the capacity-based calculation for legacy signed contracts only.
    public static PersonMonthOccupancy ForRoomCapacity(int capacity, int occupiedDays) =>
        new(capacity, checked(capacity * occupiedDays), capacity > 0 && occupiedDays > 0, capacity);

    public static PersonMonthOccupancy Read(DateOnly period, IEnumerable<Contract> contracts)
        => ReadCore(period, contracts, (_, _) => true);

    public static bool IsExempt(DateOnly? birthDate, DateOnly ageDate, int? minimumAge) =>
        minimumAge is > 0 && birthDate is { } birth && birth != default && birth <= ageDate &&
        ageDate.Year - birth.Year - (ageDate < birth.AddYears(ageDate.Year - birth.Year) ? 1 : 0) < minimumAge.Value;

    public static PersonMonthOccupancy ForPolicy(DateOnly period, IReadOnlyList<BillingOccupancy> occupancies, PolicyDto policy, PersonMonthOccupancy capacity)
        => ForPolicy(period, period.AddMonths(1).AddDays(-1), occupancies, policy, capacity);

    public static PersonMonthOccupancy ForPolicy(DateOnly period, DateOnly end, IReadOnlyList<BillingOccupancy> occupancies, PolicyDto policy, PersonMonthOccupancy capacity)
    {
        if (policy.UseActualResidents != true) return capacity;
        var byContract = occupancies.ToDictionary(o => o.Contract.Id);
        return ReadCore(period, occupancies.Select(o => o.Contract), (contract, member) =>
            !IsExempt(byContract[contract.Id].BirthDates?.GetValueOrDefault(member.ResidentId),
                member.ResidenceFrom > contract.StartDate ? member.ResidenceFrom : contract.StartDate, policy.MinimumChargeAge), end);
    }

    private static PersonMonthOccupancy ReadCore(DateOnly period, IEnumerable<Contract> contracts, Func<Contract, ContractResident, bool> chargeable, DateOnly? through = null)
    {
        var members = contracts.ToArray();
        var end = through ?? period.AddMonths(1).AddDays(-1);
        var complete = members.Length > 0 && members.All(c =>
            c.Residents.Any(r => r.ResidentId == c.RepresentativeResidentId && r.ResidentId != Guid.Empty) &&
            c.Residents.All(r => r.ResidentId != Guid.Empty && r.ResidenceFrom != default &&
                (r.ResidenceTo == null || r.ResidenceTo >= r.ResidenceFrom)) &&
            c.Residents.Any(r => r.ResidenceFrom <= end && r.ResidenceFrom <= (c.ActualEndDate ?? c.EndDate) &&
                (r.ResidenceTo == null || (r.ResidenceTo >= period && r.ResidenceTo >= c.StartDate))));
        var residents = new HashSet<Guid>();
        var actualResidents = new HashSet<Guid>();
        var personDays = 0;
        var actualPersonDays = 0;
        for (var day = 0; day <= end.DayNumber - period.DayNumber; day++)
        {
            var date = period.AddDays(day);
            var dailyMembers = members.Where(c => c.StartDate <= date && (c.ActualEndDate ?? c.EndDate) >= date)
                .SelectMany(c => c.Residents.Select(r => (Contract: c, Member: r)))
                .Where(x => x.Member.ResidentId != Guid.Empty && x.Member.ResidenceFrom <= date &&
                    (x.Member.ResidenceTo == null || x.Member.ResidenceTo >= date)).ToArray();
            actualResidents.UnionWith(dailyMembers.Select(x => x.Member.ResidentId));
            actualPersonDays += dailyMembers.Select(x => x.Member.ResidentId).Distinct().Count();
            var daily = dailyMembers.Where(x => chargeable(x.Contract, x.Member))
                .Select(x => x.Member.ResidentId).ToHashSet();
            personDays += daily.Count;
            residents.UnionWith(daily);
        }
        return new(residents.Count, personDays, complete && actualPersonDays > 0, ExemptResidentCount: actualResidents.Except(residents).Count());
    }
}
