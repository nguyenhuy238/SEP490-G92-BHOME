using System.Security.Cryptography;
using System.Text.Json;
using BHome.Domain.TenantContracts;
using BHome.Infrastructure.Contracts.TemplateEngine;

namespace BHome.Infrastructure.UnitTests.ContractSigning;

// Offline classifier for authorized exports. No connection, storage credentials, writes
// to input, normalization persistence, assignment or contract mutation.
public sealed class TemplateSemanticInventoryTests
{
    private sealed record Entry(string VersionId, string Kind, string Status, string OriginalPath, string OriginalSha256,
        string NormalizedPath, string NormalizedSha256, int AssignmentCount, int BindingCount);

    [Fact]
    public void AuditAuthorizedExportWhenExplicitlySupplied()
    {
        var manifest = Environment.GetEnvironmentVariable("BHOME_TEMPLATE_INVENTORY_MANIFEST");
        var output = Environment.GetEnvironmentVariable("BHOME_TEMPLATE_INVENTORY_OUTPUT");
        if (manifest is null) return; // NOT AUDITED; the report must not count this no-op as an inventory pass.
        Assert.False(string.IsNullOrWhiteSpace(output));
        var entries = JsonSerializer.Deserialize<Entry[]>(File.ReadAllText(manifest), new JsonSerializerOptions(JsonSerializerDefaults.Web))!;
        var results = new List<object>();
        foreach (var entry in entries)
        {
            string classification; var codes = new List<string>();
            var originalPath = Path.GetFullPath(entry.OriginalPath, Path.GetDirectoryName(Path.GetFullPath(manifest))!);
            var normalizedPath = Path.GetFullPath(entry.NormalizedPath, Path.GetDirectoryName(Path.GetFullPath(manifest))!);
            if (!File.Exists(originalPath) || !File.Exists(normalizedPath)) classification = "NOT AUDITED";
            else
            {
                var original = File.ReadAllBytes(originalPath); var normalized = File.ReadAllBytes(normalizedPath);
                if (!Convert.ToHexString(SHA256.HashData(original)).Equals(entry.OriginalSha256, StringComparison.OrdinalIgnoreCase) ||
                    !Convert.ToHexString(SHA256.HashData(normalized)).Equals(entry.NormalizedSha256, StringComparison.OrdinalIgnoreCase)) classification = "INTEGRITY ISSUE";
                else
                {
                    var kind = Enum.Parse<ContractKind>(entry.Kind);
                    var validation = new DocxTemplateValidator().Validate(normalized, kind);
                    var analysis = new DocxTemplateRecognitionEngine().Analyze(original, kind);
                    codes.AddRange(validation.Errors.Select(e => e.Code)); codes.AddRange(analysis.Validation.Errors.Select(e => e.Code));
                    var mismatch = validation.Errors.Concat(analysis.Validation.Errors).Any(e => e.Source?.Reason == "SemanticCompatibility");
                    classification = mismatch ? "CONFIRMED SEMANTIC MISMATCH" : !validation.IsValid || !analysis.IsValid
                        ? "NEEDS MANUAL REVIEW" : "SAFE WITHIN AUDITED SCOPE";
                    Assert.Equal(entry.OriginalSha256.ToUpperInvariant(), Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(originalPath))));
                    Assert.Equal(entry.NormalizedSha256.ToUpperInvariant(), Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(normalizedPath))));
                }
            }
            results.Add(new
            {
                entry.VersionId,
                entry.Kind,
                entry.Status,
                entry.AssignmentCount,
                entry.BindingCount,
                classification,
                codes = codes.Distinct(),
                scope = "Only supported deterministic label/context associations; unlabelled/free-form text is not semantically certified"
            });
        }
        File.WriteAllText(output!, JsonSerializer.Serialize(results, new JsonSerializerOptions { WriteIndented = true }));
    }
}
