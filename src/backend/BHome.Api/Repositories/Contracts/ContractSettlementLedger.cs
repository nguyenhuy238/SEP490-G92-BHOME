using System.Security.Cryptography;
using System.Text.Json;
using BHome.Application.Contracts;
using BHome.Application.Billing;
using BHome.Application.PaymentsDebt;
using BHome.Application.Storage;
using BHome.Application.Finance;
using BHome.Domain.Billing;
using BHome.Domain.PaymentsDebt;
using BHome.Domain.TenantContracts;
using BHome.Infrastructure.Billing;
using BHome.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using BHome.Infrastructure.Persistence.Compact24;
using BHome.Infrastructure.PaymentsDebt;
using Native = BHome.Domain.Entities;
namespace BHome.Infrastructure.Contracts;

internal sealed class ContractSettlementLedger(BHomePersistenceContext db, IContractDepositPosition? positions = null,
    IPaymentRepository? payments = null, IDepositDeductionEvidence? deductionEvidence = null,
    ISettlementChargeEvidence? chargeEvidence = null, IMainInitialPaymentLedger? initialPayments = null,
    ISettlementReceivablesRepository? settlementRecords = null, IObjectStorage? storage = null,
    BHome.Application.Ocr.IIdentityProtection? identityProtection = null) : IContractSettlementLedger, IContractSettlementDetails
{
    private async Task<bool> VerifyReturnedDepositAsync(Guid contractId, Guid proposalId, Guid[] depositIds, string reference, decimal amount, CancellationToken token)
    {
        if (storage is null) return false;
        var rows = await db.Database.SqlQuery<CompletedDepositProof>($"""
            SELECT r.requested_amount AS "Amount", r.execution_evidence_key AS "ObjectKey",
                r.external_refund_reference AS "ExternalReference", latest.state::text AS "State"
            FROM refund_requests r
            JOIN LATERAL (SELECT h->'state' AS state FROM jsonb_array_elements(r.history) WITH ORDINALITY e(h,n)
              WHERE h->>'recordType'='SecurityDepositRefundV1' ORDER BY n DESC LIMIT 1) latest ON true
            JOIN refund_requests petition ON petition.id::text=latest.state->'moveOutPetition'->>'id'
            JOIN LATERAL (SELECT h->'state' AS state FROM jsonb_array_elements(petition.history) WITH ORDINALITY e(h,n)
              WHERE h->>'recordType'='TenantRefundPetitionV1' ORDER BY n DESC LIMIT 1) approved ON true
            WHERE r.source_deposit_contract_id=ANY({depositIds}) AND r.status='COMPLETED'
              AND latest.state->>'settlementContractId'={contractId.ToString()}
              AND petition.status='APPROVED' AND petition.source_payment_id IS NULL AND petition.source_deposit_contract_id IS NULL
              AND petition.beneficiary_resident_id=r.beneficiary_resident_id
              AND petition.requested_amount=r.requested_amount
              AND latest.state->'moveOutPetition'->>'beneficiaryResidentId'=r.beneficiary_resident_id::text
              AND latest.state->'moveOutPetition'->>'version'=petition.version::text
              AND latest.state->'moveOutPetition'->>'proposalId'={proposalId.ToString()}
              AND approved.state->>'sourceContractId'={contractId.ToString()}
              AND approved.state->>'moveOutProposalId'={proposalId.ToString()}
              AND latest.state->'moveOutPetition'->>'recipientBankName'=approved.state->>'recipientBankName'
              AND latest.state->'moveOutPetition'->>'recipientAccountNumber'=approved.state->>'recipientAccountNumber'
              AND latest.state->'moveOutPetition'->>'recipientAccountHolder'=approved.state->>'recipientAccountHolder'
            """).ToArrayAsync(token);
        if (rows.Sum(r => r.Amount) != amount) return false;
        using var deadline = CancellationTokenSource.CreateLinkedTokenSource(token);
        deadline.CancelAfter(TimeSpan.FromSeconds(30));
        foreach (var row in rows)
        {
            try
            {
                var state = JsonSerializer.Deserialize<RefundState>(row.State, new JsonSerializerOptions(JsonSerializerDefaults.Web));
                if (state?.SourceReference != reference || state.MoveOutPetition?.Amount != row.Amount || state.Upload is not { } proof ||
                    proof.ObjectKey != row.ObjectKey || proof.ExternalReference != row.ExternalReference ||
                    proof.Length is <= 0 or > 5 * 1024 * 1024 ||
                    !state.Events.Any(e => e.Action == "Completed" && e.Key == proof.Key && e.Fingerprint == proof.Fingerprint))
                    return false;
                await PrivateImageEvidence.CopyVerifiedAsync(storage, proof.ObjectKey, proof.Length, proof.Sha256,
                    Stream.Null, deadline.Token, StringComparison.Ordinal);
            }
            catch (Exception e) when (e is JsonException or PrivateImageIntegrityException or FileNotFoundException)
            { return false; }
        }
        return true;
    }
    private async Task<MoveOutChargeProposal?> AcceptedApprovalAsync(Contract contract, ContractMoveOut? move,
        ContractFinalInspection? inspection, MoveOutChargeProposal? proposal, CancellationToken token)
    {
        if (settlementRecords is null || db is not Compact24DbContext || move?.ApprovedAt is null || move.InspectedAt is null ||
            move.Status is not (MoveOutStatus.Inspected or MoveOutStatus.PendingSettlement or MoveOutStatus.Settled or MoveOutStatus.Completed) ||
            inspection is null || inspection.OwnerDecision is not (null or "Confirmed") ||
            inspection.StaffId != move.InspectedByUserId) return null;
        if (proposal is null || proposal.ContractId != contract.Id || proposal.OwnerUserId != contract.OwnerSignerId) return null;
        var feedback = await settlementRecords.ProposalFeedbackAsync(contract.Id, proposal.Id, token);
        var source = await settlementRecords.ProposalSourceAsync(contract.Id, token);
        return MoveOutProposalSettlementRules.MatchesApprovedLedger(proposal, feedback, source) ? proposal : null;
    }

    // Periodic invoice N prices rent N+1. Never use the invoice header month
    // as proof of rent for a different period. Historical lines without a
    // coverage snapshot retain their original invoice-period semantics.
    private static bool CoversRent(Invoice invoice, InvoiceItem line, DateOnly period, decimal rent, Guid? rentCycleId = null)
    {
        if (invoice.Status != InvoiceStatus.Final || line.Category != BHome.Domain.PropertyManagement.ChargeCategory.Rent ||
            line.ChargeCode != "RENT" || (line.CalculatedAmount ?? line.Amount) < rent) return false;
        if (string.IsNullOrWhiteSpace(line.UtilityCalculationSnapshot)) return rentCycleId is null && invoice.BillingPeriod == period;
        try
        {
            using var json = JsonDocument.Parse(line.UtilityCalculationSnapshot);
            if (!json.RootElement.TryGetProperty("kind", out var kind) || kind.GetString() is not ("FixedChargeCoverage/v1" or "FixedChargeCoverage/v2") ||
                !json.RootElement.TryGetProperty("source", out var value)) return false;
            var source = value.Deserialize<FixedChargeSource>();
            return source is not null && source.BillingPeriod == period && source.RentCycleId == rentCycleId && source.ChargeCode == "RENT" && source.Category == "Rent" &&
                source.CumulativePricedAmount - source.AlreadyPricedAmount >= rent;
        }
        catch (JsonException) { return false; }
    }

    // New periodic invoices use the issuance month as the header, not the
    // preceding usage period. Keep the original semantics for historical rows.
    private static ContractBillingPeriod? FrozenContractPeriod(Invoice invoice)
    {
        if (string.IsNullOrWhiteSpace(invoice.ScheduleSnapshot)) return null;
        try { return JsonSerializer.Deserialize<BillingSchedule>(invoice.ScheduleSnapshot)?.ContractPeriod; }
        catch (JsonException) { return null; }
    }

    // A missed meter visit can leave a zero draft for the preceding usage
    // period. Only a continuous, paid reading pair from the last final invoice
    // to this inspection can replace it. Rent is checked separately below.
    internal static bool CoversMeterDraft(Invoice draft, ContractBillingPeriod period,
        Invoice previous, IEnumerable<SettlementUtilitySource> utilities, Guid electricity, Guid water)
    {
        if (draft.Status != InvoiceStatus.Draft || draft.Type != "PERIODIC" || draft.Total != 0 ||
            draft.Lines.Any(l => l.Category != BHome.Domain.PropertyManagement.ChargeCategory.Rent || l.Amount != 0) ||
            draft.MissingInputs.Length == 0 || draft.MissingInputs.Any(m => m is not
                ("confirmed_reading_Electricity" or "confirmed_reading_Water")) ||
            previous.Status != InvoiceStatus.Final || previous.Type != "PERIODIC" ||
            previous.RoomId != draft.RoomId || previous.BillingPeriod >= draft.BillingPeriod)
            return false;

        bool Covered(Guid reading) => utilities.Any(u =>
            u.Final.ReadingId == reading && u.Final.Date >= period.RentStart &&
            u.Baseline.SourceKind == "FinalInvoice" && u.Baseline.Date <= period.UsageEnd &&
            u.Final.Value - u.Baseline.Value == u.Quantity && u.Quantity >= 0 &&
            previous.Lines.Any(l => l.Id == u.Baseline.SourceId && l.MeterReadingId == u.Baseline.ReadingId));
        return Covered(electricity) && Covered(water);
    }

    private static bool SameCalendarMonth(DateOnly date, DateOnly month) =>
        date.Year == month.Year && date.Month == month.Month;

    public async Task<bool> VerifiedInitialRentCoveredAsync(Guid id, DateOnly period, decimal rent, CancellationToken token)
    {
        var current = await NativeSettlementReads.ContractAsync(db, id, token) ?? throw ContractException.Missing();
        var root = current;
        var visited = new HashSet<Guid> { id };
        while (root.PreviousContractId is { } parent)
        {
            if (!visited.Add(parent) || visited.Count > 100) throw ContractException.Conflict("contract_version_integrity_failed");
            root = await NativeSettlementReads.ContractAsync(db, parent, token) ?? throw new InvalidOperationException("Missing previous contract.");
            if (root.RoomId != current.RoomId || root.TenantUserId != current.TenantUserId) throw ContractException.Conflict("contract_version_integrity_failed");
        }
        return await InitialRentCoveredAsync(root, period, rent, token);
    }

    private async Task<bool> InitialRentCoveredAsync(Contract root, DateOnly period, decimal rent, CancellationToken token)
    {
        var cycle = ContractChargeSnapshot.RentCycleOf(root);
        if (cycle.Version == AdvanceRentPlan.ContractMonthVersion)
        {
            if (initialPayments is null || cycle.Id is null || period != cycle.Anchor) return false;
            var anchor = cycle.Id == root.Id ? root : await NativeSettlementReads.ContractAsync(db, cycle.Id.Value, token);
            if (anchor is null || anchor.StartDate != cycle.Anchor || anchor.RoomId != root.RoomId ||
                ContractChargeSnapshot.RentCycleOf(anchor) != cycle || ContractPaymentModes.Of(anchor) != ContractPaymentModes.Of(root))
                return false;
            var initial = await initialPayments.ReadAsync(anchor.Id, token);
            return initial is not null && initial.ContractId == anchor.Id && initial.SnapshotHash == anchor.SnapshotHashOrEmpty &&
                initial.MonthlyRent == rent && initial.SharedInvoiceId is null && initial.SharedRentContractId is null &&
                await initialPayments.SatisfiedAsync(anchor.Id, token) &&
                (await initialPayments.OutstandingAsync(initial, token)).RentAndFees == 0;
        }
        if (initialPayments is null || root.StartDate.Year != period.Year || root.StartDate.Month != period.Month) return false;
        var source = root;
        var visited = new HashSet<Guid>();
        while (visited.Add(source.Id) && visited.Count <= 100)
        {
            var order = await initialPayments.ReadAsync(source.Id, token);
            // A legacy active flag, a shared pointer alone, or an order for a
            // different signed contract is not proof of rent payment.
            if (order is null || order.ContractId != source.Id || order.SnapshotHash != source.SnapshotHashOrEmpty ||
                order.MonthlyRent != rent || !await initialPayments.SatisfiedAsync(source.Id, token))
                return false;
            if (order.SharedInvoiceId is { } invoiceId)
                return await PaidSharedRentInvoiceAsync(root, period, rent, invoiceId, null, token);
            if (order.SharedRentContractId is { } rentId)
            {
                var next = await NativeSettlementReads.ContractAsync(db, rentId, token);
                if (next is null || next.RoomId != root.RoomId || ContractPaymentModes.Of(next) != ContractPaymentModes.Of(root))
                    return false;
                if (next.StartDate < period)
                    return await PaidSharedRentInvoiceAsync(root, period, rent, null, next.TenantUserId, token);
                if (next.StartDate >= period.AddMonths(1)) return false;
                source = next;
                continue;
            }
            return source.StartDate >= period && source.StartDate < period.AddMonths(1) &&
                (await initialPayments.OutstandingAsync(order, token)).RentAndFees == 0;
        }
        return false;
    }
    private async Task<bool> PaidSharedRentInvoiceAsync(Contract root, DateOnly period, decimal rent,
        Guid? invoiceId, Guid? tenantId, CancellationToken token, Guid? rentCycleId = null)
    {
        if (db is not Compact24DbContext native || invoiceId is null && tenantId is null && rentCycleId is null) return false;
        // A joining occupant may not be a recipient of the invoice that
        // already settled this room cycle. Check the precise signed source
        // internally; never add that invoice to the occupant's visible ledger.
        Guid[] cycleInvoices = [];
        if (rentCycleId is { } cycle)
        {
            var (first, last) = FixedChargeCoverageRepository.V2InvoiceWindow(period);
            cycleInvoices = await db.Database.SqlQuery<Guid>($"""
                SELECT DISTINCT i.id AS "Value" FROM invoices i JOIN invoice_items l ON l.invoice_id=i.id
                WHERE i.room_id={root.RoomId} AND i.status=1 AND i.invoice_type='PERIODIC' AND l.charge_code='RENT'
                  AND i.billing_period>={first} AND i.billing_period<={last}
                  AND NULLIF(l.calculation_snapshot->'compactState'->>'utilityCalculationSnapshot','')::jsonb->'source'->>'BillingPeriod'={period.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture)}
                  AND NULLIF(l.calculation_snapshot->'compactState'->>'utilityCalculationSnapshot','')::jsonb->'source'->>'RentCycleId'={cycle.ToString()}
                LIMIT 501
                """).ToArrayAsync(token);
            if (cycleInvoices.Length > 500) throw ContractException.Conflict("fixed_charge_history_review_required");
        }
        var candidates = await NativeInvoicePersistence.ReadAsync(native,
            native.Set<BHome.Domain.Billing.Invoice>().AsNoTracking().Where(i =>
                i.RoomId == root.RoomId && i.Status == InvoiceStatus.Final && i.InvoiceType == "PERIODIC" &&
                (invoiceId == null || i.Id == invoiceId) &&
                (tenantId == null || i.RecipientUserIds.Contains(tenantId.Value)) &&
                (rentCycleId != null ? cycleInvoices.Contains(i.Id) : i.BillingPeriod == period || i.BillingPeriod == period.AddMonths(-1)))
                .Take(rentCycleId is null ? 3 : 501), token);
        foreach (var invoice in candidates.Where(i => i.Lines.Any(line => CoversRent(i, line, period, rent, rentCycleId))))
        {
            var reference = await NativeSettlementReads.ContractAsync(db, invoice.RepresentativeContractId, token);
            if (reference is null || ContractPaymentModes.Of(reference) != ContractPaymentModes.Of(root)) continue;
            var balance = await db.FinancialsAsync(invoice.Id, token);
            if (balance.OutstandingAmount == 0 && balance.PotentialExcessAmount == 0 &&
                (payments is null || !await payments.PendingReviewAsync(invoice.Id, token)) &&
                !await native.Set<InvoiceAdjustment>().AnyAsync(a => a.InvoiceId == invoice.Id && a.DecisionSnapshot == null, token))
                return true;
        }
        return false;
    }
    internal static async Task<(Contract DepositRoot, bool Deferred)> ResolveDepositAsync(
        BHomePersistenceContext db, IMainInitialPaymentLedger? initialPayments, Contract c, Contract root, CancellationToken t)
    {
        if (db is not BHome.Infrastructure.Persistence.Compact24.Compact24DbContext || initialPayments is null)
            return (root, false);
        var depositRoot = root;
        var visited = new HashSet<Guid> { root.Id };
        while ((await initialPayments.ReadAsync(depositRoot.Id, t))?.SharedDepositContractId is { } source)
        {
            if (!visited.Add(source) || visited.Count > 100)
                throw ContractException.Conflict("deposit_ledger_reconciliation_required");
            depositRoot = await NativeSettlementReads.ContractAsync(db, source, t)
                ?? throw ContractException.Conflict("deposit_ledger_reconciliation_required");
            if (depositRoot.RoomId != root.RoomId)
                throw ContractException.Conflict("deposit_ledger_reconciliation_required");
        }
        var anchor = depositRoot.Id;
        var members = await db.Database.SqlQuery<Guid>($"""
            WITH RECURSIVE members(id) AS (
              SELECT {anchor}
              UNION
              SELECT (task_data->'state'->>'contractId')::uuid
              FROM operational_tasks JOIN members m ON task_data->'state'->>'sharedDepositContractId'=m.id::text
              WHERE task_data->>'recordType'='MainInitialPaymentV1'
            ), versions(id) AS (
              SELECT id FROM members
              UNION
              SELECT c.id FROM contracts c JOIN versions v ON c.previous_contract_id=v.id
            )
            SELECT id AS "Value" FROM versions
            """).ToArrayAsync(t);
        if (!members.Any(id => id != c.Id && id != root.Id) && anchor == root.Id) return (root, false);
        var otherOpen = await db.Set<BHome.Domain.TenantContracts.Contract>().AnyAsync(other => members.Contains(other.Id) && other.Id != c.Id &&
            (other.Status == ContractStatus.Active || other.Status == ContractStatus.Expired || other.Status == ContractStatus.PendingActivation), t);
        var lastCompleted = c.Status == ContractStatus.Terminated
            ? (await NativeContractMoveOutPersistence.MoveHistoryAsync((Compact24DbContext)db, members, t)).Where(h => h.Action == "Completed")
                .OrderByDescending(h => h.OccurredAt).ThenByDescending(h => h.Id).Select(h => (Guid?)h.ContractId).FirstOrDefault()
            : null;
        return (depositRoot, otherOpen || c.Status == ContractStatus.Terminated && lastCompleted != c.Id);
    }
    public async Task<SettlementLedgerState?> ReadAsync(Guid id, Guid electricity, Guid water, CancellationToken t)
    {
        var m = await NativeSettlementReads.MoveAsync(db, id, t);
        var summary = await SummaryAsync(id, t);
        if (summary.DepositDeductions is { } plan && summary.Resolved)
        {
            if (deductionEvidence is null) throw new ContractException(503, "deduction_evidence_unavailable");
            await deductionEvidence.VerifyAsync(plan, t);
        }
        if (summary.Resolved && summary.Receivables is { Count: > 0 })
        {
            if (chargeEvidence is null) throw new ContractException(503, "settlement_evidence_unavailable");
            foreach (var charge in summary.Receivables) await chargeEvidence.VerifyAsync(charge.Charge, t);
        }
        var valid = m?.ElectricityReadingId == electricity && m.WaterReadingId == water && summary.Resolved;
        return new(valid, valid, valid, summary.Reference);
    }
    public async Task<ContractSettlementSummary> SummaryAsync(Guid id, CancellationToken t)
    {
        var c = await NativeSettlementReads.ContractAsync(db, id, t) ?? throw ContractException.Missing();
        var chain = new List<Contract> { c }; var root = c; var visited = new HashSet<Guid> { id };
        while (root.PreviousContractId is { } parent)
        {
            if (!visited.Add(parent) || chain.Count >= 100) throw ContractException.Conflict("contract_version_integrity_failed");
            root = await NativeSettlementReads.ContractAsync(db, parent, t) ?? throw new InvalidOperationException("Missing previous contract."); chain.Add(root);
            if (root.RoomId != c.RoomId || root.TenantUserId != c.TenantUserId) throw ContractException.Conflict("contract_version_integrity_failed");
        }
        var (depositRoot, depositDeferred) = await ResolveDepositAsync(db, initialPayments, c, root, t);
        var depositIds = depositDeferred ? [] : chain.Select(v => v.Id).Append(depositRoot.Id).Distinct().ToArray();
        var blockers = new List<string>(); var m = await NativeSettlementReads.MoveAsync(db, id, t);
        var compensations = db is BHome.Infrastructure.Persistence.Compact24.Compact24DbContext
            ? await NativeSettlementReads.CompensationsAsync(db, depositRoot.Id, t) : [];
        if (compensations.Any(c => c.Status == "DepositPending")) blockers.Add("maintenance_compensation_pending");
        var maintenanceDeductions = depositDeferred ? 0 : compensations.Where(c => c.Status == "Deducted").Sum(c => c.Amount);
        var charges = await SettlementChargeRecords.ReadAsync<SettlementReceivable>(db, id, SettlementChargeRecords.ChargeKind, t);
        if (await BHome.Infrastructure.PaymentsDebt.ReceiptExcessRecords.PendingAsync(db, null, id, t, depositContractIds: chain.Select(v => v.Id).Append(root.HoldingContractId ?? root.Id).Distinct().ToArray()) ||
            await BHome.Infrastructure.PaymentsDebt.ReceiptExcessRecords.PendingAllocatedSettlementAsync(db, id, t) ||
            await BHome.Infrastructure.PaymentsDebt.ReceiptExcessRecords.PendingDepositAsync(db, chain.Select(v => v.Id).Append(root.HoldingContractId ?? root.Id).Distinct().ToArray(), t)) blockers.Add("receipt_excess_refund_pending");
        var chargeBalances = new List<SettlementReceivableBalance>();
        // Read allocations for the contract in one query. Keep the individual
        // charge integrity checks and their existing ordering/reference shape.
        var nativeAllocations = db is Compact24DbContext && charges.Length > 0
            ? await db.Set<BHome.Domain.PaymentsDebt.PaymentAllocation>().AsNoTracking()
                .Where(a => a.TargetSettlementContractId == id)
                .GroupBy(a => a.SettlementReceivableId)
                .Select(g => new { Id = g.Key, Amount = g.Sum(a => a.Amount) }).ToArrayAsync(t)
            : [];
        foreach (var charge in charges)
        {
            var paid = db is Compact24DbContext
                ? nativeAllocations.SingleOrDefault(a => a.Id == charge.Id)?.Amount ?? 0
                : await db.Set<PaymentAllocation>().Where(a => a.TargetSettlementContractId == id && a.SettlementReceivableId == charge.Id).SumAsync(a => (decimal?)a.Amount, t) ?? 0;
            var prepaid = await AdvanceRentUsage.SettlementPaidAsync(db, id, charge.Id, t);
            paid += prepaid;
            if (paid < 0 || paid > charge.Amount) throw ContractException.Conflict("settlement_ledger_integrity_failed");
            chargeBalances.Add(new(charge, paid, charge.Amount - paid, paid == charge.Amount ? "Paid" : paid == 0 ? "Unpaid" : "PartiallyPaid", prepaid));
            if (paid < charge.Amount) blockers.Add("settlement_receivable_outstanding");
        }
        var inspection = await NativeSettlementReads.InspectionAsync(db, id, t);
        var review = (await SettlementChargeRecords.ReadAsync<SettlementChargeReview>(db, id, SettlementChargeRecords.ReviewKind, t)).OrderByDescending(r => r.ApprovedAt).FirstOrDefault();
        var reviewReference = SettlementChargeReviewRules.Reference(id, inspection, charges);
        var reviewedCharges = charges.Length > 0 && review?.SourceReference == reviewReference;
        var latestProposal = settlementRecords is not null && db is Compact24DbContext ? await settlementRecords.LatestProposalAsync(id, t) : null;
        var accepted = await AcceptedApprovalAsync(c, m, inspection, latestProposal, t);
        var forcedApproved = false;
        if (settlementRecords is not null && db is Compact24DbContext && m is not null && ContractService.Forced(m) &&
            m.ApprovedAt is not null && m.ApprovedByUserId is not null && inspection is not null && latestProposal is null)
        {
            var close = await settlementRecords.LatestFinancialCloseAsync(id, t);
            if (close?.ForcedInspectionId is not null)
                forcedApproved = ForcedMoveOutSettlementRules.MatchesApproval(close,
                    await settlementRecords.ProposalSourceAsync(id, t), review, reviewReference);
        }
        if (latestProposal is not null && accepted is null) blockers.Add("move_out_proposal_confirmation_required");
        var approvedCharges = reviewedCharges || accepted is not null || forcedApproved;
        if (charges.Length > 0 && !approvedCharges) blockers.Add("final_charge_review_required");
        HandoverSnapshot? observed = inspection is null ? null : JsonSerializer.Deserialize<HandoverSnapshot>(inspection.ObservedSnapshot);
        if (m?.ApprovedAt is null) blockers.Add("owner_termination_approval_required");
        if (inspection?.OwnerDecision != "Confirmed" && accepted is null && !forcedApproved) blockers.Add("owner_confirmed_inspection_required");
        if (inspection?.NoAdditionalCharges != true && !approvedCharges) blockers.Add("final_charges_and_damage_policy_pending");
        if (inspection is null) blockers.Add("confirmed_handover_baseline_required");
        var end = observed?.Date ?? m?.ProposedDate ?? c.EndDate;
        var start = new DateOnly(root.StartDate.Year, root.StartDate.Month, 1); var through = new DateOnly(end.Year, end.Month, 1);
        if (through < start || through.Year - start.Year > 20) throw ContractException.Conflict("settlement_period_review_required");
        var deposits = db is Compact24DbContext
            ? (depositDeferred ? Array.Empty<SettlementDepositReceipt>() : await NativeSettlementReads.DepositReceiptsAsync(db, depositRoot.Id, t))
                .Select(d => new { d.Id, d.Amount, d.VerifiedAt }).ToArray()
            : await db.Set<DepositVerification>().AsNoTracking().Where(d => !depositDeferred && d.ContractId == depositRoot.Id).OrderBy(d => d.Id).Select(d => new { d.Id, d.Amount, d.VerifiedAt }).ToArrayAsync(t);
        if (!depositDeferred && db is BHome.Infrastructure.Persistence.Compact24.Compact24DbContext)
        {
            var receipts = await db.Database.SqlQuery<SettlementDepositReceipt>($"""
                SELECT a.id AS "Id",a.amount AS "Amount",p.verified_at AS "VerifiedAt" FROM payment_allocations a JOIN payments p ON p.id=a.source_payment_id
                WHERE a.target_deposit_contract_id={depositRoot.Id} AND p.status='VERIFIED'
                  AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(p.history) h WHERE h->>'recordType'='DepositVerification')
                """).ToArrayAsync(t);
            // Preserve the exact legacy reference shape/IDs; add only canonical receipt allocations absent from that history.
            deposits = deposits.Concat(receipts.Select(d => new { d.Id, d.Amount, d.VerifiedAt })).OrderBy(d => d.Id).ToArray();
        }
        var holdingCredit = depositDeferred ? 0 : depositRoot.AppliedHoldingDeposit;
        var deposit = decimal.Truncate(deposits.Sum(d => d.Amount) + holdingCredit);
        if (!depositDeferred && (deposit > 0 || depositRoot.RequiredDeposit > 0)) blockers.Add("deposit_deduction_refund_policy_required");
        if (!depositDeferred && depositRoot.HoldingContractId is { } holding)
        {
            var applied = db is Compact24DbContext
                ? await db.Set<BHome.Domain.PaymentsDebt.PaymentAllocation>().Where(a => a.SourceDepositContractId == holding && a.TargetDepositContractId == depositRoot.Id).SumAsync(a => (decimal?)a.Amount, t) ?? 0
                : await db.Set<PaymentAllocation>().Where(a => a.SourceDepositContractId == holding && a.TargetDepositContractId == depositRoot.Id).SumAsync(a => (decimal?)a.Amount, t) ?? 0;
            if (applied != holdingCredit) blockers.Add("holding_allocation_settlement_required");
        }
        else if (holdingCredit > 0) blockers.Add("holding_allocation_settlement_required");
        var chainIds = chain.Select(v => v.Id).ToArray();
        var invoiceEntities = db is Compact24DbContext native
            ? await NativeInvoicePersistence.ReadAsync(native, native.Set<BHome.Domain.Billing.Invoice>().AsNoTracking()
                .Where(i => i.RoomId == c.RoomId && i.BillingPeriod >= start && i.BillingPeriod <= through &&
                    (i.InvoiceType == "PERIODIC" || chainIds.Contains(i.ContractId))).OrderBy(i => i.BillingPeriod).ThenBy(i => i.Id).Take(251), t)
            : await db.Set<Invoice>().AsNoTracking().Include(i => i.Lines).Where(i => i.RoomId == c.RoomId && i.BillingPeriod >= start && i.BillingPeriod <= through).OrderBy(i => i.BillingPeriod).ToArrayAsync(t);
        if (invoiceEntities.Length > 250) throw ContractException.Conflict("settlement_period_review_required");
        var ids = invoiceEntities.Select(i => i.Id).ToArray();
        var allRecipients = db is Compact24DbContext ? invoiceEntities.SelectMany(i => i.Recipients).ToArray()
            : await db.Set<InvoiceRecipient>().AsNoTracking().Where(r => ids.Contains(r.InvoiceId)).ToArrayAsync(t);
        var invoices = new List<SettlementInvoice>();
        var visibleInvoices = invoiceEntities.Where(i => allRecipients.Any(r => r.InvoiceId == i.Id && r.TenantUserId == c.TenantUserId)).ToArray();
        var cycle = ContractChargeSnapshot.RentCycleOf(c);
        var v2Rent = cycle.Version == AdvanceRentPlan.ContractMonthVersion;
        var finalUsagePeriod = v2Rent
            ? AdvanceRentPlan.ContractMonthContaining(cycle.Anchor, DateOnly.MaxValue, c.RentAmount, end)
            : null;
        var finalUsageMonth = finalUsagePeriod is null ? through
            : new DateOnly(finalUsagePeriod.StartDate.Year, finalUsagePeriod.StartDate.Month, 1);
        var coveredDrafts = new Dictionary<Guid, DateOnly>();
        if (accepted is not null && observed is not null && finalUsagePeriod is not null &&
            ContractChargeSnapshot.ViewCharges(c)?.All(p => p.Category != (int)BHome.Domain.PropertyManagement.ChargeCategory.ServiceFee) == true)
        {
            var utilities = charges.SelectMany(ch => ch.ChargeLines()).Select(l => l.Utility)
                .OfType<SettlementUtilitySource>().ToArray();
            foreach (var draft in visibleInvoices.Where(i => i.Status == InvoiceStatus.Draft && i.ContractId == id))
            {
                if (FrozenContractPeriod(draft) is not { } period || period.CycleId != cycle.Id ||
                    period.RentStart != finalUsagePeriod.StartDate || period.UsageEnd.AddDays(1) != period.RentStart ||
                    !charges.SelectMany(ch => ch.ChargeLines()).Any(l => l.FixedCharge is { Category: "Rent" } rent &&
                        rent.RentCycleId == cycle.Id && rent.BillingPeriod == period.RentStart)) continue;
                if (visibleInvoices.Any(previous => FrozenContractPeriod(previous) is { } prior &&
                    prior.CycleId == cycle.Id && prior.UsageEnd.AddDays(1) == period.UsageStart &&
                    CoversMeterDraft(draft, period, previous, utilities, observed.Electricity.Id, observed.Water.Id)))
                    coveredDrafts.Add(draft.Id, period.UsageStart);
            }
        }
        foreach (var month in Enumerable.Range(0, (through.Year - start.Year) * 12 + through.Month - start.Month + 1).Select(n => start.AddMonths(n)))
        {
            var hasPeriodic = visibleInvoices.Any(i => i.Type == "PERIODIC" && i.Status == InvoiceStatus.Final &&
                (FrozenContractPeriod(i) is { } period ? SameCalendarMonth(period.UsageStart, month) : i.BillingPeriod == month));
            if (v2Rent)
            {
                // An approved final inspection settles the last contract usage
                // period, which can span two calendar months. Earlier completed
                // usage periods still require issued invoices; rent is verified
                // independently against the signed cycle below.
                if (month < finalUsageMonth || !approvedCharges)
                    if (!hasPeriodic && !coveredDrafts.Values.Any(date => SameCalendarMonth(date, month))) blockers.Add("final_invoice_coverage_required:" + month.ToString("yyyy-MM"));
                continue;
            }
            var finalRentCharge = month == through && approvedCharges && charges.SelectMany(ch => ch.ChargeLines()).Any(ch => ch.FixedCharge is { Category: "Rent" } fixedCharge && fixedCharge.BillingPeriod == month);
            if (accepted is null && !forcedApproved)
            {
                if (!hasPeriodic && !finalRentCharge) blockers.Add("final_invoice_coverage_required:" + month.ToString("yyyy-MM"));
                continue;
            }
            // The accepted final utility/service lines cover the last usage
            // period, but never stand in for unpaid or unissued rent.
            var rentContract = chain.FirstOrDefault(v => v.StartDate <= month.AddMonths(1).AddDays(-1) && (v.ActualEndDate ?? v.EndDate) >= month);
            var rent = rentContract?.RentAmount ?? 0;
            var rentCovered = rentContract is not null && rent > 0 && (finalRentCharge ||
                visibleInvoices.Any(i => i.Type == "PERIODIC" && (FrozenContractPeriod(i) is { } period
                    ? SameCalendarMonth(period.RentStart, month) && i.Lines.Any(line => CoversRent(i, line, period.RentStart, rent, period.CycleId))
                    : i.Lines.Any(line => CoversRent(i, line, month, rent)))) ||
                await InitialRentCoveredAsync(root, month, rent, t));
            if (!rentCovered || (month != through && !hasPeriodic)) blockers.Add("final_invoice_coverage_required:" + month.ToString("yyyy-MM"));
        }
        if (v2Rent)
        {
            if (cycle.Id is null || chain.Any(v => ContractChargeSnapshot.RentCycleOf(v) != cycle))
                blockers.Add("room_rent_cycle_conflict");
            else
            {
                var first = AdvanceRentPlan.ContractMonthContaining(cycle.Anchor, DateOnly.MaxValue, c.RentAmount, root.StartDate);
                if (first is null || end < root.StartDate) blockers.Add("contract_rent_period_review_required");
                else
                {
                    // Read actual cycle starts from the original anchor, not
                    // the prior clamped boundary or calendar invoice month.
                    var firstIndex = AdvanceRentPlan.Maximum(cycle.Anchor, first.StartDate, AdvanceRentPlan.ContractMonthVersion) - 1;
                    var lastIndex = AdvanceRentPlan.Maximum(cycle.Anchor, end, AdvanceRentPlan.ContractMonthVersion) - 1;
                    for (var index = firstIndex; index <= lastIndex; index++)
                    {
                        var period = cycle.Anchor.AddMonths(index);
                        // Verify the room's original checkout obligation using
                        // its signed anchor, not a later joining contract's rent.
                        // Later anniversaries use the activated room occupant
                        // at the actual start, as in ordinary invoice pricing.
                        Contract? version;
                        if (period == cycle.Anchor)
                            version = await NativeSettlementReads.ContractAsync(db, cycle.Id.Value, t);
                        else
                        {
                            var roomOccupants = await new InvoiceRepository(db, identityProtection).OccupanciesAsync(c.RoomId, period, period, t);
                            version = InvoiceCalculator.V2StartOccupancies(roomOccupants, period).FirstOrDefault()?.Contract;
                        }
                        if (version is null || version.RoomId != c.RoomId || version.StartDate > period ||
                            (version.ActualEndDate ?? version.EndDate) < period || ContractChargeSnapshot.RentCycleOf(version) != cycle ||
                            ContractPaymentModes.Of(version) != ContractPaymentModes.Of(c))
                        { blockers.Add("contract_rent_period_review_required"); continue; }
                        var rent = version.RentAmount;
                        var finalRentCharge = approvedCharges && charges.SelectMany(ch => ch.ChargeLines()).Any(ch =>
                            ch.FixedCharge is { Category: "Rent" } fixedCharge && fixedCharge.BillingPeriod == period &&
                            fixedCharge.RentCycleId == cycle.Id);
                        var rentCovered = finalRentCharge ||
                            visibleInvoices.Any(i => i.Type == "PERIODIC" && i.Lines.Any(line => CoversRent(i, line, period, rent, cycle.Id))) ||
                            await InitialRentCoveredAsync(root, period, rent, t) ||
                            await PaidSharedRentInvoiceAsync(root, period, rent, null, null, t, cycle.Id);
                        if (!rentCovered) blockers.Add("final_rent_period_coverage_required:" + period.ToString("yyyy-MM-dd"));
                    }
                }
            }
        }
        var finalIds = visibleInvoices.Where(i => i.Status == InvoiceStatus.Final).Select(i => i.Id).ToArray();
        var financials = db is Compact24DbContext && finalIds.Length > 0
            ? await db.Financials(db.Set<BHome.Domain.Billing.Invoice>().AsNoTracking().Where(i => finalIds.Contains(i.Id))).ToDictionaryAsync(i => i.Id, t)
            : null;
        foreach (var invoice in visibleInvoices)
        {
            if (invoice.Status != InvoiceStatus.Final) { if (!coveredDrafts.ContainsKey(invoice.Id) && !(reviewedCharges && invoice.BillingPeriod == through)) blockers.Add("draft_invoice_pending"); continue; }
            var finances = financials is not null ? financials[invoice.Id].View() : await db.FinancialsAsync(invoice.Id, t);
            var shared = allRecipients.Count(r => r.InvoiceId == invoice.Id) > 1;
            invoices.Add(new(invoice.Id, invoice.BillingPeriod, shared, finances));
            if (finances.OutstandingAmount > 0) blockers.Add("invoice_outstanding");
            if (finances.PotentialExcessAmount > 0) blockers.Add("invoice_excess_pending_review");
            if (payments is not null && await payments.PendingReviewAsync(invoice.Id, t)) blockers.Add("bank_transfer_pending_review");
        }
        if (db is Compact24DbContext)
        {
            if (await db.Set<InvoiceAdjustment>().AnyAsync(r => ids.Contains(r.InvoiceId) && r.DecisionSnapshot == null, t)) blockers.Add("invoice_adjustment_pending");
            var reviews = PaymentLedgerQueries.Reviews(db);
            if (await reviews.AnyAsync(r => r.InvoiceId != null && ids.Contains(r.InvoiceId.Value) && r.Decision == "PendingReview" &&
                !reviews.Any(n => n.TransferId == r.TransferId && n.Sequence > r.Sequence) &&
                !db.Set<BHome.Domain.PaymentsDebt.PaymentAllocation>().Any(a => a.SourcePaymentId == r.TransferId), t)) blockers.Add("bank_transfer_pending_review");
        }
        else
        {
            if (await db.Set<InvoiceAdjustment>().AnyAsync(r => ids.Contains(r.InvoiceId) && r.Decision == null, t)) blockers.Add("invoice_adjustment_pending");
            if (await db.Set<PaymentReconciliation>().AnyAsync(r => r.InvoiceId != null && ids.Contains(r.InvoiceId.Value) && r.Decision == "PendingReview" &&
                !db.Set<PaymentReconciliation>().Any(n => n.TransferId == r.TransferId && n.Sequence > r.Sequence) && !db.Set<PaymentAllocation>().Any(a => a.TransferId == r.TransferId), t)) blockers.Add("bank_transfer_pending_review");
        }
        if (observed is not null)
        {
            foreach (var final in new[] { observed.Electricity, observed.Water })
            {
                if (charges.SelectMany(charge => charge.ChargeLines()).Any(charge => charge.Utility is { } source && source.Final.ReadingId == final.Id &&
                    source.Final.Value == final.Value && source.Final.Date == final.Date)) continue;
                var billed = invoiceEntities.Where(i => i.Status == InvoiceStatus.Final && i.BillingPeriod == through).SelectMany(i => i.Lines)
                    .SingleOrDefault(l => l.Category == (final.UtilityType == 0 ? BHome.Domain.PropertyManagement.ChargeCategory.Electricity : BHome.Domain.PropertyManagement.ChargeCategory.Water));
                var reading = billed?.MeterReadingId is { } readingId ? await NativeSettlementReads.ReadingAsync(db, readingId, t) : null;
                var task = reading is null ? null : await NativeSettlementReads.TaskAsync(db, reading.TaskId, t);
                var observation = await NativeSettlementReads.ReadingAsync(db, final.Id, t);
                if (reading is null || task?.ReadingDate != final.Date || reading.ConfirmedValue != final.Value || observation?.MeterId != reading.MeterId || observation.ConfirmedValue != final.Value)
                    blockers.Add("unbilled_final_usage_pending:" + final.UtilityType);
            }
        }
        else blockers.Add("final_meter_readings_required");
        var other = db is Compact24DbContext
            ? await db.Set<BHome.Domain.TenantContracts.Contract>().AnyAsync(o => o.RoomId == c.RoomId && o.Id != id &&
                (o.ContractType == BHome.Domain.TenantContracts.ContractKind.Main || o.ContractType == BHome.Domain.TenantContracts.ContractKind.Renewal) &&
                (o.Status == ContractStatus.Active || o.Status == ContractStatus.Expired), t)
            : await db.Set<Contract>().AnyAsync(o => o.RoomId == c.RoomId && o.Id != id &&
                (o.Kind == ContractKind.Main || o.Kind == ContractKind.Renewal) &&
                (o.Status == ContractStatus.Active || o.Status == ContractStatus.Expired), t);
        // Obligation reference excludes this workflow's refund reservations/completions: reserving the
        // approved return must not invalidate its own approval. All charge/payment/inspection inputs remain bound.
        var obligationReference = "DEPOSIT-" + Convert.ToHexString(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(new
        {
            Contract = id,
            Root = depositRoot.Id,
            depositRoot.RequiredDeposit,
            AppliedHoldingDeposit = holdingCredit,
            deposits,
            Invoices = invoices,
            Charges = chargeBalances,
            Blockers = blockers.Where(b => b != "deposit_deduction_refund_policy_required").Distinct().Order().ToArray(),
            Inspection = inspection is null ? null : new { inspection.Id, inspection.Version, inspection.OwnerDecision, inspection.NoAdditionalCharges },
            ChargeReview = reviewedCharges ? review!.Id : (Guid?)null,
            Readings = m is null ? null : new { m.ElectricityReadingId, m.WaterReadingId }
        })));
        // Preserve historical manually reviewed sources and bind new sources
        // to the exact accepted proposal rather than a synthetic review row.
        if (!reviewedCharges && accepted is not null)
            obligationReference = "DEPOSIT-" + Convert.ToHexString(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(new { obligationReference, accepted.Id })));
        var plan = await DepositDeductionRecords.LatestAsync(db, id, t);
        if (compensations.Length > 0)
            obligationReference = "DEPOSIT-" + Convert.ToHexString(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(new
            {
                obligationReference,
                Maintenance = compensations.OrderBy(c => c.Id).Select(c => new { c.Id, c.Version, c.Status, c.Amount, c.DeductedAt })
            })));
        var planValid = plan is not null && inspection is not null && plan.ObligationReference == obligationReference && plan.DepositContractId == depositRoot.Id &&
            plan.InspectionId == inspection.Id && plan.InspectionVersion == inspection.Version && inspection.OwnerDecision == "Confirmed" &&
            !inspection.NoAdditionalCharges && plan.Total >= 0 && plan.Total == plan.Items.Sum(i => i.Amount);
        if (plan is not null && !planValid) blockers.Add("deposit_deduction_reapproval_required");
        if (planValid) blockers.Remove("final_charges_and_damage_policy_pending");
        var financialReference = plan is null ? obligationReference : "DEPOSIT-" + Convert.ToHexString(SHA256.HashData(
            JsonSerializer.SerializeToUtf8Bytes(new { obligationReference, plan.Id, plan.Version, plan.Total })));
        var position = positions is null ? null : await positions.ReadAsync(depositIds, t, financialReference);
        var deductions = (plan?.Total ?? 0) + maintenanceDeductions;
        var calculation = SettlementCalculator.Calculate(invoices, deposit, position, deductions);
        if (accepted?.EarlyTerminationDepositReturn is null &&
            (c.Status is ContractStatus.Active or ContractStatus.Terminated) && calculation.AvailableSecurityDeposit > 0 &&
            MoveOutProposalSettlementRules.IsTenantEarlyTermination(c.TenantUserId, m?.RequestedByUserId,
                m?.ApprovedAt is not null, observed?.Date, c.EndDate))
            blockers.Add("early_termination_deposit_requires_proposal");
        if (position is not null && !calculation.DepositPositionConsistent) blockers.Add("deposit_ledger_reconciliation_required");
        if (position?.UnclassifiedRefunds > 0) blockers.Add("deposit_refund_manual_review_required");
        var approvedOffsets = new List<DepositOffsetApproval>();
        foreach (var version in chain) approvedOffsets.AddRange(await SettlementChargeRecords.ReadAsync<DepositOffsetApproval>(db, version.Id, SettlementChargeRecords.OffsetKind, t));
        var offsetIds = approvedOffsets.Where(o => o.SourceDepositContractId == depositRoot.Id).Select(o => o.Id).ToArray();
        var canonicalOffsets = db is BHome.Infrastructure.Persistence.Compact24.Compact24DbContext ? await db.Set<BHome.Domain.PaymentsDebt.PaymentAllocation>().Where(a => a.SourceDepositContractId == depositRoot.Id && a.DepositOffsetApprovalId != null && offsetIds.Contains(a.DepositOffsetApprovalId.Value))
            .SumAsync(a => (decimal?)a.Amount, t) ?? 0 : 0;
        if (canonicalOffsets != approvedOffsets.Where(o => o.SourceDepositContractId == depositRoot.Id).Sum(o => o.Amount)) blockers.Add("deposit_offset_reconciliation_required");
        if (position is not null && position.Allocated != canonicalOffsets) blockers.Add("deposit_offset_reconciliation_required");
        var returned = deposit > 0 && position is { Reserved: 0, UnclassifiedRefunds: 0 } && position.Allocated == canonicalOffsets &&
            position.Refunded + deductions + canonicalOffsets == deposit && calculation.DepositPositionConsistent && (approvedCharges || inspection?.NoAdditionalCharges == true || planValid);
        if (returned && accepted is not null && position!.Refunded > 0 &&
            !await VerifyReturnedDepositAsync(id, accepted.Id, depositIds, financialReference, position.Refunded, t))
        {
            returned = false;
            blockers.Add("refund_evidence_integrity_failed");
        }
        if (returned) blockers.Remove("deposit_deduction_refund_policy_required");
        var advanceRefundPending = await AdvanceRentUsage.PendingRoomRefundAsync(db, id, t);
        if (advanceRefundPending > 0) blockers.Add("advance_rent_source_refund_pending");
        var resolved = blockers.Count == 0;
        var value = new ContractSettlementSummary(id, depositRoot.Id, c.RoomId, c.Room.RoomNumber, c.TenantUserId ?? throw ContractException.Conflict("active_tenant_account_required"), deposit, holdingCredit,
            calculation.ContractSpecificOutstanding, planValid || maintenanceDeductions > 0 ? deductions : inspection?.NoAdditionalCharges == true ? 0 : null,
            planValid || maintenanceDeductions > 0 ? deductions : deposit == 0 || returned ? 0 : null,
            returned ? position!.Refunded : deposit == 0 && holdingCredit == 0 ? 0 : null,
            invoices, blockers.Distinct().Order().ToArray(), other, resolved, "",
            returned ? position!.Refunded > 0 ? "VerifiedManual" : "NotRequired" : deposit == 0 && holdingCredit == 0 ? "NotRequired" : "PendingReview",
            calculation, financialReference, plan, obligationReference, chargeBalances, reviewedCharges ? review : null, canonicalOffsets, maintenanceDeductions,
            advanceRefundPending)
        { AcceptedMoveOutProposalId = accepted?.Id, AcceptedMoveOutRefundAmount = accepted is null ? null : Math.Max(0, accepted.SignedBalance) };
        if (charges.Length > 0) value = value with { ApprovedFinalCharges = charges.Sum(charge => charge.Amount) };
        // Snapshot identity includes sources and their revisions, no user supplied financial totals.
        var fingerprint = Convert.ToHexString(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(new { value, Root = root.Id, root.RequiredDeposit, deposits, Inspection = inspection is null ? null : new { inspection.Id, inspection.Version, inspection.OwnerDecision, inspection.NoAdditionalCharges }, Readings = m is null ? null : new { m.ElectricityReadingId, m.WaterReadingId } })));
        return value with { Reference = "BH40-" + fingerprint };
    }
}

internal sealed record SettlementDepositReceipt(Guid Id, decimal Amount, DateTimeOffset VerifiedAt);
internal sealed record CompletedDepositProof(decimal Amount, string? ObjectKey, string? ExternalReference, string State);
