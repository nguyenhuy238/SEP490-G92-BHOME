using System.IO.Compression;
using BHome.Application.Contracts;
using System.Text.RegularExpressions;
using System.Xml.Linq;
using BHome.Domain.TenantContracts;

namespace BHome.Infrastructure.Contracts.TemplateEngine;

internal static class DocumentRecognitionPolicy
{
    internal static readonly XNamespace Namespace = "urn:bhome:contract-recognition:2";
    internal static bool Applies(XDocument document) => (string?)document.Root?.Attribute(Namespace + "policy") == "2";
    internal static void Mark(XDocument document) => document.Root!.SetAttributeValue(Namespace + "policy", "2");
    internal static bool HasStaticTerms(string text)
    {
        var folded = LogicalDocxParagraph.Fold(text);
        return Regex.IsMatch(folded, @"(?:trach nhiem|dieu khoan|quyen va nghia vu|quy dinh chung)[^\n]*\n[\s\S]*[\p{L}]{3,}", RegexOptions.CultureInvariant, TimeSpan.FromSeconds(1));
    }
    internal static bool IsRequired(PlaceholderDefinition field, string text) => field.RequiredInTemplate && field.Key switch
    {
        "Contract.Id" or "Location.Name" => false,
        "Contract.Terms" => !HasStaticTerms(text),
        "Contract.PaymentTerms" => StaticPaymentTerms(text).Count == 0,
        "Contract.MonthlyRent" or "Contract.SecurityDeposit" or "Holding.DepositAmount" or "Utilities.ElectricityRate" or "Utilities.WaterRate" => !StaticContractFacts.HasFixedAmount(text, field.Key),
        _ => true
    };

    internal static IReadOnlyList<string> StaticPaymentTerms(string text) => text.Split('\n')
        .Select(line => Regex.Match(line, @"^\s*(?:Điều kiện|Hình thức|Phương thức|Cách thức)\s+thanh toán\s*[:：]\s*(?<terms>[^;\r\n]+)", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, TimeSpan.FromSeconds(1)))
        .Where(match => match.Success && !Regex.IsMatch(match.Groups["terms"].Value, @"[{}]|[.…_]{2,}", RegexOptions.CultureInvariant, TimeSpan.FromSeconds(1)))
        .Select(match => match.Groups["terms"].Value.Trim()).Where(value => value.Any(char.IsLetter)).Distinct().ToArray();

    // A single explicit room identifier can be checked against the actual room at render time.
    internal static string? FixedRoom(string text)
    {
        var matches = Regex.Matches(LogicalDocxParagraph.Fold(text), @"\bphong\s+(?:so\s+|so\s*:\s*|ma\s*:\s*)([\p{L}\p{N}-]+)\b", RegexOptions.CultureInvariant, TimeSpan.FromSeconds(1))
            .Cast<Match>().Select(m => m.Groups[1].Value).Distinct().ToArray();
        return matches.Length == 1 ? matches[0] : null;
    }
    internal static string Text(byte[] bytes)
    {
        using var zip = new ZipArchive(new MemoryStream(bytes));
        return string.Join("\n", DocxTemplateValidator.Stories(zip).Values.SelectMany(xml => xml.Descendants(DocxTemplateValidator.W + "p")).Select(DocxTemplateValidator.Text));
    }
}
