using BHome.Application.Contracts;

namespace BHome.Infrastructure.Contracts.TemplateEngine;

// Retain earlier resources: a sealed binding must always resolve its original bytes.
internal static class SystemContractTemplates
{
    internal static int Version(string type) => type switch
    {
        "Main" => 2,
        "Holding" => 1,
        _ => throw ContractException.Invalid("contract_template_type_invalid")
    };

    internal static string FileName(string type, int? version = null) =>
        $"{type.ToLowerInvariant()}-standard-v{version ?? Version(type)}.docx";

    internal static string Resource(string type, int? version = null) =>
        "BHome.Contracts.Dynamic." + FileName(type, version);

    internal static async Task<byte[]> ReadAsync(string type, CancellationToken token, int? version = null)
    {
        _ = Version(type);
        await using var stream = typeof(SystemContractTemplates).Assembly.GetManifestResourceStream(Resource(type, version))
            ?? throw new ContractException(503, "contract_template_default_unavailable");
        using var output = new MemoryStream();
        await stream.CopyToAsync(output, token);
        return output.ToArray();
    }
}
