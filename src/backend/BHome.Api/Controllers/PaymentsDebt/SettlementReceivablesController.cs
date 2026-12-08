using BHome.Application.Contracts;
using BHome.Domain.IdentityAccess;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace BHome.Api.Controllers;

[ApiController, Route("api/v1/contracts/{id:guid}/move-out/receivables"), Authorize(Roles = Roles.Owner + "," + Roles.Tenant)]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None), RequestSizeLimit(32768)]
public sealed class SettlementReceivablesController(SettlementReceivablesService service, ContractService contracts,
    ILogger<SettlementReceivablesController> logger) : ControllerBase
{
    private Guid Key() => Guid.TryParse(Request.Headers["Idempotency-Key"], out var key) ? key : Guid.Empty;
    [HttpGet] public Task<SettlementReceivablesView> Get(Guid id, CancellationToken token) => service.GetAsync(id, token);
    [HttpGet("proposal")]
    public Task<MoveOutChargeProposalPreview> Proposal(Guid id, CancellationToken token) => service.GetProposalAsync(id, token);
    [HttpPost("proposal"), Authorize(Roles = Roles.Owner)]
    public Task<MoveOutChargeProposal> SendProposal(Guid id, MoveOutChargeProposalInput input, CancellationToken token) =>
        service.SendProposalAsync(id, input, Key(), token);
    [HttpPost("forced-close"), Authorize(Roles = Roles.Owner)]
    public Task<SettlementFinancialClose> CloseForced(Guid id, MoveOutChargeProposalInput input, CancellationToken token) =>
        service.CloseForcedMoveOutAsync(id, input, Key(), token);
    [HttpPost("proposal/tenant-feedback"), Authorize(Roles = Roles.Tenant)]
    public async Task<MoveOutChargeProposalFeedback> RespondToProposal(Guid id, MoveOutChargeProposalFeedbackInput input, CancellationToken token) =>
        await CompleteZeroBalanceAsync(id, await service.RespondToProposalAsync(id, input, Key(), token), token);
    [HttpPost("proposal/reconcile"), Authorize(Roles = Roles.Tenant)]
    public async Task<MoveOutChargeProposalFeedback> ReconcileProposal(Guid id, MoveOutChargeProposalReconcileInput input, CancellationToken token) =>
        await CompleteZeroBalanceAsync(id, await service.ReconcileAcceptedProposalAsync(id, input, token), token);
    private async Task<MoveOutChargeProposalFeedback> CompleteZeroBalanceAsync(Guid id, MoveOutChargeProposalFeedback feedback, CancellationToken token)
    {
        if (feedback.Confirmed && feedback.Settlement is { Status: "Settled" })
        {
            try { await contracts.TryCompleteAfterVerifiedDepositSettlementAsync(id, token); }
            catch (ContractException error) when (error.Status == 409)
            { logger.LogWarning("Zero-balance proposal accepted; move-out closure remains blocked: {Code}", error.Code); }
        }
        return feedback;
    }
    [HttpGet("charge-review"), Authorize(Roles = Roles.Owner)]
    public Task<SettlementChargeReviewPreview> Review(Guid id, CancellationToken token) => service.PreviewChargeReviewAsync(id, token);
    [HttpPost("charge-review"), Authorize(Roles = Roles.Owner)]
    public Task<SettlementChargeReview> ApproveReview(Guid id, SettlementChargeReviewInput input, CancellationToken token) => service.ApproveChargeReviewAsync(id, input, Key(), token);
    [HttpGet("final-fixed-charges"), Authorize(Roles = Roles.Owner)]
    public Task<IReadOnlyList<FinalFixedChargePreview>> FinalFixed(Guid id, CancellationToken token) => service.PreviewFinalFixedAsync(id, token);
    [HttpPost("final-fixed-charges"), Authorize(Roles = Roles.Owner)]
    public Task<SettlementReceivable> ApproveFinalFixed(Guid id, FinalFixedChargeApproval input, CancellationToken token) => service.ApproveFinalFixedAsync(id, input, Key(), token);
    [HttpGet("final-utilities"), Authorize(Roles = Roles.Owner)]
    public Task<IReadOnlyList<FinalUtilityPreview>> FinalUtilities(Guid id, CancellationToken token) => service.PreviewFinalUtilitiesAsync(id, token);
    [HttpPost("final-utilities"), Authorize(Roles = Roles.Owner)]
    public Task<SettlementReceivable> ApproveFinalUtility(Guid id, FinalUtilityApprovalInput input, CancellationToken token) => service.ApproveFinalUtilityAsync(id, input, Key(), token);
    [HttpPost("damage"), Authorize(Roles = Roles.Owner)]
    public Task<SettlementReceivable> Damage(Guid id, DamageChargeInput input, CancellationToken token) => service.ApproveDamageAsync(id, input, Key(), token);
    [HttpPost("deposit-offsets"), Authorize(Roles = Roles.Owner)]
    public Task<DepositOffsetApproval> Offset(Guid id, DepositOffsetInput input, CancellationToken token) => service.ApproveOffsetAsync(id, input, Key(), token);
    [HttpPost("final-close"), Authorize(Roles = Roles.Owner)]
    public Task<SettlementFinancialClose> FinalClose(Guid id, SettlementFinancialCloseInput input, CancellationToken token) =>
        service.FinalCloseAsync(id, input, Key(), token);
    [HttpPost("{chargeId:guid}/bank-allocations"), Authorize(Roles = Roles.Owner)]
    public Task<SettlementBankAllocationResult> Allocate(Guid id, Guid chargeId, SettlementBankAllocationInput input, CancellationToken token) => service.AllocateBankAsync(id, chargeId, input, Key(), token);
    [HttpGet("{chargeId:guid}/transfer-instructions")]
    public Task<SettlementTransferInstructions> Instructions(Guid id, Guid chargeId, CancellationToken token) => service.TransferInstructionsAsync(id, chargeId, token);
    [HttpGet("{chargeId:guid}/payment-status")]
    public Task<SettlementPaymentStatus> PaymentStatus(Guid id, Guid chargeId, CancellationToken token) => service.PaymentStatusAsync(id, chargeId, token);
}

[ApiController, Route("api/v1/tenant/settlement-receivables"), Authorize(Roles = Roles.Tenant)]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
public sealed class TenantSettlementReceivablesController(SettlementReceivablesService service) : ControllerBase
{
    [HttpGet] public Task<SettlementReceivablePage> Get(CancellationToken token, [FromQuery] int page = 1, [FromQuery] int pageSize = 20) => service.TenantListAsync(page, pageSize, token);
}
