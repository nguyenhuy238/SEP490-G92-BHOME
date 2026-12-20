using System.Text.Json;
using System.Diagnostics;
using BHome.Domain.PaymentsDebt;
using BHome.Domain.Billing;
using Microsoft.Extensions.Logging;

namespace BHome.Application.Contracts;

public static class MoveOutProposalSettlementRules
{
    public const string EarlyTerminationDepositKind = "EarlyTerminationDeposit";
    public const string ConsolidatedKind = "MoveOutSettlement";

    // The immutable accepted quote can substitute for the older separate
    // charge review only when the entire materialized ledger still matches.
    // This is approval provenance, not confirmation of payment or refund.
    public static bool MatchesApprovedLedger(MoveOutChargeProposal proposal,
        MoveOutChargeProposalFeedback? feedback, MoveOutChargeProposalSource source)
    {
        var prepaid = proposal.AutomaticCharges?.Sum(line => line.PrepaidRentApplied) ?? 0;
        if (source.Forced || source.Context.HasLegacyDeductions || source.Context.View.ContractId != proposal.ContractId ||
            proposal.ExistingOutstanding != 0 || proposal.AvailableDeposit < 0 || proposal.TotalCharges < 0 ||
            proposal.SignedBalance != proposal.AvailableDeposit - proposal.TotalCharges + prepaid || feedback?.Confirmed != true ||
            feedback.ContractId != proposal.ContractId || feedback.ProposalId != proposal.Id ||
            !proposal.RecipientUserIds.Contains(feedback.TenantUserId) ||
            feedback.Settlement is not { Status: "Payable" or "RefundEligible" or "Settled" } settlement ||
            proposal.InspectionId != source.Context.InspectionId || proposal.InspectionVersion != source.Context.InspectionVersion ||
            proposal.AutomaticCharges is null || proposal.AutomaticCharges.Any(line => line.Amount is null || line.MissingInputs.Count > 0 ||
                line.PrepaidRentApplied < 0 || line.PrepaidRentApplied > 0 &&
                (line.Kind != "FinalFixed" || line.Code != "RENT" || line.PrepaidRentApplied > line.Amount)) ||
            !new[] { "Electricity", "Water" }.All(code => proposal.AutomaticCharges.Count(line => line.Kind == "FinalUtility" && line.Code == code) == 1)) return false;
        var pinned = string.IsNullOrWhiteSpace(proposal.PhysicalReference) ? feedback.VerifiedPhysicalReference : proposal.PhysicalReference;
        if (string.IsNullOrWhiteSpace(pinned) || (pinned != source.PhysicalReference && pinned != source.AcceptedInspectionReference)) return false;
        if (settlement.PayableAmount != Math.Max(0, -proposal.SignedBalance) || settlement.RefundAmount != Math.Max(0, proposal.SignedBalance) ||
            settlement.Status != (proposal.SignedBalance < 0 ? "Payable" : proposal.SignedBalance > 0 ? "RefundEligible" : "Settled")) return false;
        var created = settlement.CreatedReceivableIds.ToHashSet();
        var approved = created.Concat(proposal.AutomaticCharges.Where(line => line.ExistingReceivableId.HasValue)
            .Select(line => line.ExistingReceivableId!.Value)).ToHashSet();
        var charges = source.Context.View.Receivables.Select(row => row.Charge).ToArray();
        if (source.Context.View.Receivables.Where(row => created.Contains(row.Charge.Id)).Sum(row => row.PrepaidRentApplied) != prepaid)
            return false;
        if (!approved.SetEquals(charges.Select(charge => charge.Id)) || created.Count != settlement.CreatedReceivableIds.Length ||
            charges.Where(charge => created.Contains(charge.Id)).Any(charge => charge.ContractId != proposal.ContractId ||
                charge.InspectionId != proposal.InspectionId || charge.InspectionVersion != proposal.InspectionVersion || charge.ApprovedByUserId != proposal.OwnerUserId) ||
            charges.Where(charge => created.Contains(charge.Id)).Sum(charge => charge.Amount) != proposal.TotalCharges) return false;
        var consolidated = charges.Where(charge => created.Contains(charge.Id) && charge.Kind == ConsolidatedKind).ToArray();
        if (consolidated.Length > 0)
        {
            if (consolidated.Length != 1 || charges.Any(charge => created.Contains(charge.Id) &&
                charge.Kind is not (ConsolidatedKind or EarlyTerminationDepositKind) &&
                !(charge.Kind == "FinalFixed" && charge.FixedCharge?.ChargeCode == "RENT" &&
                  source.Context.View.Receivables.Single(row => row.Charge.Id == charge.Id).PrepaidRentApplied == charge.Amount &&
                  proposal.AutomaticCharges.Any(line => line.Kind == "FinalFixed" && line.Code == "RENT" &&
                    line.PrepaidRentApplied == charge.Amount && line.Amount == charge.Amount)))) return false;
            var invoice = consolidated[0];
            if (!ValidConsolidatedCharge(invoice) || invoice.SourceKey != $"move-out-proposal:{proposal.Id:N}" ||
                !invoice.RecipientUserIds.ToHashSet().SetEquals(proposal.RecipientUserIds) ||
                (settlement.PayableAmount > 0 && (settlement.PayableReceivableId != invoice.Id ||
                    settlement.PayableReceivables is not { Length: 1 } payable || payable[0].Id != invoice.Id ||
                    payable[0].Amount != settlement.PayableAmount))) return false;
        }
        var offsets = source.Context.View.Offsets.Where(offset => settlement.DepositOffsetIds.Contains(offset.Id)).ToArray();
        if (source.Context.View.Offsets.Any(offset => !settlement.DepositOffsetIds.Contains(offset.Id) &&
            (offset.ApprovedAt > proposal.SentAt || offset.ReceivableId is { } id && created.Contains(id)))) return false;
        if (source.Context.TenantEarlyTermination)
        {
            var retained = charges.Where(charge => charge.Kind == EarlyTerminationDepositKind).ToArray();
            if (proposal.EarlyTerminationDepositReturn is { } returned)
            {
                if (!ValidReturnAmount(returned, proposal.AvailableDeposit)) return false;
                var expectedRetained = proposal.AvailableDeposit - returned;
                var quotedRetained = proposal.AutomaticCharges.Where(line => line.Kind == EarlyTerminationDepositKind).ToArray();
                if (expectedRetained == 0 ? retained.Length != 0 || quotedRetained.Length != 0 :
                    retained.Length != 1 || quotedRetained.Length != 1 ||
                    quotedRetained[0].Amount != expectedRetained || quotedRetained[0].ExistingReceivableId is not null ||
                    retained[0].Amount != expectedRetained || !created.Contains(retained[0].Id) ||
                    retained[0].SourceKey != $"early-termination-deposit:{proposal.ContractId:N}" ||
                    offsets.Where(offset => offset.ReceivableId == retained[0].Id).Sum(offset => offset.Amount) != expectedRetained)
                    return false;
                if (settlement.RefundAmount > returned ||
                    source.Context.View.Receivables.Any(row => row.Charge.Kind == EarlyTerminationDepositKind && row.Outstanding != 0))
                    return false;
            }
            else if (settlement.RefundAmount != 0 || retained.Sum(charge => charge.Amount) != proposal.AvailableDeposit ||
                offsets.Any(offset => !retained.Any(charge => charge.Id == offset.ReceivableId))) return false;
        }
        else if (proposal.EarlyTerminationDepositReturn is not null) return false;
        return offsets.Length == settlement.DepositOffsetIds.Length && offsets.All(offset => offset.ContractId == proposal.ContractId &&
            offset.SourceDepositContractId == source.Context.DepositContractId && offset.ReceivableId is { } charge && created.Contains(charge) &&
            offset.ApprovedByUserId == proposal.OwnerUserId && offset.Amount > 0) &&
            offsets.Sum(offset => offset.Amount) == Math.Min(proposal.AvailableDeposit, proposal.TotalCharges - prepaid);
    }

