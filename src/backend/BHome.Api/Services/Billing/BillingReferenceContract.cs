using BHome.Domain.TenantContracts;
using BHome.Domain.Billing;
using BHome.Application.Contracts;
using BHome.Application.PaymentsDebt;

namespace BHome.Application.Billing;

public static class BillingReferenceContract
{
    public static ContractBillingPeriod? ContractPeriod(Contract contract, DateOnly scheduledMonth)
    {
        if (contract.Kind is not (ContractKind.Main or ContractKind.Renewal) || contract.ActivatedAt is null ||
            contract.Status is not (ContractStatus.Active or ContractStatus.Expired or ContractStatus.Terminated or ContractStatus.Superseded)) return null;
        var cycle = ContractChargeSnapshot.RentCycleOf(contract);
        var anchor = cycle.Version == AdvanceRentPlan.ContractMonthVersion ? cycle.Anchor : contract.StartDate;
        var last = contract.ActualEndDate ?? contract.EndDate;
        var index = (scheduledMonth.Year - anchor.Year) * 12 + scheduledMonth.Month - anchor.Month;
        // First rent was collected at activation. The expiry calendar month is settled at move-out.
        if (index <= 0 || scheduledMonth >= new DateOnly(last.Year, last.Month, 1)) return null;
        var rentStart = anchor.AddMonths(index);
        if (contract.StartDate > rentStart || rentStart > last) return null;
        var rentEnd = anchor.AddMonths(index + 1).AddDays(-1);
        return new(index + 1, cycle.Id ?? contract.Id, anchor, rentStart, rentEnd < last ? rentEnd : last,
            anchor.AddMonths(index - 1), rentStart.AddDays(-1));
    }

    public static BillingOccupancy? SelectContractPeriod(IEnumerable<BillingOccupancy> occupants, DateOnly period) =>
        occupants.Where(o => ContractPeriod(o.Contract, period) is not null)
            .OrderBy(o => o.Contract.CreatedAt).ThenBy(o => o.Contract.Id).FirstOrDefault();

    public static bool Eligible(Contract contract, DateOnly period) =>
        (contract.Kind is ContractKind.Main or ContractKind.Renewal) &&
        contract.ActivatedAt is not null &&
        (contract.Status is ContractStatus.Active or ContractStatus.Expired or ContractStatus.Terminated or ContractStatus.Superseded) &&
        contract.StartDate < period.AddMonths(1) &&
        (contract.ActualEndDate ?? contract.EndDate) >= period.AddMonths(1);

    public static BillingOccupancy? Select(IEnumerable<BillingOccupancy> occupants, DateOnly period) =>
        occupants.Where(o => Eligible(o.Contract, period))
            .OrderBy(o => o.Contract.CreatedAt).ThenBy(o => o.Contract.Id).FirstOrDefault();
}
