using System.Text.Json;
using BHome.Application.Common;
using BHome.Application.Contracts;
using BHome.Application.IdentityAccess;
using BHome.Application.PaymentsDebt;
using BHome.Application.PaymentsDebt.SePay;
using BHome.Application.PropertyManagement;
using BHome.Domain.PropertyManagement;
using BHome.Domain.TenantContracts;
using BHome.Infrastructure.Persistence;
using BHome.Infrastructure.Persistence.Compact24;
using BHome.Infrastructure.Modules.PropertyManagement.Persistence;
using Microsoft.EntityFrameworkCore;
using Native = BHome.Domain.Entities;

namespace BHome.Infrastructure.PaymentsDebt;

// Read-only extraction of the existing checkout source selection. It never creates
// an order, membership, QR, payment or allocation; payment and document paths share it.
internal sealed class MainInitialRoomOrderResolver(BHomePersistenceContext db,
    IMainInitialPaymentLedger orders, TimeProvider clock, IAdvanceRentPayments? advanceRent = null)
{
    internal async Task<MainInitialOrder> ResolveAsync(Contract c, string roomScopeMode,
        MainInitialOrder? order, bool reconcile, CancellationToken token)
    {
        var id = c.Id;
        var locationId = c.Room?.LocationId ?? await db.Database.SqlQuery<Guid>($"SELECT location_id AS \"Value\" FROM rooms WHERE id={c.RoomId}").SingleAsync(token);
        var period = new DateOnly(c.StartDate.Year, c.StartDate.Month, 1);
        var cycle = ContractChargeSnapshot.RentCycleOf(c);
        var candidates = (await PaymentObligationQueries.Contracts(db)
            .Where(other => other.RoomId == c.RoomId && other.Id != id && (other.ContractType == ContractKind.Main || other.ContractType == ContractKind.Renewal) &&
                (other.Status == ContractStatus.Active || other.Status == ContractStatus.PendingActivation || other.Status == ContractStatus.Expired ||
                 other.Status == ContractStatus.Terminated && other.StartDate >= period && other.StartDate < period.AddMonths(1)))
            .OrderBy(other => other.StartDate).ThenBy(other => other.Id).ToArrayAsync(token)).Select(NativeContractSnapshot.Read).ToArray();
        Guid? depositSource = null;
        Guid? rentSource = null;
        Guid? invoiceSource = null;
        foreach (var candidate in candidates)
        {
            // A new physical V2 tenancy cannot reuse a terminated tenancy's
            // calendar-month receipt or invoice, even in the same room/month.
            if (cycle.Version == AdvanceRentPlan.ContractMonthVersion &&
                (candidate.Status == ContractStatus.Terminated || ContractChargeSnapshot.RentCycleOf(candidate) != cycle))
                continue;
            var root = candidate;
            var ancestry = new HashSet<Guid> { root.Id };
            while (root.PreviousContractId is { } previous)
            {
                if (!ancestry.Add(previous) || ancestry.Count > 100) throw new PaymentException(409, "shared_initial_payment_requires_review");
                root = NativeContractSnapshot.Read(await PaymentObligationQueries.Contracts(db).SingleAsync(other => other.Id == previous, token));
            }
            if (ContractPaymentModes.Of(root) != roomScopeMode) continue;
            var previousOrder = await orders.ReadAsync(root.Id, token);
            if (await AdvanceRentUsage.RequiresRoomPaymentReviewAsync(db, candidate, previousOrder, token))
                continue;
            // An arrival into an already occupied Room does not buy another
            // first month or another set of capacity-based service charges.
            // Existing periodic debt remains on the Room's ordinary invoice.
            if (candidate.Status is ContractStatus.Active or ContractStatus.Expired && candidate.ActivatedAt is not null &&
                candidate.StartDate <= c.StartDate && candidate.ActualEndDate is null)
            {
                if (previousOrder is null && root.InitialPaymentRequired)
                    throw new PaymentException(409, "shared_initial_payment_requires_review");
                depositSource ??= root.Id;
                rentSource ??= root.Id;
                continue;
            }
            if (reconcile && candidate.Status == ContractStatus.PendingActivation && previousOrder is not null &&
                !previousOrder.RoomScopeResolved && (previousOrder.CreatedAt > order!.CreatedAt ||
                    previousOrder.CreatedAt == order.CreatedAt && root.Id.CompareTo(id) > 0))
                continue;
            if (previousOrder is null)
            {
                if (candidate.Status is ContractStatus.Active or ContractStatus.Expired && root.RequiredDeposit > 0)
                    depositSource ??= root.Id;
                continue;
            }
            if (candidate.Status != ContractStatus.Terminated && previousOrder.RequiredDeposit > 0 &&
                previousOrder.SharedDepositContractId != id)
                depositSource ??= previousOrder.SharedDepositContractId ?? root.Id;
            if ((cycle.Version == AdvanceRentPlan.ContractMonthVersion
                    ? ContractChargeSnapshot.RentCycleOf(root) == cycle
                    : root.StartDate >= period && root.StartDate < period.AddMonths(1)) && rentSource is null && invoiceSource is null)
            {
                if (candidate.Status == ContractStatus.Terminated && (await orders.OutstandingAsync(previousOrder, token)).RentAndFees != 0)
                    continue;
                invoiceSource = previousOrder.SharedInvoiceId;
                if (invoiceSource is null && previousOrder.SharedRentContractId != id)
                    rentSource = previousOrder.SharedRentContractId ?? root.Id;
            }
        }
        var invoices = await (from invoice in db.Set<BHome.Domain.Billing.Invoice>().AsNoTracking()
                              join representative in PaymentObligationQueries.Contracts(db) on invoice.ContractId equals representative.Id
                              where invoice.RoomId == c.RoomId && invoice.BillingPeriod == period && invoice.InvoiceType == "PERIODIC" &&
                                  invoice.Status == BHome.Domain.Billing.InvoiceStatus.Final &&
                                  db.Set<BHome.Domain.Billing.InvoiceItem>().Any(line => line.InvoiceId == invoice.Id && line.ChargeCode == "RENT")
                              select new { invoice.Id, Representative = representative }).ToArrayAsync(token);
        var invoiceId = rentSource is null && cycle.Version == AdvanceRentPlan.CalendarVersion
            ? invoiceSource ?? invoices.Where(invoice => ContractPaymentModes.Of(NativeContractSnapshot.Read(invoice.Representative)) == roomScopeMode)
                .Select(invoice => (Guid?)invoice.Id).SingleOrDefault()
            : null;
        // The initial activation transfer contains only the remaining deposit and first rent.
        // Contract charge snapshots remain intact and continue to feed periodic invoices.
        var advance = advanceRent is null ? null : await advanceRent.ReadAsync(id, false, token);
        return new(c.Id, locationId, c.SnapshotHashOrEmpty, c.RequiredDeposit, c.RentAmount, [], order?.CreatedAt ?? clock.GetUtcNow(),
            depositSource, rentSource, invoiceId, RoomScopeResolved: true, RoomScopeMode: roomScopeMode, CalculationVersion: 2,
            RentPaymentPeriods: advance?.RequestedPeriods ?? 1);
    }
}
