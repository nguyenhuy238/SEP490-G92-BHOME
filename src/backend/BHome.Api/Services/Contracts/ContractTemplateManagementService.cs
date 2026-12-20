using System.IO.Compression;
using System.Security.Cryptography;
using System.Text.Json;
using BHome.Application.Contracts;
using BHome.Application.IdentityAccess;
using BHome.Application.Storage;
using BHome.Domain.IdentityAccess;
using BHome.Domain.TenantContracts;
using BHome.Infrastructure.Contracts.TemplateEngine;
using BHome.Infrastructure.IdentityAccess;
using BHome.Infrastructure.Persistence.Compact24;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;
using Npgsql;

namespace BHome.Infrastructure.Contracts;

// Isolated management workflow. Deliberately not used by either production renderer in Phase 3.
public sealed class ContractTemplateManagementService(Compact24DbContext db, IObjectStorage storage,
    ICurrentUser user, ResourceAccess access, IConfiguration configuration, TimeProvider clock,
    ILogger<ContractTemplateManagementService> logger, LocationContractTemplateResolver resolver)
{
    private const string DocxType = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    private const string PdfType = "application/pdf";
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private Guid Actor
    {
        get
        {
            if (user.UserId is not { } id || id == Guid.Empty) throw new ContractException(401, "authentication_required");
            if (!user.IsInRole(Roles.Owner)) throw new ContractException(403, "contract_template_owner_required");
            return id;
        }
    }

    private static ContractKind Kind(string value) => value switch
    {
        "Main" => ContractKind.Main,
        "Holding" => ContractKind.Holding,
        _ => throw ContractException.Invalid("contract_template_type_invalid")
    };
    private static string SafeName(string value)
    {
        var name = Path.GetFileName(value ?? "").Trim();
        if (name.Length is < 1 or > 150 || name.Contains('/') || name.Contains('\\') || name.Any(char.IsControl))
            throw ContractException.Invalid("contract_template_filename_invalid");
        return name;
    }
    private static string Hash(byte[] bytes) => Convert.ToHexString(SHA256.HashData(bytes));
    private static Guid DefaultId(string type) => new(SHA256.HashData(System.Text.Encoding.UTF8.GetBytes("bhome-default-contract-template:" + type)).AsSpan(0, 16));
    private static string DefaultResource(string type) => SystemContractTemplates.Resource(type);

    private async Task RequireLocation(Guid locationId, CancellationToken token)
    {
        _ = Actor;
        if (!await access.CanAccessAsync(new(locationId, null), [Roles.Owner], token)) throw ContractException.Missing();
        var exists = await db.Database.SqlQuery<bool>($"SELECT EXISTS(SELECT 1 FROM public.locations WHERE id={locationId} AND is_active) AS \"Value\"").SingleAsync(token);
        if (!exists) throw ContractException.Missing();
    }

    private static async Task<byte[]> ReadBoundedAsync(Stream source, CancellationToken token)
    {
        using var target = new MemoryStream();
        var buffer = new byte[81920];
        while (true)
        {
            var count = await source.ReadAsync(buffer, token);
            if (count == 0) break;
            if (target.Length + count > DocxTemplateValidator.MaxUploadBytes) throw ContractException.Invalid("docx_upload_too_large");
            await target.WriteAsync(buffer.AsMemory(0, count), token);
        }
        if (target.Length == 0) throw ContractException.Invalid("docx_file_empty");
        return target.ToArray();
    }

    private static IReadOnlyList<TemplateIssue> Validate(byte[] bytes, ContractKind kind) =>
        new DocxTemplateValidator().Validate(bytes, kind).Errors
            .Select(x => new TemplateIssue(x.Code, x.Message, x.Placeholder, x.Part)).ToArray();

    private static void RequireSafeTemplate(byte[] bytes, ContractKind kind)
    {
        var validation = new DocxTemplateValidator().Validate(bytes, kind);
        if (!validation.IsValid) throw ContractException.Conflict("contract_template_" + validation.Errors[0].Code);
    }

    internal static (byte[] Bytes, IReadOnlyList<TemplateIssue> Issues) PrepareUpload(byte[] source, ContractKind kind)
    {
        // Preserve already-valid templates byte-for-byte (including their integrity hashes).
        var existing = Validate(source, kind);
        var result = new DocxTemplateRecognitionEngine().Analyze(source, kind);
        // Valid canonical tokens do not prove that additional unsupported blanks are safe.
        if (existing.Count == 0 && result.IsValid && result.RecognitionIssues.Count == 0 &&
            DocumentRecognitionPolicy.Text(source) == DocumentRecognitionPolicy.Text(result.NormalizedDocx)) return (source, existing);
        var issues = result.Validation.Errors.Select(error =>
        {
            var label = error.Placeholder is null ? null : ContractPlaceholderAliases.Presentation(error.Placeholder)?.Label;
            return error.Code == "placeholder_required"
                ? new TemplateIssue("recognition_field_missing", "BHOME chưa xác định được vùng điền an toàn cho thông tin bắt buộc này. Chưa thể xác nhận mẫu.", label ?? error.Placeholder, error.Part, error.Placeholder)
                : new TemplateIssue(error.Code, error.Message, label ?? error.Placeholder, error.Part, error.Placeholder);
        }).Concat(result.RecognitionIssues.Select(issue => new TemplateIssue(issue.Code, issue.Message, null, issue.Part,
            issue.Field, issue.Severity, issue.Blocking, issue.OriginalText is null || issue.Order is null ? null :
                new TemplateIssueSource(issue.OriginalText, issue.Order.Value, issue.Start, issue.End, issue.Table, issue.Row, issue.Column, issue.Section, issue.Reason)))).ToArray();
        // Never persist a partly rewritten document when interpretation is ambiguous.
        return (result.IsValid ? result.NormalizedDocx : source, issues);
    }

    public async Task<ManagedContractTemplateView> CreateAsync(string type, string name, string fileName,
        Stream content, CancellationToken token)
    {
        var owner = Actor; var kind = Kind(type); name = SafeName(name); fileName = SafeName(fileName);
        if (!fileName.EndsWith(".docx", StringComparison.OrdinalIgnoreCase)) throw ContractException.Invalid("docx_format_invalid");
        var original = await ReadBoundedAsync(content, token);
        var (bytes, issues) = PrepareUpload(original, kind);
        var report = JsonSerializer.Serialize(TemplateRecognitionReport.Build(new DocxTemplateRecognitionEngine().Analyze(original, kind), kind), Json);
        var templateId = Guid.NewGuid(); var versionId = Guid.NewGuid(); var now = clock.GetUtcNow();
        var key = $"contract-templates/{owner:N}/{templateId:N}/{versionId:N}/source.docx";
        var previewKey = $"contract-templates/{owner:N}/{templateId:N}/{versionId:N}/preview.pdf";
        var status = issues.All(issue => !issue.Blocking) ? "Validated" : "Draft";
        var uploaded = false;
        try
        {
            await storage.PutAsync(key + ".original", new MemoryStream(original, writable: false), original.Length, DocxType, token);
            await storage.PutAsync(key, new MemoryStream(bytes, writable: false), bytes.Length, DocxType, token); uploaded = true;
            await using var tx = await db.Database.BeginTransactionAsync(token);
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                INSERT INTO bhome_templates.templates(id,owner_id,name,contract_type,status,created_at,updated_at)
                VALUES({templateId},{owner},{name},{type},'Active',{now},{now})
                """, token);
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                INSERT INTO bhome_templates.versions(id,template_id,version_number,original_filename,storage_key,file_size,sha256,validation,status,preview_key,created_at,history)
                VALUES({versionId},{templateId},1,{fileName},{key},{bytes.LongLength},{Hash(bytes)},CAST({JsonSerializer.Serialize(issues, Json)} AS jsonb),{status},{previewKey},{now},
                  jsonb_build_array(jsonb_build_object('action','Uploaded','actorId',{owner},'at',{now},'status',{status},'recognition',CAST({report} AS jsonb),'originalHash',{Hash(original)},'originalSize',{original.LongLength})))
                """, token);
            await AuditAsync(owner, "ContractTemplateCreated", templateId, now, token);
            await tx.CommitAsync(token);
        }
        catch
        {
            await CleanupObjectAsync(key + ".original", token);
            if (uploaded) await CleanupObjectAsync(key, token);
            throw;
        }
        return await GetAsync(templateId, token);
    }

    public async Task<ContractTemplateVersionView> AddVersionAsync(Guid templateId, string fileName, Stream content, CancellationToken token)
    {
        var owner = Actor; fileName = SafeName(fileName);
        if (!fileName.EndsWith(".docx", StringComparison.OrdinalIgnoreCase)) throw ContractException.Invalid("docx_format_invalid");
        var template = await ReadTemplateOwnerAsync(templateId, owner, token);
        var kind = Kind(template.Type); var original = await ReadBoundedAsync(content, token);
        var (bytes, issues) = PrepareUpload(original, kind);
        var report = JsonSerializer.Serialize(TemplateRecognitionReport.Build(new DocxTemplateRecognitionEngine().Analyze(original, kind), kind), Json);
        var versionId = Guid.NewGuid(); var now = clock.GetUtcNow();
        var key = $"contract-templates/{owner:N}/{templateId:N}/{versionId:N}/source.docx";
        var previewKey = $"contract-templates/{owner:N}/{templateId:N}/{versionId:N}/preview.pdf";
        var status = issues.All(issue => !issue.Blocking) ? "Validated" : "Draft"; var uploaded = false;
        try
        {
            await storage.PutAsync(key + ".original", new MemoryStream(original, writable: false), original.Length, DocxType, token);
            await storage.PutAsync(key, new MemoryStream(bytes, writable: false), bytes.Length, DocxType, token); uploaded = true;
            await using var tx = await db.Database.BeginTransactionAsync(token);
            _ = await db.Database.SqlQuery<Guid>($"SELECT id AS \"Value\" FROM bhome_templates.templates WHERE id={templateId} AND owner_id={owner} FOR UPDATE").SingleAsync(token);
            var version = await db.Database.SqlQuery<int>($"SELECT COALESCE(MAX(version_number),0)+1 AS \"Value\" FROM bhome_templates.versions WHERE template_id={templateId}").SingleAsync(token);
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                INSERT INTO bhome_templates.versions(id,template_id,version_number,original_filename,storage_key,file_size,sha256,validation,status,preview_key,created_at,history)
                VALUES({versionId},{templateId},{version},{fileName},{key},{bytes.LongLength},{Hash(bytes)},CAST({JsonSerializer.Serialize(issues, Json)} AS jsonb),{status},{previewKey},{now},
                  jsonb_build_array(jsonb_build_object('action','Uploaded','actorId',{owner},'at',{now},'status',{status},'recognition',CAST({report} AS jsonb),'originalHash',{Hash(original)},'originalSize',{original.LongLength})))
                """, token);
            await db.Database.ExecuteSqlInterpolatedAsync($"UPDATE bhome_templates.templates SET updated_at={now} WHERE id={templateId} AND owner_id={owner}", token);
            await AuditAsync(owner, "ContractTemplateVersionUploaded", versionId, now, token);
            await tx.CommitAsync(token);
        }
        catch { await CleanupObjectAsync(key + ".original", token); if (uploaded) await CleanupObjectAsync(key, token); throw; }
        return (await VersionsAsync(templateId, token)).Single(x => x.Id == versionId);
    }

    public async Task<IReadOnlyList<ManagedContractTemplateView>> ListAsync(string? type, CancellationToken token)
    {
        var owner = Actor;
        if (type is not null) _ = Kind(type);
        var rows = await db.Database.SqlQuery<TemplateListRow>($"""
            SELECT t.id AS "Id",t.name AS "Name",t.contract_type AS "ContractType",t.status AS "Status",t.created_at AS "CreatedAt"
            FROM bhome_templates.templates t WHERE t.owner_id={owner} AND ({type}::text IS NULL OR t.contract_type={type})
            ORDER BY t.created_at DESC,t.id
            """).ToArrayAsync(token);
        var result = new List<ManagedContractTemplateView>(rows.Length);
        foreach (var row in rows)
        {
            var versions = await VersionsAsync(row.Id, token);
            if (versions.Count > 0) result.Add(new(row.Id, row.Name, row.ContractType, row.Status, row.CreatedAt, versions));
        }
        return result;
    }
    public async Task<ManagedContractTemplateView> GetAsync(Guid templateId, CancellationToken token)
    {
        var row = await ReadTemplateOwnerAsync(templateId, Actor, token);
        return new(row.Id, row.Name, row.Type, row.Status, row.CreatedAt, await VersionsAsync(templateId, token));
    }
    public async Task<IReadOnlyList<ContractTemplateVersionView>> VersionsAsync(Guid templateId, CancellationToken token)
    {
        var owner = Actor;
        _ = await ReadTemplateOwnerAsync(templateId, owner, token);
        var rows = await db.Database.SqlQuery<VersionListRow>($"""
            SELECT v.id AS "Id",v.template_id AS "TemplateId",v.version_number AS "VersionNumber",v.original_filename AS "OriginalFileName",
              v.file_size AS "FileSize",v.sha256 AS "Sha256",v.status AS "Status",v.validation::text AS "ValidationJson",
              v.preview_hash AS "PreviewHash",v.created_at AS "CreatedAt",v.confirmed_at AS "ConfirmedAt"
            FROM bhome_templates.versions v JOIN bhome_templates.templates t ON t.id=v.template_id
            WHERE t.id={templateId} AND t.owner_id={owner}
              AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(v.history) h WHERE h->>'action'='RemovedFromLibrary')
            ORDER BY v.version_number DESC
            """).ToArrayAsync(token);
        return rows.Select(x => new ContractTemplateVersionView(x.Id, x.TemplateId, x.VersionNumber, x.OriginalFileName,
            x.FileSize, x.Sha256, x.Status, JsonSerializer.Deserialize<TemplateIssue[]>(x.ValidationJson, Json) ?? [],
            x.PreviewHash, x.CreatedAt, x.ConfirmedAt)).ToArray();
    }

    public Task<IReadOnlyList<TemplatePlaceholderView>> CatalogAsync(string type, CancellationToken token)
    {
        _ = Actor; var kind = Kind(type); token.ThrowIfCancellationRequested();
        return Task.FromResult<IReadOnlyList<TemplatePlaceholderView>>(ContractPlaceholderCatalog.All.Concat(ContractPlaceholderCatalog.RowLists).Where(x => x.Kinds.Contains(kind))
            .Select(x => new TemplatePlaceholderView(x.Key, x.Type.ToString(), x.Meaning, x.Formatter,
                x.RequiredInTemplate, x.RequiresData(kind), x.RequiredDataCondition, x.EmptyValue,
                ContractPlaceholderCatalog.Classification(x), ContractTemplateGuidance.Group(ContractPlaceholderCatalog.BaseKey(x.Key)),
                "{{" + x.Key + "}}", ContractPlaceholderCatalog.Components(x.Key),
                ConfiguredContractTerms.Supports(x.Key, kind))).ToArray());
    }

    public async Task<TemplateFileDownload> DefaultAsync(string type, CancellationToken token, bool original = false)
    {
        _ = Actor;
        var originalMain = original && type == "Main";
        var bytes = await ReadDefaultAsync(type, token, originalMain);
        return new(bytes, originalMain ? "01_truyen_thong.docx" : SystemContractTemplates.FileName(type), DocxType);
    }

    public async Task<ContractTemplateDefaultView> DefaultInfoAsync(string type, CancellationToken token)
    {
        _ = Actor; var kind = Kind(type); var bytes = await ReadDefaultAsync(type, token);
        var issues = Validate(bytes, kind);
        if (issues.Count != 0) throw new ContractException(503, "contract_template_default_invalid");
        return new(DefaultId(type), Path.GetFileNameWithoutExtension(SystemContractTemplates.FileName(type)), type, SystemContractTemplates.Version(type), Hash(bytes), bytes.LongLength, "Confirmed", issues);
    }

    public async Task<TemplateFileDownload> SourceAsync(Guid versionId, CancellationToken token)
    {
        var row = await ReadVersionAsync(versionId, Actor, token); var content = await ReadVerifiedAsync(row.StorageKey, row.FileSize, row.Sha256, token);
        return new(content, row.OriginalFileName, DocxType);
    }

    public async Task<IReadOnlyList<TemplateRecognitionItem>> RecognitionAsync(Guid versionId, CancellationToken token)
    {
        var row = await ReadVersionAsync(versionId, Actor, token);
        var report = await db.Database.SqlQuery<string>($"SELECT COALESCE((history->0->'recognition')::text,'[]') AS \"Value\" FROM bhome_templates.versions WHERE id={row.Id}").SingleOrDefaultAsync(token);
        if (report is not null && report != "[]") return JsonSerializer.Deserialize<TemplateRecognitionItem[]>(report, Json) ?? [];
        return row.ValidationJson == "[]" ? [] : [new("RequiredMissing", "Phiên bản được kiểm tra bằng cơ chế cũ", "Cần kiểm tra", "Phiên bản đã lưu", "Tải file gốc thành phiên bản mới để phân tích lại; phiên bản cũ được giữ nguyên.", true)];
    }

    public Task<TemplateStandard> StandardAsync(string type, CancellationToken token)
    {
        _ = Actor;
        return Task.FromResult(ContractTemplateGuidance.Standard(Kind(type)));
    }

    public async Task<TemplateChecklist> ChecklistAsync(Guid versionId, CancellationToken token)
    {
        var row = await ReadVersionAsync(versionId, Actor, token);
        var original = await OriginalAsync(versionId, token);
        var kind = Kind(row.ContractType);
        return TemplateChecklistBuilder.Build(original.Content, new DocxTemplateRecognitionEngine().Analyze(original.Content, kind), kind,
            row.OriginalFileName, row.Status, row.PreviewHash is not null && row.PreviewViewedBy == Actor);
    }

    public async Task<TemplateFileDownload> OwnerSampleAsync(string type, CancellationToken token)
    {
        _ = Actor; _ = Kind(type);
        using var stream = typeof(ContractTemplateManagementService).Assembly.GetManifestResourceStream($"BHome.Contracts.Owner.{type.ToLowerInvariant()}-owner.docx")
            ?? throw new ContractException(503, "contract_template_sample_unavailable");
        using var output = new MemoryStream(); await stream.CopyToAsync(output, token);
        return new(output.ToArray(), $"BHOME-{type}-mau-Word.docx", DocxType);
    }

    public async Task<TemplateFileDownload> OriginalAsync(Guid versionId, CancellationToken token)
    {
        var row = await ReadVersionAsync(versionId, Actor, token);
        var metadata = await db.Database.SqlQuery<string>($"SELECT (history->0)::text AS \"Value\" FROM bhome_templates.versions WHERE id={row.Id}").SingleAsync(token);
        using var document = JsonDocument.Parse(metadata);
        if (!document.RootElement.TryGetProperty("originalHash", out var hash)) return await SourceAsync(versionId, token);
        var original = await ReadVerifiedAsync(row.StorageKey + ".original", document.RootElement.GetProperty("originalSize").GetInt64(), hash.GetString()!, token);
        return new(original, row.OriginalFileName, DocxType);
    }
    public async Task<TemplateFileDownload> ValidationAsync(Guid versionId, CancellationToken token)
    {
        var row = await ReadVersionAsync(versionId, Actor, token);
        var source = await ReadVerifiedAsync(row.StorageKey, row.FileSize, row.Sha256, token);
        var currentSemantic = new DocxTemplateValidator().Validate(source, Kind(row.ContractType)).Errors.Where(e => e.Source is not null)
            .Select(e => new TemplateIssue(e.Code, e.Message, ContractPlaceholderAliases.Presentation(e.Placeholder!)?.Label, e.Part, e.Placeholder));
        var issues = (JsonSerializer.Deserialize<TemplateIssue[]>(row.ValidationJson, Json) ?? []).Concat(currentSemantic)
            .DistinctBy(e => (e.Code, e.Message, e.Placeholder, e.Part)).ToArray();
        return new(JsonSerializer.SerializeToUtf8Bytes(issues, Json),
            "validation.json", "application/json");
    }

    public async Task<TemplatePreviewView> CreatePreviewAsync(Guid versionId, CancellationToken token)
    {
        var owner = Actor;
        await using var tx = await db.Database.BeginTransactionAsync(token);
        var row = await ReadVersionForUpdateAsync(versionId, owner, token);
        if (row.Status != "Validated") throw ContractException.Conflict("contract_template_version_not_validated");
        var source = await ReadVerifiedAsync(row.StorageKey, row.FileSize, row.Sha256, token);
        var kind = Kind(row.ContractType);
        RequireSafeTemplate(source, kind);
        if (row.PreviewHash is not null)
        {
            await tx.CommitAsync(token);
            return new(row.Id, row.Sha256, row.PreviewHash, row.Status);
        }
        var validation = new DocxTemplateValidator().Validate(source, kind);
        if (!validation.IsValid) throw ContractException.Conflict("contract_template_" + validation.Errors[0].Code);
        byte[] pdf;
        try
        {
            var rendered = new DocxPlaceholderProcessor().Process(source, kind, SyntheticValues(kind, validation.Placeholders, source));
            pdf = await ContractTemplatePdfProof.RenderAsync(configuration, rendered, token);
        }
        catch (TemplateEngineException error)
        {
            throw ContractException.Conflict("contract_template_" + error.Errors[0].Code);
        }
        var previewHash = Hash(pdf); var uploaded = false;
        try
        {
            await storage.PutAsync(row.PreviewKey, new MemoryStream(pdf, writable: false), pdf.Length, PdfType, token); uploaded = true;
            var now = clock.GetUtcNow();
            var changed = await db.Database.ExecuteSqlInterpolatedAsync($"""
                UPDATE bhome_templates.versions SET preview_hash={previewHash},preview_size={pdf.LongLength},
                  history=history||jsonb_build_array(jsonb_build_object('action','PreviewCreated','actorId',{owner},'at',{now},'previewHash',{previewHash}))
                WHERE id={versionId} AND status='Validated' AND sha256={row.Sha256} AND preview_hash IS NULL
                """, token);
            if (changed != 1) throw ContractException.Conflict("contract_template_version_changed");
            await AuditAsync(owner, "ContractTemplatePreviewCreated", versionId, now, token);
            await tx.CommitAsync(token);
            return new(versionId, row.Sha256, previewHash, row.Status);
        }
        catch
        {
            if (uploaded) await CleanupObjectAsync(row.PreviewKey, token);
            throw;
        }
    }

    public async Task<TemplateFileDownload> DefaultPreviewAsync(string type, CancellationToken token)
    {
        _ = Actor;
        var kind = Kind(type);
        var source = await ReadDefaultAsync(type, token);
        var validation = new DocxTemplateValidator().Validate(source, kind);
        if (!validation.IsValid) throw ContractException.Conflict("contract_template_default_invalid");
        var processed = new DocxPlaceholderProcessor().Process(source, kind, SyntheticValues(kind, validation.Placeholders, source));
        return new(await ContractTemplatePdfProof.RenderAsync(configuration, processed, token), $"BHOME-{type}-preview.pdf", "application/pdf");
    }

    public async Task<TemplateFileDownload> PreviewAsync(Guid versionId, CancellationToken token)
    {
        var owner = Actor; var row = await ReadVersionAsync(versionId, owner, token);
        if (row.Status is not ("Validated" or "Confirmed" or "Archived") || row.PreviewHash is null || row.PreviewSize is null)
            throw ContractException.Conflict("contract_template_preview_required");
        var bytes = await ReadVerifiedAsync(row.PreviewKey, row.PreviewSize.Value, row.PreviewHash, token);
        var now = clock.GetUtcNow();
        if (row.Status == "Validated")
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                UPDATE bhome_templates.versions SET preview_viewed_by={owner},preview_viewed_at={now},
                  history=history||jsonb_build_array(jsonb_build_object('action','PreviewViewed','actorId',{owner},'at',{now},'previewHash',{row.PreviewHash}))
                WHERE id={versionId} AND status='Validated' AND preview_hash={row.PreviewHash}
                """, token);
        return new(bytes, "contract-template-preview.pdf", PdfType);
    }

    public async Task<ContractTemplateVersionView> ConfirmAsync(Guid versionId, TemplateConfirmation input, CancellationToken token)
    {
        var owner = Actor;
        if (input is null || !input.HumanReviewed || !input.TermsAccepted) throw ContractException.Invalid("contract_template_confirmation_required");
        await using var tx = await db.Database.BeginTransactionAsync(token);
        var row = await ReadVersionForUpdateAsync(versionId, owner, token);
        if (row.Status != "Validated" || row.PreviewHash is null || row.PreviewViewedBy != owner || row.PreviewViewedAt is null)
            throw ContractException.Conflict("contract_template_preview_review_required");
        var issues = JsonSerializer.Deserialize<TemplateIssue[]>(row.ValidationJson, Json) ?? throw ContractException.Conflict("contract_template_validation_changed");
        if (issues.Any(issue => issue.Blocking || issue.Severity == "Error"))
            throw ContractException.Conflict("contract_template_validation_changed");
        if (issues.Any(issue => issue.Severity == "Warning") && !input.WarningsAccepted)
            throw ContractException.Invalid("contract_template_warnings_acknowledgement_required");
        if (!FixedEquals(row.Sha256, input.TemplateHash) || !FixedEquals(row.PreviewHash, input.PreviewHash))
            throw ContractException.Conflict("contract_template_confirmation_hash_mismatch");
        var source = await ReadVerifiedAsync(row.StorageKey, row.FileSize, row.Sha256, token);
        RequireSafeTemplate(source, Kind(row.ContractType));
        _ = await ReadVerifiedAsync(row.PreviewKey, row.PreviewSize ?? 0, row.PreviewHash, token);
        var now = clock.GetUtcNow();
        var changed = await db.Database.ExecuteSqlInterpolatedAsync($"""
            UPDATE bhome_templates.versions SET status='Confirmed',confirmed_at={now},confirmed_by={owner},
              history=history||jsonb_build_array(jsonb_build_object('action','Confirmed','actorId',{owner},'at',{now},'templateHash',{row.Sha256},'previewHash',{row.PreviewHash},'warningsAccepted',{input.WarningsAccepted}))
            WHERE id={versionId} AND status='Validated' AND preview_viewed_by={owner} AND preview_hash={row.PreviewHash} AND sha256={row.Sha256}
            """, token);
        if (changed != 1) throw ContractException.Conflict("contract_template_version_changed");
        await AuditAsync(owner, "ContractTemplateVersionConfirmed", versionId, now, token); await tx.CommitAsync(token);
        return (await VersionsAsync(row.TemplateId, token)).Single(x => x.Id == versionId);
    }

    public async Task<ContractTemplateVersionView> ArchiveAsync(Guid versionId, CancellationToken token)
    {
        var owner = Actor; await using var tx = await db.Database.BeginTransactionAsync(token);
        var row = await ReadVersionForUpdateAsync(versionId, owner, token);
        if (row.Status != "Confirmed") throw ContractException.Conflict("contract_template_version_not_confirmed");
        var now = clock.GetUtcNow();
        var changed = await db.Database.ExecuteSqlInterpolatedAsync($"""
            UPDATE bhome_templates.versions SET status='Archived',history=history||jsonb_build_array(jsonb_build_object('action','Archived','actorId',{owner},'at',{now}))
            WHERE id={versionId} AND status='Confirmed' AND NOT EXISTS(SELECT 1 FROM bhome_templates.assignments WHERE template_version_id={versionId})
            """, token);
        if (changed != 1) throw ContractException.Conflict("contract_template_version_in_use_or_changed");
        await AuditAsync(owner, "ContractTemplateVersionArchived", versionId, now, token); await tx.CommitAsync(token);
        return (await VersionsAsync(row.TemplateId, token)).Single(x => x.Id == versionId);
    }

    public async Task<TemplateAssignmentView> AssignmentAsync(Guid locationId, string type, CancellationToken token)
    {
        var owner = Actor; _ = Kind(type); await RequireLocation(locationId, token);
        var row = await db.Database.SqlQuery<AssignmentRow>($"""
            SELECT location_id AS "LocationId",contract_type AS "ContractType",template_version_id AS "TemplateVersionId",owner_id AS "OwnerId",revision AS "Revision"
            FROM bhome_templates.assignments WHERE location_id={locationId} AND contract_type={type} AND owner_id={owner}
            """).SingleOrDefaultAsync(token);
        if (row is null)
        {
            var resolved = await resolver.ResolveAsync(locationId, type, token);
            return new(locationId, type, resolved.TemplateVersionId, resolved.TemplateHash, true, 0);
        }
        var version = await ReadVersionAsync(row.TemplateVersionId, owner, token);
        return new(locationId, type, row.TemplateVersionId, version.Sha256, false, row.Revision);
    }

    public async Task DeleteVersionAsync(Guid versionId, CancellationToken token)
    {
        var owner = Actor;
        await using var tx = await db.Database.BeginTransactionAsync(token);
        _ = await ReadVersionForUpdateAsync(versionId, owner, token);
        var assigned = await db.Database.SqlQuery<bool>($"SELECT EXISTS(SELECT 1 FROM bhome_templates.assignments WHERE template_version_id={versionId}) AS \"Value\"").SingleAsync(token);
        if (assigned) throw ContractException.Conflict("contract_template_version_in_use_or_changed");
        var now = clock.GetUtcNow();
        // Preserve immutable version bytes, references and append-only history for existing contracts.
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            UPDATE bhome_templates.versions
            SET history=history||jsonb_build_array(jsonb_build_object('action','RemovedFromLibrary','actorId',{owner},'at',{now}))
            WHERE id={versionId}
            """, token);
        await AuditAsync(owner, "ContractTemplateVersionRemoved", versionId, now, token);
        await tx.CommitAsync(token);
    }

    public async Task<TemplateAssignmentView> AssignAsync(Guid locationId, string type, TemplateAssignmentInput input, CancellationToken token)
    {
        var owner = Actor; _ = Kind(type); await RequireLocation(locationId, token);
        if (input is null || input.TemplateVersionId == Guid.Empty || input.ExpectedRevision < 0) throw ContractException.Invalid("contract_template_assignment_invalid");
        await using var tx = await db.Database.BeginTransactionAsync(token); var now = clock.GetUtcNow();
        var version = await ReadVersionForUpdateAsync(input.TemplateVersionId, owner, token);
        if (version.ContractType != type || version.Status != "Confirmed") throw ContractException.Conflict("contract_template_assignment_requires_confirmed_matching_version");
        RequireSafeTemplate(await ReadVerifiedAsync(version.StorageKey, version.FileSize, version.Sha256, token), Kind(type));
        await db.Database.ExecuteSqlInterpolatedAsync($"SELECT pg_advisory_xact_lock(hashtextextended({$"contract-template:{locationId:D}:{type}"},0))", token);
        var current = await db.Database.SqlQuery<int>($"SELECT COALESCE((SELECT revision FROM bhome_templates.assignments WHERE location_id={locationId} AND contract_type={type} AND owner_id={owner} FOR UPDATE),0) AS \"Value\"").SingleAsync(token);
        if (current != input.ExpectedRevision) throw ContractException.Conflict("contract_template_assignment_revision_changed");
        var next = current + 1;
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO bhome_templates.assignments(location_id,contract_type,template_version_id,owner_id,revision,updated_at,updated_by)
            VALUES({locationId},{type},{input.TemplateVersionId},{owner},{next},{now},{owner})
            ON CONFLICT(location_id,contract_type) DO UPDATE SET template_version_id=EXCLUDED.template_version_id,owner_id=EXCLUDED.owner_id,
              revision=EXCLUDED.revision,updated_at=EXCLUDED.updated_at,updated_by=EXCLUDED.updated_by
            """, token);
        await AuditAsync(owner, "LocationContractTemplateAssigned", input.TemplateVersionId, now, token); await tx.CommitAsync(token);
        return new(locationId, type, input.TemplateVersionId, version.Sha256, false, next);
    }

    public async Task<TemplateAssignmentView> ResetAssignmentAsync(Guid locationId, string type, int expectedRevision, CancellationToken token)
    {
        var owner = Actor; _ = Kind(type); await RequireLocation(locationId, token);
        await using var tx = await db.Database.BeginTransactionAsync(token);
        await db.Database.ExecuteSqlInterpolatedAsync($"SELECT pg_advisory_xact_lock(hashtextextended({$"contract-template:{locationId:D}:{type}"},0))", token);
        var row = await db.Database.SqlQuery<int>($"SELECT revision AS \"Value\" FROM bhome_templates.assignments WHERE location_id={locationId} AND contract_type={type} AND owner_id={owner} FOR UPDATE").SingleOrDefaultAsync(token);
        if (row == 0 || row != expectedRevision) throw ContractException.Conflict("contract_template_assignment_revision_changed");
        await db.Database.ExecuteSqlInterpolatedAsync($"DELETE FROM bhome_templates.assignments WHERE location_id={locationId} AND contract_type={type} AND owner_id={owner}", token);
        var now = clock.GetUtcNow(); await AuditAsync(owner, "LocationContractTemplateReset", locationId, now, token); await tx.CommitAsync(token);
        var resolved = await resolver.ResolveAsync(locationId, type, token);
        return new(locationId, type, resolved.TemplateVersionId, resolved.TemplateHash, true, 0);
    }

    public Task<TemplateResolveView> ResolveAsync(Guid locationId, string type, CancellationToken token) => resolver.ResolveAsync(locationId, type, token);

    private async Task<byte[]> ReadDefaultAsync(string type, CancellationToken token, bool originalMain = false)
    {
        _ = Kind(type);
        var resource = originalMain ? "BHome.Contracts.main-traditional-source.docx" : DefaultResource(type);
        await using var stream = typeof(DocxTemplateValidator).Assembly.GetManifestResourceStream(resource)
            ?? throw new ContractException(503, "contract_template_default_unavailable");
        using var output = new MemoryStream(); await stream.CopyToAsync(output, token); return output.ToArray();
    }

    internal static IReadOnlyDictionary<string, object?> SyntheticValues(ContractKind kind, IReadOnlyList<string> placeholders, byte[] source)
    {
        var values = new Dictionary<string, object?>(StringComparer.Ordinal);
        if (kind == ContractKind.Main) values["Utilities.WaterUnit"] = "metered";
        // Composite fields are derived from their component values, including
        // in the synthetic library preview; never supply a preformatted substitute.
        foreach (var key in placeholders.Select(ContractPlaceholderCatalog.BaseKey)
                     .SelectMany(key => ContractPlaceholderCatalog.Components(key) is { Length: > 0 } components ? components : [key])
                     .Distinct(StringComparer.Ordinal))
        {
            var field = ContractPlaceholderCatalog.Find(key)!;
            if (field.Type == PlaceholderType.Signature) continue;
            values[key] = field.Type switch
            {
                PlaceholderType.Date when key == "Holding.ExpiresAt" => new DateTimeOffset(2026, 12, 31, 17, 0, 0, TimeSpan.Zero),
                PlaceholderType.Date => new DateOnly(2026, 12, 1),
                PlaceholderType.Currency => 1234567m,
                PlaceholderType.List when key == "Charges.Additional" => new ContractChargeRows([
                    new("Internet (minh họa)", 100000m, BHome.Domain.PropertyManagement.ChargingMethod.FixedPerRoomPerMonth),
                    new("Vệ sinh (minh họa)", 50000m, BHome.Domain.PropertyManagement.ChargingMethod.FixedPerPersonPerMonth)]),
                PlaceholderType.List => new[] { "Nguyễn An (dữ liệu minh họa)", "Trần Bình (dữ liệu minh họa)" },
                PlaceholderType.Multiline => key == "Contract.Terms" ? "ĐIỀU KHOẢN MINH HỌA — KHÔNG ÁP DỤNG THỰC TẾ" : "Dữ liệu minh họa",
                _ => key switch
                {
                    "Contract.Id" => "PREVIEW-SYNTHETIC-0001",
                    "Owner.FullName" => "Nguyễn Chủ Nhà (MINH HỌA)",
                    "Tenant.FullName" => "Trần Người Thuê (MINH HỌA)",
                    "Owner.CitizenNumber" or "Tenant.CitizenNumber" => "000000000000",
                    "Owner.IdentityIssuePlace" => "Cơ quan minh họa",
                    "Owner.Address" or "Tenant.Address" => "Địa chỉ minh họa, không có thật",
                    "Location.Name" => "Cơ sở minh họa",
                    "Location.Address" => "Địa chỉ cơ sở minh họa",
                    "Document.SigningPlace" => "Địa chỉ cơ sở minh họa",
                    "Utilities.WaterUnit" => "metered",
                    "Room.Number" => "P-000",
                    "Owner.Phone" or "Tenant.Phone" => "0000000000",
                    "Tenant.IdentityIssuePlace" => "Cơ quan minh họa",
                    "Room.Area" => "20",
                    "Document.DraftNotice" => "BẢN XEM TRƯỚC — DỮ LIỆU GIẢ LẬP",
                    _ => "Nội dung minh họa"
                }
            };
        }
        var text = DocumentRecognitionPolicy.Text(source);
        foreach (var key in StaticContractFacts.AmountKeys(kind))
        {
            var amounts = StaticContractFacts.FixedAmounts(text, key);
            if (amounts.Count == 1 && amounts[0] >= 0) values[key] = amounts[0];
        }
        if (DocumentRecognitionPolicy.FixedRoom(text) is { } room) values["Room.Number"] = room;
        if (kind == ContractKind.Main)
        {
            foreach (var key in StaticContractFacts.PaymentNumberKeys)
            {
                var numbers = StaticContractFacts.FixedPaymentNumbers(text, key);
                if (numbers.Count == 1 && StaticContractFacts.ValidPaymentNumber(key, numbers[0]))
                    values[key] = key == "Contract.PaymentDueDay" ? $"Ngày {numbers[0]:00} hàng tháng" : numbers[0].ToString(System.Globalization.CultureInfo.InvariantCulture);
            }
            // A library preview has no Room or live billing policy. Its synthetic
            // values must follow the template's explicit unit, not invent a conversion.
            using var package = new ZipArchive(new MemoryStream(source));
            var document = DocxTemplateValidator.Read(package.GetEntry("word/document.xml")!);
            var waterUnit = (string?)document.Root?.Attribute(DocumentRecognitionPolicy.Namespace + "waterUnit");
            if (waterUnit is "person" or "room" or "metered" or "fixed") values["Utilities.WaterUnit"] = waterUnit;
            if (placeholders.Contains("Room.Area")) values["Room.Area"] = null;
            var staticTerms = DocumentRecognitionPolicy.StaticPaymentTerms(text);
            if (staticTerms.Count == 1) values["Contract.PaymentTerms"] = staticTerms[0];
        }
        StaticContractFacts.ApplySyntheticAmounts(DocumentRecognitionPolicy.Text(source), kind == ContractKind.Holding, values);
        return values;
    }

    private async Task<TemplateRow> ReadTemplateOwnerAsync(Guid id, Guid owner, CancellationToken token)
    {
        var rows = await db.Database.SqlQuery<TemplateRow>($"""
            SELECT id AS "Id",name AS "Name",contract_type AS "Type",status AS "Status",created_at AS "CreatedAt"
            FROM bhome_templates.templates WHERE id={id} AND owner_id={owner}
            """).ToArrayAsync(token);
        return rows.SingleOrDefault() ?? throw ContractException.Missing();
    }
    private async Task<VersionRow> ReadVersionAsync(Guid id, Guid owner, CancellationToken token)
    {
        var rows = await db.Database.SqlQuery<VersionRow>($"""
            SELECT v.id AS "Id",v.template_id AS "TemplateId",t.owner_id AS "OwnerId",t.contract_type AS "ContractType",
              v.version_number AS "VersionNumber",v.original_filename AS "OriginalFileName",v.storage_key AS "StorageKey",v.file_size AS "FileSize",
              v.sha256 AS "Sha256",v.validation::text AS "ValidationJson",v.status AS "Status",v.preview_key AS "PreviewKey",v.preview_hash AS "PreviewHash",
              v.preview_size AS "PreviewSize",v.preview_viewed_by AS "PreviewViewedBy",v.preview_viewed_at AS "PreviewViewedAt",v.created_at AS "CreatedAt",v.confirmed_at AS "ConfirmedAt"
            FROM bhome_templates.versions v JOIN bhome_templates.templates t ON t.id=v.template_id
            WHERE v.id={id} AND t.owner_id={owner}
              AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(v.history) h WHERE h->>'action'='RemovedFromLibrary')
            """).ToArrayAsync(token);
        return rows.SingleOrDefault() ?? throw ContractException.Missing();
    }
    private async Task<VersionRow> ReadVersionForUpdateAsync(Guid id, Guid owner, CancellationToken token)
    {
        var data = await db.Database.SqlQuery<string>($"""
            SELECT jsonb_build_object('id',v.id,'templateId',v.template_id,'ownerId',t.owner_id,'contractType',t.contract_type,
              'versionNumber',v.version_number,'originalFileName',v.original_filename,'storageKey',v.storage_key,'fileSize',v.file_size,
              'sha256',v.sha256,'validationJson',v.validation::text,'status',v.status,'previewKey',v.preview_key,'previewHash',v.preview_hash,
              'previewSize',v.preview_size,'previewViewedBy',v.preview_viewed_by,'previewViewedAt',v.preview_viewed_at,'createdAt',v.created_at,'confirmedAt',v.confirmed_at)::text AS "Value"
            FROM bhome_templates.versions v JOIN bhome_templates.templates t ON t.id=v.template_id
            WHERE v.id={id} AND t.owner_id={owner}
              AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(v.history) h WHERE h->>'action'='RemovedFromLibrary')
            FOR UPDATE OF v
            """).SingleOrDefaultAsync(token);
        return data is null ? throw ContractException.Missing() : JsonSerializer.Deserialize<VersionRow>(data, Json)!;
    }
    private async Task<byte[]> ReadVerifiedAsync(string key, long expectedLength, string expectedHash, CancellationToken token)
    {
        if (expectedLength is <= 0 or > DocxTemplateValidator.MaxExpandedBytes * 2L) throw ContractException.Conflict("contract_template_integrity_failed");
        using var output = new MemoryStream((int)Math.Min(expectedLength, int.MaxValue)); await storage.CopyToAsync(key, output, token);
        var bytes = output.ToArray();
        if (bytes.LongLength != expectedLength || !FixedEquals(Hash(bytes), expectedHash)) throw ContractException.Conflict("contract_template_integrity_failed");
        return bytes;
    }
    private static bool FixedEquals(string left, string right)
    {
        try { return CryptographicOperations.FixedTimeEquals(Convert.FromHexString(left), Convert.FromHexString(right)); }
        catch (FormatException) { return false; }
    }
    private async Task CleanupObjectAsync(string key, CancellationToken token)
    {
        try { await storage.DeleteAsync(key, token); }
        catch (Exception error)
        {
            // Do not expose object keys or provider error details; leave an operational signal for orphan reconciliation.
            logger.LogError("Contract template upload compensation failed ({ErrorType})", error.GetType().Name);
        }
    }
    private async Task AuditAsync(Guid actor, string action, Guid target, DateTimeOffset at, CancellationToken token)
    {
        var id = Guid.NewGuid(); var data = JsonSerializer.Serialize(new { schemaVersion = 1, recordType = "SecurityAuditRecord", state = new { Id = id, UserId = actor, Event = action, TargetType = "ContractTemplate", TargetId = target, Succeeded = true, OccurredAt = at }, audienceRole = (string?)null, category = (string?)null, succeeded = true, sessionId = (Guid?)null, targetUserId = (Guid?)null }, Json);
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO public.notifications(id,record_kind,actor_user_id,event_key,notification_type,related_entity_type,related_entity_id,event_data,event_at)
            VALUES({id},'AUDIT',{actor},{"SecurityAuditRecord:" + id},{action},'ContractTemplate',{target},CAST({data} AS jsonb),{at})
            """, token);
    }

    private sealed record TemplateListRow(Guid Id, string Name, string ContractType, string Status, DateTimeOffset CreatedAt);
    private sealed record TemplateRow(Guid Id, string Name, string Type, string Status, DateTimeOffset CreatedAt);
    private sealed record AssignmentRow(Guid LocationId, string ContractType, Guid TemplateVersionId, Guid OwnerId, int Revision);
    private sealed record VersionListRow(Guid Id, Guid TemplateId, int VersionNumber, string OriginalFileName, long FileSize,
        string Sha256, string Status, string ValidationJson, string? PreviewHash, DateTimeOffset CreatedAt, DateTimeOffset? ConfirmedAt);
    private sealed record VersionRow(Guid Id, Guid TemplateId, Guid OwnerId, string ContractType, int VersionNumber, string OriginalFileName,
        string StorageKey, long FileSize, string Sha256, string ValidationJson, string Status, string PreviewKey, string? PreviewHash,
        long? PreviewSize, Guid? PreviewViewedBy, DateTimeOffset? PreviewViewedAt, DateTimeOffset CreatedAt, DateTimeOffset? ConfirmedAt);
}
