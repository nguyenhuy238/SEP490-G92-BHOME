using System.Text.Json;
using BHome.Application.Billing;
using BHome.Application.Contracts;
using BHome.Application.PropertyManagement;
using BHome.Domain.Billing;
using BHome.Domain.PropertyManagement;
using BHome.Domain.TenantContracts;
using BHome.Infrastructure.Contracts;
using BHome.Infrastructure.Persistence;
using BHome.Infrastructure.Persistence.Compact24;
using Microsoft.EntityFrameworkCore;

namespace BHome.Infrastructure.Billing;

internal sealed class FixedChargeCoverageRepository(BHomePersistenceContext db) : IFixedChargeCoverage
{
    public Task<IReadOnlyList<FixedChargeCoverage>> ReadAsync(Guid roomId, DateOnly period, string code, CancellationToken token) =>
        ReadCoreAsync(roomId, period, code, token, v2Rent: false);

    public Task<IReadOnlyList<FixedChargeCoverage>> ReadAsync(Guid roomId, DateOnly period, string code,
        CancellationToken token, Guid? rentCycleId) =>
        ReadCoreAsync(roomId, period, code, token, v2Rent: code == "RENT" && rentCycleId is { } id && id != Guid.Empty);

    internal static DateOnly[] InvoiceMonthsForCharge(DateOnly period, string code, bool v2Rent)
    {
        if (code != "RENT")
        {
            var month = new DateOnly(period.Year, period.Month, 1);
            // A contract usage period starting in December is billed by January's scheduled invoice.
            return [period, month, month.AddMonths(1)];
        }
        if (!v2Rent) return [period, period.AddMonths(-1)];
        var calendarMonth = new DateOnly(period.Year, period.Month, 1);
        return [calendarMonth, calendarMonth.AddMonths(-1)];
    }

    // A late-activated V2 period may have been caught up by any subsequent
    // calendar invoice. Bound the search to the same review horizon as the
    // invoice calculator and filter by the exact stored source period in SQL.
    internal static (DateOnly First, DateOnly Last) V2InvoiceWindow(DateOnly period)
    {
        var month = new DateOnly(period.Year, period.Month, 1);
        var remainingMonths = (9999 - month.Year) * 12 + 12 - month.Month;
        return (month.AddMonths(-1), month.AddMonths(Math.Min(InvoiceCalculator.MaxV2RentHistoryPeriods, remainingMonths)));
    }

