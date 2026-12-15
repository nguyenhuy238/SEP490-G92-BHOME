-- BHOME compact target design: exactly the 24 tables in the supplied Word design.
-- JSON diagram BHOME_Database_Design.json synchronized with this schema: 24 tables,
-- 386 columns, 83 FK relations. Original source layout format/version retained.
-- User decision 2026-11-03: keep 24 tables and retain existing security/evidence data.
-- Compact24 runtime schema, version compact24-2026-11-04. Backend native adapters implemented.
-- Run only in a NEW EMPTY database; this DDL does not convert existing data.
-- Use the separate offline Compact24 migration tool for controlled 70-to-24 conversion.
-- UUIDs, password hashes, encryption envelopes and business evidence must survive import.
-- No accounts, credentials, policy deadlines, fees or financial-success defaults are seeded.
BEGIN;
DO $preflight$
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE') THEN
        RAISE EXCEPTION 'Use a new empty database; this is not an in-place migration';
    END IF;
END $preflight$;

-- 01 Account + Identity security state + saved certificate metadata.
CREATE TABLE users (
    id uuid PRIMARY KEY,
    username varchar(256) NOT NULL,
    normalized_username varchar(256) NOT NULL UNIQUE,
    password_hash text NOT NULL,
    email varchar(256),
    normalized_email varchar(256),
    email_confirmed boolean NOT NULL DEFAULT false,
    phone varchar(30),
    phone_confirmed boolean NOT NULL DEFAULT false,
    full_name varchar(150),
    roles text[] NOT NULL CHECK (cardinality(roles)>0 AND array_ndims(roles)=1 AND array_position(roles,NULL) IS NULL AND roles <@ ARRAY['Owner','Staff','Tenant']::text[]),
    is_active boolean NOT NULL DEFAULT true,
    security_stamp varchar(256) NOT NULL,
    concurrency_stamp varchar(256) NOT NULL,
    access_failed_count integer NOT NULL DEFAULT 0 CHECK (access_failed_count>=0),
    lockout_enabled boolean NOT NULL DEFAULT true,
    lockout_end timestamptz,
    two_factor_enabled boolean NOT NULL DEFAULT false,
    reset_token_hash varchar(64),
    reset_expires_at timestamptz,
    reset_consumed_at timestamptz,
    business_profile jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(business_profile)='object'),
    signing_credentials jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(signing_credentials)='array'),
    history jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(history)='array')
);
CREATE UNIQUE INDEX ux_users_email ON users(normalized_email) WHERE normalized_email IS NOT NULL;
CREATE UNIQUE INDEX ux_users_single_owner ON users((1)) WHERE 'Owner'=ANY(roles);

-- 02 One physical store for session headers and rotating refresh token rows.
CREATE TABLE refresh_tokens (
    id uuid PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES users(id),
    record_kind varchar(10) NOT NULL CHECK (record_kind IN ('SESSION','TOKEN')),
    session_id uuid REFERENCES refresh_tokens(id),
    token_hash varchar(64),
    security_stamp varchar(256),
    device_label varchar(256),
    issued_at timestamptz NOT NULL,
    last_activity_at timestamptz,
    expires_at timestamptz NOT NULL,
    consumed_at timestamptz,
    revoked_at timestamptz,
    revocation_reason varchar(50),
    replaced_by_token_id uuid REFERENCES refresh_tokens(id) DEFERRABLE INITIALLY DEFERRED,
    CHECK (expires_at>issued_at),
    CHECK ((record_kind='SESSION' AND session_id IS NULL AND token_hash IS NULL AND security_stamp IS NOT NULL) OR
           (record_kind='TOKEN' AND session_id IS NOT NULL AND session_id<>id AND token_hash IS NOT NULL AND security_stamp IS NULL)),
    CHECK (replaced_by_token_id IS NULL OR replaced_by_token_id<>id)
);
CREATE UNIQUE INDEX ux_refresh_hash ON refresh_tokens(token_hash) WHERE token_hash IS NOT NULL;
CREATE INDEX ix_refresh_session ON refresh_tokens(session_id);
CREATE INDEX ix_refresh_user ON refresh_tokens(user_id,record_kind,revoked_at);

-- 03 Retained from the source design; no automatic payroll/reward policy is assumed.
CREATE TABLE staff_employments (
    id uuid PRIMARY KEY,
    staff_user_id uuid NOT NULL REFERENCES users(id),
    contract_number varchar(100),
    start_date date NOT NULL,
    end_date date,
    salary_type varchar(20),
    base_rate numeric(18,0) CHECK (base_rate>=0),
    reward_penalty_policy jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(reward_penalty_policy)='object'),
    status varchar(25) NOT NULL,
    history jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(history)='array'),
    CHECK (end_date IS NULL OR end_date>=start_date)
);

-- 04 Effective Staff assignments and reusable Room Type catalog embedded per Location.
CREATE TABLE locations (
    id uuid PRIMARY KEY,
    name varchar(200) NOT NULL,
    address text NOT NULL,
    is_active boolean NOT NULL DEFAULT true,
    staff_assignments jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(staff_assignments)='array'),
    operating_settings jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(operating_settings)='object'),
    public_profile jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(public_profile)='object'),
    published_at timestamptz,
    published_by_user_id uuid REFERENCES users(id),
    version integer NOT NULL DEFAULT 1 CHECK (version>0),
    history jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(history)='array')
);

-- 05 Rooms belong directly to Locations; RoomType is retired by the 2026-11-04 decision.
CREATE TABLE rooms (
    id uuid PRIMARY KEY,
    location_id uuid NOT NULL REFERENCES locations(id),
    room_number varchar(50) NOT NULL,
    floor varchar(30),
    capacity smallint NOT NULL CHECK (capacity>0),
    status smallint NOT NULL CHECK (status BETWEEN 0 AND 3),
    billing_representatives jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(billing_representatives)='array'),
    public_profile jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(public_profile)='object'),
    published_at timestamptz,
    published_by_user_id uuid REFERENCES users(id),
    version integer NOT NULL DEFAULT 1 CHECK (version>0),
    history jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(history)='array'),
    UNIQUE(location_id,room_number), UNIQUE(id,location_id)
);

-- 06 Assets keep relational scope, flexible purchase details and maintenance history.
CREATE TABLE assets (
    id uuid PRIMARY KEY,
    location_id uuid NOT NULL REFERENCES locations(id),
    room_id uuid,
    common_area varchar(200),
    asset_code varchar(80),
    name varchar(150) NOT NULL,
    category varchar(80) NOT NULL,
    condition text NOT NULL,
    status smallint NOT NULL CHECK (status BETWEEN 0 AND 3),
    purchase_info jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(purchase_info)='object'),
    version integer NOT NULL DEFAULT 1 CHECK (version>0),
    history jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(history)='array'),
    UNIQUE(id,location_id),
    FOREIGN KEY(room_id,location_id) REFERENCES rooms(id,location_id),
    CHECK ((room_id IS NOT NULL AND common_area IS NULL) OR (room_id IS NULL AND common_area IS NOT NULL AND length(btrim(common_area))>0))
);

-- 07 Preserve the existing encrypted identity envelope and AAD scope; no ID photos.
CREATE TABLE residents (
    id uuid PRIMARY KEY,
    user_id uuid REFERENCES users(id),
    contact_email varchar(256),
    current_room_id uuid REFERENCES rooms(id),
    identity_owner_scope_id uuid NOT NULL REFERENCES users(id),
    display_label varchar(150) NOT NULL,
    identity_data jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(identity_data)='object'),
    identity_hmac varchar(64),
    hmac_key_version varchar(32),
    verification_status smallint NOT NULL CHECK (verification_status BETWEEN 0 AND 2),
    verified_by_user_id uuid REFERENCES users(id),
    verified_at timestamptz,
    history jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(history)='array')
);
CREATE UNIQUE INDEX ux_resident_identity ON residents(identity_owner_scope_id,hmac_key_version,identity_hmac) WHERE identity_hmac IS NOT NULL;
CREATE UNIQUE INDEX ux_resident_contact_email ON residents(lower(btrim(contact_email))) WHERE contact_email IS NOT NULL;

-- 08 One Contract table: documents, handovers, inspections and settlement are typed snapshots.
CREATE TABLE contracts (
    id uuid PRIMARY KEY,
    room_id uuid NOT NULL REFERENCES rooms(id),
    representative_resident_id uuid NOT NULL REFERENCES residents(id),
    tenant_user_id uuid REFERENCES users(id),
    owner_signer_id uuid NOT NULL REFERENCES users(id),
    contract_type varchar(12) NOT NULL CHECK (contract_type IN ('MAIN','RENEWAL','HOLDING','ADDENDUM')),
    previous_contract_id uuid REFERENCES contracts(id),
    parent_contract_id uuid REFERENCES contracts(id),
    source_holding_contract_id uuid REFERENCES contracts(id),
    start_date date NOT NULL,
    end_date date NOT NULL,
    holding_expiry_at timestamptz,
    monthly_rent numeric(18,0) CHECK (monthly_rent>=0),
    deposit_required numeric(18,0) NOT NULL CHECK (deposit_required>=0),
    applied_holding_deposit numeric(18,0) NOT NULL DEFAULT 0 CHECK (applied_holding_deposit>=0),
    reserved_capacity smallint CHECK (reserved_capacity>0),
    terms text NOT NULL,
    snapshot_hash varchar(64),
    draft_metadata jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(draft_metadata)='object'),
    documents jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(documents)='array'),
    handover jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(handover)='object'),
    move_out jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(move_out)='object'),
    settlement jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(settlement)='object'),
    status smallint NOT NULL,
    activated_at timestamptz,
    activated_by_user_id uuid REFERENCES users(id),
    actual_end_date date,
    version integer NOT NULL DEFAULT 1 CHECK (version>0),
    history jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(history)='array'),
    CHECK (end_date>start_date),
    CHECK (tenant_user_id IS NULL OR tenant_user_id<>owner_signer_id),
    CONSTRAINT ck_contract_active_metadata CHECK (status<>3 OR (activated_at IS NOT NULL AND activated_by_user_id IS NOT NULL)),
    CHECK (previous_contract_id IS NULL OR previous_contract_id<>id),
    CHECK (parent_contract_id IS NULL OR parent_contract_id<>id),
    CHECK (source_holding_contract_id IS NULL OR source_holding_contract_id<>id)
);
CREATE UNIQUE INDEX ux_contract_holding ON contracts(source_holding_contract_id) WHERE source_holding_contract_id IS NOT NULL;
CREATE INDEX ix_contract_room_period ON contracts(room_id,start_date,end_date);

-- 09 Keep provider request state and complete prepared/signed evidence, no private keys.
CREATE TABLE contract_signings (
    id uuid PRIMARY KEY,
    contract_id uuid NOT NULL REFERENCES contracts(id),
    signer_user_id uuid NOT NULL REFERENCES users(id),
    certificate_id uuid NOT NULL,
    certificate_snapshot jsonb NOT NULL CHECK (jsonb_typeof(certificate_snapshot)='object'),
    provider_code varchar(50) NOT NULL,
    provider_reference varchar(200),
    signing_status smallint NOT NULL,
    snapshot_hash varchar(64) NOT NULL,
    source_hash varchar(64),
    prepared_hash varchar(64),
    prepared_object_key varchar(250),
    signed_object_key varchar(250),
    signed_hash varchar(64),
    signing_data jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(signing_data)='object'),
    requested_at timestamptz NOT NULL,
    expires_at timestamptz NOT NULL,
    signed_at timestamptz,
    history jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(history)='array'),
    CHECK (expires_at>requested_at)
);
CREATE UNIQUE INDEX ux_signing_provider_ref ON contract_signings(provider_code,provider_reference) WHERE provider_reference IS NOT NULL;
CREATE UNIQUE INDEX ux_signing_current ON contract_signings(contract_id,signer_user_id) WHERE signing_status<>4;

-- 10 No separate residence registration table; actual stay and external result per occupant.
CREATE TABLE contract_residents (
    contract_id uuid NOT NULL REFERENCES contracts(id),
    resident_id uuid NOT NULL REFERENCES residents(id),
    resident_role smallint NOT NULL CHECK (resident_role IN (0,1)),
    residence_from date NOT NULL,
    residence_to date,
    actual_residence_from date,
    actual_move_out_date date,
    registration_status varchar(25),
    registration_evidence_key varchar(250),
    registration_result_at timestamptz,
    owner_confirmed_by_user_id uuid REFERENCES users(id),
    owner_confirmed_at timestamptz,
    history jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(history)='array'),
    PRIMARY KEY(contract_id,resident_id),
    CHECK (residence_to IS NULL OR residence_to>=residence_from),
    CONSTRAINT ck_resident_actual_dates CHECK (actual_move_out_date IS NULL OR actual_residence_from IS NULL OR actual_move_out_date>=actual_residence_from)
);

-- 11 Independent incident lifecycle; child Work Orders use operational_tasks.
CREATE TABLE incident_reports (
    id uuid PRIMARY KEY,
    location_id uuid NOT NULL REFERENCES locations(id),
    room_id uuid,
    asset_id uuid,
    reporter_user_id uuid NOT NULL REFERENCES users(id),
    severity varchar(12) NOT NULL CHECK (severity IN ('NORMAL','EMERGENCY')),
    summary varchar(250) NOT NULL,
    description text NOT NULL,
    status varchar(30) NOT NULL,
    evidence jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(evidence)='array' AND jsonb_array_length(evidence)<=5),
    emergency_actions jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(emergency_actions)='array'),
    duplicate_of_report_id uuid REFERENCES incident_reports(id),
    owner_decision jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(owner_decision)='object'),
    reported_at timestamptz NOT NULL,
    resolved_at timestamptz,
    version integer NOT NULL DEFAULT 1 CHECK (version>0),
    history jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(history)='array'),
    FOREIGN KEY(room_id,location_id) REFERENCES rooms(id,location_id),
    FOREIGN KEY(asset_id,location_id) REFERENCES assets(id,location_id),
    CHECK (duplicate_of_report_id IS NULL OR duplicate_of_report_id<>id)
);
CREATE INDEX ix_incident_scope ON incident_reports(location_id,status,reported_at);

