using System.Text.Json;
using BHome.Application.Operations;
using Npgsql;
using NpgsqlTypes;

namespace BHome.Infrastructure.Modules.Operations;

internal sealed partial class CompactOperationsRepository
{
    private static bool IsPublicRoomObjectKey(Guid locationId, string key)
    {
        // The original upload may belong to room A while source B has reused it.
        // Validate the original canonical public-room namespace, not source B's ID.
        var prefix = $"images/locations/{locationId:N}/rooms/";
        if (!key.StartsWith(prefix, StringComparison.Ordinal)) return false;
        var parts = key[prefix.Length..].Split('/');
        return parts.Length == 4 &&
               Guid.TryParseExact(parts[0], "N", out _) &&
               parts[1] == "public-photos" &&
               parts[0] == parts[2] &&
               Guid.TryParseExact(parts[3], "N", out _);
    }

    private static bool IsPublicLocationObjectKey(Guid locationId, string key)
    {
        var prefix = $"images/locations/{locationId:N}/public-photos/{locationId:N}/";
        return key.StartsWith(prefix, StringComparison.Ordinal) &&
               Guid.TryParseExact(key[prefix.Length..], "N", out _);
    }

    private static bool IsManagedPublicObjectKey(Guid locationId, string key) =>
        IsPublicRoomObjectKey(locationId, key) || IsPublicLocationObjectKey(locationId, key);

    private static IReadOnlyList<StoredPhoto> ParsedPhotos(JsonElement value)
    {
        if (value.ValueKind != JsonValueKind.Object ||
            !value.TryGetProperty("photos", out var photos) || photos.ValueKind != JsonValueKind.Array)
            return [];
        return StablePhotos(photos.Deserialize<StoredPhoto[]>(Json));
    }

    public async Task<RoomPublicContent> ReuseRoomPublicPhotoAsync(Guid actorId, Guid roomId,
        PublicRoomPhotoReuse input, DateTimeOffset now, CancellationToken t)
    {
        var inserted = false;
        return await PublicRoomMutation(actorId, roomId, now, t, async profile =>
        {
            if (profile.RevokedPhotoRequests?.Contains(input.RequestKey) == true)
                throw OperationsException.Conflict("public_photo_idempotency_revoked");

            var previous = profile.Photos?.FirstOrDefault(p => p.RequestKey == input.RequestKey);
            if (previous is not null)
            {
                if (previous.SourceRoomId != input.SourceRoomId ||
                    previous.SourcePhotoIndex != input.SourcePhotoIndex)
                    throw OperationsException.Conflict("public_photo_idempotency_mismatch");
                return;
            }

            await CheckPublicVersion("rooms", roomId, input.ExpectedVersion, t);
            if ((profile.Photos?.Count ?? 0) >= 20) throw OperationsException.Conflict("public_photo_limit");
            var locationId = await RoomLocationIdAsync(roomId, t);
            await using var source = Command("""
                SELECT r.public_profile::text FROM rooms r
                WHERE r.id=@source AND r.location_id=@location
                """);
            source.Parameters.AddWithValue("source", input.SourceRoomId);
            source.Parameters.AddWithValue("location", locationId);
            var sourceJson = await source.ExecuteScalarAsync(t) as string ?? throw OperationsException.Missing();
            using var sourceDocument = JsonDocument.Parse(sourceJson);
            var root = sourceDocument.RootElement;
            var original = ParsedPhotos(root).FirstOrDefault(p => p.Index == input.SourcePhotoIndex);
            if (original is null && root.TryGetProperty("published", out var published))
                original = ParsedPhotos(published).FirstOrDefault(p => p.Index == input.SourcePhotoIndex);
            if (original is null || !IsPublicRoomObjectKey(locationId, original.ObjectKey) ||
                original.ContentType is not ("image/png" or "image/jpeg") || original.Length <= 0)
                throw OperationsException.Conflict("public_photo_source_invalid");
            if (profile.Photos?.Any(p => p.ObjectKey == original.ObjectKey) == true)
                throw OperationsException.Conflict("public_photo_already_added");

            var newIndex = NextPhotoIndex(profile.Photos, profile.NextPhotoIndex);
            var reused = new StoredPhoto(original.ObjectKey, original.ContentType, original.Length,
                newIndex, input.RequestKey, original.Sha256, input.SourceRoomId, input.SourcePhotoIndex);
            await UpdatePublicProfile("rooms", roomId, profile with
            {
                Photos = [.. StablePhotos(profile.Photos), reused],
                NextPhotoIndex = newIndex + 1
            }, actorId, now, "PublicPhotoReused", t);
            inserted = true;
        }, () => inserted);
    }

