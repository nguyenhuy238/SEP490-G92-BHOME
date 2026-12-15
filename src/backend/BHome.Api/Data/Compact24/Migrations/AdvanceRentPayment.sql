-- PA1 adds a restricted rent reservation ledger, not a wallet. Existing money rows remain immutable.
CREATE TABLE IF NOT EXISTS advance_rent_batches (
    id uuid PRIMARY KEY,
    room_id uuid NOT NULL REFERENCES rooms(id),
    source_contract_id uuid NOT NULL UNIQUE REFERENCES contracts(id) DEFERRABLE INITIALLY DEFERRED,
    tenancy_id uuid NOT NULL,
    payment_mode varchar(10) NOT NULL CHECK (payment_mode IN ('Test','Live')),
    snapshot_hash text NOT NULL,
    requested_periods integer NOT NULL CHECK (requested_periods>1),
    mandatory_amount numeric(18,0) NOT NULL CHECK (mandatory_amount>=0),
    source_payment_id uuid REFERENCES payments(id),
    rent_allocation_id uuid REFERENCES payment_allocations(id),
    status varchar(20) NOT NULL CHECK (status IN ('REGISTERED','FUNDED','EXHAUSTED','SETTLED','CANCELLED')),
    closed_at timestamptz,
    settled_at timestamptz,
    settlement_contract_id uuid REFERENCES contracts(id),
    created_at timestamptz NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_advance_rent_open_room ON advance_rent_batches(room_id,payment_mode) WHERE status IN ('REGISTERED','FUNDED');
CREATE TABLE IF NOT EXISTS advance_rent_periods (
    id uuid PRIMARY KEY,
    batch_id uuid NOT NULL REFERENCES advance_rent_batches(id),
    ordinal integer NOT NULL CHECK (ordinal>0),
    period_start date NOT NULL,
    period_end date NOT NULL CHECK (period_end>=period_start),
    amount numeric(18,0) NOT NULL CHECK (amount>0),
    state varchar(20) NOT NULL CHECK (state IN ('REGISTERED','INITIAL','COVERED','AVAILABLE','RELEASED')),
    released_amount numeric(18,0) NOT NULL DEFAULT 0 CHECK (released_amount>=0 AND released_amount<=amount),
    UNIQUE(batch_id,ordinal),
    UNIQUE(batch_id,period_start)
);
CREATE TABLE IF NOT EXISTS advance_rent_tenancy_contracts (
    tenancy_id uuid NOT NULL,
    contract_id uuid NOT NULL REFERENCES contracts(id) DEFERRABLE INITIALLY DEFERRED,
    PRIMARY KEY(tenancy_id,contract_id)
);
CREATE TABLE IF NOT EXISTS advance_rent_usages (
    id uuid PRIMARY KEY,
    period_id uuid NOT NULL REFERENCES advance_rent_periods(id),
    invoice_id uuid REFERENCES invoices(id),
    settlement_contract_id uuid REFERENCES contracts(id),
    settlement_receivable_id uuid,
    amount numeric(18,0) NOT NULL CHECK (amount<>0),
    reversal_of_usage_id uuid UNIQUE REFERENCES advance_rent_usages(id),
    created_at timestamptz NOT NULL,
    operation_key uuid NOT NULL UNIQUE,
    CHECK ((invoice_id IS NOT NULL AND settlement_contract_id IS NULL AND settlement_receivable_id IS NULL) OR
      (invoice_id IS NULL AND settlement_contract_id IS NOT NULL AND settlement_receivable_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS ix_advance_rent_usage_invoice ON advance_rent_usages(invoice_id);
CREATE INDEX IF NOT EXISTS ix_advance_rent_usage_period ON advance_rent_usages(period_id);

CREATE OR REPLACE FUNCTION bhome24_advance_rent_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE b advance_rent_batches%ROWTYPE; p advance_rent_periods%ROWTYPE; original advance_rent_usages%ROWTYPE;
  used numeric; line_amount numeric; charge_period date; target_room uuid; target_contract uuid; target_mode text; allocation payment_allocations%ROWTYPE;
  obligation_used numeric; obligation_amount numeric; ordinary_paid numeric;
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
    END IF;
    IF target_room IS DISTINCT FROM b.room_id OR target_mode IS DISTINCT FROM b.payment_mode OR line_amount IS NULL OR
      date_trunc('month',p.period_start)::date IS DISTINCT FROM charge_period OR NEW.amount+obligation_used>line_amount OR
      NEW.amount+obligation_used+ordinary_paid>obligation_amount OR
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
DROP TRIGGER IF EXISTS advance_rent_batch_guard ON advance_rent_batches;
CREATE TRIGGER advance_rent_batch_guard BEFORE INSERT OR UPDATE OR DELETE ON advance_rent_batches FOR EACH ROW EXECUTE FUNCTION bhome24_advance_rent_guard();
DROP TRIGGER IF EXISTS advance_rent_period_guard ON advance_rent_periods;
CREATE TRIGGER advance_rent_period_guard BEFORE INSERT OR UPDATE OR DELETE ON advance_rent_periods FOR EACH ROW EXECUTE FUNCTION bhome24_advance_rent_guard();
DROP TRIGGER IF EXISTS advance_rent_usage_guard ON advance_rent_usages;
CREATE TRIGGER advance_rent_usage_guard BEFORE INSERT OR UPDATE OR DELETE ON advance_rent_usages FOR EACH ROW EXECUTE FUNCTION bhome24_advance_rent_guard();



CREATE OR REPLACE FUNCTION bhome24_advance_rent_plan_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE b advance_rent_batches%ROWTYPE; c contracts%ROWTYPE; invalid boolean;
BEGIN
  IF TG_TABLE_NAME='advance_rent_batches' THEN SELECT * INTO b FROM advance_rent_batches WHERE id=NEW.id;
  ELSE SELECT * INTO b FROM advance_rent_batches WHERE id=NEW.batch_id;
  END IF;
  IF b.id IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO c FROM contracts WHERE id=b.source_contract_id;
  IF c.id IS NULL OR c.contract_type<>'MAIN' OR c.room_id<>b.room_id OR b.payment_mode IS DISTINCT FROM bhome24_contract_payment_mode(c.id) OR
    b.requested_periods<>(SELECT count(*) FROM advance_rent_periods WHERE batch_id=b.id) OR
    b.requested_periods>((extract(year FROM c.end_date)-extract(year FROM c.start_date))*12+extract(month FROM c.end_date)-extract(month FROM c.start_date)+1) OR
    (c.status<>0 AND b.snapshot_hash IS DISTINCT FROM c.snapshot_hash) THEN
    RAISE EXCEPTION 'Advance rent plan must bind the exact MAIN terms and environment' USING ERRCODE='23514';
  END IF;
  SELECT EXISTS(SELECT 1 FROM advance_rent_periods p WHERE p.batch_id=b.id AND (p.ordinal>b.requested_periods OR
    p.amount<>c.monthly_rent OR p.period_start<>CASE WHEN p.ordinal=1 THEN c.start_date ELSE
      (date_trunc('month',c.start_date)+(p.ordinal-1)*interval '1 month')::date END OR
    p.period_end<>LEAST(c.end_date,(date_trunc('month',c.start_date)+p.ordinal*interval '1 month'-interval '1 day')::date))) INTO invalid;
  IF invalid THEN RAISE EXCEPTION 'Advance rent periods exceed or differ from signed rent terms' USING ERRCODE='23514'; END IF;
  RETURN NULL;
END $fn$;
DROP TRIGGER IF EXISTS advance_rent_plan_guard ON advance_rent_batches;
CREATE CONSTRAINT TRIGGER advance_rent_plan_guard AFTER INSERT OR UPDATE ON advance_rent_batches DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION bhome24_advance_rent_plan_guard();
DROP TRIGGER IF EXISTS advance_rent_period_plan_guard ON advance_rent_periods;
CREATE CONSTRAINT TRIGGER advance_rent_period_plan_guard AFTER INSERT OR UPDATE ON advance_rent_periods DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION bhome24_advance_rent_plan_guard();

CREATE OR REPLACE FUNCTION bhome24_advance_rent_membership_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Rent tenancy membership is append only' USING ERRCODE='23514'; END IF;
  IF EXISTS(SELECT 1 FROM advance_rent_batches b JOIN contracts c ON c.id=NEW.contract_id WHERE b.tenancy_id=NEW.tenancy_id
    AND (b.room_id<>c.room_id OR b.payment_mode IS DISTINCT FROM bhome24_contract_payment_mode(c.id))) THEN
    RAISE EXCEPTION 'Rent tenancy cannot cross rooms or payment environments' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $fn$;
DROP TRIGGER IF EXISTS advance_rent_membership_guard ON advance_rent_tenancy_contracts;
CREATE TRIGGER advance_rent_membership_guard BEFORE INSERT OR UPDATE OR DELETE ON advance_rent_tenancy_contracts FOR EACH ROW EXECUTE FUNCTION bhome24_advance_rent_membership_guard();

CREATE OR REPLACE FUNCTION bhome24_advance_rent_payment_cap() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE due numeric; ordinary numeric; prepaid numeric;
BEGIN
  IF NEW.amount<=0 THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('bhome-payment-ledger-v1',0));
  IF NEW.target_invoice_id IS NOT NULL THEN
    SELECT base_total_amount+COALESCE((SELECT sum((decision_snapshot->>'delta')::numeric) FROM invoice_adjustments
      WHERE invoice_id=NEW.target_invoice_id AND decision_snapshot->>'outcome'='Approved' AND (decision_snapshot->>'invoiceStatus')::int=1),0)
      INTO due FROM invoices WHERE id=NEW.target_invoice_id AND status=1;
    SELECT COALESCE(sum(amount),0) INTO ordinary FROM payment_allocations WHERE target_invoice_id=NEW.target_invoice_id;
    SELECT COALESCE(sum(amount),0) INTO prepaid FROM advance_rent_usages WHERE invoice_id=NEW.target_invoice_id;
  ELSIF NEW.target_settlement_contract_id IS NOT NULL THEN
    SELECT (h->'state'->>'amount')::numeric INTO due FROM contracts c CROSS JOIN LATERAL jsonb_array_elements(c.history) h
      WHERE c.id=NEW.target_settlement_contract_id AND h->>'recordType'='SettlementReceivableV1'
        AND h->'state'->>'id'=NEW.settlement_receivable_id::text;
    SELECT COALESCE(sum(amount),0) INTO ordinary FROM payment_allocations WHERE target_settlement_contract_id=NEW.target_settlement_contract_id AND settlement_receivable_id=NEW.settlement_receivable_id;
    SELECT COALESCE(sum(amount),0) INTO prepaid FROM advance_rent_usages WHERE settlement_contract_id=NEW.target_settlement_contract_id AND settlement_receivable_id=NEW.settlement_receivable_id;
  ELSE RETURN NEW;
  END IF;
  IF prepaid>0 AND (due IS NULL OR ordinary+prepaid+NEW.amount>due) THEN
    RAISE EXCEPTION 'Payment cannot recollect prepaid rent' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $fn$;
DROP TRIGGER IF EXISTS advance_rent_payment_cap ON payment_allocations;
CREATE TRIGGER advance_rent_payment_cap BEFORE INSERT ON payment_allocations FOR EACH ROW EXECUTE FUNCTION bhome24_advance_rent_payment_cap();







-- PA1 derived financial guards
CREATE OR REPLACE FUNCTION bhome24_advance_rent_released(receipt_id uuid) RETURNS numeric LANGUAGE sql STABLE AS $fn$
  SELECT COALESCE(sum(p.released_amount),0) FROM advance_rent_periods p JOIN advance_rent_batches b ON b.id=p.batch_id
  WHERE b.source_payment_id=receipt_id AND b.status='SETTLED' AND p.state='RELEASED'
$fn$;
CREATE OR REPLACE FUNCTION bhome24_initial_payment_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE receipt payments%ROWTYPE; contract contracts%ROWTYPE; quote jsonb; code text;
  deposit_paid numeric; rental_paid numeric; rental_due numeric; receipt_used numeric; advance_due numeric;
BEGIN
  IF NEW.target_initial_contract_id IS NULL THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('bhome-payment-ledger-v1',0));
  IF NEW.source_payment_id IS NULL OR NEW.source_deposit_contract_id IS NOT NULL OR NEW.amount<=0 THEN
    RAISE EXCEPTION 'Initial payment requires a verified bank receipt' USING ERRCODE='23514';
  END IF;
  SELECT * INTO receipt FROM payments WHERE id=NEW.source_payment_id FOR UPDATE;
  SELECT * INTO contract FROM contracts WHERE id=NEW.target_initial_contract_id;
  SELECT task_data->'state' INTO quote FROM operational_tasks
    WHERE source_key IN ('main-initial-v2:'||contract.id::text,'main-initial-room-v2:'||contract.id::text,'main-initial-sandbox-room-v2:'||contract.id::text,
      'main-initial:'||contract.id::text,'main-initial-room:'||contract.id::text,'main-initial-sandbox-room:'||contract.id::text)
      AND task_data->>'recordType'='MainInitialPaymentV1'
    ORDER BY COALESCE((task_data->'state'->>'calculationVersion')::int,1) DESC,
      (source_key IN ('main-initial-sandbox-room-v2:'||contract.id::text,'main-initial-sandbox-room:'||contract.id::text)) DESC,
      (source_key IN ('main-initial-room-v2:'||contract.id::text,'main-initial-room:'||contract.id::text)) DESC LIMIT 1;
  SELECT task_data->'state'->>'code' INTO code FROM operational_tasks
    WHERE task_data->>'recordType'='PaymentCodeV1' AND task_data->'state'->>'kind'='MainInitial'
      AND task_data->'state'->>'obligationId'=contract.id::text
      AND upper(task_data->'state'->>'mode')=split_part(receipt.provider_code,':',2);
  IF quote IS NULL OR code IS NULL OR receipt.status<>'VERIFIED' OR receipt.verification_method<>'AUTO'
    OR receipt.provider_code NOT IN ('SEPAY:TEST','SEPAY:LIVE') OR contract.contract_type<>'MAIN' OR contract.status NOT IN (2,3)
    OR quote->>'snapshotHash'<>contract.snapshot_hash
    OR (quote->>'requiredDeposit')::numeric<>contract.deposit_required OR (quote->>'monthlyRent')::numeric<>contract.monthly_rent
    OR COALESCE(receipt.remittance_info,'') !~* ('(^|[^A-Za-z0-9])'||code||'([^A-Za-z0-9]|$)') THEN
    RAISE EXCEPTION 'Initial payment order or source is invalid' USING ERRCODE='23514';
  END IF;
  SELECT COALESCE(sum(amount),0) INTO deposit_paid FROM payment_allocations WHERE target_deposit_contract_id=contract.id;
  SELECT COALESCE(sum(amount),0) INTO rental_paid FROM payment_allocations WHERE target_initial_contract_id=contract.id;
  SELECT CASE WHEN quote->>'sharedRentContractId' IS NULL AND quote->>'sharedInvoiceId' IS NULL
    THEN (quote->>'monthlyRent')::numeric ELSE 0 END+
    CASE WHEN COALESCE((quote->>'calculationVersion')::int,1)<2
      THEN COALESCE((SELECT sum((fee->>'amount')::numeric) FROM jsonb_array_elements(quote->'charges') fee),0)
      ELSE 0 END INTO rental_due;
  SELECT COALESCE(sum(amount),0) INTO receipt_used FROM payment_allocations WHERE source_payment_id=receipt.id;
  SELECT COALESCE(sum(p.amount),0) INTO advance_due FROM advance_rent_periods p JOIN advance_rent_batches b ON b.id=p.batch_id
    WHERE b.source_contract_id=contract.id AND b.status='REGISTERED' AND b.closed_at IS NULL AND p.ordinal>1;
  IF advance_due>0 THEN
    IF NEW.amount<rental_due-rental_paid OR NEW.amount>rental_due-rental_paid+advance_due OR
      NEW.amount<>(rental_due-rental_paid)+LEAST(advance_due,
        floor((receipt.amount-receipt_used-(rental_due-rental_paid))/contract.monthly_rent)*contract.monthly_rent) OR
      (quote->>'sharedDepositContractId' IS NULL AND deposit_paid<(quote->>'requiredDeposit')::numeric) OR
      receipt_used+NEW.amount>receipt.amount OR EXISTS(SELECT 1 FROM payment_allocations WHERE source_payment_id=receipt.id AND
        (target_deposit_contract_id IS DISTINCT FROM contract.id OR target_initial_contract_id IS NOT NULL)) THEN
      RAISE EXCEPTION 'Advance rent must fund whole agreed periods after mandatory charges' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.amount<>rental_due-rental_paid OR (quote->>'sharedDepositContractId' IS NULL AND deposit_paid<(quote->>'requiredDeposit')::numeric)
    OR receipt_used+NEW.amount<>receipt.amount
    OR EXISTS(SELECT 1 FROM payment_allocations WHERE source_payment_id=receipt.id AND
      (target_deposit_contract_id IS DISTINCT FROM contract.id OR target_initial_contract_id IS NOT NULL)) THEN
    RAISE EXCEPTION 'Initial payment amount or allocation differs' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $fn$;

CREATE OR REPLACE FUNCTION bhome24_external_refund_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE receipt payments%ROWTYPE; payer jsonb; state jsonb; allocated numeric; reserved numeric;
BEGIN
  IF TG_OP='UPDATE' AND ROW(OLD.source_payment_id,OLD.source_deposit_contract_id,OLD.beneficiary_kind,OLD.beneficiary_resident_id,OLD.external_payer_attestation_id,OLD.requested_amount)
    IS DISTINCT FROM ROW(NEW.source_payment_id,NEW.source_deposit_contract_id,NEW.beneficiary_kind,NEW.beneficiary_resident_id,NEW.external_payer_attestation_id,NEW.requested_amount) THEN
    RAISE EXCEPTION 'Refund source, beneficiary and amount are immutable' USING ERRCODE='23514';
  END IF;
  IF NEW.beneficiary_kind<>'EXTERNAL' OR NEW.status NOT IN ('REQUESTED','APPROVED','COMPLETED') THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('bhome-payment-ledger-v1',0));
  SELECT * INTO receipt FROM payments WHERE id=NEW.source_payment_id AND status='VERIFIED';
  SELECT h->'state' INTO payer FROM jsonb_array_elements(receipt.history) h WHERE h->>'recordType'='ExternalPaymentPayerV1' AND h->'state'->>'id'=NEW.external_payer_attestation_id::text;
  SELECT h->'state' INTO state FROM jsonb_array_elements(NEW.history) WITH ORDINALITY e(h,n) WHERE h->>'recordType'='ExcessReceiptRefundV1' ORDER BY n DESC LIMIT 1;
  IF receipt.id IS NULL OR payer IS NULL OR state->>'classification' IS DISTINCT FROM 'ExcessReceiptRefundV1' OR
    state->>'externalPayerAttestationId' IS DISTINCT FROM NEW.external_payer_attestation_id::text OR EXISTS(
      SELECT 1 FROM payment_allocations a WHERE a.source_payment_id=receipt.id AND a.paid_by_user_id IS NOT NULL) OR NOT (
      EXISTS(SELECT 1 FROM payment_allocations a WHERE a.source_payment_id=receipt.id) OR EXISTS(
        SELECT 1 FROM jsonb_array_elements(receipt.history) h WHERE h->>'recordType'='ReceiptExcessDispositionV1'
          AND h->'state'->>'externalPayerAttestationId'=NEW.external_payer_attestation_id::text AND h->'state'->>'payerResidentId' IS NULL
          AND h->'state'->>'id'=state->>'receiptExcessDispositionId')) THEN
    RAISE EXCEPTION 'External refund requires the exact verified payer and allocated or whole excess source' USING ERRCODE='23514';
  END IF;
  IF NEW.status='COMPLETED' AND (state->'upload'->>'objectKey' IS DISTINCT FROM NEW.execution_evidence_key OR
    state->'upload'->>'externalReference' IS DISTINCT FROM NEW.external_refund_reference OR COALESCE(state->'upload'->>'sha256','') !~ '^[A-F0-9]{64}$' OR
    NOT EXISTS(SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(state->'events')='array' THEN state->'events' ELSE '[]'::jsonb END) event WHERE event->>'action'='Completed')) THEN
    RAISE EXCEPTION 'External refund completion requires matching execution evidence metadata' USING ERRCODE='23514';
  END IF;
  SELECT COALESCE(sum(amount),0) INTO allocated FROM payment_allocations WHERE source_payment_id=receipt.id;
  SELECT COALESCE(sum(requested_amount),0) INTO reserved FROM refund_requests WHERE source_payment_id=receipt.id AND id<>NEW.id AND status IN ('REQUESTED','APPROVED','COMPLETED');
  IF allocated+reserved+NEW.requested_amount>receipt.amount+bhome24_advance_rent_released(receipt.id) THEN RAISE EXCEPTION 'External refund exceeds unallocated receipt funds' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $fn$;
