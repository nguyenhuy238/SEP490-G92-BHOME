using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Serialization;
using BHome.Application.IdentityAccess;
using BHome.Application.PaymentsDebt;
using BHome.Application.PaymentsDebt.SePay;
using BHome.Application.PropertyManagement;
using BHome.Domain.IdentityAccess;
using BHome.Domain.PaymentsDebt;

namespace BHome.Application.Contracts;

public sealed record DamageChargeInput(string ExpectedReference, Guid InspectionId, int InspectionVersion,
    Guid? AssetId, [property: JsonNumberHandling(JsonNumberHandling.AllowReadingFromString | JsonNumberHandling.WriteAsString)] decimal Amount,
    string Description, Guid[] EvidenceIds, bool HumanConfirmed, string? RoomCheckCode = null);
public sealed record DepositOffsetInput(string ExpectedReference, Guid? ReceivableId, Guid? InvoiceId,
    [property: JsonNumberHandling(JsonNumberHandling.AllowReadingFromString | JsonNumberHandling.WriteAsString)] decimal Amount, string Reason, bool HumanConfirmed);
public sealed record SettlementReceivable(Guid Id, Guid ContractId, Guid RoomId, string Kind, string SourceKey,
    Guid InspectionId, int InspectionVersion, Guid? AssetId,
    [property: JsonNumberHandling(JsonNumberHandling.AllowReadingFromString | JsonNumberHandling.WriteAsString)] decimal Amount, string Description,
    string CalculationPolicy, IReadOnlyList<DeductionEvidence> Evidence, Guid[] RecipientUserIds,
    Guid ApprovedByUserId, DateTimeOffset ApprovedAt, Guid OperationKey, string Fingerprint, bool IsDevelopmentDemo = false,
    SettlementUtilitySource? Utility = null, BHome.Application.Billing.FixedChargeSource? FixedCharge = null,
    string? RoomCheckCode = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? PaymentMode = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] SettlementReceivable[]? Lines = null)
{
    public IEnumerable<SettlementReceivable> ChargeLines() => Lines ?? [this];
    public SettlementReceivable TenantView() => this with
    {
        RecipientUserIds = [],
        OperationKey = Guid.Empty,
        Fingerprint = "",
        Lines = Lines?.Select(line => line.TenantView()).ToArray()
    };
}
[JsonNumberHandling(JsonNumberHandling.AllowReadingFromString | JsonNumberHandling.WriteAsString)]
public sealed record DepositOffsetApproval(Guid Id, Guid ContractId, Guid SourceDepositContractId,
    Guid? ReceivableId, Guid? InvoiceId, decimal Amount, string Reason, Guid ApprovedByUserId,
    DateTimeOffset ApprovedAt, Guid AllocationId, Guid OperationKey, string Fingerprint, string SourceReference, string SourceSnapshot, bool IsDevelopmentDemo = false);
[JsonNumberHandling(JsonNumberHandling.AllowReadingFromString | JsonNumberHandling.WriteAsString)]
public sealed record SettlementOffsetInvoice(Guid Id, DateOnly BillingPeriod, decimal Payable, decimal Allocated, decimal Outstanding);
[JsonNumberHandling(JsonNumberHandling.AllowReadingFromString | JsonNumberHandling.WriteAsString)]
public sealed record SettlementReceivableBalance(SettlementReceivable Charge, decimal Allocated, decimal Outstanding, string Status,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] decimal PrepaidRentApplied = 0);
[JsonNumberHandling(JsonNumberHandling.AllowReadingFromString | JsonNumberHandling.WriteAsString)]
public sealed record SettlementReceivablesView(Guid ContractId, Guid RoomId, string Reference,
    decimal AvailableDeposit, IReadOnlyList<SettlementReceivableBalance> Receivables,
    IReadOnlyList<DepositOffsetApproval> Offsets, string RoomNumber = "", IReadOnlyList<SettlementOffsetInvoice>? Invoices = null,
    IReadOnlyList<PayerChoice>? Payers = null,
    bool RoomCheckChargesSupported = false, bool NoAdditionalCharges = false);
