using BHome.Application.Ocr;
using BHome.Domain.TenantContracts;

namespace BHome.Application.Contracts;

// Application port for persisting the template selected by a contract workflow.
public interface IDynamicContractTemplateBinding
{
    bool Enabled { get; }
    bool HoldingEnabled { get; }
    Task<string?> ReadTemplateHashAsync(Guid contractId, CancellationToken token);
    Task<bool> HasAssignedTemplateAsync(Guid locationId, ContractKind kind, CancellationToken token);
    Task BindAsync(Contract contract, Guid locationId, MainDraftRenderData render, CancellationToken token, bool allowNew = true);
    Task BindHoldingAsync(Contract contract, Guid locationId, LessorProfile owner, IdentityConfirmation tenant, string? phone, CancellationToken token);
}
