using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Npgsql;

namespace BHome.Infrastructure.Persistence.Compact24;

public static class Compact24Schema
{
    public const string Version = "compact24-2026-12-09-advance-rent-anniversary";
    private static readonly string Script = ReadScript() + Environment.NewLine + ReadScript("BHome.Compact24.DynamicHoldingDateConstraint.sql");
    private static readonly string SettlementSePayCodesScript = ReadScript("BHome.Compact24.SettlementSePayCodes.sql");
    private static readonly string MainInitialPaymentNoFeesScript = ReadScript("BHome.Compact24.MainInitialPaymentNoFees.sql");
    private static readonly string AdvanceRentPaymentScript = ReadScript("BHome.Compact24.AdvanceRentPayment.sql");
    private static readonly string AdvanceRentAnniversaryScript = ReadScript("BHome.Compact24.AdvanceRentAnniversaryPeriods.sql");
    private static readonly string SePayPaymentModesScript = ReadScript("BHome.Compact24.SePayPaymentModes.sql");
    private static readonly string SePayOwnerConnectionsScript = ReadScript("BHome.Compact24.SePayOwnerConnections.sql");
    private static readonly string DirectWorkOrderExecutionScript = ReadScript("BHome.Compact24.DirectWorkOrderExecution.sql");
    private static readonly string PreviousWorkOrderGuardScript = ReadScript("BHome.Compact24.ProactiveMaintenance.sql");
    public static string ScriptSha256 { get; } = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(Script)));

    // Offline import targets have their own strict name guard. Development startup uses
    // Compact24DevelopmentDatabase; neither path applies the legacy EF migrations.
    public static async Task InitializeAsync(string connectionString, CancellationToken token = default)
    {
        var settings = new NpgsqlConnectionStringBuilder(connectionString);
        if (settings.Host is not ("127.0.0.1" or "localhost" or "::1") ||
            !Regex.IsMatch(settings.Database ?? "", "^bhome_compact24_[a-f0-9]{32}$"))
            throw new Compact24MigrationException("dedicated_target_database_required");
        await using var connection = new NpgsqlConnection(connectionString); await connection.OpenAsync(token);
        await ApplyToEmptyDatabaseAsync(connection, token);
    }

    internal static async Task ApplyToEmptyDatabaseAsync(NpgsqlConnection connection, CancellationToken token)
    {
        // The caller validates its environment/target. DDL itself refuses a populated schema.
        await using var command = new NpgsqlCommand(Script, connection); await command.ExecuteNonQueryAsync(token);
    }

    internal static async Task<bool> VerifyAsync(Compact24DbContext db, CancellationToken token)
    {
        if (!await VerifyReferenceAsync(db, Script, token)) return false;
        return await db.Database.SqlQuery<bool>($"""
            SELECT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.contracts'::regclass
              AND conname='ck_contract_active_metadata' AND convalidated AND pg_get_constraintdef(oid) NOT LIKE '%tenant_user_id%')
              AND EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.contracts'::regclass
              AND conname='contracts_check' AND convalidated AND pg_get_constraintdef(oid) LIKE '%bhome_dynamic_holding_date_exception%')
              AND to_regprocedure('public.bhome_dynamic_holding_date_exception(text,smallint,date,date,timestamptz,jsonb)') IS NOT NULL
              AND EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.contract_residents'::regclass
              AND conname='ck_resident_actual_dates' AND convalidated
              AND pg_get_constraintdef(oid) LIKE '%actual_residence_from IS NULL%') AS "Value"
            """).SingleAsync(token);
    }
    internal static Task<bool> VerifyPreviousPropertyAsync(Compact24DbContext db, CancellationToken token) =>
        VerifyReferenceAsync(db, PreviousPropertyReference, token);
    internal static string PreviousPropertyReference { get; } = ReadScript("BHome.Compact24.PreviousProperty.schema-reference");
    internal static int CurrentColumnCount => ExpectedColumns(Script).Length;
    internal static int CurrentTableCount => ExpectedColumns(Script).Select(column => column.Split('.')[0]).Distinct().Count();
    internal static Task<bool> CanRefreshPropertyAsync(Compact24DbContext db, CancellationToken token) =>
        VerifyReferenceAsync(db, Script, token, propertyRefresh: true);
    internal static Task<bool> VerifyPreviousWorkOrderGuardAsync(Compact24DbContext db, CancellationToken token) =>
        VerifyReferenceAsync(db, Script, token, previousWorkOrderGuard: true);
    internal static async Task<bool> VerifyWorkOrderUpgradeTargetAsync(Compact24DbContext db, CancellationToken token) =>
        await VerifyAsync(db, token) || await VerifyReferenceAsync(db, Script, token, beforeAdvanceRent: true);
    // Local-only upgrade source: exact public schema before the PA1 extension.
    internal static Task<bool> VerifyPreAdvanceRentAsync(Compact24DbContext db, CancellationToken token) =>
        VerifyReferenceAsync(db, Script, token, beforeAdvanceRent: true);

    // These profiles are used only for SELECT-based verification, never executed as SQL.
    private static async Task<bool> VerifyReferenceAsync(Compact24DbContext db, string reference, CancellationToken token, bool propertyRefresh = false,
        bool previousWorkOrderGuard = false, bool beforeAdvanceRent = false)
    {
        var canonical = ReferenceEquals(reference, Script);
        await db.Database.OpenConnectionAsync(token);
        var connection = (NpgsqlConnection)db.Database.GetDbConnection();
        var transaction = (NpgsqlTransaction?)db.Database.CurrentTransaction?.GetDbTransaction();
        var columns = new List<string>();
        await using (var query = new NpgsqlCommand("""
            SELECT c.relname,a.attname,format_type(a.atttypid,a.atttypmod),a.attnotnull
            FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_attribute a ON a.attrelid=c.oid
            WHERE n.nspname='public' AND c.relkind='r' AND a.attnum>0 AND NOT a.attisdropped ORDER BY c.relname,a.attnum
            """, connection, transaction))
        {
            await using var reader = await query.ExecuteReaderAsync(token);
            while (await reader.ReadAsync(token)) columns.Add($"{reader.GetString(0)}.{reader.GetString(1)}:{reader.GetString(2)}:{reader.GetBoolean(3)}");
        }
        if (canonical && (beforeAdvanceRent || previousWorkOrderGuard && !columns.Any(column => column.StartsWith("advance_rent_", StringComparison.Ordinal))))
            reference = reference[..reference.IndexOf("-- PA1 canonical extension", StringComparison.Ordinal)];
        var expectedTables = Regex.Matches(reference, @"(?m)^CREATE TABLE (?:IF NOT EXISTS )?([a-z_]+)")
            .Select(m => m.Groups[1].Value).Order(StringComparer.Ordinal).ToArray();
        var expected = ExpectedColumns(reference);
        if (propertyRefresh)
        {
            var retired = ExpectedColumns(PreviousPropertyReference).Where(c => c.StartsWith("locations.room_types:", StringComparison.Ordinal) ||
                c.StartsWith("rooms.room_type_id:", StringComparison.Ordinal) || c.StartsWith("billing_policies.room_type_id:", StringComparison.Ordinal)).ToArray();
            var present = columns.Where(c => retired.Contains(c, StringComparer.Ordinal)).ToArray();
            if (present.Length is not (0 or 3)) return false;
            columns.RemoveAll(c => retired.Contains(c, StringComparer.Ordinal));
        }
        if (columns.Count != expected.Length || !columns.Order(StringComparer.Ordinal).SequenceEqual(expected.Order(StringComparer.Ordinal)) ||
            !columns.Select(c => c.Split('.')[0]).Distinct().Order(StringComparer.Ordinal).SequenceEqual(expectedTables)) return false;
        var foreignKeys = new List<string>();
        await using (var query = new NpgsqlCommand("""
            SELECT origin.relname,
              array_to_string(ARRAY(SELECT a.attname FROM unnest(c.conkey) WITH ORDINALITY k(id,n) JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.id ORDER BY k.n),','),
              destination.relname,
              array_to_string(ARRAY(SELECT a.attname FROM unnest(c.confkey) WITH ORDINALITY k(id,n) JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.id ORDER BY k.n),',')
            FROM pg_constraint c JOIN pg_namespace n ON n.oid=c.connamespace JOIN pg_class origin ON origin.oid=c.conrelid
              JOIN pg_class destination ON destination.oid=c.confrelid WHERE n.nspname='public' AND c.contype='f'
            """, connection, transaction))
        {
            await using var reader = await query.ExecuteReaderAsync(token);
            while (await reader.ReadAsync(token)) foreignKeys.Add($"{reader.GetString(0)}({reader.GetString(1)})->{reader.GetString(2)}({reader.GetString(3)})");
        }
        if (!foreignKeys.Order(StringComparer.Ordinal).SequenceEqual(ExpectedForeignKeys(reference).Order(StringComparer.Ordinal))) return false;
        var functionReference = reference;
        if (!propertyRefresh && canonical)
        {
            var applied = (await db.Database.GetAppliedMigrationsAsync(token)).ToHashSet(StringComparer.Ordinal);
            if (beforeAdvanceRent && applied.Contains("20261203000100_AdvanceRentPayment")) return false;
            if (applied.Contains("20261122000100_SettlementSePayCodes"))
                functionReference += "\n" + SettlementSePayCodesScript;
            if (applied.Contains("20261126000200_MainInitialPaymentNoFees"))
                functionReference += "\n" + MainInitialPaymentNoFeesScript;
            if (applied.Contains("20261126000200_SePayPaymentModes"))
                functionReference += "\n" + SePayPaymentModesScript;
            if (applied.Contains("20261126000300_SePayOwnerConnections"))
                functionReference += "\n" + SePayOwnerConnectionsScript;
            if (applied.Contains("20261129000100_DirectWorkOrderExecution"))
            {
                if (previousWorkOrderGuard) return false;
                functionReference += "\n" + DirectWorkOrderExecutionScript;
            }
            else if (previousWorkOrderGuard)
                functionReference += "\n" + PreviousWorkOrderGuardScript;
            if (!previousWorkOrderGuard && !beforeAdvanceRent && applied.Contains("20261203000100_AdvanceRentPayment"))
                functionReference += "\n" + AdvanceRentPaymentScript;
            if (!previousWorkOrderGuard && !beforeAdvanceRent && applied.Contains("20261209000100_AdvanceRentAnniversaryPeriods"))
                functionReference += "\n" + AdvanceRentAnniversaryScript;
        }
        // Verify the original append-only/invoice/payment/refresh protections, including their bodies.
        var functions = Regex.Matches(functionReference, @"CREATE(?: OR REPLACE)? FUNCTION ([a-z0-9_]+)\([^$]+?AS \$fn\$([\s\S]*?)\$fn\$;")
            .Cast<Match>().Where(f => !propertyRefresh || f.Groups[1].Value != "bhome24_work_order_guard")
            .GroupBy(f => f.Groups[1].Value, StringComparer.Ordinal).Select(g => g.Last()).ToArray();
        var actualFunctions = new Dictionary<string, string>(StringComparer.Ordinal);
        // Fetch required bodies together: serial remote catalog calls make every readiness probe
        // pay one network round trip per function. Keep the same strict body comparisons.
        await using (var query = new NpgsqlCommand("SELECT p.proname,p.prosrc FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname=ANY(@names)", connection, transaction))
        {
            query.Parameters.AddWithValue("names", functions.Select(f => f.Groups[1].Value).Distinct().ToArray());
            await using var reader = await query.ExecuteReaderAsync(token);
            while (await reader.ReadAsync(token))
                if (!actualFunctions.TryAdd(reader.GetString(0), reader.GetString(1))) return false;
        }
        foreach (var function in functions)
            if (!actualFunctions.TryGetValue(function.Groups[1].Value, out var actual) ||
                actual.Replace("\r\n", "\n", StringComparison.Ordinal).Trim() != function.Groups[2].Value.Replace("\r\n", "\n", StringComparison.Ordinal).Trim()) return false;
        var requiredTriggers = Regex.Matches(reference, @"(?m)^CREATE (?:CONSTRAINT )?TRIGGER ([a-z0-9_]+)").Select(m => m.Groups[1].Value).ToHashSet(StringComparer.Ordinal);
        if (propertyRefresh) requiredTriggers.Remove("work_order_consistent");
        await using (var query = new NpgsqlCommand("SELECT t.tgname FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND NOT t.tgisinternal AND t.tgenabled='O'", connection, transaction))
        {
            await using var reader = await query.ExecuteReaderAsync(token);
            while (await reader.ReadAsync(token)) requiredTriggers.Remove(reader.GetString(0));
        }
        if (requiredTriggers.Count != 0) return false;
        var requiredIndexes = Regex.Matches(reference, @"(?m)^CREATE (?:UNIQUE )?INDEX (?:IF NOT EXISTS )?([a-z0-9_]+)").Select(m => m.Groups[1].Value).ToHashSet(StringComparer.Ordinal);
        await using (var query = new NpgsqlCommand("SELECT indexname FROM pg_indexes WHERE schemaname='public'", connection, transaction))
        {
            await using var reader = await query.ExecuteReaderAsync(token);
            while (await reader.ReadAsync(token)) requiredIndexes.Remove(reader.GetString(0));
        }
        if (requiredIndexes.Count != 0) return false;
        await using (var query = new NpgsqlCommand("""
            SELECT count(*)=@table_count FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
            WHERE n.nspname='public' AND NOT t.tgisinternal AND t.tgname='no_business_truncate' AND t.tgenabled='O'
            """, connection, transaction))
        {
            query.Parameters.AddWithValue("table_count", expectedTables.Length);
            return (bool)(await query.ExecuteScalarAsync(token))!;
        }
    }

    internal static string[] ExpectedColumns(string reference)
    {
        var columns = new List<string>();
        foreach (Match table in Regex.Matches(reference, @"(?m)^CREATE TABLE (?:IF NOT EXISTS )?([a-z_]+) \(([\s\S]*?)^\);"))
            foreach (Match column in Regex.Matches(table.Groups[2].Value, @"(?m)^    ([a-z_]+) ([a-z]+(?:\([0-9,]+\))?(?:\[\])?)([^\r\n]*)"))
            {
                var type = column.Groups[2].Value.Replace("varchar", "character varying", StringComparison.Ordinal)
                    .Replace("timestamptz", "timestamp with time zone", StringComparison.Ordinal);
                var required = column.Groups[3].Value.Contains("NOT NULL", StringComparison.Ordinal) || column.Groups[3].Value.Contains("PRIMARY KEY", StringComparison.Ordinal);
                columns.Add($"{table.Groups[1].Value}.{column.Groups[1].Value}:{type}:{required}");
            }
        return columns.ToArray();
    }

    internal static string[] ExpectedForeignKeys(string reference)
    {
        var keys = new List<string>();
        foreach (Match table in Regex.Matches(reference, @"(?m)^CREATE TABLE (?:IF NOT EXISTS )?([a-z_]+) \(([\s\S]*?)^\);"))
        {
            foreach (Match column in Regex.Matches(table.Groups[2].Value, @"(?m)^    ([a-z_]+) [^\r\n]*?REFERENCES ([a-z_]+)\(([a-z_,]+)\)"))
                keys.Add($"{table.Groups[1].Value}({column.Groups[1].Value})->{column.Groups[2].Value}({column.Groups[3].Value})");
            foreach (Match composite in Regex.Matches(table.Groups[2].Value, @"FOREIGN KEY\(([a-z_,]+)\) REFERENCES ([a-z_]+)\(([a-z_,]+)\)"))
                keys.Add($"{table.Groups[1].Value}({composite.Groups[1].Value})->{composite.Groups[2].Value}({composite.Groups[3].Value})");
        }
        foreach (Match alter in Regex.Matches(reference, @"ALTER TABLE ([a-z_]+) ADD CONSTRAINT [a-z_]+ FOREIGN KEY\(([a-z_,]+)\) REFERENCES ([a-z_]+)\(([a-z_,]+)\)"))
            keys.Add($"{alter.Groups[1].Value}({alter.Groups[2].Value})->{alter.Groups[3].Value}({alter.Groups[4].Value})");
        return keys.ToArray();
    }

    private static string ReadScript(string resource = "BHome.Compact24.Schema.sql")
    {
        using var stream = typeof(Compact24Schema).Assembly.GetManifestResourceStream(resource)!;
        using var reader = new StreamReader(stream); return reader.ReadToEnd();
    }
}