public sealed record SettlementReceivablePage(IReadOnlyList<SettlementReceivablesView> Items, int Page, int PageSize, int Total);
public sealed record SettlementChargeContext(SettlementReceivablesView View, Guid DepositContractId,
    Guid InspectionId, int InspectionVersion, bool InspectionConfirmed, bool NoAdditionalCharges,
    Guid[] AssetIds, Guid[] EvidenceIds, Guid[] RecipientUserIds, bool HasLegacyDeductions, bool IsDevelopmentDemo = false,
    IReadOnlyDictionary<Guid, Guid[]>? IssueAssetEvidence = null,
    IReadOnlyDictionary<string, Guid[]>? IssueRoomCheckEvidence = null,
    bool HasStructuredRoomChecks = false, decimal VerifiedDeposit = 0, bool TenantEarlyTermination = false,
    bool ForcedMoveOut = false, decimal? ApprovedEarlyTerminationDepositReturn = null);
public interface ISettlementReceivablesRepository
{
    Task<T> TransactionAsync<T>(Guid contractId, Func<Task<T>> work, CancellationToken token);
    Task<bool> CanReadAsync(Guid contractId, Guid userId, bool owner, CancellationToken token);
    Task<(Guid[] Ids, int Total)> TenantContractsAsync(Guid userId, int page, int pageSize, CancellationToken token);
    Task<SettlementChargeContext> ContextAsync(Guid contractId, CancellationToken token);
    Task<SettlementPaymentStatusSnapshot?> PaymentStatusAsync(Guid contractId, Guid receivableId, Guid actor, bool owner, CancellationToken token);
    Task<SettlementReceivable?> ChargeOperationAsync(Guid actor, Guid key, CancellationToken token);
    Task<DepositOffsetApproval?> OffsetOperationAsync(Guid actor, Guid key, CancellationToken token);
    Task<decimal?> InvoiceOutstandingAsync(Guid contractId, Guid invoiceId, CancellationToken token);
    Task SaveChargeAsync(SettlementReceivable charge, CancellationToken token);
    Task SaveOffsetAsync(DepositOffsetApproval approval, CancellationToken token);
    Task<SettlementBankAllocationResult?> BankOperationAsync(Guid actor, Guid key, CancellationToken token);
    Task SaveBankResultAsync(SettlementBankAllocationResult result, CancellationToken token);
    Task<Guid> LocationAsync(Guid contractId, CancellationToken token);
    Task<FinalUtilityContext> FinalUtilityAsync(Guid contractId, BHome.Domain.Billing.UtilityType type, CancellationToken token,
        SettlementChargeContext? context = null);
    Task<FinalFixedChargeContext> FinalFixedAsync(Guid contractId, CancellationToken token,
        SettlementChargeContext? context = null);
    Task<decimal> PrepaidRentAsync(Guid contractId, DateOnly period, CancellationToken token) => Task.FromResult(0m);
    Task<SettlementChargeReviewContext> ChargeReviewAsync(Guid contractId, CancellationToken token);
    Task<SettlementChargeReviewContext> ChargeReviewAsync(Guid contractId, SettlementChargeContext context, CancellationToken token) =>
        ChargeReviewAsync(contractId, token);
    Task<SettlementChargeReview?> ReviewOperationAsync(Guid actor, Guid key, CancellationToken token);
    Task SaveReviewAsync(SettlementChargeReview review, CancellationToken token);
    Task<SettlementFinancialClose?> FinancialCloseOperationAsync(Guid actor, Guid key, CancellationToken token);
    Task<SettlementFinancialClose?> LatestFinancialCloseAsync(Guid contractId, CancellationToken token);
    Task SaveFinancialCloseAsync(SettlementFinancialClose result, CancellationToken token);
    Task<MoveOutChargeProposalSource> ProposalSourceAsync(Guid contractId, CancellationToken token);
    Task<MoveOutChargeProposalSource> ProposalSourceAsync(Guid contractId, SettlementChargeContext context, CancellationToken token) =>
        ProposalSourceAsync(contractId, token);
    Task<MoveOutChargeProposal?> ProposalOperationAsync(Guid actor, Guid key, CancellationToken token);
    Task<MoveOutChargeProposalFeedback?> ProposalFeedbackOperationAsync(Guid actor, Guid key, CancellationToken token);
    Task<MoveOutChargeProposal?> LatestProposalAsync(Guid contractId, CancellationToken token);
    Task<MoveOutChargeProposalFeedback?> ProposalFeedbackAsync(Guid contractId, Guid proposalId, CancellationToken token);
    Task SaveProposalSettlementResolutionAsync(MoveOutChargeProposalSettlementResolution resolution, CancellationToken token);
    Task SaveProposalAsync(MoveOutChargeProposal proposal, CancellationToken token);
    Task SaveProposalFeedbackAsync(MoveOutChargeProposalFeedback feedback, CancellationToken token);
}

