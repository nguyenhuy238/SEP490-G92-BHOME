using BHome.Application.Operations;
using BHome.Infrastructure.Contracts;
using BHome.Infrastructure.Persistence.Compact24;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using NpgsqlTypes;

namespace BHome.Infrastructure.Modules.Operations;

internal sealed partial class CompactOperationsRepository
{
    public Task<bool> OwnsResidenceAsync(Guid ownerId, Guid contractId, Guid residentId, CancellationToken t) =>
        db.Database.SqlQuery<bool>($"""
            SELECT EXISTS(SELECT 1 FROM contracts c JOIN contract_residents cr ON cr.contract_id=c.id
                WHERE c.id={contractId} AND cr.resident_id={residentId} AND c.owner_signer_id={ownerId}) AS "Value"
            """).SingleAsync(t);

    public async Task<OwnerResidencePage> OwnerResidenceAsync(Guid ownerId, DateOnly today, OwnerResidenceQuery query, CancellationToken t)
    {
        await using var tx = await db.Database.BeginTransactionAsync(System.Data.IsolationLevel.RepeatableRead, t);
        await Open(t);
        const string required = "COALESCE((SELECT (h.value->>'registrationRequired')::boolean FROM jsonb_array_elements(cr.history) WITH ORDINALITY h(value,n) WHERE h.value->>'action'='TrackingConfigured' ORDER BY h.n DESC LIMIT 1),true)";
        const string deadline = "(SELECT (h.value->>'registrationDeadline')::date FROM jsonb_array_elements(cr.history) WITH ORDINALITY h(value,n) WHERE h.value->>'action'='AccommodationConfirmed' AND h.value->>'actualResidenceFrom'=cr.actual_residence_from::text ORDER BY h.n DESC LIMIT 1)";
        const string status = "COALESCE(cr.registration_status,'Pending')";
        const string done = "(COALESCE(cr.registration_status,'Pending')='Completed' AND cr.owner_confirmed_at IS NOT NULL)";
        var overdue = $"({required} AND NOT {done} AND {deadline}<@today)";
        const string from = " FROM contract_residents cr JOIN contracts c ON c.id=cr.contract_id JOIN rooms rm ON rm.id=c.room_id JOIN locations l ON l.id=rm.location_id JOIN residents r ON r.id=cr.resident_id ";
        const string scope = "c.owner_signer_id=@owner AND c.status=3 AND c.contract_type IN ('MAIN','RENEWAL') AND cr.actual_move_out_date IS NULL AND COALESCE(cr.actual_residence_from,cr.residence_from)<=@today AND (@location IS NULL OR l.id=@location) AND (@room IS NULL OR rm.id=@room) AND (@search IS NULL OR r.display_label ILIKE @search OR rm.room_number ILIKE @search)";
        var filter = query.Filter switch
        {
            "Required" => required,
            "Pending" => $"{required} AND {status}='Pending'",
            "InProgress" => $"{required} AND {status}='InProgress'",
            "AwaitingConfirmation" => $"{required} AND {status}='Completed' AND cr.owner_confirmed_at IS NULL",
            "Confirmed" => $"{required} AND {done}",
            "Overdue" => overdue,
            "NotRequired" => $"NOT {required}",
            _ => "true"
        };
        var order = query.Sort switch
        {
            "Resident" => "r.display_label,rm.room_number",
            "Room" => "l.name,rm.room_number,r.display_label",
            "Deadline" => $"{deadline} NULLS LAST,r.display_label",
            "Recent" => "cr.residence_from DESC",
            _ => $"CASE WHEN {overdue} THEN 0 WHEN {required} AND {status}='Completed' AND cr.owner_confirmed_at IS NULL THEN 1 WHEN {required} AND NOT {done} THEN 2 ELSE 3 END,{deadline} NULLS LAST,r.display_label"
        };
        void Bind(NpgsqlCommand cmd)
        {
            cmd.Parameters.AddWithValue("owner", ownerId); cmd.Parameters.AddWithValue("today", today);
            AddNullableUuid(cmd, "location", query.LocationId); AddNullableUuid(cmd, "room", query.RoomId);
            cmd.Parameters.Add(new NpgsqlParameter("search", NpgsqlDbType.Text) { Value = (object?)(query.Search is null ? null : $"%{EscapeLike(query.Search)}%") ?? DBNull.Value });
        }
        await using var statsCommand = Command($"""
            SELECT count(*) FILTER (WHERE {required})::int,
                count(*) FILTER (WHERE {required} AND {status}='Pending')::int,
                count(*) FILTER (WHERE {required} AND {status}='InProgress')::int,
                count(*) FILTER (WHERE {required} AND {status}='Completed' AND cr.owner_confirmed_at IS NULL)::int,
                count(*) FILTER (WHERE {required} AND {done})::int,
                count(*) FILTER (WHERE {overdue})::int,
                count(*) FILTER (WHERE {filter})::int
            {from} WHERE {scope}
            """);
        Bind(statsCommand);
        OwnerResidenceStats stats; int total;
        await using (var reader = await statsCommand.ExecuteReaderAsync(t))
        {
            await reader.ReadAsync(t);
            stats = new(reader.GetInt32(0), reader.GetInt32(1), reader.GetInt32(2), reader.GetInt32(3), reader.GetInt32(4), reader.GetInt32(5));
            total = reader.GetInt32(6);
        }
        await using var command = Command(ResidenceSelect + $" WHERE {scope} AND ({filter}) ORDER BY {order},cr.contract_id,cr.resident_id OFFSET @skip LIMIT @take");
        Bind(command);
        command.Parameters.AddWithValue("skip", checked((query.Page - 1) * query.PageSize)); command.Parameters.AddWithValue("take", query.PageSize);
        var items = new List<ResidenceTaskView>();
        await using (var reader = await command.ExecuteReaderAsync(t)) while (await reader.ReadAsync(t)) items.Add(Residence(reader));
        var ids = items.Select(x => x.ResidentId).Distinct().ToArray();
        var people = (await db.Set<BHome.Domain.TenantContracts.Resident>().AsNoTracking().Where(r => ids.Contains(r.Id)).ToArrayAsync(t))
            .ToDictionary(r => r.Id, NativeResidentPersistence.Read);
        items = items.Select(x => x with { ResidentLabel = ContractResidentDisplay.Read(people[x.ResidentId], identityProtection).Name }).ToList();
        await tx.CommitAsync(t);
        return new(items, query.Page, query.PageSize, total, stats, today);
    }
}
