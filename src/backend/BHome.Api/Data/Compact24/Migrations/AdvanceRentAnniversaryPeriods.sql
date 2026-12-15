-- Rent periods v2 are anchored to the signed room rent cycle. No historical
-- period, payment allocation, invoice, refund or tenancy row is rewritten.
-- V1 (missing version marker) continues to use the original calendar rule.
CREATE OR REPLACE FUNCTION bhome24_advance_rent_signed_price(contract_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE AS $fn$
DECLARE snapshot_text text; snapshot jsonb;
BEGIN
  SELECT h.item->'state'->>'agreedPriceSnapshot' INTO snapshot_text
  FROM contracts c CROSS JOIN LATERAL jsonb_array_elements(c.history) WITH ORDINALITY h(item,n)
  WHERE c.id=contract_id AND h.item->>'recordType'='Contract'
  ORDER BY h.n DESC LIMIT 1;
  IF snapshot_text IS NULL OR btrim(snapshot_text)='' THEN RETURN '{}'::jsonb; END IF;
  BEGIN
    snapshot:=snapshot_text::jsonb;
  EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'Signed rent period snapshot is invalid' USING ERRCODE='23514';
  END;
  IF jsonb_typeof(snapshot)<>'object' THEN
    RAISE EXCEPTION 'Signed rent period snapshot must be an object' USING ERRCODE='23514';
  END IF;
  RETURN snapshot;
END $fn$;

CREATE OR REPLACE FUNCTION bhome24_advance_rent_period_version(contract_id uuid)
RETURNS integer LANGUAGE plpgsql STABLE AS $fn$
DECLARE snapshot jsonb; version_value text; snapshot_text text;
BEGIN
  -- Historical V1 snapshots never contained the marker; do not parse or
  -- reinterpret their original price payloads.
  SELECT h.item->'state'->>'agreedPriceSnapshot' INTO snapshot_text
  FROM contracts c CROSS JOIN LATERAL jsonb_array_elements(c.history) WITH ORDINALITY h(item,n)
  WHERE c.id=contract_id AND h.item->>'recordType'='Contract'
  ORDER BY h.n DESC LIMIT 1;
  IF snapshot_text IS NULL OR position('"RentPeriodVersion"' IN snapshot_text)=0 THEN RETURN 1; END IF;
  snapshot:=bhome24_advance_rent_signed_price(contract_id);
  version_value:=snapshot->>'RentPeriodVersion';
  IF version_value IS NULL THEN RETURN 1; END IF;
  IF jsonb_typeof(snapshot->'RentPeriodVersion')='number' AND version_value IN ('1','2') THEN
    RETURN version_value::integer;
  END IF;
  RAISE EXCEPTION 'Unsupported signed rent period version' USING ERRCODE='23514';
END $fn$;

-- Replace only the two PA1 guard bodies. The original triggers and all their
-- locks, money caps, append-only checks and room/mode restrictions remain.
CREATE OR REPLACE FUNCTION bhome24_advance_rent_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE b advance_rent_batches%ROWTYPE; p advance_rent_periods%ROWTYPE; original advance_rent_usages%ROWTYPE;
  used numeric; line_amount numeric; charge_period date; target_room uuid; target_contract uuid; target_mode text; allocation payment_allocations%ROWTYPE;
  obligation_used numeric; obligation_amount numeric; ordinary_paid numeric; v2 boolean; anchored_source boolean;
  cycle_id uuid; signed_price jsonb;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('bhome-payment-ledger-v1',0));
  IF TG_TABLE_NAME='advance_rent_usages' THEN
    IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Rent usage history is append only' USING ERRCODE='23514'; END IF;
    SELECT * INTO p FROM advance_rent_periods WHERE id=NEW.period_id FOR UPDATE;
    SELECT * INTO b FROM advance_rent_batches WHERE id=p.batch_id FOR UPDATE;
    IF b.status<>'FUNDED' OR p.state<>'AVAILABLE' THEN RAISE EXCEPTION 'Rent period is not available' USING ERRCODE='23514'; END IF;
    IF NEW.amount<0 THEN
      SELECT * INTO original FROM advance_rent_usages WHERE id=NEW.reversal_of_usage_id;
      IF original.id IS NULL OR original.amount<=0 OR NEW.amount<>-original.amount OR original.period_id<>NEW.period_id OR
        original.invoice_id IS DISTINCT FROM NEW.invoice_id OR original.settlement_contract_id IS DISTINCT FROM NEW.settlement_contract_id OR
        original.settlement_receivable_id IS DISTINCT FROM NEW.settlement_receivable_id THEN
        RAISE EXCEPTION 'Rent reversal must exactly reference its original use' USING ERRCODE='23514';
      END IF;
      RETURN NEW;
    END IF;
    IF NEW.reversal_of_usage_id IS NOT NULL THEN RAISE EXCEPTION 'Invalid positive rent reversal' USING ERRCODE='23514'; END IF;
    SELECT COALESCE(sum(amount),0) INTO used FROM advance_rent_usages WHERE period_id=p.id;
    IF NEW.amount+used>p.amount THEN RAISE EXCEPTION 'Rent period overspent' USING ERRCODE='23514'; END IF;
    v2:=bhome24_advance_rent_period_version(b.source_contract_id)=2;
    IF v2 THEN
      signed_price:=bhome24_advance_rent_signed_price(b.source_contract_id);
      cycle_id:=(signed_price->>'RentCycleId')::uuid;
      IF cycle_id IS NULL OR cycle_id='00000000-0000-0000-0000-000000000000'::uuid THEN
        RAISE EXCEPTION 'Signed rent cycle identity is missing' USING ERRCODE='23514';
      END IF;
    END IF;
    IF NEW.invoice_id IS NOT NULL THEN
      SELECT i.room_id,i.contract_id,bhome24_contract_payment_mode(i.contract_id),
        COALESCE(((nullif(l.calculation_snapshot->'compactState'->>'utilityCalculationSnapshot',''))::jsonb->'source'->>'BillingPeriod')::date,
          ((nullif(l.calculation_snapshot->'compactState'->>'utilityCalculationSnapshot',''))::jsonb->'source'->>'billingPeriod')::date,i.billing_period),l.amount
        INTO target_room,target_contract,target_mode,charge_period,line_amount
        FROM invoices i JOIN invoice_items l ON l.invoice_id=i.id AND l.charge_code='RENT'
        WHERE i.id=NEW.invoice_id AND i.status=1;
      SELECT line_amount+COALESCE(sum((decision_snapshot->>'delta')::numeric),0) INTO line_amount FROM invoice_adjustments
        WHERE invoice_id=NEW.invoice_id AND decision_snapshot->>'outcome'='Approved'
          AND (decision_snapshot->>'invoiceStatus')::int=1 AND decision_snapshot->>'chargeCode'='RENT';
      SELECT base_total_amount+COALESCE((SELECT sum((decision_snapshot->>'delta')::numeric) FROM invoice_adjustments
        WHERE invoice_id=NEW.invoice_id AND decision_snapshot->>'outcome'='Approved' AND (decision_snapshot->>'invoiceStatus')::int=1),0)
        INTO obligation_amount FROM invoices WHERE id=NEW.invoice_id;
      SELECT COALESCE(sum(amount),0) INTO ordinary_paid FROM payment_allocations WHERE target_invoice_id=NEW.invoice_id;
      SELECT COALESCE(sum(amount),0) INTO obligation_used FROM advance_rent_usages WHERE invoice_id=NEW.invoice_id;
      IF v2 THEN
        SELECT EXISTS(SELECT 1 FROM invoice_items l
          WHERE l.invoice_id=NEW.invoice_id AND l.charge_code='RENT'
            AND (nullif(l.calculation_snapshot->'compactState'->>'utilityCalculationSnapshot','')::jsonb->>'kind')
              IN ('FixedChargeCoverage/v1','FixedChargeCoverage/v2')
            AND (nullif(l.calculation_snapshot->'compactState'->>'utilityCalculationSnapshot','')::jsonb->'source'->>'ChargeCode')='RENT'
            AND (nullif(l.calculation_snapshot->'compactState'->>'utilityCalculationSnapshot','')::jsonb->'source'->>'BillingPeriod')=p.period_start::text
            AND (nullif(l.calculation_snapshot->'compactState'->>'utilityCalculationSnapshot','')::jsonb->'source'->>'RentCycleId')=cycle_id::text)
          INTO anchored_source;
      END IF;
    ELSE
      SELECT c.room_id,c.id,bhome24_contract_payment_mode(c.id),
        (h->'state'->'fixedCharge'->>'billingPeriod')::date,(h->'state'->>'amount')::numeric
        INTO target_room,target_contract,target_mode,charge_period,line_amount
        FROM contracts c CROSS JOIN LATERAL jsonb_array_elements(c.history) h
        WHERE c.id=NEW.settlement_contract_id AND h->>'recordType'='SettlementReceivableV1'
          AND h->'state'->>'id'=NEW.settlement_receivable_id::text AND h->'state'->'fixedCharge'->>'chargeCode'='RENT';
      obligation_amount:=line_amount;
      SELECT COALESCE(sum(amount),0) INTO ordinary_paid FROM payment_allocations WHERE target_settlement_contract_id=NEW.settlement_contract_id
        AND settlement_receivable_id=NEW.settlement_receivable_id;
      SELECT COALESCE(sum(amount),0) INTO obligation_used FROM advance_rent_usages WHERE settlement_contract_id=NEW.settlement_contract_id
        AND settlement_receivable_id=NEW.settlement_receivable_id;
      IF v2 THEN
        SELECT EXISTS(SELECT 1 FROM contracts c CROSS JOIN LATERAL jsonb_array_elements(c.history) h
          WHERE c.id=NEW.settlement_contract_id AND h->>'recordType'='SettlementReceivableV1'
            AND h->'state'->>'id'=NEW.settlement_receivable_id::text
            AND h->'state'->>'kind'='FinalFixed'
            AND h->'state'->'fixedCharge'->>'chargeCode'='RENT'
            AND h->'state'->'fixedCharge'->>'billingPeriod'=p.period_start::text
            AND h->'state'->'fixedCharge'->>'rentCycleId'=cycle_id::text)
          INTO anchored_source;
      END IF;
    END IF;
    IF target_room IS DISTINCT FROM b.room_id OR target_mode IS DISTINCT FROM b.payment_mode OR line_amount IS NULL OR
      (CASE WHEN v2 THEN p.period_start IS DISTINCT FROM charge_period OR COALESCE(anchored_source,false)=false
        ELSE date_trunc('month',p.period_start)::date IS DISTINCT FROM charge_period END) OR
      (v2 AND NOT EXISTS(SELECT 1 FROM contracts c WHERE c.id=b.source_contract_id AND c.snapshot_hash=b.snapshot_hash)) OR
      NEW.amount+obligation_used>line_amount OR NEW.amount+obligation_used+ordinary_paid>obligation_amount OR
      NOT EXISTS(SELECT 1 FROM advance_rent_tenancy_contracts WHERE tenancy_id=b.tenancy_id AND contract_id=target_contract) THEN
      RAISE EXCEPTION 'Rent usage must match the same tenancy and rent charge period' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  ELSIF TG_TABLE_NAME='advance_rent_periods' THEN
    SELECT * INTO b FROM advance_rent_batches WHERE id=COALESCE(NEW.batch_id,OLD.batch_id);
    IF TG_OP='DELETE' THEN
      IF b.status<>'REGISTERED' OR b.source_payment_id IS NOT NULL OR EXISTS(SELECT 1 FROM contracts WHERE id=b.source_contract_id AND status<>0) THEN RAISE EXCEPTION 'Signed or funded rent history is immutable' USING ERRCODE='23514'; END IF;
      RETURN OLD;
    END IF;
    IF TG_OP='UPDATE' AND (ROW(OLD.id,OLD.batch_id,OLD.ordinal,OLD.period_start,OLD.period_end,OLD.amount) IS DISTINCT FROM
      ROW(NEW.id,NEW.batch_id,NEW.ordinal,NEW.period_start,NEW.period_end,NEW.amount) OR OLD.state IN ('RELEASED','INITIAL','COVERED')) THEN
      RAISE EXCEPTION 'Funded rent terms are immutable' USING ERRCODE='23514';
    END IF;
    IF TG_OP='UPDATE' AND NOT ((OLD.state='REGISTERED' AND NEW.state IN ('INITIAL','COVERED','AVAILABLE')) OR
      (OLD.state='AVAILABLE' AND NEW.state='RELEASED')) THEN RAISE EXCEPTION 'Invalid rent period transition' USING ERRCODE='23514'; END IF;
    IF NEW.state IN ('INITIAL','AVAILABLE') THEN
      SELECT * INTO allocation FROM payment_allocations WHERE id=b.rent_allocation_id AND source_payment_id=b.source_payment_id AND target_initial_contract_id=b.source_contract_id;
      SELECT COALESCE(sum(amount),0) INTO used FROM advance_rent_periods WHERE batch_id=b.id AND id<>NEW.id AND state IN ('INITIAL','AVAILABLE','RELEASED');
      IF allocation.id IS NULL OR NEW.amount+used>allocation.amount THEN RAISE EXCEPTION 'Rent reservation exceeds verified allocation' USING ERRCODE='23514'; END IF;
    END IF;
    IF NEW.state='RELEASED' THEN
      IF b.status NOT IN ('FUNDED','EXHAUSTED') THEN RAISE EXCEPTION 'Only ongoing rent can enter settlement' USING ERRCODE='23514'; END IF;
      SELECT COALESCE(sum(amount),0) INTO used FROM advance_rent_usages WHERE period_id=NEW.id;
      IF NEW.released_amount<>NEW.amount-used THEN RAISE EXCEPTION 'Released rent must preserve exact unused funds' USING ERRCODE='23514'; END IF;
    END IF;
    RETURN NEW;
  ELSE
    IF TG_OP='DELETE' THEN
      IF OLD.status<>'REGISTERED' OR OLD.source_payment_id IS NOT NULL OR EXISTS(SELECT 1 FROM contracts WHERE id=OLD.source_contract_id AND status<>0) THEN RAISE EXCEPTION 'Signed or funded rent batch is immutable' USING ERRCODE='23514'; END IF;
      RETURN OLD;
    END IF;
    IF TG_OP='UPDATE' AND EXISTS(SELECT 1 FROM contracts WHERE id=OLD.source_contract_id AND status<>0) AND
      ROW(OLD.room_id,OLD.source_contract_id,OLD.tenancy_id,OLD.payment_mode,OLD.snapshot_hash,OLD.requested_periods,OLD.mandatory_amount)
      IS DISTINCT FROM ROW(NEW.room_id,NEW.source_contract_id,NEW.tenancy_id,NEW.payment_mode,NEW.snapshot_hash,NEW.requested_periods,NEW.mandatory_amount) THEN
      RAISE EXCEPTION 'Signed advance rent terms are immutable' USING ERRCODE='23514';
    END IF;
    IF TG_OP='UPDATE' AND OLD.source_payment_id IS NOT NULL AND
      ROW(OLD.id,OLD.room_id,OLD.source_contract_id,OLD.tenancy_id,OLD.payment_mode,OLD.snapshot_hash,OLD.requested_periods,OLD.source_payment_id,OLD.rent_allocation_id,OLD.closed_at)
      IS DISTINCT FROM ROW(NEW.id,NEW.room_id,NEW.source_contract_id,NEW.tenancy_id,NEW.payment_mode,NEW.snapshot_hash,NEW.requested_periods,NEW.source_payment_id,NEW.rent_allocation_id,NEW.closed_at) THEN
      RAISE EXCEPTION 'Funded rent source is immutable' USING ERRCODE='23514';
    END IF;
    IF TG_OP='UPDATE' AND OLD.status IN ('SETTLED','CANCELLED') THEN RAISE EXCEPTION 'Closed rent batch is terminal' USING ERRCODE='23514'; END IF;
    IF NEW.status='SETTLED' AND (NEW.settlement_contract_id IS NULL OR NOT EXISTS(SELECT 1 FROM advance_rent_tenancy_contracts
        WHERE tenancy_id=NEW.tenancy_id AND contract_id=NEW.settlement_contract_id) OR EXISTS(SELECT 1 FROM contracts c
        WHERE c.room_id=NEW.room_id AND c.id<>NEW.settlement_contract_id AND c.contract_type IN ('MAIN','RENEWAL')
          AND c.status IN (3,7) AND c.activated_at IS NOT NULL AND c.actual_end_date IS NULL AND bhome24_contract_payment_mode(c.id)=NEW.payment_mode)) THEN
      RAISE EXCEPTION 'Only the last physical departure can settle room rent' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;
