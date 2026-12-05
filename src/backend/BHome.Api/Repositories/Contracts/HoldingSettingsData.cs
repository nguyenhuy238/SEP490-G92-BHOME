using System.Text.Json;
using BHome.Application.Contracts;
using BHome.Infrastructure.IdentityAccess;
using BHome.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;

namespace BHome.Infrastructure.Contracts;

internal sealed class HoldingSettingsData(BHomePersistenceContext db) : IHoldingSettingsData
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);

    public async Task<HoldingSettings?> GetForOwnerAsync(Guid ownerUserId, CancellationToken t)
    {
        var json = await db.Database.SqlQuery<string>($"SELECT COALESCE(business_profile->'holdingContractPolicy'->'current','null'::jsonb)::text AS \"Value\" FROM public.users WHERE id={ownerUserId} AND 'Owner'=ANY(roles)").SingleOrDefaultAsync(t)
            ?? throw ContractException.Missing();
        return JsonSerializer.Deserialize<HoldingSettings>(json, JsonOptions);
    }

    public async Task<HoldingSettings?> GetForLocationAsync(Guid locationId, CancellationToken t)
    {
        Guid[] ownerId;
        if (db is BHome.Infrastructure.Persistence.Compact24.Compact24DbContext)
        {
            ownerId = await db.Database.SqlQuery<Guid>($"SELECT id AS \"Value\" FROM public.users WHERE 'Owner'=ANY(roles) ORDER BY id LIMIT 2").ToArrayAsync(t);
        }
        else
        {
            ownerId = await db.Database.SqlQuery<Guid>($"""
            SELECT u.id AS "Value"
            FROM public.users u
            WHERE 'Owner'=ANY(u.roles)
              AND (
                u.business_profile->'chain'->>'id' = (SELECT chain_id::text FROM public.locations WHERE id={locationId} AND is_active)
                OR (SELECT count(*) FROM public.users WHERE 'Owner'=ANY(roles)) = 1
              )
            ORDER BY u.id LIMIT 2
            """).ToArrayAsync(t);
        }
        if (ownerId.Length != 1) throw ContractException.Conflict("holding_owner_scope_unavailable");
        if (!await db.Database.SqlQuery<Guid>($"SELECT id AS \"Value\" FROM public.locations WHERE id={locationId} AND is_active").AnyAsync(t))
            throw ContractException.Missing();
        return await GetForOwnerAsync(ownerId[0], t);
    }

    public async Task<IReadOnlyList<HoldingSettings>> HistoryForOwnerAsync(Guid ownerUserId, CancellationToken t)
    {
        var rows = await db.Database.SqlQuery<string>($"SELECT entry::text AS \"Value\" FROM public.users CROSS JOIN LATERAL jsonb_array_elements(COALESCE(business_profile->'holdingContractPolicy'->'versions','[]'::jsonb)) entry WHERE id={ownerUserId} AND 'Owner'=ANY(roles) ORDER BY (entry->>'version')::int DESC").ToArrayAsync(t);
        return rows.Select(row => JsonSerializer.Deserialize<HoldingSettings>(row, JsonOptions)
            ?? throw ContractException.Conflict("holding_settings_invalid_history")).ToArray();
    }

    public async Task SetForOwnerAsync(Guid ownerUserId, HoldingSettingsInput input, Guid actor, DateTimeOffset now, CancellationToken t)
    {
        await using var tx = await db.Database.BeginTransactionAsync(t);
        await db.Database.ExecuteSqlInterpolatedAsync($"SELECT pg_advisory_xact_lock(hashtextextended({ownerUserId.ToString()},0))", t);
        var locked = await db.Database.SqlQuery<Guid>($"SELECT id AS \"Value\" FROM public.users WHERE id={ownerUserId} AND 'Owner'=ANY(roles) FOR UPDATE").SingleOrDefaultAsync(t);
        if (locked == Guid.Empty) throw ContractException.Missing();
        var current = await GetForOwnerAsync(ownerUserId, t);
        if ((current?.Version ?? 0) != input.ExpectedVersion) throw ContractException.Conflict("holding_settings_changed_reload");
        var settings = HoldingPolicyRules.Next(current, ownerUserId, input, actor, now);
        if (current is not null && settings with { Version = current.Version, UpdatedAt = current.UpdatedAt, UpdatedByUserId = current.UpdatedByUserId } == current)
        {
            await tx.CommitAsync(t);
            return;
        }

        var policy = JsonSerializer.Serialize(settings, JsonOptions);
        var legacy = JsonSerializer.Serialize(new { recordType = "GlobalHoldingPolicyConfigured", recordedAt = now, actorId = actor, state = settings }, JsonOptions);
        // Append raw historical JSON rather than deserialize/rewrite older schema versions.
        await db.Database.ExecuteSqlInterpolatedAsync($"UPDATE public.users SET business_profile=jsonb_set(COALESCE(business_profile,'{{}}'::jsonb), '{{holdingContractPolicy}}', jsonb_build_object('current',CAST({policy} AS jsonb),'versions',COALESCE(business_profile->'holdingContractPolicy'->'versions','[]'::jsonb)||jsonb_build_array(CAST({policy} AS jsonb))), true), history=history||jsonb_build_array(CAST({legacy} AS jsonb)) WHERE id={ownerUserId}", t);
        await SecurityAuditWrites.AppendAsync(db, new(Guid.NewGuid(), actor, null, null,
            "GlobalHoldingPolicyConfigured", true, now, "Owner", ownerUserId), t);
        await tx.CommitAsync(t);
    }
}