    private async Task EnsureRecordedRoomDefaultsAsync(Guid locationId, Guid typeId, CancellationToken t)
    {
        await using var command = Command("""
            SELECT EXISTS(SELECT 1 FROM operational_tasks
              WHERE id=@type AND location_id=@location AND task_type='SYSTEM_JOB'
                AND task_data->>'recordType'='SetupRoomDefaults'
                AND task_data->'document'->>'status'='Recorded')
            """);
        command.Parameters.AddWithValue("type", typeId);
        command.Parameters.AddWithValue("location", locationId);
        if (!(bool)(await command.ExecuteScalarAsync(t))!) throw OperationsException.Missing();
    }

    public async Task<PublicRoomTypeOverrideView> PublicRoomTypeOverrideAsync(Guid locationId, Guid typeId,
        CancellationToken t)
    {
        await Open(t);
        await EnsureRecordedRoomDefaultsAsync(locationId, typeId, t);
        await using var command = Command("SELECT public_profile::text,version FROM locations WHERE id=@id");
        command.Parameters.AddWithValue("id", locationId);
        await using var reader = await command.ExecuteReaderAsync(t);
        if (!await reader.ReadAsync(t)) throw OperationsException.Missing();
        var profile = JsonSerializer.Deserialize<LocationProfile>(reader.GetString(0), Json) ?? new();
        return new(locationId, typeId, reader.GetInt32(1),
            profile.RoomTypeOverrides?.GetValueOrDefault(typeId));
    }

    public async Task<PublicRoomTypeOverrideView> UpdatePublicRoomTypeOverrideAsync(Guid actorId,
        Guid locationId, Guid typeId, PublicRoomTypeOverride? input, int expectedVersion,
        DateTimeOffset now, CancellationToken t)
    {
        var changed = false;
        _ = await PublicLocationMutation(actorId, locationId, now, t, async profile =>
        {
            await CheckPublicVersion("locations", locationId, expectedVersion, t);
            await EnsureRecordedRoomDefaultsAsync(locationId, typeId, t);
            var overrides = new Dictionary<Guid, PublicRoomTypeOverride>(profile.RoomTypeOverrides ??
                new Dictionary<Guid, PublicRoomTypeOverride>());
            if (input is null)
                changed = overrides.Remove(typeId);
            else if (!overrides.TryGetValue(typeId, out var old) ||
                     old.Description != input.Description ||
                     old.IndicativePrice != input.IndicativePrice ||
                     !old.Amenities.SequenceEqual(input.Amenities))
            {
                overrides[typeId] = input;
                changed = true;
            }
            if (changed)
                await UpdatePublicProfile("locations", locationId,
                    profile with { RoomTypeOverrides = overrides }, actorId, now,
                    "PublicRoomTypeOverrideUpdated", t);
        }, () => changed);
        return await PublicRoomTypeOverrideAsync(locationId, typeId, t);
    }

    private async Task<Guid> RoomLocationIdAsync(Guid roomId, CancellationToken t)
    {
        await using var command = Command("SELECT location_id FROM rooms WHERE id=@id");
        command.Parameters.AddWithValue("id", roomId);
        return (Guid)(await command.ExecuteScalarAsync(t) ?? throw OperationsException.Missing());
    }

