using System.Text.Json;
using BHome.Domain.TenantContracts;

namespace BHome.Application.Contracts;

// Stored with the existing append-only move-out history, in the approval transaction.
public sealed record TerminationDepositApproval(Guid MoveOutId, DateTimeOffset ApprovedAt, decimal Amount)
{
    public static string Snapshot(MoveOutView view, TerminationDepositApproval? decision)
    {
        if (decision is null) return JsonSerializer.Serialize(view);
        var snapshot = JsonSerializer.SerializeToNode(view)!.AsObject();
        snapshot[nameof(TerminationDepositApproval)] = JsonSerializer.SerializeToNode(decision);
        return snapshot.ToJsonString();
    }

    public static decimal? Read(ContractMoveOut? move, IEnumerable<ContractMoveOutHistory> history)
    {
        if (move?.ApprovedAt is null) return null;
        var rows = history.ToArray();
        var requestedVersion = rows.Where(h => h.Action == "Requested").Select(h => h.Version).DefaultIfEmpty(0).Max();
        var decisions = rows.Where(h => h.Action == "Approved" && h.ActorId == move.ApprovedByUserId &&
                h.Version > requestedVersion && h.Version <= move.Version)
            .Select(h =>
            {
                using var json = JsonDocument.Parse(h.Snapshot);
                return json.RootElement.TryGetProperty(nameof(TerminationDepositApproval), out var value)
                    ? value.Deserialize<TerminationDepositApproval>() : null;
            })
            .Where(d => d?.MoveOutId == move.Id).ToArray();
        if (decisions.Length > 1) throw ContractException.Conflict("settlement_history_invalid");
        return decisions.SingleOrDefault()?.Amount;
    }
}
