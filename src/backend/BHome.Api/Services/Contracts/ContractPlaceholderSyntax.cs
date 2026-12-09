using System.Text.RegularExpressions;

namespace BHome.Application.Contracts;

// Shared grammar for authored DOCX variables and configured contract clauses.
internal static class ContractPlaceholderSyntax
{
    internal static readonly Regex Token = new(@"\{\{([^{}]{1,120})\}\}", RegexOptions.CultureInvariant, TimeSpan.FromSeconds(1));

    internal static bool ValidTokenName(string value) => value.Length > 0 && value.Any(char.IsLetterOrDigit) &&
        value.All(c => char.IsLetterOrDigit(c) || char.IsWhiteSpace(c) || c is '.' or '_');
}
