using BHome.Infrastructure.Persistence.Compact24;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql;

namespace BHome.IntegrationTests.Compact24;

public sealed class SharedMainInitialPaymentMigrationTests
{
    [CompactPostgresFact]
    public async Task SqlBootstrapUsesCurrentInitialPaymentGuardWithoutAdoptingEfHistory()
    {
        var fixture = new Compact24Fixture();
        await fixture.InitializeAsync();
        try
        {
            await using var db = new Compact24DbContext(new DbContextOptionsBuilder<Compact24DbContext>().UseNpgsql(fixture.Connection).Options);
            Assert.Empty(await db.Database.GetAppliedMigrationsAsync());
            Assert.True(await db.IsSchemaReadyAsync());
            async Task<string> Guard() => await db.Database.SqlQuery<string>($"SELECT prosrc AS \"Value\" FROM pg_proc WHERE oid='public.bhome24_initial_payment_guard()'::regprocedure").SingleAsync();
            var before = await Guard();
            Assert.Contains("advance_due", before);
            // The historical one-period upgrade is intentionally retained for
            // old databases. Reapplying it after PA1 must be detected as stale;
            // it must never be mistaken for the current financial guard.
            await using var stream = typeof(Compact24DbContext).Assembly.GetManifestResourceStream("BHome.Compact24.MainInitialPaymentNoFees.sql")!;
            using var reader = new StreamReader(stream);
            await db.Database.ExecuteSqlRawAsync(await reader.ReadToEndAsync());
            Assert.NotEqual(before.Replace("\r\n", "\n", StringComparison.Ordinal), (await Guard()).Replace("\r\n", "\n", StringComparison.Ordinal));
            Assert.False(await db.IsSchemaReadyAsync());
            Assert.Empty(await db.Database.GetAppliedMigrationsAsync());
            await db.Database.ExecuteSqlRawAsync("""
                CREATE OR REPLACE FUNCTION bhome24_initial_payment_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
                BEGIN RETURN NEW; END $fn$;
                """);
            Assert.False(await db.IsSchemaReadyAsync());
        }
        finally { await fixture.DisposeAsync(); }
    }

    [CompactPostgresFact]
    public async Task UpgradeChangesOnlyInitialPaymentGuardAndPreservesExistingRows()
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
            await db.GetService<IMigrator>().MigrateAsync("20261115181024_AssetHandoverInventoryProjection");
            var location = Guid.NewGuid();
            await db.Database.ExecuteSqlInterpolatedAsync($"INSERT INTO locations(id,name,address) VALUES({location},'Synthetic schema upgrade','Synthetic')");
            async Task<string[]> Functions() => await db.Database.SqlQuery<string>($"""
                SELECT proname || ':' || prosrc AS "Value" FROM pg_proc
                WHERE pronamespace='public'::regnamespace ORDER BY proname,oid
                """).ToArrayAsync();
            var before = await Functions();
            Assert.False(await db.IsSchemaReadyAsync());

            // Stop at the reviewed payment-era schema. Later migrations own
            // their own function changes (notably the direct Work Order guard).
            const string paymentTarget = "20261126000300_SePayOwnerConnections";
            await db.GetService<IMigrator>().MigrateAsync(paymentTarget);

