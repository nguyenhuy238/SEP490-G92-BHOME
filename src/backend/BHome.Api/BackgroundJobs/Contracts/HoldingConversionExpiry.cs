using System.Text.Json;
using BHome.Application.Contracts;
using BHome.Domain.TenantContracts;
using BHome.Infrastructure.Persistence.Compact24;
using Microsoft.EntityFrameworkCore;

namespace BHome.Infrastructure.Contracts;

internal sealed partial class ContractExpiryProcessor
{
    private static async Task<bool> ExpireHoldingConversionAsync(Compact24DbContext db, IContractRepository repository,
        Contract holding, DateTimeOffset now, DateOnly today, CancellationToken t)
    {
        // Caller owns ledger -> Location -> Room locks and reloaded the source.
        var main = await repository.MainForHoldingAsync(holding.Id, t);
        if (main is { Status: ContractStatus.Active }) return false;
        var forfeited = await repository.DepositTotalAsync(holding.Id, t);
        var lines = main is null ? [] : await db.Database.SqlQuery<ExpiryPaymentLine>($"""
            SELECT a.id AS "AllocationId",p.id AS "PaymentId",a.amount AS "Amount",
              CASE WHEN a.target_deposit_contract_id={main.Id} THEN 'Deposit' ELSE 'Rent' END AS "Kind"
            FROM payment_allocations a JOIN payments p ON p.id=a.source_payment_id AND p.status='VERIFIED'
            WHERE a.target_deposit_contract_id={main.Id} OR a.target_initial_contract_id={main.Id}
            ORDER BY a.id
            """).ToArrayAsync(t);
        var extraDeposit = lines.Where(a => a.Kind == "Deposit").Sum(a => a.Amount);
        var rent = lines.Where(a => a.Kind == "Rent").Sum(a => a.Amount);
        var financialStatus = extraDeposit + rent == 0 ? "Forfeited" : "PendingManualReview";
        var disposition = new HoldingExpiryDisposition(HoldingExpiryDisposition.RecordKind, holding.Id, main?.Id,
            forfeited, extraDeposit, rent, extraDeposit + rent, main is not null, financialStatus, now,
            lines.Select(a => a.PaymentId).Distinct().ToArray(), lines.Select(a => a.AllocationId).ToArray());
        var encoded = JsonSerializer.Serialize(disposition);
        foreach (var contract in main is null ? new[] { holding } : new[] { holding, main })
        {
            if (!(await repository.SettlementReviewsAsync(contract.Id, t)).Any(r => r.Decision == HoldingExpiryDisposition.Decision))
                repository.Add(new ContractSettlementReview
                {
                    ContractId = contract.Id,
                    Decision = HoldingExpiryDisposition.Decision,
                    Settled = disposition.RefundOrReviewRequired == 0,
                    ReviewedByUserId = holding.OwnerSignerId,
                    ReviewedAt = now,
                    FinancialSnapshot = encoded,
                    LedgerReference = $"holding-expiry:{holding.Id:N}"
                });
            foreach (var invite in await NativeInvitationPersistence.ListAsync(db, contract.Id, null, null, t))
            {
                invite.RevokedAt ??= now;
                invite.OtpHash = null; invite.SessionHash = null;
                await NativeInvitationPersistence.SaveAsync(db, invite, t);
            }
        }
        if (main is not null && main.Status is ContractStatus.Draft or ContractStatus.PendingSigning or ContractStatus.PendingActivation)
        {
            main.Status = ContractStatus.Cancelled;
            main.ActualEndDate = today; main.LifecycleActorId = null; main.LifecycleAt = now;
            main.LifecycleReason = HoldingExpiryDisposition.Reason;
            // Scalar/hash/accepted documents and original allocations remain immutable evidence.
            repository.Audit(holding.OwnerSignerId, "MainCancelledHoldingExpired", main.Id, now);
        }
        repository.Audit(holding.OwnerSignerId, "HoldingExpiryForfeitureRecorded", holding.Id, now);
        return true;
    }
}

internal sealed class ExpiryPaymentLine
{
    public Guid AllocationId { get; set; }
    public Guid PaymentId { get; set; }
    public decimal Amount { get; set; }
    public string Kind { get; set; } = "";
}
