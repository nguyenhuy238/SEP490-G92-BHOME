using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql;

namespace BHome.Infrastructure.Persistence.Compact24;

public static class Compact24WorkOrderUpgrade
{
    private const string PreviousMigration = "20261126000300_SePayOwnerConnections";
    private const string TargetMigration = "20261129000100_DirectWorkOrderExecution";

    // Explicit local Development operation only. Never called by API startup.
    public static async Task<DevelopmentDatabaseResult> ApplyAsync(string? environment, string connectionString,
        CancellationToken token = default)
    {
        var settings = Compact24DevelopmentDatabase.ValidateTarget(environment, connectionString);
        try
        {
            // Serialize against normal Development preparation and competing upgrade calls.
            var adminSettings = new NpgsqlConnectionStringBuilder(settings.ConnectionString) { Database = "postgres" };
            await using var admin = new NpgsqlConnection(adminSettings.ConnectionString);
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
            var historyExists = await db.Database.SqlQuery<bool>($"""
                SELECT to_regclass('bhome_meta."__EFMigrationsHistory"') IS NOT NULL AS "Value"
                """).SingleAsync(token);
            var migrations = db.Database.GetMigrations().ToArray();
            var targetIndex = Array.IndexOf(migrations, TargetMigration);
            if (targetIndex < 1 || migrations[targetIndex - 1] != PreviousMigration)
                throw new DevelopmentDatabaseException("work_order_upgrade_migration_sequence_requires_manual_review");
            // This explicit upgrade stops at its own migration even when later
            // features have added migrations to the same assembly.
            var known = migrations[..(targetIndex + 1)];
            var applied = (await db.Database.GetAppliedMigrationsAsync(token)).ToArray();
            var bootstrap = !historyExists && applied.Length == 0;
            var targetHistory = known;
            var prefix = historyExists && applied.SequenceEqual(known.Take(targetIndex), StringComparer.Ordinal);
            var workOrderApplied = historyExists && applied.SequenceEqual(targetHistory, StringComparer.Ordinal);
            var complete = historyExists && applied.Length > known.Length &&
                applied.SequenceEqual(migrations.Take(applied.Length), StringComparer.Ordinal);
            if (!bootstrap && !prefix && !workOrderApplied && !complete)
                throw new DevelopmentDatabaseException("work_order_upgrade_history_requires_manual_review");

            if (await db.IsSchemaReadyAsync(token))
            {
                if (prefix) throw new DevelopmentDatabaseException("work_order_upgrade_history_requires_manual_review");
                return new("READY");
            }
            // A prior explicit Work Order upgrade does not authorize applying
            // subsequently added financial migrations. Report their absence.
            if (await Compact24Schema.VerifyWorkOrderUpgradeTargetAsync(db, token))
            {
                if (!bootstrap && !workOrderApplied && !complete)
                    throw new DevelopmentDatabaseException("work_order_upgrade_history_requires_manual_review");
                return new("RUNTIME_MIGRATION_REQUIRED");
            }
            if (complete || workOrderApplied || !await Compact24Schema.VerifyPreviousWorkOrderGuardAsync(db, token))
                throw new DevelopmentDatabaseException("work_order_upgrade_source_requires_manual_review");

            if (bootstrap)
            {
                // A SQL-bootstrapped database has no EF history; do not invent a baseline.
                await using var stream = typeof(Compact24Schema).Assembly.GetManifestResourceStream("BHome.Compact24.DirectWorkOrderExecution.sql")!;
                using var reader = new StreamReader(stream);
                await db.Database.ExecuteSqlRawAsync(await reader.ReadToEndAsync(token), token);
            }
            else
            {
                // Apply only the exact next migration, retaining the genuine EF history.
                await db.GetService<IMigrator>().MigrateAsync(TargetMigration, token);
            }
            if (!await Compact24Schema.VerifyWorkOrderUpgradeTargetAsync(db, token) ||
                !(await db.Database.GetAppliedMigrationsAsync(token)).SequenceEqual(bootstrap ? applied : targetHistory, StringComparer.Ordinal))
                throw new DevelopmentDatabaseException("work_order_upgrade_verification_failed");
            await tx.CommitAsync(token);
            if (!await Compact24Schema.VerifyWorkOrderUpgradeTargetAsync(db, token))
                throw new DevelopmentDatabaseException("work_order_upgrade_post_commit_verification_failed");
            return new(await db.IsSchemaReadyAsync(token) ? "UPGRADED" : "UPGRADED_WITH_RUNTIME_MIGRATION_REQUIRED");
        }
        catch (PostgresException error) { throw new DevelopmentDatabaseException("work_order_upgrade_rejected_" + error.SqlState); }
        catch (NpgsqlException) { throw new DevelopmentDatabaseException("postgres_unavailable_or_invalid_credentials"); }
    }
}
