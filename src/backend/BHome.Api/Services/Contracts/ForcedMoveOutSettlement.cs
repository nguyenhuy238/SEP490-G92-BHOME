using BHome.Domain.PaymentsDebt;

namespace BHome.Application.Contracts;

public sealed partial class SettlementReceivablesService
{
    // The authenticated Owner closes the *accounting decision*, not the
    // payment. This operation never writes a Tenant acceptance or pretends
    // outstanding money was collected/refunded.
    public async Task<SettlementFinancialClose> CloseForcedMoveOutAsync(Guid id, MoveOutChargeProposalInput input,
        Guid key, CancellationToken token)
    {
        await AuthorizeAsync(id, true, token);
        if (key == Guid.Empty || input is null || string.IsNullOrWhiteSpace(input.ExpectedReference) ||
            input.InspectionId == Guid.Empty || input.InspectionVersion < 1 || input.Items is null or { Length: > 250 } ||
            input.Note?.Length > 2000 || input.Items.Any(item => item is null || !PaymentRules.ValidMoney(item.Amount) ||
                string.IsNullOrWhiteSpace(item.Reason) || item.Reason.Length > 2000))
            throw ContractException.Invalid("invalid_move_out_proposal");
        if (input.EarlyTerminationDepositReturn is not null)
            throw ContractException.Invalid("invalid_early_termination_deposit_return");
        var items = input.Items.Select(item => item with { Reason = item.Reason.Trim() })
            .OrderBy(item => ProposalItemKey(item.Kind, item.AssetId, item.RoomCheckCode, item.AccessType), StringComparer.Ordinal).ToArray();
        var itemKeys = items.Select(item => ProposalItemKey(item.Kind, item.AssetId, item.RoomCheckCode, item.AccessType)).ToArray();
        if (itemKeys.Distinct(StringComparer.Ordinal).Count() != itemKeys.Length)
            throw ContractException.Invalid("duplicate_move_out_proposal_item");
        var normalized = input with { Items = items, Note = input.Note?.Trim() };
        var fingerprint = ProposalFingerprint(id, new { operation = "forced-close", input = normalized });

        return await repository.TransactionAsync(id, async () =>
        {
            await AuthorizeAsync(id, true, token);
            if (await repository.FinancialCloseOperationAsync(Actor, key, token) is { } previous)
            {
                if (previous.ContractId != id || previous.Fingerprint != fingerprint || previous.ForcedInspectionId is null)
                    throw ContractException.Conflict("settlement_idempotency_conflict");
                return previous;
            }
            if (await repository.LatestFinancialCloseAsync(id, token) is not null ||
                await repository.LatestProposalAsync(id, token) is not null)
                throw ContractException.Conflict("settlement_financial_already_closed");
            var source = await ProposalSourceWithChargesAsync(id, token);
            var context = source.Context;
            if (!source.Forced || !source.StaffInspectionReady || context.HasLegacyDeductions || context.TenantEarlyTermination ||
                context.RecipientUserIds.Length == 0 || context.InspectionId != normalized.InspectionId ||
                context.InspectionVersion != normalized.InspectionVersion || source.Reference != normalized.ExpectedReference ||
                context.IsDevelopmentDemo && mode?.AllowDevelopmentDemo != true && mode?.AllowSandboxReceivingAccounts != true)
                throw ContractException.Conflict("move_out_proposal_source_changed");
            var choices = source.Items.Where(item => item.Chargeable).Select(item =>
                ProposalItemKey(item.Kind, item.AssetId, item.RoomCheckCode, item.AccessType)).ToHashSet(StringComparer.Ordinal);
            if (itemKeys.Any(item => !choices.Contains(item)))
                throw ContractException.Conflict("move_out_proposal_item_not_eligible");
            if (source.AutomaticCharges is null || source.AutomaticCharges.Any(row => row.Amount is null || row.MissingInputs.Count != 0))
                throw ContractException.Conflict("move_out_automatic_charge_inputs_required");
            var details = settlementLedger as IContractSettlementDetails
                ?? throw new ContractException(503, "settlement_summary_unavailable");

            // Reuse the existing verified pricing/evidence/allocation machinery,
            // but never persist this temporary pricing plan as a Tenant proposal.
            var total = items.Sum(item => item.Amount) + source.AutomaticCharges.Sum(row => row.Amount!.Value);
            var existing = context.View.Receivables.Sum(row => row.Outstanding) + (context.View.Invoices?.Sum(row => row.Outstanding) ?? 0);
            var prepaid = source.AutomaticCharges.Sum(row => row.PrepaidRentApplied);
            var plan = new MoveOutChargeProposal(Guid.NewGuid(), id, source.Reference, context.InspectionId,
                context.InspectionVersion, items, context.VerifiedDeposit, context.View.AvailableDeposit,
                total, context.View.AvailableDeposit - total - existing + prepaid, normalized.Note, Actor, clock.GetUtcNow(),
                context.RecipientUserIds.Order().ToArray(), key, fingerprint, context.IsDevelopmentDemo,
                ExistingOutstanding: existing, PhysicalReference: source.PhysicalReference, AutomaticCharges: source.AutomaticCharges);
            var materialized = await MaterializeAcceptedProposalAsync(id, plan, source, token, ownerForced: true);
            if (materialized.Status == "PendingOwnerReview")
                throw ContractException.Conflict(materialized.Reason ?? "settlement_financial_close_not_ready");

            var reviewSource = await repository.ChargeReviewAsync(id, token);
            var current = reviewSource.Context;
            var charges = current.View.Receivables.Select(row => row.Charge).ToArray();
            var reason = normalized.Note ?? "Owner approved forced move-out settlement";
            var review = new SettlementChargeReview(Guid.NewGuid(), id, reviewSource.SourceReference,
                charges.Select(charge => charge.Id).Order().ToArray(), reason, Actor, clock.GetUtcNow(),
                SettlementFinancialCloseRules.ChildKey(key, id, "forced-charge-review"), fingerprint, context.IsDevelopmentDemo);
            await repository.SaveReviewAsync(review, token);
            var priced = charges.Where(charge => charge.Kind == "TenantDamage").Select(charge =>
                charge.AssetId is { } asset ? $"asset:{asset:D}" : $"room:{charge.RoomCheckCode ?? "legacy"}").ToHashSet();
            var unpriced = (current.IssueAssetEvidence?.Keys.Select(asset => $"asset:{asset:D}") ?? [])
                .Concat(current.IssueRoomCheckEvidence?.Keys.Select(code => $"room:{code}") ?? [])
                .Where(issue => !priced.Contains(issue)).Distinct().Order(StringComparer.Ordinal).ToArray();
            var outstanding = current.View.Receivables.Sum(row => row.Outstanding) + (current.View.Invoices?.Sum(row => row.Outstanding) ?? 0);
            // The net settlement must reconcile. No automatic refund is sent to
            // an absent tenant and no unpaid receivable is written off.
            if (current.View.Receivables.Where(row => materialized.CreatedReceivableIds.Contains(row.Charge.Id)).Sum(row => row.PrepaidRentApplied) != prepaid ||
                outstanding != Math.Max(0, -plan.SignedBalance) || current.View.AvailableDeposit != Math.Max(0, plan.SignedBalance))
                throw ContractException.Conflict("move_out_net_settlement_integrity_failed");
            var closed = new SettlementFinancialClose(plan.Id, id, current.View.Reference, materialized.DepositOffsetIds,
                null, null, outstanding, current.View.AvailableDeposit, Actor, clock.GetUtcNow(), key, fingerprint,
                review.Id, unpriced, null, context.InspectionId, context.InspectionVersion, source.PhysicalReference,
                reason, items, source.AutomaticCharges, review.ChargeIds, (current.View.Invoices ?? []).ToArray());
            await repository.SaveFinancialCloseAsync(closed, token);
            // The transaction rolls back charges, offsets and the approval if
            // an actual ledger/coverage/transfer-integrity blocker remains.
            var summary = await details.SummaryAsync(id, token);
            if (!ForcedMoveOutSettlementRules.CanClose(summary))
                throw ContractException.Conflict("settlement_financial_close_not_ready");
            return closed;
        }, token);
    }
}
