using System.Text.Json;
using BHome.Application.Contracts;
using BHome.Application.Billing;
using BHome.Domain.Billing;
using BHome.Domain.TenantContracts;
using BHome.Infrastructure.Billing;
using Microsoft.EntityFrameworkCore;

namespace BHome.Infrastructure.Contracts;

internal sealed partial class SettlementReceivablesRepository
{
    public Task<decimal> PrepaidRentAsync(Guid contractId, DateOnly period, CancellationToken token) =>
        db.Database.SqlQuery<decimal>($"""
            SELECT COALESCE(sum(p.amount-(SELECT COALESCE(sum(u.amount),0) FROM advance_rent_usages u WHERE u.period_id=p.id)),0) AS "Value"
            FROM advance_rent_periods p JOIN advance_rent_batches b ON b.id=p.batch_id
            JOIN advance_rent_tenancy_contracts m ON m.tenancy_id=b.tenancy_id AND m.contract_id={contractId}
            WHERE p.period_start={period} AND p.state='AVAILABLE' AND b.status='FUNDED'
              AND b.payment_mode=bhome24_contract_payment_mode({contractId})
            """).SingleAsync(token);

    public async Task<FinalFixedChargeContext> FinalFixedAsync(Guid id, CancellationToken token,
        SettlementChargeContext? context = null)
    {
        context ??= await ContextAsync(id, token); var missing = new List<string>();
        var contract = await NativeSettlementReads.ContractAsync(db, id, token) ?? throw ContractException.Missing();
        var inspection = await NativeSettlementReads.InspectionAsync(db, id, token);
        var snapshot = inspection is null ? null : JsonSerializer.Deserialize<HandoverSnapshot>(inspection.ObservedSnapshot);
        var end = snapshot?.Date ?? contract.ActualEndDate ?? contract.EndDate;
        var period = new DateOnly(end.Year, end.Month, 1); var through = period.AddMonths(1).AddDays(-1);
        var invoice = await NativeSettlementReads.PeriodicInvoiceAsync(db, contract.RoomId, period, token);
        BillingSchedule? schedule = null;
        if (!string.IsNullOrWhiteSpace(invoice?.ScheduleSnapshot))
            try { schedule = JsonSerializer.Deserialize<BillingSchedule>(invoice.ScheduleSnapshot); } catch (JsonException) { missing.Add("billing_schedule_snapshot_invalid"); }
        else schedule = await new InvoiceRepository(db).ScheduleForPeriodAsync(contract.Room.LocationId, period, token);
        if (schedule is not null && (schedule.LocationId != contract.Room.LocationId || schedule.Version < 1 ||
            !Enum.IsDefined(schedule.RentSource) || !Enum.IsDefined(schedule.RateDate) || !Enum.IsDefined(schedule.PartialMonth) || !Enum.IsDefined(schedule.Rounding)))
        { schedule = null; missing.Add("billing_schedule_snapshot_invalid"); }
        var pricingContract = invoice?.RepresentativeContractId is { } representative ?
            (await NativeSettlementReads.ContractAsync(db, representative, token) ?? throw new InvalidOperationException("Missing invoice representative contract.")) : contract;
        if (string.IsNullOrWhiteSpace(pricingContract.SnapshotHashOrEmpty)) missing.Add("signed_contract_snapshot_required");
        var occupancies = await new InvoiceRepository(db).OccupanciesAsync(contract.RoomId, period, through, token);
        foreach (var occupancy in occupancies.Where(o => o.Contract.Id == id)) occupancy.Contract.ActualEndDate = end;
        // Do not invent a personal share of the Room rent while other tenancies
        // continue. Its ordinary Room invoice remains the source of that debt.
        if (occupancies.Any(o => o.Contract.Id != id && (o.Contract.ActualEndDate ?? o.Contract.EndDate) > end))
            missing.Add("room_billing_period_still_open");
        if (occupancies.Count == 0 || occupancies.Any(o => !o.ContactsComplete)) missing.Add("occupant_account_email_required");
        var occupiedDays = Enumerable.Range(0, through.Day).Count(day => occupancies.Any(o => o.Contract.StartDate <= period.AddDays(day) &&
            (o.Contract.ActualEndDate ?? o.Contract.EndDate) >= period.AddDays(day)));
        if (occupiedDays == 0) missing.Add("fixed_charge_occupancy_required");
        var recipients = occupancies.SelectMany(o => o.TenantIds).Distinct().Order().ToArray();
        var charges = ContractBillingPrices.Read(pricingContract, contract.Room.LocationId, missing);
        foreach (var occupancy in occupancies.Where(o => o.Contract.Id != pricingContract.Id))
        {
            var other = ContractBillingPrices.Read(occupancy.Contract, contract.Room.LocationId, missing);
            if (!ContractBillingPrices.Equivalent(charges, other)) missing.Add("room_contract_price_conflict");
        }
        return new(context, contract.Room.LocationId, period, end, schedule, pricingContract.RentAmount, pricingContract.SnapshotHashOrEmpty,
            occupiedDays, recipients, missing.Distinct().ToArray(), charges,
            PersonMonthOccupancy.ForRoomCapacity(contract.Room.Capacity, occupiedDays));
    }
}
