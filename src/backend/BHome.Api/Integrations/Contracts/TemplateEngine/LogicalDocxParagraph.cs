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

    // Recognition may fill a tab blank, but canonical tokens still may never cross controls.
    // Keep the tab and all run properties; put the value before the first tab.
    internal bool ReplaceBlank(int start, int end, string value)
    {
        var region = Text[start..end];
        if (!region.Contains('\t') && !region.Contains('\n'))
        { DocxPlaceholderProcessor.Replace(Paragraph, start, end - start, value); return true; }
        if (region.Contains('\n') || !region.All(char.IsWhiteSpace)) return false;
        var offset = 0; XElement? first = null;
        foreach (var node in Paragraph.Descendants().Where(n => n.Name == W + "t" || n.Name == W + "tab" || n.Name == W + "br").ToArray())
        {
            var at = offset; offset += node.Name == W + "t" ? node.Value.Length : 1;
            if (at >= end || offset <= start) continue;
            if (node.Name == W + "t")
            {
                var left = Math.Max(start - at, 0); var right = Math.Min(end - at, node.Value.Length);
                node.Value = node.Value[..left] + (first is null ? value : "") + node.Value[right..];
                node.SetAttributeValue(XNamespace.Xml + "space", "preserve");
                first ??= node;
            }
            else if (first is null)
            {
                first = new XElement(W + "t", new XAttribute(XNamespace.Xml + "space", "preserve"), value);
                node.AddBeforeSelf(first);
            }
        }
        return first is not null;
    }
}
