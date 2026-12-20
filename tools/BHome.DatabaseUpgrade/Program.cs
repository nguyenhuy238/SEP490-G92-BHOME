using BHome.Infrastructure.Persistence.Compact24;

try
{
    if (args.SequenceEqual(new[] { "--inspect-schema" }))
    {
        var settings = new Npgsql.NpgsqlConnectionStringBuilder(Environment.GetEnvironmentVariable("ConnectionStrings__Database") ?? "");
        if (settings.Host is not ("127.0.0.1" or "localhost" or "::1") || settings.Database != "bhome")
            throw new DevelopmentDatabaseException("dedicated_loopback_development_database_required");
        await using var schemaConnection = new Npgsql.NpgsqlConnection(settings.ConnectionString); await schemaConnection.OpenAsync();
        await using var command = new Npgsql.NpgsqlCommand("SELECT table_name,column_name,data_type,is_nullable FROM information_schema.columns WHERE table_schema='public' ORDER BY table_name,ordinal_position", schemaConnection);
        await using var reader = await command.ExecuteReaderAsync();
        while (await reader.ReadAsync()) Console.WriteLine($"{reader.GetString(0)}.{reader.GetString(1)}:{reader.GetString(2)}:{reader.GetString(3)}");
        return 0;
    }
    var checkOnly = args.SequenceEqual(new[] { "--check" });
    var archiveLegacy = args.SequenceEqual(new[] { "--archive-legacy" });
    var upgradeProperty = args.SequenceEqual(new[] { "--upgrade-property-schema" });
    var upgradeWorkOrder = args.SequenceEqual(new[] { "--upgrade-work-order-schema" });
    var upgradeLocal = args.SequenceEqual(new[] { "--upgrade-local-schema" });
    if (args.Length > 0 && !checkOnly && !archiveLegacy && !upgradeProperty && !upgradeWorkOrder && !upgradeLocal)
        throw new DevelopmentDatabaseException("use_check_archive_legacy_upgrade_property_work_order_or_local_schema");
    var environment = Environment.GetEnvironmentVariable("DOTNET_ENVIRONMENT") ?? Environment.GetEnvironmentVariable("ASPNETCORE_ENVIRONMENT");
    var connection = Environment.GetEnvironmentVariable("ConnectionStrings__Database") ?? "";
    // The operator CLI must never accept a deployed or disposable database name.
    // Isolated integration tests exercise the underlying upgrade service directly.
    if (upgradeLocal && new Npgsql.NpgsqlConnectionStringBuilder(connection).Database != "bhome")
        throw new DevelopmentDatabaseException("local_upgrade_cli_requires_bhome_database");
    var result = upgradeLocal ? await Compact24LocalSchemaUpgrade.ApplyAsync(environment, connection) :
        upgradeWorkOrder ? await Compact24WorkOrderUpgrade.ApplyAsync(environment, connection) :
        upgradeProperty ? await Compact24PropertyUpgrade.ApplyAsync(environment, connection) : await Compact24DevelopmentDatabase.PrepareAsync(
        Environment.GetEnvironmentVariable("DOTNET_ENVIRONMENT") ?? Environment.GetEnvironmentVariable("ASPNETCORE_ENVIRONMENT"),
        Environment.GetEnvironmentVariable("ConnectionStrings__Database") ?? "", archiveLegacy, checkOnly);
    Console.WriteLine($"Compact24: {result.State}; schema {Compact24Schema.Version}.");
    if (result.State == "READY")
    {
        await using var verifiedConnection = new Npgsql.NpgsqlConnection(connection);
        await verifiedConnection.OpenAsync();
        await using var counts = new Npgsql.NpgsqlCommand("""
            SELECT (SELECT count(*) FROM pg_tables WHERE schemaname='public'),
                   (SELECT count(*) FROM information_schema.columns WHERE table_schema='public'),
                   (SELECT count(*) FROM pg_constraint WHERE connamespace='public'::regnamespace AND contype='f')
            """, verifiedConnection);
        await using var reader = await counts.ExecuteReaderAsync();
        await reader.ReadAsync();
        Console.WriteLine($"Verified public catalog: {reader.GetInt64(0)} tables, {reader.GetInt64(1)} columns, {reader.GetInt64(2)} foreign keys.");
    }
    if (result.BackupDatabase is not null)
        Console.WriteLine($"Preserved complete legacy database as {result.BackupDatabase}. No tables dropped or old accounts imported.");
    return result.State is "MISSING" or "EMPTY" or "LEGACY_REQUIRES_RECREATE" or "PROPERTY_UPGRADE_REQUIRED" or "RUNTIME_MIGRATION_REQUIRED" ? 2 : 0;
}
catch (DevelopmentDatabaseException error)
{
    Console.Error.WriteLine(error.Message); return 1;
}
catch (Exception error)
{
    Console.Error.WriteLine($"Development database preparation failed ({error.GetType().Name}). Inspect database names before retrying; no database is dropped.");
    return 1;
}
