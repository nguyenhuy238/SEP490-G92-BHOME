using System.Text.Json;
using BHome.Application.Operations;
using BHome.Application.PropertyManagement;

namespace BHome.Infrastructure.Modules.Operations;

internal sealed partial class CompactOperationsRepository
{
    private async Task<Dictionary<Guid, decimal?>> EffectiveRoomRentsAsync(Guid locationId,
        DateOnly effectiveOn, CancellationToken t)
    {
        // Match PropertyService.ResolvePricesAsync: current effective date (inclusive),
        // RoomId override, then RoomTypeId override, then Location default.
        // No rent policy means unknown; RoomDefaults.referenceRent is only a template hint.
        await using var command = Command("""
            SELECT r.id, price.rate
            FROM rooms r
            LEFT JOIN LATERAL (
              SELECT (h.value->'state'->>'roomTypeId')::uuid AS room_type_id
              FROM jsonb_array_elements(r.history) WITH ORDINALITY h(value,n)
              WHERE h.value->>'recordType'='Room' ORDER BY h.n DESC LIMIT 1
            ) room_state ON true
            LEFT JOIN LATERAL (
              SELECT p.rate
              FROM billing_policies p
              LEFT JOIN LATERAL (
                SELECT h.value->'state' AS data
                FROM jsonb_array_elements(p.history) WITH ORDINALITY h(value,n)
                WHERE h.value->>'recordType'='BillingPolicy' ORDER BY h.n DESC LIMIT 1
              ) policy_state ON true
              WHERE p.location_id=r.location_id AND p.category=0 AND p.charge_code='RENT'
                AND p.effective_from<=@effectiveOn
                AND (p.effective_to IS NULL OR p.effective_to>=@effectiveOn)
                AND (p.room_id=r.id OR (p.room_id IS NULL AND
                  ((policy_state.data->>'roomTypeId')::uuid IS NULL OR
                   (policy_state.data->>'roomTypeId')::uuid=room_state.room_type_id)))
              ORDER BY (p.room_id IS NOT NULL) DESC,
                ((policy_state.data->>'roomTypeId')::uuid IS NOT NULL) DESC,
                p.effective_from DESC,p.version DESC,p.id
              LIMIT 1
            ) price ON true
            WHERE r.location_id=@location
            ORDER BY r.id
            """);
        command.Parameters.AddWithValue("location", locationId);
        command.Parameters.AddWithValue("effectiveOn", effectiveOn);
        var result = new Dictionary<Guid, decimal?>();
        await using var reader = await command.ExecuteReaderAsync(t);
        while (await reader.ReadAsync(t))
            result[reader.GetGuid(0)] = reader.IsDBNull(1) ? null : reader.GetDecimal(1);
        return result;
    }

