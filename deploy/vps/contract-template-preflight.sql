-- Read-only release check for 20261201000100_ContractTemplateManagement and
-- 20261202000100_MainTemplateBindings. Never apply DDL from application CD.
WITH expected(table_name, columns) AS (VALUES
 ('templates', ARRAY['id','owner_id','name','contract_type','status','created_at','updated_at']),
 ('versions', ARRAY['id','template_id','version_number','original_filename','storage_key','file_size','sha256','validation','status','preview_key','preview_hash','preview_size','preview_viewed_by','preview_viewed_at','created_at','confirmed_at','confirmed_by','history']),
 ('assignments', ARRAY['location_id','contract_type','template_version_id','owner_id','revision','updated_at','updated_by']),
 ('main_bindings', ARRAY['contract_id','owner_id','binding','render_state','recorded_by','recorded_at'])
), expected_triggers(table_name, trigger_name, function_name) AS (VALUES
 ('versions','template_version_immutable','protect_version'),
 ('assignments','template_assignment_guard','protect_assignment'),
 ('main_bindings','guard_main_binding','guard_main_binding')
)
SELECT NOT EXISTS (
 SELECT 1 FROM expected e CROSS JOIN LATERAL unnest(e.columns) AS required(column_name)
 WHERE NOT EXISTS (
  SELECT 1 FROM information_schema.columns c
  WHERE c.table_schema='bhome_templates' AND c.table_name=e.table_name AND c.column_name=required.column_name
 )
) AND NOT EXISTS (
 SELECT 1 FROM expected_triggers e WHERE NOT EXISTS (
  SELECT 1 FROM pg_trigger t
  JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
  JOIN pg_proc p ON p.oid=t.tgfoid JOIN pg_namespace pn ON pn.oid=p.pronamespace
  WHERE n.nspname='bhome_templates' AND c.relname=e.table_name AND t.tgname=e.trigger_name
   AND NOT t.tgisinternal AND t.tgenabled='O' AND pn.nspname=n.nspname AND p.proname=e.function_name
 )
) AS ready;
