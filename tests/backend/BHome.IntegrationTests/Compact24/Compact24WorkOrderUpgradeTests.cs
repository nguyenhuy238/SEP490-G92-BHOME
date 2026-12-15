using BHome.Infrastructure.Persistence.Compact24;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql;

namespace BHome.IntegrationTests.Compact24;

[Trait("Category", "CompactPostgres")]
public sealed class Compact24WorkOrderUpgradeTests
{
    [CompactPostgresFact]
    public async Task TemplateMigrationHistoryDoesNotAuthorizeTheLaterAdvanceRentMigration()
    {
        await using var fixture = new UpgradeFixture();
        await fixture.CreateAsync();
        await using var db = fixture.Context();
        await db.GetService<IMigrator>().MigrateAsync("20261202000100_MainTemplateBindings");
        var before = (await db.Database.GetAppliedMigrationsAsync()).ToArray();
        Assert.Equal("RUNTIME_MIGRATION_REQUIRED", (await Compact24WorkOrderUpgrade.ApplyAsync("Development", fixture.Connection)).State);
        Assert.Equal(before, await db.Database.GetAppliedMigrationsAsync());
        Assert.Contains("20261203000100_AdvanceRentPayment", await db.Database.GetPendingMigrationsAsync());
        Assert.False(await db.IsSchemaReadyAsync());
    }

    private const string PreviousMigration = "20261126000300_SePayOwnerConnections";
    private const string TargetMigration = "20261129000100_DirectWorkOrderExecution";

    [CompactPostgresFact]
    public async Task SqlBootstrapUpgradesWithoutAdoptingHistoryAndPreservesRows()
    {
        await using var fixture = new UpgradeFixture();
        await Compact24DevelopmentDatabase.PrepareAsync("Development", fixture.Connection);
        await using var db = fixture.Context();
        await RestorePreviousGuardAsync(db);
        await VerifyUpgradeAsync(fixture, db, efHistory: false);
    }

    [CompactPostgresFact]
    public async Task ExactEfPrefixUpgradesThroughMigrationAndPreservesHistoryAndRows()
    {
        await using var fixture = new UpgradeFixture();
        await fixture.CreateAsync();
        await using var db = fixture.Context();
        await db.GetService<IMigrator>().MigrateAsync(PreviousMigration);
        await VerifyUpgradeAsync(fixture, db, efHistory: true);
    }

    [CompactPostgresFact]
    public async Task LaterKnownMigrationsArePreservedOnRepeatedUpgrade()
    {
        await using var fixture = new UpgradeFixture();
        await fixture.CreateAsync();
        await using var db = fixture.Context();
        await db.Database.MigrateAsync();
        var history = (await db.Database.GetAppliedMigrationsAsync()).ToArray();
        Assert.NotEqual(TargetMigration, history[^1]);
        var guard = await GuardAsync(db);
        for (var attempt = 0; attempt < 2; attempt++)
        {
            Assert.Equal("READY", (await Compact24WorkOrderUpgrade.ApplyAsync("Development", fixture.Connection)).State);
            Assert.Equal(history, await db.Database.GetAppliedMigrationsAsync());
            Assert.Equal(guard, await GuardAsync(db));
        }
    }