-- 12 Existing staff work, Work Orders, shift entries, durable jobs and command receipts.
-- SYSTEM_JOB / COMMAND never appear on Staff task lists or productivity reports.
CREATE TABLE operational_tasks (
    id uuid PRIMARY KEY,
    task_type varchar(20) NOT NULL CHECK (task_type IN ('METER_READ','GENERAL','WORK_ORDER','STAFF_SHIFT','SYSTEM_JOB','COMMAND')),
    location_id uuid REFERENCES locations(id),
    room_id uuid,
    asset_id uuid,
    assigned_user_id uuid REFERENCES users(id),
    contract_id uuid REFERENCES contracts(id),
    incident_report_id uuid REFERENCES incident_reports(id),
    meter_id uuid,
    billing_period date,
    source_key varchar(250),
    title varchar(200),
    description text,
    priority varchar(12),
    status varchar(30) NOT NULL,
    assigned_at timestamptz,
    starts_at timestamptz,
    ends_at timestamptz,
    due_at timestamptz,
    next_run_at timestamptz,
    locked_until timestamptz,
    lease_token uuid,
    attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count>=0),
    task_data jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(task_data)='object'),
    evidence jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(evidence)='array'),
    estimated_cost numeric(18,0) CHECK (estimated_cost>=0),
    approved_cost numeric(18,0) CHECK (approved_cost>=0),
    cost_approved_by_user_id uuid REFERENCES users(id),
    cost_approved_at timestamptz,
    verified_by_user_id uuid REFERENCES users(id),
    verified_at timestamptz,
    version integer NOT NULL DEFAULT 1 CHECK (version>0),
    history jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(history)='array'),
    FOREIGN KEY(room_id,location_id) REFERENCES rooms(id,location_id),
    FOREIGN KEY(asset_id,location_id) REFERENCES assets(id,location_id),
    CHECK (task_type IN ('SYSTEM_JOB','COMMAND') OR location_id IS NOT NULL),
    CHECK (task_type NOT IN ('SYSTEM_JOB','COMMAND') OR source_key IS NOT NULL),
    CHECK (task_type<>'METER_READ' OR meter_id IS NOT NULL),
    CONSTRAINT ck_work_order_source CHECK (task_type<>'WORK_ORDER' OR incident_report_id IS NOT NULL OR task_data->'state'->>'source'='Proactive'),
    CHECK (task_type<>'STAFF_SHIFT' OR (assigned_user_id IS NOT NULL AND starts_at IS NOT NULL AND ends_at IS NOT NULL AND ends_at>starts_at))
);
CREATE UNIQUE INDEX ux_task_source ON operational_tasks(source_key) WHERE source_key IS NOT NULL;
CREATE INDEX ix_task_board ON operational_tasks(location_id,task_type,status,due_at);
CREATE INDEX ix_job_due ON operational_tasks(status,next_run_at) WHERE task_type='SYSTEM_JOB';

-- 13 Device history stays here; initial/final values are confirmed meter_readings.
CREATE TABLE meters (
    id uuid PRIMARY KEY,
    room_id uuid NOT NULL REFERENCES rooms(id),
    utility_type smallint NOT NULL CHECK (utility_type IN (0,1)),
    meter_code varchar(80) NOT NULL,
    display_type smallint NOT NULL CHECK (display_type IN (0,1)),
    decimal_places smallint NOT NULL CHECK (decimal_places BETWEEN 0 AND 4),
    installed_on date NOT NULL,
    removed_on date,
    previous_meter_id uuid REFERENCES meters(id),
    is_active boolean NOT NULL,
    history jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(history)='array'),
    CHECK (removed_on IS NULL OR removed_on>=installed_on),
    CHECK (previous_meter_id IS NULL OR previous_meter_id<>id)
);
CREATE UNIQUE INDEX ux_meter_active ON meters(room_id,utility_type) WHERE is_active;
ALTER TABLE operational_tasks ADD CONSTRAINT fk_task_meter FOREIGN KEY(meter_id) REFERENCES meters(id);

-- 14 Human-confirmed readings; OCR and file metadata remain distinguishable.
CREATE TABLE meter_readings (
    id uuid PRIMARY KEY,
    meter_id uuid NOT NULL REFERENCES meters(id),
    operational_task_id uuid NOT NULL UNIQUE REFERENCES operational_tasks(id),
    reading_purpose smallint NOT NULL CHECK (reading_purpose IN (0,1,2)),
    billing_period date,
    reading_at timestamptz NOT NULL,
    previous_value numeric(18,4),
    ocr_proposed_value numeric(18,4),
    confirmed_value numeric(18,4) NOT NULL CHECK (confirmed_value>=0),
    consumption numeric(18,4) CHECK (consumption>=0),
    confirmed_by_user_id uuid NOT NULL REFERENCES users(id),
    confirmed_at timestamptz NOT NULL,
    evidence jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(evidence)='object'),
    status smallint NOT NULL CHECK (status IN (0,1)),
    history jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(history)='array'),
    CHECK (previous_value IS NULL OR confirmed_value>=previous_value),
    CHECK ((reading_purpose=1 AND billing_period IS NOT NULL AND EXTRACT(DAY FROM billing_period)=1) OR (reading_purpose<>1 AND billing_period IS NULL))
);
CREATE UNIQUE INDEX ux_reading_period ON meter_readings(meter_id,billing_period) WHERE reading_purpose=1;

-- 15 Retain existing inclusive dates until the team approves a conversion to [from,to).
CREATE TABLE billing_policies (
    id uuid PRIMARY KEY,
    location_id uuid NOT NULL REFERENCES locations(id),
    room_id uuid,
    charge_code varchar(80) NOT NULL,
    category smallint NOT NULL CHECK (category BETWEEN 0 AND 3),
    calculation_method varchar(30) NOT NULL,
    rate numeric(18,4) NOT NULL CHECK (rate>=0),
    parameters jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(parameters)='object'),
    effective_from date NOT NULL,
    effective_to date,
    first_used_at timestamptz,
    version integer NOT NULL DEFAULT 1 CHECK (version>0),
    history jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(history)='array'),
    FOREIGN KEY(room_id,location_id) REFERENCES rooms(id,location_id),
    CHECK (effective_to IS NULL OR effective_to>=effective_from),
    CONSTRAINT ck_billing_policy_calculation_method CHECK (
      (category = 0 AND calculation_method = 'FIXED_PER_ROOM_PER_MONTH') OR
      (category IN (1, 2) AND calculation_method = 'METERED') OR
      (category = 3 AND calculation_method IN ('FIXED_PER_ROOM_PER_MONTH', 'FIXED_PER_PERSON_PER_MONTH'))
    )
);
CREATE INDEX ix_policy_effective ON billing_policies(location_id,charge_code,effective_from);

-- 16 Room/month invoice decision of 01/11 retained; recipients are a historical snapshot.
CREATE TABLE invoices (
    id uuid PRIMARY KEY,
    location_id uuid NOT NULL REFERENCES locations(id),
    room_id uuid NOT NULL,
    contract_id uuid NOT NULL REFERENCES contracts(id),
    representative_tenant_user_id uuid NOT NULL REFERENCES users(id),
    invoice_type varchar(12) NOT NULL DEFAULT 'PERIODIC' CHECK (invoice_type IN ('PERIODIC','FINAL','AD_HOC')),
    billing_period date NOT NULL CHECK (EXTRACT(DAY FROM billing_period)=1),
    recipient_user_ids uuid[] NOT NULL CHECK (cardinality(recipient_user_ids)>0 AND array_position(recipient_user_ids,NULL) IS NULL),
    base_total_amount numeric(18,0) NOT NULL CHECK (base_total_amount>=0),
    status smallint NOT NULL CHECK (status IN (0,1)),
    missing_inputs text[] NOT NULL DEFAULT '{}',
    billing_snapshot jsonb NOT NULL CHECK (jsonb_typeof(billing_snapshot)='object'),
    payment_requests jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(payment_requests)='array'),
    scheduled_final_date date NOT NULL,
    due_date date NOT NULL,
    finalized_at timestamptz,
    finalized_by_user_id uuid REFERENCES users(id),
    version integer NOT NULL DEFAULT 1 CHECK (version>0),
    history jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(history)='array'),
    FOREIGN KEY(room_id,location_id) REFERENCES rooms(id,location_id),
    CHECK (status=0 OR (finalized_at IS NOT NULL AND finalized_by_user_id IS NOT NULL AND cardinality(missing_inputs)=0 AND due_date>=scheduled_final_date))
);
CREATE UNIQUE INDEX ux_periodic_invoice ON invoices(room_id,billing_period) WHERE invoice_type='PERIODIC';
CREATE INDEX ix_invoice_recipients ON invoices USING gin(recipient_user_ids);

-- 17 No separate line snapshots table: all rate/reading evidence is on each item.
CREATE TABLE invoice_items (
    id uuid PRIMARY KEY,
    invoice_id uuid NOT NULL REFERENCES invoices(id),
    charge_code varchar(80) NOT NULL,
    description varchar(255) NOT NULL,
    billing_policy_id uuid REFERENCES billing_policies(id),
    meter_reading_id uuid REFERENCES meter_readings(id),
    quantity numeric(18,4) NOT NULL CHECK (quantity>=0),
    unit_price numeric(18,4) NOT NULL CHECK (unit_price>=0),
    amount numeric(18,0) NOT NULL CHECK (amount>=0),
    calculation_snapshot jsonb NOT NULL CHECK (jsonb_typeof(calculation_snapshot)='object'),
    UNIQUE(invoice_id,charge_code)
);

-- 18 Request and Owner decision on one record; before/after + decision history preserved.
CREATE TABLE invoice_adjustments (
    id uuid PRIMARY KEY,
    invoice_id uuid NOT NULL REFERENCES invoices(id),
    requested_by_user_id uuid NOT NULL REFERENCES users(id),
    requested_at timestamptz NOT NULL,
    reason text NOT NULL,
    request_snapshot jsonb NOT NULL CHECK (jsonb_typeof(request_snapshot)='object'),
    proposed_changes jsonb NOT NULL CHECK (jsonb_typeof(proposed_changes)='object'),
    evidence jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(evidence)='array'),
    status varchar(12) NOT NULL CHECK (status IN ('REQUESTED','APPROVED','REJECTED','APPLIED')),
    approved_delta_amount numeric(18,0),
    decided_by_user_id uuid REFERENCES users(id),
    decided_at timestamptz,
    decision_reason text,
    decision_snapshot jsonb,
    version integer NOT NULL DEFAULT 1 CHECK (version>0),
    history jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(history)='array'),
    CHECK (decision_snapshot IS NULL OR jsonb_typeof(decision_snapshot)='object'),
    CHECK (status='REQUESTED' OR (decided_by_user_id IS NOT NULL AND decided_at IS NOT NULL AND decision_reason IS NOT NULL)),
    CHECK (status NOT IN ('APPROVED','APPLIED') OR approved_delta_amount IS NOT NULL)
);

-- 19 Canonical bank receipt and reconciliation history for both invoice and deposit money.
CREATE TABLE payments (
    id uuid PRIMARY KEY,
    provider_code varchar(80) NOT NULL,
    receiving_account_key varchar(200) NOT NULL,
    transaction_reference varchar(150) NOT NULL,
    effect_key varchar(250),
    received_at timestamptz NOT NULL,
    amount numeric(18,0) NOT NULL CHECK (amount>0),
    currency varchar(3) NOT NULL CHECK (currency='VND'),
    remittance_info text,
    beneficiary_resident_id uuid REFERENCES residents(id),
    status varchar(12) NOT NULL CHECK (status IN ('PENDING','VERIFIED','REJECTED')),
    verification_method varchar(10) CHECK (verification_method IN ('MANUAL','AUTO')),
    verified_by_user_id uuid REFERENCES users(id),
    verified_at timestamptz,
    verification_data jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(verification_data)='object'),
    history jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(history)='array'),
    UNIQUE(provider_code,receiving_account_key,transaction_reference),
    CHECK (status<>'VERIFIED' OR (effect_key IS NOT NULL AND verified_at IS NOT NULL AND verification_method IS NOT NULL AND (verification_method='AUTO' OR verified_by_user_id IS NOT NULL)))
);
CREATE UNIQUE INDEX ux_payment_effect ON payments(effect_key) WHERE effect_key IS NOT NULL;

