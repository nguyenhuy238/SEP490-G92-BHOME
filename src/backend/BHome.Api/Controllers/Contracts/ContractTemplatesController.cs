using BHome.Application.Contracts;
using BHome.Domain.IdentityAccess;
using BHome.Infrastructure.Contracts;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace BHome.Api.Controllers;

[ApiController, Route("api/v1/contract-templates"), Authorize(Roles = Roles.Owner),
 ResponseCache(NoStore = true, Location = ResponseCacheLocation.None), RequestSizeLimit(6 * 1024 * 1024)]
public sealed class ContractTemplatesController(ContractTemplateManagementService service, IConfiguration configuration) : ControllerBase
{
    [HttpGet("runtime-status")]
    public IActionResult RuntimeStatus() => Ok(new
    {
        MainEnabled = configuration.GetValue<bool>("MainDraft:DynamicTemplates:Enabled") && configuration.GetValue<bool>("MainDraft:DynamicTemplates:OwnerLegalContentApproved"),
        HoldingEnabled = configuration.GetValue<bool>("HoldingDraft:DynamicTemplates:Enabled") && configuration.GetValue<bool>("HoldingDraft:DynamicTemplates:OwnerLegalContentApproved")
    });
    [HttpGet]
    public Task<IReadOnlyList<ManagedContractTemplateView>> List([FromQuery] string? type, CancellationToken token) => service.ListAsync(type, token);

    [HttpPost("{type}")]
    [Consumes("multipart/form-data")]
    [RequestFormLimits(MultipartBodyLengthLimit = 6 * 1024 * 1024)]
    public async Task<ManagedContractTemplateView> Create([FromRoute] string type, [FromForm] string name,
        IFormFile file, CancellationToken token)
    {
        if (file is null) throw ContractException.Invalid("docx_file_required");
        await using var stream = file.OpenReadStream();
        return await service.CreateAsync(type, name, file.FileName, stream, token);
    }

    [HttpGet("{templateId:guid}")]
    public Task<ManagedContractTemplateView> Get(Guid templateId, CancellationToken token) => service.GetAsync(templateId, token);

    [HttpGet("{templateId:guid}/versions")]
    public Task<IReadOnlyList<ContractTemplateVersionView>> Versions(Guid templateId, CancellationToken token) => service.VersionsAsync(templateId, token);

    [HttpPost("{templateId:guid}/versions")]
    [Consumes("multipart/form-data")]
    [RequestFormLimits(MultipartBodyLengthLimit = 6 * 1024 * 1024)]
    public async Task<ContractTemplateVersionView> AddVersion(Guid templateId, IFormFile file, CancellationToken token)
    {
        if (file is null) throw ContractException.Invalid("docx_file_required");
        await using var stream = file.OpenReadStream();
        return await service.AddVersionAsync(templateId, file.FileName, stream, token);
    }

    [HttpGet("catalog/{type}")]
    public Task<IReadOnlyList<TemplatePlaceholderView>> Catalog(string type, CancellationToken token) => service.CatalogAsync(type, token);

    [HttpGet("standards/{type}")]
    public Task<TemplateStandard> Standard(string type, CancellationToken token) => service.StandardAsync(type, token);

    [HttpGet("standards/{type}/file")]
    public async Task<IActionResult> OwnerSample(string type, CancellationToken token)
    {
        var file = await service.OwnerSampleAsync(type, token);
        return File(file.Content, file.ContentType, file.FileName);
    }

    [HttpGet("versions/{versionId:guid}/checklist")]
    public Task<TemplateChecklist> Checklist(Guid versionId, CancellationToken token) => service.ChecklistAsync(versionId, token);

    [HttpGet("defaults/{type}/file")]
    public async Task<IActionResult> DefaultFile(string type, CancellationToken token, [FromQuery] bool original = false)
    {
        var file = await service.DefaultAsync(type, token, original);
        return File(file.Content, file.ContentType, file.FileName);
    }

    [HttpGet("defaults/{type}")]
    public Task<ContractTemplateDefaultView> DefaultInfo(string type, CancellationToken token) => service.DefaultInfoAsync(type, token);

    [HttpGet("defaults/{type}/preview")]
    public async Task<IActionResult> DefaultPreview(string type, CancellationToken token)
    {
        var file = await service.DefaultPreviewAsync(type, token);
        return File(file.Content, file.ContentType, file.FileName);
    }

    [HttpGet("versions/{versionId:guid}/file")]
    public async Task<IActionResult> Source(Guid versionId, CancellationToken token)
    {
        var file = await service.SourceAsync(versionId, token);
        return File(file.Content, file.ContentType, file.FileName);
    }

    [HttpGet("versions/{versionId:guid}/validation")]
    public async Task<IActionResult> Validation(Guid versionId, CancellationToken token)
    {
        var file = await service.ValidationAsync(versionId, token);
        return File(file.Content, file.ContentType, file.FileName);
    }

    [HttpGet("versions/{versionId:guid}/recognition")]
    public Task<IReadOnlyList<TemplateRecognitionItem>> Recognition(Guid versionId, CancellationToken token) => service.RecognitionAsync(versionId, token);

    [HttpGet("versions/{versionId:guid}/original")]
    public async Task<IActionResult> Original(Guid versionId, CancellationToken token)
    {
        var file = await service.OriginalAsync(versionId, token);
        return File(file.Content, file.ContentType, file.FileName);
    }

    [HttpPost("versions/{versionId:guid}/preview")]
    public Task<TemplatePreviewView> CreatePreview(Guid versionId, CancellationToken token) => service.CreatePreviewAsync(versionId, token);

    [HttpGet("versions/{versionId:guid}/preview")]
    public async Task<IActionResult> Preview(Guid versionId, CancellationToken token)
    {
        var file = await service.PreviewAsync(versionId, token);
        return File(file.Content, file.ContentType, file.FileName);
    }

    [HttpPost("versions/{versionId:guid}/confirm")]
    public Task<ContractTemplateVersionView> Confirm(Guid versionId, TemplateConfirmation input, CancellationToken token) => service.ConfirmAsync(versionId, input, token);

    [HttpPost("versions/{versionId:guid}/archive")]
    public Task<ContractTemplateVersionView> Archive(Guid versionId, CancellationToken token) => service.ArchiveAsync(versionId, token);

    [HttpDelete("versions/{versionId:guid}")]
    public async Task<IActionResult> Delete(Guid versionId, CancellationToken token)
    {
        await service.DeleteVersionAsync(versionId, token);
        return NoContent();
    }

    [HttpGet("locations/{locationId:guid}/{type}")]
    public Task<TemplateAssignmentView> Assignment(Guid locationId, string type, CancellationToken token) => service.AssignmentAsync(locationId, type, token);

    [HttpPut("locations/{locationId:guid}/{type}")]
    public Task<TemplateAssignmentView> Assign(Guid locationId, string type, TemplateAssignmentInput input, CancellationToken token) => service.AssignAsync(locationId, type, input, token);

    [HttpDelete("locations/{locationId:guid}/{type}")]
    public async Task<TemplateAssignmentView> Reset(Guid locationId, string type, [FromQuery] int expectedRevision, CancellationToken token) =>
        await service.ResetAssignmentAsync(locationId, type, expectedRevision, token);

    [HttpGet("locations/{locationId:guid}/{type}/resolve")]
    public Task<TemplateResolveView> Resolve(Guid locationId, string type, CancellationToken token) => service.ResolveAsync(locationId, type, token);
}
