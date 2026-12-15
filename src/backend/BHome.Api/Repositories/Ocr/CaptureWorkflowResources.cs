using BHome.Application.IdentityAccess;
using BHome.Application.Ocr;
using BHome.Domain.TenantContracts;
using BHome.Infrastructure.Persistence;
using BHome.Infrastructure.Persistence.Compact24;
using Microsoft.EntityFrameworkCore;

namespace BHome.Infrastructure.Ocr;

internal sealed class CaptureWorkflowResources(BHomePersistenceContext db, CaptureScope scope) : IOcrWorkflowResources
{
    public async Task<OcrWorkflowResource?> FindIdentityAsync(Guid id, CancellationToken token)
    {
        try
        {
            if (db is Compact24DbContext compact)
                return await (from r in compact.Set<BHome.Domain.TenantContracts.Resident>()
                              join room in scope.NativeRooms on r.CurrentRoomId equals (Guid?)room.Id
                              where r.Id == id
                              select new OcrWorkflowResource(new ResourceScope(room.LocationId, null),
                                  r.VerificationStatus == IdentityVerificationStatus.Pending)).SingleOrDefaultAsync(token);
            return await db.Set<Resident>().Where(r => r.Id == id && scope.VisibleRooms.Any(room => room.Id == r.RoomId))
            .Select(r => new OcrWorkflowResource(new ResourceScope(r.Room.LocationId, null),
                r.VerificationStatus == IdentityVerificationStatus.Pending)).SingleOrDefaultAsync(token);
        }
        catch (Npgsql.NpgsqlException) { throw new BHome.Application.Common.IntegrationUnavailableException("OCR resource lookup"); }
        // EF Core wraps transient connection failures when retry-on-failure is disabled.
        catch (InvalidOperationException ex) when (ex.InnerException is Npgsql.NpgsqlException)
        { throw new BHome.Application.Common.IntegrationUnavailableException("OCR resource lookup"); }
    }
}
