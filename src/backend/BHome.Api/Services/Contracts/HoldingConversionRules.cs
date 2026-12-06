using BHome.Domain.PropertyManagement;
using BHome.Domain.TenantContracts;

namespace BHome.Application.Contracts;

// Shared by the conversion quote and command. All amounts are persisted, locked terms;
// a Holding obligation is never proof that the bank actually received the money.
internal static class HoldingConversionRules
{
    internal const string SnapshotTrigger = "HoldingConvertedV2";

    internal static void Source(Contract holding, DateTimeOffset now)
    {
        if (holding.Kind != ContractKind.Holding || holding.Status != ContractStatus.Active ||
            holding.HoldingExpiryAt is null || holding.HoldingExpiryAt <= now ||
            holding.Room.Status != RoomStatus.OnHold || holding.PriceLockedAt is null)
            throw ContractException.Conflict("holding_not_convertible");
        _ = ContractChargeSnapshot.Read(holding);
    }

    internal static decimal Deposit(Contract holding, decimal verified)
    {
        var required = holding.RentAmount;
        if (required <= 0 || decimal.Truncate(required) != required)
            throw ContractException.Invalid("invalid_vnd_amount");
        if (verified != holding.RequiredDeposit)
            throw ContractException.Conflict("holding_deposit_cannot_be_applied");
        if (verified > required)
            throw ContractException.Conflict("holding_credit_exceeds_main_deposit");
        return required;
    }

    internal static void Deadline(Contract holding, DateOnly start)
    {
        var earliest = new DateTimeOffset(start.ToDateTime(TimeOnly.MinValue), TimeSpan.FromHours(7)).ToUniversalTime();
        if (holding.HoldingExpiryAt is null || earliest >= holding.HoldingExpiryAt)
            throw ContractException.Invalid("main_start_after_holding_deadline");
    }

    internal static bool IndependentTerms(Contract main)
    {
        try { return ContractChargeSnapshot.Read(main).Trigger == SnapshotTrigger; }
        catch (ContractException) { return false; } // Readiness already reports an invalid/missing snapshot.
    }
}
