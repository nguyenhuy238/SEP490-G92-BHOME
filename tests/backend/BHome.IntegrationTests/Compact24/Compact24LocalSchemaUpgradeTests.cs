using BHome.Infrastructure.Persistence.Compact24;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql;

namespace BHome.IntegrationTests.Compact24;

[Trait("Category", "CompactPostgres")]
public sealed class Compact24LocalSchemaUpgradeTests
{
    private const string Source = "20261129000100_DirectWorkOrderExecution";

    [CompactPostgresFact]
    public async Task SqlBootstrapUpgradeRetainsRowsAndDoesNotInventHistory()
    {
        await using var fixture = new UpgradeFixture();
        await fixture.CreateAsync();
        await using var db = fixture.Context();
        await using var stream = typeof(Compact24Schema).Assembly.GetManifestResourceStream("BHome.Compact24.Schema.sql")!;
        using var reader = new StreamReader(stream);
        var canonical = await reader.ReadToEndAsync();
        var old = canonical[..canonical.IndexOf("-- PA1 canonical extension", StringComparison.Ordinal)];
        // Canonical pre-PA1 already ends its original transaction.
        await db.Database.OpenConnectionAsync();
        await using (var command = new NpgsqlCommand(old, (NpgsqlConnection)db.Database.GetDbConnection()))
            await command.ExecuteNonQueryAsync();
        await VerifyUpgradeAsync(fixture, db, false);
    }

    [CompactPostgresFact]
    public async Task KnownEfPrefixRetainsHistoryAndRows()
    {
        await using var fixture = new UpgradeFixture();
        await fixture.CreateAsync();
        await using var db = fixture.Context();
        await db.GetService<IMigrator>().MigrateAsync(Source);
        await VerifyUpgradeAsync(fixture, db, true);
    }

    [CompactPostgresFact]
    public async Task PartialTemplateSchemaIsRefusedWithoutChangingPublicSchema()
    {
        await using var fixture = new UpgradeFixture();
        await fixture.CreateAsync();
        await using var db = fixture.Context();
        await db.GetService<IMigrator>().MigrateAsync(Source);
        await db.Database.ExecuteSqlRawAsync("CREATE SCHEMA bhome_templates");
        var before = (await db.Database.GetAppliedMigrationsAsync()).ToArray();
        Assert.Equal("local_upgrade_source_requires_manual_review", (await Assert.ThrowsAsync<DevelopmentDatabaseException>(() =>
            Compact24LocalSchemaUpgrade.ApplyAsync("Development", fixture.Connection))).Code);
        Assert.Equal(before, await db.Database.GetAppliedMigrationsAsync());
        Assert.False(await db.IsSchemaReadyAsync());
        Assert.Equal(24, await db.Database.SqlQueryRaw<int>("SELECT count(*)::int AS \"Value\" FROM pg_tables WHERE schemaname='public'").SingleAsync());
    }

    [CompactPostgresFact]
    public async Task UnexpectedHistoryIsRefusedBeforeAnyUpgrade()
    {
        await using var fixture = new UpgradeFixture();
        await fixture.CreateAsync();
        await using var db = fixture.Context();
        await db.GetService<IMigrator>().MigrateAsync(Source);
        await db.Database.ExecuteSqlRawAsync("INSERT INTO bhome_meta.\"__EFMigrationsHistory\" VALUES ('20990101000000_Unknown','8.0.0')");
        Assert.Equal("local_upgrade_history_requires_manual_review", (await Assert.ThrowsAsync<DevelopmentDatabaseException>(() =>
            Compact24LocalSchemaUpgrade.ApplyAsync("Development", fixture.Connection))).Code);
        Assert.Contains("20990101000000_Unknown", await db.Database.GetAppliedMigrationsAsync());
        Assert.False(await db.Database.SqlQueryRaw<bool>("SELECT to_regnamespace('bhome_templates') IS NOT NULL AS \"Value\"").SingleAsync());
    }

