using System.Globalization;
using System.Text;
using System.Xml.Linq;

namespace BHome.Infrastructure.Contracts.TemplateEngine;

// Offsets always refer to original XML text, never to the accent-folded matching string.
internal sealed class LogicalDocxParagraph(XElement paragraph)
{
    private static readonly XNamespace W = DocxTemplateValidator.W;
    public string Text { get; } = DocxTemplateValidator.Text(paragraph);
    public XElement Paragraph { get; } = paragraph;
    public static string Fold(string text) => string.Concat(text.Normalize(NormalizationForm.FormD)
        .Where(c => CharUnicodeInfo.GetUnicodeCategory(c) != UnicodeCategory.NonSpacingMark)
        .Select(c => c is 'đ' or 'Đ' ? 'd' : char.ToLowerInvariant(c)));

    public (string Text, int[] Starts, int[] Ends) MatchingText()
    {
        var text = new StringBuilder(); var starts = new List<int>(); var ends = new List<int>();
        var elements = StringInfo.GetTextElementEnumerator(Text);
        while (elements.MoveNext())
        {
            var original = elements.GetTextElement(); var start = elements.ElementIndex;
            foreach (var c in Fold(original)) { text.Append(char.IsWhiteSpace(c) ? ' ' : c); starts.Add(start); ends.Add(start + original.Length); }
        }
        return (text.ToString(), starts.ToArray(), ends.ToArray());
    }

    public bool IsUnderlinedBlank(int start, int end)
    {
        var offset = 0; var found = false;
        foreach (var node in Paragraph.Descendants().Where(x => x.Name == W + "t" || x.Name == W + "tab" || x.Name == W + "br"))
        {
            var length = node.Name == W + "t" ? node.Value.Length : 1;
            if (offset < end && offset + length > start && node.Name == W + "t")
            {
                var underline = node.Parent?.Element(W + "rPr")?.Element(W + "u");
                if (underline is null || (string?)underline.Attribute(W + "val") == "none") return false;
                found = true;
            }
            offset += length;
        }
        return found && Text[start..end].All(char.IsWhiteSpace);
    }
}