-- 20 Append-only money allocation. Policy decides eligible operations, not this DDL.
CREATE TABLE payment_allocations (
    id uuid PRIMARY KEY,
    source_payment_id uuid REFERENCES payments(id),
    source_deposit_contract_id uuid REFERENCES contracts(id),
    target_invoice_id uuid REFERENCES invoices(id),
    target_deposit_contract_id uuid REFERENCES contracts(id),
    target_initial_contract_id uuid REFERENCES contracts(id),
    target_settlement_contract_id uuid REFERENCES contracts(id),
    settlement_receivable_id uuid,
    deposit_offset_approval_id uuid,
    amount numeric(18,0) NOT NULL CHECK (amount<>0),
    reversal_of_allocation_id uuid UNIQUE REFERENCES payment_allocations(id),
    operation_key uuid NOT NULL,
    line_number smallint NOT NULL CHECK (line_number>0),
    paid_by_user_id uuid REFERENCES users(id),
    created_by_user_id uuid REFERENCES users(id),
    allocated_at timestamptz NOT NULL,
    reason text NOT NULL,
    UNIQUE(operation_key,line_number),
    CHECK ((source_payment_id IS NULL)<>(source_deposit_contract_id IS NULL)),
    CONSTRAINT ck_allocation_one_target CHECK (num_nonnulls(target_invoice_id,target_deposit_contract_id,target_settlement_contract_id,target_initial_contract_id)=1),
    CONSTRAINT ck_allocation_receivable_target CHECK ((target_settlement_contract_id IS NULL)=(settlement_receivable_id IS NULL)),
    CHECK ((amount>0 AND reversal_of_allocation_id IS NULL) OR (amount<0 AND reversal_of_allocation_id IS NOT NULL)),
    CHECK (source_deposit_contract_id IS NULL OR target_deposit_contract_id IS NULL OR source_deposit_contract_id<>target_deposit_contract_id),
    CHECK (reversal_of_allocation_id IS NULL OR reversal_of_allocation_id<>id)
);
CREATE UNIQUE INDEX ux_allocation_offset_approval ON payment_allocations(deposit_offset_approval_id) WHERE deposit_offset_approval_id IS NOT NULL;
CREATE INDEX ix_allocation_receivable ON payment_allocations(target_settlement_contract_id,settlement_receivable_id);
CREATE INDEX ix_allocation_invoice ON payment_allocations(target_invoice_id);
CREATE INDEX ix_allocation_source ON payment_allocations(source_payment_id,source_deposit_contract_id);

-- 21 Explicit refund workflow. No automatic deadline/deduction/credit policy.
CREATE TABLE refund_requests (
    id uuid PRIMARY KEY,
    source_payment_id uuid REFERENCES payments(id),
    source_deposit_contract_id uuid REFERENCES contracts(id),
    beneficiary_resident_id uuid REFERENCES residents(id),
    beneficiary_kind varchar(12) NOT NULL DEFAULT 'RESIDENT',
    external_payer_attestation_id uuid,
    requested_by_user_id uuid NOT NULL REFERENCES users(id),
    requested_at timestamptz NOT NULL,
    requested_amount numeric(18,0) NOT NULL CHECK (requested_amount>0),
    reason text NOT NULL,
    status varchar(12) NOT NULL CHECK (status IN ('REQUESTED','APPROVED','REJECTED','COMPLETED','CANCELLED')),
    decided_by_user_id uuid REFERENCES users(id),
    decided_at timestamptz,
    decision_reason text,
    executed_at timestamptz,
    external_refund_reference varchar(200),
    execution_evidence_key varchar(250),
    operation_key uuid NOT NULL UNIQUE,
    version integer NOT NULL DEFAULT 1 CHECK (version>0),
    history jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(history)='array'),
    CONSTRAINT ck_refund_source_or_tenant_petition CHECK ((source_payment_id IS NULL)<>(source_deposit_contract_id IS NULL) OR
           (source_payment_id IS NULL AND source_deposit_contract_id IS NULL
            AND history @> '[{"recordType":"TenantRefundPetitionV1"}]'::jsonb)),
    CONSTRAINT ck_refund_beneficiary CHECK ((beneficiary_kind='RESIDENT' AND beneficiary_resident_id IS NOT NULL AND external_payer_attestation_id IS NULL) OR
      (beneficiary_kind='EXTERNAL' AND beneficiary_resident_id IS NULL AND external_payer_attestation_id IS NOT NULL AND source_payment_id IS NOT NULL)),
    CHECK (status NOT IN ('APPROVED','REJECTED','COMPLETED') OR (decided_by_user_id IS NOT NULL AND decided_at IS NOT NULL)),
    CHECK (status<>'COMPLETED' OR (executed_at IS NOT NULL AND external_refund_reference IS NOT NULL AND execution_evidence_key IS NOT NULL))
);

-- 22 One table for actual initial investment and operating costs.
CREATE TABLE expenses (
    id uuid PRIMARY KEY,
    location_id uuid NOT NULL REFERENCES locations(id),
    room_id uuid,
    asset_id uuid,
    incident_report_id uuid REFERENCES incident_reports(id),
    task_id uuid REFERENCES operational_tasks(id),
    expense_type varchar(20) NOT NULL CHECK (expense_type IN ('INITIAL_INVESTMENT','OPERATING')),
    category varchar(60) NOT NULL,
    amount numeric(18,0) NOT NULL CHECK (amount>0),
    occurred_on date NOT NULL,
    note text NOT NULL,
    evidence jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(evidence)='array'),
    source_key varchar(250),
    recorded_by_user_id uuid NOT NULL REFERENCES users(id),
    history jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(history)='array'),
    FOREIGN KEY(room_id,location_id) REFERENCES rooms(id,location_id),
    FOREIGN KEY(asset_id,location_id) REFERENCES assets(id,location_id)
);
CREATE UNIQUE INDEX ux_expense_source ON expenses(source_key) WHERE source_key IS NOT NULL;
CREATE INDEX ix_expense_report ON expenses(location_id,occurred_on,expense_type);

-- 23 Saved what-if inputs/baseline/results; never the actual financial ledger.
CREATE TABLE financial_scenarios (
    id uuid PRIMARY KEY,
    location_id uuid REFERENCES locations(id),
    name varchar(150) NOT NULL,
    baseline_from date NOT NULL,
    baseline_to date NOT NULL,
    forecast_months smallint NOT NULL CHECK (forecast_months>0),
    assumptions jsonb NOT NULL CHECK (jsonb_typeof(assumptions)='object'),
    baseline_snapshot jsonb NOT NULL CHECK (jsonb_typeof(baseline_snapshot)='object'),
    result_snapshot jsonb NOT NULL CHECK (jsonb_typeof(result_snapshot)='object'),
    calculation_version varchar(40) NOT NULL,
    created_by_user_id uuid NOT NULL REFERENCES users(id),
    calculated_at timestamptz NOT NULL,
    CHECK (baseline_to>=baseline_from)
);

-- 24 Durable inbox, transactional notification intent and independent audit events.
-- AUDIT rows have no recipient and are never returned by notification APIs.
CREATE TABLE notifications (
    id uuid PRIMARY KEY,
    record_kind varchar(10) NOT NULL CHECK (record_kind IN ('INBOX','OUTBOX','AUDIT')),
    recipient_user_id uuid REFERENCES users(id),
    actor_user_id uuid REFERENCES users(id),
    location_id uuid REFERENCES locations(id),
    event_key varchar(250) NOT NULL,
    notification_type varchar(80) NOT NULL,
    related_entity_type varchar(50),
    related_entity_id uuid,
    title varchar(200),
    message text,
    event_data jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(event_data)='object'),
    event_at timestamptz NOT NULL,
    read_at timestamptz,
    delivery_status varchar(25),
    next_delivery_at timestamptz,
    locked_until timestamptz,
    lease_token uuid,
    delivery_history jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(delivery_history)='array'),
    CHECK ((record_kind='INBOX' AND recipient_user_id IS NOT NULL) OR (record_kind IN ('OUTBOX','AUDIT') AND recipient_user_id IS NULL))
);
CREATE UNIQUE INDEX ux_notification_inbox ON notifications(recipient_user_id,event_key) WHERE record_kind='INBOX';
CREATE UNIQUE INDEX ux_notification_system ON notifications(record_kind,event_key) WHERE record_kind IN ('OUTBOX','AUDIT');
CREATE INDEX ix_notification_list ON notifications(recipient_user_id,event_at) WHERE record_kind='INBOX';
CREATE INDEX ix_audit_target ON notifications(related_entity_type,related_entity_id,event_at) WHERE record_kind='AUDIT';

-- Incident API writes reuse these native aggregates. Validate critical workflow
-- invariants even if an administrative writer bypasses the application service.
CREATE FUNCTION bhome24_work_order_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE s jsonb := NEW.task_data->'state'; report_location uuid;
BEGIN
    IF NEW.task_type<>'WORK_ORDER' THEN RETURN NEW; END IF;
    IF NEW.incident_report_id IS NOT NULL THEN
        SELECT location_id INTO report_location FROM incident_reports WHERE id=NEW.incident_report_id;
        IF report_location IS DISTINCT FROM NEW.location_id OR COALESCE(s->>'source','Incident')<>'Incident' THEN
            RAISE EXCEPTION 'Invalid incident Work Order scope' USING ERRCODE='23514';
        END IF;
    ELSIF s->>'source' IS DISTINCT FROM 'Proactive' OR
        ((NEW.room_id IS NOT NULL) = (NULLIF(btrim(s->>'commonArea'),'') IS NOT NULL)) THEN
        RAISE EXCEPTION 'Invalid proactive Work Order scope' USING ERRCODE='23514';
    END IF;
    IF NEW.assigned_user_id IS NULL OR NEW.location_id IS NULL OR
       NEW.status NOT IN ('Assigned','PendingApproval','InProgress','PendingVerification','Verified','Cancelled') OR
       s IS NULL OR (s->>'incidentId')::uuid IS DISTINCT FROM NEW.incident_report_id OR
       (s->>'assignedStaffId')::uuid IS DISTINCT FROM NEW.assigned_user_id OR
       (NEW.room_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM rooms WHERE id=NEW.room_id AND location_id=NEW.location_id)) OR
       (NEW.asset_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM assets WHERE id=NEW.asset_id AND location_id=NEW.location_id
            AND room_id IS NOT DISTINCT FROM NEW.room_id)) THEN
        RAISE EXCEPTION 'Invalid Work Order scope or state' USING ERRCODE='23514';
    END IF;
    IF NEW.status IN ('InProgress','PendingVerification','Verified') THEN
        IF s->>'assignmentMode'='DirectExecution' THEN
            IF NOT COALESCE(jsonb_typeof(s->'directCostLimit')='number' AND
               (s->>'directCostLimit')::numeric BETWEEN 0 AND 999999999999999999 AND
               trunc((s->>'directCostLimit')::numeric)=(s->>'directCostLimit')::numeric AND
               (NEW.status<>'Verified' OR (s->>'actualCost')::numeric BETWEEN 0 AND (s->>'directCostLimit')::numeric),FALSE) THEN
                RAISE EXCEPTION 'Work Order requires valid direct execution cost limit' USING ERRCODE='23514';
            END IF;
        ELSIF NOT COALESCE((
           (NEW.cost_approved_at IS NOT NULL AND NEW.cost_approved_by_user_id IS NOT NULL AND
            s->>'approvedProposalVersion' IS NOT NULL AND s->>'approvedProposalVersion'=s->>'proposalVersion') OR
           (COALESCE((s->>'fastRepairPolicyVersion')::int,0)>0 AND s->>'fastRepairAuthorizedAt' IS NOT NULL AND
            NULLIF(btrim(s->>'fastRepairCategory'),'') IS NOT NULL AND
            (s->>'estimatedCost')::numeric=0 AND (s->>'usesMaterials')::boolean=FALSE AND
            (NEW.status<>'Verified' OR (s->>'actualCost')::numeric=0))),FALSE) THEN
            RAISE EXCEPTION 'Work Order requires approved current plan' USING ERRCODE='23514';
        END IF;
    END IF;
    IF NEW.status='Verified' AND (NEW.verified_at IS NULL OR NEW.verified_by_user_id IS NULL OR
       s->>'actualCost' IS NULL OR s->>'completionActivityId' IS NULL) THEN
        RAISE EXCEPTION 'Work Order requires completion and verification' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $fn$;
CREATE TRIGGER work_order_consistent BEFORE INSERT OR UPDATE ON operational_tasks FOR EACH ROW EXECUTE FUNCTION bhome24_work_order_guard();

-- Runtime migration 2026-11-04: retain the existing normalized property keys and
-- inclusive, deferred policy exclusion. These add no table, column or foreign key.
CREATE UNIQUE INDEX ux_room_normalized_number ON rooms(location_id,upper(btrim(room_number)));
CREATE UNIQUE INDEX ux_asset_normalized_code ON assets(location_id,upper(btrim(asset_code))) WHERE asset_code IS NOT NULL;
CREATE EXTENSION IF NOT EXISTS btree_gist;
ALTER TABLE billing_policies ADD CONSTRAINT ex_policy_scope_charge_period EXCLUDE USING gist (
    location_id WITH =,
    (COALESCE(room_id,'00000000-0000-0000-0000-000000000000'::uuid)) WITH =,
    charge_code WITH =,
    daterange(effective_from,effective_to,'[]') WITH &&
) DEFERRABLE INITIALLY DEFERRED;

