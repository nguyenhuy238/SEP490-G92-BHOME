using BHome.Infrastructure.Persistence.Compact24;
using BHome.Infrastructure.Persistence.Compact24.Migrations;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.EntityFrameworkCore.Storage;
using Npgsql;
using Testcontainers.PostgreSql;

namespace BHome.IntegrationTests.Compact24;

public sealed class Compact24MigrationBaselineTests
{
    [Fact]
    public async Task TemplateReleasePreflightRejectsMissingPartialAndDisabledSchemaWithoutWriting()
    {
        await using var postgres = new PostgreSqlBuilder("postgres:16-alpine").Build();
        await postgres.StartAsync();
        await using var db = new Compact24DbContext(new DbContextOptionsBuilder<Compact24DbContext>().UseNpgsql(postgres.GetConnectionString()).Options);
        await db.GetService<IMigrator>().MigrateAsync("20261129000100_DirectWorkOrderExecution");
        var sql = await File.ReadAllTextAsync(Path.Combine(AppContext.BaseDirectory, "Fixtures", "contract-template-preflight.sql"));
        await using var connection = new NpgsqlConnection(postgres.GetConnectionString());
        await connection.OpenAsync();
        async Task<bool> Ready()
        {
            await using var transaction = await connection.BeginTransactionAsync();
            await using (var readOnly = new NpgsqlCommand("SET TRANSACTION READ ONLY", connection, transaction))
                await readOnly.ExecuteNonQueryAsync();
            await using var command = new NpgsqlCommand(sql, connection, transaction);
            var ready = (bool)(await command.ExecuteScalarAsync())!;
            await transaction.RollbackAsync();
            return ready;
        }
        Assert.False(await Ready());
        await db.GetService<IMigrator>().MigrateAsync("20261201000100_ContractTemplateManagement");
        Assert.False(await Ready());
        await db.Database.MigrateAsync();
        Assert.True(await Ready());
        foreach (var damage in new[] {
            "ALTER TABLE bhome_templates.versions DISABLE TRIGGER template_version_immutable",
            "ALTER TABLE bhome_templates.assignments DISABLE TRIGGER template_assignment_guard",
            "ALTER TABLE bhome_templates.main_bindings DISABLE TRIGGER guard_main_binding",
            "ALTER TABLE bhome_templates.versions DROP COLUMN preview_hash",
            "ALTER TABLE bhome_templates.main_bindings DROP COLUMN binding" })
        {
            await using var transaction = await db.Database.BeginTransactionAsync();
            await db.Database.ExecuteSqlRawAsync(damage);
            await using var command = new NpgsqlCommand(sql, (NpgsqlConnection)db.Database.GetDbConnection(),
                (NpgsqlTransaction)transaction.GetDbTransaction());
            Assert.False((bool)(await command.ExecuteScalarAsync())!);
            await transaction.RollbackAsync();
        }
        Assert.True(await Ready());
    }

