using BHome.Application.StaffOperations;
using BHome.Application.PropertyManagement;
using BHome.Domain.Billing;
using BHome.Domain.IdentityAccess;
using BHome.Domain.IncidentMaintenance;
using BHome.Domain.PropertyManagement;
using BHome.Domain.StaffOperations;
using BHome.Domain.TenantContracts;
using BHome.Infrastructure.IdentityAccess;
using BHome.Infrastructure.Persistence;
using BHome.Infrastructure.Persistence.Compact24;
using BHome.Infrastructure.Modules.Notifications;
using BHome.Infrastructure.Ocr;
using BHome.Application.Ocr;
using Native = BHome.Domain.Entities;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using System.Security.Cryptography;
using System.Text;

namespace BHome.Infrastructure.Modules.StaffOperations.Persistence;

internal sealed class PostgresOperationalTaskRepository(BHomePersistenceContext db,
    CompactNotificationWriter? inbox = null, ISetupWorkspaceStore? workspace = null) : IOperationalTaskRepository
{
    private readonly List<object> added = [];
    private readonly Dictionary<Guid, (OperationalTask Task, int Version)> tracked = [];
    private readonly Dictionary<Guid, (OperationalTaskEvidence Evidence, Guid? Submission)> trackedEvidence = [];
    private readonly Dictionary<Guid, OperationalTaskNotification> trackedNotices = [];

    public async Task<T> TransactionAsync<T>(Guid locationId, Guid actorId, Guid commandKey, Func<Task<T>> operation, CancellationToken t)
    {
        // An enclosing inspection workflow owns the Location lock and commits both records.
        if (db.Database.CurrentTransaction is not null)
        {
            var nestedResult = await operation();
            await FlushAsync(t);
            return nestedResult;
        }
        await using var tx = await db.Database.BeginTransactionAsync(t);
        // Serialize retries across targets, then share Location lock ordering with configuration/assignments.
        await db.Database.ExecuteSqlInterpolatedAsync($"SELECT pg_advisory_xact_lock(hashtextextended({"task-command:" + actorId + ":" + commandKey}, 0))", t);
        await db.Database.ExecuteSqlInterpolatedAsync($"SELECT pg_advisory_xact_lock(hashtextextended({locationId.ToString()}, 0))", t);
        try
        {
            var result = await operation();
            await FlushAsync(t); await tx.CommitAsync(t); return result;
        }
        catch (DbUpdateConcurrencyException) { throw OperationalTaskException.Conflict("stale_version"); }
        catch (DbUpdateException e) when (e.InnerException is PostgresException { SqlState: "23505" })
        { throw OperationalTaskException.Conflict("task_duplicate_command"); }
        catch (DbUpdateException e) when (e.InnerException is PostgresException { SqlState: "23503" or "23514" })
        { throw OperationalTaskException.Conflict("task_dependency_conflict"); }
        catch (CaptureConflictException) { throw OperationalTaskException.Conflict("task_duplicate_command"); }
        catch (PostgresException e) when (e.SqlState == "23505")
        { throw OperationalTaskException.Conflict("task_duplicate_command"); }
        catch (PostgresException e) when (e.SqlState is "23503" or "23514")
        { throw OperationalTaskException.Conflict("task_dependency_conflict"); }
    }
    public Task<TaskLocation?> LocationAsync(Guid id, CancellationToken t) => db is Compact24DbContext compact
        ? compact.Set<BHome.Domain.Locations.Location>().AsNoTracking().Where(x => x.Id == id).Select(x => new TaskLocation(x.Id, x.IsActive)).SingleOrDefaultAsync(t)
        : db.Locations.AsNoTracking().Where(x => x.Id == id)
        .Select(x => new TaskLocation(x.Id, x.IsActive)).SingleOrDefaultAsync(t);
    public Task<string?> TargetRoomNameAsync(Guid locationId, Guid roomId, CancellationToken t) => db is Compact24DbContext compact
        ? compact.Set<BHome.Domain.PropertyManagement.Room>().AsNoTracking().Where(x => x.Id == roomId && x.LocationId == locationId).Select(x => x.RoomNumber).SingleOrDefaultAsync(t)
        : db.Set<Room>().AsNoTracking()
        .Where(x => x.Id == roomId && x.LocationId == locationId).Select(x => x.RoomNumber).SingleOrDefaultAsync(t);
    public Task<TaskTargetOption?> TargetAssetAsync(Guid locationId, Guid assetId, CancellationToken t) => db is Compact24DbContext compact
        ? compact.Set<BHome.Domain.PropertyManagement.Asset>().AsNoTracking().Where(x => x.Id == assetId && x.LocationId == locationId && x.Status != AssetStatus.Retired)
            .Select(x => new TaskTargetOption(x.Id, x.Name, x.RoomId, x.CommonArea)).SingleOrDefaultAsync(t)
        : db.Set<Asset>().AsNoTracking()
        .Where(x => x.Id == assetId && x.LocationId == locationId && x.Status != AssetStatus.Retired)
        .Select(x => new TaskTargetOption(x.Id, x.Name, x.RoomId, x.CommonArea)).SingleOrDefaultAsync(t);
    public async Task<IReadOnlyList<string>> CommonAreasAsync(Guid locationId, CancellationToken t) => db is Compact24DbContext compact
        ? await compact.Set<BHome.Domain.PropertyManagement.Asset>().AsNoTracking().Where(x => x.LocationId == locationId && x.RoomId == null && x.CommonArea != null && x.Status != AssetStatus.Retired)
            .Select(x => x.CommonArea!).Distinct().OrderBy(x => x).ToArrayAsync(t)
        : await db.Set<Asset>().AsNoTracking()
        .Where(x => x.LocationId == locationId && x.RoomId == null && x.CommonArea != null && x.Status != AssetStatus.Retired)
        .Select(x => x.CommonArea!).Distinct().OrderBy(x => x).ToArrayAsync(t);
    public async Task<TaskPage<TaskTargetOption>> TargetAssetsAsync(Guid locationId, Guid? roomId, string? commonArea, string? search, int page, int pageSize, CancellationToken t)
    {
        if (db is Compact24DbContext compact)
        {
            var nativeRows = compact.Set<BHome.Domain.PropertyManagement.Asset>().AsNoTracking().Where(x => x.LocationId == locationId && x.RoomId == roomId && x.CommonArea == commonArea && x.Status != AssetStatus.Retired);
            if (!string.IsNullOrWhiteSpace(search)) nativeRows = nativeRows.Where(x => EF.Functions.ILike(x.Name, "%" + search.Trim() + "%"));
            var count = await nativeRows.CountAsync(t);
            var result = await nativeRows.OrderBy(x => x.Name).ThenBy(x => x.Id).Skip((page - 1) * pageSize).Take(pageSize)
                .Select(x => new TaskTargetOption(x.Id, x.Name, x.RoomId, x.CommonArea)).ToArrayAsync(t);
            return new(result, page, pageSize, count);
        }
        var rows = db.Set<Asset>().AsNoTracking().Where(x => x.LocationId == locationId && x.RoomId == roomId && x.CommonArea == commonArea && x.Status != AssetStatus.Retired);
        if (!string.IsNullOrWhiteSpace(search)) rows = rows.Where(x => EF.Functions.ILike(x.Name, "%" + search.Trim() + "%"));
        var total = await rows.CountAsync(t);
        var items = await rows.OrderBy(x => x.Name).ThenBy(x => x.Id).Skip((page - 1) * pageSize).Take(pageSize)
            .Select(x => new TaskTargetOption(x.Id, x.Name, x.RoomId, x.CommonArea)).ToArrayAsync(t);
        return new(items, page, pageSize, total);
    }
    private IQueryable<OperationalTask> EligibleMoveInTasks(IQueryable<OperationalTask> rows) => rows.Where(task =>
        task.ContractId == null || task.MeterStatus == MeterTaskStatus.Completed || task.MeterStatus == MeterTaskStatus.Cancelled ||
        !(task.Kind == OperationalTaskKind.MoveInInventory || task.Kind == OperationalTaskKind.AdHoc && task.TaskTitle.StartsWith("Bàn giao vào phòng")) ||
        db.Set<Contract>().Any(c => c.Id == task.ContractId && c.Status == ContractStatus.Active));

    public Task<OperationalTask?> FindAsync(Guid id, CancellationToken t) => db is Compact24DbContext compact
        ? NativeOperationalTaskPersistence.FindAsync(compact, id, t)
        : EligibleMoveInTasks(db.Set<OperationalTask>().AsNoTracking()).SingleOrDefaultAsync(x => x.Id == id, t);
    public async Task<MeterTaskStatus?> MoveInMainTaskStatusAsync(Guid contractId, CancellationToken t) =>
        db is Compact24DbContext compact
        ? (await NativeOperationalTaskPersistence.Roots(compact).Where(x => x.TaskType == "GENERAL" && x.ContractId == contractId && x.Title != null && x.Title.StartsWith("Bàn giao vào phòng")).ToArrayAsync(t))
            .Select(NativeCaptureReads.Task).Where(x => x.Kind == OperationalTaskKind.AdHoc).OrderBy(x => x.CreatedAt).ThenBy(x => x.Id).Select(x => (MeterTaskStatus?)x.MeterStatus).FirstOrDefault()
        : await db.Set<OperationalTask>().AsNoTracking()
            .Where(task => task.ContractId == contractId && task.Kind == OperationalTaskKind.AdHoc &&
                task.TaskTitle.StartsWith("Bàn giao vào phòng"))
            .OrderBy(task => task.CreatedAt).ThenBy(task => task.Id)
            .Select(task => (MeterTaskStatus?)task.MeterStatus)
            .FirstOrDefaultAsync(t);
    public Task<LocationAssetInventorySnapshot> OwnerConfirmedInventoryAsync(OperationalTask task, CancellationToken t)
    {
        if (db is not Compact24DbContext compact) throw OperationalTaskException.Conflict("owner_inventory_compact_required");
        return BuildOwnerConfirmedInventoryAsync(compact, task, t);
    }
    public async Task<bool> HasLocationHandoverApprovalAsync(Guid taskId, int version, CancellationToken t) =>
        db is Compact24DbContext compact
        ? (await NativeOperationalTaskPersistence.HistoryAsync(compact, taskId, t)).Any(h => h.Action == "location_asset_handover_approved" && h.TaskVersion == version)
        : await db.Set<OperationalTaskHistory>().AsNoTracking().AnyAsync(h => h.TaskId == taskId &&
            h.Action == "location_asset_handover_approved" && h.TaskVersion == version, t);
    private async Task<LocationAssetInventorySnapshot> BuildOwnerConfirmedInventoryAsync(
        Compact24DbContext compact, OperationalTask task, CancellationToken t)
    {
        var confirmed = await LocationAssetInventoryTaskFactory.BuildConfirmedSnapshotAsync(compact, workspace,
            task.RequiredLocationId, task.AssignmentId ?? Guid.Empty, task.ReadingDate, DateTimeOffset.UtcNow, t);
        return task.Kind == OperationalTaskKind.LocationAssetHandover
            ? LocationAssetInventoryTaskFactory.PreserveExistingItemIds(confirmed, task.LocationAssetInventoryJson)
            : confirmed;
    }
    public async Task<IReadOnlyList<TaskIncidentTarget>> IncidentTargetsAsync(Guid[] ids, CancellationToken t) =>
        db is Compact24DbContext compact
        ? await compact.Set<IncidentReport>().AsNoTracking().Where(x => ids.Contains(x.Id))
            .Select(x => new TaskIncidentTarget(x.Id, x.LocationId, x.RoomId, x.AssetId, x.ReporterUserId,
                x.Status == IncidentStatus.Submitted || x.Status == IncidentStatus.InProgress || x.Status == IncidentStatus.Resolved,
                x.Status == IncidentStatus.Resolved)).ToArrayAsync(t)
        : await db.Set<IncidentReport>().AsNoTracking().Where(x => ids.Contains(x.Id))
            .Select(x => new TaskIncidentTarget(x.Id, x.LocationId, x.RoomId, x.AssetId, x.ReporterId,
                x.Status == IncidentStatus.Submitted || x.Status == IncidentStatus.InProgress ||
                x.Status == IncidentStatus.Resolved, x.Status == IncidentStatus.Resolved)).ToArrayAsync(t);
    public async Task<bool> IncidentsResolvedAsync(Guid[] incidentIds, CancellationToken t)
    {
        var ids = incidentIds.Distinct().ToArray();
        if (db is Compact24DbContext compact)
            return ids.Length == 0 || await compact.Set<IncidentReport>().AsNoTracking().CountAsync(x => ids.Contains(x.Id) && x.Status == IncidentStatus.Resolved, t) == ids.Length;
        return ids.Length == 0 || await db.Set<IncidentReport>().AsNoTracking()
            .CountAsync(x => ids.Contains(x.Id) && x.Status == IncidentStatus.Resolved, t) == ids.Length;
    }
    public async Task NotifyMoveInInventoryCompletedAsync(OperationalTask task, Guid actor, CancellationToken t)
    {
        if (inbox is null) return;
        foreach (var owner in (await OwnersAsync(t)).Where(x => x != actor))
            await inbox.Emit(owner, Roles.Owner, task.RequiredLocationId,
                $"move-in-inventory-completed:{task.Id:N}:{owner:N}",
                "MOVE_IN_INVENTORY_COMPLETED", "OperationalTask", "Kiểm kê trước nhận phòng đã hoàn thành",
                $"Công việc kiểm kê {task.TargetLabel ?? task.TaskTitle} đã hoàn thành. Mở công việc để xem các mục đã kiểm và sự cố liên quan.",
                "OperationalTask", task.Id, t);
    }
    public Task<TaskResponsibility?> ResponsibilityAsync(Guid locationId, DateOnly date, CancellationToken t) =>
        db is Compact24DbContext compact
        ? NativeOperationalTaskPersistence.Assignments(compact, date).Where(a => a.LocationId == locationId)
            .Select(a => new TaskResponsibility(a.AssignmentId, a.StaffUserId)).SingleOrDefaultAsync(t)
        : (from assignment in db.StaffLocationAssignments.AsNoTracking()
           join staff in db.Users on assignment.StaffUserId equals staff.Id
           where assignment.LocationId == locationId && assignment.StartDate <= date && assignment.EndDate >= date && staff.IsActive &&
               db.UserRoles.Any(ur => ur.UserId == staff.Id && db.Roles.Any(role => role.Id == ur.RoleId && role.Name == Roles.Staff)) &&
               EligibleStaff(date).Contains(staff.Id)
           select new TaskResponsibility(assignment.Id, staff.Id)).SingleOrDefaultAsync(t);

    public Task<TaskResponsibility?> StaffAtLocationAsync(Guid locationId, Guid staffId, DateOnly date, CancellationToken t) =>
        db is Compact24DbContext compact
        ? NativeOperationalTaskPersistence.Assignments(compact, date).Where(a => a.LocationId == locationId && a.StaffUserId == staffId)
            .Select(a => new TaskResponsibility(a.AssignmentId, a.StaffUserId)).FirstOrDefaultAsync(t)
        : (from assignment in db.StaffLocationAssignments.AsNoTracking()
           join staff in db.Users on assignment.StaffUserId equals staff.Id
           where assignment.LocationId == locationId && staff.Id == staffId && staff.IsActive &&
               assignment.StartDate <= date && assignment.EndDate >= date &&
               EligibleStaff(date).Contains(staff.Id) &&
               db.UserRoles.Any(ur => ur.UserId == staff.Id &&
                   db.Roles.Any(role => role.Id == ur.RoleId && role.Name == Roles.Staff))
           select new TaskResponsibility(assignment.Id, staff.Id)).FirstOrDefaultAsync(t);

    public Task<Guid?> MoveOutInspectionStaffAsync(Guid contractId, CancellationToken t) =>
        db is Compact24DbContext compact
        ? compact.Database.SqlQuery<Guid?>($"SELECT (move_out->'current'->>'inspectionStaffId')::uuid AS \"Value\" FROM contracts WHERE id={contractId}").SingleOrDefaultAsync(t)
        : db.Set<ContractMoveOut>().AsNoTracking().Where(move => move.ContractId == contractId)
            .Select(move => move.InspectionStaffId).SingleOrDefaultAsync(t);

    public async Task<Guid[]> EnsureMoveOutFinalMeterTasksAsync(OperationalTask inspectionTask,
        Guid staffId, DateOnly date, CancellationToken t)
    {
        if (db is not Compact24DbContext compact || inspectionTask.ContractId is not { } contractId ||
            inspectionTask.TargetRoomId is not { } roomId ||
            inspectionTask.MeterStatus != MeterTaskStatus.InProgress ||
            inspectionTask.AssignedStaffUserId != staffId)
            throw OperationalTaskException.Conflict("move_out_task_not_started");

        var approved = await compact.Database.SqlQuery<bool>($"""
            SELECT EXISTS(SELECT 1 FROM contracts c JOIN rooms r ON r.id=c.room_id
                WHERE c.id={contractId} AND c.room_id={roomId} AND r.location_id={inspectionTask.RequiredLocationId}
                AND c.status={(short)ContractStatus.Active} AND (c.move_out->'current'->>'status')::int={(int)MoveOutStatus.Approved}
                AND (c.move_out->'current'->>'proposedDate')::date<={date}) AS "Value"
            """).SingleAsync(t);
        if (!approved) throw OperationalTaskException.Conflict("approved_contract_move_out_required");

        var meters = await compact.Set<BHome.Domain.Billing.Meter>().AsNoTracking()
            .Where(m => m.RoomId == roomId && m.IsActive && m.InstalledOn <= date)
            .OrderBy(m => m.UtilityType).ThenBy(m => m.Id).ToArrayAsync(t);
        var existing = (await NativeOperationalTaskPersistence.Roots(compact).Where(x => x.ContractId == contractId && x.MeterId != null && x.TaskType == "METER_READ").ToArrayAsync(t))
            .Select(NativeCaptureReads.Task).Where(task => task.Purpose == ReadingPurpose.Final && task.ReadingDate == date).ToArray();

        var result = new List<Guid>(meters.Length);
        foreach (var meter in meters)
        {
            var matches = existing.Where(task => task.MeterId == meter.Id).ToArray();
            if (matches.Length > 1) throw OperationalTaskException.Conflict("duplicate_final_meter_task");
            if (matches.Length == 1)
            {
                if (matches[0].MeterStatus == MeterTaskStatus.Cancelled)
                    throw OperationalTaskException.Conflict("final_meter_task_cancelled");
                result.Add(matches[0].Id);
                continue;
            }

            // Stable per contract/meter/local-day ID plus the enclosing Location
            // transaction lock make repeated opens and concurrent retries safe.
            var identity = $"contract-meter-final:{contractId:N}:{meter.Id:N}:{date:yyyy-MM-dd}";
            var id = new Guid(SHA256.HashData(Encoding.UTF8.GetBytes(identity)).AsSpan(0, 16));
            Add(new OperationalTask(id)
            {
                Kind = OperationalTaskKind.MeterReading,
                RequiredLocationId = inspectionTask.RequiredLocationId,
                MeterId = meter.Id,
                ContractId = contractId,
                TaskTitle = $"Chụp chỉ số {(meter.UtilityType == UtilityType.Electricity ? "điện" : "nước")} chốt trả phòng",
                Requirements = "Chụp ảnh thực tế, đối chiếu OCR và xác nhận chỉ số Final khi kiểm tra trả phòng.",
                Purpose = ReadingPurpose.Final,
                ReadingDate = date,
                AssignedStaffUserId = staffId,
                AssignmentId = inspectionTask.AssignmentId,
                AssignedAt = DateTimeOffset.UtcNow,
                EvidenceRequired = true,
                MeterStatus = MeterTaskStatus.Assigned
            });
            result.Add(id);
        }
        return result.ToArray();
    }

    private IQueryable<Guid> EligibleStaff(DateOnly date) => db is Compact24DbContext compact
        ? StaffEmploymentEligibility.EligibleIds(compact, date)
        : db.Users.Where(u => u.IsActive && db.UserRoles.Any(ur => ur.UserId == u.Id &&
            db.Roles.Any(r => r.Id == ur.RoleId && r.Name == Roles.Staff))).Select(u => u.Id);

    private IQueryable<OperationalTask> Visible(Guid? staffId, DateOnly date)
    {
        var rows = EligibleMoveInTasks(db.Set<OperationalTask>().AsNoTracking());
        if (staffId is { } staff) rows = rows.Where(task => task.Location.IsActive && EligibleStaff(date).Contains(staff) &&
            db.StaffLocationAssignments.Any(a => a.LocationId == task.RequiredLocationId && a.StaffUserId == staff && a.StartDate <= date && a.EndDate >= date) &&
            db.Users.Any(u => u.Id == staff && u.IsActive && db.UserRoles.Any(ur => ur.UserId == staff && db.Roles.Any(r => r.Id == ur.RoleId && r.Name == Roles.Staff))));
        return rows;
    }
    public async Task<TaskPage<TaskView>> ListAsync(TaskQuery query, Guid? staffId, DateOnly date, DateTimeOffset now, CancellationToken t)
    {
        if (db is Compact24DbContext compact) return await NativeOperationalTaskPersistence.ListAsync(compact, query, staffId, date, now, t);
        // Meter-specific actions remain on capture APIs; expose only the UC-10..12 work list here.
        var rows = Visible(staffId, date).Where(x => x.Kind == OperationalTaskKind.AdHoc || x.Kind == OperationalTaskKind.MoveInInventory || x.Kind == OperationalTaskKind.LocationAssetHandover);
        if (staffId is not null)
        {
            // Keep the original inventory checkpoint (history, incident links and
            // completion gates) but expose it to Staff inside the canonical
            // "Bàn giao vào phòng" job. Filter BEFORE Count/Skip/Take so a page
            // never appears empty because it contained only hidden checkpoints.
            // Owner management queries still see both underlying records.
            rows = rows.Where(task => task.Kind != OperationalTaskKind.MoveInInventory ||
                task.ContractId == null || !db.Set<OperationalTask>().Any(moveIn =>
                    moveIn.ContractId == task.ContractId &&
                    moveIn.Kind == OperationalTaskKind.AdHoc &&
                    moveIn.TaskTitle.StartsWith("Bàn giao vào phòng")));
        }
        if (staffId.HasValue)
            rows = rows.Where(x => x.Kind != OperationalTaskKind.LocationAssetHandover ||
                db.StaffLocationAssignments.Any(a => a.Id == x.AssignmentId && a.StaffUserId == staffId.Value && a.StartDate <= date && a.EndDate >= date));
        if (query.LocationId is { } location) rows = rows.Where(x => x.RequiredLocationId == location);
        if (query.RoomId is { } room) rows = rows.Where(x => x.TargetRoomId == room);
        if (query.ActionableOnly)
            rows = rows.Where(x => x.MeterStatus == MeterTaskStatus.Assigned || x.MeterStatus == MeterTaskStatus.InProgress);
        if (query.Category == TaskCategory.MoveIn)
            rows = rows.Where(x => x.Kind == OperationalTaskKind.AdHoc && x.ContractId != null && x.TaskTitle.StartsWith("Bàn giao vào phòng"));
        else if (query.Category == TaskCategory.MoveOut)
            rows = rows.Where(x => x.Kind == OperationalTaskKind.AdHoc && x.ContractId != null && x.TaskTitle.StartsWith("Kiểm tra trả phòng"));
        else if (query.Category == TaskCategory.Operational)
            rows = rows.Where(x => !(x.ContractId != null &&
                (x.Kind == OperationalTaskKind.MoveInInventory ||
                 (x.Kind == OperationalTaskKind.AdHoc &&
                  (x.TaskTitle.StartsWith("Bàn giao vào phòng") || x.TaskTitle.StartsWith("Kiểm tra trả phòng"))))));
        if (!string.IsNullOrWhiteSpace(query.Search))
        {
            var search = query.Search.Trim().ToLower();
            rows = rows.Where(x => x.TaskTitle.ToLower().Contains(search) ||
                (x.TargetLabel != null && x.TargetLabel.ToLower().Contains(search)));
        }
        if (query.RecordedStaffUserId is { } recorded) rows = rows.Where(x => x.AssignedStaffUserId == recorded);
        if (query.HasResponsibility is { } available) rows = rows.Where(task =>
            (task.Location.IsActive && db.StaffLocationAssignments.Any(a => a.LocationId == task.RequiredLocationId && a.StartDate <= date && a.EndDate >= date &&
                db.Users.Any(u => u.Id == a.StaffUserId && u.IsActive && EligibleStaff(date).Contains(u.Id) && db.UserRoles.Any(ur => ur.UserId == u.Id && db.Roles.Any(r => r.Id == ur.RoleId && r.Name == Roles.Staff))))) == available);
        if (query.Status is { } status) rows = rows.Where(x => x.MeterStatus == status);
        if (query.Priority is { } priority) rows = rows.Where(x => x.TaskPriority == priority);
        if (query.DueFrom is { } from) rows = rows.Where(x => x.DueAt >= from);
        if (query.DueTo is { } to) rows = rows.Where(x => x.DueAt <= to);
        if (query.IsOverdue is { } overdue) rows = rows.Where(x => (x.DueAt < now && x.MeterStatus != MeterTaskStatus.Completed && x.MeterStatus != MeterTaskStatus.Cancelled) == overdue);
        if (query.LatestActionable)
            rows = rows.Where(x =>
                (x.MeterStatus == MeterTaskStatus.Assigned || x.MeterStatus == MeterTaskStatus.InProgress) &&
                (x.Kind != OperationalTaskKind.MoveInInventory || x.ContractId == null));
        var count = await rows.CountAsync(t);
        var byAvailability = rows.OrderBy(x => x.Kind == OperationalTaskKind.AdHoc && x.ContractId != null &&
            x.TaskTitle.StartsWith("Kiểm tra trả phòng") && x.MeterStatus == MeterTaskStatus.Assigned && x.ReadingDate > date);
        var ordered = query.LatestActionable ? byAvailability.ThenByDescending(x => x.CreatedAt)
            : query.ActionableOnly ? byAvailability.ThenBy(x => x.MeterStatus == MeterTaskStatus.InProgress ? 0 : 1).ThenBy(x => x.CreatedAt)
            : byAvailability.ThenBy(x => x.DueAt);
        var items = await ordered.ThenBy(x => x.Id).Skip((query.Page - 1) * query.PageSize).Take(query.PageSize)
            .Select(task => new
            {
                Task = task,
                Responsible = task.Kind == OperationalTaskKind.AdHoc && task.ContractId != null && task.TaskTitle.StartsWith("Kiểm tra trả phòng")
                    ? (task.MeterStatus == MeterTaskStatus.Assigned
                        ? (staffId != null && !db.Set<ContractMoveOut>().Any(move => move.ContractId == task.ContractId && move.InspectionStaffId != null && move.InspectionStaffId != staffId)
                            ? staffId : (Guid?)null)
                        : task.AssignedStaffUserId)
                    : db.StaffLocationAssignments.Where(a => task.Location.IsActive && a.LocationId == task.RequiredLocationId && a.StartDate <= date && a.EndDate >= date &&
                    db.Users.Any(u => u.Id == a.StaffUserId && u.IsActive && EligibleStaff(date).Contains(u.Id) && db.UserRoles.Any(ur => ur.UserId == u.Id && db.Roles.Any(r => r.Id == ur.RoleId && r.Name == Roles.Staff))))
                    .Select(a => (Guid?)a.StaffUserId).SingleOrDefault()
            }).ToArrayAsync(t);
        return new(items.Select(x => new TaskView(x.Task.Id, x.Task.RequiredLocationId, x.Task.Kind.ToString(), x.Task.TaskTitle, x.Task.Requirements,
            x.Task.TaskPriority.ToString(), x.Task.DueAt, x.Task.EvidenceRequired, x.Task.MeterStatus.ToString(), x.Task.IsOverdue(now), x.Responsible,
            x.Task.AssignedStaffUserId, x.Responsible != null, x.Task.Result, x.Task.Version, x.Task.VerifiedByUserId, x.Task.VerifiedAt,
            x.Task.CreatedAt, x.Task.UpdatedAt, OperationalTaskService.TargetView(x.Task),
            NotYetDue: OperationalTaskService.IsNotYetDue(x.Task, date),
            AvailableOn: x.Task.Kind == OperationalTaskKind.AdHoc && x.Task.ContractId is { } contractId && x.Task.Id == ContractHandoverTaskIds.MoveOut(contractId)
                ? x.Task.ReadingDate : null)).ToArray(), query.Page, query.PageSize, count);
    }
    public async Task<TaskPage<TaskHistoryView>> HistoryAsync(Guid taskId, int page, int size, CancellationToken t)
    {
        if (db is Compact24DbContext compact)
        {
            var entries = await NativeOperationalTaskPersistence.HistoryAsync(compact, taskId, t);
            return new(entries.OrderByDescending(x => x.OccurredAt).ThenByDescending(x => x.Id)
                .Skip((page - 1) * size).Take(size).ToArray(), page, size, entries.Length);
        }
        var rows = db.Set<OperationalTaskHistory>().AsNoTracking().Where(x => x.TaskId == taskId);
        var count = await rows.CountAsync(t);
        var items = await rows.OrderByDescending(x => x.OccurredAt).ThenByDescending(x => x.Id).Skip((page - 1) * size).Take(size)
            .Select(x => new TaskHistoryView(x.Id, x.ActorId, x.Action, x.Note, x.ChangesJson, x.ResponsibleStaffUserId, x.OccurredAt, x.WasOverdue, x.TaskVersion)).ToArrayAsync(t);
        return new(items, page, size, count);
    }
    public async Task<IReadOnlyList<TaskActorView>> ActorsAsync(Guid taskId, CancellationToken t)
    {
        if (db is Compact24DbContext compact)
        {
            var ids = (await NativeOperationalTaskPersistence.HistoryAsync(compact, taskId, t)).Select(x => x.ActorId).Distinct().ToArray();
            return await db.Users.AsNoTracking().Where(x => ids.Contains(x.Id))
                .Select(x => new TaskActorView(x.Id, EF.Property<string>(x, "full_name") ?? x.Email ?? x.UserName ?? x.Id.ToString()))
                .OrderBy(x => x.DisplayName).ToArrayAsync(t);
        }
        var actorIds = db.Set<OperationalTaskHistory>().AsNoTracking().Where(x => x.TaskId == taskId)
            .Select(x => x.ActorId).Distinct();
        var entity = db.Model.FindEntityType(typeof(User));
        if (entity?.FindProperty("full_name") is not null)
            return await db.Users.AsNoTracking().Where(x => actorIds.Contains(x.Id))
                .Select(x => new TaskActorView(x.Id,
                    EF.Property<string>(x, "full_name") ?? x.Email ?? x.UserName ?? x.Id.ToString()))
                .OrderBy(x => x.DisplayName).ToArrayAsync(t);
        return await db.Users.AsNoTracking().Where(x => actorIds.Contains(x.Id))
            .Select(x => new TaskActorView(x.Id, x.Email ?? x.UserName ?? x.Id.ToString()))
            .OrderBy(x => x.DisplayName).ToArrayAsync(t);
    }
    public Task<OperationalTaskCommand?> CommandAsync(Guid actorId, Guid key, CancellationToken t) =>
        db is Compact24DbContext compact ? NativeOperationalTaskPersistence.CommandAsync(compact, actorId, key, t)
        : db.Set<OperationalTaskCommand>().AsNoTracking().SingleOrDefaultAsync(x => x.ActorId == actorId && x.Key == key, t);
    public async Task<IReadOnlyList<OperationalTaskEvidence>> EvidenceAsync(Guid taskId, CancellationToken t)
    {
        if (db is not Compact24DbContext compact)
            return await db.Set<OperationalTaskEvidence>().Where(x => x.TaskId == taskId).OrderBy(x => x.CreatedAt).ToArrayAsync(t);
        var rows = await NativeOperationalTaskPersistence.EvidenceAsync(compact, taskId, t);
        if (db.Database.CurrentTransaction is not null)
            foreach (var row in rows)
                if (!trackedEvidence.ContainsKey(row.Id)) trackedEvidence.Add(row.Id, (row, row.SubmissionId));
        return rows.Select(row => trackedEvidence.TryGetValue(row.Id, out var existing) ? existing.Evidence : row).ToArray();
    }
    public async Task<IReadOnlyList<Guid>> OwnersAsync(CancellationToken t) => db is Compact24DbContext
        ? await db.Users.AsNoTracking().Where(u => u.IsActive && EF.Property<string[]>(u, "roles").Contains(Roles.Owner)).Select(u => u.Id).ToArrayAsync(t)
        : await db.Users.AsNoTracking().Where(u => u.IsActive &&
        db.UserRoles.Any(ur => ur.UserId == u.Id && db.Roles.Any(r => r.Id == ur.RoleId && r.Name == Roles.Owner))).Select(u => u.Id).ToArrayAsync(t);
    public async Task<TaskPage<TaskNotificationView>> NotificationsAsync(Guid userId, Guid? staffId, DateOnly date, int page, int size, CancellationToken t)
    {
        if (db is Compact24DbContext compact)
        {
            var ids = await NativeOperationalTaskPersistence.Visible(compact, staffId, date).Select(x => x.Id).ToArrayAsync(t);
            var notices = (await NativeOperationalTaskPersistence.NoticeRows(compact, userId).ToArrayAsync(t))
                .Select(NativeOperationalTaskPersistence.Notice).Where(n => ids.Contains(n.TaskId)).ToArray();
            return new(notices.OrderByDescending(x => x.CreatedAt).ThenBy(x => x.Id).Skip((page - 1) * size).Take(size)
                .Select(x => new TaskNotificationView(x.Id, x.TaskId, x.Event, x.CreatedAt, x.ReadAt)).ToArray(), page, size, notices.Length);
        }
        var visibleIds = Visible(staffId, date).Select(task => task.Id);
        var rows = db.Set<OperationalTaskNotification>().AsNoTracking().Where(n => n.RecipientUserId == userId && visibleIds.Contains(n.TaskId));
        var count = await rows.CountAsync(t);
        var items = await rows.OrderByDescending(x => x.CreatedAt).ThenBy(x => x.Id).Skip((page - 1) * size).Take(size)
            .Select(x => new TaskNotificationView(x.Id, x.TaskId, x.Event, x.CreatedAt, x.ReadAt)).ToArrayAsync(t);
        return new(items, page, size, count);
    }
    public async Task<OperationalTaskNotification?> NotificationAsync(Guid id, Guid recipient, CancellationToken t)
    {
        if (db is not Compact24DbContext compact)
            return await db.Set<OperationalTaskNotification>().SingleOrDefaultAsync(x => x.Id == id && x.RecipientUserId == recipient, t);
        var row = await NativeOperationalTaskPersistence.NoticeRows(compact, recipient).SingleOrDefaultAsync(x => x.Id == id, t);
        if (row is null) return null;
        var notice = NativeOperationalTaskPersistence.Notice(row);
        if (notice.ReadAt is null) trackedNotices[notice.Id] = notice;
        return notice;
    }
    public async Task FlushAsync(CancellationToken t)
    {
        if (db is not Compact24DbContext compact) { await db.SaveChangesAsync(t); return; }
        await using var owned = db.Database.CurrentTransaction is null ? await db.Database.BeginTransactionAsync(t) : null;
        try
        {
            foreach (var root in added.OfType<OperationalTask>())
                await NativeCaptureWrites.TaskAsync(compact, root, true, 0, t);
            foreach (var root in tracked.Values)
                if (root.Task.Version != root.Version)
                    await NativeCaptureWrites.TaskAsync(compact, root.Task, false, root.Version, t);
            foreach (var item in trackedEvidence.Values)
                if (item.Evidence.SubmissionId != item.Submission)
                    await NativeOperationalTaskPersistence.WriteEvidenceAsync(compact, item.Evidence, false, t);
            foreach (var item in added)
                switch (item)
                {
                    case OperationalTask: break;
                    case OperationalTaskHistory history: await NativeAssignmentReconciliation.TaskHistoryAsync(compact, history, t); break;
                    case OperationalTaskNotification notice: await NativeAssignmentReconciliation.TaskNoticeAsync(compact, notice, t); break;
                    case OperationalTaskEvidence evidence: await NativeOperationalTaskPersistence.WriteEvidenceAsync(compact, evidence, true, t); break;
                    case OperationalTaskCommand command: await NativeOperationalTaskPersistence.WriteTechnicalAsync(compact, command, false, t); break;
                    case SecurityAuditRecord audit: await NativeCaptureWrites.AuditAsync(compact, audit, t); break;
                    default: throw new InvalidOperationException("Unsupported task persistence record.");
                }
            foreach (var notice in trackedNotices.Values.Where(n => n.ReadAt != null))
                await NativeOperationalTaskPersistence.MarkNoticeAsync(compact, notice, t);
            // Enclosing contract workflows can still have pending tracked records during the transition.
            if (db.ChangeTracker.HasChanges()) await db.SaveChangesAsync(t);
            if (owned is not null) await owned.CommitAsync(t);
        }
        finally { added.Clear(); tracked.Clear(); trackedEvidence.Clear(); trackedNotices.Clear(); }
    }
    public void Add(object entity) { if (db is Compact24DbContext) added.Add(entity); else db.Add(entity); }
    public void Track(OperationalTask task)
    {
        if (db is Compact24DbContext)
        {
            if (tracked.TryGetValue(task.Id, out var existing) && !ReferenceEquals(existing.Task, task))
                throw OperationalTaskException.Conflict("task_changes_not_flushed");
            tracked.TryAdd(task.Id, (task, task.Version));
            return;
        }
        // Consecutive inspection start/submit commands have flushed the previous root.
        // Replace that unchanged instance with the row re-read under the enclosing lock.
        var previous = db.ChangeTracker.Entries<OperationalTask>().SingleOrDefault(entry => entry.Entity.Id == task.Id);
        if (previous is not null && !ReferenceEquals(previous.Entity, task))
        {
            if (previous.State != EntityState.Unchanged) throw OperationalTaskException.Conflict("task_changes_not_flushed");
            previous.State = EntityState.Detached;
        }
        db.Attach(task);
    }
    public void Audit(Guid actorId, string action, Guid taskId, DateTimeOffset now) => Add(new SecurityAuditRecord
    { UserId = actorId, Event = action, TargetType = "OperationalTask", TargetId = taskId, Succeeded = true, OccurredAt = now });
}