CREATE OR REPLACE FUNCTION bhome24_external_refund_valid(refund_id uuid) RETURNS boolean LANGUAGE sql STABLE AS $fn$
  SELECT EXISTS(SELECT 1 FROM refund_requests r JOIN payments p ON p.id=r.source_payment_id
    JOIN LATERAL (SELECT h->'state' state FROM jsonb_array_elements(r.history) WITH ORDINALITY e(h,n)
      WHERE h->>'recordType'='ExcessReceiptRefundV1' ORDER BY n DESC LIMIT 1) proof ON true
    JOIN LATERAL (SELECT h->'state' state FROM jsonb_array_elements(p.history) h WHERE h->>'recordType'='ExternalPaymentPayerV1'
      AND h->'state'->>'id'=r.external_payer_attestation_id::text) payer ON true
    WHERE r.id=refund_id AND r.status='COMPLETED' AND r.beneficiary_kind='EXTERNAL' AND r.beneficiary_resident_id IS NULL AND r.source_deposit_contract_id IS NULL
      AND p.status='VERIFIED' AND payer.state->>'transferId'=p.id::text AND payer.state->>'normalizedBankReference'=upper(btrim(p.transaction_reference))
      AND CASE WHEN payer.state->>'receiptAmount' ~ '^[0-9]+$' THEN (payer.state->>'receiptAmount')::numeric END=p.amount
      AND payer.state->>'transferFingerprint' ~ '^[A-F0-9]{64}$' AND nullif(btrim(payer.state->>'payerLabel'),'') IS NOT NULL
      AND proof.state->>'classification'='ExcessReceiptRefundV1' AND proof.state->>'externalPayerAttestationId'=r.external_payer_attestation_id::text
      AND r.executed_at IS NOT NULL AND proof.state->'upload'->>'objectKey'=r.execution_evidence_key
      AND proof.state->'upload'->>'externalReference'=r.external_refund_reference AND proof.state->'upload'->>'sha256' ~ '^[A-F0-9]{64}$'
      AND EXISTS(SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(proof.state->'events')='array' THEN proof.state->'events' ELSE '[]'::jsonb END) event WHERE event->>'action'='Completed')
      AND NOT EXISTS(SELECT 1 FROM payment_allocations a WHERE a.source_payment_id=p.id AND a.paid_by_user_id IS NOT NULL)
      AND (EXISTS(SELECT 1 FROM payment_allocations a WHERE a.source_payment_id=p.id) OR EXISTS(SELECT 1 FROM jsonb_array_elements(p.history) h
        WHERE h->>'recordType'='ReceiptExcessDispositionV1' AND h->'state'->>'id'=proof.state->>'receiptExcessDispositionId'
          AND h->'state'->>'externalPayerAttestationId'=r.external_payer_attestation_id::text AND h->'state'->>'payerResidentId' IS NULL))
      AND p.amount+bhome24_advance_rent_released(p.id)>=(SELECT COALESCE(sum(a.amount),0) FROM payment_allocations a WHERE a.source_payment_id=p.id)
        +(SELECT COALESCE(sum(rr.requested_amount),0) FROM refund_requests rr WHERE rr.source_payment_id=p.id AND rr.status='COMPLETED'))