CREATE FUNCTION bhome24_policy_history_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE business_today date := (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Ho_Chi_Minh')::date;
BEGIN
    IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Policy history cannot be deleted' USING ERRCODE='23514'; END IF;
    IF NEW.id IS DISTINCT FROM OLD.id OR NEW.location_id IS DISTINCT FROM OLD.location_id OR
       NEW.room_id IS DISTINCT FROM OLD.room_id OR
       NEW.charge_code IS DISTINCT FROM OLD.charge_code OR NEW.category IS DISTINCT FROM OLD.category OR
       NEW.calculation_method IS DISTINCT FROM OLD.calculation_method THEN
        RAISE EXCEPTION 'Policy scope and charging method are immutable' USING ERRCODE='23514';
    END IF;
    IF OLD.first_used_at IS NOT NULL AND NEW.first_used_at IS DISTINCT FROM OLD.first_used_at THEN
        RAISE EXCEPTION 'First policy usage is immutable' USING ERRCODE='23514';
    END IF;
    IF OLD.first_used_at IS NULL AND NEW.first_used_at IS NOT NULL THEN
        IF (to_jsonb(NEW)-ARRAY['first_used_at','version','history']) IS DISTINCT FROM
           (to_jsonb(OLD)-ARRAY['first_used_at','version','history']) THEN
            RAISE EXCEPTION 'Record usage separately from changing policy terms' USING ERRCODE='23514';
        END IF;
        RETURN NEW;
    END IF;
    IF OLD.effective_from>business_today AND OLD.first_used_at IS NULL THEN
        IF NEW.effective_from<=business_today THEN RAISE EXCEPTION 'Future policy cannot become retroactive' USING ERRCODE='23514'; END IF;
        RETURN NEW;
    END IF;
    IF (to_jsonb(NEW)-ARRAY['effective_to','version','history']) IS DISTINCT FROM
       (to_jsonb(OLD)-ARRAY['effective_to','version','history']) OR NEW.effective_to IS NULL OR
       NEW.effective_to<business_today OR (OLD.effective_to IS NOT NULL AND NEW.effective_to>OLD.effective_to) THEN
        RAISE EXCEPTION 'Create a new policy version; used/effective terms are immutable' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $fn$;
CREATE TRIGGER policy_history_immutable BEFORE UPDATE OR DELETE ON billing_policies FOR EACH ROW EXECUTE FUNCTION bhome24_policy_history_guard();

-- Keep revocation atomic even for a controlled administrative SQL update. Restoring an
-- old role/stamp or reactivating an account must not resurrect a previously revoked session.
CREATE FUNCTION bhome24_user_security_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE reason text; event_id uuid := gen_random_uuid();
BEGIN
    IF NEW.is_active IS NOT DISTINCT FROM OLD.is_active AND NEW.security_stamp IS NOT DISTINCT FROM OLD.security_stamp
       AND NEW.roles IS NOT DISTINCT FROM OLD.roles THEN RETURN NEW; END IF;
    reason := CASE WHEN NEW.is_active IS DISTINCT FROM OLD.is_active THEN
        CASE WHEN NEW.is_active THEN 'AccountActivated' ELSE 'AccountDeactivated' END
        WHEN NEW.security_stamp IS DISTINCT FROM OLD.security_stamp THEN 'SecurityStampChanged' ELSE 'RoleChanged' END;
    UPDATE refresh_tokens SET revoked_at=CURRENT_TIMESTAMP,revocation_reason=reason
      WHERE user_id=NEW.id AND record_kind='SESSION' AND revoked_at IS NULL;
    INSERT INTO notifications(id,record_kind,event_key,notification_type,related_entity_type,related_entity_id,event_data,event_at)
      VALUES(event_id,'AUDIT','identity:'||event_id::text,reason,'User',NEW.id,
        jsonb_build_object('schemaVersion',1,'recordType','SecurityAuditRecord','succeeded',true,'origin','database',
          'state',jsonb_build_object('id',event_id,'event',reason,'targetType','User','targetId',NEW.id,'targetUserId',NEW.id,'succeeded',true)),CURRENT_TIMESTAMP);
    RETURN NEW;
END $fn$;
CREATE TRIGGER user_security_revokes_sessions AFTER UPDATE OF roles,is_active,security_stamp ON users FOR EACH ROW EXECUTE FUNCTION bhome24_user_security_guard();

-- Append-only JSON arrays are protected at DB level, not just convention.
CREATE FUNCTION bhome24_array_is_extension(old_value jsonb,new_value jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $fn$
    SELECT jsonb_typeof(new_value)='array' AND jsonb_array_length(new_value)>=jsonb_array_length(old_value)
       AND NOT EXISTS (SELECT 1 FROM generate_series(0,jsonb_array_length(old_value)-1) i WHERE old_value->i IS DISTINCT FROM new_value->i);
$fn$;
CREATE FUNCTION bhome24_history_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE old_json jsonb; new_json jsonb; column_name text;
BEGIN
    IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Business history cannot be deleted'; END IF;
    old_json:=to_jsonb(OLD); new_json:=to_jsonb(NEW);
    FOREACH column_name IN ARRAY TG_ARGV LOOP
        IF NOT bhome24_array_is_extension(old_json->column_name,new_json->column_name) THEN
            RAISE EXCEPTION 'History array % must only be appended',column_name;
        END IF;
    END LOOP;
    RETURN NEW;
END $fn$;
DO $history$
DECLARE target text;
BEGIN
    FOREACH target IN ARRAY ARRAY['users','staff_employments','locations','rooms','assets','residents','contracts','contract_signings','contract_residents','operational_tasks','meters','meter_readings','billing_policies','invoices','invoice_adjustments','payments','refund_requests','expenses'] LOOP
        EXECUTE format('CREATE TRIGGER history_append_only BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION bhome24_history_guard(''history'')',target);
    END LOOP;
END $history$;
CREATE TRIGGER incident_history_append_only BEFORE UPDATE OR DELETE ON incident_reports FOR EACH ROW EXECUTE FUNCTION bhome24_history_guard('history','emergency_actions');
CREATE TRIGGER representatives_append_only BEFORE UPDATE OR DELETE ON rooms FOR EACH ROW EXECUTE FUNCTION bhome24_history_guard('billing_representatives');
CREATE TRIGGER delivery_history_append_only BEFORE UPDATE OR DELETE ON notifications FOR EACH ROW EXECUTE FUNCTION bhome24_history_guard('delivery_history');

-- Preserve source handover confirmation/immutability and reading references after
-- embedding the baseline/history in Contract JSON. No additional columns or FKs.
CREATE FUNCTION bhome24_handover_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE baseline jsonb := NEW.handover->'current'; previous jsonb; entry jsonb; reading_id text;
BEGIN
    IF TG_OP='UPDATE' THEN
        previous:=OLD.handover->'current';
        IF previous IS NOT NULL AND baseline IS NULL THEN
            RAISE EXCEPTION 'Handover baseline cannot be removed' USING ERRCODE='23514';
        END IF;
        IF previous->>'status'='2' AND (previous-'updatedAt') IS DISTINCT FROM (baseline-'updatedAt') THEN
            RAISE EXCEPTION 'Confirmed handover baseline is immutable' USING ERRCODE='23514';
        END IF;
    END IF;
    IF baseline IS NOT NULL THEN
        IF COALESCE((baseline->>'version')::int,0)<=0 OR COALESCE((baseline->>'status')::int,-1) NOT BETWEEN 0 AND 2 OR
           (baseline->>'tenantConfirmedVersion' IS NOT NULL AND baseline->>'tenantConfirmedVersion'<>baseline->>'version') OR
           (baseline->>'status'='2' AND (baseline->>'tenantConfirmedVersion' IS NULL OR
             baseline->>'tenantConfirmedVersion'<>baseline->>'version' OR baseline->>'tenantConfirmedAt' IS NULL OR
             baseline->>'staffConfirmedAt' IS NULL OR baseline->>'tenantConfirmedBy' IS NULL OR baseline->>'staffConfirmedBy' IS NULL)) THEN
            RAISE EXCEPTION 'Handover confirmations must belong to the same version' USING ERRCODE='23514';
        END IF;
    END IF;
    FOR entry IN SELECT baseline WHERE baseline IS NOT NULL
        UNION ALL SELECT h->'state' FROM jsonb_array_elements(NEW.history) h WHERE h->>'recordType'='ContractHandoverHistory'
    LOOP
        IF (entry->>'contractId') IS DISTINCT FROM NEW.id::text THEN
            RAISE EXCEPTION 'Handover Contract reference mismatch' USING ERRCODE='23503';
        END IF;
        FOREACH reading_id IN ARRAY ARRAY[entry->>'electricityReadingId',entry->>'waterReadingId'] LOOP
            IF reading_id IS NULL OR NOT EXISTS(SELECT 1 FROM meter_readings WHERE id=reading_id::uuid) THEN
                RAISE EXCEPTION 'Handover confirmed reading reference missing' USING ERRCODE='23503';
            END IF;
        END LOOP;
    END LOOP;
    RETURN NEW;
END $fn$;
CREATE TRIGGER contract_handover_guard BEFORE INSERT OR UPDATE OF handover,history ON contracts FOR EACH ROW EXECUTE FUNCTION bhome24_handover_guard();

CREATE FUNCTION bhome24_immutable_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN RAISE EXCEPTION 'Append-only record cannot be updated, deleted or truncated'; END $fn$;
CREATE TRIGGER allocation_append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON payment_allocations FOR EACH STATEMENT EXECUTE FUNCTION bhome24_immutable_guard();

CREATE FUNCTION bhome24_audit_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
    IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Event records cannot be deleted'; END IF;
    IF OLD.record_kind='AUDIT' OR NEW.record_kind<>OLD.record_kind THEN RAISE EXCEPTION 'Audit events are immutable'; END IF;
    IF NEW.event_key<>OLD.event_key OR NEW.event_data IS DISTINCT FROM OLD.event_data OR NEW.event_at<>OLD.event_at OR
       NEW.recipient_user_id IS DISTINCT FROM OLD.recipient_user_id THEN RAISE EXCEPTION 'Event identity and payload are immutable'; END IF;
    RETURN NEW;
END $fn$;
CREATE TRIGGER notification_event_guard BEFORE UPDATE OR DELETE ON notifications FOR EACH ROW EXECUTE FUNCTION bhome24_audit_guard();

CREATE FUNCTION bhome24_invoice_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
    IF TG_OP='INSERT' THEN
        IF NEW.status<>0 THEN RAISE EXCEPTION 'Create Draft before finalization'; END IF;
        RETURN NEW;
    END IF;
    IF TG_OP='DELETE' OR OLD.status=1 THEN RAISE EXCEPTION 'Final invoice is immutable'; END IF;
    RETURN NEW;
END $fn$;
CREATE TRIGGER invoice_immutable BEFORE INSERT OR UPDATE OR DELETE ON invoices FOR EACH ROW EXECUTE FUNCTION bhome24_invoice_guard();
CREATE FUNCTION bhome24_invoice_item_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE parent_id uuid; parent_status smallint;
BEGIN
    IF TG_OP<>'INSERT' THEN
        SELECT status INTO parent_status FROM invoices WHERE id=OLD.invoice_id FOR UPDATE;
        IF parent_status=1 THEN RAISE EXCEPTION 'Final invoice items are immutable'; END IF;
    END IF;
    IF TG_OP<>'DELETE' THEN
        parent_id:=NEW.invoice_id;
        SELECT status INTO parent_status FROM invoices WHERE id=parent_id FOR UPDATE;
        IF parent_status=1 THEN RAISE EXCEPTION 'Final invoice items are immutable'; END IF;
        RETURN NEW;
    END IF;
    RETURN OLD;
END $fn$;
CREATE TRIGGER invoice_item_immutable BEFORE INSERT OR UPDATE OR DELETE ON invoice_items FOR EACH ROW EXECUTE FUNCTION bhome24_invoice_item_guard();

CREATE FUNCTION bhome24_allocation_source_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE source_status text; original payment_allocations%ROWTYPE;
BEGIN
    IF NEW.source_payment_id IS NOT NULL THEN
        SELECT status INTO source_status FROM payments WHERE id=NEW.source_payment_id FOR UPDATE;
        IF source_status IS DISTINCT FROM 'VERIFIED' THEN RAISE EXCEPTION 'Only verified bank money can be allocated'; END IF;
    END IF;
    IF NEW.reversal_of_allocation_id IS NOT NULL THEN
        SELECT * INTO original FROM payment_allocations WHERE id=NEW.reversal_of_allocation_id FOR UPDATE;
        IF NOT FOUND OR original.amount<=0 OR NEW.amount<>-original.amount OR
           NEW.source_payment_id IS DISTINCT FROM original.source_payment_id OR
           NEW.source_deposit_contract_id IS DISTINCT FROM original.source_deposit_contract_id OR
           NEW.target_invoice_id IS DISTINCT FROM original.target_invoice_id OR
           NEW.target_deposit_contract_id IS DISTINCT FROM original.target_deposit_contract_id THEN
            RAISE EXCEPTION 'Reversal must exactly negate the original allocation';
        END IF;
    END IF;
    RETURN NEW;
END $fn$;
CREATE TRIGGER allocation_verified_source BEFORE INSERT ON payment_allocations FOR EACH ROW EXECUTE FUNCTION bhome24_allocation_source_guard();

CREATE FUNCTION bhome24_payment_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
    IF OLD.status='VERIFIED' AND (to_jsonb(NEW)-'history') IS DISTINCT FROM (to_jsonb(OLD)-'history') THEN
        RAISE EXCEPTION 'Verified bank receipt cannot be rewritten';
    END IF;
    RETURN NEW;
END $fn$;
CREATE TRIGGER payment_verified_immutable BEFORE UPDATE ON payments FOR EACH ROW EXECUTE FUNCTION bhome24_payment_guard();

CREATE FUNCTION bhome24_refresh_parent_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE parent refresh_tokens%ROWTYPE;
BEGIN
    IF NEW.record_kind='TOKEN' THEN
        SELECT * INTO parent FROM refresh_tokens WHERE id=NEW.session_id;
        IF NOT FOUND OR parent.record_kind<>'SESSION' OR parent.user_id<>NEW.user_id OR NEW.expires_at>parent.expires_at THEN
            RAISE EXCEPTION 'Refresh token must belong to the same user session and its absolute lifetime';
        END IF;
    END IF;
    RETURN NEW;
END $fn$;
CREATE TRIGGER refresh_session_parent BEFORE INSERT OR UPDATE ON refresh_tokens FOR EACH ROW EXECUTE FUNCTION bhome24_refresh_parent_guard();

-- TRUNCATE must not bypass business history, audit or invoice protection.
DO $truncate_guard$
DECLARE target text;
BEGIN
    FOR target IN SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' LOOP
        EXECUTE format('CREATE TRIGGER no_business_truncate BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION bhome24_immutable_guard()',target);
    END LOOP;
END $truncate_guard$;

DO $count$
BEGIN
    IF (SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE')<>24 THEN
        RAISE EXCEPTION 'Compact design must contain exactly 24 tables';
    END IF;
END $count$;
CREATE FUNCTION bhome24_settlement_allocation_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE charge jsonb; approval jsonb; approval_contract uuid; source_room uuid; target_room uuid;
  budget numeric; outstanding numeric; allocated numeric; invoice_contract uuid; invoice_state smallint;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('bhome-payment-ledger-v1',0));
  IF NEW.target_settlement_contract_id IS NOT NULL THEN
    SELECT h->'state',c.room_id INTO charge,target_room FROM contracts c CROSS JOIN LATERAL jsonb_array_elements(c.history) h
      WHERE c.id=NEW.target_settlement_contract_id AND h->>'recordType'='SettlementReceivableV1' AND h->>'recordKey'=NEW.settlement_receivable_id::text;
    IF charge IS NULL OR (charge->>'contractId')::uuid<>NEW.target_settlement_contract_id OR (charge->>'roomId')::uuid<>target_room
      OR NOT EXISTS(SELECT 1 FROM users WHERE id=(charge->>'approvedByUserId')::uuid AND 'Owner'=ANY(roles)) THEN
      RAISE EXCEPTION 'Approved settlement source required' USING ERRCODE='23514';
    END IF;
    SELECT COALESCE(sum(amount),0) INTO allocated FROM payment_allocations WHERE target_settlement_contract_id=NEW.target_settlement_contract_id AND settlement_receivable_id=NEW.settlement_receivable_id;
    outstanding:=(charge->>'amount')::numeric-allocated;
    IF allocated+NEW.amount<0 OR NEW.amount>outstanding THEN RAISE EXCEPTION 'Settlement allocation exceeds obligation' USING ERRCODE='23514'; END IF;
  END IF;
  IF NEW.deposit_offset_approval_id IS NOT NULL THEN
    SELECT h->'state',c.id,c.room_id INTO approval,approval_contract,target_room FROM contracts c CROSS JOIN LATERAL jsonb_array_elements(c.history) h
      WHERE h->>'recordType'='DepositOffsetApprovalV1' AND h->>'recordKey'=NEW.deposit_offset_approval_id::text;
    IF approval IS NULL OR NEW.source_payment_id IS NOT NULL OR NEW.source_deposit_contract_id IS NULL OR NEW.target_deposit_contract_id IS NOT NULL OR NEW.amount<=0
      OR (approval->>'allocationId')::uuid IS DISTINCT FROM NEW.id OR (approval->>'sourceDepositContractId')::uuid IS DISTINCT FROM NEW.source_deposit_contract_id
      OR (approval->>'receivableId')::uuid IS DISTINCT FROM NEW.settlement_receivable_id OR (approval->>'invoiceId')::uuid IS DISTINCT FROM NEW.target_invoice_id
      OR (approval->>'amount')::numeric IS DISTINCT FROM NEW.amount OR (approval->>'approvedByUserId')::uuid IS DISTINCT FROM NEW.created_by_user_id
      OR (NEW.target_settlement_contract_id IS NOT NULL AND NEW.target_settlement_contract_id<>approval_contract)
      OR NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.created_by_user_id AND is_active AND 'Owner'=ANY(roles)) THEN
      RAISE EXCEPTION 'Exact Owner deposit approval required' USING ERRCODE='23514';
    END IF;
    SELECT room_id INTO source_room FROM contracts WHERE id=NEW.source_deposit_contract_id AND contract_type='MAIN';
    IF source_room IS DISTINCT FROM target_room THEN RAISE EXCEPTION 'Deposit must belong to the same Room' USING ERRCODE='23514'; END IF;
    SELECT COALESCE((SELECT sum(amount) FROM payment_allocations WHERE target_deposit_contract_id=NEW.source_deposit_contract_id),0)
      -COALESCE((SELECT sum(amount) FROM payment_allocations WHERE source_deposit_contract_id=NEW.source_deposit_contract_id),0)
      -COALESCE((SELECT sum(requested_amount) FROM refund_requests WHERE source_deposit_contract_id=NEW.source_deposit_contract_id AND status IN ('REQUESTED','APPROVED','COMPLETED')),0) INTO budget;
    IF NEW.amount>budget THEN RAISE EXCEPTION 'Deposit is spent or reserved' USING ERRCODE='23514'; END IF;
    IF NEW.target_invoice_id IS NOT NULL THEN
      SELECT room_id,contract_id,status,base_total_amount INTO source_room,invoice_contract,invoice_state,outstanding FROM invoices WHERE id=NEW.target_invoice_id;
      IF source_room IS DISTINCT FROM target_room OR invoice_state IS DISTINCT FROM 1 OR NOT EXISTS(
        WITH RECURSIVE versions AS (SELECT id,previous_contract_id,start_date FROM contracts WHERE id=approval_contract
          UNION ALL SELECT c.id,c.previous_contract_id,c.start_date FROM contracts c JOIN versions v ON c.id=v.previous_contract_id)
        SELECT 1 FROM invoices i JOIN contracts c ON c.id=approval_contract
        WHERE i.id=NEW.target_invoice_id AND (EXISTS(SELECT 1 FROM versions WHERE id=invoice_contract)
          OR i.invoice_type='PERIODIC' AND c.tenant_user_id=ANY(i.recipient_user_ids)
            AND i.billing_period>=date_trunc('month',(SELECT min(start_date) FROM versions))::date
            AND i.billing_period<=date_trunc('month',COALESCE(
              (SELECT ((h->'state'->>'observedSnapshot')::jsonb->>'date')::date
                FROM jsonb_array_elements(COALESCE(c.move_out->'inspections','[]'::jsonb)) h
                ORDER BY (h->'state'->>'version')::int DESC LIMIT 1),c.actual_end_date,c.end_date))::date)) THEN RAISE EXCEPTION 'Invoice outside deposit tenancy' USING ERRCODE='23514'; END IF;
      outstanding:=outstanding+COALESCE((SELECT sum(approved_delta_amount) FROM invoice_adjustments WHERE invoice_id=NEW.target_invoice_id AND status IN ('APPROVED','APPLIED') AND decision_snapshot->>'invoiceStatus'='1'),0)
        -COALESCE((SELECT sum(amount) FROM payment_allocations WHERE target_invoice_id=NEW.target_invoice_id),0);
      IF NEW.amount>outstanding THEN RAISE EXCEPTION 'Offset exceeds invoice balance' USING ERRCODE='23514'; END IF;
    END IF;
  ELSIF NEW.source_deposit_contract_id IS NOT NULL AND NEW.target_deposit_contract_id IS NULL THEN
    RAISE EXCEPTION 'Deposit offset approval required' USING ERRCODE='23514';
  END IF;
  IF NEW.reversal_of_allocation_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM payment_allocations original
    WHERE original.id=NEW.reversal_of_allocation_id AND original.target_settlement_contract_id IS NOT DISTINCT FROM NEW.target_settlement_contract_id
      AND original.settlement_receivable_id IS NOT DISTINCT FROM NEW.settlement_receivable_id) THEN
    RAISE EXCEPTION 'Reversal must preserve settlement target' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $fn$;