    [Fact]
    public void SnapshotMatchesRuntimeAndContainsOnlyTheRuntimeBaseline()
    {
        using var db = new Compact24DbContext(new DbContextOptionsBuilder<Compact24DbContext>()
            .UseNpgsql("Host=127.0.0.1;Database=offline_snapshot;Username=unconfigured").Options);
        Assert.False(db.Database.HasPendingModelChanges());
        var snapshot = db.GetService<IMigrationsAssembly>().ModelSnapshot!.Model;
        Assert.Equal(24, snapshot.GetEntityTypes().Count());
        Assert.All(snapshot.GetEntityTypes(), entity => Assert.Null(entity.GetSqlQuery()));
        Assert.Equal([Compact24Baseline.Id, "20261110000100_LifecycleAlignment", "20261111000100_PhysicalResidenceClosure", "20261111035703_SettlementReceivableLedger", "20261111050000_SettlementBankAllocations", "20261111060000_ReceiptExcessDisposition", "20261111070000_ExternalPaymentPayer", "20261111080000_DepositReceiptAllocation", "20261112000100_SePayIntegration", "20261113000100_PersonMonthlyServiceFees", "20261114000100_MainInitialPayment", "20261114130731_OwnerTaskTargetProjection", "20261115000100_ProactiveMaintenance", "20261115000200_MaintenanceCompensation", "20261115000300_MaintenanceExecutionProjection", "20261115000400_TenantRefundPetitions", "20261115181024_AssetHandoverInventoryProjection", "20261120000100_SharedMainInitialPayment", "20261122000100_PublicContentSnapshots", "20261122000100_SettlementSePayCodes", "20261126000100_SharedInvoiceDepositOffsets", "20261126000200_MainInitialPaymentNoFees", "20261126000200_SePayPaymentModes", "20261126000300_SePayOwnerConnections", "20261129000100_DirectWorkOrderExecution", "20261201000100_ContractTemplateManagement", "20261202000100_MainTemplateBindings", "20261203000100_AdvanceRentPayment", "20261204000100_DynamicHoldingDates"], db.Database.GetMigrations());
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
        Assert.Equal("20261204000100_DynamicHoldingDates", (await db.Database.GetAppliedMigrationsAsync()).Last());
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

    [Fact]
    public async Task ContractTemplateSchemaKeepsVersionsImmutableAndAssignmentsConfirmedAndUnique()
    {
        await using var postgres = new PostgreSqlBuilder("postgres:16-alpine").Build();
        await postgres.StartAsync();
        await using var db = new Compact24DbContext(new DbContextOptionsBuilder<Compact24DbContext>().UseNpgsql(postgres.GetConnectionString()).Options);
        await db.Database.MigrateAsync();
        const string owner = "c2400000-0000-4000-8000-000000000091";
        const string location = "c2400000-0000-4000-8000-000000000092";
        const string template = "c2400000-0000-4000-8000-000000000093";
        const string draft = "c2400000-0000-4000-8000-000000000094";
        const string confirmed = "c2400000-0000-4000-8000-000000000095";
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO users(id,username,normalized_username,password_hash,roles,security_stamp,concurrency_stamp)
            VALUES ({Guid.Parse(owner)},'template.owner','TEMPLATE.OWNER','synthetic-unused-hash',ARRAY['Owner'],'synthetic-stamp','synthetic-concurrency')
            """);
        await db.Database.ExecuteSqlInterpolatedAsync($"INSERT INTO locations(id,name,address,is_active) VALUES ({Guid.Parse(location)},'Synthetic Location','Synthetic Address',true)");
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO bhome_templates.templates(id,owner_id,name,contract_type,status,created_at,updated_at)
            VALUES ({Guid.Parse(template)},{Guid.Parse(owner)},'Synthetic Main','Main','Active',now(),now())
            """);
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO bhome_templates.versions(id,template_id,version_number,original_filename,storage_key,file_size,sha256,validation,status,preview_key,created_at)
            VALUES ({Guid.Parse(draft)},{Guid.Parse(template)},1,'template.docx','private/source',100,{new string('A', 64)},'[]','Validated','private/preview',now())
            """);
        await Assert.ThrowsAsync<PostgresException>(() => db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO bhome_templates.assignments(location_id,contract_type,template_version_id,owner_id,revision,updated_at,updated_by)
            VALUES ({Guid.Parse(location)},'Main',{Guid.Parse(draft)},{Guid.Parse(owner)},1,now(),{Guid.Parse(owner)})
            """));
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO bhome_templates.versions(id,template_id,version_number,original_filename,storage_key,file_size,sha256,validation,status,preview_key,
              preview_hash,preview_size,preview_viewed_by,preview_viewed_at,created_at,confirmed_at,confirmed_by)
            VALUES ({Guid.Parse(confirmed)},{Guid.Parse(template)},2,'confirmed.docx','private/confirmed',100,{new string('B', 64)},'[]','Confirmed','private/confirmed-preview',
              {new string('C', 64)},100,{Guid.Parse(owner)},now(),now(),now(),{Guid.Parse(owner)})
            """);
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO bhome_templates.assignments(location_id,contract_type,template_version_id,owner_id,revision,updated_at,updated_by)
            VALUES ({Guid.Parse(location)},'Main',{Guid.Parse(confirmed)},{Guid.Parse(owner)},1,now(),{Guid.Parse(owner)})
            """);
        await Assert.ThrowsAsync<PostgresException>(() => db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO bhome_templates.assignments(location_id,contract_type,template_version_id,owner_id,revision,updated_at,updated_by)
            VALUES ({Guid.Parse(location)},'Main',{Guid.Parse(confirmed)},{Guid.Parse(owner)},2,now(),{Guid.Parse(owner)})
            """));
        await Assert.ThrowsAsync<PostgresException>(() => db.Database.ExecuteSqlInterpolatedAsync($"UPDATE bhome_templates.versions SET sha256={new string('D', 64)} WHERE id={Guid.Parse(confirmed)}"));
        await Assert.ThrowsAsync<PostgresException>(() => db.Database.ExecuteSqlInterpolatedAsync($"UPDATE bhome_templates.versions SET status='Archived' WHERE id={Guid.Parse(confirmed)}"));
        Assert.Equal("20261204000100_DynamicHoldingDates", (await db.Database.GetAppliedMigrationsAsync()).Last());
    }
}
