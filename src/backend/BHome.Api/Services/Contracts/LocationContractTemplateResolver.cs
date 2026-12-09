using System.Security.Cryptography;
using System.Text;
using BHome.Application.Contracts;
using BHome.Application.IdentityAccess;
using BHome.Application.Storage;
using BHome.Domain.IdentityAccess;
using BHome.Domain.TenantContracts;
using BHome.Infrastructure.Contracts.TemplateEngine;
using BHome.Infrastructure.Persistence.Compact24;
using Microsoft.EntityFrameworkCore;

namespace BHome.Infrastructure.Contracts;

/// <summary>Resolves a location's confirmed template, using the immutable bundled default only when no assignment exists.</summary>
public sealed class LocationContractTemplateResolver(Compact24DbContext db, IObjectStorage storage,
    ICurrentUser user, ResourceAccess access)
{
    private const int MaxDefaultBytes = 5 * 1024 * 1024;
    private Guid Owner
    {
        get
        {
            if (user.UserId is not { } id || id == Guid.Empty) throw new ContractException(401, "authentication_required");
            if (!user.IsInRole(Roles.Owner)) throw new ContractException(403, "contract_template_owner_required");
            return id;
        }
    }
    private static ContractKind Kind(string type) => type switch
    {
        "Main" => ContractKind.Main,
        "Holding" => ContractKind.Holding,
        _ => throw ContractException.Invalid("contract_template_type_invalid")
    };
    private static Guid DefaultId(string type) => new(SHA256.HashData(Encoding.UTF8.GetBytes("bhome-default-contract-template:" + type)).AsSpan(0, 16));
    private static string DefaultResource(string type) => $"BHome.Contracts.Dynamic.{type.ToLowerInvariant()}-standard-v1.docx";
    private static string Hash(byte[] bytes) => Convert.ToHexString(SHA256.HashData(bytes));

    public async Task<TemplateResolveView> ResolveAsync(Guid locationId, string type, CancellationToken token)
    {
        return await ResolveCoreAsync(locationId, type, Owner, [Roles.Owner], token);
    }
    internal Task<TemplateResolveView> ResolveMainWorkflowAsync(Guid locationId, Guid owner, CancellationToken token) =>
        ResolveCoreAsync(locationId, "Main", owner, [Roles.Owner, Roles.Staff], token);
    internal Task<TemplateResolveView> ResolveWorkflowAsync(Guid locationId, string type, Guid owner, CancellationToken token) => ResolveCoreAsync(locationId, type, owner, [Roles.Owner, Roles.Staff], token);
    private async Task<TemplateResolveView> ResolveCoreAsync(Guid locationId, string type, Guid owner, string[] roles, CancellationToken token)
    {
        var kind = Kind(type);
        if (user.UserId is null || !await access.CanAccessAsync(new(locationId, null), roles, token)) throw ContractException.Missing();
        var activeLocation = await db.Database.SqlQuery<bool>($"SELECT EXISTS(SELECT 1 FROM public.locations WHERE id={locationId} AND is_active) AS \"Value\"").SingleAsync(token);
        if (!activeLocation) throw ContractException.Missing();
        var assignment = await db.Database.SqlQuery<AssignmentRow>($"""
            SELECT location_id AS "LocationId",contract_type AS "ContractType",template_version_id AS "TemplateVersionId",owner_id AS "OwnerId",revision AS "Revision"
            FROM bhome_templates.assignments WHERE location_id={locationId} AND contract_type={type}
            """).SingleOrDefaultAsync(token);
        if (assignment is null)
        {
            var bytes = await DefaultBytesAsync(type, token);
            var issues = new DocxTemplateValidator().Validate(bytes, kind);
            if (!issues.IsValid) throw new ContractException(503, "contract_template_default_invalid");
            return new(locationId, type, DefaultId(type), Hash(bytes), true, 0,
                type.ToLowerInvariant() + "-standard-v1.docx", bytes.LongLength);
        }
        if (assignment.OwnerId != owner) throw ContractException.Missing();
        var version = await db.Database.SqlQuery<ResolvedVersion>($"""
            SELECT v.id AS "Id",t.contract_type AS "ContractType",v.status AS "Status",v.storage_key AS "StorageKey",
              v.original_filename AS "OriginalFileName",v.file_size AS "FileSize",v.sha256 AS "Sha256",v.validation::text AS "ValidationJson"
            FROM bhome_templates.versions v JOIN bhome_templates.templates t ON t.id=v.template_id
            WHERE v.id={assignment.TemplateVersionId} AND t.owner_id={owner}
            """).SingleOrDefaultAsync(token) ?? throw ContractException.Missing();
        if (version.Status != "Confirmed" || version.ContractType != type)
            throw ContractException.Conflict("contract_template_assignment_invalid");
        var storedIssues = System.Text.Json.JsonSerializer.Deserialize<TemplateIssue[]>(version.ValidationJson,
            new System.Text.Json.JsonSerializerOptions(System.Text.Json.JsonSerializerDefaults.Web)) ?? [];
        // Confirmation already requires acknowledgement of every warning and
        // binds it to the source/preview hashes. Retain the blocking-issue guard;
        // actual contract data is checked separately by the binding renderer.
        if (storedIssues.Any(issue => issue.Blocking || issue.Severity == "Error"))
            throw ContractException.Conflict("contract_template_assignment_invalid");
        var bytesStored = await ReadVerifiedAsync(version.StorageKey, version.FileSize, version.Sha256, token);
        var currentIssues = new DocxTemplateValidator().Validate(bytesStored, kind);
        if (!currentIssues.IsValid) throw ContractException.Conflict("contract_template_assignment_invalid");
        return new(locationId, type, assignment.TemplateVersionId, version.Sha256, false, assignment.Revision,
            version.OriginalFileName, version.FileSize);
    }

    private static async Task<byte[]> DefaultBytesAsync(string type, CancellationToken token)
    {
        await using var stream = typeof(DocxTemplateValidator).Assembly.GetManifestResourceStream(DefaultResource(type))
            ?? throw new ContractException(503, "contract_template_default_unavailable");
        using var output = new MemoryStream(); await stream.CopyToAsync(output, token);
        if (output.Length is <= 0 or > MaxDefaultBytes) throw new ContractException(503, "contract_template_default_invalid");
        return output.ToArray();
    }

    private async Task<byte[]> ReadVerifiedAsync(string key, long length, string expectedHash, CancellationToken token)
    {
        if (length is <= 0 or > 5 * 1024 * 1024) throw ContractException.Conflict("contract_template_integrity_failed");
        using var output = new MemoryStream((int)length); await storage.CopyToAsync(key, output, token);
        var bytes = output.ToArray();
        bool matches;
        try { matches = bytes.LongLength == length && CryptographicOperations.FixedTimeEquals(SHA256.HashData(bytes), Convert.FromHexString(expectedHash)); }
        catch (FormatException) { matches = false; }
        if (!matches) throw ContractException.Conflict("contract_template_integrity_failed");
        return bytes;
    }
    private sealed record AssignmentRow(Guid LocationId, string ContractType, Guid TemplateVersionId, Guid OwnerId, int Revision);
    private sealed record ResolvedVersion(Guid Id, string ContractType, string Status, string StorageKey,
        string OriginalFileName, long FileSize, string Sha256, string ValidationJson);
}
