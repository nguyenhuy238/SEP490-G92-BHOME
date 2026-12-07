using BHome.Application.Contracts;
using BHome.Domain.TenantContracts;

namespace BHome.Application.UnitTests.Contracts;

public sealed class ContractDisplayCodeTests
{
    [Theory]
    [InlineData(ContractKind.Holding, "GC")]
    [InlineData(ContractKind.Main, "THUE")]
    [InlineData(ContractKind.Renewal, "GH")]
    [InlineData(ContractKind.Addendum, "PL")]
    public void PrefixUsesApprovedTypeAndVietnamCreationDate(ContractKind kind, string expected)
    {
        var utc = new DateTimeOffset(2026, 12, 6, 18, 0, 0, TimeSpan.Zero);
        Assert.Equal($"ST - P.201 - 07/12/2026 - {expected} - ", ContractDisplayCode.Prefix(" ST ", " P.201 ", utc, kind));
    }

    [Fact]
    public void DisplayCodeIsSealedAndLegacyHashIsUnchangedWhenAbsent()
    {
        var document = new ContractDocument(Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(), [],
            new(2026, 12, 7), new(2027, 6, 7), 3000000, 3000000, null, 0, "Synthetic terms", "");
        var legacyJson = System.Text.Json.JsonSerializer.Serialize(document);
        Assert.DoesNotContain("ContractCode", legacyJson);
        var coded = document with { ContractCode = "ST - P.201 - 07/12/2026 - THUE - 001" };
        Assert.NotEqual(ContractDocumentSnapshot.Hash(document), ContractDocumentSnapshot.Hash(coded));
        Assert.NotEqual(ContractDocumentSnapshot.Hash(coded), ContractDocumentSnapshot.Hash(coded with { ContractCode = coded.ContractCode + "2" }));
    }
}