    public async Task<PublicContentSuggestions> PublicSuggestionsAsync(Guid locationId,
        DateOnly effectiveOn, CancellationToken t)
    {
        await Open(t);
        string name;
        string address;
        IReadOnlyDictionary<Guid, PublicRoomTypeOverride> overrides;
        await using (var location = Command("SELECT name,address,public_profile::text FROM locations WHERE id=@location"))
        {
            location.Parameters.AddWithValue("location", locationId);
            await using var reader = await location.ExecuteReaderAsync(t);
            if (!await reader.ReadAsync(t)) throw OperationsException.Missing();
            name = reader.GetString(0);
            address = reader.GetString(1);
            overrides = JsonSerializer.Deserialize<LocationProfile>(reader.GetString(2), Json)
                ?.RoomTypeOverrides ?? new Dictionary<Guid, PublicRoomTypeOverride>();
        }

        // RoomDefaults is the existing Location-scoped, versioned type catalog.
        // Never create a parallel room type or infer values from room number.
        var types = new List<PublicRoomTypeSuggestion>();
        await using (var defaults = Command("""
            SELECT (task_data->'document')::text FROM operational_tasks
            WHERE location_id=@location AND task_type='SYSTEM_JOB'
              AND task_data->>'recordType'='SetupRoomDefaults'
              AND task_data->'document'->>'status'='Recorded'
            ORDER BY id LIMIT 1001
            """))
        {
            defaults.Parameters.AddWithValue("location", locationId);
            await using var reader = await defaults.ExecuteReaderAsync(t);
            while (await reader.ReadAsync(t))
            {
                var document = JsonSerializer.Deserialize<SetupDocument>(reader.GetString(0), Json)!;
                var data = document.Data;
                var config = data.GetProperty("defaults").Deserialize<SharedRoomDefaults>(Json)!;
                types.Add(new(document.Id, data.GetProperty("name").GetString() ?? "", document.Version,
                    data.TryGetProperty("description", out var description) ? description.GetString() ?? "" : "",
                    config.Capacity, config.Area, config.Amenities, config.ReferenceRent,
                    overrides.GetValueOrDefault(document.Id)));
            }
        }
        if (types.Count > 1000) throw OperationsException.Conflict("public_suggestions_limit");

        var provenance = new Dictionary<Guid, Guid>();
        await using (var records = Command("""
            SELECT task_data->'document'->'data'->>'roomId',
                   task_data->'document'->'data'->>'roomDefaultsId'
            FROM operational_tasks
            WHERE location_id=@location AND task_type='SYSTEM_JOB'
              AND task_data->>'recordType'='SetupRoomProvenance'
            ORDER BY id
            """))
        {
            records.Parameters.AddWithValue("location", locationId);
            await using var reader = await records.ExecuteReaderAsync(t);
            while (await reader.ReadAsync(t))
                if (Guid.TryParse(reader.IsDBNull(0) ? null : reader.GetString(0), out var roomId) &&
                    Guid.TryParse(reader.IsDBNull(1) ? null : reader.GetString(1), out var sourceId))
                    provenance[roomId] = sourceId;
        }

        var assets = new Dictionary<Guid, List<string>>();
        await using (var physical = Command("""
            SELECT room_id,name FROM assets
            WHERE location_id=@location AND room_id IS NOT NULL AND status<>3
            ORDER BY room_id,name,id LIMIT 5001
            """))
        {
            physical.Parameters.AddWithValue("location", locationId);
            await using var reader = await physical.ExecuteReaderAsync(t);
            var count = 0;
            while (await reader.ReadAsync(t))
            {
                if (++count > 5000) throw OperationsException.Conflict("public_suggestions_limit");
                var roomId = reader.GetGuid(0);
                if (!assets.TryGetValue(roomId, out var list)) assets[roomId] = list = [];
                list.Add(reader.GetString(1));
            }
        }

        var byType = types.ToDictionary(value => value.Id);
        var effectiveRents = await EffectiveRoomRentsAsync(locationId, effectiveOn, t);
        var rooms = new List<PublicRoomSuggestion>();
        await using (var physical = Command("""
            SELECT id,room_number,capacity,status FROM rooms
            WHERE location_id=@location ORDER BY room_number,id LIMIT 2001
            """))
        {
            physical.Parameters.AddWithValue("location", locationId);
            await using var reader = await physical.ExecuteReaderAsync(t);
            while (await reader.ReadAsync(t))
            {
                var id = reader.GetGuid(0);
                var linked = provenance.TryGetValue(id, out var typeId) && byType.TryGetValue(typeId, out var type) ? type : null;
                rooms.Add(new(id, reader.GetString(1), linked?.Id, linked?.Name, linked?.AreaM2,
                    reader.GetInt16(2), Vacancy(reader.GetInt16(3)), linked?.Amenities ?? [],
                    linked?.ReferenceRent, assets.TryGetValue(id, out var roomAssets)
                        ? roomAssets.Distinct(StringComparer.OrdinalIgnoreCase).ToArray() : [],
                    effectiveRents.GetValueOrDefault(id)));
            }
        }
        if (rooms.Count > 2000) throw OperationsException.Conflict("public_suggestions_limit");
        return new(locationId, name, address, types, rooms);
    }
}
