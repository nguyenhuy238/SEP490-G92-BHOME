namespace BHome.IntegrationTests.Compact24;

internal static class AdvanceRentSchemaTables
{
    internal static readonly string[] Names = ["advance_rent_batches", "advance_rent_periods", "advance_rent_tenancy_contracts", "advance_rent_usages"];
    internal static bool Contains(string name) => Names.Contains(name, StringComparer.Ordinal);
}