CREATE TRIGGER allocation_settlement_guard BEFORE INSERT ON payment_allocations FOR EACH ROW EXECUTE FUNCTION bhome24_settlement_allocation_guard();

CREATE FUNCTION bhome24_settlement_bank_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE charge jsonb; receipt_amount numeric; receipt_ref text; outstanding numeric;
BEGIN
  IF NEW.target_settlement_contract_id IS NULL OR NEW.source_payment_id IS NULL THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('bhome-payment-ledger-v1',0));
  SELECT h->'state' INTO charge FROM contracts c CROSS JOIN LATERAL jsonb_array_elements(c.history) h
    WHERE c.id=NEW.target_settlement_contract_id AND h->>'recordType'='SettlementReceivableV1' AND h->>'recordKey'=NEW.settlement_receivable_id::text;
  SELECT amount,upper(btrim(transaction_reference)) INTO receipt_amount,receipt_ref FROM payments WHERE id=NEW.source_payment_id AND status='VERIFIED';
  outstanding:=(charge->>'amount')::numeric-COALESCE((SELECT sum(amount) FROM payment_allocations
    WHERE target_settlement_contract_id=NEW.target_settlement_contract_id AND settlement_receivable_id=NEW.settlement_receivable_id),0);
  IF charge IS NULL OR receipt_amount IS NULL OR NEW.amount<=0 OR NEW.amount<>LEAST(receipt_amount,outstanding)
    OR EXISTS(SELECT 1 FROM payment_allocations WHERE source_payment_id=NEW.source_payment_id)
    OR (NEW.paid_by_user_id IS NOT NULL AND NOT (charge->'recipientUserIds' @> jsonb_build_array(NEW.paid_by_user_id::text)))
    OR EXISTS(SELECT 1 FROM payments p CROSS JOIN LATERAL jsonb_array_elements(p.history) h
      WHERE h->>'recordType'='BankReferenceClaim' AND h->'state'->>'normalizedReference'=receipt_ref) THEN
    RAISE EXCEPTION 'Bank receipt must be verified, unclaimed and allocated once to its remaining settlement obligation' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $fn$;
CREATE TRIGGER allocation_settlement_bank_guard BEFORE INSERT ON payment_allocations FOR EACH ROW EXECUTE FUNCTION bhome24_settlement_bank_guard();

CREATE FUNCTION bhome24_receipt_disposition_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE receipt_amount numeric; receipt_ref text; allocated numeric; reserved numeric;
BEGIN
  IF NEW.source_payment_id IS NULL OR NEW.amount<=0 THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('bhome-payment-ledger-v1',0));
  SELECT amount,upper(btrim(transaction_reference)) INTO receipt_amount,receipt_ref FROM payments WHERE id=NEW.source_payment_id AND status='VERIFIED';
  SELECT COALESCE(sum(amount),0) INTO allocated FROM payment_allocations WHERE source_payment_id=NEW.source_payment_id;
  SELECT COALESCE(sum(requested_amount),0) INTO reserved FROM refund_requests
    WHERE source_payment_id=NEW.source_payment_id AND status IN ('REQUESTED','APPROVED','COMPLETED');
  IF receipt_amount IS NULL OR allocated+reserved+NEW.amount>receipt_amount OR EXISTS(
    SELECT 1 FROM payments p CROSS JOIN LATERAL jsonb_array_elements(p.history) h
    WHERE p.id=NEW.source_payment_id AND h->>'recordType'='ReceiptExcessDispositionV1') OR EXISTS(
    SELECT 1 FROM payments p CROSS JOIN LATERAL jsonb_array_elements(p.history) h
    WHERE h->>'recordType'='BankReferenceClaim' AND h->'state'->>'normalizedReference'=receipt_ref) THEN
    RAISE EXCEPTION 'A refundable receipt or reserved refund cannot fund another allocation' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $fn$;
CREATE TRIGGER allocation_receipt_disposition_guard BEFORE INSERT ON payment_allocations FOR EACH ROW EXECUTE FUNCTION bhome24_receipt_disposition_guard();

-- Runtime guards shared verbatim with the canonical fresh DDL.
CREATE OR REPLACE FUNCTION bhome24_external_payer_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE payer jsonb; old_payer jsonb; entries integer;
BEGIN
  SELECT count(*),jsonb_agg(h->'state')->0 INTO entries,payer FROM jsonb_array_elements(NEW.history) h WHERE h->>'recordType'='ExternalPaymentPayerV1';
  IF entries=0 THEN RETURN NEW; END IF;
  IF entries<>1 THEN RAISE EXCEPTION 'External payer attestation is immutable and unique per receipt' USING ERRCODE='23514'; END IF;
  IF TG_OP='UPDATE' THEN
    SELECT h->'state' INTO old_payer FROM jsonb_array_elements(OLD.history) h WHERE h->>'recordType'='ExternalPaymentPayerV1';
    IF old_payer IS NOT NULL THEN
      IF old_payer IS DISTINCT FROM payer THEN RAISE EXCEPTION 'External payer attestation cannot be replaced' USING ERRCODE='23514'; END IF;
      RETURN NEW;
    END IF;
  END IF;
  IF NEW.status<>'VERIFIED' OR payer->>'transferId' IS DISTINCT FROM NEW.id::text OR
    payer->>'normalizedBankReference' IS DISTINCT FROM upper(btrim(NEW.transaction_reference)) OR
    COALESCE(payer->>'receiptAmount','') !~ '^[0-9]+$' OR COALESCE(payer->>'transferFingerprint','') !~ '^[A-F0-9]{64}$' OR
    nullif(btrim(payer->>'payerLabel'),'') IS NULL OR NOT EXISTS(SELECT 1 FROM users u WHERE u.id::text=payer->>'verifiedByUserId' AND u.is_active AND 'Owner'=ANY(u.roles)) THEN
    RAISE EXCEPTION 'External payer requires an Owner-verified bank receipt' USING ERRCODE='23514';
  END IF;
  IF (payer->>'receiptAmount')::numeric<>NEW.amount OR EXISTS(SELECT 1 FROM payment_allocations a WHERE a.source_payment_id=NEW.id AND a.paid_by_user_id IS NOT NULL) OR
    EXISTS(SELECT 1 FROM refund_requests r WHERE r.source_payment_id=NEW.id AND r.status IN ('REQUESTED','APPROVED','COMPLETED')) OR
    EXISTS(SELECT 1 FROM jsonb_array_elements(NEW.history) h WHERE h->>'recordType'='ReceiptExcessDispositionV1' AND h->'state'->>'payerResidentId' IS NOT NULL) THEN
    RAISE EXCEPTION 'Receipt already has a different payer or refund obligation' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $fn$;
