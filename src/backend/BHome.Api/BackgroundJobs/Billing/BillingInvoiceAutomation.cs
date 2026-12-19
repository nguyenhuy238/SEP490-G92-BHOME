using BHome.Infrastructure.Billing;
using BHome.Application.Billing;
using BHome.Application.IdentityAccess;
using BHome.Application.PropertyManagement;
using BHome.Domain.Billing;
using BHome.Domain.IdentityAccess;
using BHome.Infrastructure.Persistence.Compact24;
using Microsoft.EntityFrameworkCore;
namespace BHome.Infrastructure.Modules.Billing;
internal sealed partial class BillingAutomationEngine
{
    private async Task<int> FinalizeDraft(BillingAutomationPlan p, DateOnly period, Guid room, List<object> errors, CancellationToken t)
    {
        if (BillingReferenceContract.SelectContractPeriod(await invoiceRepository.OccupanciesAsync(room, period, period.AddMonths(1).AddDays(-1), t), period) is null) return 0;
        db.ChangeTracker.Clear(); var invoice = await invoiceRepository.ForPeriodAsync(room, period, t);
        if (invoice is null) { errors.Add(new { roomId = room, code = "draft_invoice_required" }); return 0; }
        if (invoice.Status == InvoiceStatus.Final) return 1;
        try
        {
            var replacement = db is Compact24DbContext compact
                ? await compact.Database.SqlQuery<bool>($"""
                    SELECT EXISTS(SELECT 1 FROM operational_tasks task
                      JOIN meters m ON m.room_id={room} AND m.utility_type=(task.task_data->'state'->>'billingUtilityType')::smallint
                        AND m.id<>task.meter_id AND m.installed_on>={period} AND m.installed_on<={period.AddMonths(1).AddDays(-1)}
                      WHERE task.task_type='METER_READ' AND task.task_data->'state'->>'billingRoomId'={room.ToString()}
                        AND task.billing_period={period}) AS "Value"
                    """).SingleAsync(t)
                : await db.Set<OperationalTask>().AnyAsync(task => task.BillingRoomId == room && task.BillingPeriod == period && db.Set<Meter>().Any(m => m.RoomId == room && m.UtilityType == task.BillingUtilityType && m.Id != task.MeterId && m.InstalledOn >= period && m.InstalledOn <= period.AddMonths(1).AddDays(-1)), t);
            if (replacement) throw new InvoiceException(409, "meter_replacement_review_required");
            var service = Invoices(p); var draft = await service.GetAsync(invoice.Id, t);
            if (await invoiceRepository.HasPendingAdjustmentsAsync(invoice.Id, t)) throw new InvoiceException(409, "invoice_adjustment_pending");
            draft = await service.RefreshAsync(invoice.Id, draft.Version, t, p.Id);
            await service.FinalizeAsync(invoice.Id, draft.Version, t, p.Id); return 0;
        }
        catch (InvoiceException ex) when (ex.Status is 400 or 404 or 409) { errors.Add(new { roomId = room, invoiceId = invoice.Id, code = ex.Code }); return 0; }
    }
    // Delegated identity is internal, taken only from the persisted Owner authorization. InvoiceService
    // revalidates that Owner and the effective plan under its normal financial transaction lock.
    private sealed class AuthorizedOwner(Guid id) : ICurrentUser { public Guid? UserId => id; public bool IsInRole(string role) => role == Roles.Owner; }
    private InvoiceService Invoices(BillingAutomationPlan plan)
    {
        var actor = new AuthorizedOwner(plan.AuthorizedByUserId);
        return new(invoiceRepository, actor, clock, schedules, fixedCoverage, paymentCodes, sepay);
    }
    private async Task<int> GenerateDraft(BillingAutomationPlan p, DateOnly period, Guid room, List<object> errors, CancellationToken t)
    {
        if (BillingReferenceContract.SelectContractPeriod(await invoiceRepository.OccupanciesAsync(room, period, period.AddMonths(1).AddDays(-1), t), period) is null) return 0;
        db.ChangeTracker.Clear(); var existing = await invoiceRepository.ForPeriodAsync(room, period, t);
        try
        {
            InvoiceView invoice;
            if (existing is not null)
            {
                var service = Invoices(p);
                invoice = await service.GetAsync(existing.Id, t);
                if (invoice.Status == "Draft" && !await invoiceRepository.HasPendingAdjustmentsAsync(existing.Id, t))
                    invoice = await service.RefreshAsync(existing.Id, invoice.Version, t, p.Id);
            }
            else
            {
                try { invoice = await Invoices(p).GenerateAsync(new(room, period), t, p.Id); }
                catch (InvoiceException ex) when (ex.Code == "no_reference_contract_for_period") { return 0; }
            }
            if (invoice.Status == "Draft" && invoice.MissingInputs.Count > 0) errors.Add(new { roomId = room, invoiceId = invoice.Id, code = "draft_missing_inputs", missingInputs = invoice.MissingInputs });
            return existing is null ? 0 : 1;
        }
        catch (InvoiceException ex) when (ex.Status is 400 or 404 or 409) { errors.Add(new { roomId = room, code = ex.Code }); return 0; }
    }
}
