using System.ComponentModel.DataAnnotations;
using System.Text.Json.Serialization;
using BHome.Application.PropertyManagement;
using BHome.Domain.Billing;
using BHome.Domain.PropertyManagement;
using BHome.Domain.TenantContracts;

namespace BHome.Application.Billing;

// Legacy client argument retained for compatibility; the reference contract is always
// selected by the server under the room billing lock.
public sealed record DraftInvoiceInput(Guid RoomId, DateOnly BillingPeriod, Guid? RepresentativeContractId = null);
public sealed record InvoiceFinalizeInput([Range(1, int.MaxValue)] int ExpectedVersion);
public sealed record InvoiceLineView(Guid Id, string Category, string ChargeCode, string Name, Guid? PolicyId, int? PolicyVersion,
    DateOnly RateDate, [property: JsonNumberHandling(JsonNumberHandling.WriteAsString | JsonNumberHandling.AllowReadingFromString)] decimal Rate,
    [property: JsonNumberHandling(JsonNumberHandling.WriteAsString | JsonNumberHandling.AllowReadingFromString)] decimal Quantity,
    int OccupiedDays, int PeriodDays,
    [property: JsonNumberHandling(JsonNumberHandling.WriteAsString | JsonNumberHandling.AllowReadingFromString)] decimal Amount,
    Guid? MeterReadingId,
    [property: JsonNumberHandling(JsonNumberHandling.WriteAsString | JsonNumberHandling.AllowReadingFromString)] decimal? PreviousReading,
    [property: JsonNumberHandling(JsonNumberHandling.WriteAsString | JsonNumberHandling.AllowReadingFromString)] decimal? ConfirmedReading,
    [property: JsonNumberHandling(JsonNumberHandling.WriteAsString | JsonNumberHandling.AllowReadingFromString)] decimal? CalculatedAmount = null,
    Guid? CorrectionRequestId = null, string? UtilityCalculationSnapshot = null,
    DateOnly? RentPeriodStart = null, DateOnly? RentPeriodEnd = null);
public sealed record InvoiceView(Guid Id, Guid RoomId, Guid LocationId, string RoomNumber, string LocationName,
    DateOnly BillingPeriod, string Status, int Version,
    [property: JsonNumberHandling(JsonNumberHandling.WriteAsString | JsonNumberHandling.AllowReadingFromString)] decimal Total,
    IReadOnlyList<string> MissingInputs, DateOnly ScheduledFinalDate, DateOnly DueDate, DateTimeOffset? FinalizedAt,
    Guid RepresentativeTenantUserId, IReadOnlyList<InvoiceLineView> Lines, string Type = "PERIODIC",
    [property: JsonNumberHandling(JsonNumberHandling.WriteAsString | JsonNumberHandling.AllowReadingFromString)] decimal PrepaidRentAmount = 0,
    [property: JsonNumberHandling(JsonNumberHandling.WriteAsString | JsonNumberHandling.AllowReadingFromString)] decimal? DraftRemainingAfterPrepaidRent = null,
    ContractBillingPeriod? ContractPeriod = null);
public sealed record TenantInvoicePeriodView(DateOnly BillingPeriod, DateOnly BusinessDate, bool HasInvoice, IReadOnlyList<DateOnly> DraftDates);
public sealed record InvoiceScope(Guid Actor, bool Owner, bool Tenant);
public sealed record InvoiceListFilter(Guid? LocationId = null, DateOnly? BillingPeriod = null, InvoiceStatus? Status = null);
public sealed record BillingOccupancy(Contract Contract, IReadOnlyList<Guid> TenantIds, bool ContactsComplete = true,
    IReadOnlyDictionary<Guid, DateOnly?>? BirthDates = null);
public sealed record BillingReading(MeterReading Reading, DateOnly ReadingDate, decimal? BillablePrevious = null,
    decimal? BillableConsumption = null, decimal AlreadyBilledQuantity = 0, string? PreviousPricingSnapshot = null,
    bool FullyCovered = false, string? CoverageSnapshot = null, IReadOnlyList<string>? MissingInputs = null);
public sealed class InvoiceException(int status, string code) : Exception("Billing operation rejected.")
{
    public int Status { get; } = status;
    public string Code { get; } = code;
}
public interface IInvoiceRepository
{
    Task<BillingSchedule?> ScheduleAsync(Guid locationId, CancellationToken t);
    Task<BillingSchedule?> ScheduleForPeriodAsync(Guid locationId, DateOnly period, CancellationToken t);
    Task<IReadOnlyList<Guid>> TenantBillingLocationIdsAsync(Guid tenantId, CancellationToken t, DateOnly? scheduledMonth = null);
    Task<T> WithRoomLockAsync<T>(Guid roomId, Func<Task<T>> action, CancellationToken t);
    Task<T> WithLocationLockAsync<T>(Guid locationId, Func<Task<T>> action, CancellationToken t);
    Task<Room?> RoomAsync(Guid roomId, CancellationToken t);
    Task<Invoice?> FindAsync(Guid id, InvoiceScope scope, CancellationToken t);
    Task<Invoice?> ForPeriodAsync(Guid roomId, DateOnly period, CancellationToken t);
    Task<PagedResult<Invoice>> ListAsync(InvoiceScope scope, int page, int pageSize, Guid? roomId, CancellationToken t, InvoiceListFilter? filter = null);
    Task<IReadOnlyList<BillingOccupancy>> OccupanciesAsync(Guid roomId, DateOnly from, DateOnly to, CancellationToken t);
    Task<BillingReading?> ReadingAsync(Guid roomId, UtilityType type, DateOnly period, CancellationToken t);
    Task RecordPolicyUsageAsync(Guid[] ids, DateTimeOffset at, CancellationToken t);
    Task<IReadOnlyList<InvoiceAdjustmentDecision>> DraftCorrectionsAsync(Guid invoiceId, CancellationToken t);
    Task<bool> HasPendingAdjustmentsAsync(Guid invoiceId, CancellationToken t);
    Task<decimal> PrepaidRentAsync(Invoice invoice, CancellationToken t) => Task.FromResult(0m);
    void Add(object entity);
    void Audit(Guid actor, string action, Guid invoiceId, DateTimeOffset at);
    void RemoveLines(Invoice invoice);
}
