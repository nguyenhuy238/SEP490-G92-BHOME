-- BF-02 read-only audit. Run against the intended BHOME Compact24 database only.
-- Reports aggregate counts, not Staff names, email addresses or credentials.
BEGIN READ ONLY;
WITH business_date AS (
    SELECT (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS today
), assignments AS (
    SELECT l.id AS location_id,
           (a->>'staffUserId')::uuid AS staff_id,
           (a->>'startDate')::date AS start_date,
           (a->>'endDate')::date AS end_date
    FROM locations l CROSS JOIN LATERAL jsonb_array_elements(l.staff_assignments) a
), classified AS (
    SELECT CASE
        WHEN a.end_date < d.today THEN 'historical_preserve'
        WHEN a.end_date IS NULL OR a.end_date = DATE '9999-12-31' THEN 'missing_finite_end'
        WHEN a.start_date IS NULL OR a.start_date > a.end_date THEN 'invalid_range'
        WHEN NOT EXISTS (SELECT 1 FROM users u WHERE u.id = a.staff_id AND u.is_active
                         AND 'Staff' = ANY(u.roles)) THEN 'staff_account_unavailable'
        WHEN (SELECT count(*) FROM staff_employments e WHERE e.staff_user_id = a.staff_id
              AND e.start_date <= a.end_date AND (e.end_date IS NULL OR e.end_date >= a.start_date)) <> 1
            THEN 'missing_or_ambiguous_employment'
        WHEN NOT EXISTS (SELECT 1 FROM staff_employments e WHERE e.staff_user_id = a.staff_id
                          AND e.start_date <= a.start_date AND (e.end_date IS NULL OR e.end_date > a.end_date)
                          AND lower(btrim(e.status)) = 'active') THEN 'outside_active_employment'
        ELSE 'valid'
    END AS audit_status
    FROM assignments a CROSS JOIN business_date d
)
SELECT audit_status, count(*) AS assignment_count FROM classified
GROUP BY audit_status ORDER BY audit_status;
ROLLBACK;
