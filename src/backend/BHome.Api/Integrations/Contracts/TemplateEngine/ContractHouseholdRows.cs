using System.Collections;
using BHome.Application.Contracts;

namespace BHome.Infrastructure.Contracts.TemplateEngine;

// Reuse Occupants.Names; only a captured household supplies the richer representation.
internal sealed class ContractHouseholdRows(ContractHouseholdSnapshot snapshot) : IReadOnlyList<string>
{
    internal ContractHouseholdSnapshot Snapshot { get; } = snapshot;
    public int Count => Snapshot.Members?.Count ?? 0;
    public string this[int index] => Snapshot.Members[index].FullName;
    public IEnumerator<string> GetEnumerator() => Snapshot.Members.Select(m => m.FullName).GetEnumerator();
    IEnumerator IEnumerable.GetEnumerator() => GetEnumerator();
    internal bool IsValid => Snapshot.Version == 1 && Snapshot.RepresentativeResidentId != Guid.Empty && Snapshot.Members is not null && Count is > 0 and <= 49 &&
        Snapshot.Members.Select(m => m.ResidentId).Distinct().Count() == Count &&
        Snapshot.Members.All(m => m.ResidentId != Guid.Empty && m.ResidentId != Snapshot.RepresentativeResidentId &&
            !string.IsNullOrWhiteSpace(m.FullName) && m.FullName.Length <= 200 && m.DateOfBirth != default &&
            (string.IsNullOrWhiteSpace(m.CitizenNumber) || System.Text.RegularExpressions.Regex.IsMatch(m.CitizenNumber, "^[0-9]{12}$")));
    public override string ToString() => "Contract household rows (personal data omitted)";
}
