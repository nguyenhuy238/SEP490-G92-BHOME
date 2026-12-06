using BHome.Application.Operations;

namespace BHome.Infrastructure.Modules.Operations;

internal sealed partial class CompactOperationsRepository
{
    // Read projection only: activation retries and previously active contracts need no task inserts.
    public async Task<IReadOnlyList<ResidenceHomeTask>> ResidenceHomeTasksAsync(Guid tenantId, DateOnly today, CancellationToken t)
    {
        await Open(t);
        await using var command = Command("""
            WITH RECURSIVE eligible AS (
                SELECT c.id,c.previous_contract_id,c.room_id,c.owner_signer_id,c.tenant_user_id,
                    cr.resident_id,cr.registration_status,cr.owner_confirmed_at,cr.history,
                    cr.actual_residence_from,rm.room_number
                FROM contracts c JOIN rooms rm ON rm.id=c.room_id
                JOIN contract_residents cr ON cr.contract_id=c.id JOIN residents r ON r.id=cr.resident_id
                WHERE c.status=3 AND c.contract_type IN ('MAIN','RENEWAL')
                    AND c.start_date<=@today AND c.end_date>=@today AND c.actual_end_date IS NULL
                    AND cr.actual_move_out_date IS NULL
                    AND (c.tenant_user_id=@tenant OR r.user_id=@tenant)
            ), ancestry AS (
                SELECT DISTINCT e.id AS current_id,p.id,p.previous_contract_id,p.room_id,p.owner_signer_id,
                    p.tenant_user_id,1 AS depth,ARRAY[e.id,p.id] AS visited
                FROM eligible e JOIN contracts p ON p.id=e.previous_contract_id
                WHERE p.room_id=e.room_id AND p.owner_signer_id=e.owner_signer_id
                    AND p.tenant_user_id IS NOT DISTINCT FROM e.tenant_user_id
                UNION ALL
                SELECT a.current_id,p.id,p.previous_contract_id,p.room_id,p.owner_signer_id,p.tenant_user_id,
                    a.depth+1,a.visited||p.id
                FROM ancestry a JOIN contracts p ON p.id=a.previous_contract_id
                WHERE p.room_id=a.room_id AND p.owner_signer_id=a.owner_signer_id
                    AND p.tenant_user_id IS NOT DISTINCT FROM a.tenant_user_id
                    AND NOT p.id=ANY(a.visited) AND a.depth<100
            ), members AS (
                SELECT e.*,
                    COALESCE((SELECT (h.value->>'registrationRequired')::boolean
                        FROM jsonb_array_elements(e.history) WITH ORDINALITY h(value,n)
                        WHERE h.value->>'action'='TrackingConfigured' ORDER BY h.n DESC LIMIT 1),true) AS required,
                    (SELECT (h.value->>'registrationDeadline')::date
                        FROM jsonb_array_elements(e.history) WITH ORDINALITY h(value,n)
                        WHERE h.value->>'action'='AccommodationConfirmed'
                            AND h.value->>'actualResidenceFrom'=e.actual_residence_from::text
                        ORDER BY h.n DESC LIMIT 1) AS deadline,
                    COALESCE(e.registration_status='Completed' AND e.owner_confirmed_at IS NOT NULL,false)
                    OR (COALESCE(e.registration_status,'Pending')='Pending'
                        AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(e.history) h
                            WHERE h->>'action' IN ('TenantStatusUpdated','EvidenceUploaded','TrackingConfigured',
                                'OwnerConfirmed','AccommodationConfirmed'))
                        AND COALESCE(prior.registration_status='Completed' AND prior.owner_confirmed_at IS NOT NULL
                            AND (prior.expires IS NULL OR prior.expires>=@today),false)) AS done
                FROM eligible e
                LEFT JOIN LATERAL (
                    SELECT cr.registration_status,cr.owner_confirmed_at,
                        (SELECT (h.value->>'registrationExpiresOn')::date
                            FROM jsonb_array_elements(cr.history) WITH ORDINALITY h(value,n)
                            WHERE h.value ? 'registrationExpiresOn' ORDER BY h.n DESC LIMIT 1) AS expires
                    FROM ancestry a JOIN contract_residents cr ON cr.contract_id=a.id
                    WHERE a.current_id=e.id AND cr.resident_id=e.resident_id
                    ORDER BY a.depth LIMIT 1
                ) prior ON true
            )
            SELECT id,room_number,count(*) FILTER (WHERE done)::int,count(*)::int,
                CASE WHEN bool_or(NOT done AND deadline<@today) THEN 'Overdue'
                    WHEN bool_and(done OR COALESCE(registration_status,'Pending')='Completed') THEN 'AwaitingConfirmation'
                    WHEN bool_or(done OR COALESCE(registration_status,'Pending')<>'Pending') THEN 'InProgress'
                    ELSE 'Pending' END,
                min(deadline) FILTER (WHERE NOT done)
            FROM members WHERE required
            GROUP BY id,room_number HAVING bool_or(NOT done)
            ORDER BY min(deadline) FILTER (WHERE NOT done) NULLS LAST,id
            """);
        command.Parameters.AddWithValue("tenant", tenantId);
        command.Parameters.AddWithValue("today", today);
        var result = new List<ResidenceHomeTask>();
        await using var reader = await command.ExecuteReaderAsync(t);
        while (await reader.ReadAsync(t)) result.Add(new(reader.GetGuid(0), reader.GetString(1),
            reader.GetInt32(2), reader.GetInt32(3), reader.GetString(4),
            reader.IsDBNull(5) ? null : reader.GetFieldValue<DateOnly>(5)));
        return result;
    }
}
