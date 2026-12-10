using BHome.Infrastructure.Persistence.Compact24;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql;

namespace BHome.IntegrationTests.Compact24;

public sealed class AdvanceRentMigrationTests
{
    [CompactPostgresFact]
    public async Task UpgradeAddsOnlyRentLedgerTablesAndPreservesExistingBusinessRows()
    {
        var admin = new NpgsqlConnectionStringBuilder(Environment.GetEnvironmentVariable("BHOME_COMPACT24_TEST_ADMIN"));
        if (admin.Host is not ("localhost" or "127.0.0.1" or "::1") || admin.Database != "postgres")
            throw new InvalidOperationException("Disposable loopback admin required");
        var name = "bhome_compact24_" + Guid.NewGuid().ToString("N");
        await using var connection = new NpgsqlConnection(admin.ConnectionString);
        await connection.OpenAsync();
        await using (var create = new NpgsqlCommand($"CREATE DATABASE \"{name}\"", connection)) await create.ExecuteNonQueryAsync();
        try
        {
            var target = new NpgsqlConnectionStringBuilder(admin.ConnectionString) { Database = name };
            await using var db = new Compact24DbContext(new DbContextOptionsBuilder<Compact24DbContext>().UseNpgsql(target.ConnectionString).Options);
            await db.GetService<IMigrator>().MigrateAsync("20261129000100_DirectWorkOrderExecution");
            var location = Guid.NewGuid();
            await db.Database.ExecuteSqlInterpolatedAsync($"INSERT INTO locations(id,name,address) VALUES({location},'SYNTHETIC PA1 RETAINED','SYNTHETIC')");
            var before = await db.Database.SqlQuery<string>($"SELECT to_jsonb(l)::text AS \"Value\" FROM locations l WHERE id={location}").SingleAsync();
            var originalTables = await db.Database.SqlQuery<string>($"SELECT tablename AS \"Value\" FROM pg_tables WHERE schemaname='public' ORDER BY tablename").ToArrayAsync();
            Assert.Equal(24, originalTables.Length);
            Assert.False(await db.IsSchemaReadyAsync());
            await db.Database.MigrateAsync();
            Assert.True(await db.IsSchemaReadyAsync());
            Assert.Equal("20261209000100_AdvanceRentAnniversaryPeriods", (await db.Database.GetAppliedMigrationsAsync()).Last());
            Assert.Equal(before, await db.Database.SqlQuery<string>($"SELECT to_jsonb(l)::text AS \"Value\" FROM locations l WHERE id={location}").SingleAsync());
            var tables = await db.Database.SqlQuery<string>($"SELECT tablename AS \"Value\" FROM pg_tables WHERE schemaname='public' ORDER BY tablename").ToArrayAsync();
            Assert.Equal(AdvanceRentSchemaTables.Names.Order(StringComparer.Ordinal), tables.Except(originalTables).Order(StringComparer.Ordinal));
            Assert.Equal(28, tables.Length);
            Assert.All(originalTables, table => Assert.Contains(table, tables));
            Assert.Equal(0, await db.Database.SqlQuery<int>($"SELECT count(*)::integer AS \"Value\" FROM advance_rent_batches").SingleAsync());
            await db.Database.MigrateAsync();
            Assert.True(await db.IsSchemaReadyAsync());
            Assert.Empty(await db.Database.GetPendingMigrationsAsync());
            // Financial history cannot be removed by an unsupported downgrade.
            var error = Assert.Throws<NotSupportedException>(() => db.GetService<IMigrator>().GenerateScript(
                "20261203000100_AdvanceRentPayment", "20261129000100_DirectWorkOrderExecution"));
            Assert.Contains("retained", error.Message);
        }
        finally
        {
            await using var drop = new NpgsqlCommand($"DROP DATABASE \"{name}\" WITH (FORCE)", connection);
            await drop.ExecuteNonQueryAsync();
        }
    }
}
