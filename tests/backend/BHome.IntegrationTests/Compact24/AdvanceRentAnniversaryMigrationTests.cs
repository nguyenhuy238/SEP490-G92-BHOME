using System.Text.Json;
using BHome.Infrastructure.Persistence.Compact24;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql;
using Testcontainers.PostgreSql;

namespace BHome.IntegrationTests.Compact24;

public sealed class AdvanceRentAnniversaryMigrationTests
{
    private const string Previous = "20261204000100_DynamicHoldingDates";
    private const string Current = "20261209000100_AdvanceRentAnniversaryPeriods";

    [Fact]
    public async Task V2MigrationRetainsSignedV1BatchAndAcceptsSharedAnniversaryCycleWithoutNewTables()
    {
        await using var postgres = new PostgreSqlBuilder("postgres:16-alpine").Build();
        await postgres.StartAsync();
        await using var db = new Compact24DbContext(new DbContextOptionsBuilder<Compact24DbContext>()
            .UseNpgsql(postgres.GetConnectionString()).Options);
        await db.GetService<IMigrator>().MigrateAsync(Previous);
        var (owner, location) = await FoundationAsync(db);
        var old = await BatchAsync(db, owner, location, new(2026, 11, 15), new(2027, 3, 20),
            "{}", [new(new(2026, 11, 15), new(2026, 11, 30)), new(new(2026, 12, 1), new(2026, 12, 31))]);
        var before = await db.Database.SqlQuery<string>($"""
            SELECT (to_jsonb(c)::text || to_jsonb(b)::text ||
              (SELECT jsonb_agg(to_jsonb(p) ORDER BY ordinal)::text FROM advance_rent_periods p WHERE p.batch_id=b.id)) AS "Value"
            FROM contracts c JOIN advance_rent_batches b ON b.source_contract_id=c.id WHERE c.id={old}
            """).SingleAsync();
        Assert.Equal(28, await PublicTableCountAsync(db));
        await db.Database.MigrateAsync();
        Assert.True(await db.IsSchemaReadyAsync());
        Assert.Equal(Current, (await db.Database.GetAppliedMigrationsAsync()).Last());
        Assert.Equal(28, await PublicTableCountAsync(db));
        Assert.Equal(1, await db.Database.SqlQuery<int>($"SELECT bhome24_advance_rent_period_version({old}) AS \"Value\"").SingleAsync());
        Assert.Equal(before, await db.Database.SqlQuery<string>($"""
            SELECT (to_jsonb(c)::text || to_jsonb(b)::text ||
              (SELECT jsonb_agg(to_jsonb(p) ORDER BY ordinal)::text FROM advance_rent_periods p WHERE p.batch_id=b.id)) AS "Value"
            FROM contracts c JOIN advance_rent_batches b ON b.source_contract_id=c.id WHERE c.id={old}
            """).SingleAsync());

        var cycle = Guid.NewGuid();
        // A new MAIN joins a room cycle that began before its own start date.
        var v2 = await BatchAsync(db, owner, location, new(2026, 12, 20), new(2027, 3, 20),
            JsonSerializer.Serialize(new { RentPeriodVersion = 2, RentCycleAnchor = new DateOnly(2026, 11, 15), RentCycleId = cycle }),
            [new(new(2026, 12, 15), new(2027, 1, 14)),
             new(new(2027, 1, 15), new(2027, 2, 14)),
             new(new(2027, 2, 15), new(2027, 3, 14))]);
        Assert.Equal(2, await db.Database.SqlQuery<int>($"SELECT bhome24_advance_rent_period_version({v2}) AS \"Value\"").SingleAsync());
        // Original-anchor month arithmetic must also preserve Feb 29 and
        // return to the 31st in March after the shorter month.
        var leap = await BatchAsync(db, owner, location, new(2028, 2, 15), new(2028, 4, 15),
            JsonSerializer.Serialize(new { RentPeriodVersion = 2, RentCycleAnchor = new DateOnly(2028, 1, 31), RentCycleId = Guid.NewGuid() }),
            [new(new(2028, 1, 31), new(2028, 2, 28)),
             new(new(2028, 2, 29), new(2028, 3, 30)),
             new(new(2028, 3, 31), new(2028, 4, 15))]);
        Assert.Equal(2, await db.Database.SqlQuery<int>($"SELECT bhome24_advance_rent_period_version({leap}) AS \"Value\"").SingleAsync());
        await db.Database.MigrateAsync();
        Assert.True(await db.IsSchemaReadyAsync());
        Assert.Equal(before, await db.Database.SqlQuery<string>($"""
            SELECT (to_jsonb(c)::text || to_jsonb(b)::text ||
              (SELECT jsonb_agg(to_jsonb(p) ORDER BY ordinal)::text FROM advance_rent_periods p WHERE p.batch_id=b.id)) AS "Value"
            FROM contracts c JOIN advance_rent_batches b ON b.source_contract_id=c.id WHERE c.id={old}
            """).SingleAsync());
    }

