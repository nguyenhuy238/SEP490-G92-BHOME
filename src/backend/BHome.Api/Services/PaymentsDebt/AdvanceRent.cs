using System.Text.Json.Serialization;
using BHome.Domain.TenantContracts;

namespace BHome.Application.PaymentsDebt;

public sealed record AdvanceRentPeriod(DateOnly StartDate, DateOnly EndDate,
    [property: JsonNumberHandling(JsonNumberHandling.WriteAsString | JsonNumberHandling.AllowReadingFromString)] decimal Amount,
    string Status);
public sealed record AdvanceRentSummary(int RequestedPeriods, int PaidPeriods, bool RegistrationAllowed, int MaxPeriods,
    [property: JsonNumberHandling(JsonNumberHandling.WriteAsString | JsonNumberHandling.AllowReadingFromString)] decimal MandatoryAmount,
    [property: JsonNumberHandling(JsonNumberHandling.WriteAsString | JsonNumberHandling.AllowReadingFromString)] decimal OptionalAmount,
    [property: JsonNumberHandling(JsonNumberHandling.WriteAsString | JsonNumberHandling.AllowReadingFromString)] decimal TotalAmount,
    [property: JsonNumberHandling(JsonNumberHandling.WriteAsString | JsonNumberHandling.AllowReadingFromString)] decimal ReceivedAmount,
    [property: JsonNumberHandling(JsonNumberHandling.WriteAsString | JsonNumberHandling.AllowReadingFromString)] decimal UnusedAmount,
    string Status, IReadOnlyList<AdvanceRentPeriod> Periods, Guid? SourcePaymentId = null,
    IReadOnlyList<AdvanceRentAllocation>? Allocations = null)
{
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<AdvanceRentPeriod>? RoomPaidPeriods { get; init; }
    // Quote-only breakdown, resolved by the backend with the existing shared-room rules.
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull), JsonNumberHandling(JsonNumberHandling.WriteAsString | JsonNumberHandling.AllowReadingFromString)]
    public decimal? MonthlyRent { get; init; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull), JsonNumberHandling(JsonNumberHandling.WriteAsString | JsonNumberHandling.AllowReadingFromString)]
    public decimal? RequiredDeposit { get; init; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull), JsonNumberHandling(JsonNumberHandling.WriteAsString | JsonNumberHandling.AllowReadingFromString)]
    public decimal? HoldingCredit { get; init; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull), JsonNumberHandling(JsonNumberHandling.WriteAsString | JsonNumberHandling.AllowReadingFromString)]
    public decimal? OutstandingDeposit { get; init; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull), JsonNumberHandling(JsonNumberHandling.WriteAsString | JsonNumberHandling.AllowReadingFromString)]
    public decimal? InitialRent { get; init; }
}
public sealed record AdvanceRentAllocation(Guid? InvoiceId, Guid? SettlementContractId,
    [property: JsonNumberHandling(JsonNumberHandling.WriteAsString | JsonNumberHandling.AllowReadingFromString)] decimal Amount,
    DateOnly PeriodStart, DateOnly PeriodEnd);

// Calendar charge periods and FullMonth pricing are the existing billing rules.
// Do not create future invoices or a general-purpose credit balance.
public static class AdvanceRentPlan
{
    public static int Maximum(DateOnly start, DateOnly end) => end < start ? 0 :
        checked((end.Year - start.Year) * 12 + end.Month - start.Month + 1);
    public static IReadOnlyList<AdvanceRentPeriod> Create(DateOnly start, DateOnly end, decimal rent, int count)
    {
        if (start == default || end < start || count < 1 || count > Maximum(start, end) || rent <= 0 || decimal.Truncate(rent) != rent)
            throw new BHome.Application.Contracts.ContractException(400, "advance_rent_periods_invalid");
        var first = new DateOnly(start.Year, start.Month, 1);
        return Enumerable.Range(0, count).Select(index =>
        {
            var month = first.AddMonths(index);
            var last = month.Year == 9999 && month.Month == 12 ? DateOnly.MaxValue : month.AddMonths(1).AddDays(-1);
            return new AdvanceRentPeriod(index == 0 ? start : month, last < end ? last : end, rent, "REGISTERED");
        }).ToArray();
    }
    public static int FundedAdditional(decimal received, decimal mandatory, IReadOnlyList<AdvanceRentPeriod> periods)
    {
        if (received < mandatory) return 0;
        var available = received - mandatory;
        var funded = 0;
        foreach (var period in periods.Skip(1))
        {
            if (available < period.Amount) break;
            available -= period.Amount; funded++;
        }
        return funded;
    }
    public static string Terms(AdvanceRentSummary quote) =>
        $"Thanh toán tiền thuê {quote.RequestedPeriods} kỳ: " +
        string.Join("; ", quote.Periods.Select(p => $"{p.StartDate:dd/MM/yyyy}–{p.EndDate:dd/MM/yyyy}: {p.Amount:0} VNĐ")) +
        $". Khoản bắt buộc: {quote.MandatoryAmount:0} VNĐ; trả trước tự nguyện bổ sung: {quote.OptionalAmount:0} VNĐ; tổng: {quote.TotalAmount:0} VNĐ. " +
        "Tiền thuê đã trả trước sử dụng chung cho phòng trong cùng đợt thuê, tiếp tục sử dụng khi một khách rời phòng; không chuyển sang phòng khác. " +
        "Điện, nước và dịch vụ thanh toán hàng tháng. Chỉ các kỳ thanh toán đủ được ghi nhận; khoản tự nguyện còn thiếu không cản kích hoạt và không tiếp tục thu sau khi chốt thanh toán ban đầu. " +
        "Khi cả phòng kết thúc đợt thuê, các kỳ chưa sử dụng được quyết toán; Owner xác minh người có quyền nhận hoàn theo giao dịch nguồn qua quy trình hoàn tiền hiện hành.";
}

public interface IAdvanceRentPayments
{
    Task<AdvanceRentSummary> QuoteAsync(Guid roomId, DateOnly start, DateOnly end, decimal rent, int periods, string mode, Guid? exceptContract, CancellationToken token,
        decimal? requiredDeposit = null, decimal holdingCredit = 0);
    Task RegisterAsync(Contract contract, int periods, CancellationToken token);
    Task BindSnapshotAsync(Contract contract, CancellationToken token);
    Task<AdvanceRentSummary?> ReadAsync(Guid contractId, bool owner, CancellationToken token);
    Task<decimal> OptionalOutstandingAsync(Guid contractId, CancellationToken token);
    Task FundAsync(Contract contract, BHome.Domain.PaymentsDebt.Payment receipt, Guid? allocationId, int additionalPeriods, CancellationToken token);
    Task JoinTenancyAsync(Contract contract, CancellationToken token);
}