    private async Task<IReadOnlyList<string>> PublishedPhotoKeysAsync(string table,
        IReadOnlyList<Guid> ids, CancellationToken t)
    {
        if (ids.Count == 0) return [];
        await using var command = Command($"""
            SELECT DISTINCT photo.value->>'objectKey' FROM {table} source
            CROSS JOIN LATERAL jsonb_array_elements(
              CASE WHEN jsonb_typeof(source.public_profile->'published'->'photos')='array'
                   THEN source.public_profile->'published'->'photos' ELSE '[]'::jsonb END) photo(value)
            WHERE source.id=ANY(@ids) AND photo.value->>'objectKey' IS NOT NULL
            """);
        command.Parameters.AddWithValue("ids", ids.ToArray());
        var keys = new List<string>();
        await using var reader = await command.ExecuteReaderAsync(t);
        while (await reader.ReadAsync(t)) keys.Add(reader.GetString(0));
        return keys;
    }

    // Location row serializes all room-album mutations, so a newly unreferenced key
    // cannot be reintroduced by another room before the cleanup worker deletes it.
    private async Task QueuePublicPhotoCleanupAsync(Guid locationId, IReadOnlyList<string> keys,
        CancellationToken t)
    {
        var safeKeys = keys.Where(key => IsManagedPublicObjectKey(locationId, key))
            .Distinct(StringComparer.Ordinal).ToArray();
        if (safeKeys.Length == 0) return;
        await using var command = Command("""
            UPDATE locations SET public_profile=jsonb_set(public_profile,'{photoCleanupKeys}',
              (CASE WHEN jsonb_typeof(public_profile->'photoCleanupKeys')='array'
                THEN public_profile->'photoCleanupKeys' ELSE '[]'::jsonb END) || CAST(@keys AS jsonb),true)
            WHERE id=@location
            """);
        command.Parameters.AddWithValue("location", locationId);
        command.Parameters.AddWithValue("keys", JsonSerializer.Serialize(safeKeys, Json));
        await command.ExecuteNonQueryAsync(t);
    }

    public async Task QueuePublicPhotoCandidateCleanupAsync(Guid locationId, string key, CancellationToken t)
    {
        if (!IsManagedPublicObjectKey(locationId, key))
            throw OperationsException.Invalid("invalid_public_photo_cleanup_key");

        await using var tx = await db.Database.BeginTransactionAsync(t);
        await Open(t);
        await using (var command = Command("SELECT id FROM locations WHERE id=@id FOR UPDATE"))
        {
            command.Parameters.AddWithValue("id", locationId);
            if (await command.ExecuteScalarAsync(t) is null) throw OperationsException.Missing();
        }
        await QueuePublicPhotoCleanupAsync(locationId, [key], t);
        await tx.CommitAsync(t);
    }

    private async Task<bool> IsPublicPhotoReferencedAsync(Guid locationId, string key, CancellationToken t)
    {
        await using var command = Command("""
            SELECT EXISTS(
              SELECT 1 FROM locations l
              CROSS JOIN LATERAL jsonb_array_elements(
                (CASE WHEN jsonb_typeof(l.public_profile->'photos')='array'
                  THEN l.public_profile->'photos' ELSE '[]'::jsonb END) ||
                (CASE WHEN jsonb_typeof(l.public_profile->'published'->'photos')='array'
                  THEN l.public_profile->'published'->'photos' ELSE '[]'::jsonb END)) p
              WHERE p->>'objectKey'=@key
            ) OR EXISTS(
              SELECT 1 FROM rooms r
              CROSS JOIN LATERAL jsonb_array_elements(
                (CASE WHEN jsonb_typeof(r.public_profile->'photos')='array'
                  THEN r.public_profile->'photos' ELSE '[]'::jsonb END) ||
                (CASE WHEN jsonb_typeof(r.public_profile->'published'->'photos')='array'
                  THEN r.public_profile->'published'->'photos' ELSE '[]'::jsonb END)) p
              WHERE p->>'objectKey'=@key
            )
            """);
        command.Parameters.AddWithValue("location", locationId);
        command.Parameters.AddWithValue("key", key);
        return (bool)(await command.ExecuteScalarAsync(t))!;
    }

