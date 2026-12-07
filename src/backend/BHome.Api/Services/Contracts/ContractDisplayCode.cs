using System.Globalization;
using BHome.Domain.TenantContracts;

namespace BHome.Application.Contracts;

public static class ContractDisplayCode
{
    public static string Prefix(string locationCode, string roomCode, DateTimeOffset createdAt, ContractKind kind)
    {
        var type = kind switch
        {
            ContractKind.Holding => "GC",
            ContractKind.Main => "THUE",
            ContractKind.Renewal => "GH",
            ContractKind.Addendum => "PL",
            _ => throw ContractException.Invalid("invalid_contract_kind")
        };
        return $"{locationCode.Trim()} - {roomCode.Trim()} - {createdAt.ToOffset(TimeSpan.FromHours(7)).ToString("dd/MM/yyyy", CultureInfo.InvariantCulture)} - {type} - ";
    }

    public static string For(Contract contract) => contract.ContractCode ?? contract.Id.ToString("D");
}
