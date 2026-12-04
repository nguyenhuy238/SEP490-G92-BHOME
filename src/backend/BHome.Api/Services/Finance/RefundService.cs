using System.Security.Cryptography;
using BHome.Application.Common;
using System.Text.Json.Serialization;
using System.ComponentModel.DataAnnotations.Schema;
using BHome.Application.Contracts;
using BHome.Application.IdentityAccess;
using BHome.Application.Storage;
using BHome.Domain.IdentityAccess;
using BHome.Application.PaymentsDebt;

namespace BHome.Application.Finance;

public sealed record RefundInput(Guid? BeneficiaryResidentId,
    [property: JsonNumberHandling(JsonNumberHandling.AllowReadingFromString | JsonNumberHandling.WriteAsString)] decimal Amount,
    string Reason, bool HumanConfirmed,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] Guid? ExternalPayerAttestationId = null);
public sealed record RefundDecision(int ExpectedVersion, bool Approve, string Reason, bool HumanConfirmed);
public sealed record DepositRefundInput(RefundInput Refund, string ExpectedFinancialReference,
    bool BeneficiaryVerified, bool NoDeductionsConfirmed, Guid? ExpectedDeductionPlanId = null, bool DeductionsConfirmed = false);
public sealed record RefundExecution(int ExpectedVersion, DateTimeOffset ExecutedAt, string ExternalReference, string Reason, bool HumanConfirmed);
public sealed record RefundPerson(Guid Id, string Label);
public sealed record MoveOutRefundPetitionBinding(Guid Id, Guid ProposalId, int Version, Guid BeneficiaryResidentId,
    string RecipientBankName, string RecipientAccountNumber, string RecipientAccountHolder,
    [property: JsonNumberHandling(JsonNumberHandling.AllowReadingFromString | JsonNumberHandling.WriteAsString)] decimal Amount);
public sealed record RefundExternalBeneficiary(Guid AttestationId, string Label);
public sealed record RefundEvent(string Action, Guid Actor, DateTimeOffset At, string Reason, int Version,
    Guid Key, string Fingerprint);
public sealed record RefundUpload(Guid Key, string Fingerprint, string ObjectKey, string ContentType, long Length,
    string Sha256, DateTimeOffset ExecutedAt, string ExternalReference, string Reason);
