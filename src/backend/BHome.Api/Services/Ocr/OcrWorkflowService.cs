using BHome.Application.IdentityAccess;
using BHome.Domain.IdentityAccess;

namespace BHome.Application.Ocr;

public sealed record OcrWorkflowResource(ResourceScope Scope, bool CanCapture);

// Resolve the resident and location from trusted server records.
// A caller-provided Location/Owner ID must never be used to manufacture this scope.
public interface IOcrWorkflowResources
{
    Task<OcrWorkflowResource?> FindIdentityAsync(Guid residentId, CancellationToken cancellationToken);
}

public sealed class OcrAccessException : Exception;
public sealed class OcrWorkflowStateException : Exception;

public sealed class OcrWorkflowService(IOcrWorkflowResources resources, ResourceAccess access, IOcrService ocr)
{
    public async Task<OcrProposal> IdentityAsync(Guid residentId, OcrDocumentKind side, Stream input, CancellationToken token)
    {
        if (side is not (OcrDocumentKind.IdentityFront or OcrDocumentKind.IdentityBack))
            throw new OcrInputException("invalid_identity_side");
        var resource = await resources.FindIdentityAsync(residentId, token);
        await AuthorizeAsync(resource, [Roles.Owner, Roles.Staff], token);
        return await ocr.ExtractAsync(input, side, token);
    }

    private async Task AuthorizeAsync(OcrWorkflowResource? resource, string[] roles, CancellationToken token)
    {
        if (resource is null || !await access.CanAccessAsync(resource.Scope, roles, token)) throw new OcrAccessException();
        if (!resource.CanCapture) throw new OcrWorkflowStateException();
    }
}