    [CompactPostgresFact]
    public async Task UnknownHistoryAndUnrelatedGuardChangesAreRefusedWithoutRepair()
    {
        await using var fixture = new UpgradeFixture();
        await Compact24DevelopmentDatabase.PrepareAsync("Development", fixture.Connection);
        await using var db = fixture.Context();
        await RestorePreviousGuardAsync(db);
        await db.Database.ExecuteSqlRawAsync("""
            CREATE SCHEMA bhome_meta;
            CREATE TABLE bhome_meta."__EFMigrationsHistory" ("MigrationId" varchar(150) PRIMARY KEY, "ProductVersion" varchar(32) NOT NULL);
            INSERT INTO bhome_meta."__EFMigrationsHistory" VALUES ('20990101000000_Unknown', '8.0.0');
            """);
        Assert.Equal("work_order_upgrade_history_requires_manual_review", (await Assert.ThrowsAsync<DevelopmentDatabaseException>(() =>
            Compact24WorkOrderUpgrade.ApplyAsync("Development", fixture.Connection))).Code);
        Assert.Equal(new[] { "20990101000000_Unknown" }, await db.Database.GetAppliedMigrationsAsync());
        Assert.True(await Compact24Schema.VerifyPreviousWorkOrderGuardAsync(db, default));
        await db.Database.ExecuteSqlRawAsync("DELETE FROM bhome_meta.\"__EFMigrationsHistory\"");
        Assert.Equal("work_order_upgrade_history_requires_manual_review", (await Assert.ThrowsAsync<DevelopmentDatabaseException>(() =>
            Compact24WorkOrderUpgrade.ApplyAsync("Development", fixture.Connection))).Code);
        await db.Database.ExecuteSqlRawAsync("DROP TABLE bhome_meta.\"__EFMigrationsHistory\"");
        await db.Database.ExecuteSqlRawAsync("""
            CREATE OR REPLACE FUNCTION bhome24_deposit_refund_valid(refund_id uuid) RETURNS boolean LANGUAGE sql STABLE AS $fn$ SELECT true $fn$;
            """);
        Assert.Equal("work_order_upgrade_source_requires_manual_review", (await Assert.ThrowsAsync<DevelopmentDatabaseException>(() =>
            Compact24WorkOrderUpgrade.ApplyAsync("Development", fixture.Connection))).Code);
        Assert.False(await db.IsSchemaReadyAsync());
        Assert.DoesNotContain("directCostLimit", await GuardAsync(db));
        Assert.Empty(await db.Database.GetAppliedMigrationsAsync());
    }

    [Theory]
    [InlineData("Staging", "Host=127.0.0.1;Database=bhome", "development_environment_required")]
    [InlineData("Production", "Host=127.0.0.1;Database=bhome", "development_environment_required")]
    [InlineData("Development", "Host=remote.invalid;Database=bhome", "dedicated_loopback_development_database_required")]
    [InlineData("Development", "Host=127.0.0.1;Database=neondb", "dedicated_loopback_development_database_required")]
    public async Task UnsafeTargetsAreRejectedBeforeConnecting(string environment, string connection, string code) =>
        Assert.Equal(code, (await Assert.ThrowsAsync<DevelopmentDatabaseException>(() => Compact24WorkOrderUpgrade.ApplyAsync(environment, connection))).Code);

