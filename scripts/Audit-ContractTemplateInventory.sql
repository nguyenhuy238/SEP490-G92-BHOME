-- Run ONLY against an explicitly authorized target with a read-only DB role.
-- Export this result plus authorized private objects; never export render_state/PII.
BEGIN READ ONLY;
SELECT v.id AS version_id,t.owner_id,t.contract_type,v.status,v.sha256,v.file_size,
       v.storage_key AS normalized_object_key,
       CASE WHEN v.history->0->>'originalHash' IS NOT NULL THEN v.storage_key||'.original' ELSE v.storage_key END AS original_object_key,
       COALESCE(v.history->0->>'originalHash',v.sha256) AS original_sha256,
       COALESCE((v.history->0->>'originalSize')::bigint,v.file_size) AS original_size,
       (SELECT count(*) FROM bhome_templates.assignments a WHERE a.template_version_id=v.id) AS assignment_count,
       (SELECT count(*) FROM bhome_templates.main_bindings b
         WHERE COALESCE(b.binding->>'TemplateVersionId',b.binding->>'templateVersionId')=v.id::text) AS binding_count
FROM bhome_templates.versions v JOIN bhome_templates.templates t ON t.id=v.template_id
WHERE v.status IN ('Confirmed','Archived') ORDER BY t.owner_id,t.contract_type,v.created_at,v.id;
ROLLBACK;