$fn$;
CREATE OR REPLACE FUNCTION bhome24_deposit_receipt_refund_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE payer jsonb; receipt_amount numeric; allocated numeric; reserved numeric;
BEGIN
  IF NEW.source_payment_id IS NULL THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('bhome-payment-ledger-v1',0));
  SELECT h->'state',p.amount INTO payer,receipt_amount FROM payments p CROSS JOIN LATERAL jsonb_array_elements(p.history) h
    WHERE p.id=NEW.source_payment_id AND h->>'recordType'='DepositReceiptAllocationV1' AND h->'state'->>'payerResidentId' IS NOT NULL;
  IF payer IS NULL THEN RETURN NEW; END IF;
  IF NEW.beneficiary_kind<>'RESIDENT' OR NEW.beneficiary_resident_id::text IS DISTINCT FROM payer->>'payerResidentId' OR NEW.source_deposit_contract_id IS NOT NULL THEN
    RAISE EXCEPTION 'Deposit receipt excess must return to the actual Resident payer' USING ERRCODE='23514';
  END IF;
  IF NEW.status IN ('REQUESTED','APPROVED','COMPLETED') THEN
    SELECT COALESCE(sum(amount),0) INTO allocated FROM payment_allocations WHERE source_payment_id=NEW.source_payment_id;
    SELECT COALESCE(sum(requested_amount),0) INTO reserved FROM refund_requests WHERE source_payment_id=NEW.source_payment_id AND id<>NEW.id AND status IN ('REQUESTED','APPROVED','COMPLETED');
    IF allocated<=0 OR reserved+NEW.requested_amount>receipt_amount-allocated+bhome24_advance_rent_released(NEW.source_payment_id) THEN RAISE EXCEPTION 'Deposit receipt refund exceeds its remaining excess' USING ERRCODE='23514'; END IF;
  END IF;
  RETURN NEW;
