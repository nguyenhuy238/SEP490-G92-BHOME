using BHome.Infrastructure.Persistence.Compact24;
using BHome.Infrastructure.Persistence.Compact24.Migrations;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql;
using Testcontainers.PostgreSql;

namespace BHome.IntegrationTests.Compact24;

public sealed class Compact24MigrationBaselineTests
{
    [Fact]
    public void SnapshotMatchesRuntimeAndContainsOnlyTheRuntimeBaseline()
    {
        using var db = new Compact24DbContext(new DbContextOptionsBuilder<Compact24DbContext>()
            .UseNpgsql("Host=127.0.0.1;Database=offline_snapshot;Username=unconfigured").Options);
        Assert.False(db.Database.HasPendingModelChanges());
        var snapshot = db.GetService<IMigrationsAssembly>().ModelSnapshot!.Model;
        Assert.Equal(24, snapshot.GetEntityTypes().Count());
        Assert.All(snapshot.GetEntityTypes(), entity => Assert.Null(entity.GetSqlQuery()));
        Assert.Equal([Compact24Baseline.Id, "20261110000100_LifecycleAlignment", "20261111000100_PhysicalResidenceClosure", "20261111035703_SettlementReceivableLedger", "20261111050000_SettlementBankAllocations", "20261111060000_ReceiptExcessDisposition", "20261111070000_ExternalPaymentPayer", "20261111080000_DepositReceiptAllocation", "20261112000100_SePayIntegration", "20261113000100_PersonMonthlyServiceFees", "20261114000100_MainInitialPayment", "20261114130731_OwnerTaskTargetProjection", "20261115000100_ProactiveMaintenance", "20261115000200_MaintenanceCompensation", "20261115000300_MaintenanceExecutionProjection", "20261115000400_TenantRefundPetitions", "20261115181024_AssetHandoverInventoryProjection", "20261120000100_SharedMainInitialPayment", "20261122000100_PublicContentSnapshots", "20261122000100_SettlementSePayCodes", "20261126000100_SharedInvoiceDepositOffsets", "20261126000200_MainInitialPaymentNoFees", "20261126000200_SePayPaymentModes", "20261126000300_SePayOwnerConnections", "20261129000100_DirectWorkOrderExecution", "20261203000100_AdvanceRentPayment"], db.Database.GetMigrations());
        Assert.Contains("CREATE TABLE users", Compact24Baseline.MigrationSql);
        Assert.DoesNotContain("\nCOMMIT;", Compact24Baseline.MigrationSql);
    }

    [Theory]
    [InlineData("Host=ep-royal-water-ao5mauq0-pooler.c-2.ap-southeast-1.aws.neon.tech;Database=neondb;SSL Mode=VerifyFull;Channel Binding=Require", "development")]
    [InlineData("Host=ep-curly-leaf-aoxpcuzr.c-2.ap-southeast-1.aws.neon.tech;Database=neondb;SSL Mode=VerifyFull;Channel Binding=Require", "development")]
    [InlineData("Host=ep-royal-water-ao5mauq0.c-2.ap-southeast-1.aws.neon.tech;Database=neondb;SSL Mode=VerifyFull;Channel Binding=Require", "production")]
    [InlineData("Host=ep-royal-water-ao5mauq0.c-2.ap-southeast-1.aws.neon.tech;Database=neondb;SSL Mode=Require;Channel Binding=Require", "development")]
    [InlineData("Host=127.0.0.1;Database=bhome", "development")]
    public void FactoryRejectsPooledProductionInsecureAndNonDisposableLocalTargets(string connection, string branch) =>
        Assert.Throws<InvalidOperationException>(() => Compact24DbContextFactory.ValidateTarget(connection, branch));

