using System.ComponentModel.DataAnnotations;
using System.Text.Json.Serialization;

namespace BHome.Application.Contracts;

public sealed record HoldingSettingsInput([Required, StringLength(12000, MinimumLength = 1)] string Terms,
    [Range(0, int.MaxValue)] int ExpectedVersion,
    [Range(1, 30)] int? MaxHoldingDays = null,
    [Range(5, 100)] int? MinDepositPercent = null,
    [Range(0, 100)] int? DailyDepositPercent = null,
    [Range(1, int.MaxValue)] int? PaymentDeadlineHours = null);
public sealed record HoldingPolicyFields(int MaxHoldingDays, int MinDepositPercent, int DailyDepositPercent, int PaymentDeadlineHours)
{
    public static HoldingPolicyFields Defaults { get; } = new(15, 20, 50, 24);
    public bool Valid() => MaxHoldingDays is >= 1 and <= 30 && MinDepositPercent is >= 5 and <= 100 &&
        DailyDepositPercent is >= 0 and <= 100 && PaymentDeadlineHours > 0;
    public (decimal Minimum, decimal Daily, decimal Deposit) Calculate(decimal rent, int days)
    {
        if (!Valid() || rent <= 0 || days < 1 || days > MaxHoldingDays)
            throw ContractException.Invalid("invalid_holding_configuration");
        var minimum = rent * MinDepositPercent / 100m;
        var daily = rent * days * DailyDepositPercent / 3000m;
        return (Round(minimum), Round(daily), Round(Math.Max(minimum, daily)));
    }
    private static decimal Round(decimal value) => decimal.Round(value, 0, MidpointRounding.AwayFromZero);
}
public sealed record HoldingSimulationInput(
    [property: JsonNumberHandling(JsonNumberHandling.AllowReadingFromString)] decimal Rent, int Days, HoldingPolicyFields Policy);
public sealed record HoldingSimulationResult(
    [property: JsonNumberHandling(JsonNumberHandling.WriteAsString)] decimal DailyRent,
    [property: JsonNumberHandling(JsonNumberHandling.WriteAsString)] decimal DailyDeposit,
    [property: JsonNumberHandling(JsonNumberHandling.WriteAsString)] decimal MinDeposit,
    [property: JsonNumberHandling(JsonNumberHandling.WriteAsString)] decimal DepositByDays,
    [property: JsonNumberHandling(JsonNumberHandling.WriteAsString)] decimal Total,
    int? Threshold);
public sealed record HoldingSettings(Guid OwnerUserId, int HoldingMonths,
    [property: JsonNumberHandling(JsonNumberHandling.WriteAsString | JsonNumberHandling.AllowReadingFromString)] decimal DepositRentMonths,
    string Terms, int Version, DateTimeOffset UpdatedAt, Guid UpdatedByUserId,
    int? MaxHoldingDays = null, int? MinDepositPercent = null, int? DailyDepositPercent = null, int? PaymentDeadlineHours = null)
{
    public bool IsLegacyPolicy => MaxHoldingDays is null && MinDepositPercent is null && DailyDepositPercent is null && PaymentDeadlineHours is null;
    public HoldingPolicyFields Policy()
    {
        var policy = new HoldingPolicyFields(MaxHoldingDays ?? 0, MinDepositPercent ?? 0, DailyDepositPercent ?? -1, PaymentDeadlineHours ?? 0);
        return policy.Valid() ? policy : throw ContractException.Conflict("invalid_holding_configuration");
    }
}
public sealed record HoldingPreparation(Guid RoomId, Guid LocationId, string RoomNumber, int SettingsVersion,
    int HoldingMonths, DateOnly StartDate, DateOnly EndDate, DateTimeOffset ExpiresAt,
    [property: JsonNumberHandling(JsonNumberHandling.WriteAsString | JsonNumberHandling.AllowReadingFromString)] decimal MonthlyRent,
    [property: JsonNumberHandling(JsonNumberHandling.WriteAsString | JsonNumberHandling.AllowReadingFromString)] decimal HoldingDeposit,
    string Terms, int? HoldingDays = null, int? MaxHoldingDays = null, int? MinDepositPercent = null,
    int? DailyDepositPercent = null, int? PaymentDeadlineHours = null,
    [property: JsonNumberHandling(JsonNumberHandling.WriteAsString | JsonNumberHandling.AllowReadingFromString)] decimal? MinDepositAmount = null,
    [property: JsonNumberHandling(JsonNumberHandling.WriteAsString | JsonNumberHandling.AllowReadingFromString)] decimal? DailyDepositAmount = null,
    [property: JsonNumberHandling(JsonNumberHandling.WriteAsString | JsonNumberHandling.AllowReadingFromString)] decimal? ExpectedSecurityDeposit = null,
    bool IsLegacyPolicy = true,
    [property: JsonNumberHandling(JsonNumberHandling.WriteAsString | JsonNumberHandling.AllowReadingFromString)] decimal? RemainingSecurityDeposit = null);
public interface IHoldingSettingsData
{
    Task<HoldingSettings?> GetForOwnerAsync(Guid ownerUserId, CancellationToken t);
    Task<IReadOnlyList<HoldingSettings>> HistoryForOwnerAsync(Guid ownerUserId, CancellationToken t);
    Task<HoldingSettings?> GetForLocationAsync(Guid locationId, CancellationToken t);
    Task SetForOwnerAsync(Guid ownerUserId, HoldingSettingsInput input, Guid actor, DateTimeOffset now, CancellationToken t);
}
