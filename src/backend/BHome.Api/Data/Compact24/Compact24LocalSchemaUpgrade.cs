using BHome.Infrastructure.Persistence.Compact24.Migrations;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.EntityFrameworkCore.Migrations.Operations;
using Npgsql;

namespace BHome.Infrastructure.Persistence.Compact24;

// Explicit Development operator action only; never invoked by startup or release.
public static class Compact24LocalSchemaUpgrade
{
    private const string Source = "20261129000100_DirectWorkOrderExecution";
    private const string Templates = "20261202000100_MainTemplateBindings";
    private const string Target = "20261209000100_AdvanceRentAnniversaryPeriods";

    public static async Task<DevelopmentDatabaseResult> ApplyAsync(string? environment, string connectionString,
        CancellationToken token = default)
    {
        var settings = Compact24DevelopmentDatabase.ValidateTarget(environment, connectionString);
        await using var admin = new NpgsqlConnection(new NpgsqlConnectionStringBuilder(settings.ConnectionString)
        { Database = "postgres" }.ConnectionString);
        await admin.OpenAsync(token);
        await using (var gate = new NpgsqlCommand("SELECT pg_advisory_lock(hashtextextended(@key,0))", admin))
        {
            gate.Parameters.AddWithValue("key", "bhome-compact24-development:" + settings.Database);
            await gate.ExecuteNonQueryAsync(token);
        }
        await using var db = new Compact24DbContext(new DbContextOptionsBuilder<Compact24DbContext>()
            .UseNpgsql(settings.ConnectionString).Options);
        await db.Database.OpenConnectionAsync(token);
        await using var tx = await db.Database.BeginTransactionAsync(token);
        var known = db.Database.GetMigrations().ToArray();
        var sourceIndex = Array.IndexOf(known, Source);
        var templateIndex = Array.IndexOf(known, Templates);
        if (sourceIndex < 0 || templateIndex != sourceIndex + 2 || !known.Skip(sourceIndex + 1).SequenceEqual(new[]
            { "20261201000100_ContractTemplateManagement", Templates, "20261203000100_AdvanceRentPayment",
              "20261204000100_DynamicHoldingDates", Target }))
            throw new DevelopmentDatabaseException("local_upgrade_migration_sequence_requires_manual_review");
        var historyExists = await ScalarAsync(db, "SELECT to_regclass('bhome_meta.\"__EFMigrationsHistory\"') IS NOT NULL AS \"Value\"", token);
        var history = (await db.Database.GetAppliedMigrationsAsync(token)).ToArray();
        var bootstrap = !historyExists && history.Length == 0;
        var sourceEf = historyExists && history.SequenceEqual(known.Take(sourceIndex + 1));
        var templateEf = historyExists && history.SequenceEqual(known.Take(templateIndex + 1));
        var currentEf = historyExists && history.SequenceEqual(known);
        if (!bootstrap && !sourceEf && !templateEf && !currentEf)
            throw new DevelopmentDatabaseException("local_upgrade_history_requires_manual_review");

        var templatesAbsent = await ScalarAsync(db, "SELECT to_regnamespace('bhome_templates') IS NULL AS \"Value\"", token);
        var templatesReady = !templatesAbsent && await TemplatesReadyAsync(db, token);
        var runtimeReady = await db.IsSchemaReadyAsync(token);
        if (runtimeReady && templatesReady && (bootstrap || currentEf)) return new("READY");
        if (currentEf || runtimeReady || !await Compact24Schema.VerifyPreAdvanceRentAsync(db, token) ||
            (templateEf ? !templatesReady : !templatesAbsent) ||
            !await ScalarAsync(db, "SELECT to_regprocedure('public.bhome_dynamic_holding_date_exception(text,smallint,date,date,timestamptz,jsonb)') IS NULL AS \"Value\"", token))
            throw new DevelopmentDatabaseException("local_upgrade_source_requires_manual_review");

        if (bootstrap)
        {
            // Reuse the actual published migrations; do not fabricate EF history for SQL bootstrap.
            Migration[] steps = [new ContractTemplateManagementMigration(), new MainTemplateBindingsMigration(),
                new AdvanceRentPaymentMigration(), new DynamicHoldingDatesMigration(), new AdvanceRentAnniversaryPeriodsMigration()];
            foreach (var step in steps)
                foreach (var operation in step.UpOperations)
                {
                    if (operation is not SqlOperation sql || sql.SuppressTransaction)
                        throw new DevelopmentDatabaseException("local_upgrade_nontransactional_operation");
                    // Execute literal migration SQL (including JSON braces) without EF raw-SQL formatting.
                    await using var command = db.CreateSqlCommand(sql.Sql);
                    await command.ExecuteNonQueryAsync(token);
                }
        }
        else await db.GetService<IMigrator>().MigrateAsync(Target, token);

        if (!await db.IsSchemaReadyAsync(token) || !await TemplatesReadyAsync(db, token) ||
            !(await db.Database.GetAppliedMigrationsAsync(token)).SequenceEqual(bootstrap ? history : known))
            throw new DevelopmentDatabaseException("local_upgrade_verification_failed");
        await tx.CommitAsync(token);
        if (!await db.IsSchemaReadyAsync(token) || !await TemplatesReadyAsync(db, token))
            throw new DevelopmentDatabaseException("local_upgrade_post_commit_verification_failed");
        return new("UPGRADED");
    }

    private static Task<bool> ScalarAsync(Compact24DbContext db, string sql, CancellationToken token) =>
        db.Database.SqlQueryRaw<bool>(sql).SingleAsync(token);

    // Mirrors the Staging preflight's required columns and enabled triggers;
    // keep the release artifact and Docker build inputs unchanged.
    private static Task<bool> TemplatesReadyAsync(Compact24DbContext db, CancellationToken token) => ScalarAsync(db, """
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
          WHERE NOT EXISTS (SELECT 1 FROM information_schema.columns c WHERE c.table_schema='bhome_templates'
            AND c.table_name=e.table_name AND c.column_name=required.column_name)
        ) AND NOT EXISTS (
          SELECT 1 FROM expected_triggers e WHERE NOT EXISTS (
            SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
            JOIN pg_proc p ON p.oid=t.tgfoid JOIN pg_namespace pn ON pn.oid=p.pronamespace
            WHERE n.nspname='bhome_templates' AND c.relname=e.table_name AND t.tgname=e.trigger_name
            AND NOT t.tgisinternal AND t.tgenabled='O' AND pn.nspname=n.nspname AND p.proname=e.function_name)
        ) AS "Value"
        """, token);
}
