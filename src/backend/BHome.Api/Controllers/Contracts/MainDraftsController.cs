using BHome.Application.Contracts;
using BHome.Domain.IdentityAccess;
using BHome.Domain.TenantContracts;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace BHome.Api.Controllers;

[ApiController, Route("api/v1/contracts/main-drafts"), Authorize(Roles = Roles.Owner + "," + Roles.Staff)]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
[RequestSizeLimit(32768)]
public sealed class MainDraftsController(MainDraftService service) : ControllerBase
{
    private Guid Key() => Guid.TryParse(Request.Headers["Idempotency-Key"], out var key) && key != Guid.Empty ? key : throw ContractException.Invalid("idempotency_key_required");
    [HttpGet("preparation")]
    public Task<MainDraftPreparation> Prepare(Guid roomId, Guid representativeResidentId, [FromQuery] Guid[] residentIds, DateOnly effectiveOn, CancellationToken t,
        DateOnly? endDate = null, int rentPaymentPeriods = 1, Guid? contractId = null) => service.PrepareAsync(roomId, representativeResidentId, residentIds, effectiveOn, t, endDate, rentPaymentPeriods, contractId);
    [HttpGet("settings/{locationId:guid}"), Authorize(Roles = Roles.Owner)]
    public Task<MainContractSettings?> Settings(Guid locationId, CancellationToken t) => service.OwnerSettingsAsync(locationId, t);
    [HttpPut("settings/{locationId:guid}"), Authorize(Roles = Roles.Owner)]
    public async Task<IActionResult> Settings(Guid locationId, MainContractSettingsInput input, CancellationToken t) { await service.SetSettingsAsync(locationId, input, t); return NoContent(); }
    [HttpGet("settings"), Authorize(Roles = Roles.Owner)]
    public Task<MainContractSettings?> GlobalSettings(CancellationToken t) => service.OwnerSettingsAsync(t);
    [HttpPut("settings"), Authorize(Roles = Roles.Owner)]
    public async Task<IActionResult> GlobalSettings(MainContractSettingsInput input, CancellationToken t) { await service.SetSettingsAsync(input, t); return NoContent(); }
    [HttpPost]
    public Task<MainDraftView> Create(MainDraftInput input, CancellationToken t) => service.SaveAsync(null, input, Key(), t);
    [HttpGet("{id:guid}")]
    public Task<MainDraftView> Get(Guid id, CancellationToken t) => service.GetAsync(id, t);
    [HttpPut("{id:guid}")]
    public Task<MainDraftView> Update(Guid id, MainDraftInput input, CancellationToken t) => service.SaveAsync(id, input, Key(), t);
    [HttpPost("{id:guid}/appendices")]
    [Consumes("multipart/form-data")]
    [RequestSizeLimit(5 * 1024 * 1024 + 65536)]
    [RequestFormLimits(MultipartBodyLengthLimit = 5 * 1024 * 1024)]
    public async Task<MainDraftAppendixChange> AddAppendix(Guid id, [FromForm] int expectedVersion, IFormFile file, CancellationToken t)
    {
        var key = Key();
        if (file is null || file.Length is < 5 or > 5 * 1024 * 1024 ||
            !string.Equals(file.ContentType, "application/pdf", StringComparison.OrdinalIgnoreCase))
            throw ContractException.Invalid("draft_appendix_invalid_pdf");
        using var buffer = new MemoryStream((int)file.Length);
        try
        {
            await file.CopyToAsync(buffer, t);
            var source = buffer.ToArray();
            try { return await service.AddAppendixAsync(id, expectedVersion, file.FileName, source, key, t); }
            finally { System.Security.Cryptography.CryptographicOperations.ZeroMemory(source); }
        }
        finally { System.Security.Cryptography.CryptographicOperations.ZeroMemory(buffer.GetBuffer().AsSpan(0, (int)buffer.Length)); }
    }
    [HttpDelete("{id:guid}/appendices/{fileId:guid}")]
    public Task<MainDraftAppendixChange> RemoveAppendix(Guid id, Guid fileId, [FromQuery] int expectedVersion, CancellationToken t) =>
        service.RemoveAppendixAsync(id, fileId, expectedVersion, Key(), t);
    [HttpGet("{id:guid}/appendices/{fileId:guid}")]
    public async Task<IActionResult> DownloadAppendix(Guid id, Guid fileId, [FromQuery] int expectedVersion, CancellationToken t)
    {
        var buffer = new MemoryStream();
        try
        {
            var name = await service.CopyAppendixAsync(id, fileId, expectedVersion, buffer, t);
            buffer.Position = 0;
            Response.Headers["X-Content-Type-Options"] = "nosniff";
            return File(buffer, "application/pdf", name);
        }
        catch { await buffer.DisposeAsync(); throw; }
    }
    [HttpPost("{id:guid}/documents")]
    public Task<MainDraftFiles> Generate(Guid id, CancellationToken t) => service.GenerateAsync(id, t);
    [HttpPost("{id:guid}/signing-review")]
    public Task<ContractDocumentView> SigningReview(Guid id, CancellationToken t) => service.CreateSigningReviewAsync(id, t);
    [HttpPost("{id:guid}/release")]
    public Task<ContractId> Release(Guid id, MainDraftReleaseInput input, CancellationToken t) => service.ReleaseAsync(id, input, Key(), t);
    [HttpGet("{id:guid}/documents/{fileId:guid}")]
    public async Task<IActionResult> Download(Guid id, Guid fileId, CancellationToken t)
    {
        var buffer = new MemoryStream();
        try { var type = await service.CopyFileAsync(id, fileId, buffer, t); buffer.Position = 0; return File(buffer, type, ContractDownloadName.For(ContractKind.Main, id, docx: type != "application/pdf")); }
        catch { await buffer.DisposeAsync(); throw; }
    }
    [HttpGet("{id:guid}/documents/{fileId:guid}/preview")]
    public Task<DraftPreviewInfo> Preview(Guid id, Guid fileId, CancellationToken t) => service.PreviewInfoAsync(id, fileId, t);
    [HttpGet("{id:guid}/documents/{fileId:guid}/pages/{page:int}")]
    public async Task<IActionResult> Page(Guid id, Guid fileId, int page, CancellationToken t)
    {
        var bytes = await service.PreviewPageAsync(id, fileId, page, t);
        Response.Headers.CacheControl = "private, no-store";
        Response.Headers["X-Content-Type-Options"] = "nosniff";
        Response.OnCompleted(() => { System.Security.Cryptography.CryptographicOperations.ZeroMemory(bytes); return Task.CompletedTask; });
        return File(bytes, "image/png");
    }
}