END $fn$;

CREATE OR REPLACE FUNCTION bhome24_advance_rent_refund_budget() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE received numeric; spent numeric; reserved numeric; released numeric;
BEGIN
  IF NEW.source_payment_id IS NULL OR NEW.status NOT IN ('REQUESTED','APPROVED','COMPLETED') THEN RETURN NEW; END IF;
  IF NOT EXISTS(SELECT 1 FROM advance_rent_batches WHERE source_payment_id=NEW.source_payment_id) THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('bhome-payment-ledger-v1',0));
  SELECT amount INTO received FROM payments WHERE id=NEW.source_payment_id AND status='VERIFIED';
  SELECT COALESCE(sum(amount),0) INTO spent FROM payment_allocations WHERE source_payment_id=NEW.source_payment_id;
  SELECT COALESCE(sum(requested_amount),0) INTO reserved FROM refund_requests WHERE source_payment_id=NEW.source_payment_id
    AND id<>NEW.id AND status IN ('REQUESTED','APPROVED','COMPLETED');
  released:=bhome24_advance_rent_released(NEW.source_payment_id);
  IF received IS NULL OR reserved+NEW.requested_amount>received-spent+released THEN
    RAISE EXCEPTION 'Advance rent refund exceeds released source funds' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $fn$;
