using System.Text.Json.Serialization;
using BHome.Domain.IdentityAccess;
using BHome.Domain.PaymentsDebt;

namespace BHome.Application.Contracts;

public sealed record SettlementBankAllocationInput(string ExpectedReference, Guid TransferId, Guid? PaidByUserId, bool HumanConfirmed);
public sealed record SettlementTransferInstructions(Guid ContractId, Guid ReceivableId, string Availability, string? BankIdentifier,
    string? AccountNumber, string? AccountHolder, [property: JsonNumberHandling(JsonNumberHandling.WriteAsString | JsonNumberHandling.AllowReadingFromString)] decimal OutstandingAmount,
    string TransferReference, string? QrImageDataUri, bool IsDevelopmentDemo);
public sealed record SettlementPaymentStatus(Guid ContractId, Guid ReceivableId,
    [property: JsonNumberHandling(JsonNumberHandling.WriteAsString | JsonNumberHandling.AllowReadingFromString)] decimal OutstandingAmount,
    string Status);
public sealed record SettlementPaymentStatusSnapshot(decimal Amount, decimal Allocated, bool IsDevelopmentDemo);
[JsonNumberHandling(JsonNumberHandling.AllowReadingFromString | JsonNumberHandling.WriteAsString)]
public sealed record SettlementBankAllocationResult(Guid Id, Guid ContractId, Guid ReceivableId, Guid TransferId,
    string Status, string Reason, decimal AllocatedAmount, decimal UnallocatedAmount, Guid? AllocationId,
    Guid? PaidByUserId, Guid ApprovedByUserId, Guid OperationKey, string Fingerprint, DateTimeOffset ApprovedAt, bool IsDevelopmentDemo);

public sealed partial class SettlementReceivablesService
{
    private async Task<bool> VerifiedForcedPayableAsync(Guid id, Guid chargeId, MoveOutChargeProposalSource source,
        CancellationToken token)
    {
        var close = await repository.LatestFinancialCloseAsync(id, token);
        var review = await repository.ChargeReviewAsync(id, source.Context, token);
        return source.Context.View.AvailableDeposit == 0 &&
            close?.ForcedChargeIds?.Contains(chargeId) == true &&
            ForcedMoveOutSettlementRules.MatchesApproval(close, source, review.Latest, review.SourceReference);
    }

    public async Task<SettlementPaymentStatus> PaymentStatusAsync(Guid id, Guid chargeId, CancellationToken token)
    {
        await AuthorizeAsync(id, false, token);
        var snapshot = await repository.PaymentStatusAsync(id, chargeId, Actor, user.IsInRole(Roles.Owner), token)
            ?? throw ContractException.Missing();
        EnsureReadablePaymentMode(snapshot.IsDevelopmentDemo);
        if (snapshot.Allocated < 0 || snapshot.Allocated > snapshot.Amount)
            throw ContractException.Conflict("settlement_ledger_integrity_failed");
        return new(id, chargeId, snapshot.Amount - snapshot.Allocated,
            snapshot.Allocated == snapshot.Amount ? "Paid" : snapshot.Allocated == 0 ? "Unpaid" : "PartiallyPaid");
    }