    [Fact]
    public async Task V2GuardRejectsContractStartAsCycleBoundaryAndMissingSignedCycleIdentity()
    {
        await using var postgres = new PostgreSqlBuilder("postgres:16-alpine").Build();
        await postgres.StartAsync();
        await using var db = new Compact24DbContext(new DbContextOptionsBuilder<Compact24DbContext>()
            .UseNpgsql(postgres.GetConnectionString()).Options);
        await db.Database.MigrateAsync();
        var (owner, location) = await FoundationAsync(db);
        var invalid = await Assert.ThrowsAsync<PostgresException>(() => BatchAsync(db, owner, location,
            new(2028, 2, 15), new(2028, 4, 15),
            JsonSerializer.Serialize(new { RentPeriodVersion = 2, RentCycleAnchor = new DateOnly(2028, 1, 31), RentCycleId = Guid.NewGuid() }),
            [new(new(2028, 2, 15), new(2028, 2, 28)), new(new(2028, 2, 29), new(2028, 3, 30))]));
        Assert.Equal("23514", invalid.SqlState);
        var missing = await Assert.ThrowsAsync<PostgresException>(() => BatchAsync(db, owner, location,
            new(2028, 2, 15), new(2028, 4, 15),
            JsonSerializer.Serialize(new { RentPeriodVersion = 2, RentCycleAnchor = new DateOnly(2028, 1, 31) }),
            [new(new(2028, 1, 31), new(2028, 2, 28)), new(new(2028, 2, 29), new(2028, 3, 30))]));
        Assert.Equal("23514", missing.SqlState);
        Assert.Equal(0, await db.Database.SqlQuery<int>($"SELECT count(*)::integer AS \"Value\" FROM advance_rent_batches").SingleAsync());
    }

    private static Task<int> PublicTableCountAsync(Compact24DbContext db) => db.Database.SqlQuery<int>($"""
        SELECT count(*)::integer AS "Value" FROM pg_tables WHERE schemaname='public'
        """).SingleAsync();

    private static async Task<(Guid Owner, Guid Location)> FoundationAsync(Compact24DbContext db)
    {
        var owner = Guid.NewGuid();
        var location = Guid.NewGuid();
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO users(id,username,normalized_username,password_hash,roles,security_stamp,concurrency_stamp)
            VALUES ({owner},'v2.owner','V2.OWNER','synthetic-unused-hash',ARRAY['Owner'],'synthetic-stamp','synthetic-concurrency')
            """);
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO locations(id,name,address) VALUES ({location},'SYNTHETIC V2 MIGRATION','SYNTHETIC')
            """);
        return (owner, location);
    }

    private static async Task<Guid> BatchAsync(Compact24DbContext db, Guid owner, Guid location,
        DateOnly start, DateOnly end, string priceSnapshot, (DateOnly Start, DateOnly End)[] periods)
    {
        var room = Guid.NewGuid();
        var resident = Guid.NewGuid();
        var contract = Guid.NewGuid();
        var batch = Guid.NewGuid();
        var tenancy = Guid.NewGuid();
        var hash = new string('A', 64);
        await using var transaction = await db.Database.BeginTransactionAsync();
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO rooms(id,location_id,room_number,capacity,status) VALUES ({room},{location},{room.ToString("N")},2,0)
            """);
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO residents(id,identity_owner_scope_id,display_label,verification_status)
            VALUES ({resident},{owner},'SYNTHETIC V2',0)
            """);
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO contracts(id,room_id,representative_resident_id,owner_signer_id,contract_type,
              start_date,end_date,monthly_rent,deposit_required,terms,snapshot_hash,status,history)
            VALUES ({contract},{room},{resident},{owner},'MAIN',{start},{end},3000000,0,'SYNTHETIC RENT CYCLE',{hash},2,
              jsonb_build_array(jsonb_build_object('recordType','Contract','state',
                jsonb_build_object('agreedPriceSnapshot',{priceSnapshot},'paymentMode','Test'))))
            """);
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO advance_rent_batches(id,room_id,source_contract_id,tenancy_id,payment_mode,
              snapshot_hash,requested_periods,mandatory_amount,status,created_at)
            VALUES ({batch},{room},{contract},{tenancy},'Test',{hash},{periods.Length},3000000,'REGISTERED',now())
            """);
        for (var i = 0; i < periods.Length; i++)
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                INSERT INTO advance_rent_periods(id,batch_id,ordinal,period_start,period_end,amount,state)
                VALUES ({Guid.NewGuid()},{batch},{i + 1},{periods[i].Start},{periods[i].End},3000000,'REGISTERED')
                """);
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO advance_rent_tenancy_contracts(tenancy_id,contract_id) VALUES ({tenancy},{contract})
            """);
        await transaction.CommitAsync();
        return contract;
    }
}
