using BHome.Domain.TenantContracts;

namespace BHome.Application.Contracts;

public sealed record ContractHouseholdMember(Guid ResidentId, string FullName, DateOnly DateOfBirth, string? CitizenNumber)
{
    public override string ToString() => "Contract household member (personal data omitted)";
}

public sealed record ContractHouseholdSnapshot(int Version, Guid RepresentativeResidentId, IReadOnlyList<ContractHouseholdMember> Members)
{
    public override string ToString() => "Contract household snapshot (personal data omitted)";

    internal static async Task<ContractHouseholdSnapshot?> CaptureAsync(Contract contract, IContractRepository repository, IMainDraftData data, CancellationToken token)
    {
        var selected = await repository.ResidentsAsync(contract.RoomId, contract.Residents.Select(r => r.ResidentId).ToArray(), token);
        // A persisted representative link identifies the household flow. A head count does not.
        var members = selected.Where(r => r.Id != contract.RepresentativeResidentId &&
            r.ResidentType == ResidentType.CoOccupant && r.HouseholdRepresentativeId == contract.RepresentativeResidentId).ToArray();
        if (members.Length == 0) return null;
        var rows = new List<ContractHouseholdMember>();
        foreach (var member in members.OrderBy(r => r.Id))
        {
            if (!BHome.Application.Ocr.ContractResidentEligibility.Ready(member, contract.RepresentativeResidentId))
                throw ContractException.Invalid("verified_residents_required");
            var identity = await data.IdentityAsync(contract.RoomId, member.Id, token);
            if (!identity.HumanConfirmed || string.IsNullOrWhiteSpace(identity.FullName) || identity.DateOfBirth == default)
                throw ContractException.Invalid("confirmed_identity_required");
            rows.Add(new(member.Id, identity.FullName, identity.DateOfBirth,
                string.IsNullOrWhiteSpace(identity.CitizenIdentityNumber) ? null : identity.CitizenIdentityNumber));
        }
        if (selected.Any(r => r.Id != contract.RepresentativeResidentId && members.All(m => m.Id != r.Id)))
            throw ContractException.Invalid("verified_residents_required");
        return new(1, contract.RepresentativeResidentId, rows);
    }
}