    private static async Task VerifyUpgradeAsync(UpgradeFixture fixture, Compact24DbContext db, bool efHistory)
    {
        Assert.True(await Compact24Schema.VerifyPreviousWorkOrderGuardAsync(db, default));
        Assert.Equal("RUNTIME_MIGRATION_REQUIRED", (await Compact24DevelopmentDatabase.PrepareAsync("Development", fixture.Connection, checkOnly: true)).State);
        Assert.Equal("runtime_migration_requires_explicit_command", (await Assert.ThrowsAsync<DevelopmentDatabaseException>(() =>
            Compact24DevelopmentDatabase.PrepareAsync("Development", fixture.Connection))).Code);
        var before = (await db.Database.GetAppliedMigrationsAsync()).ToArray();
        var location = Guid.NewGuid();
        await db.Database.ExecuteSqlInterpolatedAsync($"INSERT INTO locations(id,name,address) VALUES({location},'Synthetic Work Order upgrade','Synthetic')");
        var oldGuard = await GuardAsync(db);
        Assert.DoesNotContain("directCostLimit", oldGuard);
        Assert.Equal(efHistory ? "UPGRADED_WITH_RUNTIME_MIGRATION_REQUIRED" : "UPGRADED",
            (await Compact24WorkOrderUpgrade.ApplyAsync("Development", fixture.Connection)).State);
        // This command owns only the historical Work Order migration. An EF
        // database at that prefix still needs the separately reviewed PA1 step.
        Assert.Equal(!efHistory, await db.IsSchemaReadyAsync());
        Assert.Equal(efHistory ? "RUNTIME_MIGRATION_REQUIRED" : "READY",
            (await Compact24DevelopmentDatabase.PrepareAsync("Development", fixture.Connection, checkOnly: true)).State);
        var after = await GuardAsync(db);
        Assert.Contains("directCostLimit", after);
        Assert.NotEqual(oldGuard, after);
        Assert.Equal("Synthetic Work Order upgrade", await db.Database.SqlQuery<string>($"SELECT name AS \"Value\" FROM locations WHERE id={location}").SingleAsync());
        var expected = efHistory ? before.Append(TargetMigration).ToArray() : Array.Empty<string>();
        Assert.Equal(expected, await db.Database.GetAppliedMigrationsAsync());
        Assert.Equal(efHistory, await db.Database.SqlQuery<bool>($"""
            SELECT to_regclass('bhome_meta."__EFMigrationsHistory"') IS NOT NULL AS "Value"
            """).SingleAsync());
        Assert.Equal(efHistory ? "RUNTIME_MIGRATION_REQUIRED" : "READY",
            (await Compact24WorkOrderUpgrade.ApplyAsync("Development", fixture.Connection)).State);
        Assert.Equal(after, await GuardAsync(db));
        Assert.Equal(expected, await db.Database.GetAppliedMigrationsAsync());
        if (efHistory)
        {
            await db.Database.MigrateAsync();
            Assert.True(await db.IsSchemaReadyAsync());
            Assert.Equal(expected.Concat(new[] { "20261201000100_ContractTemplateManagement", "20261202000100_MainTemplateBindings", "20261203000100_AdvanceRentPayment", "20261204000100_DynamicHoldingDates", "20261209000100_AdvanceRentAnniversaryPeriods" }), await db.Database.GetAppliedMigrationsAsync());
            Assert.Equal("READY", (await Compact24DevelopmentDatabase.PrepareAsync("Development", fixture.Connection, checkOnly: true)).State);
        }
    }

    private static Task<string> GuardAsync(Compact24DbContext db) => db.Database.SqlQuery<string>($"""
        SELECT prosrc AS "Value" FROM pg_proc WHERE oid='public.bhome24_work_order_guard()'::regprocedure
        """).SingleAsync();

    private static async Task RestorePreviousGuardAsync(Compact24DbContext db)
    {
        await using var stream = typeof(Compact24Schema).Assembly.GetManifestResourceStream("BHome.Compact24.ProactiveMaintenance.sql")!;
        using var reader = new StreamReader(stream);
        var script = await reader.ReadToEndAsync();
        // Restore only the old function; the SQL bootstrap already has the source constraint.
        await db.Database.ExecuteSqlRawAsync(script[script.IndexOf("CREATE OR REPLACE FUNCTION bhome24_work_order_guard", StringComparison.Ordinal)..]);
    }

    private sealed class UpgradeFixture : IAsyncDisposable
    {
        private readonly NpgsqlConnectionStringBuilder admin = new(Environment.GetEnvironmentVariable("BHOME_COMPACT24_TEST_ADMIN"));
        private readonly string name = "bhome_compact24_dev_" + Guid.NewGuid().ToString("N");
        public string Connection => new NpgsqlConnectionStringBuilder(admin.ConnectionString) { Database = name, Pooling = false }.ConnectionString;
        public Compact24DbContext Context() => new(new DbContextOptionsBuilder<Compact24DbContext>().UseNpgsql(Connection).Options);

        public UpgradeFixture()
        {
            if (admin.Host is not ("localhost" or "127.0.0.1" or "::1") || admin.Database != "postgres")
                throw new InvalidOperationException("Disposable loopback test admin required.");
        }

        public Task CreateAsync() => ExecuteAdminAsync($"CREATE DATABASE \"{name}\"");
        public async ValueTask DisposeAsync() => await ExecuteAdminAsync($"DROP DATABASE IF EXISTS \"{name}\" WITH (FORCE)");
        private async Task ExecuteAdminAsync(string sql)
        {
            await using var connection = new NpgsqlConnection(admin.ConnectionString);
            await connection.OpenAsync();
            await using var command = new NpgsqlCommand(sql, connection);
            await command.ExecuteNonQueryAsync();
        }
    }
}