    [CompactPostgresFact]
    public async Task LaterSqlFailureRollsBackEarlierTemplateChanges()
    {
        await using var fixture = new UpgradeFixture();
        await fixture.CreateAsync();
        await using var db = fixture.Context();
        await db.GetService<IMigrator>().MigrateAsync(Source);
        // Convert the verified EF baseline to a synthetic SQL-bootstrap fixture.
        await db.Database.ExecuteSqlRawAsync("DROP SCHEMA bhome_meta CASCADE; CREATE TYPE advance_rent_batches AS ENUM ('collision')");
        Assert.True(await Compact24Schema.VerifyPreAdvanceRentAsync(db, default));
        await Assert.ThrowsAsync<PostgresException>(() => Compact24LocalSchemaUpgrade.ApplyAsync("Development", fixture.Connection));
        Assert.False(await db.Database.SqlQueryRaw<bool>("SELECT to_regnamespace('bhome_templates') IS NOT NULL AS \"Value\"").SingleAsync());
        Assert.Equal(24, await db.Database.SqlQueryRaw<int>("SELECT count(*)::int AS \"Value\" FROM pg_tables WHERE schemaname='public'").SingleAsync());
        Assert.Empty(await db.Database.GetAppliedMigrationsAsync());
    }

    [Theory]
    [InlineData("Staging", "Host=127.0.0.1;Database=bhome")]
    [InlineData("Production", "Host=127.0.0.1;Database=bhome")]
    [InlineData("Development", "Host=remote.invalid;Database=bhome")]
    [InlineData("Development", "Host=127.0.0.1;Database=neondb")]
    public async Task UnsafeTargetsAreRefusedBeforeConnecting(string environment, string connection) =>
        await Assert.ThrowsAsync<DevelopmentDatabaseException>(() => Compact24LocalSchemaUpgrade.ApplyAsync(environment, connection));

    private static async Task VerifyUpgradeAsync(UpgradeFixture fixture, Compact24DbContext db, bool efHistory)
    {
        var id = Guid.NewGuid();
        await db.Database.ExecuteSqlInterpolatedAsync($"INSERT INTO locations(id,name,address) VALUES({id},'Synthetic local upgrade','Synthetic')");
        Assert.False(await db.IsSchemaReadyAsync());
        Assert.Equal("UPGRADED", (await Compact24LocalSchemaUpgrade.ApplyAsync("Development", fixture.Connection)).State);
        Assert.True(await db.IsSchemaReadyAsync());
        Assert.Equal("Synthetic local upgrade", await db.Database.SqlQuery<string>($"SELECT name AS \"Value\" FROM locations WHERE id={id}").SingleAsync());
        Assert.Equal(28, await db.Database.SqlQueryRaw<int>("SELECT count(*)::int AS \"Value\" FROM pg_tables WHERE schemaname='public'").SingleAsync());
        Assert.Equal(4, await db.Database.SqlQueryRaw<int>("SELECT count(*)::int AS \"Value\" FROM pg_tables WHERE schemaname='bhome_templates'").SingleAsync());
        var history = (await db.Database.GetAppliedMigrationsAsync()).ToArray();
        Assert.Equal(efHistory ? db.Database.GetMigrations().ToArray() : Array.Empty<string>(), history);
        Assert.Equal("READY", (await Compact24LocalSchemaUpgrade.ApplyAsync("Development", fixture.Connection)).State);
        Assert.Equal(history, await db.Database.GetAppliedMigrationsAsync());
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

        public Task CreateAsync() => ExecuteAsync($"CREATE DATABASE \"{name}\"");
        public async ValueTask DisposeAsync() => await ExecuteAsync($"DROP DATABASE IF EXISTS \"{name}\" WITH (FORCE)");
        private async Task ExecuteAsync(string sql)
        {
            await using var connection = new NpgsqlConnection(admin.ConnectionString);
            await connection.OpenAsync();
            await using var command = new NpgsqlCommand(sql, connection);
            await command.ExecuteNonQueryAsync();
        }
    }
}