CREATE TRIGGER payment_external_payer_guard BEFORE INSERT OR UPDATE ON payments FOR EACH ROW EXECUTE FUNCTION bhome24_external_payer_guard();

CREATE OR REPLACE FUNCTION bhome24_external_allocation_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  IF NEW.source_payment_id IS NOT NULL AND NEW.paid_by_user_id IS NOT NULL AND EXISTS(
    SELECT 1 FROM payments p CROSS JOIN LATERAL jsonb_array_elements(p.history) h WHERE p.id=NEW.source_payment_id AND h->>'recordType'='ExternalPaymentPayerV1') THEN
    RAISE EXCEPTION 'External payer receipt cannot be relabeled as a Tenant payment' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $fn$;
CREATE TRIGGER allocation_external_payer_guard BEFORE INSERT ON payment_allocations FOR EACH ROW EXECUTE FUNCTION bhome24_external_allocation_guard();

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
  IF allocated+reserved+NEW.requested_amount>receipt.amount THEN RAISE EXCEPTION 'External refund exceeds unallocated receipt funds' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $fn$;
CREATE TRIGGER refund_external_payer_guard BEFORE INSERT OR UPDATE ON refund_requests FOR EACH ROW EXECUTE FUNCTION bhome24_external_refund_guard();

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
      AND p.amount>=(SELECT COALESCE(sum(a.amount),0) FROM payment_allocations a WHERE a.source_payment_id=p.id)
        +(SELECT COALESCE(sum(rr.requested_amount),0) FROM refund_requests rr WHERE rr.source_payment_id=p.id AND rr.status='COMPLETED'))
$fn$;

COMMIT;

-- No rewrite of existing receipts/allocations. New writes respect the agreed deposit budget.
CREATE FUNCTION bhome24_deposit_receipt_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE old_records jsonb; records jsonb; record jsonb;
BEGIN
  SELECT COALESCE(jsonb_agg(h),'[]'::jsonb) INTO records FROM jsonb_array_elements(NEW.history) h WHERE h->>'recordType'='DepositReceiptAllocationV1';
  IF TG_OP='UPDATE' THEN
    SELECT COALESCE(jsonb_agg(h),'[]'::jsonb) INTO old_records FROM jsonb_array_elements(OLD.history) h WHERE h->>'recordType'='DepositReceiptAllocationV1';
    IF old_records<>'[]'::jsonb AND old_records IS DISTINCT FROM records THEN RAISE EXCEPTION 'Deposit payer snapshot is immutable' USING ERRCODE='23514'; END IF;
  END IF;
  IF jsonb_array_length(records)>1 THEN RAISE EXCEPTION 'Only one deposit allocation per receipt' USING ERRCODE='23514'; END IF;
  IF records='[]'::jsonb THEN RETURN NEW; END IF;
  record:=records->0->'state';
  IF record->>'payerResidentId' IS NOT NULL AND EXISTS(SELECT 1 FROM jsonb_array_elements(NEW.history) h WHERE h->>'recordType'='ExternalPaymentPayerV1') THEN
    RAISE EXCEPTION 'Resident depositor cannot be relabeled as an external payer' USING ERRCODE='23514';
  END IF;
  IF old_records=records THEN RETURN NEW; END IF;
  IF NEW.status<>'VERIFIED' OR record->>'transferId' IS DISTINCT FROM NEW.id::text OR
    record->>'normalizedBankReference' IS DISTINCT FROM upper(btrim(NEW.transaction_reference)) OR
    COALESCE(record->>'receiptAmount','') !~ '^[0-9]+$' OR COALESCE(record->>'allocatedAmount','') !~ '^[0-9]+$' OR
    COALESCE(record->>'transferFingerprint','') !~ '^[A-F0-9]{64}$' OR
    (record->>'receiptAmount')::numeric<>NEW.amount OR (record->>'allocatedAmount')::numeric<=0 OR (record->>'allocatedAmount')::numeric>NEW.amount OR
    (record->>'payerResidentId' IS NULL)=(record->>'externalPayerAttestationId' IS NULL) OR
    NOT EXISTS(SELECT 1 FROM users u WHERE u.id::text=record->>'verifiedByUserId' AND u.is_active AND 'Owner'=ANY(u.roles)) THEN
    RAISE EXCEPTION 'Deposit receipt requires a verified source and explicit payer' USING ERRCODE='23514';
  END IF;
  IF record->>'payerResidentId' IS NOT NULL AND NOT EXISTS(SELECT 1 FROM residents r JOIN contract_residents cr ON cr.resident_id=r.id
    WHERE r.id::text=record->>'payerResidentId' AND cr.contract_id::text=record->>'contractId' AND r.verification_status=1
      AND r.user_id::text IS NOT DISTINCT FROM record->>'payerUserId') THEN
    RAISE EXCEPTION 'Deposit payer must be a verified contract Resident' USING ERRCODE='23514';
  END IF;
  IF record->>'externalPayerAttestationId' IS NOT NULL AND (record->>'payerUserId' IS NOT NULL OR NOT EXISTS(
    SELECT 1 FROM jsonb_array_elements(NEW.history) h WHERE h->>'recordType'='ExternalPaymentPayerV1' AND h->'state'->>'id'=record->>'externalPayerAttestationId')) THEN
    RAISE EXCEPTION 'Deposit external payer must match its attestation' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $fn$;
CREATE TRIGGER payment_deposit_receipt_guard BEFORE INSERT OR UPDATE ON payments FOR EACH ROW EXECUTE FUNCTION bhome24_deposit_receipt_guard();

CREATE FUNCTION bhome24_deposit_allocation_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE required numeric; received numeric; receipt_amount numeric; record jsonb;
BEGIN
  IF NEW.target_deposit_contract_id IS NULL OR NEW.amount<=0 THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('bhome-payment-ledger-v1',0));
  SELECT deposit_required INTO required FROM contracts WHERE id=NEW.target_deposit_contract_id FOR UPDATE;
  SELECT COALESCE(sum(amount),0) INTO received FROM payment_allocations WHERE target_deposit_contract_id=NEW.target_deposit_contract_id;
  IF NEW.amount>required-received THEN RAISE EXCEPTION 'Deposit allocation exceeds agreed remaining funds' USING ERRCODE='23514'; END IF;
  IF NEW.source_payment_id IS NOT NULL THEN
    SELECT amount INTO receipt_amount FROM payments WHERE id=NEW.source_payment_id;
    IF NEW.amount<>LEAST(receipt_amount,required-received) THEN RAISE EXCEPTION 'Deposit receipt allocation must preserve its excess' USING ERRCODE='23514'; END IF;
    SELECT h->'state' INTO record FROM payments p CROSS JOIN LATERAL jsonb_array_elements(p.history) h
      WHERE p.id=NEW.source_payment_id AND h->>'recordType'='DepositReceiptAllocationV1';
    IF record IS NOT NULL AND (record->>'allocationId' IS DISTINCT FROM NEW.id::text OR record->>'contractId' IS DISTINCT FROM NEW.target_deposit_contract_id::text OR
      (record->>'allocatedAmount')::numeric<>NEW.amount OR record->>'payerUserId' IS DISTINCT FROM NEW.paid_by_user_id::text OR record->>'verifiedByUserId' IS DISTINCT FROM NEW.created_by_user_id::text) THEN
      RAISE EXCEPTION 'Deposit allocation must match immutable payer snapshot' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END $fn$;
CREATE TRIGGER allocation_deposit_budget_guard BEFORE INSERT ON payment_allocations FOR EACH ROW EXECUTE FUNCTION bhome24_deposit_allocation_guard();

CREATE FUNCTION bhome24_deposit_receipt_refund_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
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
    IF allocated<=0 OR reserved+NEW.requested_amount>receipt_amount-allocated THEN RAISE EXCEPTION 'Deposit receipt refund exceeds its remaining excess' USING ERRCODE='23514'; END IF;
  END IF;
  RETURN NEW;
END $fn$;
CREATE TRIGGER refund_deposit_receipt_guard BEFORE INSERT OR UPDATE ON refund_requests FOR EACH ROW EXECUTE FUNCTION bhome24_deposit_receipt_refund_guard();

CREATE FUNCTION bhome24_deposit_refund_valid(refund_id uuid) RETURNS boolean LANGUAGE sql STABLE AS $fn$
  SELECT EXISTS(SELECT 1 FROM refund_requests r JOIN payments p ON p.id=r.source_payment_id
    JOIN payment_allocations a ON a.source_payment_id=p.id AND a.target_deposit_contract_id IS NOT NULL
    JOIN residents person ON person.id=r.beneficiary_resident_id
    LEFT JOIN LATERAL (SELECT h->'state' state FROM jsonb_array_elements(p.history) h WHERE h->>'recordType'='DepositReceiptAllocationV1') payer ON true
    CROSS JOIN LATERAL (SELECT h->'state' state FROM jsonb_array_elements(r.history) WITH ORDINALITY e(h,n)
      WHERE h->>'recordType'='ExcessReceiptRefundV1' ORDER BY n DESC LIMIT 1) proof
    WHERE r.id=refund_id AND r.status='COMPLETED' AND r.beneficiary_kind='RESIDENT' AND r.source_deposit_contract_id IS NULL AND p.status='VERIFIED'
      AND (payer.state->>'payerResidentId'=person.id::text AND payer.state->>'allocationId'=a.id::text
        AND payer.state->>'contractId'=a.target_deposit_contract_id::text AND (payer.state->>'allocatedAmount')::numeric=a.amount
        OR payer.state IS NULL AND a.paid_by_user_id=person.user_id)
      AND proof.state->>'classification'='ExcessReceiptRefundV1' AND r.executed_at IS NOT NULL
      AND proof.state->'upload'->>'objectKey'=r.execution_evidence_key AND proof.state->'upload'->>'externalReference'=r.external_refund_reference
      AND proof.state->'upload'->>'sha256' ~ '^[A-F0-9]{64}$'
      AND EXISTS(SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(proof.state->'events')='array' THEN proof.state->'events' ELSE '[]'::jsonb END) e WHERE e->>'action'='Completed')
      AND p.amount-(SELECT COALESCE(sum(aa.amount),0) FROM payment_allocations aa WHERE aa.source_payment_id=p.id)
        >=(SELECT COALESCE(sum(rr.requested_amount),0) FROM refund_requests rr WHERE rr.source_payment_id=p.id AND rr.status='COMPLETED'))
$fn$;

ALTER TABLE payment_allocations ALTER COLUMN created_by_user_id DROP NOT NULL;
CREATE INDEX ix_sepay_bank_reference ON payments ((upper(btrim(verification_data->'sepay'->>'bankReference'))))
  WHERE provider_code IN ('SEPAY:TEST','SEPAY:LIVE') AND verification_method='AUTO';
CREATE INDEX ix_manual_bank_reference ON payments ((upper(btrim(transaction_reference))))
  WHERE provider_code NOT IN ('SEPAY:TEST','SEPAY:LIVE');
CREATE UNIQUE INDEX ux_sepay_obligation_code ON operational_tasks
  ((task_data->'state'->>'mode'),(task_data->'state'->>'kind'),(task_data->'state'->>'obligationId'))
  WHERE task_data->>'recordType'='PaymentCodeV1';
CREATE UNIQUE INDEX ux_sepay_event_identity ON operational_tasks
  ((task_data->>'mode'),upper(task_data->'transaction'->>'gateway'),(task_data->'transaction'->>'accountNumber'),(task_data->'transaction'->>'id'))
  WHERE task_data->>'recordType'='SePayEventV1';

CREATE FUNCTION bhome24_sepay_technical_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE state jsonb; target_location uuid;
BEGIN
  IF TG_OP<>'INSERT' AND OLD.task_data->>'recordType'='PaymentCodeV1' THEN
    RAISE EXCEPTION 'Issued payment codes are immutable and cannot be reused' USING ERRCODE='23514';
  END IF;
  IF TG_OP<>'INSERT' AND OLD.task_data->>'recordType'='SePayEventV1' THEN
    IF TG_OP='DELETE' OR NEW.task_type<>'COMMAND' OR NEW.task_data->>'recordType' IS DISTINCT FROM 'SePayEventV1' OR ROW(OLD.id,OLD.source_key,OLD.task_data->'transaction',OLD.task_data->>'mode') IS DISTINCT FROM
      ROW(NEW.id,NEW.source_key,NEW.task_data->'transaction',NEW.task_data->>'mode') THEN
      RAISE EXCEPTION 'Provider event identity and evidence are immutable' USING ERRCODE='23514';
    END IF;
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  IF NEW.task_data->>'recordType'='PaymentCodeV1' THEN
    state:=NEW.task_data->'state';
    IF state->>'kind'='Invoice' THEN SELECT location_id INTO target_location FROM invoices WHERE id=(state->>'obligationId')::uuid;
    ELSIF state->>'kind' IN ('Deposit','MainInitial') THEN SELECT r.location_id INTO target_location FROM contracts c JOIN rooms r ON r.id=c.room_id WHERE c.id=(state->>'obligationId')::uuid;
    END IF;
    IF NEW.task_type<>'COMMAND' OR NEW.status<>'Issued' OR COALESCE(state->>'code','') !~ '^BH[0-9]{8}$' OR
      COALESCE(state->>'mode','') NOT IN ('Test','Live') OR NEW.source_key IS DISTINCT FROM 'payment-code:'||(state->>'code') OR
      target_location IS NULL OR target_location IS DISTINCT FROM NEW.location_id OR target_location::text IS DISTINCT FROM state->>'locationId' THEN
      RAISE EXCEPTION 'Payment code must bind one scoped obligation' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END $fn$;
