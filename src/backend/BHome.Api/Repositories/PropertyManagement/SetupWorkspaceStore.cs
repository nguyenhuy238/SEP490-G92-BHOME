using System.Security.Cryptography;
using System.Text.Json;
using BHome.Application.PropertyManagement;
using BHome.Application.Storage;
using BHome.Domain.PropertyManagement;
using BHome.Domain.TenantContracts;
using BHome.Infrastructure.Modules.Notifications;
using BHome.Infrastructure.Modules.StaffOperations.Persistence;
using BHome.Infrastructure.Persistence.Compact24;
using Microsoft.EntityFrameworkCore;
using Native = BHome.Domain.Entities;

namespace BHome.Infrastructure.Modules.PropertyManagement.Persistence;

internal sealed class SetupWorkspaceStore(Compact24DbContext db, CompactNotificationWriter sql, IObjectStorage storage) : ISetupWorkspaceStore
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private readonly Dictionary<Asset, int> assetVersions = new();
    public async Task<SetupPage> PageAsync(Guid? locationId, string kind, Guid? assetId, int page, int pageSize, CancellationToken t)
    {
        if (page is < 1 or > 1000000 || pageSize is < 1 or > 100) throw new PropertyException(400, "invalid_pagination");
        const string filter = "(@location IS NULL OR location_id=@location) AND task_type='SYSTEM_JOB' AND task_data->>'recordType'=@kind AND (@asset IS NULL OR task_data->'document'->'data'->>'assetId'=@assetText)";
        var total = await sql.Scalar<long>("SELECT count(*) FROM operational_tasks WHERE " + filter, t,
            ("location", locationId), ("kind", "Setup" + kind), ("asset", assetId), ("assetText", assetId?.ToString() ?? ""));
        await using var command = await sql.Command("SELECT task_data->'document' FROM operational_tasks WHERE " + filter + " ORDER BY id OFFSET @skip LIMIT @take", t,
            ("location", locationId), ("kind", "Setup" + kind), ("asset", assetId), ("assetText", assetId?.ToString() ?? ""),
            ("skip", checked((page - 1) * pageSize)), ("take", pageSize));
        await using var reader = await command.ExecuteReaderAsync(t);
        var items = new List<SetupDocument>();
        while (await reader.ReadAsync(t)) items.Add(JsonSerializer.Deserialize<SetupDocument>(reader.GetString(0), Json)!);
        return new(items, page, pageSize, checked((int)total));
    }

    public async Task AuditAsync(Guid locationId, Guid targetId, Guid actor, string action, CancellationToken t)
    {
        await sql.Execute("""
            INSERT INTO notifications(id,record_kind,actor_user_id,location_id,event_key,notification_type,
                related_entity_type,related_entity_id,event_data,event_at,delivery_history)
            VALUES(@id,'AUDIT',@actor,@location,@key,@action,'SetupDocument',@target,'{"succeeded":true}'::jsonb,@now,'[]')
            """, t, ("id", Guid.NewGuid()), ("actor", actor), ("location", locationId), ("key", "setup-audit:" + Guid.NewGuid()),
            ("action", action), ("target", targetId), ("now", sql.Now));
    }
    public async Task<T> TransactionAsync<T>(Guid locationId, Func<Task<T>> work, CancellationToken t)
    {
        if (db.Database.CurrentTransaction is not null) return await work();
        await using var tx = await db.Database.BeginTransactionAsync(t);
        await db.Database.ExecuteSqlInterpolatedAsync($"SELECT pg_advisory_xact_lock(hashtextextended({locationId.ToString()},0))", t);
        if (!await db.Set<BHome.Domain.Locations.Location>().AsNoTracking().AnyAsync(l => l.Id == locationId && l.IsActive, t)) throw new PropertyException(409, "location_inactive_or_missing");
        try
        {
            var value = await work(); await db.SaveChangesAsync(t); await tx.CommitAsync(t); return value;
        }
        catch (DbUpdateConcurrencyException) { throw new PropertyException(409, "stale_version"); }
        catch (Npgsql.PostgresException e) when (e.SqlState is "23505" or "23514" or "40001" or "40P01")
        { throw new PropertyException(409, "setup_concurrent_or_invalid_operation"); }
        catch (DbUpdateException e) when (e.InnerException is Npgsql.PostgresException { SqlState: "23505" or "23514" })
        { throw new PropertyException(409, "setup_concurrent_or_invalid_operation"); }
    }
    public async Task<SetupDocument?> GetAsync(Guid id, string kind, CancellationToken t)
    {
        var value = await sql.Scalar<string>("SELECT task_data->'document' FROM operational_tasks WHERE id=@id AND task_type='SYSTEM_JOB' AND task_data->>'recordType'=@kind", t,
            ("id", id), ("kind", "Setup" + kind));
        return value is null ? null : JsonSerializer.Deserialize<SetupDocument>(value, Json);
    }
    public async Task<IReadOnlyList<SetupDocument>> ListAsync(Guid locationId, string kind, CancellationToken t)
    {
        await using var cmd = await sql.Command("SELECT task_data->'document' FROM operational_tasks WHERE location_id=@location AND task_type='SYSTEM_JOB' AND task_data->>'recordType'=@kind ORDER BY id LIMIT 1001", t,
            ("location", locationId), ("kind", "Setup" + kind));
        await using var reader = await cmd.ExecuteReaderAsync(t); var items = new List<SetupDocument>();
        while (await reader.ReadAsync(t)) items.Add(JsonSerializer.Deserialize<SetupDocument>(reader.GetString(0), Json)!);
        if (items.Count > 1000) throw new PropertyException(409, "setup_workspace_page_limit");
        return items;
    }
    public async Task<IReadOnlyList<SetupDocument>> HistoryAsync(Guid id, string kind, CancellationToken t)
    {
        await using var cmd = await sql.Command("""
            SELECT revision->'document',revision->>'actorId'
            FROM operational_tasks task CROSS JOIN LATERAL jsonb_array_elements(task.history) revision
            WHERE task.id=@id AND task.task_type='SYSTEM_JOB' AND task.task_data->>'recordType'=@kind
              AND revision->'document'->>'id'=@documentId
            ORDER BY (revision->'document'->>'version')::integer
            """, t, ("id", id), ("kind", "Setup" + kind), ("documentId", id.ToString()));
        await using var reader = await cmd.ExecuteReaderAsync(t);
        var revisions = new List<SetupDocument>();
        while (await reader.ReadAsync(t))
        {
            var revision = JsonSerializer.Deserialize<SetupDocument>(reader.GetString(0), Json)!;
            revisions.Add(revision with { RecordedBy = Guid.TryParse(reader.IsDBNull(1) ? null : reader.GetString(1), out var actor) ? actor : null });
        }
        return revisions;
    }
    public async Task<SetupDocument> SaveAsync(Guid id, Guid locationId, string kind, string status, object data, int expectedVersion, Guid actor, CancellationToken t)
    {
        var before = await GetAsync(id, kind, t);
        if (before is null ? expectedVersion != 0 : before.Version != expectedVersion || before.LocationId != locationId)
            throw new PropertyException(409, "stale_version");
        var payload = JsonSerializer.SerializeToNode(data, Json) as System.Text.Json.Nodes.JsonObject ?? throw new PropertyException(400, "invalid_setup_document");
        payload.Remove("expectedVersion");
        var doc = new SetupDocument(id, locationId, kind, status, expectedVersion + 1, JsonSerializer.SerializeToElement(payload, Json), sql.Now, actor);
        var json = JsonSerializer.Serialize(new { recordType = "Setup" + kind, document = doc }, Json);
        var history = JsonSerializer.Serialize(new[] { new { actorId = actor, occurredAt = sql.Now, action = status, document = doc } }, Json);
        if (before is null)
            await sql.Execute("""
                INSERT INTO operational_tasks(id,task_type,location_id,source_key,title,status,task_data,history,version)
                VALUES(@id,'SYSTEM_JOB',@location,@key,@kind,@status,@json::jsonb,@history::jsonb,@version)
                """, t, ("id", id), ("location", locationId), ("key", $"setup:{kind}:{id:N}"), ("kind", kind), ("status", status),
                ("json", json), ("history", history), ("version", doc.Version));
        else if (await sql.Execute("""
                UPDATE operational_tasks SET task_data=@json::jsonb,history=history||@history::jsonb,status=@status,version=version+1
                WHERE id=@id AND version=@expected
                """, t, ("id", id), ("json", json), ("history", history), ("status", status), ("expected", expectedVersion)) != 1)
            throw new PropertyException(409, "stale_version");
        if (kind == "RoomNoAssets" && db.Database.CurrentTransaction is not null)
            await LocationAssetInventoryTaskFactory.RefreshOpenAsync(db, this, locationId, actor, sql.Now, t);
        return doc;
    }
    public Task RefreshLocationInventoryAsync(Guid locationId, Guid actor, CancellationToken t) =>
        LocationAssetInventoryTaskFactory.RefreshOpenAsync(db, this, locationId, actor, sql.Now, t);

    public async Task<IReadOnlyList<SetupDocument>> SaveBatchAsync(Guid locationId, IReadOnlyList<SetupDocumentWrite> documents, Guid actor, CancellationToken t)
    {
        if (documents.Count == 0) return [];
        if (documents.Count > 5000 || documents.Any(d => d.Id == Guid.Empty || d.ExpectedVersion < 0) ||
            documents.Select(d => d.Id).Distinct().Count() != documents.Count)
            throw new PropertyException(400, "invalid_setup_document_batch");
        var now = sql.Now;
        var savedDocuments = new List<SetupDocument>(documents.Count);
        var prepared = documents.Select(write =>
        {
            var payload = JsonSerializer.SerializeToNode(write.Data, Json) as System.Text.Json.Nodes.JsonObject
                ?? throw new PropertyException(400, "invalid_setup_document");
            payload.Remove("expectedVersion");
            var document = new SetupDocument(write.Id, locationId, write.Kind, write.Status, write.ExpectedVersion + 1,
                JsonSerializer.SerializeToElement(payload, Json), now, actor);
            savedDocuments.Add(document);
            return new
            {
                id = write.Id,
                location_id = locationId,
                source_key = $"setup:{write.Kind}:{write.Id:N}",
                title = write.Kind,
                status = write.Status,
                version = document.Version,
                expected_version = write.ExpectedVersion,
                task_data = JsonSerializer.SerializeToElement(new { recordType = "Setup" + write.Kind, document }, Json),
                history = JsonSerializer.SerializeToElement(new[] { new { actorId = actor, occurredAt = now, action = write.Status, document } }, Json)
            };
        }).ToArray();
        var payloadJson = JsonSerializer.Serialize(prepared, Json);
        var count = await sql.Scalar<int>("""
            WITH input AS (
                SELECT * FROM jsonb_to_recordset(@documents::jsonb) AS d(
                    id uuid, location_id uuid, source_key text, title text, status text,
                    version integer, expected_version integer, task_data jsonb, history jsonb)
            ), written AS (
                INSERT INTO operational_tasks(id,task_type,location_id,source_key,title,status,task_data,history,version)
                SELECT id,'SYSTEM_JOB',location_id,source_key,title,status,task_data,history,version
                FROM input
                WHERE expected_version=0 OR EXISTS (
                    SELECT 1 FROM operational_tasks existing WHERE existing.id=input.id
                )
                ON CONFLICT(id) DO UPDATE SET
                    task_data=EXCLUDED.task_data,
                    history=operational_tasks.history||EXCLUDED.history,
                    status=EXCLUDED.status,
                    version=operational_tasks.version+1
                WHERE (SELECT expected_version FROM input WHERE id=EXCLUDED.id)>0
                  AND operational_tasks.version=(SELECT expected_version FROM input WHERE id=EXCLUDED.id)
                  AND operational_tasks.location_id=EXCLUDED.location_id
                  AND operational_tasks.task_type='SYSTEM_JOB'
                  AND operational_tasks.task_data->>'recordType'=EXCLUDED.task_data->>'recordType'
                RETURNING id
            )
            SELECT count(*)::integer FROM written
            """, t, ("documents", payloadJson));
        if (count != documents.Count) throw new PropertyException(409, "stale_version");
        if (db.Database.CurrentTransaction is not null &&
            documents.Any(d => d.Kind is "RoomInventoryChecklistCommand" or "CommonAssetInventoryCommand"))
            await LocationAssetInventoryTaskFactory.RefreshOpenAsync(db, this, locationId, actor, sql.Now, t);
        return savedDocuments;
    }
    public async Task<Guid?> RoomLocationAsync(Guid roomId, CancellationToken t)
    {
        return await db.Set<BHome.Domain.PropertyManagement.Room>().AsNoTracking().Where(r => r.Id == roomId).Select(r => (Guid?)r.LocationId).SingleOrDefaultAsync(t);
    }
    public async Task<(Guid LocationId, BHome.Domain.Billing.UtilityType Type)?> MeterScopeAsync(Guid meterId, CancellationToken t)
    {
        // The physical meters.room_id FK guarantees the room exists; one query retains the same scope.
        var meter = await (from m in db.Set<BHome.Domain.Billing.Meter>().AsNoTracking()
                           join r in db.Set<BHome.Domain.PropertyManagement.Room>().AsNoTracking() on m.RoomId equals r.Id
                           where m.Id == meterId
                           select new { r.LocationId, m.UtilityType }).SingleOrDefaultAsync(t);
        return meter is null ? null : (meter.LocationId, (BHome.Domain.Billing.UtilityType)meter.UtilityType);
    }
    public async Task<IReadOnlyList<UtilityRoomUsage>> UtilityUsageAsync(Guid locationId, BHome.Domain.Billing.UtilityType type, DateOnly period, CancellationToken t)
    {
        await using var cmd = await sql.Command("""
            SELECT r.id,m.id,mr.id,mr.consumption FROM meter_readings mr JOIN meters m ON m.id=mr.meter_id
            JOIN rooms r ON r.id=m.room_id WHERE r.location_id=@location AND m.utility_type=@type
              AND mr.reading_purpose=1 AND mr.billing_period=@period AND mr.consumption IS NOT NULL AND mr.confirmed_at IS NOT NULL
            ORDER BY r.id,m.id,mr.id
            """, t, ("location", locationId), ("type", (short)type), ("period", period));
        await using var reader = await cmd.ExecuteReaderAsync(t); var list = new List<UtilityRoomUsage>();
        while (await reader.ReadAsync(t)) list.Add(new(reader.GetGuid(0), reader.GetGuid(1), reader.GetGuid(2), reader.GetDecimal(3)));
        return list;
    }
    public async Task<IReadOnlyList<Guid>> RoomsAsync(Guid locationId, CancellationToken t)
    {
        return await db.Set<BHome.Domain.PropertyManagement.Room>().AsNoTracking().Where(r => r.LocationId == locationId).OrderBy(r => r.Id).Select(r => r.Id).ToArrayAsync(t);
    }
    public async Task<IReadOnlyList<Room>> ReviewRoomsAsync(Guid locationId, CancellationToken t) =>
        (await db.Set<BHome.Domain.PropertyManagement.Room>().AsNoTracking().Where(r => r.LocationId == locationId)
            .OrderBy(r => r.RoomNumber).ThenBy(r => r.Id).ToArrayAsync(t))
        .Select(NativeRoomLocationPersistence.Read).ToArray();
    public async Task<IReadOnlyList<RoomInventoryPhysicalAsset>> ReviewRoomAssetsAsync(Guid locationId, CancellationToken t)
    {
        var rows = await db.Set<BHome.Domain.PropertyManagement.Asset>().AsNoTracking()
            .Where(a => a.LocationId == locationId && a.RoomId != null && a.Status != AssetStatus.Retired)
            .OrderBy(a => a.Id).ToArrayAsync(t);
        return rows.Select(row => new RoomInventoryPhysicalAsset(NativeAssetPersistence.Read(row),
            NativeAssetPersistence.Metadata(row))).ToArray();
    }
    public async Task<IReadOnlyList<RoomInventoryPhysicalAsset>> ReviewCommonAssetsAsync(Guid locationId, CancellationToken t)
    {
        var rows = await db.Set<BHome.Domain.PropertyManagement.Asset>().AsNoTracking()
            .Where(a => a.LocationId == locationId && a.RoomId == null && a.CommonArea != null && a.Status != AssetStatus.Retired)
            .OrderBy(a => a.Id).ToArrayAsync(t);
        return rows.Select(row => new RoomInventoryPhysicalAsset(NativeAssetPersistence.Read(row),
            NativeAssetPersistence.Metadata(row))).ToArray();
    }
    public async Task<IReadOnlyList<SetupDocument>> ReviewDocumentsAsync(Guid locationId, Guid[] activeAssetIds, CancellationToken t)
    {
        string[] kinds = ["SetupAssetTemplate", "SetupAssetTemplateAssignment", "SetupRoomProvenance", "SetupDesiredAssets", "SetupRoomInventoryChecklistReview", "SetupAssetMetadata", "SetupRoomNoAssets", "SetupHandoverInventoryDiscrepancy"];
        await using var cmd = await sql.Command("""
            SELECT task_data->'document' FROM operational_tasks WHERE location_id=@location AND task_type='SYSTEM_JOB'
                AND (task_data->>'recordType'=ANY(@kinds) OR
                    (task_data->>'recordType'='SetupAssetVerification' AND
                     (task_data->'document'->'data'->>'assetId')::uuid=ANY(@assets)))
            ORDER BY id
            """, t, ("location", locationId), ("kinds", kinds), ("assets", activeAssetIds));
        await using var reader = await cmd.ExecuteReaderAsync(t);
        var documents = new List<SetupDocument>();
        while (await reader.ReadAsync(t)) documents.Add(JsonSerializer.Deserialize<SetupDocument>(reader.GetString(0), Json)!);
        return documents;
    }
    public async Task<IReadOnlyList<SetupDocument>> EvidenceDocumentsAsync(Guid locationId, Guid[] evidenceIds, CancellationToken t)
    {
        if (evidenceIds.Length == 0) return [];
        await using var cmd = await sql.Command("""
            SELECT task_data->'document' FROM operational_tasks
            WHERE location_id=@location AND task_type='SYSTEM_JOB' AND task_data->>'recordType'='SetupEvidence'
              AND id=ANY(@ids)
            ORDER BY id
            """, t, ("location", locationId), ("ids", evidenceIds));
        await using var reader = await cmd.ExecuteReaderAsync(t);
        var documents = new List<SetupDocument>();
        while (await reader.ReadAsync(t)) documents.Add(JsonSerializer.Deserialize<SetupDocument>(reader.GetString(0), Json)!);
        return documents;
    }
    public async Task SaveInventoryAssetsAsync(Guid locationId, IReadOnlyList<AssetInventoryCreation> assets, Guid actor, CancellationToken t)
    {
        if (assets.Count == 0) return;
        if (assets.Count > 1000 || assets.Any(x => x.Asset.LocationId != locationId ||
            (x.Asset.RoomId is null) == string.IsNullOrWhiteSpace(x.Asset.CommonArea) ||
            x.Asset.Status == AssetStatus.Retired || x.Metadata.Quantity < 1 || string.IsNullOrWhiteSpace(x.Asset.Code)) ||
            assets.Select(x => x.Asset.Id).Distinct().Count() != assets.Count ||
            assets.Select(x => x.Asset.Code!.Trim().ToUpperInvariant()).Distinct().Count() != assets.Count)
            throw new PropertyException(400, "invalid_inventory_asset_batch");
        await using var tx = db.Database.CurrentTransaction is null ? await db.Database.BeginTransactionAsync(t) : null;
        await db.Database.ExecuteSqlInterpolatedAsync($"SELECT pg_advisory_xact_lock(hashtextextended({locationId.ToString()},0))", t);
        var codes = assets.Select(x => x.Asset.Code!.Trim().ToUpper()).ToArray();
        if (await db.Set<BHome.Domain.PropertyManagement.Asset>().AsNoTracking().AnyAsync(a => a.LocationId == locationId && a.AssetCode != null && codes.Contains(a.AssetCode.Trim().ToUpper()), t))
            throw new PropertyException(409, "duplicate_asset_code");
        // Previous SaveChanges also flushed pending caller changes. Flush before
        // staging native rows so no mixed native/projection batch is submitted.
        await db.SaveChangesAsync(t);
        var now = DateTimeOffset.UtcNow;
        foreach (var entry in assets)
        {
            NativeAssetPersistence.StageAudit(db, new PropertyChange
            {
                ActorId = actor,
                LocationId = locationId,
                TargetId = entry.Asset.Id,
                TargetType = nameof(Asset),
                Action = "InventoryChanged",
                Reason = entry.Reason,
                After = JsonSerializer.Serialize(entry.Asset, Json),
                OccurredAt = sql.Now
            });
            await NativeAssetPersistence.StageAsync(db, entry.Asset, null, entry.Metadata, now, t);
        }
        await db.SaveChangesAsync(t);
        if (tx is not null) await tx.CommitAsync(t);
        foreach (var entry in assets) assetVersions[entry.Asset] = entry.Asset.Version;
    }
    public async Task<string?> RoomConfigurationLockReasonAsync(Guid roomId, CancellationToken t)
    {
        var room = await (from r in db.Set<BHome.Domain.PropertyManagement.Room>().AsNoTracking()
                          join l in db.Set<BHome.Domain.Locations.Location>().AsNoTracking() on r.LocationId equals l.Id
                          where r.Id == roomId
                          select new { Status = (RoomStatus)r.Status, Active = l.IsActive }).SingleOrDefaultAsync(t);
        if (room is null) return "resource_not_found";
        if (!room.Active) return "location_inactive";
        if (await db.Set<BHome.Domain.TenantContracts.Contract>().AsNoTracking().AnyAsync(c => c.RoomId == roomId &&
            (c.Status == ContractStatus.Draft || c.Status == ContractStatus.PendingSigning ||
             c.Status == ContractStatus.PendingActivation || c.Status == ContractStatus.Active), t))
            return "room_configuration_locked_by_contract";
        if (room.Status is RoomStatus.Occupied or RoomStatus.OnHold ||
            await PostgresPropertyRepository.NativeUnresolvedResidents(db).AnyAsync(r => r.CurrentRoomId == roomId, t))
            return "room_has_obligations";
        return null;
    }
    public async Task<bool> EligibleRoomAsync(Guid roomId, CancellationToken t)
    {
        if (!await (from r in db.Set<BHome.Domain.PropertyManagement.Room>().AsNoTracking()
                    join l in db.Set<BHome.Domain.Locations.Location>().AsNoTracking() on r.LocationId equals l.Id
                    where r.Id == roomId && r.Status == RoomStatus.Available && l.IsActive
                    select r.Id).AnyAsync(t)) return false;
        if (await RoomConfigurationLockReasonAsync(roomId, t) is not null) return false;
        return (await new PropertyLifecycleChecks(db).RoomBlockersAsync(roomId, t)).Count == 0;
    }
    public async Task<Asset?> AssetAsync(Guid id, CancellationToken t)
    {
        var row = await db.Set<BHome.Domain.PropertyManagement.Asset>().AsNoTracking().SingleOrDefaultAsync(a => a.Id == id, t);
        if (row is null) return null;
        var asset = NativeAssetPersistence.Read(row);
        assetVersions[asset] = asset.Version;
        return asset;
    }
    public Task<bool> HasOpenAssetWorkAsync(Guid id, CancellationToken t) =>
        db.Set<BHome.Domain.Billing.OperationalTask>().AsNoTracking().AnyAsync(w => w.TaskType == "WORK_ORDER" && w.AssetId == id &&
            w.Status != "Verified" && w.Status != "Cancelled", t);
    public Task<IReadOnlySet<Guid>> AssetsWithOpenWorkflowsAsync(Guid locationId, Guid[] assetIds, CancellationToken t) =>
        AssetsWithOpenWorkflowsAsync(locationId, assetIds, false, t);

    public Task<IReadOnlySet<Guid>> AssetsBlockingScopeWithdrawalAsync(Guid locationId, Guid[] assetIds, CancellationToken t) =>
        AssetsWithOpenWorkflowsAsync(locationId, assetIds, true, t);

    private async Task<IReadOnlySet<Guid>> AssetsWithOpenWorkflowsAsync(Guid locationId, Guid[] assetIds,
        bool allowResolvedLocationWithdrawal, CancellationToken t)
    {
        var ids = assetIds.Where(id => id != Guid.Empty).ToHashSet();
        var blocked = new HashSet<Guid>();
        if (ids.Count == 0) return blocked;

        var workOrders = await db.Set<BHome.Domain.Billing.OperationalTask>().AsNoTracking()
            .Where(task => task.TaskType == "WORK_ORDER" && task.AssetId != null && ids.Contains(task.AssetId.Value) &&
                task.Status != "Verified" && task.Status != "Cancelled")
            .Select(task => task.AssetId!.Value).ToArrayAsync(t);
        blocked.UnionWith(workOrders);

        var incidents = await db.Set<BHome.Domain.IncidentMaintenance.IncidentReport>().AsNoTracking()
            .Where(report => report.AssetId != null && ids.Contains(report.AssetId.Value) &&
                (report.Status == BHome.Domain.IncidentMaintenance.IncidentStatus.Submitted ||
                 report.Status == BHome.Domain.IncidentMaintenance.IncidentStatus.InProgress))
            .Select(report => report.AssetId!.Value).ToArrayAsync(t);
        blocked.UnionWith(incidents);

        // Equipment inspections are setup documents rather than direct task.asset_id links.
        // Draft/submitted inspections, and verified failures with no remediation order, still
        // own the asset lifecycle. A linked open Work Order is covered by the query above.
        var inspections = await db.Database.SqlQuery<Guid>($"""
            SELECT DISTINCT (task_data->'document'->'data'->>'assetId')::uuid AS "Value"
            FROM operational_tasks
            WHERE task_type='SYSTEM_JOB' AND location_id={locationId}
              AND task_data->>'recordType'='SetupEquipmentInspection'
              AND (
                status IN ('Draft','Submitted') OR
                (status='Verified' AND task_data->'document'->'data'->>'outcome'='Failed'
                    AND task_data->'document'->'data'->>'remediationWorkOrderId' IS NULL)
              )
              AND (task_data->'document'->'data'->>'assetId')::uuid=ANY({ids.ToArray()})
            """).ToArrayAsync(t);
        blocked.UnionWith(inspections);

        // Only an already retired asset with an exact resolved discrepancy may leave an open
        // Location checklist scope. Do not relax any repair, inspection, move-in or contract lock.
        var retired = allowResolvedLocationWithdrawal
            ? (await db.Set<BHome.Domain.PropertyManagement.Asset>().AsNoTracking()
                .Where(a => a.LocationId == locationId && ids.Contains(a.Id) && a.Status == AssetStatus.Retired)
                .Select(a => a.Id).ToArrayAsync(t)).ToHashSet() : [];
        var resolved = retired.Count > 0
            ? await db.Set<BHome.Domain.IncidentMaintenance.IncidentReport>().AsNoTracking()
                .Where(i => i.LocationId == locationId && i.AssetId.HasValue && retired.Contains(i.AssetId.Value) &&
                    i.Status == BHome.Domain.IncidentMaintenance.IncidentStatus.Resolved)
                .Select(i => new BHome.Application.StaffOperations.TaskIncidentTarget(i.Id, i.LocationId, i.RoomId, i.AssetId,
                    i.ReporterUserId, true, true)).ToArrayAsync(t) : [];

        // GENERAL tasks persist their frozen inventory snapshots inside task_data.state.
        // An open location handover or move-in checklist owns the asset until it is completed;
        // completed move-in tasks still own assets with outstanding reinspection item IDs.
        var taskRows = await db.Set<BHome.Domain.Billing.OperationalTask>().AsNoTracking()
            .Where(task => task.TaskType == "GENERAL" && task.LocationId == locationId)
            .Select(task => new { task.Status, task.TaskData }).ToArrayAsync(t);
        foreach (var task in taskRows)
        {
            if (!TryGetJsonProperty(task.TaskData, "state", out var state) ||
                !TryGetJsonProperty(state, "kind", out var kind) || !kind.TryGetInt32(out var taskKind))
                continue;

            var terminal = task.Status is "2" or "3";
            if (taskKind == (int)BHome.Domain.StaffOperations.OperationalTaskKind.LocationAssetHandover)
            {
                if (!terminal)
                {
                    var candidates = new HashSet<Guid>();
                    AddSnapshotAssets(state, "locationAssetInventoryJson", ids, candidates);
                    if (retired.Count > 0 && TryGetJsonProperty(state, "locationAssetInventoryJson", out var value))
                    {
                        BHome.Application.StaffOperations.LocationAssetInventorySnapshot? snapshot;
                        try { snapshot = JsonSerializer.Deserialize<BHome.Application.StaffOperations.LocationAssetInventorySnapshot>(value.GetString()!, Json); }
                        catch (JsonException) { throw new PropertyException(409, "asset_workflow_state_unavailable"); }
                        if (snapshot?.Items is not null)
                            foreach (var id in candidates.Where(retired.Contains).ToArray())
                            {
                                var rows = snapshot.Items.Where(i => i.AssetId == id).ToArray();
                                if (rows.Length == 1 && rows[0] is
                                    {
                                        Checked: true, Inherited: false, SourceHandoverContractId: null,
                                        RecheckOfHandoverContractId: null, Condition: "Missing" or "Damaged", IncidentId: { } incidentId
                                    } row &&
                                    resolved.Any(i => i.Id == incidentId && i.RoomId == row.RoomId && i.AssetId == id))
                                    candidates.Remove(id);
                            }
                    }
                    blocked.UnionWith(candidates);
                }
                continue;
            }

            if (taskKind != (int)BHome.Domain.StaffOperations.OperationalTaskKind.MoveInInventory) continue;
            if (!terminal)
            {
                AddSnapshotAssets(state, "moveInInventoryJson", ids, blocked);
                continue;
            }
            if (task.Status == "2") AddSnapshotAssets(state, "moveInInventoryJson", ids, blocked, pendingReinspectionOnly: true);
        }

        return blocked;
    }

    private static void AddSnapshotAssets(JsonElement state, string propertyName, IReadOnlySet<Guid> candidates,
        ISet<Guid> blocked, bool pendingReinspectionOnly = false)
    {
        if (!TryGetJsonProperty(state, propertyName, out var snapshotValue) || snapshotValue.ValueKind != JsonValueKind.String ||
            string.IsNullOrWhiteSpace(snapshotValue.GetString()))
        {
            if (!pendingReinspectionOnly) throw new PropertyException(409, "asset_workflow_state_unavailable");
            return;
        }

        try
        {
            using var snapshot = JsonDocument.Parse(snapshotValue.GetString()!);
            if (!TryGetJsonProperty(snapshot.RootElement, "items", out var items) || items.ValueKind != JsonValueKind.Array)
                throw new PropertyException(409, "asset_workflow_state_unavailable");
            var pendingItems = pendingReinspectionOnly
                ? AssetInventoryRules.PendingReinspectionItemIds(snapshot.RootElement).ToHashSet()
                : [];
            if (pendingReinspectionOnly && pendingItems.Count == 0) return;

            foreach (var item in items.EnumerateArray())
            {
                if (!TryGetJsonProperty(item, "assetId", out var assetValue) || !assetValue.TryGetGuid(out var assetId) ||
                    !candidates.Contains(assetId)) continue;
                if (pendingReinspectionOnly &&
                    (!TryGetJsonProperty(item, "id", out var itemValue) || !itemValue.TryGetGuid(out var itemId) ||
                     !pendingItems.Contains(itemId))) continue;
                blocked.Add(assetId);
            }
        }
        catch (JsonException)
        {
            throw new PropertyException(409, "asset_workflow_state_unavailable");
        }
        catch (InvalidOperationException)
        {
            throw new PropertyException(409, "asset_workflow_state_unavailable");
        }
    }

    private static bool TryGetJsonProperty(JsonElement value, string name, out JsonElement property)
    {
        property = default;
        if (value.ValueKind != JsonValueKind.Object) return false;
        foreach (var candidate in value.EnumerateObject())
            if (string.Equals(candidate.Name, name, StringComparison.OrdinalIgnoreCase))
            {
                property = candidate.Value;
                return true;
            }
        return false;
    }
    public async Task<IReadOnlyList<AssetHistoryEntry>> AssetHistoryAsync(Guid assetId, CancellationToken t)
    {
        var changes = await db.Database.SqlQuery<AssetHistoryEntry>($"""
            SELECT COALESCE((event_data->'state'->>'id')::uuid,'00000000-0000-0000-0000-000000000000'::uuid) AS "Id",
                COALESCE(event_data->'state'->>'action','') AS "Action",
                COALESCE(event_data->'state'->>'reason','') AS "Reason",
                COALESCE((event_data->'state'->>'occurredAt')::timestamptz,'1970-01-01Z'::timestamptz) AS "OccurredAt",
                COALESCE((event_data->'state'->>'actorId')::uuid,'00000000-0000-0000-0000-000000000000'::uuid) AS "ActorId",
                COALESCE(event_data->'state'->>'after','') AS "Snapshot"
            FROM notifications WHERE record_kind='AUDIT' AND event_data->>'recordType'='PropertyChange'
                AND (event_data->'state'->>'targetId')::uuid={assetId}
                AND event_data->'state'->>'targetType'='Asset'
            """).ToArrayAsync(t);
        var repairs = new List<AssetHistoryEntry>();
        await using (var command = await sql.Command("""
            SELECT id,title,COALESCE(verified_at,due_at,now()),COALESCE(verified_by_user_id,assigned_user_id),
                jsonb_build_object('workOrderId',id,'incidentId',incident_report_id,'status',status,
                    'state',task_data->'state')::text
            FROM operational_tasks
            WHERE task_type='WORK_ORDER' AND asset_id=@asset AND status='Verified'
            ORDER BY COALESCE(verified_at,due_at) DESC,id
            """, t, ("asset", assetId)))
        await using (var reader = await command.ExecuteReaderAsync(t))
        {
            while (await reader.ReadAsync(t))
                repairs.Add(new AssetHistoryEntry(reader.GetGuid(0), "RepairVerified", reader.GetString(1),
                    reader.GetFieldValue<DateTimeOffset>(2), reader.IsDBNull(3) ? Guid.Empty : reader.GetGuid(3), reader.GetString(4)));
        }
        return changes.Concat(repairs).OrderByDescending(entry => entry.OccurredAt).ThenBy(entry => entry.Id)
            .Take(1000).ToArray();
    }
    public async Task<IReadOnlyList<Asset>> AssetsAsync(Guid roomId, CancellationToken t)
    {
        var assets = (await db.Set<BHome.Domain.PropertyManagement.Asset>().AsNoTracking()
            .Where(a => a.RoomId == roomId).OrderBy(a => a.Id).Take(1000).ToArrayAsync(t))
            .Select(NativeAssetPersistence.Read).ToArray();
        foreach (var asset in assets) assetVersions[asset] = asset.Version;
        return assets;
    }
    public async Task SaveAssetMetadataAsync(Guid assetId, AssetMetadata metadata, CancellationToken t)
    {
        var unitCount = await sql.Scalar<long>("""
            SELECT count(*) FROM operational_tasks WHERE task_type='SYSTEM_JOB'
                AND task_data->>'recordType'='SetupAssetEquipmentUnit'
                AND task_data->'document'->'data'->>'assetId'=@asset
                AND status<>'Retired'
            """, t, ("asset", assetId.ToString()));
        if (metadata.Quantity < unitCount) throw new PropertyException(409, "equipment_quantity_exceeded");
        var merged = await sql.Scalar<string>("UPDATE assets SET purchase_info=purchase_info||@data::jsonb WHERE id=@id RETURNING purchase_info::text", t,
            ("id", assetId), ("data", JsonSerializer.Serialize(metadata, Json)));
        if (merged is null) throw new PropertyException(404, "resource_not_found");
        var tracked = db.ChangeTracker.Entries<Asset>().SingleOrDefault(e => e.Entity.Id == assetId);
        if (tracked is not null)
        {
            if (tracked.Metadata.FindProperty(nameof(Asset.PurchaseInfo)) is not null)
            {
                using var document = JsonDocument.Parse(merged);
                var value = document.RootElement.Clone();
                var property = tracked.Property(a => a.PurchaseInfo);
                property.CurrentValue = value; property.OriginalValue = value; property.IsModified = false;
            }
            else
            {
                var property = tracked.Property<string>("ArchivePurchaseInfo");
                property.CurrentValue = merged; property.OriginalValue = merged; property.IsModified = false;
            }
        }
    }
    public async Task<IReadOnlyDictionary<Guid, AssetMetadata>> AssetMetadataAsync(Guid[] assetIds, CancellationToken t)
    {
        await using var command = await sql.Command("SELECT id,purchase_info FROM assets WHERE id=ANY(@ids)", t, ("ids", assetIds));
        await using var reader = await command.ExecuteReaderAsync(t); var values = new Dictionary<Guid, AssetMetadata>();
        while (await reader.ReadAsync(t))
        {
            using var data = JsonDocument.Parse(reader.GetString(1));
            values[reader.GetGuid(0)] = data.RootElement.TryGetProperty("trackingMode", out _) ? data.RootElement.Deserialize<AssetMetadata>(Json)! : new("Serialized", 1, null, null, null);
        }
        return values;
    }
    public async Task SaveAssetAsync(Asset asset, Guid actor, string reason, CancellationToken t)
    {
        await using var tx = db.Database.CurrentTransaction is null ? await db.Database.BeginTransactionAsync(t) : null;
        await db.Database.ExecuteSqlInterpolatedAsync($"SELECT pg_advisory_xact_lock(hashtextextended({asset.LocationId.ToString()},0))", t);
        if (!string.IsNullOrWhiteSpace(asset.Code) && await db.Set<BHome.Domain.PropertyManagement.Asset>().AsNoTracking().AnyAsync(a => a.LocationId == asset.LocationId && a.Id != asset.Id && a.AssetCode != null && a.AssetCode.Trim().ToUpper() == asset.Code.Trim().ToUpper(), t))
            throw new PropertyException(409, "duplicate_asset_code");
        if (asset.Status == AssetStatus.Retired && await HasOpenAssetWorkAsync(asset.Id, t))
            throw new PropertyException(409, "asset_workflow_controlled");
        await db.SaveChangesAsync(t);
        var change = new PropertyChange
        {
            ActorId = actor,
            LocationId = asset.LocationId,
            TargetId = asset.Id,
            TargetType = nameof(Asset),
            Action = "InventoryChanged",
            Reason = reason,
            After = JsonSerializer.Serialize(asset, Json),
            OccurredAt = sql.Now
        };
        await NativeAssetPersistence.StageAsync(db, asset, assetVersions.TryGetValue(asset, out var version) ? version : null,
            null, DateTimeOffset.UtcNow, t);
        NativeAssetPersistence.StageAudit(db, change);
        await db.SaveChangesAsync(t);
        if (tx is not null) await tx.CommitAsync(t);
        assetVersions[asset] = asset.Version;
    }
    public Task<Contract?> ContractAsync(Guid id, CancellationToken t) => NativeContractSnapshot.LoadAsync(db, id, t);
    public async Task SaveContractAsync(Contract contract, Guid actor, string action, CancellationToken t)
    {
        var location = await RoomLocationAsync(contract.RoomId, t) ??
            throw new PropertyException(404, "resource_not_found");
        await NativeContractSnapshot.InsertAddendumAsync(db, contract, DateTimeOffset.UtcNow, t);
        await BHome.Infrastructure.IdentityAccess.SecurityAuditWrites.AppendAsync(db,
            new(Guid.NewGuid(), actor, null, null, action, true, sql.Now, "Contract", contract.Id), t);
        if (contract.TenantUserId is { } tenant)
            await sql.Emit(tenant, "Tenant", location, $"setup-contract:{contract.Id}:{action}:{tenant}", action, "Contract",
                "Phụ lục nội quy", "Có phụ lục nội quy cần xem xét và ký xác nhận.", "Contract", contract.Id, t);
    }
    public async Task NotifyPolicyPublicationAsync(Guid locationId, Guid policyId, CancellationToken t)
    {
        var today = sql.BusinessToday;
        var locationName = await sql.Scalar<string>("SELECT name FROM locations WHERE id=@location AND is_active", t, ("location", locationId));
        if (locationName is null) return;
        var tenants = new List<Guid>();
        // Same active-tenancy conditions as the Tenant current-policy read; include
        // co-residents with accounts and deduplicate across rooms/contracts.
        await using (var command = await sql.Command("""
            SELECT DISTINCT u.id FROM contract_residents cr JOIN residents r ON r.id=cr.resident_id
            JOIN users u ON u.id=r.user_id JOIN contracts c ON c.id=cr.contract_id JOIN rooms rm ON rm.id=c.room_id
            WHERE rm.location_id=@location AND u.is_active AND 'Tenant'=ANY(u.roles)
              AND c.status=3 AND c.contract_type<>'HOLDING' AND c.start_date<=@today AND COALESCE(c.actual_end_date,c.end_date)>=@today
              AND cr.residence_from<=@today AND (cr.residence_to IS NULL OR cr.residence_to>=@today)
            """, t, ("location", locationId), ("today", today)))
        await using (var reader = await command.ExecuteReaderAsync(t))
            while (await reader.ReadAsync(t)) tenants.Add(reader.GetGuid(0));
        var staff = await NativeOperationalTaskPersistence.Assignments(db, today)
            .Where(a => a.LocationId == locationId && a.IsActive).Select(a => a.StaffUserId).Distinct().ToArrayAsync(t);
        foreach (var (recipient, role) in tenants.Select(id => (id, "Tenant")).Concat(staff.Select(id => (id, "Staff"))))
            await sql.Emit(recipient, role, locationId, $"policy-published:{policyId}:{role}", "OperatingPolicyPublished", "OperatingPolicy",
                "Nội quy & chính sách có cập nhật", $"Cơ sở {locationName} vừa cập nhật nội quy. Nhấn để xem nội quy hiện hành.", "OperatingPolicy", locationId, t);
    }
    public async Task<string?> EvidenceHashAsync(string objectKey, CancellationToken t)
    {
        var hash = await sql.Scalar<string>("SELECT task_data->'document'->'data'->>'hash' FROM operational_tasks WHERE task_type='SYSTEM_JOB' AND task_data->>'recordType'='SetupEvidence' AND task_data->'document'->'data'->>'objectKey'=@key", t, ("key", objectKey));
        if (hash is null) return null;
        using var bytes = new MemoryStream(); await storage.CopyToAsync(objectKey, bytes, t);
        return Convert.ToHexString(SHA256.HashData(bytes.ToArray())) == hash ? hash : null;
    }
    public Task<Guid?> EvidenceIdAsync(Guid locationId, string objectKey, CancellationToken t) =>
        sql.Scalar<Guid?>("""
            SELECT id FROM operational_tasks
            WHERE location_id=@location AND task_type='SYSTEM_JOB'
              AND task_data->>'recordType'='SetupEvidence'
              AND task_data->'document'->'data'->>'objectKey'=@key
            """, t, ("location", locationId), ("key", objectKey));
    public async Task<SetupEvidenceUpload> UploadEvidenceAsync(Guid locationId, byte[] bytes, string contentType, Guid actor, CancellationToken t)
    {
        var id = Guid.NewGuid(); var key = PrivateImageKeys.Setup(locationId, id);
        using var stream = new MemoryStream(bytes); await storage.PutAsync(key, stream, bytes.Length, contentType, t);
        try
        {
            await TransactionAsync(locationId, async () => await SaveAsync(id, locationId, "Evidence", "Recorded",
            new { objectKey = key, hash = Convert.ToHexString(SHA256.HashData(bytes)), contentType, length = bytes.Length }, 0, actor, t), t);
        }
        catch { await storage.DeleteAsync(key, CancellationToken.None); throw; }
        return new(id, key);
    }
}
