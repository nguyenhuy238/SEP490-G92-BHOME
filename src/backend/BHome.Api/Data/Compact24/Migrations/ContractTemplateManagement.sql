-- Isolated extension schema: do not alter the reviewed 24 public tables or legacy documents.
CREATE SCHEMA bhome_templates;
CREATE TABLE bhome_templates.templates (
 id uuid PRIMARY KEY, owner_id uuid NOT NULL REFERENCES public.users(id), name varchar(150) NOT NULL,
 contract_type varchar(10) NOT NULL CHECK (contract_type IN ('Main','Holding')),
 status varchar(12) NOT NULL DEFAULT 'Active' CHECK(status IN ('Active','Archived')),
 created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL,
 UNIQUE(id, owner_id, contract_type)
);
CREATE TABLE bhome_templates.versions (
 id uuid PRIMARY KEY, template_id uuid NOT NULL REFERENCES bhome_templates.templates(id),
 version_number integer NOT NULL CHECK(version_number>0), original_filename varchar(150) NOT NULL,
 storage_key text NOT NULL UNIQUE, file_size bigint NOT NULL CHECK(file_size BETWEEN 1 AND 5242880),
 sha256 varchar(64) NOT NULL CHECK(sha256 ~ '^[A-F0-9]{64}$'), validation jsonb NOT NULL,
 status varchar(12) NOT NULL CHECK(status IN ('Draft','Validated','Confirmed','Archived')),
 preview_key text NOT NULL UNIQUE, preview_hash varchar(64), preview_size bigint,
 preview_viewed_by uuid REFERENCES public.users(id), preview_viewed_at timestamptz,
 created_at timestamptz NOT NULL, confirmed_at timestamptz, confirmed_by uuid REFERENCES public.users(id),
 history jsonb NOT NULL DEFAULT '[]'::jsonb, UNIQUE(template_id,version_number),
 CHECK(status NOT IN ('Confirmed','Archived') OR (confirmed_at IS NOT NULL AND confirmed_by IS NOT NULL
   AND preview_hash IS NOT NULL AND preview_viewed_by=confirmed_by AND preview_viewed_at IS NOT NULL))
);
CREATE INDEX ix_template_versions_draft_cleanup ON bhome_templates.versions(created_at) WHERE status='Draft';
CREATE TABLE bhome_templates.assignments (
 location_id uuid NOT NULL REFERENCES public.locations(id), contract_type varchar(10) NOT NULL CHECK(contract_type IN ('Main','Holding')),
 template_version_id uuid NOT NULL REFERENCES bhome_templates.versions(id), owner_id uuid NOT NULL REFERENCES public.users(id),
 revision integer NOT NULL CHECK(revision>0), updated_at timestamptz NOT NULL, updated_by uuid NOT NULL REFERENCES public.users(id),
 PRIMARY KEY(location_id,contract_type)
);
CREATE FUNCTION bhome_templates.protect_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Template version history must be retained'; END IF;
 IF (NEW.id,NEW.template_id,NEW.version_number,NEW.storage_key,NEW.file_size,NEW.sha256,NEW.original_filename,NEW.validation,NEW.preview_key,NEW.created_at)
 IS DISTINCT FROM (OLD.id,OLD.template_id,OLD.version_number,OLD.storage_key,OLD.file_size,OLD.sha256,OLD.original_filename,OLD.validation,OLD.preview_key,OLD.created_at)
 THEN RAISE EXCEPTION 'Template content is immutable'; END IF;
 IF OLD.status IN ('Confirmed','Archived') AND
 (NEW.preview_hash,NEW.preview_size,NEW.confirmed_at,NEW.confirmed_by,NEW.preview_viewed_by,NEW.preview_viewed_at)
 IS DISTINCT FROM (OLD.preview_hash,OLD.preview_size,OLD.confirmed_at,OLD.confirmed_by,OLD.preview_viewed_by,OLD.preview_viewed_at)
 THEN RAISE EXCEPTION 'Confirmed preview is immutable'; END IF;
 IF NEW.status<>OLD.status AND NOT ((OLD.status='Draft' AND NEW.status='Validated') OR
 (OLD.status='Validated' AND NEW.status='Confirmed') OR (OLD.status='Confirmed' AND NEW.status='Archived'))
 THEN RAISE EXCEPTION 'Invalid template version transition'; END IF;
 IF NEW.status='Archived' AND EXISTS(SELECT 1 FROM bhome_templates.assignments WHERE template_version_id=OLD.id)
 THEN RAISE EXCEPTION 'Assigned template cannot be archived'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER template_version_immutable BEFORE UPDATE OR DELETE ON bhome_templates.versions FOR EACH ROW EXECUTE FUNCTION bhome_templates.protect_version();
CREATE FUNCTION bhome_templates.protect_assignment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 -- Locks serialize assignment vs archive. Current Compact24 is single-Owner; do not invent tenant boundaries.
 IF NOT EXISTS(SELECT 1 FROM public.users WHERE id=NEW.owner_id AND 'Owner'=ANY(roles)) OR
    NOT EXISTS(SELECT 1 FROM public.locations WHERE id=NEW.location_id AND is_active) THEN
   RAISE EXCEPTION 'Invalid Owner/Location'; END IF;
 PERFORM 1 FROM bhome_templates.versions v JOIN bhome_templates.templates t ON t.id=v.template_id
 WHERE v.id=NEW.template_version_id AND v.status='Confirmed' AND t.owner_id=NEW.owner_id AND t.contract_type=NEW.contract_type FOR UPDATE OF v;
 IF NOT FOUND THEN RAISE EXCEPTION 'Assignment requires a confirmed matching template'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER template_assignment_guard BEFORE INSERT OR UPDATE ON bhome_templates.assignments FOR EACH ROW EXECUTE FUNCTION bhome_templates.protect_assignment();
