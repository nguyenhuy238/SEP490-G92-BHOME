using System.Security.Cryptography;
using System.Text.Json;
using BHome.Application.Contracts;
using BHome.Application.IdentityAccess;
using BHome.Application.Storage;
using BHome.Application.Ocr;
using BHome.Domain.IdentityAccess;
using BHome.Domain.TenantContracts;
using BHome.Infrastructure.Contracts.TemplateEngine;
using BHome.Infrastructure.Persistence;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;

namespace BHome.Infrastructure.Contracts;

// Internal workflow adapter. Management authorization remains Owner-only.
public sealed class DynamicMainTemplateBinding(BHomePersistenceContext db, IObjectStorage storage,
    ICurrentUser user, ResourceAccess access, IConfiguration configuration, IIdentityProtection protection, TimeProvider clock, IServiceProvider services) : IDynamicContractTemplateBinding
{
    public bool Enabled => configuration.GetValue<bool>("MainDraft:DynamicTemplates:Enabled") &&
        configuration.GetValue<bool>("MainDraft:DynamicTemplates:OwnerLegalContentApproved");
    public bool HoldingEnabled => configuration.GetValue<bool>("HoldingDraft:DynamicTemplates:Enabled") && configuration.GetValue<bool>("HoldingDraft:DynamicTemplates:OwnerLegalContentApproved");
    public sealed record Binding(Guid TemplateId, Guid TemplateVersionId, int TemplateVersionNumber, string TemplateHash,
        int CatalogVersion, int RendererVersion, string TemplateSource, Guid LocationId, DateOnly DocumentDate, string ContractType = "Main");
    public async Task<Binding?> ReadAsync(Guid contractId, CancellationToken token)
    {
        if (!await db.Database.SqlQuery<bool>($"SELECT to_regclass('bhome_templates.main_bindings') IS NOT NULL AS \"Value\"").SingleAsync(token))
        {
            if (Enabled || HoldingEnabled) throw new ContractException(503, "main_template_binding_migration_required");
            return null;
        }
        return await db.Database.SqlQuery<Stored>($"SELECT binding::text AS \"Json\" FROM bhome_templates.main_bindings WHERE contract_id={contractId}")
            .Select(x => x.Json).SingleOrDefaultAsync(token) is { } json ? JsonSerializer.Deserialize<Binding>(json) : null;
    }
    public async Task<string?> ReadTemplateHashAsync(Guid contractId, CancellationToken token) =>
        (await ReadAsync(contractId, token))?.TemplateHash;
    public async Task<bool> HasAssignedTemplateAsync(Guid locationId, ContractKind kind, CancellationToken token)
    {
        var exists = await db.Database.SqlQuery<bool>($"SELECT to_regclass('bhome_templates.main_bindings') IS NOT NULL AS \"Value\"").SingleAsync(token);
        if (!exists) return false;
        return await db.Database.SqlQuery<bool>($"SELECT EXISTS(SELECT 1 FROM bhome_templates.assignments WHERE location_id={locationId} AND contract_type={kind.ToString()}) AS \"Value\"").SingleAsync(token);
    }
    public async Task BindAsync(Contract contract, Guid locationId, MainDraftRenderData render, CancellationToken token, bool allowNew = true)
    {
        await BindCoreAsync(contract, locationId, Presentation(contract, render, DateOnly.FromDateTime(clock.GetUtcNow().ToOffset(TimeSpan.FromHours(7)).DateTime)), token, allowNew);
    }
    public Task BindHoldingAsync(Contract contract, Guid locationId, BHome.Application.Contracts.LessorProfile owner, BHome.Application.Ocr.IdentityConfirmation tenant, string? phone, CancellationToken token) =>
        BindCoreAsync(contract, locationId, ContractTemplateData.Holding(contract, owner, tenant, phone), token, true);
    private async Task BindCoreAsync(Contract contract, Guid locationId, IReadOnlyDictionary<string, object?> supplied, CancellationToken token, bool allowNew)
    {
        var kind = contract.Kind; var type = kind.ToString(); var enabled = kind == ContractKind.Main ? Enabled : HoldingEnabled;
        var prior = await ReadAsync(contract.Id, token);
        if (prior is null && (!enabled || !allowNew)) return;
        if (kind is not (ContractKind.Main or ContractKind.Holding) || user.UserId is not { } actor ||
            !await access.CanAccessAsync(new(locationId, null), [Roles.Owner, Roles.Staff], token)) throw ContractException.Missing();
        if (prior is not null)
        {
            if (prior.LocationId != locationId || prior.ContractType != type ||
                kind != ContractKind.Main || contract.Status != ContractStatus.Draft || contract.Signatures.Count != 0)
                throw ContractException.Conflict("contract_template_binding_immutable");
            await CaptureValuesAsync(contract, supplied, prior, token);
            return;
        }
        await db.Database.ExecuteSqlInterpolatedAsync($"SELECT pg_advisory_xact_lock(hashtextextended({$"contract-template:{locationId:D}:{type}"},0))", token);
        _ = await services.GetRequiredService<LocationContractTemplateResolver>().ResolveWorkflowAsync(locationId, type, contract.OwnerSignerId, token);
        var assigned = await db.Database.SqlQuery<Candidate>($"""
            SELECT t.id AS "TemplateId",v.id AS "VersionId",v.version_number AS "VersionNumber",v.sha256 AS "Hash",v.storage_key AS "Key",v.file_size AS "Size"
            FROM bhome_templates.assignments a JOIN bhome_templates.versions v ON v.id=a.template_version_id
            JOIN bhome_templates.templates t ON t.id=v.template_id
            WHERE a.location_id={locationId} AND a.contract_type={type} AND a.owner_id={contract.OwnerSignerId}
              AND t.owner_id={contract.OwnerSignerId} AND t.contract_type={type} AND v.status='Confirmed'
            """).SingleOrDefaultAsync(token);
        var anyAssignment = await db.Database.SqlQuery<bool>($"SELECT EXISTS(SELECT 1 FROM bhome_templates.assignments WHERE location_id={locationId} AND contract_type={type}) AS \"Value\"").SingleAsync(token);
        if (assigned is null && anyAssignment) throw ContractException.Conflict("contract_template_assignment_invalid");
        var bytes = assigned is null ? await DefaultAsync(type, token) : await StoredAsync(assigned.Key, assigned.Size, assigned.Hash, token);
        var validation = new DocxTemplateValidator().Validate(bytes, kind);
        if (!validation.IsValid) throw ContractException.Conflict("contract_template_" + validation.Errors[0].Code);
        var defaultId = new Guid(SHA256.HashData(System.Text.Encoding.UTF8.GetBytes("bhome-default-contract-template:" + type)).AsSpan(0, 16));
        var binding = new Binding(assigned?.TemplateId ?? defaultId, assigned?.VersionId ?? defaultId, assigned?.VersionNumber ?? SystemContractTemplates.Version(type),
            Hash(bytes), 1, 1, assigned is null ? "SystemDefault" : "Custom", locationId, DateOnly.FromDateTime(clock.GetUtcNow().ToOffset(TimeSpan.FromHours(7)).DateTime), type);
        var values = supplied;
        ValidatePresentation(bytes, values, kind);
        var json = JsonSerializer.Serialize(binding); var state = Encode(contract, values);
        await db.Database.ExecuteSqlInterpolatedAsync($"INSERT INTO bhome_templates.main_bindings(contract_id,owner_id,binding,render_state,recorded_by) VALUES({contract.Id},{contract.OwnerSignerId},CAST({json} AS jsonb),{state},{actor})", token);
    }
    private static IReadOnlyDictionary<string, object?> Presentation(Contract contract, MainDraftRenderData render, DateOnly date)
    {
        var values = new Dictionary<string, object?>(ContractTemplateData.ForMain(render, date));
        if (contract.HoldingContractId is not null)
        {
            // Same persisted allocation and remaining-security-deposit formula used by ContractService.
            var charges = (ContractChargeRows)values["Charges.Additional"]!;
            var culture = System.Globalization.CultureInfo.GetCultureInfo("vi-VN");
            values["Charges.Additional"] = charges.WithSupplementary(
                $"Tiền giữ chỗ đã cấn trừ: {contract.AppliedHoldingDeposit.ToString("#,0", culture)} đ.",
                $"Tiền cọc còn phải thanh toán: {(contract.RequiredDeposit - contract.AppliedHoldingDeposit).ToString("#,0", culture)} đ.");
        }
        return values;
    }
    private string Encode(Contract contract, IReadOnlyDictionary<string, object?> values)
    {
        var plain = EncodeRenderValues(values);
        try { return JsonSerializer.Serialize(protection.Encrypt(plain, new(contract.OwnerSignerId, contract.Id))); }
        finally { CryptographicOperations.ZeroMemory(plain); }
    }
    private async Task CaptureValuesAsync(Contract contract, IReadOnlyDictionary<string, object?> supplied, Binding binding, CancellationToken token)
    {
        var values = new Dictionary<string, object?>(supplied); values["Document.Date"] = binding.DocumentDate;
        ValidatePresentation(await SourceAsync(binding, token), values, contract.Kind);
        var state = Encode(contract, values);
        var changed = await db.Database.ExecuteSqlInterpolatedAsync($"UPDATE bhome_templates.main_bindings SET render_state={state} WHERE contract_id={contract.Id} AND owner_id={contract.OwnerSignerId}", token);
        if (changed != 1) throw ContractException.Conflict("contract_template_binding_immutable");
    }
    private static void ValidatePresentation(byte[] source, IReadOnlyDictionary<string, object?> values, ContractKind kind)
    {
        try { _ = new DocxPlaceholderProcessor().Process(source, kind, values); }
        catch (TemplateEngineException error) { throw ContractException.Conflict("contract_template_" + error.Errors[0].Code); }
    }
    internal async Task<ProcessedDocx?> ProcessAsync(MainDraftRenderData render, CancellationToken token)
    {
        return await ProcessContractAsync(render.Contract, render.SigningReview, token, render.State);
    }
    internal async Task<ProcessedDocx?> ProcessContractAsync(Contract contract, bool signingReview, CancellationToken token, MainDraftState? draftState = null)
    {
        var binding = await ReadAsync(contract.Id, token); if (binding is null) return null;
        if (binding.ContractType != contract.Kind.ToString()) throw ContractException.Conflict("contract_template_type_invalid");
        var encoded = await db.Database.SqlQuery<string>($"SELECT render_state AS \"Value\" FROM bhome_templates.main_bindings WHERE contract_id={contract.Id}").SingleAsync(token);
        var plain = protection.Decrypt(JsonSerializer.Deserialize<EncryptedIdentity>(encoded)!, new(contract.OwnerSignerId, contract.Id));
        Dictionary<string, object?> values;
        try
        {
            values = DecodeRenderValues(plain);
        }
        finally { CryptographicOperations.ZeroMemory(plain); }
        if (draftState is not null && contract.DraftMetadata != "{}" && JsonSerializer.Serialize(draftState.Household) !=
            JsonSerializer.Serialize((values.GetValueOrDefault("Occupants.Names") as ContractHouseholdRows)?.Snapshot))
            throw ContractException.Conflict("draft_configuration_changed_save_again");
        if (contract.Kind == ContractKind.Main) values["Document.DraftNotice"] = signingReview ? "" : $"BẢN NHÁP – {contract.Id}";
        try { return new DocxPlaceholderProcessor().Process(await SourceAsync(binding, token), contract.Kind, values); }
        catch (TemplateEngineException error) { throw ContractException.Conflict("contract_template_" + error.Errors[0].Code); }
    }
    internal static byte[] EncodeRenderValues(IReadOnlyDictionary<string, object?> values) =>
        JsonSerializer.SerializeToUtf8Bytes(values.ToDictionary(x => x.Key,
            x => x.Key == "Charges.Additional" && x.Value is ContractChargeRows charges ? (object)charges.Snapshot() :
                x.Key == "Occupants.Names" && x.Value is ContractHouseholdRows household ? household.Snapshot : x.Value));

    internal static Dictionary<string, object?> DecodeRenderValues(byte[] plain)
    {
        try
        {
            var parsed = JsonSerializer.Deserialize<Dictionary<string, JsonElement>>(plain) ?? throw new JsonException();
            return parsed.ToDictionary(x => x.Key, x => Value(x.Key, x.Value));
        }
        catch (Exception error) when (error is JsonException or InvalidOperationException or FormatException or ArgumentException)
        { throw ContractException.Conflict("contract_template_render_state_invalid"); }
    }

    private static object? Value(string key, JsonElement value)
    {
        if (value.ValueKind == JsonValueKind.Null) return null;
        if (key == "Occupants.Names" && value.ValueKind == JsonValueKind.Object)
        {
            var snapshot = value.Deserialize<ContractHouseholdSnapshot>() ?? throw new JsonException();
            var rows = new ContractHouseholdRows(snapshot);
            if (!rows.IsValid) throw new JsonException();
            return rows;
        }
        if (key == "Charges.Additional" && value.ValueKind == JsonValueKind.Object)
        {
            var snapshot = value.Deserialize<ContractChargeRowsSnapshot>();
            if (snapshot is not { Version: 1, Rows: not null, SupplementaryLines: not null }) throw new JsonException();
            var charges = new ContractChargeRows(snapshot.Rows, snapshot.SupplementaryLines);
            if (!charges.IsValid) throw new JsonException();
            return charges;
        }
        return (ContractPlaceholderCatalog.Find(key) ?? throw new JsonException()).Type switch
        {
            PlaceholderType.Currency => value.GetDecimal(),
            PlaceholderType.Date => key == "Holding.ExpiresAt"
                ? value.TryGetDateTimeOffset(out var expiry) ? (object)expiry : value.GetString()
                : value.Deserialize<DateOnly>(),
            PlaceholderType.List => value.Deserialize<string[]>(),
            _ => value.ValueKind == JsonValueKind.String ? value.GetString() : value.ToString()
        };
    }
    public async Task<byte[]> SourceAsync(Binding binding, CancellationToken token)
    {
        if (binding.CatalogVersion != 1 || binding.RendererVersion != 1) throw ContractException.Conflict("contract_template_renderer_version_unsupported");
        var type = binding.ContractType;
        byte[] bytes;
        if (binding.TemplateSource == "SystemDefault") bytes = await SystemContractTemplates.ReadAsync(type, token, binding.TemplateVersionNumber);
        else
        {
            var row = await db.Database.SqlQuery<Candidate>($"""
                SELECT t.id AS "TemplateId",v.id AS "VersionId",v.version_number AS "VersionNumber",v.sha256 AS "Hash",v.storage_key AS "Key",v.file_size AS "Size"
                FROM bhome_templates.versions v JOIN bhome_templates.templates t ON t.id=v.template_id
                WHERE v.id={binding.TemplateVersionId} AND t.id={binding.TemplateId} AND t.contract_type={type} AND v.status IN ('Confirmed','Archived')
                """).SingleOrDefaultAsync(token) ?? throw ContractException.Conflict("contract_template_bound_version_missing");
            if (row.Hash != binding.TemplateHash || row.VersionNumber != binding.TemplateVersionNumber) throw ContractException.Conflict("contract_template_integrity_failed");
            bytes = await StoredAsync(row.Key, row.Size, row.Hash, token);
        }
        if (Hash(bytes) != binding.TemplateHash) throw ContractException.Conflict("contract_template_integrity_failed");
        return bytes;
    }
    private static string Hash(byte[] bytes) => Convert.ToHexString(SHA256.HashData(bytes));
    private async Task<byte[]> StoredAsync(string key, long length, string hash, CancellationToken token)
    {
        using var output = new MemoryStream();
        try { await storage.CopyToAsync(key, output, token); } catch (FileNotFoundException) { throw ContractException.Conflict("contract_template_file_missing"); }
        var bytes = output.ToArray(); if (bytes.Length != length || Hash(bytes) != hash) throw ContractException.Conflict("contract_template_integrity_failed"); return bytes;
    }
    private static async Task<byte[]> DefaultAsync(string type, CancellationToken token)
    {
        return await SystemContractTemplates.ReadAsync(type, token);
    }
    private sealed record Stored(string Json);
    private sealed record Candidate(Guid TemplateId, Guid VersionId, int VersionNumber, string Hash, string Key, long Size);
}
