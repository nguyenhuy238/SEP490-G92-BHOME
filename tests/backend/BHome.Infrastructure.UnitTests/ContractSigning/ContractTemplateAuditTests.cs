using System.Text.Json;
using BHome.Domain.TenantContracts;
using BHome.Infrastructure.Contracts.TemplateEngine;

namespace BHome.Infrastructure.UnitTests.ContractSigning;

// Observation-only audit probes. They document current limitations, not approval
// of the behavior or changes to the production acceptance rules.
public sealed class ContractTemplateAuditTests
{
    [Fact]
    public void ExportCurrentPolicyAndObservedBoundaries()
    {
        const string ordinaryClause = "CAM KẾT CỦA CÁC BÊN\nHai bên thống nhất bằng văn bản khi gia hạn hoặc chấm dứt hợp đồng.";
        Assert.False(DocumentRecognitionPolicy.HasStaticTerms(ordinaryClause));
        Assert.True(DocumentRecognitionPolicy.IsRequired(ContractPlaceholderCatalog.Find("Contract.Terms")!, ordinaryClause));
        var mismatch = StaticContractFacts.Check("Giá thuê hàng tháng là 9.000.000 đồng.", new Dictionary<string, object?> { ["Contract.MonthlyRent"] = 1000000m });
        Assert.Empty(mismatch); // Current pattern does not cover this wording.
        var area = ContractPlaceholderCatalog.Find("Room.Area")!;
        Assert.False(area.RequiresData(ContractKind.Main));
        var expiry = ContractPlaceholderCatalog.Find("Holding.ExpiresAt")!;
        Assert.True(expiry.RequiresData(ContractKind.Holding));
        var root = new DirectoryInfo(AppContext.BaseDirectory);
        while (root is not null && !File.Exists(Path.Combine(root.FullName, "AGENTS.md"))) root = root.Parent;
        var output = Path.Combine(root!.FullName, "docs/contract-template-hardening/corpus-analysis");
        Directory.CreateDirectory(output);
        var observations = new
        {
            StaticClauseHeadingNotAccepted = true,
            FreeSentenceAmountMismatchNotDetected = true,
            MainAreaRequiredAtRender = area.RequiresData(ContractKind.Main),
            HoldingExpiryRequiredAtRender = expiry.RequiresData(ContractKind.Holding),
            Fields = ContractPlaceholderCatalog.All.Select(field => new
            {
                field.Key,
                field.Meaning,
                Type = field.Type.ToString(),
                field.Source,
                Kinds = field.Kinds.Select(kind => kind.ToString()),
                field.RequiredInTemplate,
                field.RequiredWhenReferenced,
                field.RequiredDataCondition,
                field.EmptyValue,
                Presentation = ContractPlaceholderAliases.Presentation(field.Key),
                MainRequiresData = field.Kinds.Contains(ContractKind.Main) && field.RequiresData(ContractKind.Main),
                HoldingRequiresData = field.Kinds.Contains(ContractKind.Holding) && field.RequiresData(ContractKind.Holding)
            })
        };
        File.WriteAllText(Path.Combine(output, "POLICY_PROBES.json"), JsonSerializer.Serialize(observations, new JsonSerializerOptions { WriteIndented = true }));
    }
}