CREATE TRIGGER sepay_technical_guard BEFORE INSERT OR UPDATE OR DELETE ON operational_tasks FOR EACH ROW EXECUTE FUNCTION bhome24_sepay_technical_guard();

CREATE FUNCTION bhome24_sepay_receipt_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE event jsonb;
BEGIN
  IF NEW.verification_method<>'AUTO' OR NEW.provider_code NOT IN ('SEPAY:TEST','SEPAY:LIVE') THEN RETURN NEW; END IF;
  SELECT task_data INTO event FROM operational_tasks WHERE id=(NEW.verification_data->'sepay'->>'eventId')::uuid AND task_data->>'recordType'='SePayEventV1';
  IF event IS NULL OR NEW.verified_by_user_id IS NOT NULL OR event->>'mode' IS DISTINCT FROM NEW.verification_data->'sepay'->>'mode' OR
    NEW.verification_data->'sepay'->>'bankReference' IS DISTINCT FROM event->'transaction'->>'referenceCode' OR
    NEW.provider_code IS DISTINCT FROM 'SEPAY:'||upper(event->>'mode') OR event->'transaction'->>'transferType'<>'in' OR
    NEW.amount IS DISTINCT FROM (event->'transaction'->>'transferAmount')::numeric OR
    NEW.receiving_account_key IS DISTINCT FROM (event->>'mode')||':'||upper(event->'transaction'->>'gateway')||':'||(event->'transaction'->>'accountNumber') THEN
    RAISE EXCEPTION 'Automatic receipt requires durable matching provider evidence' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $fn$;
CREATE TRIGGER sepay_receipt_guard BEFORE INSERT OR UPDATE ON payments FOR EACH ROW EXECUTE FUNCTION bhome24_sepay_receipt_guard();

CREATE FUNCTION bhome24_allocation_actor_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  IF NEW.created_by_user_id IS NULL AND NOT EXISTS(SELECT 1 FROM payments p WHERE p.id=NEW.source_payment_id
    AND p.status='VERIFIED' AND p.verification_method='AUTO' AND p.provider_code IN ('SEPAY:TEST','SEPAY:LIVE') AND p.verification_data ? 'sepay') THEN
    RAISE EXCEPTION 'Allocation requires a human actor or verified provider source' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $fn$;
CREATE TRIGGER allocation_actor_guard BEFORE INSERT ON payment_allocations FOR EACH ROW EXECUTE FUNCTION bhome24_allocation_actor_guard();

CREATE FUNCTION bhome24_sepay_reference_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE receipt payments%ROWTYPE; reference text;
BEGIN
  IF NEW.source_payment_id IS NULL OR NEW.amount<=0 THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('bhome-payment-ledger-v1',0));
  SELECT * INTO receipt FROM payments WHERE id=NEW.source_payment_id;
  IF receipt.provider_code IN ('SEPAY:TEST','SEPAY:LIVE') AND receipt.verification_method='AUTO' THEN
    reference:=upper(btrim(receipt.verification_data->'sepay'->>'bankReference'));
    IF reference IS NULL OR EXISTS(SELECT 1 FROM payments p WHERE p.provider_code NOT IN ('SEPAY:TEST','SEPAY:LIVE')
      AND upper(btrim(p.transaction_reference))=reference) THEN
      RAISE EXCEPTION 'Unscoped bank reference requires manual review' USING ERRCODE='23514';
    END IF;
  ELSE
    reference:=upper(btrim(receipt.transaction_reference));
    IF EXISTS(SELECT 1 FROM payments p JOIN payment_allocations a ON a.source_payment_id=p.id
      WHERE p.provider_code IN ('SEPAY:TEST','SEPAY:LIVE') AND p.verification_method='AUTO'
        AND upper(btrim(p.verification_data->'sepay'->>'bankReference'))=reference) THEN
      RAISE EXCEPTION 'Bank transaction already allocated through provider verification' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END $fn$;
CREATE TRIGGER allocation_sepay_reference_guard BEFORE INSERT ON payment_allocations FOR EACH ROW EXECUTE FUNCTION bhome24_sepay_reference_guard();


-- One receipt may fund a Main security deposit and its initial rent/service obligation.
-- No new table; immutable order snapshots live in operational_tasks with their own record type.
ALTER TABLE payment_allocations ADD COLUMN IF NOT EXISTS target_initial_contract_id uuid REFERENCES contracts(id);
ALTER TABLE payment_allocations DROP CONSTRAINT IF EXISTS ck_allocation_one_target;
ALTER TABLE payment_allocations ADD CONSTRAINT ck_allocation_one_target CHECK
  (num_nonnulls(target_invoice_id,target_deposit_contract_id,target_settlement_contract_id,target_initial_contract_id)=1);
CREATE INDEX IF NOT EXISTS ix_allocation_initial_contract ON payment_allocations(target_initial_contract_id);

CREATE OR REPLACE FUNCTION bhome24_initial_payment_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE receipt payments%ROWTYPE; contract contracts%ROWTYPE; quote jsonb; code text;
  deposit_paid numeric; rental_paid numeric; rental_due numeric; receipt_used numeric;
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
    OR receipt.provider_code NOT IN ('SEPAY:TEST','SEPAY:LIVE') OR contract.contract_type<>'MAIN' OR contract.status<>2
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
  IF NEW.amount<>rental_due-rental_paid OR (quote->>'sharedDepositContractId' IS NULL AND deposit_paid<(quote->>'requiredDeposit')::numeric)
    OR receipt_used+NEW.amount<>receipt.amount
    OR EXISTS(SELECT 1 FROM payment_allocations WHERE source_payment_id=receipt.id AND
      (target_deposit_contract_id IS DISTINCT FROM contract.id OR target_initial_contract_id IS NOT NULL)) THEN
    RAISE EXCEPTION 'Initial payment amount or allocation differs' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $fn$;
DROP TRIGGER IF EXISTS allocation_initial_payment_guard ON payment_allocations;
CREATE TRIGGER allocation_initial_payment_guard BEFORE INSERT ON payment_allocations FOR EACH ROW EXECUTE FUNCTION bhome24_initial_payment_guard();

CREATE OR REPLACE FUNCTION bhome24_initial_order_immutable() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  IF OLD.task_data->>'recordType'='MainInitialPaymentV1' THEN
    RAISE EXCEPTION 'Initial payment orders are immutable' USING ERRCODE='23514';
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $fn$;
DROP TRIGGER IF EXISTS main_initial_order_immutable ON operational_tasks;
CREATE TRIGGER main_initial_order_immutable BEFORE UPDATE OR DELETE ON operational_tasks FOR EACH ROW EXECUTE FUNCTION bhome24_initial_order_immutable();

CREATE OR REPLACE FUNCTION bhome24_receipt_disposition_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE receipt_amount numeric; receipt_ref text; allocated numeric; reserved numeric;
BEGIN
  IF NEW.source_payment_id IS NULL OR NEW.amount<=0 THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('bhome-payment-ledger-v1',0));
  SELECT amount,upper(btrim(transaction_reference)) INTO receipt_amount,receipt_ref FROM payments WHERE id=NEW.source_payment_id AND status='VERIFIED';
  SELECT COALESCE(sum(amount),0) INTO allocated FROM payment_allocations WHERE source_payment_id=NEW.source_payment_id;
  SELECT COALESCE(sum(requested_amount),0) INTO reserved FROM refund_requests
    WHERE source_payment_id=NEW.source_payment_id AND status IN ('REQUESTED','APPROVED','COMPLETED');
  IF receipt_amount IS NULL OR allocated+reserved+NEW.amount>receipt_amount OR EXISTS(
    SELECT 1 FROM payments p CROSS JOIN LATERAL jsonb_array_elements(p.history) h
    WHERE p.id=NEW.source_payment_id AND h->>'recordType'='ReceiptExcessDispositionV1') OR EXISTS(
    SELECT 1 FROM payments p CROSS JOIN LATERAL jsonb_array_elements(p.history) h
    WHERE h->>'recordType'='BankReferenceClaim' AND h->'state'->>'normalizedReference'=receipt_ref
      AND NOT (NEW.target_initial_contract_id IS NOT NULL AND p.id=NEW.source_payment_id AND EXISTS(
        SELECT 1 FROM payment_allocations a WHERE a.id=(h->'state'->>'allocationId')::uuid
          AND a.source_payment_id=NEW.source_payment_id AND a.target_deposit_contract_id=NEW.target_initial_contract_id))) THEN
    RAISE EXCEPTION 'A refundable receipt or reserved refund cannot fund another allocation' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $fn$;

-- Compensation decisions remain in the Work Order's append-only history.
-- The latest version is a projection. Original decisions and invoice/payment rows stay intact.
CREATE OR REPLACE FUNCTION bhome24_compensation_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE row_data jsonb; prior_data jsonb; decision_count integer;
BEGIN
    IF NEW.task_type<>'WORK_ORDER' THEN RETURN NEW; END IF;
    SELECT count(*) INTO decision_count FROM (
        SELECT DISTINCT h->>'recordKey' FROM jsonb_array_elements(NEW.history) h WHERE h->>'recordType'='MaintenanceCompensation'
    ) q;
    IF decision_count=0 THEN RETURN NEW; END IF;
    IF decision_count<>1 THEN RAISE EXCEPTION 'One exclusive compensation decision per Work Order' USING ERRCODE='23514'; END IF;
    SELECT h->'state' INTO row_data FROM jsonb_array_elements(NEW.history) WITH ORDINALITY a(h,n)
        WHERE h->>'recordType'='MaintenanceCompensation' ORDER BY n DESC LIMIT 1;
    IF TG_OP='UPDATE' THEN
        SELECT h->'state' INTO prior_data FROM jsonb_array_elements(OLD.history) WITH ORDINALITY a(h,n)
            WHERE h->>'recordType'='MaintenanceCompensation' ORDER BY n DESC LIMIT 1;
        IF row_data IS NOT DISTINCT FROM prior_data THEN RETURN NEW; END IF;
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('bhome-payment-ledger-v1',0));
    IF NEW.status<>'Verified' OR NEW.room_id IS NULL OR
        (row_data->>'workOrderId')::uuid IS DISTINCT FROM NEW.id OR
        (row_data->>'roomId')::uuid IS DISTINCT FROM NEW.room_id OR
        (row_data->>'locationId')::uuid IS DISTINCT FROM NEW.location_id OR
        (row_data->>'amount')::numeric<=0 OR
        (row_data->>'amount')::numeric>(NEW.task_data->'state'->>'actualCost')::numeric OR
        NOT EXISTS(SELECT 1 FROM contracts WHERE id=(row_data->>'contractId')::uuid AND room_id=NEW.room_id AND activated_at IS NOT NULL) OR
        row_data->>'collectionMethod' NOT IN ('Invoice','Deposit') THEN
        RAISE EXCEPTION 'Invalid compensation scope or amount' USING ERRCODE='23514';
    END IF;
    IF row_data->>'collectionMethod'='Invoice' THEN
        IF row_data->>'status'<>'InvoiceIssued' OR row_data->>'deductedAt' IS NOT NULL OR NOT EXISTS(
            SELECT 1 FROM invoices WHERE id=(row_data->>'invoiceId')::uuid AND invoice_type='AD_HOC' AND status=1
              AND contract_id=(row_data->>'contractId')::uuid AND room_id=NEW.room_id
              AND base_total_amount=(row_data->>'amount')::numeric) THEN
            RAISE EXCEPTION 'Compensation invoice must be exclusive' USING ERRCODE='23514';
        END IF;
    ELSIF row_data->>'invoiceId' IS NOT NULL OR row_data->>'status' NOT IN ('DepositPending','Deducted','Cancelled') OR
        ((row_data->>'status'='Deducted') IS DISTINCT FROM (row_data->>'deductedAt' IS NOT NULL)) THEN
        RAISE EXCEPTION 'Compensation deposit must be exclusive' USING ERRCODE='23514';
    END IF;
    IF prior_data IS NOT NULL AND (
        prior_data->>'status'<>'DepositPending' OR
        (prior_data-'status'-'reason'-'decidedById'-'decidedAt'-'deductedAt'-'version'-'updatedAt'-'createdAt') IS DISTINCT FROM
        (row_data-'status'-'reason'-'decidedById'-'decidedAt'-'deductedAt'-'version'-'updatedAt'-'createdAt') OR
        (row_data->>'version')::int<>(prior_data->>'version')::int+1) THEN
        RAISE EXCEPTION 'Completed compensation cannot be overwritten' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $fn$;
CREATE TRIGGER maintenance_compensation_consistent BEFORE INSERT OR UPDATE ON operational_tasks
FOR EACH ROW EXECUTE FUNCTION bhome24_compensation_guard();