    public async Task<SettlementTransferInstructions> TransferInstructionsAsync(Guid id, Guid chargeId, CancellationToken token)
    {
        var context = await ReadContextAsync(id, token);
        var balance = context.View.Receivables.SingleOrDefault(r => r.Charge.Id == chargeId &&
            (user.IsInRole(Roles.Owner) || r.Charge.RecipientUserIds.Contains(Actor))) ?? throw ContractException.Missing();
        if (payments is null) throw new ContractException(503, "settlement_bank_allocation_unavailable");
        // A fully settled obligation must never display a new payable QR,
        // including after a verified SePay webhook or an Owner bank allocation.
        if (balance.Outstanding <= 0)
            return new(id, chargeId, "Settled", null, null, null, 0, "", null,
                balance.Charge.IsDevelopmentDemo);
        var proposal = await repository.LatestProposalAsync(id, token);
        MoveOutProposalSettlement? accepted = null;
        if (proposal is not null)
        {
            var answer = await repository.ProposalFeedbackAsync(id, proposal.Id, token);
            if (answer?.Confirmed != true)
                return new(id, chargeId, "TenantConfirmationRequired", null, null, null,
                    balance.Outstanding, "", null, balance.Charge.IsDevelopmentDemo);
            accepted = answer.Settlement;
            if (accepted is null || !MoveOutProposalSettlementRules.IsQuotedPayable(accepted, chargeId) ||
                !MoveOutProposalSettlementRules.MatchesApprovedLedger(proposal, answer, await repository.ProposalSourceAsync(id, context, token)))
                return new(id, chargeId, "OwnerFinancialReviewRequired", null, null, null,
                    balance.Outstanding, "", null, balance.Charge.IsDevelopmentDemo);
        }
        // Deposits must be applied before exposing a payable amount; otherwise
        // a bank transfer would collect money that the verified deposit covers.
        if (proposal is null && context.ForcedMoveOut)
        {
            var source = await repository.ProposalSourceAsync(id, context, token);
            if (!await VerifiedForcedPayableAsync(id, chargeId, source, token))
                return new(id, chargeId, "OwnerFinancialReviewRequired", null, null, null,
                    balance.Outstanding, "", null, balance.Charge.IsDevelopmentDemo);
        }
        if (proposal is not null && (context.View.AvailableDeposit > 0 ||
            context.View.Receivables.Any(r => r.Outstanding > 0 &&
                (accepted is null || !MoveOutProposalSettlementRules.IsQuotedPayable(accepted, r.Charge.Id))) ||
            context.View.Invoices?.Any(i => i.Outstanding > 0) == true))
            return new(id, chargeId, "DepositAllocationRequired", null, null, null,
                balance.Outstanding, "", null, balance.Charge.IsDevelopmentDemo);
        // Never present a generic VietQR as an automatically reconciled SePay
        // payment for a Tenant-accepted move-out settlement if the provider or
        // immutable scoped payment-code registry is disabled.
        var locationId = await repository.LocationAsync(id, token);
        if (paymentConnections is not null) await paymentConnections.ApplyLocationAsync(locationId, token);
        if (proposal is not null && (sepay?.Enabled != true || paymentCodes is null))
            return new(id, chargeId, "AutomaticPaymentUnavailable", null, null, null,
                balance.Outstanding, "", null, balance.Charge.IsDevelopmentDemo);
        var payableMode = balance.Charge.IsDevelopmentDemo ? "Test" : "Live";
        var account = paymentCodes is null ? await payments.ReceivingAccountForModeAsync(locationId, payableMode, token) :
            await paymentCodes.AccountAsync("Settlement", chargeId, locationId, token) ?? await payments.ReceivingAccountForModeAsync(locationId, payableMode, token);
        var reference = PaymentRules.InvoiceReference(chargeId);
        var available = balance.Outstanding <= 0 ? "Settled" : account is null || !account.Enabled ||
            account.IsDevelopmentDemo != balance.Charge.IsDevelopmentDemo || account.IsDevelopmentDemo && mode?.AllowDevelopmentDemo != true && mode?.AllowSandboxReceivingAccounts != true ? "ReceivingAccountUnavailable" : "Available";
        if (available != "Available") return new(id, chargeId, available, null, null, null, balance.Outstanding, reference, null, false);
        if (sepay?.Enabled == true && paymentCodes is not null)
        {
            if (!sepay.For(payableMode).Enabled ||
                !sepay.For(payableMode).Matches(locationId, account!))
                return new(id, chargeId, "ReceivingAccountUnavailable", null, null, null,
                    balance.Outstanding, "", null, balance.Charge.IsDevelopmentDemo);
            reference = await paymentCodes.IssueAsync("Settlement", chargeId, locationId, token)
                ?? throw new ContractException(503, "payment_code_generation_unavailable");
        }
        var image = qr?.Generate(account!.BankIdentifier, account.AccountNumber, balance.Outstanding, reference)?.PngDataUri;
        return new(id, chargeId, image is null ? "InstructionsOnly" : "Available", account!.BankIdentifier, account.AccountNumber, account.AccountHolder,
            balance.Outstanding, reference, image, account.IsDevelopmentDemo);
    }
    public async Task<SettlementBankAllocationResult> AllocateBankAsync(Guid id, Guid chargeId, SettlementBankAllocationInput input, Guid key, CancellationToken token)
    {
        await AuthorizeAsync(id, true, token);
        if (key == Guid.Empty || chargeId == Guid.Empty || input.TransferId == Guid.Empty || input.PaidByUserId == Guid.Empty ||
            !input.HumanConfirmed || string.IsNullOrWhiteSpace(input.ExpectedReference)) throw ContractException.Invalid("invalid_settlement_bank_allocation");
        if (payments is null) throw new ContractException(503, "settlement_bank_allocation_unavailable");
        var fingerprint = Fingerprint(id, new { chargeId, input });
        return await repository.TransactionAsync(id, async () =>
        {
            var previous = await repository.BankOperationAsync(Actor, key, token);
            if (previous is not null)
            {
                if (previous.IsDevelopmentDemo && mode?.AllowDevelopmentDemo != true && mode?.AllowSandboxReceivingAccounts != true) throw ContractException.Conflict("development_payment_unavailable");
                if (previous.ContractId != id || previous.Fingerprint != fingerprint) throw ContractException.Conflict("settlement_idempotency_conflict");
                return previous;
            }
            await AuthorizeAsync(id, true, token);
            var context = await repository.ContextAsync(id, token);
            var balance = context.View.Receivables.SingleOrDefault(r => r.Charge.Id == chargeId) ?? throw ContractException.Missing();
            var transfer = await payments.TransferAsync(input.TransferId, token) ?? throw ContractException.Missing();
            if (input.PaidByUserId is not null && await payments.ExternalPayerRecordedAsync(transfer.Id, token)) throw ContractException.Conflict("receipt_payer_already_external");
            if (transfer.IsDevelopmentDemo && transfer.VerificationSource != "SePayTest" && mode?.AllowDevelopmentDemo != true)
                throw ContractException.Conflict("development_payment_unavailable");
            if (input.PaidByUserId is { } payer && !balance.Charge.RecipientUserIds.Contains(payer)) throw ContractException.Invalid("payer_not_settlement_recipient");
            var allocated = await payments.AllocationAsync(input.TransferId, token);
            if (allocated is not null)
            {
                if (allocated.TargetSettlementContractId != id || allocated.SettlementReceivableId != chargeId || allocated.PaidByUserId != input.PaidByUserId)
                    throw ContractException.Conflict("bank_transaction_already_allocated");
                var repeated = new SettlementBankAllocationResult(Guid.NewGuid(), id, chargeId, transfer.Id, "Allocated", "already_allocated",
                    allocated.Amount, transfer.Amount - allocated.Amount, allocated.Id, allocated.PaidByUserId, Actor, key, fingerprint, clock.GetUtcNow(), transfer.IsDevelopmentDemo);
                await repository.SaveBankResultAsync(repeated, token); return repeated;
            }
            if (context.View.Reference != input.ExpectedReference) throw ContractException.Conflict("settlement_review_changed");
            var proposal = await repository.LatestProposalAsync(id, token);
            if (proposal is null)
            {
                if (context.ForcedMoveOut)
                {
                    var source = await repository.ProposalSourceAsync(id, token);
                    if (!await VerifiedForcedPayableAsync(id, chargeId, source, token))
                        throw ContractException.Conflict("settlement_charge_not_ready");
                    if (transfer.IsDevelopmentDemo != balance.Charge.IsDevelopmentDemo)
                        throw ContractException.Conflict("sepay_environment_mismatch");
                }
                else if (!context.InspectionConfirmed) throw ContractException.Conflict("settlement_charge_not_ready");
            }
            else
            {
                // The accepted quote is the approval for canonical settlement.
                // Require the same current consent, charge and balance as SePay
                // and QR issuance; a legacy inspection review cannot override it.
                var feedback = await repository.ProposalFeedbackAsync(id, proposal.Id, token);
                var settlement = feedback?.Settlement;
                if (settlement is null || !MoveOutProposalSettlementRules.IsQuotedPayable(settlement, chargeId) ||
                    !MoveOutProposalSettlementRules.MatchesApprovedLedger(proposal, feedback, await repository.ProposalSourceAsync(id, token)))
                    throw ContractException.Conflict("settlement_charge_not_ready");
                if (context.View.AvailableDeposit != 0 || context.View.Receivables.Any(r => r.Outstanding > 0 &&
                        !MoveOutProposalSettlementRules.IsQuotedPayable(settlement, r.Charge.Id)) ||
                    context.View.Invoices?.Any(i => i.Outstanding > 0) == true)
                    throw ContractException.Conflict("move_out_settlement_balance_changed");
                if (transfer.IsDevelopmentDemo != balance.Charge.IsDevelopmentDemo)
                    throw ContractException.Conflict("sepay_environment_mismatch");
            }
            var latest = await payments.LatestReviewAsync(transfer.Id, token);
            if (latest?.Decision is "ExcessRefundPending" or "ExcessRefundCompleted") throw ContractException.Conflict("receipt_excess_already_confirmed");
            if (latest?.Decision == "Rejected") throw ContractException.Conflict("bank_transfer_rejected");
            var validTransferReference = string.Equals(transfer.TransferDescription.Trim(), PaymentRules.InvoiceReference(chargeId), StringComparison.OrdinalIgnoreCase) ||
                paymentCodes is not null && await paymentCodes.MatchesAsync("Settlement", chargeId, transfer.TransferDescription, token);
            var reason = await payments.ReferenceClaimedAsync(transfer.NormalizedReference, token) ? "bank_reference_already_credited" :
                balance.Outstanding <= 0 ? "settlement_already_paid" :
                !validTransferReference ? "settlement_transfer_reference_mismatch" : null;
            PaymentAllocation? allocation = null;
            if (reason is null)
            {
                await VerifyChargeAsync(balance.Charge, token);
                allocation = new PaymentAllocation
                {
                    TransferId = transfer.Id,
                    TargetSettlementContractId = id,
                    SettlementReceivableId = chargeId,
                    Amount = Math.Min(transfer.Amount, balance.Outstanding),
                    PaidByUserId = input.PaidByUserId,
                    VerifiedByUserId = Actor,
                    AllocatedAt = clock.GetUtcNow()
                };
                await payments.AddAsync(allocation, token);
            }
            var outcome = reason ?? (transfer.Amount < balance.Outstanding ? "verified_partial_settlement_payment" :
                transfer.Amount > balance.Outstanding ? "verified_excess_payment_pending_refund" : "verified_full_settlement_payment");
            var result = new SettlementBankAllocationResult(Guid.NewGuid(), id, chargeId, transfer.Id, allocation is null ? "PendingReview" : "Allocated", outcome,
                allocation?.Amount ?? 0, transfer.Amount - (allocation?.Amount ?? 0), allocation?.Id, input.PaidByUserId, Actor, key, fingerprint, clock.GetUtcNow(), transfer.IsDevelopmentDemo);
            await payments.AddAsync(new PaymentReconciliation { TransferId = transfer.Id, Decision = result.Status, Reason = outcome, ActorId = Actor, OccurredAt = result.ApprovedAt }, token);
            await repository.SaveBankResultAsync(result, token); return result;
        }, token);
    }
}