    public static bool ValidConsolidatedCharge(SettlementReceivable charge) =>
        charge.Kind == ConsolidatedKind && charge.Lines is { Length: > 0 } lines &&
        charge.Utility is null && charge.FixedCharge is null && charge.AssetId is null && charge.RoomCheckCode is null &&
        lines.All(line => line.Lines is null && line.Kind is "FinalUtility" or "FinalFixed" or "TenantDamage" &&
            line.ContractId == charge.ContractId && line.RoomId == charge.RoomId &&
            line.InspectionId == charge.InspectionId && line.InspectionVersion == charge.InspectionVersion &&
            line.ApprovedByUserId == charge.ApprovedByUserId && line.Amount >= 0 &&
            line.PaymentMode == charge.PaymentMode && line.IsDevelopmentDemo == charge.IsDevelopmentDemo &&
            line.RecipientUserIds.ToHashSet().SetEquals(charge.RecipientUserIds)) &&
        lines.Select(line => line.Id).Distinct().Count() == lines.Length &&
        lines.Select(line => line.SourceKey).Distinct().Count() == lines.Length &&
        lines.Sum(line => line.Amount) == charge.Amount;

    public static bool IsTenantEarlyTermination(Guid? tenant, Guid? requester, bool approved,
        DateOnly? inspectionDate, DateOnly contractualEnd) =>
        approved && tenant.HasValue && tenant.Value != Guid.Empty && tenant == requester &&
        inspectionDate.HasValue && inspectionDate.Value < contractualEnd;

