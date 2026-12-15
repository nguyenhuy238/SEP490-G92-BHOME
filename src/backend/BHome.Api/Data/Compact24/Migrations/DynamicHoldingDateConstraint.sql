-- Dynamic Holding schema 2 has no room-hold expiry until verified full payment.
-- Identify it from the backend-sealed snapshot in the latest typed Contract history row.
CREATE OR REPLACE FUNCTION bhome_dynamic_holding_date_exception(
    p_contract_type text, p_status smallint, p_start date, p_end date,
    p_holding_expiry timestamptz, p_history jsonb)
RETURNS boolean
LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
    s jsonb;
    price_snapshot jsonb;
    policy jsonb;
    lifecycle jsonb;
    schema_version integer;
    holding_days integer;
    full_paid timestamptz;
    expiry timestamptz;
    deadline timestamptz;
    signed_at timestamptz;
BEGIN
    IF p_contract_type <> 'HOLDING' OR p_start IS NULL OR p_end IS DISTINCT FROM p_start OR jsonb_typeof(p_history) <> 'array' THEN
        RETURN false;
    END IF;

    SELECT item->'state' INTO s
    FROM jsonb_array_elements(p_history) WITH ORDINALITY h(item, n)
    WHERE item->>'recordType' = 'Contract' AND jsonb_typeof(item->'state') = 'object'
    ORDER BY n DESC LIMIT 1;
    IF s IS NULL OR jsonb_typeof(s->'agreedPriceSnapshot') <> 'string' OR
       (s ? 'holdingLifecycleSnapshot' AND jsonb_typeof(s->'holdingLifecycleSnapshot') <> 'string') THEN RETURN false; END IF;

    price_snapshot := (s->>'agreedPriceSnapshot')::jsonb;
    policy := price_snapshot->'HoldingPolicy';
    IF jsonb_typeof(policy) <> 'object' OR (policy->>'PolicySchemaVersion') !~ '^[0-9]+$' OR
       (policy->>'HoldingDays') !~ '^[0-9]+$' THEN RETURN false; END IF;
    schema_version := (policy->>'PolicySchemaVersion')::integer;
    holding_days := (policy->>'HoldingDays')::integer;
    IF schema_version <> 2 OR holding_days < 1 OR holding_days > 30 THEN RETURN false; END IF;

    lifecycle := CASE WHEN COALESCE(s->>'holdingLifecycleSnapshot', '') = '' THEN '{}'::jsonb
        ELSE (s->>'holdingLifecycleSnapshot')::jsonb END;
    IF jsonb_typeof(lifecycle) <> 'object' THEN RETURN false; END IF;
    full_paid := NULLIF(lifecycle->>'FullPaymentConfirmedAt', '')::timestamptz;
    expiry := NULLIF(lifecycle->>'HoldingExpiryAt', '')::timestamptz;
    deadline := NULLIF(lifecycle->>'PaymentDeadlineAt', '')::timestamptz;
    signed_at := NULLIF(lifecycle->>'BothPartiesSignedAt', '')::timestamptz;

    IF p_status IN (0, 1, 2) OR (p_status = 6 AND full_paid IS NULL) THEN
        RETURN p_holding_expiry IS NULL AND full_paid IS NULL AND expiry IS NULL;
    END IF;
    IF p_status IN (3, 6, 7, 8) AND full_paid IS NOT NULL AND expiry IS NOT NULL AND
       signed_at IS NOT NULL AND deadline IS NOT NULL AND expiry = full_paid + make_interval(days => holding_days) AND
       p_holding_expiry = expiry AND deadline >= signed_at THEN
        RETURN true;
    END IF;
    RETURN false;
EXCEPTION WHEN others THEN
    RETURN false;
END;
$$;

ALTER TABLE contracts DROP CONSTRAINT contracts_check;
ALTER TABLE contracts ADD CONSTRAINT contracts_check CHECK (
    end_date > start_date OR bhome_dynamic_holding_date_exception(
        contract_type, status, start_date, end_date, holding_expiry_at, history));
