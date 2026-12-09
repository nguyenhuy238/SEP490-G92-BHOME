using System.Globalization;
using BHome.Domain.TenantContracts;

namespace BHome.Application.Contracts;

// Configuration clauses use the existing catalog/alias/formatter. Restrict
// them to facts available before sealing, not identities, recursive clauses,
// signature anchors, arbitrary client values or mutable presentation data.
internal static class ConfiguredContractTerms
{
    internal static bool Supports(string key, ContractKind kind) =>
        ContractPlaceholderCatalog.BaseKey(key) is "Contract.StartDate" or "Contract.EndDate" or "Contract.MonthlyRent" ||
        (kind == ContractKind.Main ? key is "Contract.SecurityDeposit" or "Contract.RentPaymentPeriods" :
            key == "Holding.DepositAmount");

    internal static void Validate(string terms, ContractKind kind)
    {
        if (ContractPlaceholderSyntax.Token.Replace(terms, "").IndexOfAny(['{', '}']) >= 0 ||
            ContractPlaceholderSyntax.Token.Matches(terms).Any(match =>
                !ContractPlaceholderSyntax.ValidTokenName(match.Groups[1].Value) ||
                ContractPlaceholderAliases.Resolve(match.Groups[1].Value) is not { } field ||
                !field.Kinds.Contains(kind) || !Supports(field.Key, kind)))
            throw ContractException.Invalid("contract_configuration_placeholder_invalid");
    }

    internal static string Resolve(string terms, ContractKind kind, DateOnly start, DateOnly end, decimal rent,
        decimal deposit, int periods = 1)
    {
        Validate(terms, kind);
        var values = new Dictionary<string, object?>(StringComparer.Ordinal)
        {
            ["Contract.StartDate"] = start,
            ["Contract.EndDate"] = end,
            ["Contract.MonthlyRent"] = rent,
            [kind == ContractKind.Main ? "Contract.SecurityDeposit" : "Holding.DepositAmount"] = deposit,
            ["Contract.RentPaymentPeriods"] = periods.ToString(CultureInfo.InvariantCulture)
        };
        try
        {
            var resolved = ContractPlaceholderSyntax.Token.Replace(terms, match =>
            {
                var field = ContractPlaceholderAliases.Resolve(match.Groups[1].Value)!;
                return ContractPlaceholderCatalog.Format(field, values[ContractPlaceholderCatalog.BaseKey(field.Key)]!);
            });
            if (resolved.Length > 12000) throw ContractException.Invalid("contract_configuration_placeholder_invalid");
            return resolved;
        }
        catch (ArgumentException) { throw ContractException.Invalid("contract_configuration_placeholder_invalid"); }
    }

    internal static string ResolveMain(string terms, Contract contract, int periods) =>
        Resolve(terms, ContractKind.Main, contract.StartDate, contract.EndDate, contract.RentAmount, contract.RequiredDeposit, periods);
}
