using System.Text.Json;
using BHome.Application.Billing;
using BHome.Application.Contracts;
using BHome.Application.PaymentsDebt;
using BHome.Domain.Billing;
using BHome.Infrastructure.Billing;
using BHome.Infrastructure.Modules.Billing.Persistence;
using BHome.Infrastructure.Persistence;
using BHome.Infrastructure.Persistence.Compact24;
using BHome.Infrastructure.Contracts;
using Microsoft.EntityFrameworkCore;

namespace BHome.Infrastructure.PaymentsDebt;

// A usage consumes an already funded rent period. It is not another receipt or
// another allocation of the source bank transfer, and can never pay utilities.
internal static class AdvanceRentUsage
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    internal static IQueryable<AdvanceRentInvoicePaid> InvoicePayments(BHomePersistenceContext db) =>
        db.Database.SqlQueryRaw<AdvanceRentInvoicePaid>("""
            SELECT invoice_id AS "InvoiceId",amount AS "Amount"
            FROM advance_rent_usages WHERE invoice_id IS NOT NULL
            """);

    internal static Task<bool> RoomClosingAsync(BHomePersistenceContext db, Guid roomId, string mode, CancellationToken token) =>
        db is not Compact24DbContext { UsesArchiveProjection: false } ? Task.FromResult(false) : db.Database.SqlQuery<bool>($"""
            SELECT EXISTS(SELECT 1 FROM advance_rent_batches b JOIN contracts departing ON departing.id=b.settlement_contract_id
              WHERE b.room_id={roomId} AND b.payment_mode={mode} AND b.status='SETTLED'
                AND departing.activated_at IS NOT NULL AND departing.actual_end_date IS NULL
                AND departing.status IN ({(short)BHome.Domain.TenantContracts.ContractStatus.Active},{(short)BHome.Domain.TenantContracts.ContractStatus.Expired})) AS "Value"
            """).SingleAsync(token);

    internal static async Task<bool> RequiresRoomPaymentReviewAsync(BHomePersistenceContext db,
        BHome.Domain.TenantContracts.Contract contract, MainInitialOrder? order, CancellationToken token)
    {
        if (db is not Compact24DbContext { UsesArchiveProjection: false } || contract.ActivatedAt is not null) return false;
        var mode = ContractPaymentModes.Of(contract);
        if (await RoomClosingAsync(db, contract.RoomId, mode, token)) return true;
        // An unsigned/new arrival's old shared checkout is not transferable to
        // a subsequent tenancy, even after the departing member is Terminated.
        // Fresh same-month quotes retain the existing already-used rent rule.
        return await db.Database.SqlQuery<bool>($"""
            SELECT EXISTS(SELECT 1 FROM advance_rent_batches b
              WHERE b.room_id={contract.RoomId} AND b.payment_mode={mode} AND b.status='SETTLED' AND (
                EXISTS(SELECT 1 FROM advance_rent_tenancy_contracts m WHERE m.tenancy_id=b.tenancy_id AND m.contract_id={contract.Id})
                OR EXISTS(SELECT 1 FROM advance_rent_tenancy_contracts m WHERE m.tenancy_id=b.tenancy_id AND (
                  m.contract_id={order?.SharedDepositContractId}::uuid OR
                  {order?.ContractId}::uuid IS DISTINCT FROM {contract.Id} AND m.contract_id={order?.ContractId}::uuid))
                OR b.settled_at>={order?.CreatedAt}::timestamptz AND EXISTS(
                  SELECT 1 FROM advance_rent_tenancy_contracts m WHERE m.tenancy_id=b.tenancy_id AND (
                    m.contract_id={order?.SharedRentContractId}::uuid OR
                    EXISTS(SELECT 1 FROM invoices i WHERE i.id={order?.SharedInvoiceId}::uuid AND i.contract_id=m.contract_id))))) AS "Value"
            """).SingleAsync(token);
    }

    internal static async Task InheritMembershipAsync(BHomePersistenceContext db, CancellationToken token, Guid? contractId = null)
    {
        if (db is not Compact24DbContext { UsesArchiveProjection: false }) return;
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            WITH RECURSIVE ancestry AS (
              SELECT id contract_id,previous_contract_id ancestor,ARRAY[id] visited FROM contracts WHERE previous_contract_id IS NOT NULL
                AND ({contractId}::uuid IS NULL OR id={contractId})
              UNION ALL
              SELECT a.contract_id,c.previous_contract_id,a.visited||c.id FROM ancestry a JOIN contracts c ON c.id=a.ancestor
              WHERE c.previous_contract_id IS NOT NULL AND NOT c.id=ANY(a.visited) AND cardinality(a.visited)<100
            )
            INSERT INTO advance_rent_tenancy_contracts(tenancy_id,contract_id)
            SELECT DISTINCT m.tenancy_id,a.contract_id FROM ancestry a
            JOIN advance_rent_tenancy_contracts m ON m.contract_id=a.ancestor
            JOIN contracts descendant ON descendant.id=a.contract_id
            JOIN contracts ancestor ON ancestor.id=a.ancestor
            WHERE descendant.room_id=ancestor.room_id
            ON CONFLICT DO NOTHING
            """, token);
    }

    internal static async Task ApplyRoomInvoicesAsync(BHomePersistenceContext db, Guid roomId, CancellationToken token)
    {
        if (db is not Compact24DbContext { UsesArchiveProjection: false } compact) return;
        var ids = await compact.Set<Invoice>().AsNoTracking().Where(i => i.RoomId == roomId && i.Status == InvoiceStatus.Final)
            .OrderBy(i => i.BillingPeriod).Select(i => i.Id).ToArrayAsync(token);
        foreach (var id in ids) await ApplyInvoiceAsync(db, id, token);
    }

    internal static async Task JoinCurrentTenancyAsync(BHomePersistenceContext db,
        BHome.Domain.TenantContracts.Contract contract, CancellationToken token)
    {
        if (db is not Compact24DbContext { UsesArchiveProjection: false }) return;
        if (db.Database.CurrentTransaction is null) throw new InvalidOperationException("Tenancy membership requires the protected room transaction.");
        if (await RequiresRoomPaymentReviewAsync(db, contract, null, token))
            throw ContractException.Conflict("shared_initial_payment_requires_review");
        await InheritMembershipAsync(db, token, contract.Id);
        var mode = ContractPaymentModes.Of(contract);
        var cycle = ContractChargeSnapshot.RentCycleOf(contract);
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO advance_rent_tenancy_contracts(tenancy_id,contract_id)
            SELECT DISTINCT b.tenancy_id,{contract.Id} FROM advance_rent_batches b
            WHERE b.room_id={contract.RoomId} AND b.payment_mode={mode} AND b.status IN ('REGISTERED','FUNDED','EXHAUSTED')
              AND CASE WHEN {cycle.Version}=2 THEN bhome24_advance_rent_period_version(b.source_contract_id)=2 AND
                    bhome24_advance_rent_signed_price(b.source_contract_id)->>'RentCycleId'={cycle.Id.ToString()}
                  ELSE bhome24_advance_rent_period_version(b.source_contract_id)=1 END
              AND (EXISTS(SELECT 1 FROM advance_rent_tenancy_contracts m JOIN contracts c ON c.id=m.contract_id
                WHERE m.tenancy_id=b.tenancy_id AND c.room_id=b.room_id AND c.id<>{contract.Id}
                  AND c.activated_at IS NOT NULL AND c.start_date<={contract.StartDate} AND c.actual_end_date IS NULL
                  AND c.status IN ({(short)BHome.Domain.TenantContracts.ContractStatus.Active},{(short)BHome.Domain.TenantContracts.ContractStatus.Expired}))
                OR b.status='REGISTERED' AND EXISTS(SELECT 1 FROM contracts source WHERE source.id=b.source_contract_id
                  AND source.status={(short)BHome.Domain.TenantContracts.ContractStatus.PendingActivation}
                  AND source.start_date<={contract.EndDate} AND source.end_date>={contract.StartDate}
                  AND {contract.Status == BHome.Domain.TenantContracts.ContractStatus.PendingActivation}))
            ON CONFLICT DO NOTHING
            """, token);
    }

    internal static FixedChargeSource? RentSource(InvoiceItem line)
    {
        if (!string.IsNullOrWhiteSpace(line.UtilityCalculationSnapshot))
        {
            using var json = JsonDocument.Parse(line.UtilityCalculationSnapshot);
            if (json.RootElement.TryGetProperty("kind", out var kind) && kind.GetString() is "FixedChargeCoverage/v1" or "FixedChargeCoverage/v2")
                return json.RootElement.GetProperty("source").Deserialize<FixedChargeSource>(Json)
                    ?? throw new PaymentException(409, "advance_rent_charge_period_invalid");
        }
        // Historical lines without the period snapshot charged their own month.
        return null;
    }

    internal static DateOnly RentPeriod(Invoice invoice, InvoiceItem line) => RentSource(line)?.BillingPeriod ?? invoice.BillingPeriod;

    // Read-only projection: drafts preview funded, unused rent; issued invoices
    // report the net immutable usage ledger, including reversals. Never allocate here.
    internal static async Task<decimal> ReadInvoiceAmountAsync(BHomePersistenceContext db, Invoice invoice, CancellationToken token)
    {
        if (db is not Compact24DbContext { UsesArchiveProjection: false }) return 0;
        if (invoice.Status == InvoiceStatus.Final)
            return await InvoicePayments(db).Where(p => p.InvoiceId == invoice.Id).SumAsync(p => (decimal?)p.Amount, token) ?? 0;
        var rent = invoice.Lines.SingleOrDefault(l => l.ChargeCode == "RENT" && l.Category == BHome.Domain.PropertyManagement.ChargeCategory.Rent);
        if (rent is null || rent.Amount <= 0) return 0;
        var source = RentSource(rent);
        var period = source?.BillingPeriod ?? invoice.BillingPeriod;
        var cycleId = source?.RentCycleId?.ToString();
        var candidates = await db.Database.SqlQuery<AdvanceRentPreviewBasis>($"""
            SELECT p.amount AS "Amount",COALESCE((SELECT sum(u.amount) FROM advance_rent_usages u WHERE u.period_id=p.id),0) AS "Used"
            FROM advance_rent_periods p JOIN advance_rent_batches b ON b.id=p.batch_id
            JOIN advance_rent_tenancy_contracts m ON m.tenancy_id=b.tenancy_id AND m.contract_id={invoice.RepresentativeContractId}
            WHERE b.room_id={invoice.RoomId} AND p.period_start={period}
              AND b.payment_mode=bhome24_contract_payment_mode({invoice.RepresentativeContractId})
              AND CASE WHEN {cycleId}::text IS NULL THEN bhome24_advance_rent_period_version(b.source_contract_id)=1
                ELSE bhome24_advance_rent_period_version(b.source_contract_id)=2 AND
                    bhome24_advance_rent_signed_price(b.source_contract_id)->>'RentCycleId'={cycleId} END
              AND p.state='AVAILABLE' AND b.status='FUNDED'
            """).ToArrayAsync(token);
        if (candidates.Length != 1) return 0; // ambiguous or unfunded: do not promise a deduction
        var candidate = candidates[0];
        if (candidate.Amount <= 0 || candidate.Used < 0 || candidate.Used > candidate.Amount) return 0;
        return DesiredAmount(candidate.Amount, candidate.Used, rent.Amount, invoice.Total, 0);
    }

    internal static async Task ApplyInvoiceAsync(BHomePersistenceContext db, Guid invoiceId, CancellationToken token)
    {
        if (db is not Compact24DbContext { UsesArchiveProjection: false } compact) return;
        if (db.Database.CurrentTransaction is null) throw new InvalidOperationException("Advance rent usage requires the protected ledger transaction.");
        var invoice = (await NativeInvoicePersistence.ReadAsync(compact, compact.Set<Invoice>().AsNoTracking()
            .Where(i => i.Id == invoiceId), token)).SingleOrDefault();
        if (invoice is null || invoice.Status != InvoiceStatus.Final) return;
        await InheritMembershipAsync(db, token, invoice.RepresentativeContractId);
        var rent = invoice.Lines.SingleOrDefault(l => l.ChargeCode == "RENT" && l.Category == BHome.Domain.PropertyManagement.ChargeCategory.Rent);
        if (rent is null) return;
        var sourceBasis = RentSource(rent);
        var period = sourceBasis?.BillingPeriod ?? invoice.BillingPeriod;
        var cycleId = sourceBasis?.RentCycleId?.ToString();
        var candidates = await db.Database.SqlQuery<AdvanceRentPeriodBasis>($"""
            SELECT p.id AS "Id",p.amount AS "Amount",p.state AS "State",b.status AS "BatchStatus"
            FROM advance_rent_periods p JOIN advance_rent_batches b ON b.id=p.batch_id
            JOIN advance_rent_tenancy_contracts m ON m.tenancy_id=b.tenancy_id AND m.contract_id={invoice.RepresentativeContractId}
            WHERE b.room_id={invoice.RoomId} AND p.period_start={period}
              AND b.payment_mode=bhome24_contract_payment_mode({invoice.RepresentativeContractId})
              AND CASE WHEN {cycleId}::text IS NULL THEN bhome24_advance_rent_period_version(b.source_contract_id)=1
                ELSE bhome24_advance_rent_period_version(b.source_contract_id)=2 AND
                    bhome24_advance_rent_signed_price(b.source_contract_id)->>'RentCycleId'={cycleId} END
              AND p.state IN ('AVAILABLE','RELEASED') AND b.status IN ('FUNDED','EXHAUSTED','SETTLED')
            FOR UPDATE OF p,b
            """).ToArrayAsync(token);
        if (candidates.Length > 1) throw new PaymentException(409, "advance_rent_period_overlap_requires_review");
        if (candidates.SingleOrDefault() is not { } source) return;
        var adjustments = await db.FinalApprovedDecisions().Where(d => d.InvoiceId == invoiceId && d.ChargeCode == "RENT")
            .SumAsync(d => (decimal?)d.Delta, token) ?? 0;
        var payableRent = Math.Max(0, rent.Amount + adjustments);
        var invoiceAdjustment = await db.FinalApprovedDecisions().Where(d => d.InvoiceId == invoiceId)
            .SumAsync(d => (decimal?)d.Delta, token) ?? 0;
        var ordinaryPaid = await db.Set<BHome.Domain.PaymentsDebt.PaymentAllocation>().Where(a => a.TargetInvoiceId == invoiceId)
            .SumAsync(a => (decimal?)a.Amount, token) ?? 0;
        var otherUsage = await db.Database.SqlQuery<decimal>($"""
            SELECT COALESCE(sum(amount),0) AS "Value" FROM advance_rent_usages
            WHERE period_id={source.Id} AND invoice_id IS DISTINCT FROM {invoiceId}
            """).SingleAsync(token);
        var desired = DesiredAmount(source.Amount, otherUsage, payableRent, invoice.Total + invoiceAdjustment, ordinaryPaid);
        var current = await db.Database.SqlQuery<decimal>($"""
            SELECT COALESCE(sum(amount),0) AS "Value" FROM advance_rent_usages
            WHERE period_id={source.Id} AND invoice_id={invoiceId}
            """).SingleAsync(token);
        if (desired == current) return;
        if (source.State == "RELEASED" || source.BatchStatus == "SETTLED")
        {
            if (current > desired) throw new AdjustmentException(409, "settled_advance_rent_adjustment_requires_review");
            return;
        }
        if (source.BatchStatus == "EXHAUSTED")
        {
            var restored = await db.Database.ExecuteSqlInterpolatedAsync($"""
                UPDATE advance_rent_batches b SET status='FUNDED'
                WHERE b.id=(SELECT batch_id FROM advance_rent_periods WHERE id={source.Id}) AND b.status='EXHAUSTED'
                  AND NOT EXISTS(SELECT 1 FROM advance_rent_batches other WHERE other.room_id=b.room_id
                    AND other.payment_mode=b.payment_mode AND other.id<>b.id AND other.status IN ('REGISTERED','FUNDED'))
                """, token);
            if (restored != 1) throw new AdjustmentException(409, "advance_rent_period_overlap_requires_review");
        }
        var live = await db.Database.SqlQuery<AdvanceRentUsageBasis>($"""
            SELECT u.id AS "Id",u.amount AS "Amount" FROM advance_rent_usages u
            WHERE u.period_id={source.Id} AND u.invoice_id={invoiceId} AND u.amount>0
              AND NOT EXISTS(SELECT 1 FROM advance_rent_usages r WHERE r.reversal_of_usage_id=u.id)
            """).ToArrayAsync(token);
        foreach (var usage in live)
            await WriteAsync(db, source.Id, invoiceId, -usage.Amount, usage.Id, token);
        if (desired > 0) await WriteAsync(db, source.Id, invoiceId, desired, null, token);
        await MarkExhaustedAsync(db, source.Id, token);
    }

    internal static decimal DesiredAmount(decimal fundedRent, decimal otherUsage, decimal rentPayable,
        decimal invoicePayable, decimal ordinaryPaid)
    {
        if (fundedRent <= 0 || otherUsage < 0 || otherUsage > fundedRent || rentPayable < 0 || ordinaryPaid < 0)
            throw new PaymentException(409, "advance_rent_ledger_integrity_failed");
        return Math.Min(fundedRent - otherUsage, Math.Min(rentPayable, Math.Max(0, invoicePayable - ordinaryPaid)));
    }

    private static Task<int> WriteAsync(BHomePersistenceContext db, Guid period, Guid invoice, decimal amount,
        Guid? reversal, CancellationToken token) => db.Database.ExecuteSqlInterpolatedAsync($"""
        INSERT INTO advance_rent_usages(id,period_id,invoice_id,amount,reversal_of_usage_id,created_at,operation_key)
        VALUES({Guid.NewGuid()},{period},{invoice},{amount},{reversal},{DateTimeOffset.UtcNow},{Guid.NewGuid()})
        """, token);

    internal static async Task ApplySettlementChargeAsync(BHomePersistenceContext db, SettlementReceivable charge, CancellationToken token)
    {
        if (db is not Compact24DbContext { UsesArchiveProjection: false } ||
            charge.FixedCharge is not { Category: "Rent", ChargeCode: "RENT" } rent || charge.Amount <= 0) return;
        await InheritMembershipAsync(db, token, charge.ContractId);
        var sources = await db.Database.SqlQuery<AdvanceRentPeriodBasis>($"""
            SELECT p.id AS "Id",p.amount AS "Amount",p.state AS "State",b.status AS "BatchStatus"
            FROM advance_rent_periods p JOIN advance_rent_batches b ON b.id=p.batch_id
            JOIN advance_rent_tenancy_contracts m ON m.tenancy_id=b.tenancy_id AND m.contract_id={charge.ContractId}
            WHERE b.room_id={charge.RoomId} AND b.status='FUNDED' AND p.state='AVAILABLE'
              AND b.payment_mode=bhome24_contract_payment_mode({charge.ContractId})
              AND p.period_start={rent.BillingPeriod}
              AND CASE WHEN {rent.RentCycleId?.ToString()}::text IS NULL THEN bhome24_advance_rent_period_version(b.source_contract_id)=1
                ELSE bhome24_advance_rent_period_version(b.source_contract_id)=2 AND
                    bhome24_advance_rent_signed_price(b.source_contract_id)->>'RentCycleId'={rent.RentCycleId?.ToString()} END
            FOR UPDATE OF p,b
            """).ToArrayAsync(token);
        if (sources.Length > 1) throw ContractException.Conflict("advance_rent_period_overlap_requires_review");
        if (sources.SingleOrDefault() is not { } source) return;
        var used = await db.Database.SqlQuery<decimal>($"""
            SELECT COALESCE(sum(amount),0) AS "Value" FROM advance_rent_usages WHERE period_id={source.Id}
            """).SingleAsync(token);
        var ordinaryPaid = await db.Set<BHome.Domain.PaymentsDebt.PaymentAllocation>().Where(a =>
            a.TargetSettlementContractId == charge.ContractId && a.SettlementReceivableId == charge.Id)
            .SumAsync(a => (decimal?)a.Amount, token) ?? 0;
        var amount = Math.Min(source.Amount - used, Math.Max(0, charge.Amount - ordinaryPaid));
        if (amount <= 0) return;
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO advance_rent_usages(id,period_id,settlement_contract_id,settlement_receivable_id,
              amount,created_at,operation_key)
            VALUES({Guid.NewGuid()},{source.Id},{charge.ContractId},{charge.Id},{amount},{DateTimeOffset.UtcNow},{Guid.NewGuid()})
            """, token);
        await MarkExhaustedAsync(db, source.Id, token);
    }

    internal static Task<decimal> SettlementPaidAsync(BHomePersistenceContext db, Guid contract, Guid receivable, CancellationToken token) =>
        db is not Compact24DbContext { UsesArchiveProjection: false } ? Task.FromResult(0m) : db.Database.SqlQuery<decimal>($"""
            SELECT COALESCE(sum(amount),0) AS "Value" FROM advance_rent_usages
            WHERE settlement_contract_id={contract} AND settlement_receivable_id={receivable}
            """).SingleAsync(token);

    // The final, physically inspected departure is agreed by Owner and Tenant.
    // A different occupant's departure or an expired, unresolved tenancy cannot
    // release the room's source money. Freeze the amount before refunds exist.
    internal static async Task ReleaseAtAcceptedRoomEndAsync(BHomePersistenceContext db, Guid contractId, CancellationToken token)
    {
        if (db is not Compact24DbContext { UsesArchiveProjection: false }) return;
        var contract = await NativeSettlementReads.ContractAsync(db, contractId, token) ?? throw ContractException.Missing();
        var inspection = await NativeSettlementReads.InspectionAsync(db, contractId, token);
        var move = await NativeSettlementReads.MoveAsync(db, contractId, token);
        if (inspection is null || move?.ApprovedAt is null) return;
        var observed = JsonSerializer.Deserialize<HandoverSnapshot>(inspection.ObservedSnapshot)
            ?? throw ContractException.Conflict("inspection_snapshot_invalid");
        if (observed.Date == default) throw ContractException.Conflict("inspection_snapshot_invalid");
        var mode = ContractPaymentModes.Of(contract);
        var modes = PaymentObligationQueries.ContractModes(db);
        var other = await db.Set<BHome.Domain.TenantContracts.Contract>().AsNoTracking().AnyAsync(c =>
            c.RoomId == contract.RoomId && c.Id != contractId && c.ActivatedAt != null &&
            (c.ContractType == BHome.Domain.TenantContracts.ContractKind.Main || c.ContractType == BHome.Domain.TenantContracts.ContractKind.Renewal) &&
            (c.Status == BHome.Domain.TenantContracts.ContractStatus.Active || c.Status == BHome.Domain.TenantContracts.ContractStatus.Expired) &&
            modes.Any(m => m.Id == c.Id && (m.PaymentMode ?? (m.IsDevelopmentDemo ? "Test" : "Live")) == mode), token);
        if (other) return;
        await InheritMembershipAsync(db, token, contractId);
        var batches = await db.Database.SqlQuery<Guid>($"""
            SELECT b.id AS "Value" FROM advance_rent_batches b
            JOIN advance_rent_tenancy_contracts m ON m.tenancy_id=b.tenancy_id AND m.contract_id={contractId}
            WHERE b.room_id={contract.RoomId} AND b.payment_mode={mode} AND b.status IN ('FUNDED','EXHAUSTED') FOR UPDATE OF b
            """).ToArrayAsync(token);
        foreach (var batch in batches)
        {
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                UPDATE advance_rent_periods p SET state='RELEASED',
                  released_amount=p.amount-(SELECT COALESCE(sum(u.amount),0) FROM advance_rent_usages u WHERE u.period_id=p.id)
                WHERE p.batch_id={batch} AND p.state='AVAILABLE'
                """, token);
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                UPDATE advance_rent_batches SET status='SETTLED',settlement_contract_id={contractId},settled_at={DateTimeOffset.UtcNow}
                WHERE id={batch} AND status IN ('FUNDED','EXHAUSTED')
                """, token);
        }
    }

    private static Task<int> MarkExhaustedAsync(BHomePersistenceContext db, Guid periodId, CancellationToken token) =>
        db.Database.ExecuteSqlInterpolatedAsync($"""
            UPDATE advance_rent_batches b SET status='EXHAUSTED'
            WHERE b.id=(SELECT batch_id FROM advance_rent_periods WHERE id={periodId}) AND b.status='FUNDED' AND b.closed_at IS NOT NULL
              AND NOT EXISTS(SELECT 1 FROM advance_rent_periods p WHERE p.batch_id=b.id AND p.state='AVAILABLE'
                AND p.amount>(SELECT COALESCE(sum(u.amount),0) FROM advance_rent_usages u WHERE u.period_id=p.id))
            """, token);

    internal static Task<decimal> ReleasedForReceiptAsync(BHomePersistenceContext db, Guid receipt, CancellationToken token) =>
        db is not Compact24DbContext { UsesArchiveProjection: false } ? Task.FromResult(0m) : db.Database.SqlQuery<decimal>($"""
            SELECT COALESCE(sum(p.released_amount),0) AS "Value" FROM advance_rent_periods p
            JOIN advance_rent_batches b ON b.id=p.batch_id
            WHERE b.source_payment_id={receipt} AND b.status='SETTLED' AND p.state='RELEASED'
            """).SingleAsync(token);

    internal static Task<Guid?> SettlementForReceiptAsync(BHomePersistenceContext db, Guid receipt, CancellationToken token) =>
        db is not Compact24DbContext { UsesArchiveProjection: false } ? Task.FromResult<Guid?>(null) : db.Database.SqlQuery<Guid?>($"""
            SELECT settlement_contract_id AS "Value" FROM advance_rent_batches
            WHERE source_payment_id={receipt} AND status='SETTLED'
            """).SingleOrDefaultAsync(token);

    internal static Task<decimal> PendingRoomRefundAsync(BHomePersistenceContext db, Guid contract, CancellationToken token) =>
        db is not Compact24DbContext { UsesArchiveProjection: false } ? Task.FromResult(0m) : db.Database.SqlQuery<decimal>($"""
            SELECT COALESCE(sum(GREATEST(0,p.amount-
              (SELECT COALESCE(sum(a.amount),0) FROM payment_allocations a WHERE a.source_payment_id=p.id)+
              (SELECT COALESCE(sum(rp.released_amount),0) FROM advance_rent_periods rp WHERE rp.batch_id=b.id)-
              (SELECT COALESCE(sum(r.requested_amount),0) FROM refund_requests r
                WHERE r.source_payment_id=p.id AND r.status='COMPLETED' AND r.executed_at IS NOT NULL
                  AND EXISTS(SELECT 1 FROM jsonb_array_elements(r.history) h
                    WHERE h->>'recordType'='ExcessReceiptRefundV1'
                      AND h->'state'->'upload'->>'objectKey'=r.execution_evidence_key
                      AND h->'state'->'upload'->>'externalReference'=r.external_refund_reference
                      AND h->'state'->'upload'->>'sha256' ~ '^[A-F0-9]{64}$'
                      AND EXISTS(SELECT 1 FROM jsonb_array_elements(COALESCE(h->'state'->'events','[]'::jsonb)) e
                        WHERE e->>'action'='Completed'))))),0) AS "Value"
            FROM advance_rent_batches b JOIN payments p ON p.id=b.source_payment_id
            WHERE b.settlement_contract_id={contract} AND b.status='SETTLED'
            """).SingleAsync(token);
}

internal sealed class AdvanceRentInvoicePaid
{
    public Guid InvoiceId { get; set; }
    public decimal Amount { get; set; }
}
internal sealed class AdvanceRentPreviewBasis
{
    public decimal Amount { get; set; }
    public decimal Used { get; set; }
}
internal sealed class AdvanceRentPeriodBasis
{
    public Guid Id { get; set; }
    public decimal Amount { get; set; }
    public string State { get; set; } = "";
    public string BatchStatus { get; set; } = "";
}
internal sealed class AdvanceRentUsageBasis
{
    public Guid Id { get; set; }
    public decimal Amount { get; set; }
}
