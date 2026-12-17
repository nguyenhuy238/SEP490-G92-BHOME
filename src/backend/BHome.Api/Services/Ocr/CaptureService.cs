using BHome.Application.IdentityAccess;
using BHome.Application.Contracts;
using BHome.Domain.IdentityAccess;

namespace BHome.Application.Ocr;

// HTTP-independent entry point. Repository queries also scope every lookup and re-read under locks.
public sealed class CaptureService(ICaptureRepository repository, ICurrentUser user,
    BHome.Application.PropertyManagement.PropertyService properties, IContractRoomInventoryGate inventoryGate)
{
    private Task<T> Allow<T>(string[] roles, Func<Task<T>> work)
    {
        if (user.UserId is null || !roles.Any(user.IsInRole)) throw new OcrAccessException();
        return work();
    }
    private static readonly string[] Operators = [Roles.Owner, Roles.Staff];
    public Task<IReadOnlyList<NamedResource>> LocationsAsync(CancellationToken t) => Allow(Operators, () => repository.LocationsAsync(t));
    public Task<IReadOnlyList<NamedResource>> RoomsAsync(Guid id, CancellationToken t) => Allow<IReadOnlyList<NamedResource>>(Operators, async () =>
    {
        var rooms = await repository.RoomsAsync(id, t);
        if (rooms.Count == 0) return rooms;
        var confirmed = await inventoryGate.ConfirmedRoomIdsAsync(id, rooms.Select(room => room.Id).ToArray(), t);
        return rooms.Select(room => room with { OwnerInventoryConfirmed = confirmed.Contains(room.Id) }).ToArray();
    });
    public Task<IReadOnlyList<NamedResource>> StaffAsync(CancellationToken t) => Allow([Roles.Owner], () => repository.StaffAsync(t));
    public Task<IdResult> CreateStaffAsync(StaffInput x, CancellationToken t) => Allow([Roles.Owner], () => repository.CreateStaffAsync(x, t));
    public Task<IdResult> CreateLocationAsync(LocationInput x, CancellationToken t) => Allow([Roles.Owner], async () =>
        new IdResult((await properties.SaveLocationAsync(null, new(x.Name, x.Address), t)).Id));
    public Task<IdResult> CreateResidentAsync(ResidentInput x, CancellationToken t) => Allow(Operators, () => repository.CreateResidentAsync(x, t));
    public Task<IReadOnlyList<ResidentSummary>> ResidentsAsync(Guid id, CancellationToken t) => Allow(Operators, () => repository.ResidentsAsync(id, t));
    public Task<ConfirmedIdentityView> ConfirmedIdentityAsync(Guid id, CancellationToken t)
        => Allow([Roles.Staff], () => repository.ConfirmedIdentityAsync(id, t));
    public Task<IdentityConfirmationResult> ConfirmIdentityAsync(Guid id, IdentityConfirmation x, CancellationToken t, DateTimeOffset? expectedConfirmedAt = null)
        => Allow([Roles.Staff], () => { if (!x.HumanConfirmed) throw new CaptureValidationException("human_confirmation_required"); return repository.ConfirmIdentityAsync(id, x, t, expectedConfirmedAt); });
    public Task<IdResult> CreateMeterAsync(MeterInput x, CancellationToken t) => Allow([Roles.Owner], () => repository.CreateMeterAsync(x, t));
    public Task<IReadOnlyList<NamedResource>> MetersAsync(Guid id, CancellationToken t) => Allow(Operators, () => repository.MetersAsync(id, t));
    public Task<IdResult> CreateTaskAsync(MeterTaskInput x, CancellationToken t) => Allow([Roles.Owner], () => repository.CreateTaskAsync(x, t));
    public Task<IReadOnlyList<MeterTaskSummary>> TasksAsync(CancellationToken t, MeterTaskQuery? q = null) => Allow(Operators, () =>
    {
        if (q is not null && (q.Page < 1 || q.Page > int.MaxValue / 100 || q.Status is { } status && !Enum.IsDefined(status))) throw new CaptureValidationException("invalid_meter_task_filter");
        return repository.TasksAsync(t, q);
    });
    public Task<MeterTaskSummary> TaskAsync(Guid id, CancellationToken t) => Allow(Operators, () => repository.TaskAsync(id, t));
    public Task<ConfirmedReading> ReadingAsync(Guid id, CancellationToken t) => Allow(Operators, () => repository.ReadingAsync(id, t));
    public Task<IdResult> UploadEvidenceAsync(Guid id, Stream stream, CancellationToken t) => Allow([Roles.Staff], () => repository.UploadEvidenceAsync(id, stream, t));
    public Task<ConfirmedReading> ConfirmMeterAsync(Guid id, MeterConfirmation x, CancellationToken t)
        => Allow([Roles.Staff], () => { if (!x.HumanConfirmed) throw new CaptureValidationException("human_confirmation_required"); return repository.ConfirmMeterAsync(id, x, t); });
    public async Task CopyEvidenceAsync(Guid id, Stream stream, CancellationToken t)
    {
        await Allow(Operators, async () => { await repository.CopyEvidenceAsync(id, stream, t); return true; });
    }
}