    // Retain only the remaining verified security deposit. Previous allocations,
    // refunds and maintenance deductions must never be charged a second time.
    public static decimal DepositToRetain(SettlementChargeContext context) =>
        context.TenantEarlyTermination && !context.View.Receivables.Any(r => r.Charge.Kind == EarlyTerminationDepositKind)
            ? context.View.AvailableDeposit : 0;

    private static bool ValidReturnAmount(decimal amount, decimal available) =>
        amount <= available && (amount == 0 || PaymentRules.ValidMoney(amount));

    public static bool ValidDepositReturn(SettlementChargeContext context, decimal? amount) =>
        amount is null || context.TenantEarlyTermination &&
        !context.View.Receivables.Any(row => row.Charge.Kind == EarlyTerminationDepositKind) &&
        ValidReturnAmount(amount.Value, context.View.AvailableDeposit);

    // The optional choice is passed only after verifying the immutable accepted
    // quote and all of its ledger allocations; legacy early exits stay ineligible.
    public static bool MatchesCurrentRefundBalance(SettlementChargeContext context, decimal expectedAmount,
        decimal? approvedEarlyTerminationDepositReturn = null) =>
        expectedAmount > 0 && !context.HasLegacyDeductions &&
        (!context.TenantEarlyTermination || approvedEarlyTerminationDepositReturn is { } approved && approved >= expectedAmount) &&
        context.View.AvailableDeposit == expectedAmount &&
        context.View.Receivables.All(r => r.Outstanding == 0) &&
        context.View.Invoices?.All(i => i.Outstanding == 0) != false;

    // Each outstanding obligation has its own verified transfer reference.
    // Preserve compatibility with accepted quotes recorded before multiple QR support.
    public static bool IsQuotedPayable(MoveOutProposalSettlement settlement, Guid receivableId) =>
        settlement.Status == "Payable" && settlement.CreatedReceivableIds.Contains(receivableId) &&
        (settlement.PayableReceivableId == receivableId ||
            settlement.PayableReceivables?.Any(row => row.Id == receivableId) == true);
}

public sealed partial class SettlementReceivablesService
{
    private sealed record AutomaticChargePlan(MoveOutAutomaticCharge Line,
        UtilityType? Type = null, FinalUtilityPreview? Utility = null, FinalFixedChargePreview? Fixed = null);

    // The preview reference binds the default automatic pricing and current
    // ledger. The explicit Owner choice is part of the immutable sent quote.
    // Reapply that exact choice when validating automatic pricing on acceptance.
    private static MoveOutAutomaticCharge[] ApplyDepositReturn(Guid id, SettlementChargeContext context,
        MoveOutAutomaticCharge[] lines, decimal? returned)
    {
        if (returned is null) return lines;
        var retained = context.View.AvailableDeposit - returned.Value;
        return lines.Where(line => line.Kind != MoveOutProposalSettlementRules.EarlyTerminationDepositKind || retained > 0)
            .Select(line => line.Kind != MoveOutProposalSettlementRules.EarlyTerminationDepositKind ? line :
                line with { Amount = retained, Reference = ProposalFingerprint(id, new { line.Reference, retained, returned }) })
            .ToArray();
    }

