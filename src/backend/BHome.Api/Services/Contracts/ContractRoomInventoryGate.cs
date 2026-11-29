namespace BHome.Application.Contracts;

// The live Owner inventory snapshot, not a client-provided flag, determines eligibility.
public interface IContractRoomInventoryGate
{
    Task<bool> IsConfirmedAsync(Guid roomId, CancellationToken token);
    Task<IReadOnlySet<Guid>> ConfirmedRoomIdsAsync(Guid locationId, IReadOnlyCollection<Guid> roomIds, CancellationToken token);
}