CREATE OR REPLACE FUNCTION bhome24_maintenance_deposit_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE reserved numeric; budget numeric; requested numeric; source uuid; excluded_refund uuid; excluded_allocation uuid;
BEGIN
    source:=NEW.source_deposit_contract_id;
    IF source IS NULL THEN RETURN NEW; END IF;
    IF TG_TABLE_NAME='refund_requests' THEN
        IF NEW.status NOT IN ('REQUESTED','APPROVED','COMPLETED') THEN RETURN NEW; END IF;
        requested:=NEW.requested_amount; excluded_refund:=NEW.id;
    ELSE
        IF NEW.amount<=0 THEN RETURN NEW; END IF;
        requested:=NEW.amount; excluded_allocation:=NEW.id;
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('bhome-payment-ledger-v1',0));
    SELECT COALESCE(sum((q.state->>'amount')::numeric),0) INTO reserved FROM operational_tasks task
    CROSS JOIN LATERAL (
        SELECT h->'state' AS state FROM jsonb_array_elements(task.history) WITH ORDINALITY e(h,n)
        WHERE h->>'recordType'='MaintenanceCompensation' ORDER BY n DESC LIMIT 1
    ) q WHERE task.task_type='WORK_ORDER' AND (q.state->>'depositContractId')::uuid=source
        AND q.state->>'status' IN ('DepositPending','Deducted');
    IF reserved=0 THEN RETURN NEW; END IF;
    SELECT COALESCE((SELECT sum(amount) FROM payment_allocations WHERE target_deposit_contract_id=source),0)
        -COALESCE((SELECT sum(amount) FROM payment_allocations WHERE source_deposit_contract_id=source AND id IS DISTINCT FROM excluded_allocation),0)
        -COALESCE((SELECT sum(requested_amount) FROM refund_requests WHERE source_deposit_contract_id=source
            AND status IN ('REQUESTED','APPROVED','COMPLETED') AND id IS DISTINCT FROM excluded_refund),0)-reserved INTO budget;
    IF requested>budget THEN RAISE EXCEPTION 'Deposit reserved for maintenance compensation' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $fn$;
CREATE TRIGGER maintenance_deposit_allocation_guard BEFORE INSERT ON payment_allocations
FOR EACH ROW EXECUTE FUNCTION bhome24_maintenance_deposit_guard();
CREATE TRIGGER maintenance_deposit_refund_guard BEFORE INSERT OR UPDATE ON refund_requests
FOR EACH ROW EXECUTE FUNCTION bhome24_maintenance_deposit_guard();

-- SePay payment modes, 2026-11-26
-- Preserve every code and financial record. Capture the last known mode-specific account for
-- legacy codes, which did not retain the bank instructions. Missing/ambiguous legacy data
-- remains unavailable for automatic collection and requires an operator review.
-- Final invoices predating SePay may only have a legacy manual QR. Freeze their
-- known source mode now; selecting a new Owner mode must not reclassify those obligations.
INSERT INTO operational_tasks(id,task_type,location_id,source_key,status,task_data)
SELECT gen_random_uuid(),'COMMAND',i.location_id,'payment-obligation:Invoice:'||i.id::text,'Frozen',
  jsonb_build_object('recordType','PaymentObligationV1','state',jsonb_build_object(
    'code','','kind','Invoice','obligationId',i.id,'locationId',i.location_id,
    'mode',COALESCE(h.value->'state'->>'paymentMode',CASE WHEN COALESCE((h.value->'state'->>'isDevelopmentDemo')::bool,false) THEN 'Test' ELSE 'Live' END)))
FROM invoices i JOIN contracts c ON c.id=i.contract_id
LEFT JOIN LATERAL (SELECT value FROM jsonb_array_elements(c.history) WITH ORDINALITY x(value,n)
  WHERE value->>'recordType'='Contract' ORDER BY n DESC LIMIT 1) h ON true
WHERE i.status=1 AND NOT EXISTS(SELECT 1 FROM operational_tasks code
  WHERE code.task_data->>'recordType'='PaymentCodeV1' AND code.task_data->'state'->>'kind'='Invoice'
    AND code.task_data->'state'->>'obligationId'=i.id::text)
ON CONFLICT(source_key) WHERE source_key IS NOT NULL DO NOTHING;
ALTER TABLE operational_tasks DISABLE TRIGGER sepay_technical_guard;
UPDATE operational_tasks t SET task_data=jsonb_set(t.task_data,ARRAY['state','accountSnapshot'],s.account,true)
FROM (
  SELECT code.id,COALESCE(
    (SELECT a FROM users u CROSS JOIN LATERAL jsonb_array_elements(COALESCE(u.business_profile->'receivingBankAccounts','[]'::jsonb)) a
      WHERE u.id=owner.id AND COALESCE((a->>'isDevelopmentDemo')::bool,false)=(code.task_data->'state'->>'mode'='Test')
      ORDER BY (a->>'version')::int DESC LIMIT 1),
    (SELECT a FROM locations l CROSS JOIN LATERAL jsonb_array_elements(COALESCE(l.operating_settings->'receivingBankAccounts','[]'::jsonb)) a
      WHERE l.id=code.location_id AND COALESCE((a->>'isDevelopmentDemo')::bool,false)=(code.task_data->'state'->>'mode'='Test')
      ORDER BY (a->>'version')::int DESC LIMIT 1)) account
  FROM operational_tasks code
  LEFT JOIN LATERAL (SELECT DISTINCT c.owner_signer_id id FROM contracts c JOIN rooms r ON r.id=c.room_id WHERE r.location_id=code.location_id) owner ON true
  WHERE code.task_data->>'recordType' IN ('PaymentCodeV1','PaymentObligationV1') AND code.task_data->'state'->'accountSnapshot' IS NULL
    AND (SELECT count(DISTINCT c.owner_signer_id) FROM contracts c JOIN rooms r ON r.id=c.room_id WHERE r.location_id=code.location_id )<=1
    AND (SELECT count(DISTINCT bank_key) FROM (
      SELECT jsonb_build_array(a->>'bankIdentifier',a->>'accountNumber')::text bank_key
      FROM users u CROSS JOIN LATERAL jsonb_array_elements(COALESCE(u.business_profile->'receivingBankAccounts','[]'::jsonb)) a
      WHERE u.id=owner.id AND COALESCE((a->>'isDevelopmentDemo')::bool,false)=(code.task_data->'state'->>'mode'='Test')
      UNION ALL
      SELECT jsonb_build_array(a->>'bankIdentifier',a->>'accountNumber')::text
      FROM locations l CROSS JOIN LATERAL jsonb_array_elements(COALESCE(l.operating_settings->'receivingBankAccounts','[]'::jsonb)) a
      WHERE l.id=code.location_id AND COALESCE((a->>'isDevelopmentDemo')::bool,false)=(code.task_data->'state'->>'mode'='Test')
    ) candidates)=1
) s WHERE t.id=s.id AND s.account IS NOT NULL;
ALTER TABLE operational_tasks ENABLE TRIGGER sepay_technical_guard;
CREATE INDEX IF NOT EXISTS ix_payment_code_obligation ON operational_tasks ((task_data->'state'->>'kind'),(task_data->'state'->>'obligationId'))
  WHERE task_data->>'recordType'='PaymentCodeV1';

CREATE OR REPLACE FUNCTION bhome24_sepay_technical_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE state jsonb; target_location uuid;
BEGIN
  IF TG_OP<>'INSERT' AND OLD.task_data->>'recordType' IN ('PaymentCodeV1','PaymentObligationV1') THEN
    RAISE EXCEPTION 'Issued payment codes are immutable and cannot be reused' USING ERRCODE='23514';
  END IF;
  IF TG_OP<>'INSERT' AND OLD.task_data->>'recordType'='SePayEventV1' THEN
    IF TG_OP='DELETE' OR NEW.task_type<>'COMMAND' OR NEW.task_data->>'recordType' IS DISTINCT FROM 'SePayEventV1' OR ROW(OLD.id,OLD.source_key,OLD.task_data->'transaction',OLD.task_data->>'mode',OLD.task_data->>'ownerId') IS DISTINCT FROM
      ROW(NEW.id,NEW.source_key,NEW.task_data->'transaction',NEW.task_data->>'mode',NEW.task_data->>'ownerId') THEN
      RAISE EXCEPTION 'Provider event identity and evidence are immutable' USING ERRCODE='23514';
    END IF;
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  IF NEW.task_data->>'recordType'='PaymentObligationV1' THEN
    state:=NEW.task_data->'state';
    SELECT location_id INTO target_location FROM invoices WHERE id=(state->>'obligationId')::uuid;
    IF NEW.task_type<>'COMMAND' OR NEW.status<>'Frozen' OR state->>'kind'<>'Invoice' OR
      COALESCE(state->>'mode','') NOT IN ('Test','Live') OR target_location IS NULL OR
      target_location IS DISTINCT FROM NEW.location_id OR target_location::text IS DISTINCT FROM state->>'locationId' OR
      NEW.source_key IS DISTINCT FROM 'payment-obligation:Invoice:'||(state->>'obligationId') THEN
      RAISE EXCEPTION 'Legacy payment obligation must remain scoped' USING ERRCODE='23514';
    END IF;
  END IF;
  IF NEW.task_data->>'recordType'='PaymentCodeV1' THEN
    state:=NEW.task_data->'state';
    PERFORM pg_advisory_xact_lock(hashtextextended('bhome-payment-ledger-v1',0));
    IF state->>'instanceCode' IS NOT NULL AND (
      state->>'instanceCode' !~ '^[A-Z0-9]{4}$' OR
      left(state->>'code',7) IS DISTINCT FROM 'BH'||(state->>'instanceCode')||CASE state->>'mode' WHEN 'Test' THEN 'T' ELSE 'L' END OR
      state->'accountSnapshot' IS NULL OR state->'accountSnapshot'='null'::jsonb OR
      COALESCE((state->'accountSnapshot'->>'isDevelopmentDemo')::bool,false) IS DISTINCT FROM (state->>'mode'='Test') OR
      NOT COALESCE((state->'accountSnapshot'->>'enabled')::bool,false)) THEN
      RAISE EXCEPTION 'Mode and receiving snapshot must match issued code' USING ERRCODE='23514';
    END IF;
    IF EXISTS(SELECT 1 FROM operational_tasks t WHERE t.task_data->>'recordType'='PaymentObligationV1'
      AND t.task_data->'state'->>'kind'=state->>'kind'
      AND t.task_data->'state'->>'obligationId'=state->>'obligationId'
      AND t.task_data->'state'->>'mode' IS DISTINCT FROM state->>'mode') THEN
      RAISE EXCEPTION 'Issued payment obligation mode cannot change' USING ERRCODE='23514';
    END IF;
    IF EXISTS(SELECT 1 FROM operational_tasks t WHERE t.task_data->>'recordType'='PaymentCodeV1'
      AND t.task_data->'state'->>'kind'=state->>'kind'
      AND t.task_data->'state'->>'obligationId'=state->>'obligationId') THEN
      RAISE EXCEPTION 'Obligation already has an immutable payment mode' USING ERRCODE='23514';
    END IF;
    IF state->>'kind'='Invoice' THEN
      SELECT location_id INTO target_location FROM invoices WHERE id=(state->>'obligationId')::uuid;
    ELSIF state->>'kind' IN ('Deposit','MainInitial') THEN
      SELECT r.location_id INTO target_location FROM contracts c JOIN rooms r ON r.id=c.room_id WHERE c.id=(state->>'obligationId')::uuid;
    ELSIF state->>'kind'='Settlement' THEN
      SELECT r.location_id INTO target_location
      FROM contracts c JOIN rooms r ON r.id=c.room_id
      WHERE EXISTS(SELECT 1 FROM jsonb_array_elements(c.history) charge
        WHERE charge->>'recordType'='SettlementReceivableV1'
          AND charge->'state'->>'id'=state->>'obligationId'
          AND charge->'state'->>'contractId'=c.id::text);
    END IF;
    IF NEW.task_type<>'COMMAND' OR NEW.status<>'Issued' OR COALESCE(state->>'code','') !~ '^BH([0-9]{8}|[A-Z0-9]{4}[TL][A-F0-9]{16})$' OR
      COALESCE(state->>'mode','') NOT IN ('Test','Live') OR NEW.source_key IS DISTINCT FROM 'payment-code:'||(state->>'code') OR
      target_location IS NULL OR target_location IS DISTINCT FROM NEW.location_id OR target_location::text IS DISTINCT FROM state->>'locationId' THEN
      RAISE EXCEPTION 'Payment code must bind one scoped obligation' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END $fn$;

CREATE OR REPLACE FUNCTION bhome24_contract_payment_mode(target uuid) RETURNS text LANGUAGE sql STABLE AS $fn$
  SELECT COALESCE(h.value->'state'->>'paymentMode',
    CASE WHEN COALESCE((h.value->'state'->>'isDevelopmentDemo')::bool,false) THEN 'Test' ELSE 'Live' END)
  FROM contracts c LEFT JOIN LATERAL (SELECT value FROM jsonb_array_elements(c.history) WITH ORDINALITY x(value,n)
    WHERE value->>'recordType'='Contract' ORDER BY n DESC LIMIT 1) h ON true WHERE c.id=target
$fn$;

-- Signing fixtures remain distinct from payment channels. A genuinely signed Test
-- contract follows exactly the same accounting rules as a genuinely signed Live contract.
CREATE OR REPLACE FUNCTION bhome24_contract_is_simulation(target uuid) RETURNS boolean LANGUAGE sql STABLE AS $fn$
  SELECT COALESCE((h.value->'state'->>'isDevelopmentDemo')::bool,false)
  FROM contracts c LEFT JOIN LATERAL (SELECT value FROM jsonb_array_elements(c.history) WITH ORDINALITY x(value,n)
    WHERE value->>'recordType'='Contract' ORDER BY n DESC LIMIT 1) h ON true WHERE c.id=target
$fn$;

-- PA1 canonical extension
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