    private async Task<IReadOnlyList<PublicPhotoCleanupItem>> PendingPublicPhotoCleanupAsync(
        Guid locationId, CancellationToken t)
    {
        await Open(t);
        await using var command = Command("""
            SELECT (CASE WHEN jsonb_typeof(public_profile->'photoCleanupKeys')='array'
                      THEN public_profile->'photoCleanupKeys' ELSE '[]'::jsonb END)::text
            FROM locations WHERE id=@location
            """);
        command.Parameters.AddWithValue("location", locationId);
        var payload = await command.ExecuteScalarAsync(t) as string ?? throw OperationsException.Missing();
        var pending = JsonSerializer.Deserialize<string[]>(payload, Json) ?? [];
        var keys = pending.Distinct(StringComparer.Ordinal).Take(100).ToArray();
        var result = new List<PublicPhotoCleanupItem>(keys.Length);
        foreach (var key in keys)
            result.Add(new(key, !IsManagedPublicObjectKey(locationId, key) ||
                await IsPublicPhotoReferencedAsync(locationId, key, t)));
        return result;
    }

    private async Task AcknowledgePublicPhotoCleanupAsync(Guid locationId, IReadOnlyList<string> keys,
        CancellationToken t)
    {
        if (keys.Count == 0) return;
        await using var command = Command("""
            UPDATE locations SET public_profile=jsonb_set(public_profile,'{photoCleanupKeys}',
              COALESCE((SELECT jsonb_agg(entry.value)
                        FROM jsonb_array_elements_text(
                          CASE WHEN jsonb_typeof(public_profile->'photoCleanupKeys')='array'
                            THEN public_profile->'photoCleanupKeys' ELSE '[]'::jsonb END)
                             entry(value)
                        WHERE NOT (entry.value=ANY(@keys))), '[]'::jsonb),true)
            WHERE id=@location
            """);
        command.Parameters.AddWithValue("keys", keys.ToArray());
        command.Parameters.AddWithValue("location", locationId);
        await command.ExecuteNonQueryAsync(t);
    }

    public async Task CleanupPublicPhotosAsync(Guid locationId,
        Func<string, CancellationToken, Task> deleteObject, CancellationToken t)
    {
        // Lock the Location throughout the reference check AND physical deletion.
        // All upload/reuse/delete/publish room mutations lock this parent row first;
        // otherwise another request could attach a photo between checking and deletion.
        await using var tx = await db.Database.BeginTransactionAsync(t);
        await using (var parent = Command("SELECT id FROM locations WHERE id=@id FOR UPDATE"))
        {
            parent.Parameters.AddWithValue("id", locationId);
            if (await parent.ExecuteScalarAsync(t) is null) throw OperationsException.Missing();
        }
        var pending = await PendingPublicPhotoCleanupAsync(locationId, t);
        var acknowledged = new List<string>();
        foreach (var item in pending)
        {
            if (item.IsReferenced)
            {
                acknowledged.Add(item.ObjectKey);
                continue;
            }
            try
            {
                await deleteObject(item.ObjectKey, t);
                acknowledged.Add(item.ObjectKey);
            }
            catch (Exception) when (!t.IsCancellationRequested)
            {
                // Storage temporarily unavailable: leave this key in the retry queue.
            }
        }
        await AcknowledgePublicPhotoCleanupAsync(locationId, acknowledged, t);
        await tx.CommitAsync(t);
    }
}