    private async Task<IReadOnlyList<FixedChargeCoverage>> ReadCoreAsync(Guid roomId, DateOnly period,
        string code, CancellationToken token, bool v2Rent)
    {
        var result = new List<FixedChargeCoverage>();
        if (db is not Compact24DbContext compact) return result;
        // V1 keeps the historical exact month selection. V2 looks up the
        // explicitly recorded anniversary period, including a later catch-up
        // invoice, without reconstructing sources from calendar dates.
        var invoiceMonths = InvoiceMonthsForCharge(period, code, v2Rent);
        Guid[] v2LineIds = [];
        if (v2Rent)
        {
            var (first, last) = V2InvoiceWindow(period);
            var actualPeriod = period.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture);
            v2LineIds = await db.Database.SqlQuery<Guid>($"""
                SELECT l.id AS "Value" FROM invoices i JOIN invoice_items l ON l.invoice_id=i.id
                WHERE i.room_id={roomId} AND i.status=1 AND i.invoice_type='PERIODIC' AND l.charge_code={code}
                  AND i.billing_period>={first} AND i.billing_period<={last}
                  AND (NULLIF(l.calculation_snapshot->'compactState'->>'utilityCalculationSnapshot','')::jsonb->>'kind')
                    IN ('FixedChargeCoverage/v1','FixedChargeCoverage/v2')
                  AND COALESCE(
                    NULLIF(l.calculation_snapshot->'compactState'->>'utilityCalculationSnapshot','')::jsonb->'source'->>'BillingPeriod',
                    NULLIF(l.calculation_snapshot->'compactState'->>'utilityCalculationSnapshot','')::jsonb->'source'->>'billingPeriod')={actualPeriod}
                ORDER BY i.billing_period,l.id LIMIT 501
                """).ToArrayAsync(token);
            if (v2LineIds.Length > 500) throw ContractException.Conflict("fixed_charge_history_review_required");
        }
        var query = from line in compact.Set<BHome.Domain.Billing.InvoiceItem>().AsNoTracking()
                    join invoice in compact.Set<BHome.Domain.Billing.Invoice>().AsNoTracking() on line.InvoiceId equals invoice.Id
                    join contract in compact.Set<BHome.Domain.TenantContracts.Contract>().AsNoTracking() on invoice.ContractId equals contract.Id
                    where invoice.RoomId == roomId && invoice.Status == InvoiceStatus.Final && line.ChargeCode == code
                    select new { line, invoice.BillingPeriod, invoice.BillingSnapshot, SnapshotHash = contract.SnapshotHash };
        var nativeLines = await (v2Rent
            ? query.Where(row => v2LineIds.Contains(row.line.Id))
            : query.Where(row => invoiceMonths.Contains(row.BillingPeriod))).ToArrayAsync(token);
        var lines = nativeLines.Select(r => new
        {
            line = r.line,
            r.BillingPeriod,
            SnapshotHash = r.SnapshotHash ?? "",
            ScheduleSnapshot = r.BillingSnapshot.TryGetProperty("compactState", out var state) &&
                state.TryGetProperty("scheduleSnapshot", out var snapshot) ? snapshot.GetString() ?? "" : ""
        }).ToArray();
        var invoiceIds = lines.Select(r => r.line.InvoiceId).Distinct().ToArray();
        var adjustmentRows = await compact.Set<InvoiceAdjustment>().FromSqlInterpolated($"""
            SELECT * FROM invoice_adjustments WHERE decision_snapshot->>'chargeCode'={code}
                AND COALESCE((decision_snapshot->>'invoiceStatus')::integer,0)=1 AND decision_snapshot->>'outcome'='Approved'
            """).AsNoTracking().Where(d => invoiceIds.Contains(d.InvoiceId)).Take(501).ToArrayAsync(token);
        var adjustments = adjustmentRows.Select(r => NativeAdjustmentPersistence.ReadDecision(r)!).ToArray();
        if (adjustments.Length > 500) throw ContractException.Conflict("fixed_charge_history_review_required");
        foreach (var row in lines)
        {
            var decisions = adjustments.Where(d => d.InvoiceId == row.line.InvoiceId).ToArray();
            var reduction = Math.Max(0, (row.line.CalculatedAmount ?? row.line.Amount) - row.line.Amount - decisions.Sum(d => d.Delta));
            if (!string.IsNullOrWhiteSpace(row.line.UtilityCalculationSnapshot))
            {
                using var json = JsonDocument.Parse(row.line.UtilityCalculationSnapshot);
                if (json.RootElement.TryGetProperty("kind", out var kind) &&
                    kind.GetString() is "FixedChargeCoverage/v1" or "FixedChargeCoverage/v2")
                {
                    var source = json.RootElement.GetProperty("source").Deserialize<FixedChargeSource>()!;
                    // Overlapping historical calendar charges require review when switching to contract periods.
                    // Include their evidence so the calculation rejects a conflicting source instead of charging twice.
                    if (source.BillingPeriod == period || code != "RENT" && source.PeriodDays > 0 &&
                        source.BillingPeriod < period.AddMonths(1) && source.BillingPeriod.AddDays(source.PeriodDays - 1) >= period)
                        result.Add(new(row.line.Id, source, reduction, decisions.Select(d => d.Id).Order().ToArray()));
                    continue;
                }
            }
            // Historical invoices without a charge-period snapshot charged rent in their own billing period.
            // Only V1 can reconstruct a calendar-period RENT charge from a
            // historical line that did not persist its source period.
            if (v2Rent || row.BillingPeriod != period) continue;
            var schedule = JsonSerializer.Deserialize<BillingSchedule>(row.ScheduleSnapshot) ?? throw ContractException.Conflict("billing_schedule_snapshot_invalid");
            var policy = new PolicyDto(row.line.PolicyId ?? Guid.Empty, Guid.Empty, roomId, row.line.Category, row.line.ChargeCode,
                row.line.Name, ChargingMethod.FixedPerRoomPerMonth, row.line.Rate, period, null, row.line.PolicyVersion ?? 0);
            var reference = FixedChargeCalculation.PolicyReference(policy, schedule, row.SnapshotHash);
            result.Add(new(row.line.Id, new(period, code, row.line.Category.ToString(), row.line.PolicyId, row.line.PolicyVersion, row.line.Rate,
                reference, schedule.PartialMonth, schedule.Rounding, row.line.OccupiedDays, row.line.PeriodDays,
                row.line.CalculatedAmount ?? row.line.Amount, 0), reduction, decisions.Select(d => d.Id).Order().ToArray()));
        }
        var records = await db.Database.SqlQuery<string>($"""
            SELECT line.value::text AS "Value" FROM contracts c CROSS JOIN LATERAL jsonb_array_elements(c.history) h
            CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(h->'state'->'lines')='array' THEN h->'state'->'lines' ELSE jsonb_build_array(h->'state') END) line
            WHERE c.room_id={roomId} AND h->>'recordType'={SettlementChargeRecords.ChargeKind}
              AND (line.value->'fixedCharge'->>'billingPeriod'={period.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture)}
                OR {code != "RENT"} AND (line.value->'fixedCharge'->>'billingPeriod')::date<{period.AddMonths(1)}
                  AND (line.value->'fixedCharge'->>'billingPeriod')::date+
                    COALESCE((line.value->'fixedCharge'->>'periodDays')::integer,0)-1>={period})
              AND line.value->'fixedCharge'->>'chargeCode'={code}
            """).Take(501).ToArrayAsync(token);
        if (records.Length > 500) throw ContractException.Conflict("fixed_charge_history_review_required");
        foreach (var record in records)
        {
            var charge = JsonSerializer.Deserialize<SettlementReceivable>(record, SettlementChargeRecords.Json)!;
            result.Add(new(charge.Id, charge.FixedCharge!));
        }
        return result;
    }
}
