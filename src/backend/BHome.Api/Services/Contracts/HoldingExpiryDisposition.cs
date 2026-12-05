using System.Text.Json;
using System.Text.Json.Serialization;

namespace BHome.Application.Contracts;

[JsonNumberHandling(JsonNumberHandling.AllowReadingFromString | JsonNumberHandling.WriteAsString)]
public sealed record HoldingExpiryDisposition(string Kind, Guid HoldingContractId, Guid? MainContractId,
    decimal ForfeitedHolding, decimal AdditionalDeposit, decimal InitialRent, decimal RefundOrReviewRequired,
    bool HoldingCreditEnded, string FinancialStatus, DateTimeOffset RecordedAt, Guid[] PaymentIds, Guid[] AllocationIds)
{
    public const string RecordKind = "HoldingExpiry/v1";
    public const string Reason = "HoldingDeadlineMissed";
    public const string Decision = "HoldingExpiryDisposition";
    public static HoldingExpiryDisposition? Read(string json)
    {
        try
        {
            var value = JsonSerializer.Deserialize<HoldingExpiryDisposition>(json);
            return value?.Kind == RecordKind && value.HoldingContractId != Guid.Empty && value.ForfeitedHolding >= 0 &&
                value.AdditionalDeposit >= 0 && value.InitialRent >= 0 &&
                value.RefundOrReviewRequired == value.AdditionalDeposit + value.InitialRent ? value : null;
        }
        catch (JsonException) { return null; }
    }
}