DROP TRIGGER IF EXISTS advance_rent_refund_budget ON refund_requests;
CREATE TRIGGER advance_rent_refund_budget BEFORE INSERT OR UPDATE ON refund_requests FOR EACH ROW EXECUTE FUNCTION bhome24_advance_rent_refund_budget();
DROP TRIGGER IF EXISTS no_business_truncate ON advance_rent_batches;
CREATE TRIGGER no_business_truncate BEFORE TRUNCATE ON advance_rent_batches EXECUTE FUNCTION bhome24_immutable_guard();
DROP TRIGGER IF EXISTS no_business_truncate ON advance_rent_periods;
CREATE TRIGGER no_business_truncate BEFORE TRUNCATE ON advance_rent_periods EXECUTE FUNCTION bhome24_immutable_guard();
DROP TRIGGER IF EXISTS no_business_truncate ON advance_rent_usages;
CREATE TRIGGER no_business_truncate BEFORE TRUNCATE ON advance_rent_usages EXECUTE FUNCTION bhome24_immutable_guard();
DROP TRIGGER IF EXISTS no_business_truncate ON advance_rent_tenancy_contracts;
CREATE TRIGGER no_business_truncate BEFORE TRUNCATE ON advance_rent_tenancy_contracts EXECUTE FUNCTION bhome24_immutable_guard();