    private async Task<AutomaticChargePlan[]> AutomaticChargePlansAsync(Guid id, SettlementChargeContext context, CancellationToken token,
        bool ownerForced = false)
    {
        var result = new List<AutomaticChargePlan>();
        foreach (var type in new[] { UtilityType.Electricity, UtilityType.Water })
        {
            var preview = await UtilityPreviewAsync(id, type, token, staffProposal: true, context: context);
            var line = new MoveOutAutomaticCharge("FinalUtility", type.ToString(),
                type == UtilityType.Electricity ? "Điện chốt khi trả phòng" : "Nước chốt khi trả phòng",
                preview.ExistingReceivableId is null ? preview.Amount : 0, preview.Reference,
                preview.MissingInputs, preview.ExistingReceivableId, preview.Quantity,
                preview.Baseline?.Value, preview.Final?.Value);
            result.Add(new(line, type, preview));
        }
        var fixedContext = await repository.FinalFixedAsync(id, token, context);
        var rentPeriod = fixedContext.RentPeriodStart ?? fixedContext.Period;
        var availableRent = await repository.PrepaidRentAsync(id, rentPeriod, token);
        // Initial checkout payment is not represented by a periodic invoice
        // line. Reuse the authoritative settlement coverage proof before
        // pricing forced final rent, otherwise the same month is charged twice.
        var initialRentCovered = ownerForced && settlementLedger is IContractSettlementDetails details &&
            await details.VerifiedInitialRentCoveredAsync(id, rentPeriod, fixedContext.MonthlyRent, token);
        foreach (var preview in await FixedPreviewAsync(id, token, staffProposal: true,
            servicesOnly: fixedContext.RentCycleId is null && (initialRentCovered || !ownerForced && availableRent <= 0), context: context))
        {
            var line = new MoveOutAutomaticCharge("FinalFixed", preview.ChargeCode, preview.Name,
                preview.ExistingReceivableId is null ? preview.Amount : 0, preview.Reference,
                preview.MissingInputs, preview.ExistingReceivableId,
                PrepaidRentApplied: preview.ChargeCode == "RENT" && preview.ExistingReceivableId is null
                    ? Math.Min(availableRent, preview.Amount ?? 0) : 0);
            result.Add(new(line, Fixed: preview));
        }
        if (context.TenantEarlyTermination)
        {
            var existing = context.View.Receivables.SingleOrDefault(r => r.Charge.Kind == MoveOutProposalSettlementRules.EarlyTerminationDepositKind);
            var retained = MoveOutProposalSettlementRules.DepositToRetain(context);
            // Zero deposit is not a receivable. Preserve an existing source in
            // subsequent previews without pricing it again.
            if (retained > 0 || existing is not null)
            {
                var kind = MoveOutProposalSettlementRules.EarlyTerminationDepositKind;
                result.Add(new(new MoveOutAutomaticCharge(kind, kind, "Giữ cọc do khách thuê trả phòng trước hạn",
                    retained, ProposalFingerprint(id, new { kind, retained, context.View.Reference }),
                    [], existing?.Charge.Id)));
            }
        }
        return result.ToArray();
    }

    private async Task<MoveOutChargeProposalSource> ProposalSourceWithChargesAsync(Guid id, CancellationToken token)
    {
        var started = Stopwatch.GetTimestamp();
        var source = await repository.ProposalSourceAsync(id, token);
        if (!source.StaffInspectionReady) return source;
        var sourceElapsed = Stopwatch.GetElapsedTime(started).TotalMilliseconds;
        var lines = (await AutomaticChargePlansAsync(id, source.Context, token, source.Forced)).Select(plan => plan.Line).ToArray();
        logger?.LogInformation("Move-out proposal pricing: source {SourceMs:F0} ms, automatic pricing {PricingMs:F0} ms",
            sourceElapsed, Stopwatch.GetElapsedTime(started).TotalMilliseconds - sourceElapsed);
        return source with
        {
            AutomaticCharges = lines,
            Reference = "PROPOSAL-" + ProposalFingerprint(id, new { source.Reference, AutomaticCharges = lines })
        };
    }

    private static MoveOutProposalSettlement NeedsReview(string reason) =>
        new("PendingOwnerReview", 0, 0, null, [], [], reason);

