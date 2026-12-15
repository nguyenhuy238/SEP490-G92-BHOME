using System.Text.Json;
using BHome.Application.Contracts;
using BHome.Application.PaymentsDebt;
using BHome.Domain.TenantContracts;
using BHome.Infrastructure.Contracts;
using BHome.Infrastructure.Persistence;
using BHome.Infrastructure.Persistence.Compact24;
using BHome.Infrastructure.Modules.PropertyManagement.Persistence;
using Microsoft.EntityFrameworkCore;

namespace BHome.Infrastructure.PaymentsDebt;

// Read-only projection. Existing payment selection and ledger remain the authority;
// this service never issues a QR/order or writes payment/receipt/allocation rows.
internal sealed class MainContractFinancialClauses(BHomePersistenceContext db, IMainInitialPaymentLedger ledger,
    IPaymentRepository payments, TimeProvider clock, IAdvanceRentPayments? advanceRent = null) : IMainContractFinancialClauses
{
    public async Task<MainContractFinancialClauseSnapshot> CaptureAsync(Contract c, CancellationToken t)
    {
        if (db is not Compact24DbContext compact || c.Kind is not (ContractKind.Main or ContractKind.Renewal))
            throw ContractException.Conflict("financial_clause_evidence_required");
        var mode = ContractPaymentModes.Of(c);
        var current = await ledger.ReadAsync(c.Id, t);
        if (await AdvanceRentUsage.RequiresRoomPaymentReviewAsync(db, c, current, t))
            throw ContractException.Conflict("shared_initial_payment_requires_review");
        var order = await new MainInitialRoomOrderResolver(db, ledger, clock, advanceRent).ResolveAsync(c, mode, current, false, t);
        var own = await ledger.OutstandingAsync(order, t);
        var sources = new List<MainFinancialSource>(); decimal coverage = 0;
        foreach (var id in new[] { order.SharedDepositContractId, order.SharedRentContractId }.OfType<Guid>().Distinct())
        {
            var source = await NativeContractSnapshot.LoadAsync(compact, id, t) ?? throw ContractException.Conflict("financial_clause_evidence_required");
            if (source.RoomId != c.RoomId || ContractPaymentModes.Of(source) != mode || source.ActualEndDate is not null ||
                source.Status is ContractStatus.Cancelled or ContractStatus.Terminated)
                throw ContractException.Conflict("financial_clause_source_changed");
            var original = await ledger.ReadAsync(id, t);
            var legacy = source.Status == ContractStatus.Active && source.ActivatedAt is not null && !source.InitialPaymentRequired;
            var verified = await ledger.VerifiedAmountsAsync(id, t);
            var deposit = order.SharedDepositContractId == id && !legacy ? Math.Max(0, source.RequiredDeposit - verified.Deposit) : 0;
            var rent = order.SharedRentContractId == id && !legacy
                ? original is null ? throw ContractException.Conflict("financial_clause_evidence_required") : (await ledger.OutstandingAsync(original, t)).RentAndFees : 0;
            sources.Add(new(id, source.RoomId, ContractPaymentModes.Of(source), source.SnapshotHashOrEmpty, source.ActualEndDate, legacy, deposit, rent));
            if (!legacy)
            {
                if (order.SharedDepositContractId == id) coverage += Math.Min(source.RequiredDeposit, verified.Deposit);
                if (order.SharedRentContractId == id && original is not null) coverage += Math.Max(0, original.MonthlyRent - rent);
            }
        }
        decimal invoiceOutstanding = 0;
        if (order.SharedInvoiceId is { } invoiceId)
        {
            var invoice = await db.Set<BHome.Domain.Billing.Invoice>().AsNoTracking().SingleOrDefaultAsync(i => i.Id == invoiceId, t)
                ?? throw ContractException.Conflict("financial_clause_evidence_required");
            if (invoice.RoomId != c.RoomId) throw ContractException.Conflict("financial_clause_source_changed");
            invoiceOutstanding = (await payments.FinancialsAsync(invoiceId, t)).OutstandingAmount;
        }
        decimal? checkout = own.Deposit + own.RentAndFees;
        var pending = await ledger.PendingSharedContractAsync(order, t);
        if (pending is { } pendingId)
        {
            var payable = await ledger.ReadAsync(pendingId, t) ?? throw ContractException.Conflict("financial_clause_evidence_required");
            var due = await ledger.OutstandingAsync(payable, t);
            // Only the exact checkout currently selected by the payment path is
            // reported; do not invent an aggregate across several shared orders.
            checkout = own.Deposit + own.RentAndFees == 0 ? due.Deposit + due.RentAndFees : null;
        }
        else if (invoiceOutstanding > 0) checkout = invoiceOutstanding;
        var facts = new MainContractFinancialFacts(c.Id, c.RoomId, mode, c.RentAmount, c.RequiredDeposit, c.AppliedHoldingDeposit,
            own.Deposit, own.RentAndFees, checkout, order.SharedInvoiceId is null && sources.All(s => !s.LegacyWithoutReceipt) ? coverage : null,
            sources, order.SharedInvoiceId, invoiceOutstanding, c.Residents.Count > 1, c.Kind == ContractKind.Renewal,
            LegacyObligation: !c.InitialPaymentRequired && c.Kind != ContractKind.Renewal);
        return MainContractFinancialClauseBuilder.Build(facts);
    }
    public async Task ValidateAsync(Contract c, bool exact, CancellationToken t)
    {
        var frozen = ContractChargeSnapshot.Read(c).FinancialClause;
        if (frozen is null) return; // No rewriting or retroactive assertions for historical signed documents.
        var now = await CaptureAsync(c, t);
        var a = frozen.Facts; var b = now.Facts;
        var same = a.ContractId == b.ContractId && a.RoomId == b.RoomId && a.PaymentMode == b.PaymentMode && a.MonthlyRent == b.MonthlyRent &&
            a.ContractDeposit == b.ContractDeposit && a.HoldingCredit == b.HoldingCredit && a.InvoiceId == b.InvoiceId &&
            a.Sources.Select(s => (s.ContractId, s.RoomId, s.PaymentMode, s.SnapshotHash, s.LegacyWithoutReceipt)).SequenceEqual(
                b.Sources.Select(s => (s.ContractId, s.RoomId, s.PaymentMode, s.SnapshotHash, s.LegacyWithoutReceipt)));
        if (!same) throw ContractException.Conflict("financial_clause_source_changed");
        if (exact) same &= frozen.Version == now.Version && frozen.Kind == now.Kind && frozen.Text == now.Text &&
            a.OwnOutstandingDeposit == b.OwnOutstandingDeposit && a.OwnOutstandingRent == b.OwnOutstandingRent &&
            a.CheckoutOutstanding == b.CheckoutOutstanding && a.SharedCoverage == b.SharedCoverage && a.InvoiceOutstanding == b.InvoiceOutstanding &&
            a.HasCoOccupants == b.HasCoOccupants && a.Renewal == b.Renewal && a.LegacyObligation == b.LegacyObligation &&
            a.Sources.Select(s => (s.OutstandingDeposit, s.OutstandingRent)).SequenceEqual(b.Sources.Select(s => (s.OutstandingDeposit, s.OutstandingRent)));
        else same &= b.OwnOutstandingDeposit <= a.OwnOutstandingDeposit && b.OwnOutstandingRent <= a.OwnOutstandingRent && b.InvoiceOutstanding <= a.InvoiceOutstanding &&
            b.Sources.Select((s, i) => s.OutstandingDeposit <= a.Sources[i].OutstandingDeposit && s.OutstandingRent <= a.Sources[i].OutstandingRent).All(x => x);
        if (!same) throw ContractException.Conflict("financial_clause_source_changed");
    }
}