public sealed class RefundRecord
{
    public Guid Id { get; set; }
    public Guid? SourcePaymentId { get; set; }
    public Guid? SourceDepositContractId { get; set; }
    public Guid? BeneficiaryResidentId { get; set; }
    public string BeneficiaryKind { get; set; } = "RESIDENT";
    public Guid? ExternalPayerAttestationId { get; set; }
    public string BeneficiaryLabel { get; set; } = "";
    public decimal Amount { get; set; }
    public Guid RequestedBy { get; set; }
    public DateTimeOffset RequestedAt { get; set; }
    public string Reason { get; set; } = "";
    public string Status { get; set; } = "REQUESTED";
    public int Version { get; set; } = 1;
    public Guid OperationKey { get; set; }
    public Guid? DecidedBy { get; set; }
    public DateTimeOffset? DecidedAt { get; set; }
    public string? DecisionReason { get; set; }
    public DateTimeOffset? ExecutedAt { get; set; }
    public string? ExternalReference { get; set; }
    public string? EvidenceKey { get; set; }
    public string HistoryJson { get; set; } = "[]";
    public bool IsDevelopmentDemo { get; set; }
    [NotMapped] public RefundState State { get; set; } = new();
}
public sealed class RefundState
{
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public string? BeneficiaryBasis { get; set; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public Guid? ExternalPayerAttestationId { get; set; }
    public Guid? ReceiptExcessDispositionId { get; set; }
    public string Classification { get; set; } = "ExcessReceiptRefundV1";
    public List<RefundEvent> Events { get; set; } = [];
    public RefundUpload? Upload { get; set; }
    public Guid? SettlementContractId { get; set; }
    public string? SourceReference { get; set; }
    public bool BeneficiaryVerified { get; set; }
    public bool NoDeductionsConfirmed { get; set; }
    public bool DeductionsConfirmed { get; set; }
    public Guid? DeductionPlanId { get; set; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public MoveOutRefundPetitionBinding? MoveOutPetition { get; set; }
    public bool IsDevelopmentDemo { get; set; }
}
public sealed record RefundView(Guid Id, Guid? SourcePaymentId, Guid? BeneficiaryResidentId, string BeneficiaryLabel,
    [property: JsonNumberHandling(JsonNumberHandling.AllowReadingFromString | JsonNumberHandling.WriteAsString)] decimal Amount, string Reason, string Status,
    int Version, DateTimeOffset RequestedAt, string? DecisionReason, DateTimeOffset? DecidedAt,
    DateTimeOffset? ExecutedAt, string? ExternalReference, bool IsDevelopmentDemo,
    IReadOnlyList<RefundEvent> History, RefundUploadView? ExecutionIntent, Guid? SourceDepositContractId = null,
    string BeneficiaryKind = "RESIDENT", Guid? ExternalPayerAttestationId = null)
{
    [JsonIgnore] public Guid? VerifiedSettlementContractId { get; init; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public MoveOutRefundPetitionBinding? MoveOutPetition { get; init; }
}
public sealed record RefundUploadView(Guid Key, string ContentType, long Length, string Sha256,
    DateTimeOffset ExecutedAt, string ExternalReference, string Reason);
public sealed record RefundSource(Guid? SourcePaymentId,
    [property: JsonNumberHandling(JsonNumberHandling.AllowReadingFromString | JsonNumberHandling.WriteAsString)] decimal ExcessAmount,
    [property: JsonNumberHandling(JsonNumberHandling.AllowReadingFromString | JsonNumberHandling.WriteAsString)] decimal RefundedAmount,
    [property: JsonNumberHandling(JsonNumberHandling.AllowReadingFromString | JsonNumberHandling.WriteAsString)] decimal ReservedAmount,
    [property: JsonNumberHandling(JsonNumberHandling.AllowReadingFromString | JsonNumberHandling.WriteAsString)] decimal? AvailableAmount,
    bool IsDevelopmentDemo, IReadOnlyList<RefundPerson> Beneficiaries, IReadOnlyList<RefundView> Requests,
    Guid? SourceDepositContractId = null, string? FinancialReference = null, IReadOnlyList<string>? Blockers = null,
    [property: JsonNumberHandling(JsonNumberHandling.AllowReadingFromString | JsonNumberHandling.WriteAsString)] decimal? VerifiedDepositAmount = null,
    DepositDeductionPlan? DepositDeductions = null,
    [property: JsonNumberHandling(JsonNumberHandling.AllowReadingFromString | JsonNumberHandling.WriteAsString)] decimal ApprovedDepositOffsets = 0,
    RefundExternalBeneficiary? ExternalBeneficiary = null,
    [property: JsonNumberHandling(JsonNumberHandling.AllowReadingFromString | JsonNumberHandling.WriteAsString)] decimal MaintenanceDeductions = 0,
    [property: JsonNumberHandling(JsonNumberHandling.AllowReadingFromString | JsonNumberHandling.WriteAsString)] decimal? EligibleReceiptRefundAmount = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] MoveOutRefundPetitionBinding? MoveOutPetition = null);
public sealed record RefundSourceData(decimal Excess, bool IsDevelopmentDemo, IReadOnlyList<RefundPerson> Beneficiaries,
    IReadOnlyList<RefundRecord> Requests, Guid? DepositContractId = null, string? FinancialReference = null,
    IReadOnlyList<string>? Blockers = null, decimal? AvailableDeposit = null, decimal? VerifiedDeposit = null,
    DepositDeductionPlan? DepositDeductions = null, decimal ApprovedDepositOffsets = 0, string? DepositClassification = null,
    Guid? ReceiptExcessDispositionId = null, RefundExternalBeneficiary? ExternalBeneficiary = null, decimal MaintenanceDeductions = 0,
    MoveOutRefundPetitionBinding? MoveOutPetition = null, Guid? AdvanceRentSettlementContractId = null);
public interface IRefundRepository
{
    Task<BHome.Application.PropertyManagement.PagedResult<TenantRefundView>> TenantListAsync(Guid tenant, int page, int pageSize, CancellationToken t);
    Task<T> TransactionAsync<T>(Func<Task<T>> work, CancellationToken t);
    Task<RefundSourceData> SourceAsync(Guid id, CancellationToken t);
    Task<RefundSourceData> DepositSourceAsync(Guid contractId, CancellationToken t);
    Task<RefundRecord> GetAsync(Guid id, CancellationToken t);
    Task<RefundRecord?> OperationAsync(Guid key, CancellationToken t);
    Task<bool> ReferenceUsedAsync(string reference, Guid exceptId, CancellationToken t);
    Task SaveAsync(RefundRecord record, bool create, Guid actor, string action, DateTimeOffset now, CancellationToken t);
}
public sealed class RefundService(IRefundRepository repository, IObjectStorage storage, IContractImageValidator images,
    ICurrentUser user, TimeProvider clock, PaymentRuntimeMode? mode = null)
{
    public Task<BHome.Application.PropertyManagement.PagedResult<TenantRefundView>> TenantListAsync(int page, int pageSize, CancellationToken token)
    {
        if (user.UserId is not { } actor || actor == Guid.Empty) throw new FinanceException(401, "authentication_required");
        if (!user.IsInRole(Roles.Tenant)) throw new FinanceException(403, "refund_tenant_required");
        if (page < 1 || pageSize is < 1 or > 100 || (long)(page - 1) * pageSize > int.MaxValue)
            throw new FinanceException(400, "invalid_refund_page");
        return repository.TenantListAsync(actor, page, pageSize, token);
    }
    private Guid Owner()
    {
        if (user.UserId is not { } actor || actor == Guid.Empty) throw new FinanceException(401, "authentication_required");
        if (!user.IsInRole(Roles.Owner)) throw new FinanceException(403, "finance_owner_required");
        return actor;
    }
    private DateTimeOffset Now => clock.GetUtcNow();
    private void ValidateMode(bool demo) { if (demo && mode?.AllowDevelopmentDemo != true && mode?.AllowSandboxReceivingAccounts != true) throw new FinanceException(409, "development_payment_unavailable"); }
    private static string Reason(string value) => string.IsNullOrWhiteSpace(value) || value.Length > 2000
        ? throw new FinanceException(400, "invalid_refund_reason") : value.Trim();
    private static void Key(Guid key) { if (key == Guid.Empty) throw new FinanceException(400, "idempotency_key_required"); }
    private static string Hash(object value) => CommandFingerprint.ForInput(value);
    private static RefundView View(RefundRecord row) => new(row.Id, row.SourcePaymentId, row.BeneficiaryResidentId,
        row.BeneficiaryLabel, row.Amount, row.Reason, row.Status, row.Version, row.RequestedAt, row.DecisionReason,
        row.DecidedAt, row.ExecutedAt, row.ExternalReference, row.IsDevelopmentDemo, row.State.Events,
        row.State.Upload is { } u && row.Status != "COMPLETED" ? new(u.Key, u.ContentType, u.Length, u.Sha256, u.ExecutedAt, u.ExternalReference, u.Reason) : null, row.SourceDepositContractId,
        row.BeneficiaryKind, row.ExternalPayerAttestationId)
    {
        VerifiedSettlementContractId = row.Status == "COMPLETED" && row.State.Classification is "SecurityDepositRefundV1" or "ExcessReceiptRefundV1" ? row.State.SettlementContractId : null,
        MoveOutPetition = row.State.MoveOutPetition
    };
    private static decimal Reserved(RefundSourceData source) => source.Requests.Where(r => r.Status is "REQUESTED" or "APPROVED" or "COMPLETED").Sum(r => r.Amount);
    public async Task<RefundSource> SourceAsync(Guid id, CancellationToken t)
        => await ReadSourceAsync(id, false, t);
    public async Task<RefundSource> DepositSourceAsync(Guid contractId, CancellationToken t)
        => await ReadSourceAsync(contractId, true, t);
    private async Task<RefundSource> ReadSourceAsync(Guid id, bool deposit, CancellationToken t)
    {
        _ = Owner();
        return await repository.TransactionAsync(async () =>
        {
            var source = deposit ? await repository.DepositSourceAsync(id, t) : await repository.SourceAsync(id, t);
            var paid = source.Requests.Where(r => r.Status == "COMPLETED").Sum(r => r.Amount);
            var held = Reserved(source) - paid;
            var available = Math.Max(0, source.Excess - paid - held);
            var eligible = !deposit && (!source.IsDevelopmentDemo || mode?.AllowDevelopmentDemo == true || mode?.AllowSandboxReceivingAccounts == true) &&
                !(source.Blockers?.Count > 0) && source.Requests.Count < 100 &&
                (source.Beneficiaries.Count > 0 || source.ExternalBeneficiary is not null);
            return new RefundSource(deposit ? null : id, deposit ? 0 : source.Excess, paid, held,
                deposit ? source.AvailableDeposit : available,
                source.IsDevelopmentDemo, source.Beneficiaries, source.Requests.Select(View).ToArray(),
                source.DepositContractId, source.FinancialReference, source.Blockers,
                deposit ? source.VerifiedDeposit ?? source.Excess : null, source.DepositDeductions, source.ApprovedDepositOffsets, source.ExternalBeneficiary, source.MaintenanceDeductions,
                eligible ? available : null, source.MoveOutPetition);
        }, t);
    }
    public Task<RefundView> CreateAsync(Guid sourceId, RefundInput input, Guid key, CancellationToken t)
        => CreateCoreAsync(sourceId, input, key, null, t);
    public Task<RefundView> CreateDepositAsync(Guid contractId, DepositRefundInput input, Guid key, CancellationToken t)
    {
        _ = Owner();
        if (!input.BeneficiaryVerified || (!input.NoDeductionsConfirmed && !input.DeductionsConfirmed) || string.IsNullOrWhiteSpace(input.ExpectedFinancialReference))
            throw new FinanceException(400, "deposit_refund_confirmation_required");
        return CreateCoreAsync(contractId, input.Refund, key, input, t);
    }
    private Task<RefundView> CreateCoreAsync(Guid sourceId, RefundInput input, Guid key, DepositRefundInput? deposit, CancellationToken t)
    {
        var actor = Owner(); Key(key);
        var x = input with { Reason = Reason(input.Reason) };
        if (!x.HumanConfirmed || x.BeneficiaryResidentId == Guid.Empty || x.ExternalPayerAttestationId == Guid.Empty ||
            (x.BeneficiaryResidentId is null) == (x.ExternalPayerAttestationId is null) || deposit is not null && x.ExternalPayerAttestationId is not null || x.Amount <= 0 ||
            x.Amount >= 1_000_000_000_000_000_000m || decimal.Truncate(x.Amount) != x.Amount)
            throw new FinanceException(400, "invalid_refund_request");
        var fingerprint = deposit is null ? Hash(new { sourceId, input = x }) : Hash(new
        {
            sourceId,
            input = x,
            deposit.ExpectedFinancialReference,
            deposit.BeneficiaryVerified,
            deposit.NoDeductionsConfirmed
        });
        if (deposit?.ExpectedDeductionPlanId is not null || deposit?.DeductionsConfirmed == true)
            fingerprint = Hash(new
            {
                sourceId,
                input = x,
                deposit.ExpectedFinancialReference,
                deposit.BeneficiaryVerified,
                deposit.NoDeductionsConfirmed,
                deposit.ExpectedDeductionPlanId,
                deposit.DeductionsConfirmed
            });
        return repository.TransactionAsync(async () =>
        {
            if (await repository.OperationAsync(key, t) is { } previous)
            {
                ValidateMode(previous.IsDevelopmentDemo);
                if (previous.RequestedBy != actor || previous.State.Events.FirstOrDefault()?.Fingerprint != fingerprint)
                    throw new FinanceException(409, "refund_idempotency_conflict");
                return View(previous);
            }
            var source = deposit is null ? await repository.SourceAsync(sourceId, t) : await repository.DepositSourceAsync(sourceId, t);
            ValidateMode(source.IsDevelopmentDemo);
            if (source.Blockers?.Count > 0) throw new FinanceException(409, "deposit_refund_not_ready");
            if (deposit is not null && source.FinancialReference != deposit.ExpectedFinancialReference)
                throw new FinanceException(409, "refund_source_changed");
            if (deposit is not null && (source.DepositDeductions is { } plan
                ? deposit.ExpectedDeductionPlanId != plan.Id || !deposit.DeductionsConfirmed || deposit.NoDeductionsConfirmed
                : source.ApprovedDepositOffsets + source.MaintenanceDeductions > 0
                    ? !deposit.DeductionsConfirmed || deposit.NoDeductionsConfirmed || deposit.ExpectedDeductionPlanId is not null
                    : !deposit.NoDeductionsConfirmed || deposit.ExpectedDeductionPlanId is not null || deposit.DeductionsConfirmed))
                throw new FinanceException(409, "deposit_deduction_review_required");
            var person = source.Beneficiaries.SingleOrDefault(p => p.Id == x.BeneficiaryResidentId);
            var external = x.ExternalPayerAttestationId is { } externalId && source.ExternalBeneficiary?.AttestationId == externalId ? source.ExternalBeneficiary : null;
            if (person is null && external is null) throw new FinanceException(409, "refund_verified_payer_required");
            if (source.Requests.Count >= 100 || x.Amount > source.Excess - Reserved(source))
                throw new FinanceException(409, "refund_amount_unavailable");
            if (source.MoveOutPetition is { } petition && (x.Amount != petition.Amount || person?.Id != petition.BeneficiaryResidentId))
                throw new FinanceException(409, "move_out_refund_proposal_changed");
            var now = Now;
            var row = new RefundRecord
            {
                Id = Guid.NewGuid(),
                SourcePaymentId = deposit is null ? sourceId : null,
                SourceDepositContractId = source.DepositContractId,
                BeneficiaryResidentId = person?.Id,
                BeneficiaryLabel = person?.Label ?? external!.Label,
                BeneficiaryKind = external is null ? "RESIDENT" : "EXTERNAL",
                ExternalPayerAttestationId = external?.AttestationId,
                Amount = x.Amount,
                Reason = x.Reason,
                RequestedBy = actor,
                RequestedAt = now,
                OperationKey = key,
                IsDevelopmentDemo = source.IsDevelopmentDemo
            };
            row.State.ReceiptExcessDispositionId = source.ReceiptExcessDispositionId;
            row.State.ExternalPayerAttestationId = external?.AttestationId;
            if (deposit is null) row.State.SettlementContractId = source.AdvanceRentSettlementContractId;
            if (deposit is not null) row.State = new()
            {
                Classification = source.DepositClassification ?? "SecurityDepositRefundV1",
                SettlementContractId = sourceId,
                SourceReference = source.FinancialReference,
                BeneficiaryVerified = true,
                BeneficiaryBasis = (source.DepositClassification ?? "SecurityDepositRefundV1") == "SecurityDepositRefundV1"
                    ? "CONTRACT_AGREEMENT_OWNER_CONFIRMED" : null,
                NoDeductionsConfirmed = deposit.NoDeductionsConfirmed,
                DeductionsConfirmed = deposit.DeductionsConfirmed,
                DeductionPlanId = deposit.ExpectedDeductionPlanId,
                MoveOutPetition = source.MoveOutPetition,
                IsDevelopmentDemo = source.IsDevelopmentDemo
            };
            row.State.Events.Add(new("Requested", actor, now, x.Reason, row.Version, key, fingerprint));
            await repository.SaveAsync(row, true, actor, deposit is null ? "ExcessRefundRequested" : "DepositRefundRequested", now, t); return View(row);
        }, t);
    }
    public Task<RefundView> DecideAsync(Guid id, RefundDecision input, Guid key, CancellationToken t)
    {
        var actor = Owner(); Key(key); var x = input with { Reason = Reason(input.Reason) };
        if (!x.HumanConfirmed || x.ExpectedVersion < 1) throw new FinanceException(400, "invalid_refund_decision");
        var fingerprint = Hash(x);
        return repository.TransactionAsync(async () =>
        {
            var row = await repository.GetAsync(id, t);
            ValidateMode(row.IsDevelopmentDemo);
            if (Replay(row, actor, key, fingerprint)) return View(row);
            if (row.Status != "REQUESTED" || row.Version != x.ExpectedVersion) throw new FinanceException(409, "refund_changed");
            if (x.Approve) await ValidateSourceAsync(row, t);
            row.Status = x.Approve ? "APPROVED" : "REJECTED"; row.Version++;
            row.DecidedBy = actor; row.DecidedAt = Now; row.DecisionReason = x.Reason;
            row.State.Events.Add(new(row.Status, actor, row.DecidedAt.Value, x.Reason, row.Version, key, fingerprint));
            await repository.SaveAsync(row, false, actor, AuditPrefix(row) + row.Status, row.DecidedAt.Value, t); return View(row);
        }, t);
    }
    private static bool Replay(RefundRecord row, Guid actor, Guid key, string fingerprint)
    {
        if (row.State.Events.SingleOrDefault(e => e.Key == key) is not { } previous) return false;
        if (previous.Actor != actor || previous.Fingerprint != fingerprint) throw new FinanceException(409, "refund_idempotency_conflict");
        return true;
    }
    private async Task ValidateSourceAsync(RefundRecord row, CancellationToken t)
    {
        var source = row.SourcePaymentId is { } payment ? await repository.SourceAsync(payment, t) :
            await repository.DepositSourceAsync(row.State.SettlementContractId ?? throw new FinanceException(409, "refund_source_changed"), t);
        if (source.Blockers?.Count > 0 || source.DepositContractId != row.SourceDepositContractId ||
            (row.SourceDepositContractId is not null && source.FinancialReference != row.State.SourceReference) ||
            row.State.MoveOutPetition != source.MoveOutPetition ||
            (source.MoveOutPetition is { } petition && (row.Amount != petition.Amount || row.BeneficiaryResidentId != petition.BeneficiaryResidentId)) ||
            !(row.BeneficiaryKind == "RESIDENT" && row.ExternalPayerAttestationId is null && source.Beneficiaries.Any(p => p.Id == row.BeneficiaryResidentId) ||
              row.BeneficiaryKind == "EXTERNAL" && row.BeneficiaryResidentId is null && source.ExternalBeneficiary?.AttestationId == row.ExternalPayerAttestationId &&
              row.State.ExternalPayerAttestationId == row.ExternalPayerAttestationId) || Reserved(source) > source.Excess)
            throw new FinanceException(409, "refund_source_changed");
    }
    private static string AuditPrefix(RefundRecord row) => row.SourceDepositContractId is null ? "ExcessRefund" : "DepositRefund";
    public async Task<RefundView> ExecuteAsync(Guid id, RefundExecution input, Guid key, Stream image, CancellationToken t)
    {
        var actor = Owner(); Key(key);
        var x = input with
        {
            Reason = Reason(input.Reason),
            ExternalReference = input.ExternalReference?.Trim().ToUpperInvariant() ?? "",
            ExecutedAt = input.ExecutedAt.ToUniversalTime()
        };
        if (!x.HumanConfirmed || x.ExpectedVersion < 1 || x.ExecutedAt == default || x.ExecutedAt > Now ||
            x.ExternalReference.Length is < 1 or > 200 || x.ExternalReference.Any(c => !char.IsAsciiLetterOrDigit(c) && c is not ('-' or '_' or ':' or '.' or '/')))
            throw new FinanceException(400, "invalid_refund_execution");
        _ = await repository.GetAsync(id, t);
        PrivateImageContent validated;
        try { validated = await PrivateImageEvidence.ReadValidatedAsync(image, images, t); }
        catch (PrivateImageTooLargeException) { throw new FinanceException(413, "refund_evidence_too_large"); }
        var bytes = validated.Bytes;
        try
        {
            var type = validated.ContentType; var hash = validated.Sha256;
            var fingerprint = Hash(new { input = x, type, hash, length = bytes.Length });
            var row = await repository.TransactionAsync(async () =>
            {
                var current = await repository.GetAsync(id, t);
                ValidateMode(current.IsDevelopmentDemo);
                if (Replay(current, actor, key, fingerprint)) return current;
                if (current.Status != "APPROVED" || current.Version != x.ExpectedVersion || x.ExecutedAt < current.DecidedAt)
                    throw new FinanceException(409, "refund_changed");
                await ValidateSourceAsync(current, t);
                if (current.State.Upload is { } prior && (prior.Key != key || prior.Fingerprint != fingerprint))
                    throw new FinanceException(409, "refund_execution_intent_conflict");
                if (await repository.ReferenceUsedAsync(x.ExternalReference, id, t)) throw new FinanceException(409, "refund_reference_used");
                if (current.State.Upload is null)
                {
                    current.State.Upload = new(key, fingerprint, PrivateImageKeys.Entity("refunds", id, key), type, bytes.Length, hash,
                        x.ExecutedAt, x.ExternalReference, x.Reason);
                    await repository.SaveAsync(current, false, actor, AuditPrefix(current) + "ExecutionPending", Now, t);
                }
                return current;
            }, t);
            var intent = row.State.Upload ?? throw new FinanceException(409, "refund_evidence_missing");
            if (row.Status == "COMPLETED") { await CopyVerified(intent, Stream.Null, t); return View(row); }
            using var deadline = CancellationTokenSource.CreateLinkedTokenSource(t); deadline.CancelAfter(TimeSpan.FromSeconds(30));
            using var content = new MemoryStream(bytes, writable: false);
            await storage.PutAsync(intent.ObjectKey, content, bytes.Length, type, deadline.Token);
            await CopyVerified(intent, Stream.Null, deadline.Token);
            return await repository.TransactionAsync(async () =>
            {
                var current = await repository.GetAsync(id, t);
                if (Replay(current, actor, key, fingerprint)) return View(current);
                if (current.Status != "APPROVED" || current.Version != x.ExpectedVersion || current.State.Upload?.Fingerprint != fingerprint)
                    throw new FinanceException(409, "refund_changed");
                await ValidateSourceAsync(current, t);
                current.Status = "COMPLETED"; current.Version++; current.ExecutedAt = intent.ExecutedAt;
                current.ExternalReference = intent.ExternalReference; current.EvidenceKey = intent.ObjectKey;
                current.State.Events.Add(new("Completed", actor, Now, x.Reason, current.Version, key, fingerprint));
                await repository.SaveAsync(current, false, actor, AuditPrefix(current) + "Completed", Now, t); return View(current);
            }, t);
        }
        finally { CryptographicOperations.ZeroMemory(bytes); }
    }
    public async Task<string> CopyAsync(Guid id, Stream output, CancellationToken t)
    {
        _ = Owner(); var row = await repository.GetAsync(id, t);
        if (row.Status != "COMPLETED" || row.State.Upload is not { } intent || row.EvidenceKey != intent.ObjectKey)
            throw new FinanceException(404, "refund_evidence_not_found");
        await CopyVerified(intent, output, t); return intent.ContentType;
    }
    private async Task CopyVerified(RefundUpload file, Stream output, CancellationToken t)
    {
        try { await PrivateImageEvidence.CopyVerifiedAsync(storage, file.ObjectKey, file.Length, file.Sha256, output, t, StringComparison.Ordinal); }
        catch (PrivateImageIntegrityException) { throw new FinanceException(409, "refund_evidence_integrity_failed"); }
    }
}
