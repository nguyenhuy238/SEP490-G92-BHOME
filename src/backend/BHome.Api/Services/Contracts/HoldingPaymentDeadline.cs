using BHome.Application.Common;
using BHome.Domain.TenantContracts;

namespace BHome.Application.Contracts;

public static class HoldingPaymentDeadline
{
    internal static HoldingPolicySnapshot? Policy(Contract contract)
    {
        if (contract.Kind != ContractKind.Holding || string.IsNullOrWhiteSpace(contract.AgreedPriceSnapshot) ||
            contract.AgreedPriceSnapshot == "{}") return null;
        return ContractChargeSnapshot.Read(contract).HoldingPolicy;
    }

    public static DateTimeOffset? SigningCompletedAt(Contract contract)
    {
        DateTimeOffset? completed = null;
        if (AnonymousContractSigningService.Complete(contract) &&
            AnonymousContractSigningService.AcceptedEvidence(contract) is { OwnerAcceptedAt: { } owner } evidence)
            completed = owner > evidence.AcceptedAt ? owner : evidence.AcceptedAt;
        else if (contract.IsDevelopmentDemo && SandboxSignatures.Read(contract) is { TenantAt: { } tenant, OwnerConfirmedAt: { } confirmed } sandbox &&
            sandbox.OwnerConfirmed(contract))
            completed = tenant > confirmed ? tenant : confirmed;
        else if (contract.TenantUserId is { } tenantUser)
        {
            var signatures = contract.Signatures.Where(s => s.SignedAt.HasValue &&
                s.SnapshotHash == contract.SnapshotHashOrEmpty &&
                !string.IsNullOrWhiteSpace(s.SignedObjectKey) && !string.IsNullOrWhiteSpace(s.SignedHash) &&
                !string.IsNullOrWhiteSpace(s.ProviderReference) &&
                s.Status == (contract.IsDevelopmentDemo ? SignatureStatus.Simulated : SignatureStatus.Signed)).ToArray();
            var ownerAt = signatures.Where(s => s.SignerUserId == contract.OwnerSignerId).Max(s => s.SignedAt);
            var tenantAt = signatures.Where(s => s.SignerUserId == tenantUser).Max(s => s.SignedAt);
            if (ownerAt is not null && tenantAt is not null)
                completed = ownerAt > tenantAt ? ownerAt : tenantAt;
        }
        return completed;
    }

    // Historical contracts keep the original fixed expiry. New contracts bind a
    // signing cutoff, then grant the entire agreed payment window.
    public static DateTimeOffset? DueAt(Contract contract)
    {
        var policy = Policy(contract);
        if (policy is null) return contract.HoldingExpiryAt;
        return SigningCompletedAt(contract) is { } signed && signed < policy.ExpiresAt &&
            CanRepresent(signed, policy.Policy.PaymentDeadlineHours)
            ? signed.AddHours(policy.Policy.PaymentDeadlineHours) : null;
    }

    internal static bool CanRepresent(DateTimeOffset latestSignatureAt, int hours) =>
        hours > 0 && hours <= (DateTimeOffset.MaxValue - latestSignatureAt.ToUniversalTime()).TotalHours;

    public static bool CanPay(Contract contract, DateTimeOffset now)
    {
        if (contract.Status is not (ContractStatus.Draft or ContractStatus.PendingSigning or ContractStatus.PendingActivation or ContractStatus.Active))
            return false;
        if (Policy(contract) is not null &&
            (contract.Status != ContractStatus.PendingActivation || !ContractChargeSnapshot.IsIntact(contract) ||
                SigningCompletedAt(contract) is not { } signed || now < signed))
            return false;
        return DueAt(contract) is { } due && now < due;
    }

    public static bool PaymentExpired(Contract contract, DateTimeOffset now) =>
        DueAt(contract) is { } due && now >= due;

    internal static int? ViewHoldingDays(Contract contract)
    {
        try { return Policy(contract)?.HoldingDays; }
        catch (ContractException) { return null; }
    }

    internal static bool ReceiptWithinWindow(Contract contract, DateTimeOffset occurredAt, DateTimeOffset verifiedAt) =>
        Policy(contract) is null || (CanPay(contract, occurredAt) && CanPay(contract, verifiedAt));

    internal static bool SePayReceiptWithinWindow(Contract contract, DateTimeOffset occurredAt, DateTimeOffset verifiedAt,
        DateTimeOffset? codeIssuedAt)
    {
        if (ReceiptWithinWindow(contract, occurredAt, verifiedAt)) return true;
        // Some bank feeds report the minute at :00. Only an exact matched code
        // issued after both signatures, in that minute and before verification,
        // can establish that this transfer belongs to the open payment window.
        return occurredAt.UtcTicks % TimeSpan.TicksPerMinute == 0 &&
            codeIssuedAt is { } issued && issued >= occurredAt && issued - occurredAt < TimeSpan.FromMinutes(1) &&
            issued <= verifiedAt && CanPay(contract, issued) && CanPay(contract, verifiedAt);
    }

    internal static bool TimelyDeposit(Contract contract) =>
        contract.PriceLockedAt is { } locked && CanPay(contract, locked);

    // Configured signing and payment deadlines share the real clock with legal
    // evidence and bank receipts. Only the activated room reservation uses the
    // business clock; shifting the demo date must not alter evidence windows.
    public static DateTimeOffset LifecycleNow(Contract contract, TimeProvider clock) =>
        contract.Status != ContractStatus.Active && Policy(contract) is not null
            ? clock.GetUtcNow() : clock.BusinessUtcNow();

    public static bool LifecycleExpired(Contract contract, DateTimeOffset now, decimal received)
    {
        var policy = Policy(contract);
        if (policy is null || contract.Status != ContractStatus.PendingActivation)
            return contract.HoldingExpiryAt is not { } expiry || now >= expiry;
        if (DueAt(contract) is not { } due) return now >= policy.ExpiresAt;
        // Timely verified deposits must not expire just because the durable
        // activation worker is delayed. Expire incomplete or late payment only.
        return !(received == contract.RequiredDeposit && TimelyDeposit(contract)) && now >= due;
    }

    internal static string? SignedTimingTerms(Contract contract) => Policy(contract) is { } policy
        ? $"trong {policy.HoldingDays} ngày kể từ khi hợp đồng giữ chỗ được kích hoạt sau khi xác minh đủ tiền giữ chỗ; " +
          $"thanh toán trong {policy.Policy.PaymentDeadlineHours} giờ kể từ khi hai bên hoàn tất ký; " +
          $"hoàn tất ký trước {policy.ExpiresAt.ToOffset(TimeSpan.FromHours(7)):HH:mm dd/MM/yyyy} (giờ Việt Nam)"
        : null;
}