public sealed partial class SettlementReceivablesService(ISettlementReceivablesRepository repository,
    IDepositDeductionEvidence evidence, ICurrentUser user, TimeProvider clock, PaymentRuntimeMode? mode = null, IPaymentRepository? payments = null,
    ITransferQrGenerator? qr = null, ISettlementChargeEvidence? chargeEvidence = null,
    BHome.Application.Billing.IFixedChargeCoverage? fixedCoverage = null,
    BHome.Application.Finance.RefundService? refunds = null,
    IPaymentCodeRegistry? paymentCodes = null, SePayOptions? sepay = null, ISePayOwnerConnections? paymentConnections = null,
    IContractSettlementLedger? settlementLedger = null,
    Microsoft.Extensions.Logging.ILogger<SettlementReceivablesService>? logger = null)
{
    private Guid Actor => user.UserId is { } id && id != Guid.Empty ? id : throw new ContractException(401, "authentication_required");
    private async Task<string?> NewPaymentModeAsync(Guid contractId, CancellationToken token)
    {
        if (payments is null) return null;
        var location = await repository.LocationAsync(contractId, token);
        var owner = await payments.ReceivingOwnerAsync(location, token);
        return owner is null ? null : await ContractPaymentModes.ConfiguredAsync(sepay, payments, location, owner.Value, token, paymentConnections);
    }
    private async Task AuthorizeAsync(Guid id, bool write, CancellationToken token)
    {
        var actor = Actor;
        if (write && !user.IsInRole(Roles.Owner) || !write && !user.IsInRole(Roles.Owner) && !user.IsInRole(Roles.Tenant))
            throw new ContractException(403, "settlement_owner_or_tenant_required");
        if (!await repository.CanReadAsync(id, actor, user.IsInRole(Roles.Owner), token)) throw ContractException.Missing();
    }
    private void EnsureReadablePaymentMode(bool isDevelopmentDemo)
    {
        if (isDevelopmentDemo && mode?.AllowDevelopmentDemo != true && mode?.AllowSandboxReceivingAccounts != true)
            throw ContractException.Conflict("development_payment_unavailable");
    }
    private async Task<SettlementChargeContext> ReadContextAsync(Guid id, CancellationToken token)
    {
        await AuthorizeAsync(id, false, token);
        var context = await repository.ContextAsync(id, token);
        EnsureReadablePaymentMode(context.IsDevelopmentDemo);
        return context;
    }
    public async Task<SettlementReceivablesView> GetAsync(Guid id, CancellationToken token)
    {
        var context = await ReadContextAsync(id, token);
        var view = context.View;
        if (user.IsInRole(Roles.Owner))
            return view with { RoomCheckChargesSupported = true, NoAdditionalCharges = context.NoAdditionalCharges };
        var visible = view.Receivables.Where(r => r.Charge.RecipientUserIds.Contains(Actor)).ToArray();
        return view with
        {
            Receivables = visible.Select(r => r with { Charge = r.Charge.TenantView() }).ToArray(),
            Offsets = view.Offsets.Where(o => o.ReceivableId is { } charge && visible.Any(r => r.Charge.Id == charge))
                .Select(o => o with { OperationKey = Guid.Empty, Fingerprint = "", SourceSnapshot = "" }).ToArray(),
            Invoices = null,
            Payers = null
        };
    }
    public async Task<SettlementReceivablePage> TenantListAsync(int page, int pageSize, CancellationToken token)
    {
        var actor = Actor;
        if (!user.IsInRole(Roles.Tenant)) throw new ContractException(403, "tenant_required");
        if (page < 1 || page > 100000 || pageSize is < 1 or > 25) throw ContractException.Invalid("invalid_pagination");
        var result = await repository.TenantContractsAsync(actor, page, pageSize, token);
        var views = new List<SettlementReceivablesView>();
        foreach (var id in result.Ids) views.Add(await GetAsync(id, token));
        return new(views, page, pageSize, result.Total);
    }
    private static string Fingerprint<T>(Guid id, T input) => Convert.ToHexString(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(new { contractId = id, input })));
    public async Task<SettlementReceivable> ApproveDamageAsync(Guid id, DamageChargeInput input, Guid key, CancellationToken token)
    {
        await AuthorizeAsync(id, true, token);
        if (key == Guid.Empty || !input.HumanConfirmed || !PaymentRules.ValidMoney(input.Amount) ||
            string.IsNullOrWhiteSpace(input.Description) || input.Description.Length > 2000 ||
            string.IsNullOrWhiteSpace(input.ExpectedReference) || input.InspectionId == Guid.Empty || input.InspectionVersion < 1 ||
            input.AssetId == Guid.Empty || input.EvidenceIds is null || input.EvidenceIds.Length is < 1 or > 5 ||
            input.EvidenceIds.Any(e => e == Guid.Empty) || input.EvidenceIds.Distinct().Count() != input.EvidenceIds.Length ||
            input.RoomCheckCode is not null &&
                (input.AssetId is not null || input.RoomCheckCode != "access_room_key" &&
                    !HandoverRoomChecklist.RequiredCodes.Contains(input.RoomCheckCode)))
            throw ContractException.Invalid("invalid_settlement_charge");
        input = input with { Description = input.Description.Trim(), EvidenceIds = input.EvidenceIds.Order().ToArray() };
        var fingerprint = Fingerprint(id, input);
        return await repository.TransactionAsync(id, async () =>
        {
            var previous = await repository.ChargeOperationAsync(Actor, key, token);
            if (previous is not null)
            {
                if (previous.IsDevelopmentDemo && mode?.AllowDevelopmentDemo != true && mode?.AllowSandboxReceivingAccounts != true) throw ContractException.Conflict("development_payment_unavailable");
                if (previous.ContractId != id || previous.Fingerprint != fingerprint) throw ContractException.Conflict("settlement_idempotency_conflict");
                return previous;
            }
            await AuthorizeAsync(id, true, token);
            if (await repository.LatestFinancialCloseAsync(id, token) is not null)
                throw ContractException.Conflict("settlement_financial_already_closed");
            var context = await repository.ContextAsync(id, token);
            if (context.IsDevelopmentDemo && mode?.AllowDevelopmentDemo != true && mode?.AllowSandboxReceivingAccounts != true) throw ContractException.Conflict("development_payment_unavailable");
            if (context.View.Reference != input.ExpectedReference) throw ContractException.Conflict("settlement_review_changed");
            if (!context.InspectionConfirmed || context.NoAdditionalCharges || context.HasLegacyDeductions ||
                context.InspectionId != input.InspectionId || context.InspectionVersion != input.InspectionVersion || context.RecipientUserIds.Length == 0)
                throw ContractException.Conflict("settlement_charge_not_ready");
            if (input.EvidenceIds.Any(e => !context.EvidenceIds.Contains(e)))
                throw ContractException.Invalid("settlement_charge_source_invalid");
            if (input.AssetId is { } asset)
            {
                if (context.IssueAssetEvidence is null ||
                    !context.IssueAssetEvidence.TryGetValue(asset, out var linked) ||
                    input.EvidenceIds.Any(e => !linked.Contains(e)))
                    throw ContractException.Conflict("settlement_damage_not_observed");
            }
            else if (input.RoomCheckCode is { } roomCode)
            {
                if (context.IssueRoomCheckEvidence is null ||
                    !context.IssueRoomCheckEvidence.TryGetValue(roomCode, out var linked) ||
                    input.EvidenceIds.Any(e => !linked.Contains(e)))
                    throw ContractException.Conflict("settlement_room_check_not_issue");
            }
            else if (context.HasStructuredRoomChecks)
                // Legacy catch-all room charge cannot cover the same issues
                // already priced individually in a structured inspection.
                throw ContractException.Conflict("settlement_room_check_required");
            // One approved damage source, independent of the amount of security deposit.
            var sourceKey = $"damage:{id:N}:{input.AssetId?.ToString("N") ?? input.RoomCheckCode ?? "room"}";
            var legacyRoomSource = $"damage:{id:N}:room";
            if (context.View.Receivables.SelectMany(r => r.Charge.ChargeLines()).Any(charge => charge.SourceKey == sourceKey ||
                input.RoomCheckCode is not null && charge.SourceKey == legacyRoomSource ||
                input.AssetId is null && input.RoomCheckCode is null && charge.RoomCheckCode is not null))
                throw ContractException.Conflict("settlement_source_already_charged");
            var proofs = await evidence.CaptureAsync(id, input.EvidenceIds, token);
            var channel = await NewPaymentModeAsync(id, token);
            var charge = new SettlementReceivable(Guid.NewGuid(), id, context.View.RoomId, "TenantDamage", sourceKey,
                input.InspectionId, input.InspectionVersion, input.AssetId, input.Amount, input.Description,
                "OwnerApprovedInspectionDamage/v1", proofs, context.RecipientUserIds.Order().ToArray(), Actor, clock.GetUtcNow(), key, fingerprint, channel is null ? context.IsDevelopmentDemo : channel == "Test",
                RoomCheckCode: input.RoomCheckCode, PaymentMode: channel);
            await repository.SaveChargeAsync(charge, token); return charge;
        }, token);
    }
    public async Task<DepositOffsetApproval> ApproveOffsetAsync(Guid id, DepositOffsetInput input, Guid key, CancellationToken token)
    {
        await AuthorizeAsync(id, true, token);
        if (key == Guid.Empty || !input.HumanConfirmed || !PaymentRules.ValidMoney(input.Amount) ||
            (input.ReceivableId is null) == (input.InvoiceId is null) || input.ReceivableId == Guid.Empty || input.InvoiceId == Guid.Empty ||
            string.IsNullOrWhiteSpace(input.ExpectedReference) || string.IsNullOrWhiteSpace(input.Reason) || input.Reason.Length > 2000)
            throw ContractException.Invalid("invalid_deposit_offset");
        input = input with { Reason = input.Reason.Trim() }; var fingerprint = Fingerprint(id, input);
        return await repository.TransactionAsync(id, async () =>
        {
            var previous = await repository.OffsetOperationAsync(Actor, key, token);
            if (previous is not null)
            {
                if (previous.IsDevelopmentDemo && mode?.AllowDevelopmentDemo != true && mode?.AllowSandboxReceivingAccounts != true) throw ContractException.Conflict("development_payment_unavailable");
                if (previous.ContractId != id || previous.Fingerprint != fingerprint) throw ContractException.Conflict("settlement_idempotency_conflict");
                return previous;
            }
            await AuthorizeAsync(id, true, token);
            if (await repository.LatestFinancialCloseAsync(id, token) is not null)
                throw ContractException.Conflict("settlement_financial_already_closed");
            var context = await repository.ContextAsync(id, token);
            if (context.IsDevelopmentDemo && mode?.AllowDevelopmentDemo != true && mode?.AllowSandboxReceivingAccounts != true) throw ContractException.Conflict("development_payment_unavailable");
            if (context.View.Reference != input.ExpectedReference) throw ContractException.Conflict("settlement_review_changed");
            if (!context.InspectionConfirmed || context.HasLegacyDeductions || input.Amount > context.View.AvailableDeposit)
                throw ContractException.Conflict("deposit_offset_not_available");
            if (context.TenantEarlyTermination)
                throw ContractException.Conflict("early_termination_deposit_requires_proposal");
            decimal? outstanding = input.ReceivableId is { } chargeId
                ? context.View.Receivables.SingleOrDefault(r => r.Charge.Id == chargeId)?.Outstanding
                : await repository.InvoiceOutstandingAsync(id, input.InvoiceId!.Value, token);
            if (outstanding is null || input.Amount > outstanding) throw ContractException.Conflict("deposit_offset_target_invalid");
            if (input.ReceivableId is { } sourceId)
            {
                var charge = context.View.Receivables.Single(r => r.Charge.Id == sourceId).Charge;
                await VerifyChargeAsync(charge, token);
            }
            var approval = new DepositOffsetApproval(Guid.NewGuid(), id, context.DepositContractId, input.ReceivableId, input.InvoiceId,
                input.Amount, input.Reason, Actor, clock.GetUtcNow(), Guid.NewGuid(), key, fingerprint, input.ExpectedReference,
                JsonSerializer.Serialize(new { context.DepositContractId, context.View.AvailableDeposit, input.ReceivableId, input.InvoiceId, OutstandingBefore = outstanding }), context.IsDevelopmentDemo);
            await repository.SaveOffsetAsync(approval, token); return approval;
        }, token);
    }
}