    private async Task<MoveOutProposalSettlement> MaterializeAcceptedProposalAsync(Guid id,
        MoveOutChargeProposal proposal, MoveOutChargeProposalSource source, CancellationToken token,
        bool ownerForced = false)
    {
        var started = Stopwatch.GetTimestamp();
        var context = source.Context;
        if (source.Forced != ownerForced || !source.StaffInspectionReady || context.HasLegacyDeductions ||
            ownerForced && context.TenantEarlyTermination ||
            proposal.InspectionId != context.InspectionId || proposal.InspectionVersion != context.InspectionVersion ||
            (context.NoAdditionalCharges && proposal.Items.Length > 0))
            return NeedsReview("verified_staff_final_inspection_required");
        // The invoice/deposit ledger is authoritative. This command cannot
        // silently spend a deposit already needed for an unpaid invoice or an
        // independently approved receivable.
        if ((!ownerForced && (context.View.Receivables.Any(r => r.Outstanding > 0) ||
            context.View.Invoices?.Any(i => i.Outstanding > 0) == true || proposal.ExistingOutstanding != 0)) ||
            (ownerForced && proposal.ExistingOutstanding != context.View.Receivables.Sum(r => r.Outstanding) +
                (context.View.Invoices?.Sum(i => i.Outstanding) ?? 0)) || proposal.AvailableDeposit != context.View.AvailableDeposit)
            return NeedsReview("existing_obligations_require_owner_review");
        // The automatic charges are part of the approved quote, not mutable
        // client-entered fees. Revalidate before creating any financial record.
        if (!MoveOutProposalSettlementRules.ValidDepositReturn(context, proposal.EarlyTerminationDepositReturn))
            return NeedsReview("move_out_automatic_charge_inputs_changed");
        var automaticPlans = await AutomaticChargePlansAsync(id, context, token, ownerForced);
        var automaticLines = ApplyDepositReturn(id, context, automaticPlans.Select(plan => plan.Line).ToArray(),
            proposal.EarlyTerminationDepositReturn);
        if (proposal.EarlyTerminationDepositReturn is not null)
            automaticPlans = automaticLines.Select(line => automaticPlans.Single(plan =>
                plan.Line.Kind == line.Kind && plan.Line.Code == line.Code) with
            { Line = line }).ToArray();
        if (proposal.AutomaticCharges is null ||
            ProposalFingerprint(id, proposal.AutomaticCharges) != ProposalFingerprint(id, automaticLines) ||
            automaticLines.Any(row => row.Amount is null || row.MissingInputs.Count > 0))
            return NeedsReview("move_out_automatic_charge_inputs_changed");

        var offered = source.Items.ToDictionary(item =>
            ProposalItemKey(item.Kind, item.AssetId, item.RoomCheckCode, item.AccessType));
        var proofPlans = new List<(MoveOutProposedCharge Item, Guid[] Evidence, string SourceKey,
            Guid? AssetId, string? RoomCheckCode)>();
        foreach (var charge in proposal.Items)
        {
            var key = ProposalItemKey(charge.Kind, charge.AssetId, charge.RoomCheckCode, charge.AccessType);
            if (!offered.TryGetValue(key, out var observed) || !observed.Chargeable)
                return NeedsReview("move_out_proposal_item_changed");
            var code = charge.Kind == "Access" ? "access_room_key" : charge.RoomCheckCode;
            // Owner pricing plus immutable Tenant consent authorizes this fee.
            // Item photos are optional for that path; validate any supplied ones.
            // Forced move-out has no Tenant acceptance and keeps its evidence gate.
            var proofs = observed.EvidenceIds.Distinct().Order().ToArray();
            if (ownerForced && proofs.Length == 0 || proofs.Length > 5 ||
                !proofs.All(id => context.EvidenceIds.Contains(id)))
                return NeedsReview("verified_item_evidence_required");
            var sourceKey = $"damage:{id:N}:{charge.AssetId?.ToString("N") ?? code ?? "room"}";
            if (context.View.Receivables.SelectMany(r => r.Charge.ChargeLines()).Any(line => line.SourceKey == sourceKey))
                return NeedsReview("settlement_source_already_charged");
            proofPlans.Add((charge, proofs, sourceKey, charge.AssetId, code));
        }

        // All safety checks occur before any ledger mutation. This transaction
        // remains atomic, including private evidence verification, immutable
        // Owner-approved charges and verified deposit allocations.
        var created = new List<SettlementReceivable>();
        var channel = await NewPaymentModeAsync(id, token);
        // These automatic charges share the same immutable inspection within
        // the locked transaction. Verify all linked photos once before writes.
        IReadOnlyList<DeductionEvidence>? inspectionProofs = null;
        if (automaticPlans.Any(p => p.Line.ExistingReceivableId is null &&
            (p.Fixed is not null || p.Line.Kind == MoveOutProposalSettlementRules.EarlyTerminationDepositKind)))
            inspectionProofs = await SettlementInspectionEvidence.CaptureAsync(evidence, id, context.EvidenceIds, token);
        foreach (var plan in automaticPlans.Where(p => p.Line.ExistingReceivableId is null))
        {
            var key = SettlementFinancialCloseRules.ChildKey(proposal.OperationKey, proposal.Id, "automatic:" + plan.Line.Kind + ":" + plan.Line.Code);
            var fingerprint = ProposalFingerprint(id, new { proposal.Id, plan.Line });
            var charge = plan.Line.Kind == MoveOutProposalSettlementRules.EarlyTerminationDepositKind
                ? await BuildEarlyTerminationDepositChargeAsync(id, context, proposal, plan.Line, key, fingerprint, channel, token, inspectionProofs)
                : plan.Utility is { } utility && plan.Type is { } type
                ? await BuildFinalUtilityChargeAsync(id, type, utility, proposal.OwnerUserId, key, fingerprint, channel, token, context)
                : await BuildFinalFixedChargeAsync(id, plan.Fixed!, proposal.OwnerUserId, key, fingerprint, channel, token, context, inspectionProofs);
            created.Add(charge);
        }
        foreach (var plan in proofPlans)
        {
            var proofs = inspectionProofs is null ? await evidence.CaptureAsync(id, plan.Evidence, token) :
                inspectionProofs.Where(proof => plan.Evidence.Contains(proof.Id)).ToArray();
            if (proofs.Count != plan.Evidence.Length)
                throw ContractException.Conflict("settlement_evidence_integrity_failed");
            var sourceKey = ProposalItemKey(plan.Item.Kind, plan.Item.AssetId,
                plan.Item.RoomCheckCode, plan.Item.AccessType);
            var now = clock.GetUtcNow();
            var record = new SettlementReceivable(Guid.NewGuid(), id, context.View.RoomId, "TenantDamage",
                plan.SourceKey, context.InspectionId, context.InspectionVersion, plan.AssetId, plan.Item.Amount,
                plan.Item.Reason, (ownerForced ? "OwnerApprovedForcedMoveOut/v1:" : "OwnerApprovedTenantAcceptedMoveOutProposal/v1:") + proposal.Id.ToString("N"),
                proofs, context.RecipientUserIds.Order().ToArray(), proposal.OwnerUserId, now,
                SettlementFinancialCloseRules.ChildKey(proposal.OperationKey, proposal.Id, "charge:" + sourceKey),
                ProposalFingerprint(id, new { proposal.Id, sourceKey, plan.Item }), channel is null ? context.IsDevelopmentDemo : channel == "Test",
                RoomCheckCode: plan.RoomCheckCode, PaymentMode: channel);
            created.Add(record);
        }
        // Keep fully prepaid RENT as a standalone usage-ledger source, while
        // consolidating the remaining fees into one payable QR. A partially
        // prepaid rent still keeps the existing separate-obligation flow.
        var prepaidRentLines = automaticLines.Where(line => line.PrepaidRentApplied > 0).ToArray();
        bool FullyPrepaidRent(SettlementReceivable charge) => charge.Kind == "FinalFixed" &&
            charge.FixedCharge?.ChargeCode == "RENT" && prepaidRentLines.Any(line =>
                line.Code == "RENT" && line.Amount == charge.Amount && line.PrepaidRentApplied == charge.Amount);
        if (!ownerForced && prepaidRentLines.All(line => line.Amount == line.PrepaidRentApplied))
        {
            var lines = created.Where(charge => charge.Kind != MoveOutProposalSettlementRules.EarlyTerminationDepositKind && !FullyPrepaidRent(charge))
                .OrderBy(charge => charge.Amount).ThenBy(charge => charge.Id).ToArray();
            // An accepted final-room quote can include historical shared room
            // utility/service liabilities. Their recipients include former
            // occupants who must not gain access to the current Tenant's damage
            // charge. Preserve the standalone immutable obligations in that
            // case, as for advance rent. Never union or narrow their rosters.
            if (lines.Any(line => !proposal.RecipientUserIds.ToHashSet().IsSubsetOf(line.RecipientUserIds)))
                return NeedsReview("move_out_payment_recipient_scope_mismatch");
            if (lines.Length > 0 && lines.All(line => line.RecipientUserIds.ToHashSet().SetEquals(proposal.RecipientUserIds)))
            {
                var key = SettlementFinancialCloseRules.ChildKey(proposal.OperationKey, proposal.Id, "settlement-invoice");
                var invoice = new SettlementReceivable(Guid.NewGuid(), id, context.View.RoomId,
                    MoveOutProposalSettlementRules.ConsolidatedKind, $"move-out-proposal:{proposal.Id:N}",
                    context.InspectionId, context.InspectionVersion, null, lines.Sum(line => line.Amount),
                    "Hóa đơn quyết toán trả phòng", "OwnerApprovedTenantAcceptedMoveOutSettlement/v1:" + proposal.Id.ToString("N"),
                    lines.SelectMany(line => line.Evidence).Distinct().OrderBy(proof => proof.Id).ToArray(),
                    proposal.RecipientUserIds.Order().ToArray(), proposal.OwnerUserId, clock.GetUtcNow(), key,
                    ProposalFingerprint(id, new { proposal.Id, Lines = lines }), channel is null ? context.IsDevelopmentDemo : channel == "Test",
                    PaymentMode: channel, Lines: lines);
                if (!MoveOutProposalSettlementRules.ValidConsolidatedCharge(invoice))
                    throw ContractException.Conflict("settlement_ledger_integrity_failed");
                created.RemoveAll(charge => charge.Kind != MoveOutProposalSettlementRules.EarlyTerminationDepositKind && !FullyPrepaidRent(charge));
                created.Add(invoice);
            }
        }
        if (ownerForced)
            foreach (var row in context.View.Receivables) await VerifyChargeAsync(row.Charge, token);
        var prepareElapsed = Stopwatch.GetElapsedTime(started).TotalMilliseconds;
        foreach (var record in created) await repository.SaveChargeAsync(record, token);

        var offsets = new List<Guid>();
        if (ownerForced)
        {
            // Owner explicitly approves the displayed net balance. Existing
            // issued invoice debt is allocated first; no paid/refunded flag is
            // fabricated, and any remainder remains a real obligation.
            foreach (var invoice in (context.View.Invoices ?? []).Where(i => i.Outstanding > 0)
                         .OrderBy(i => i.BillingPeriod).ThenBy(i => i.Id))
            {
                var current = await repository.ContextAsync(id, token);
                var outstanding = await repository.InvoiceOutstandingAsync(id, invoice.Id, token);
                if (outstanding is null || outstanding < 0)
                    throw ContractException.Conflict("settlement_offset_target_invalid");
                var amount = Math.Min(current.View.AvailableDeposit, outstanding.Value);
                if (amount <= 0) continue;
                var offset = new DepositOffsetApproval(Guid.NewGuid(), id, current.DepositContractId,
                    null, invoice.Id, amount, "Owner approved forced move-out: existing invoice offset", proposal.OwnerUserId,
                    clock.GetUtcNow(), Guid.NewGuid(), SettlementFinancialCloseRules.ChildKey(proposal.OperationKey, invoice.Id, "forced-invoice-offset"),
                    ProposalFingerprint(id, new { InvoiceId = invoice.Id, amount, ProposalId = proposal.Id }), current.View.Reference,
                    JsonSerializer.Serialize(new { InvoiceId = invoice.Id, OutstandingBefore = outstanding, AvailableBefore = current.View.AvailableDeposit, proposal.Id }),
                    context.IsDevelopmentDemo);
                await repository.SaveOffsetAsync(offset, token);
                offsets.Add(offset.Id);
            }
        }
        var chargesToOffset = ownerForced ? context.View.Receivables.Select(r => r.Charge).Concat(created) : created;
        foreach (var charge in chargesToOffset.OrderByDescending(c => c.Kind == MoveOutProposalSettlementRules.EarlyTerminationDepositKind)
                     .ThenBy(c => c.Amount).ThenBy(c => c.Id))
        {
            var current = await repository.ContextAsync(id, token);
            var outstanding = current.View.Receivables.Single(r => r.Charge.Id == charge.Id).Outstanding;
            var amount = Math.Min(current.View.AvailableDeposit, outstanding);
            if (amount <= 0) continue;
            var at = clock.GetUtcNow();
            var offset = new DepositOffsetApproval(Guid.NewGuid(), id, current.DepositContractId,
                charge.Id, null, amount, ownerForced ? "Owner approved forced move-out: charge offset" : "Cấn trừ cọc theo đề xuất Owner và xác nhận Tenant", proposal.OwnerUserId,
                at, Guid.NewGuid(), SettlementFinancialCloseRules.ChildKey(proposal.OperationKey, charge.Id, "deposit-offset"),
                ProposalFingerprint(id, new { ChargeId = charge.Id, amount, ProposalId = proposal.Id }), current.View.Reference,
                JsonSerializer.Serialize(new
                {
                    ProposalId = proposal.Id,
                    proposal.SourceReference,
                    ChargeId = charge.Id,
                    Amount = amount,
                    AvailableBefore = current.View.AvailableDeposit
                }), context.IsDevelopmentDemo);
            await repository.SaveOffsetAsync(offset, token);
            offsets.Add(offset.Id);
        }

        var result = await repository.ContextAsync(id, token);
        var remaining = result.View.Receivables.Where(r => r.Outstanding > 0).ToArray();
        if ((!ownerForced && result.View.Invoices?.Any(i => i.Outstanding > 0) == true) ||
            context.TenantEarlyTermination && (proposal.EarlyTerminationDepositReturn is null && result.View.AvailableDeposit != 0 ||
                remaining.Any(row => row.Charge.Kind == MoveOutProposalSettlementRules.EarlyTerminationDepositKind)))
            throw ContractException.Conflict("move_out_net_settlement_integrity_failed");
        if (proposal.EarlyTerminationDepositReturn is not null &&
            (result.View.AvailableDeposit != Math.Max(0, proposal.SignedBalance) ||
            remaining.Sum(row => row.Outstanding) != Math.Max(0, -proposal.SignedBalance)))
            throw ContractException.Conflict("move_out_net_settlement_integrity_failed");
        var payables = remaining.OrderBy(r => r.Charge.Id).Select(r =>
            new MoveOutPayableReceivable(r.Charge.Id, r.Outstanding, r.Charge.Description)).ToArray();
        logger?.LogInformation("Move-out materialization: validate and capture evidence {PrepareMs:F0} ms, ledger writes and verification {LedgerMs:F0} ms",
            prepareElapsed, Stopwatch.GetElapsedTime(started).TotalMilliseconds - prepareElapsed);
        return new(payables.Length > 0 ? "Payable" : result.View.AvailableDeposit > 0 ? "RefundEligible" : "Settled",
            payables.Sum(row => row.Amount), payables.Length == 0 ? result.View.AvailableDeposit : 0,
            payables.Length == 1 ? payables[0].Id : null, created.Select(c => c.Id).ToArray(), offsets.ToArray(),
            PayableReceivables: payables);
    }