END $fn$;

CREATE OR REPLACE FUNCTION bhome24_advance_rent_plan_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE b advance_rent_batches%ROWTYPE; c contracts%ROWTYPE; invalid boolean;
  period_version integer; months_between integer; maximum_periods integer;
  cycle_anchor date; cycle_id uuid; first_offset integer; last_offset integer;
  legal_months integer; legal_maximum integer; signed_price jsonb;
BEGIN
  IF TG_TABLE_NAME='advance_rent_batches' THEN SELECT * INTO b FROM advance_rent_batches WHERE id=NEW.id;
  ELSE SELECT * INTO b FROM advance_rent_batches WHERE id=NEW.batch_id;
  END IF;
  IF b.id IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO c FROM contracts WHERE id=b.source_contract_id;
  IF c.id IS NULL THEN
    RAISE EXCEPTION 'Advance rent plan must bind the exact MAIN terms and environment' USING ERRCODE='23514';
  END IF;
  period_version:=bhome24_advance_rent_period_version(b.source_contract_id);
  IF period_version=2 THEN
    signed_price:=bhome24_advance_rent_signed_price(b.source_contract_id);
    cycle_anchor:=(signed_price->>'RentCycleAnchor')::date;
    cycle_id:=(signed_price->>'RentCycleId')::uuid;
    IF cycle_anchor IS NULL OR cycle_anchor>c.start_date OR cycle_id IS NULL OR
      cycle_id='00000000-0000-0000-0000-000000000000'::uuid THEN
      RAISE EXCEPTION 'Advance rent plan requires a signed room cycle' USING ERRCODE='23514';
    END IF;
    first_offset:=(extract(year FROM c.start_date)-extract(year FROM cycle_anchor))*12+
      extract(month FROM c.start_date)-extract(month FROM cycle_anchor);
    IF (cycle_anchor+first_offset*interval '1 month')::date>c.start_date THEN first_offset:=first_offset-1; END IF;
    months_between:=(extract(year FROM c.end_date)-extract(year FROM cycle_anchor))*12+
      extract(month FROM c.end_date)-extract(month FROM cycle_anchor);
    last_offset:=months_between;
    IF (cycle_anchor+last_offset*interval '1 month')::date>c.end_date THEN last_offset:=last_offset-1; END IF;
    legal_months:=(extract(year FROM c.end_date)-extract(year FROM c.start_date))*12+
      extract(month FROM c.end_date)-extract(month FROM c.start_date);
    legal_maximum:=legal_months+
      CASE WHEN (c.start_date+legal_months*interval '1 month')::date<=c.end_date THEN 1 ELSE 0 END;
    maximum_periods:=LEAST(last_offset-first_offset+1,legal_maximum);
  ELSE
    months_between:=(extract(year FROM c.end_date)-extract(year FROM c.start_date))*12+
      extract(month FROM c.end_date)-extract(month FROM c.start_date);
    maximum_periods:=months_between+1;
  END IF;
  IF c.contract_type<>'MAIN' OR c.room_id<>b.room_id OR b.payment_mode IS DISTINCT FROM bhome24_contract_payment_mode(c.id) OR
    b.requested_periods<>(SELECT count(*) FROM advance_rent_periods WHERE batch_id=b.id) OR
    b.requested_periods>maximum_periods OR
    (c.status<>0 AND b.snapshot_hash IS DISTINCT FROM c.snapshot_hash) THEN
    RAISE EXCEPTION 'Advance rent plan must bind the exact MAIN terms and environment' USING ERRCODE='23514';
  END IF;
  IF period_version=2 THEN
    SELECT EXISTS(SELECT 1 FROM advance_rent_periods p WHERE p.batch_id=b.id AND
      (p.ordinal>b.requested_periods OR p.amount<>c.monthly_rent OR
       p.period_start<>(cycle_anchor+(first_offset+p.ordinal-1)*interval '1 month')::date OR
       p.period_start>c.end_date OR
       p.period_end<>LEAST(c.end_date,(cycle_anchor+(first_offset+p.ordinal)*interval '1 month')::date-1))) INTO invalid;
  ELSE
    SELECT EXISTS(SELECT 1 FROM advance_rent_periods p WHERE p.batch_id=b.id AND (p.ordinal>b.requested_periods OR
      p.amount<>c.monthly_rent OR p.period_start<>CASE WHEN p.ordinal=1 THEN c.start_date ELSE
        (date_trunc('month',c.start_date)+(p.ordinal-1)*interval '1 month')::date END OR
      p.period_end<>LEAST(c.end_date,(date_trunc('month',c.start_date)+p.ordinal*interval '1 month'-interval '1 day')::date))) INTO invalid;
  END IF;
  IF invalid THEN RAISE EXCEPTION 'Advance rent periods exceed or differ from signed rent terms' USING ERRCODE='23514'; END IF;
  RETURN NULL;
END $fn$;