            Assert.True(await Compact24Schema.VerifyPreviousWorkOrderGuardAsync(db, default));
            var after = await Functions();
            const string guard = "bhome24_initial_payment_guard:";
            const string sepayGuard = "bhome24_sepay_technical_guard:";
            const string settlementGuard = "bhome24_settlement_allocation_guard:";
            const string signingSimulation = "bhome24_contract_is_simulation:";
            Assert.Equal(before.Where(f => !f.StartsWith(guard, StringComparison.Ordinal) && !f.StartsWith(sepayGuard, StringComparison.Ordinal) && !f.StartsWith(settlementGuard, StringComparison.Ordinal) && !f.StartsWith("bhome24_contract_payment_mode:", StringComparison.Ordinal) && !f.StartsWith(signingSimulation, StringComparison.Ordinal)),
                after.Where(f => !f.StartsWith(guard, StringComparison.Ordinal) && !f.StartsWith(sepayGuard, StringComparison.Ordinal) && !f.StartsWith(settlementGuard, StringComparison.Ordinal) && !f.StartsWith("bhome24_contract_payment_mode:", StringComparison.Ordinal) && !f.StartsWith(signingSimulation, StringComparison.Ordinal)));
            Assert.Single(after, f => f.StartsWith(signingSimulation, StringComparison.Ordinal));
            Assert.Single(after, f => f.StartsWith("bhome24_contract_payment_mode:", StringComparison.Ordinal));
            Assert.DoesNotContain(after, f => f.StartsWith("bhome24_sepay_deposit_mode_guard:", StringComparison.Ordinal));
            Assert.NotEqual(before.Single(f => f.StartsWith(guard, StringComparison.Ordinal)), after.Single(f => f.StartsWith(guard, StringComparison.Ordinal)));
            Assert.NotEqual(before.Single(f => f.StartsWith(sepayGuard, StringComparison.Ordinal)), after.Single(f => f.StartsWith(sepayGuard, StringComparison.Ordinal)));
            Assert.NotEqual(before.Single(f => f.StartsWith(settlementGuard, StringComparison.Ordinal)), after.Single(f => f.StartsWith(settlementGuard, StringComparison.Ordinal)));
            Assert.Equal("Synthetic schema upgrade", await db.Database.SqlQuery<string>($"SELECT name AS \"Value\" FROM locations WHERE id={location}").SingleAsync());
            Assert.Equal(paymentTarget, (await db.Database.GetAppliedMigrationsAsync()).Last());

            // VPS databases bootstrapped from SQL have no EF history. The reviewed
            // operator path applies the latest payment guard resource without adopting a baseline.
            await using var stream = typeof(Compact24DbContext).Assembly.GetManifestResourceStream("BHome.Compact24.MainInitialPaymentNoFees.sql")!;
            using var reader = new StreamReader(stream);
            await db.Database.ExecuteSqlRawAsync(await reader.ReadToEndAsync());
            Assert.True(await Compact24Schema.VerifyPreviousWorkOrderGuardAsync(db, default));
            await using var modes = typeof(Compact24DbContext).Assembly.GetManifestResourceStream("BHome.Compact24.SePayPaymentModes.sql")!;
            using var modesReader = new StreamReader(modes);
            await db.Database.OpenConnectionAsync();
            await using (var command = db.Database.GetDbConnection().CreateCommand())
            {
                command.CommandText = await modesReader.ReadToEndAsync();
                await command.ExecuteNonQueryAsync();
            }
            await db.GetService<IMigrator>().MigrateAsync(paymentTarget);
            Assert.Equal(after, await Functions());
            Assert.True(await Compact24Schema.VerifyPreviousWorkOrderGuardAsync(db, default));
            await db.Database.MigrateAsync();
            Assert.True(await db.IsSchemaReadyAsync());
            Assert.Empty(await db.Database.GetPendingMigrationsAsync());
            Assert.Equal(1, await db.Database.SqlQuery<int>($"SELECT count(*)::integer AS \"Value\" FROM locations WHERE id={location}").SingleAsync());

            await using (var transaction = await db.Database.BeginTransactionAsync())
            {
                await db.Database.ExecuteSqlRawAsync("""
                    CREATE OR REPLACE FUNCTION bhome24_sepay_technical_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
                    BEGIN RETURN NEW; END $fn$;
                    """);
                Assert.False(await db.IsSchemaReadyAsync());
                await transaction.RollbackAsync();
            }
            Assert.True(await db.IsSchemaReadyAsync());
        }
        finally
        {
            await using var drop = new NpgsqlCommand($"DROP DATABASE \"{name}\" WITH (FORCE)", connection);
            await drop.ExecuteNonQueryAsync();
        }
    }
}