    [Fact]
    public async Task BaselineCreatesExactlyTheReviewedSchemaAndSeparateHistoryAndReplaysWithoutDataLoss()
    {
        await using var postgres = new PostgreSqlBuilder("postgres:16-alpine").Build();
        await postgres.StartAsync();
        await using var db = new Compact24DbContext(new DbContextOptionsBuilder<Compact24DbContext>().UseNpgsql(postgres.GetConnectionString()).Options);
        await db.GetService<IMigrator>().MigrateAsync("20261126000300_SePayOwnerConnections");
        Assert.False(await db.IsSchemaReadyAsync());
        Assert.True(await Compact24Schema.VerifyPreviousWorkOrderGuardAsync(db, default));
        await db.Database.ExecuteSqlRawAsync("""
            INSERT INTO users(id,username,normalized_username,password_hash,roles,security_stamp,concurrency_stamp)
            VALUES ('c2400000-0000-4000-8000-000000009999','baseline.synthetic','BASELINE.SYNTHETIC','synthetic-unused-hash',ARRAY['Owner'],'synthetic-stamp','synthetic-concurrency')
            """);
        async Task<string[]> Functions() => await db.Database.SqlQuery<string>($"""
            SELECT proname || ':' || prosrc AS "Value" FROM pg_proc
            WHERE pronamespace='public'::regnamespace ORDER BY proname,oid
            """).ToArrayAsync();
        var before = await Functions();
        await db.GetService<IMigrator>().MigrateAsync("20261129000100_DirectWorkOrderExecution");
        var after = await Functions();
        const string guard = "bhome24_work_order_guard:";
        Assert.Equal(before.Where(f => !f.StartsWith(guard, StringComparison.Ordinal)),
            after.Where(f => !f.StartsWith(guard, StringComparison.Ordinal)));
        Assert.NotEqual(before.Single(f => f.StartsWith(guard, StringComparison.Ordinal)),
            after.Single(f => f.StartsWith(guard, StringComparison.Ordinal)));
        Assert.Contains("directCostLimit", after.Single(f => f.StartsWith(guard, StringComparison.Ordinal)));
        Assert.False(await db.IsSchemaReadyAsync()); // PA1's four relational ledger tables are not present yet.
        Assert.Equal("20261129000100_DirectWorkOrderExecution", (await db.Database.GetAppliedMigrationsAsync()).Last());
        Assert.Equal(1, await db.Users.CountAsync());
        await db.Database.MigrateAsync();
        var current = await Functions();
        Assert.NotEqual(after, current);
        Assert.True(await db.IsSchemaReadyAsync());
        Assert.Equal("20261203000100_AdvanceRentPayment", (await db.Database.GetAppliedMigrationsAsync()).Last());
        await db.Database.MigrateAsync();
        Assert.Equal(current, await Functions());
        Assert.Equal(db.Database.GetMigrations(), await db.Database.GetAppliedMigrationsAsync());
        Assert.Empty(await db.Database.GetPendingMigrationsAsync());
        Assert.Equal(1, await db.Users.CountAsync());
        await db.Database.OpenConnectionAsync();
        await using var count = new NpgsqlCommand("SELECT count(*) FROM pg_tables WHERE schemaname='public'", (NpgsqlConnection)db.Database.GetDbConnection());
        Assert.Equal(28L, await count.ExecuteScalarAsync());
    }

    [Fact]
    public async Task BaselineRefusesExistingRuntimeRatherThanAssumingMigrationHistory()
    {
        await using var postgres = new PostgreSqlBuilder("postgres:16-alpine").Build();
        await postgres.StartAsync();
        await using var db = new Compact24DbContext(new DbContextOptionsBuilder<Compact24DbContext>().UseNpgsql(postgres.GetConnectionString()).Options);
        await using var schema = typeof(Compact24DbContext).Assembly.GetManifestResourceStream("BHome.Compact24.Schema.sql")!;
        using var reader = new StreamReader(schema);
        await db.Database.OpenConnectionAsync();
        await using (var create = new NpgsqlCommand(await reader.ReadToEndAsync(), (NpgsqlConnection)db.Database.GetDbConnection()))
            await create.ExecuteNonQueryAsync();
        await Assert.ThrowsAsync<PostgresException>(() => db.Database.MigrateAsync());
        Assert.True(await db.IsSchemaReadyAsync());
        Assert.Empty(await db.Database.GetAppliedMigrationsAsync());
    }
}
