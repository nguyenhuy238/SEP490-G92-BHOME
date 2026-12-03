using BHome.Application.Common;
using System.ComponentModel.DataAnnotations;
using System.Globalization;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using BHome.Application.IdentityAccess;
using BHome.Domain.Billing;
using BHome.Domain.IdentityAccess;
using BHome.Domain.PaymentsDebt;
using BHome.Application.PropertyManagement;
using BHome.Application.Contracts;
using BHome.Application.Ocr;
using BHome.Application.Storage;

namespace BHome.Application.PaymentsDebt;

public sealed partial class PaymentService(IPaymentRepository repository, ICurrentUser user, TimeProvider clock, PaymentRuntimeMode? mode = null,
    BHome.Application.Contracts.ContractService? contracts = null, SePay.IPaymentCodeRegistry? codes = null,
    IObjectStorage? storage = null, IContractImageValidator? images = null)
{
    private Guid Actor => user.UserId is { } id && id != Guid.Empty ? id : throw new PaymentException(401, "authentication_required");
    private DateTimeOffset Now => PaymentRules.Timestamp(clock.GetUtcNow());
    private DateOnly Today => clock.BusinessToday();
    private PaymentScope Scope => new(Actor, user.IsInRole(Roles.Owner), user.IsInRole(Roles.Tenant), user.IsInRole(Roles.Staff), Today);
    private void Owner() { _ = Actor; if (!user.IsInRole(Roles.Owner)) throw new PaymentException(403, "payment_owner_required"); }
    private static void Validate(object? value)
    {
        if (value is null || !Validator.TryValidateObject(value, new ValidationContext(value), [], true)) throw new PaymentException(400, "invalid_payment_input");
        foreach (var parameter in value.GetType().GetConstructors().OrderByDescending(c => c.GetParameters().Length).First().GetParameters())
            foreach (var annotation in parameter.GetCustomAttributes(typeof(ValidationAttribute), true).Cast<ValidationAttribute>())
                if (!annotation.IsValid(value.GetType().GetProperty(parameter.Name!)!.GetValue(value))) throw new PaymentException(400, "invalid_payment_input");
    }
    private static string Fingerprint(object value) => CommandFingerprint.ForInput(value);
    private async Task<Guid?> Replay(Guid key, string operation, object input, CancellationToken t)
    {
        if (key == Guid.Empty) throw new PaymentException(400, "idempotency_key_required");
        var command = await repository.CommandAsync(Actor, key, operation, t);
        if (command is null) return null;
        if (command.Fingerprint != Fingerprint(input)) throw new PaymentException(409, "payment_idempotency_key_reused");
        return command.ResultId;
    }
    private Task RememberAsync(Guid key, string operation, object input, Guid result, CancellationToken token) => repository.AddAsync(new PaymentCommand
    { ActorId = Actor, Key = key, Operation = operation, Fingerprint = Fingerprint(input), ResultId = result, CreatedAt = Now }, token);
    private async Task<Invoice> Invoice(Guid id, CancellationToken t)
    {
        var scope = Scope;
        if (!scope.Owner && !scope.Tenant) throw new PaymentException(403, "payment_view_forbidden");
        return await repository.InvoiceAsync(id, scope, t) ?? throw new PaymentException(404, "payment_invoice_not_found");
    }
    // The multipart API uses this method. The separate legacy JSON API and SePay callbacks
    // retain their existing textual statement-reference contract and historical records.
    public async Task<TransferView> RegisterWithStatementEvidenceAsync(PaymentTransferInput input, Guid key, Stream image, CancellationToken t)
    {
        Owner();
        if (key == Guid.Empty || image is null) throw new PaymentException(400, "bank_statement_image_required");
        if (storage is null || images is null) throw new PaymentException(503, "bank_statement_storage_unavailable");
        PrivateImageContent evidence;
        try { evidence = await PrivateImageEvidence.ReadValidatedAsync(image, images, t); }
        catch (PrivateImageTooLargeException) { throw new PaymentException(413, "bank_statement_image_too_large"); }
        catch (OcrInputException) { throw new PaymentException(400, "bank_statement_image_invalid"); }
        try
        {
            if (evidence.Length == 0) throw new PaymentException(400, "bank_statement_image_required");
            if (evidence.ContentType is not ("image/png" or "image/jpeg"))
                throw new PaymentException(415, "bank_statement_image_type_invalid");
            // Stable textual provenance for SePay-compatible consumers. The supplied
            // reference cannot impersonate the actual uploaded bank-statement image.
            var normalized = input with { StatementReference = "MANUAL_IMAGE/" + evidence.Sha256 };
            return await RegisterCoreAsync(normalized, key, evidence, t);
        }
        finally { CryptographicOperations.ZeroMemory(evidence.Bytes); }
    }
    public Task<TransferView> RegisterAsync(PaymentTransferInput input, Guid key, CancellationToken t) =>
        RegisterCoreAsync(input, key, null, t);

    private async Task<TransferView> RegisterCoreAsync(PaymentTransferInput input, Guid key, PrivateImageContent? evidence, CancellationToken t)
    {
        Owner(); Validate(input);
        var x = input with
        {
            ProviderIdentity = input.ProviderIdentity.Trim().ToUpperInvariant(),
            BankReference = input.BankReference.Trim(),
            TransferDescription = input.TransferDescription?.Trim() ?? "",
            StatementReference = input.StatementReference.Trim(),
            VerificationReason = input.VerificationReason.Trim(),
            OccurredAt = PaymentRules.Timestamp(input.OccurredAt)
        };
        if (!x.HumanVerified || !PaymentRules.ValidMoney(x.Amount) || x.Currency != "VND" || x.OccurredAt == default || x.OccurredAt > Now ||
            !PaymentRules.ValidReference(x.BankReference) || !Regex.IsMatch(x.ProviderIdentity, "^[A-Z0-9][A-Z0-9:-]{0,79}$") ||
            x.StatementReference.Length == 0 || x.VerificationReason.Length == 0 || x.ProposedInvoiceId == Guid.Empty || x.ProposedDepositContractId == Guid.Empty ||
            x.ProposedInvoiceId.HasValue && x.ProposedDepositContractId.HasValue || x.IsDevelopmentDemo && mode?.AllowDevelopmentDemo != true)
            throw new PaymentException(400, "invalid_verified_bank_transfer");
        if (evidence is null && x.StatementReference.StartsWith("MANUAL_IMAGE/", StringComparison.OrdinalIgnoreCase))
            throw new PaymentException(400, "bank_statement_image_required");
        x = x with { Amount = decimal.Truncate(x.Amount) };
        if (x.ProviderIdentity is "SEPAY:TEST" or "SEPAY:LIVE") throw new PaymentException(400, "provider_identity_reserved");
        var normalized = PaymentRules.NormalizeReference(x.BankReference);
        var identity = new
        {
            x.ProviderIdentity,
            Reference = normalized,
            Amount = x.Amount.ToString("0", CultureInfo.InvariantCulture),
            x.Currency,
            x.OccurredAt,
            Description = x.TransferDescription.ToUpperInvariant(),
            x.StatementReference,
            x.VerificationReason,
            x.ProposedInvoiceId,
            x.ProposedDepositContractId,
            x.IsDevelopmentDemo,
            StatementEvidenceSha256 = evidence?.Sha256
        };
        string? uploadedKey = null;
        Guid? createdTransferId = null;
        var linked = false;
        try
        {
            if (evidence is not null)
            {
                // MinIO work happens BEFORE the global payment-ledger advisory lock.
                // Unique attempt keys prevent another concurrent retry from losing its proof
                // if this attempt fails and compensates the remote upload.
                uploadedKey = PrivateImageKeys.Entity("payment-statements", Actor, Guid.NewGuid());
                try { await PrivateImageEvidence.PutVerifiedAsync(storage!, uploadedKey, evidence, t); }
                catch (PrivateImageIntegrityException) { throw new PaymentException(409, "bank_statement_image_integrity_failed"); }
            }
            // Only this DB transaction serializes bank identities and changes the ledger.
            var result = await repository.TransactionAsync<TransferView>(null, x.ProposedInvoiceId, async () =>
        {
            if (await Replay(key, "register", identity, t) is { } prior)
            {
                var recorded = await repository.TransferAsync(prior, t) ?? throw new PaymentException(409, "bank_statement_image_conflict");
                if (evidence is not null && recorded.StatementEvidenceSha256 != evidence.Sha256)
                    throw new PaymentException(409, "bank_statement_image_conflict");
                return await TransferAsync(prior, t);
            }
            if (await repository.ProviderReferenceReceivedAsync(normalized, t)) throw new PaymentException(409, "provider_transaction_requires_existing_receipt");
            var existing = await repository.TransferReferenceAsync(x.ProviderIdentity, normalized, t);
            if (existing is not null)
            {
                if (existing.Amount != x.Amount || existing.OccurredAt != x.OccurredAt || existing.TransferDescription.ToUpperInvariant() != x.TransferDescription.ToUpperInvariant() ||
                    existing.ProposedInvoiceId != x.ProposedInvoiceId || existing.ProposedDepositContractId != x.ProposedDepositContractId ||
                    evidence is not null && (existing.StatementEvidenceSha256 != evidence.Sha256 || existing.StatementEvidenceContentType != evidence.ContentType ||
                        existing.StatementEvidenceLength != evidence.Bytes.Length || existing.ReceiptVerifiedByUserId != Actor))
                    throw new PaymentException(409, "bank_transaction_identity_conflict");
                await RememberAsync(key, "register", identity, existing.Id, t); return await TransferAsync(existing.Id, t);
            }
            if (x.ProposedInvoiceId is { } invoiceId && (await Invoice(invoiceId, t)).Status != InvoiceStatus.Final)
                throw new PaymentException(409, "final_invoice_required");
            if (x.ProposedDepositContractId is { } depositId)
            {
                var target = await repository.HoldingAsync(depositId, t) ?? throw new PaymentException(404, "contract_not_found");
                if (target.Kind is not (BHome.Domain.TenantContracts.ContractKind.Main or BHome.Domain.TenantContracts.ContractKind.Holding))
                    throw new PaymentException(400, "deposit_contract_required");
            }
            var transfer = new Payment
            {
                ProviderIdentity = x.ProviderIdentity,
                BankReference = x.BankReference,
                NormalizedReference = normalized,
                Amount = x.Amount,
                Currency = x.Currency,
                OccurredAt = x.OccurredAt,
                TransferDescription = x.TransferDescription,
                StatementReference = x.StatementReference,
                VerificationReason = x.VerificationReason,
                VerifiedByUserId = Actor,
                VerifiedAt = Now,
                ProposedInvoiceId = x.ProposedInvoiceId,
                ProposedDepositContractId = x.ProposedDepositContractId,
                IsDevelopmentDemo = x.IsDevelopmentDemo
            };
            if (evidence is not null)
            {
                transfer.StatementEvidenceObjectKey = uploadedKey;
                transfer.StatementEvidenceSha256 = evidence.Sha256;
                transfer.StatementEvidenceContentType = evidence.ContentType;
                transfer.StatementEvidenceLength = evidence.Bytes.Length;
            }
            createdTransferId = transfer.Id;
            await repository.AddAsync(transfer, t);
            var review = new PaymentReconciliation
            {
                TransferId = transfer.Id,
                InvoiceId = x.ProposedInvoiceId,
                DepositContractId = x.ProposedDepositContractId,
                Decision = "PendingReview",
                Reason = x.ProposedInvoiceId is null && x.ProposedDepositContractId is null ? "unmatched_bank_transfer" : "owner_allocation_confirmation_required",
                ActorId = Actor,
                OccurredAt = Now
            };
            await repository.AddAsync(review, t); await RememberAsync(key, "register", identity, transfer.Id, t);
            await repository.AuditAsync(Actor, "BankTransferManuallyVerified", transfer.Id, Now, t);
            return View(transfer, null, review);
        }, t);
            linked = createdTransferId == result.Id;
            return result;
        }
        finally
        {
            // Compensate failed/replayed attempts; only the successfully committed new
            // receipt owns its staged object. Another attempt always uses a different key.
            if (!linked && uploadedKey is not null && storage is not null)
            {
                try { await storage.DeleteAsync(uploadedKey, CancellationToken.None); }
                catch { /* A failed cleanup must never create a fraudulent payment. */ }
            }
        }
    }

    public async Task<string> CopyStatementEvidenceAsync(Guid transferId, Stream output, CancellationToken t)
    {
        Owner();
        var transfer = await repository.TransferAsync(transferId, t) ?? throw new PaymentException(404, "bank_statement_image_not_found");
        // Restrict the private screenshot to the Owner who verified this manual receipt.
        if (transfer.VerificationSource != "OwnerBankStatement" || transfer.ReceiptVerifiedByUserId != Actor ||
            string.IsNullOrWhiteSpace(transfer.StatementEvidenceObjectKey) ||
            string.IsNullOrWhiteSpace(transfer.StatementEvidenceSha256) ||
            transfer.StatementEvidenceContentType is not ("image/png" or "image/jpeg") ||
            transfer.StatementEvidenceLength is null)
            throw new PaymentException(404, "bank_statement_image_not_found");
        if (storage is null) throw new PaymentException(503, "bank_statement_storage_unavailable");
        try
        {
            await PrivateImageEvidence.CopyVerifiedAsync(storage, transfer.StatementEvidenceObjectKey,
            transfer.StatementEvidenceLength.Value, transfer.StatementEvidenceSha256, output, t);
        }
        catch (PrivateImageIntegrityException) { throw new PaymentException(409, "bank_statement_image_integrity_failed"); }
        return transfer.StatementEvidenceContentType;
    }
    public async Task<PaymentReviewResult> AllocateAsync(Guid transferId, PaymentMatchInput x, Guid key, CancellationToken t)
    {
        Owner(); Validate(x);
        if (!x.HumanVerified || x.InvoiceId == Guid.Empty || x.PaidByUserId == Guid.Empty) throw new PaymentException(400, "allocation_confirmation_required");
        return await repository.TransactionAsync(transferId, x.InvoiceId, async () =>
        {
            if (await Replay(key, "allocate", new { transferId, x }, t) is not null)
                return await Outcome(transferId, t);
            var transfer = await repository.TransferAsync(transferId, t) ?? throw new PaymentException(404, "bank_transfer_not_found");
            if (transfer.StatementReference.StartsWith("MANUAL_IMAGE/", StringComparison.OrdinalIgnoreCase) &&
                (transfer.StatementEvidenceSha256 is null || transfer.StatementEvidenceObjectKey is null))
                throw new PaymentException(409, "bank_statement_image_missing");
            if (x.PaidByUserId is not null && await repository.ExternalPayerRecordedAsync(transferId, t)) throw new PaymentException(409, "receipt_payer_already_external");
            if (transfer.IsDevelopmentDemo && mode?.AllowDevelopmentDemo != true && transfer.VerificationSource != "SePayTest")
                throw new PaymentException(409, "development_payment_unavailable");
            var allocated = await repository.AllocationAsync(transferId, t);
            if (allocated is not null)
            {
                if (allocated.InvoiceId != x.InvoiceId || allocated.PaidByUserId != x.PaidByUserId) throw new PaymentException(409, "bank_transaction_already_allocated");
                await RememberAsync(key, "allocate", new { transferId, x }, allocated.Id, t); return await Outcome(transferId, t);
            }
            var invoice = await Invoice(x.InvoiceId, t);
            if (invoice.Status != InvoiceStatus.Final) throw new PaymentException(409, "final_invoice_required");
            var latest = await repository.LatestReviewAsync(transferId, t);
            if (latest?.Decision is "ExcessRefundPending" or "ExcessRefundCompleted") throw new PaymentException(409, "receipt_excess_already_confirmed");
            if (latest?.Decision == "Rejected") throw new PaymentException(409, "bank_transfer_rejected");
            if (x.PaidByUserId is { } payer && !await repository.EligiblePayerAsync(invoice.Id, payer, t))
                throw new PaymentException(400, "payer_not_invoice_viewer");
            var financial = await repository.FinancialsAsync(invoice.Id, t);
            var outstanding = financial.OutstandingAmount;
            var expected = codes is not null && await codes.MatchesAsync("Invoice", invoice.Id, transfer.TransferDescription, t)
                ? transfer.TransferDescription.Trim() : PaymentRules.InvoiceReference(invoice.Id);
            var reason = PaymentRules.ReviewReason(transfer.Amount, outstanding, transfer.TransferDescription,
                expected, await repository.ReferenceClaimedAsync(transfer.NormalizedReference, t), repository.AmountMismatchSupported);
            var review = new PaymentReconciliation
            {
                TransferId = transfer.Id,
                InvoiceId = invoice.Id,
                ActorId = Actor,
                OccurredAt = Now,
                Decision = reason is null ? "Allocated" : "PendingReview",
                Reason = reason ?? (transfer.Amount < outstanding ? "verified_partial_payment" : transfer.Amount > outstanding ? "verified_excess_payment_pending_review" : "verified_full_payment")
            };
            await repository.AddAsync(review, t);
            if (reason is null)
            {
                var allocation = new PaymentAllocation
                {
                    TransferId = transfer.Id,
                    InvoiceId = invoice.Id,
                    Amount = Math.Min(transfer.Amount, outstanding),
                    PaidByUserId = x.PaidByUserId,
                    VerifiedByUserId = Actor,
                    AllocatedAt = Now
                };
                await repository.AddAsync(allocation, t);
                await repository.AddAsync(new PaymentConfirmedEvent { AllocationId = allocation.Id, InvoiceId = invoice.Id, OccurredAt = Now, PaidAmount = financial.AllocatedPayments + allocation.Amount, OutstandingAmount = Math.Max(0, outstanding - allocation.Amount) }, t);
                await repository.AuditAsync(Actor, "InvoicePaymentAllocated", allocation.Id, Now, t);
                await RememberAsync(key, "allocate", new { transferId, x }, allocation.Id, t);
            }
            else await RememberAsync(key, "allocate", new { transferId, x }, review.Id, t);
            return new PaymentReviewResult(review.Decision, review.Reason, transferId, invoice.Id);
        }, t);
    }
    private async Task<PaymentReviewResult> Outcome(Guid transferId, CancellationToken t)
    {
        var allocation = await repository.AllocationAsync(transferId, t);
        var review = await repository.LatestReviewAsync(transferId, t);
        if (allocation is not null) return new("Allocated", review?.Reason ?? "verified_full_payment", transferId, allocation.InvoiceId, allocation.TargetDepositContractId);
        if (review is null) throw new PaymentException(404, "bank_transfer_not_found");
        return new(review.Decision, review.Reason, transferId, review.InvoiceId, review.DepositContractId);
    }
    public async Task<TransferView> TransferAsync(Guid id, CancellationToken t)
    {
        Owner(); var transfer = await repository.TransferAsync(id, t) ?? throw new PaymentException(404, "bank_transfer_not_found");
        return View(transfer, await repository.AllocationAsync(id, t), await repository.LatestReviewAsync(id, t),
            await repository.ReceiptAllocationsAsync(id, t));
    }
    private static void Query(PaymentQuery q, bool transferStatuses = false)
    {
        var validStatus = transferStatuses
            ? q.PaymentStatus is null or "PendingReview" or "Allocated" or "Rejected" or "ExcessRefundPending" or "ExcessRefundCompleted"
            : q.PaymentStatus is null or "Paid" or "Unpaid";
        if (q.Page < 1 || q.PageSize is < 1 or > 100 || q.Page > int.MaxValue / q.PageSize ||
            q.LocationId == Guid.Empty || q.RoomId == Guid.Empty || q.DepositContractId == Guid.Empty || q.SettlementContractId == Guid.Empty || q.BillingPeriod is { Day: not 1 } || !validStatus ||
            q.InvoiceIds is { Length: > 100 } || q.InvoiceIds?.Contains(Guid.Empty) == true) throw new PaymentException(400, "invalid_payment_query");
    }
    public Task<PagedResult<TransferView>> TransfersAsync(PaymentQuery query, CancellationToken t)
    { Owner(); Query(query, true); return repository.TransfersAsync(query, t); }
    public async Task<PagedResult<ReconciliationView>> ReviewsAsync(Guid transferId, int page, int pageSize, CancellationToken t)
    {
        Owner(); Query(new() { Page = page, PageSize = pageSize });
        _ = await repository.TransferAsync(transferId, t) ?? throw new PaymentException(404, "bank_transfer_not_found");
        return await repository.ReviewsAsync(transferId, page, pageSize, t);
    }
    public Task<PaymentReviewResult> RejectAsync(Guid transferId, PaymentRejectInput x, Guid key, CancellationToken t)
    {
        Owner(); Validate(x); var reason = x.Reason.Trim();
        return repository.TransactionAsync<PaymentReviewResult>(transferId, null, async () =>
        {
            if (await Replay(key, "reject", new { transferId, reason }, t) is not null) return await Outcome(transferId, t);
            _ = await repository.TransferAsync(transferId, t) ?? throw new PaymentException(404, "bank_transfer_not_found");
            if (await repository.AllocationAsync(transferId, t) is not null) throw new PaymentException(409, "allocated_payment_cannot_be_rejected");
            var latest = await repository.LatestReviewAsync(transferId, t);
            if (latest?.Decision is "ExcessRefundPending" or "ExcessRefundCompleted") throw new PaymentException(409, "receipt_excess_already_confirmed");
            if (latest?.Decision == "Rejected" && latest.Reason != reason) throw new PaymentException(409, "bank_transfer_rejected");
            if (latest?.Decision != "Rejected")
            {
                await repository.AddAsync(new PaymentReconciliation { TransferId = transferId, InvoiceId = latest?.InvoiceId, Decision = "Rejected", Reason = reason, ActorId = Actor, OccurredAt = Now }, t);
                await repository.AuditAsync(Actor, "BankTransferAllocationRejected", transferId, Now, t);
            }
            await RememberAsync(key, "reject", new { transferId, reason }, transferId, t);
            return new("Rejected", reason, transferId, latest?.InvoiceId);
        }, t);
    }
    private static TransferView View(Payment transfer, PaymentAllocation? allocation, PaymentReconciliation? review,
        ReceiptAllocationSummary? receipt = null) =>
        new(transfer.Id, transfer.ProviderIdentity, transfer.BankReference, transfer.Amount, transfer.Currency, transfer.OccurredAt,
            transfer.TransferDescription, transfer.StatementReference, transfer.VerificationReason, transfer.ReceiptVerifiedByUserId, transfer.ReceiptVerifiedAt,
            transfer.ProposedInvoiceId, allocation is not null ? "Allocated" : review?.Decision ?? "PendingReview",
            review?.Reason ?? (allocation is not null ? "verified_full_payment" : "owner_allocation_confirmation_required"), receipt?.InvoiceId ?? allocation?.InvoiceId, transfer.IsDevelopmentDemo,
            receipt?.Amount ?? allocation?.Amount ?? 0, transfer.Amount - (receipt?.Amount ?? allocation?.Amount ?? 0), receipt?.DepositContractId ?? allocation?.TargetDepositContractId,
            receipt?.SettlementContractId ?? allocation?.TargetSettlementContractId, receipt?.SettlementReceivableId ?? allocation?.SettlementReceivableId,
            transfer.StatementEvidenceSha256 is not null && transfer.StatementEvidenceContentType is not null && transfer.StatementEvidenceLength is { } length
                ? new(transfer.StatementEvidenceContentType, length, transfer.StatementEvidenceSha256) : null);
    public async Task<InvoicePaymentView> InvoicePaymentAsync(Guid id, CancellationToken t)
    {
        var invoice = await Invoice(id, t);
        var scope = Scope;
        var history = await repository.HistoryAsync(id, t);
        var financial = await repository.FinancialsAsync(id, t);
        var paid = financial.AllocatedPayments;
        var outstanding = financial.OutstandingAmount;
        var payers = scope.Owner ? await repository.PayersAsync(id, t) : [];
        return new(id, invoice.Status != InvoiceStatus.Final ? "NotIssued" : outstanding <= 0 ? "Paid" : "Unpaid",
            financial.EffectivePayableAmount, paid, outstanding, invoice.DueDate, invoice.Status == InvoiceStatus.Final ? PaymentRules.OverdueDays(invoice.DueDate, Today, outstanding) : 0,
            (codes is null ? null : await codes.GetAsync("Invoice", invoice.Id, t)) ?? PaymentRules.InvoiceReference(invoice.Id), financial.PotentialExcessAmount > 0 || await repository.PendingReviewAsync(id, t),
            history.Select(entry => new PaymentHistoryView(entry.Allocation.Id, entry.Allocation.Amount, entry.Transfer.OccurredAt,
                entry.ExternalPayerVerified ? "Người trả bên ngoài (đã xác minh)" : entry.Allocation.PaidByUserId == Actor ? "Bạn" : entry.Allocation.PaidByUserId is not null ?
                    scope.Owner ? payers.FirstOrDefault(p => p.UserId == entry.Allocation.PaidByUserId)?.DisplayLabel ?? "Khách thuê đã liên kết" : "Khách thuê khác trong hóa đơn" : "Chưa xác định người trả",
                scope.Owner ? entry.Allocation.PaidByUserId : null, entry.Transfer.VerificationSource, entry.Allocation.AllocatedAt)).ToArray(),
            financial.OriginalIssuedAmount, financial.ApprovedAdjustmentTotal, financial.PotentialExcessAmount, financial.FinancialVersion, financial.ReviewStatus, codes is null ? null : await codes.PersistedModeAsync("Invoice", invoice.Id, t), financial.PrepaidRentApplied);
    }
    public async Task<IReadOnlyList<PayerChoice>> PayersAsync(Guid id, CancellationToken t)
    { Owner(); _ = await Invoice(id, t); return await repository.PayersAsync(id, t); }
    public Task<PagedResult<DebtInvoiceView>> DebtAsync(PaymentQuery query, CancellationToken t)
    {
        var scope = Scope; Query(query);
        if (!scope.Owner && !scope.Tenant && !scope.Staff) throw new PaymentException(403, "payment_view_forbidden");
        return repository.DebtAsync(scope, query, t);
    }
    public Task<DebtSummary> DebtSummaryAsync(PaymentQuery query, CancellationToken t)
    {
        Owner(); Query(query); query.OutstandingOnly = true;
        return repository.DebtSummaryAsync(Scope, query, t);
    }
    public Task<PagedResult<PaymentHistoryEntry>> PaymentHistoryAsync(PaymentQuery query, CancellationToken t)
    {
        var scope = Scope; Query(query);
        if (!scope.Owner && !scope.Tenant) throw new PaymentException(403, "payment_history_forbidden");
        return repository.PaymentHistoryAsync(scope, query, t);
    }
}
