using BHome.Application.Operations;
using BHome.Domain.IdentityAccess;
using BHome.Infrastructure.Modules.Operations;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace BHome.Api.Controllers.Operations;

[ApiController, Authorize(Roles = Roles.Owner), Route("api/v1/staff/{staffId:guid}/employments/{employmentId:guid}/documents")]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
public sealed class EmploymentDocumentsController(EmploymentDocumentService service) : ControllerBase
{
    [HttpGet]
    public Task<IReadOnlyList<EmploymentDocumentView>> List(Guid staffId, Guid employmentId, CancellationToken t) =>
        service.ListAsync(staffId, employmentId, t);

    [HttpPost, Consumes("multipart/form-data")]
    [RequestSizeLimit(EmploymentDocumentService.MaximumBytes + 65536)]
    [RequestFormLimits(MultipartBodyLengthLimit = EmploymentDocumentService.MaximumBytes + 65536, ValueCountLimit = 4)]
    public async Task<EmploymentDocumentView> Upload(Guid staffId, Guid employmentId, [FromForm] IFormFile file,
        [FromForm] Guid documentId, [FromForm] int sortOrder, CancellationToken t)
    {
        if (file.Length > EmploymentDocumentService.MaximumBytes)
            throw new OperationsException(413, "employment_document_too_large");
        await using var stream = file.OpenReadStream();
        return await service.UploadAsync(staffId, employmentId, documentId, sortOrder, file.FileName, file.ContentType, stream, t);
    }

    [HttpDelete("{documentId:guid}")]
    public async Task<IActionResult> Archive(Guid staffId, Guid employmentId, Guid documentId, CancellationToken t)
    {
        await service.ArchiveAsync(staffId, employmentId, documentId, t);
        return NoContent();
    }
}

[ApiController, Authorize(Roles = Roles.Staff), Route("api/v1/account/employments")]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
public sealed class OwnEmploymentsController(EmploymentDocumentService service) : ControllerBase
{
    [HttpGet]
    public Task<IReadOnlyList<OwnEmploymentPeriodView>> List(CancellationToken t) => service.OwnAsync(t);
}

[ApiController, Authorize(Roles = Roles.Owner + "," + Roles.Staff), Route("api/v1/employment-documents/{id:guid}")]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
public sealed class EmploymentDocumentFileController(EmploymentDocumentService service) : ControllerBase
{
    [HttpGet("file")]
    public async Task<IActionResult> Download(Guid id, CancellationToken t)
    {
        var file = await service.FileAsync(id, t);
        Response.Headers["X-Content-Type-Options"] = "nosniff";
        return File(file.Bytes, file.Document.ContentType, file.Document.FileName);
    }

    [HttpGet("preview")]
    public async Task<IActionResult> Preview(Guid id, CancellationToken t) => Ok(new { pageCount = await service.PreviewAsync(id, t) });

    [HttpGet("preview/pages/{page:int}")]
    public async Task<IActionResult> PreviewPage(Guid id, int page, CancellationToken t)
    {
        var bytes = await service.PreviewPageAsync(id, page, t);
        Response.Headers["X-Content-Type-Options"] = "nosniff";
        return File(bytes, "image/png");
    }
}
