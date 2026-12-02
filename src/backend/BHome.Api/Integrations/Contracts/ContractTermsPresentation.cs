using System.Text.RegularExpressions;

namespace BHome.Infrastructure.Contracts;

/// <summary>
/// Keeps legacy policy-binding metadata out of the human-readable contract body.
/// The immutable policy id/version/hash remain in OperatingPolicySnapshot, not in the legal text.
/// </summary>
internal static partial class ContractTermsPresentation
{
    private const string AgreedHeading = "NỘI QUY CƠ SỞ ĐƯỢC THỎA THUẬN";

    [GeneratedRegex(
        @"(?im)^NỘI QUY ĐƯỢC THỎA THUẬN\s+[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\s*/\s*phiên bản\s+[0-9]+\s*/\s*SHA256\s+[a-f0-9]{64}\s*$",
        RegexOptions.CultureInvariant)]
    private static partial Regex LegacyAgreedPolicyLine();

    [GeneratedRegex(
        @"(?im)^NỘI QUY\s+[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\s+phiên bản\s+[0-9]+\s+SHA256\s+[a-f0-9]{64}\s*$",
        RegexOptions.CultureInvariant)]
    private static partial Regex LegacyAmendmentPolicyLine();

    internal static string ForDocument(string? terms)
    {
        if (string.IsNullOrWhiteSpace(terms)) return string.Empty;
        var normalized = LegacyAgreedPolicyLine().Replace(terms, AgreedHeading);
        return LegacyAmendmentPolicyLine().Replace(normalized, AgreedHeading);
    }
}