    private async Task<SettlementReceivable> BuildEarlyTerminationDepositChargeAsync(Guid id,
        SettlementChargeContext context, MoveOutChargeProposal proposal, MoveOutAutomaticCharge line,
        Guid key, string fingerprint, string? channel, CancellationToken token,
        IReadOnlyList<DeductionEvidence>? verifiedProofs = null)
    {
        var amount = MoveOutProposalSettlementRules.DepositToRetain(context) - (proposal.EarlyTerminationDepositReturn ?? 0);
        if (amount <= 0 || line.Amount != amount || line.ExistingReceivableId is not null)
            throw ContractException.Conflict("move_out_automatic_charge_inputs_changed");
        var proofs = verifiedProofs ?? await SettlementInspectionEvidence.CaptureAsync(evidence, id, context.EvidenceIds, token);
        return new(Guid.NewGuid(), id, context.View.RoomId, MoveOutProposalSettlementRules.EarlyTerminationDepositKind,
            $"early-termination-deposit:{id:N}", context.InspectionId, context.InspectionVersion, null, amount,
            line.Name, proposal.EarlyTerminationDepositReturn is { } returned ? JsonSerializer.Serialize(new
            {
                kind = "TenantEarlyTerminationDeposit/v2",
                proposal.Id,
                context.DepositContractId,
                AvailableDeposit = context.View.AvailableDeposit,
                EarlyTerminationDepositReturn = returned,
                RetainedDeposit = amount,
                proposal.SourceReference
            }) : JsonSerializer.Serialize(new
            {
                kind = "TenantEarlyTerminationDeposit/v1",
                proposal.Id,
                context.DepositContractId,
                AvailableDeposit = amount,
                proposal.SourceReference
            }),
            proofs, context.RecipientUserIds.Order().ToArray(), proposal.OwnerUserId, clock.GetUtcNow(),
            key, fingerprint, channel is null ? context.IsDevelopmentDemo : channel == "Test", PaymentMode: channel);
    }
}
