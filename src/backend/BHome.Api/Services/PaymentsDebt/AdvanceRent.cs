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
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? RentPeriodVersion { get; init; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? ContractMonths { get; init; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull), JsonNumberHandling(JsonNumberHandling.WriteAsString | JsonNumberHandling.AllowReadingFromString)]
    public decimal? TotalBaseRent { get; init; }
}
public sealed record AdvanceRentAllocation(Guid? InvoiceId, Guid? SettlementContractId,
    [property: JsonNumberHandling(JsonNumberHandling.WriteAsString | JsonNumberHandling.AllowReadingFromString)] decimal Amount,
    DateOnly PeriodStart, DateOnly PeriodEnd);

// A room's continuing tenancy keeps one rent cycle when representatives
// change; a new legal contract does not independently duplicate room rent.
public sealed record RentCycle(int Version, DateOnly Anchor, Guid? Id)
{
    public static RentCycle Legacy(DateOnly start) => new(AdvanceRentPlan.CalendarVersion, start, null);
    public static RentCycle New(DateOnly start, Guid? contractId = null) => new(AdvanceRentPlan.ContractMonthVersion, start, contractId);
}

// V1 is retained for historical signed contracts. V2 uses the original
// contract start as the anchor and inclusive stored end dates.
public static class AdvanceRentPlan
{
    public const int CalendarVersion = 1;
    public const int ContractMonthVersion = 2;

    public static int Maximum(DateOnly start, DateOnly end) => end < start ? 0 :
        checked((end.Year - start.Year) * 12 + end.Month - start.Month + 1);

    public static int Maximum(DateOnly start, DateOnly end, int version)
    {
        if (version == CalendarVersion) return Maximum(start, end);
        if (version != ContractMonthVersion) throw new ArgumentOutOfRangeException(nameof(version));
        if (start == default || end < start) return 0;
        var months = (end.Year - start.Year) * 12 + end.Month - start.Month;
        return start.AddMonths(months) <= end ? months + 1 : months;
    }

    public static IReadOnlyList<AdvanceRentPeriod> Create(DateOnly start, DateOnly end, decimal rent, int count)
        => Create(start, end, rent, count, CalendarVersion);

    public static IReadOnlyList<AdvanceRentPeriod> Create(DateOnly start, DateOnly end, decimal rent, int count, int version)
    {
        if (start == default || end < start || count < 1 || count > Maximum(start, end, version) || rent <= 0 || decimal.Truncate(rent) != rent)
            throw new BHome.Application.Contracts.ContractException(400, "advance_rent_periods_invalid");
        if (version == ContractMonthVersion)
            return Enumerable.Range(0, count).Select(index => ContractMonth(start, end, rent, index)).ToArray();
        var first = new DateOnly(start.Year, start.Month, 1);
        return Enumerable.Range(0, count).Select(index =>
        {
            var month = first.AddMonths(index);
            var last = month.Year == 9999 && month.Month == 12 ? DateOnly.MaxValue : month.AddMonths(1).AddDays(-1);
            return new AdvanceRentPeriod(index == 0 ? start : month, last < end ? last : end, rent, "REGISTERED");
        }).ToArray();
    }

    // Calculate both boundaries from the original anchor (never from the
    // previous clamped month). The last day stored on a contract is inclusive.
    private static AdvanceRentPeriod ContractMonth(DateOnly start, DateOnly end, decimal rent, int index)
    {
        var from = start.AddMonths(index);
        var last = from.Year == 9999 && from.Month == 12 ? DateOnly.MaxValue : start.AddMonths(index + 1).AddDays(-1);
        return new(from, last < end ? last : end, rent, "REGISTERED");
    }

    public static AdvanceRentPeriod? ContractMonthStartingIn(DateOnly start, DateOnly end, decimal rent, DateOnly calendarMonth)
    {
        var index = (calendarMonth.Year - start.Year) * 12 + calendarMonth.Month - start.Month;
        if (index < 0 || index >= Maximum(start, end, ContractMonthVersion)) return null;
        return ContractMonth(start, end, rent, index);
    }

    public static AdvanceRentPeriod? ContractMonthContaining(DateOnly start, DateOnly end, decimal rent, DateOnly day)
    {
        if (day < start || day > end) return null;
        var index = (day.Year - start.Year) * 12 + day.Month - start.Month;
        if (start.AddMonths(index) > day) index--;
        return ContractMonth(start, end, rent, index);
    }

    public static int MaximumForCycle(DateOnly start, DateOnly end, RentCycle cycle)
    {
        if (cycle.Version == CalendarVersion) return Maximum(start, end);
        if (cycle.Version != ContractMonthVersion) throw new ArgumentOutOfRangeException(nameof(cycle));
        if (start == default || cycle.Anchor == default || cycle.Anchor > start || end < start) return 0;
        // A co-occupant's first period is the room period containing arrival.
        // Never sell more than the number of months in their own legal term.
        var first = Maximum(cycle.Anchor, start, ContractMonthVersion) - 1;
        return Math.Min(Maximum(start, end, ContractMonthVersion),
            Maximum(cycle.Anchor, end, ContractMonthVersion) - first);
    }

    public static IReadOnlyList<AdvanceRentPeriod> CreateForCycle(DateOnly start, DateOnly end, decimal rent, int count, RentCycle cycle)
    {
        if (cycle.Version == CalendarVersion) return Create(start, end, rent, count);
        if (start == default || count < 1 || count > MaximumForCycle(start, end, cycle) || rent <= 0 || decimal.Truncate(rent) != rent)
            throw new BHome.Application.Contracts.ContractException(400, "advance_rent_periods_invalid");
        var first = Maximum(cycle.Anchor, start, ContractMonthVersion) - 1;
        return Enumerable.Range(first, count).Select(index => ContractMonth(cycle.Anchor, end, rent, index)).ToArray();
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
        "Khi cả phòng kết thúc đợt thuê, các kỳ chưa sử dụng được quyết toán; Owner xác minh người có quyền nhận hoàn theo giao dịch nguồn qua quy trình hoàn tiền hiện hành." +
        (quote.RentPeriodVersion == ContractMonthVersion ? " Kỳ tiền thuê tính theo ngày bắt đầu của đợt thuê phòng; không phát sinh kỳ mới chỉ vì sang tháng dương lịch. Ngày cuối của kỳ đã bao gồm trong thời gian thuê." : "");
}

public interface IAdvanceRentPayments
{
    Task<RentCycle> ResolveCycleAsync(Guid roomId, DateOnly start, DateOnly end, string mode, Guid? exceptContract, CancellationToken token)
        => Task.FromResult(RentCycle.Legacy(start));
    Task<AdvanceRentSummary> QuoteAsync(Guid roomId, DateOnly start, DateOnly end, decimal rent, int periods, string mode, Guid? exceptContract, CancellationToken token,
        decimal? requiredDeposit = null, decimal holdingCredit = 0, RentCycle? cycle = null);
    Task RegisterAsync(Contract contract, int periods, CancellationToken token);
    Task BindSnapshotAsync(Contract contract, CancellationToken token);
    Task<AdvanceRentSummary?> ReadAsync(Guid contractId, bool owner, CancellationToken token);
    Task<decimal> OptionalOutstandingAsync(Guid contractId, CancellationToken token);
    Task FundAsync(Contract contract, BHome.Domain.PaymentsDebt.Payment receipt, Guid? allocationId, int additionalPeriods, CancellationToken token);
    Task JoinTenancyAsync(Contract contract, CancellationToken token);
}
