using System.IO.Compression;
using System.Text.RegularExpressions;
using System.Xml.Linq;
using BHome.Application.Contracts;

namespace BHome.Infrastructure.Contracts.TemplateEngine;

internal static class MainFinancialClauseDocx
{
    private static readonly XNamespace W = DocxTemplateValidator.W;
    private static readonly XNamespace Managed = "urn:bhome:financial-clause:v1";
    private static bool ReceiptClaim(string text) => Regex.IsMatch(LogicalDocxParagraph.Fold(text),
        @"(?:da nhan du|da thanh toan du|da nop du|da giao du).{0,90}(?:tien coc|tien dat coc|tien thue)|(?:tien coc|tien dat coc|tien thue).{0,90}(?:da nhan du|da thanh toan du|da nop du)", RegexOptions.CultureInvariant, TimeSpan.FromSeconds(1));
    internal static void ValidateText(string text, MainContractFinancialClauseSnapshot clause)
    {
        var fold = LogicalDocxParagraph.Fold(text);
        if (ReceiptClaim(text) && !Regex.IsMatch(fold, @"\b(?:khong|chua)\b.{0,25}(?:da nhan|da thanh toan|da nop)", RegexOptions.CultureInvariant, TimeSpan.FromSeconds(1)))
            throw ContractException.Conflict("financial_clause_receipt_claim_conflict");
        if (clause.Kind == "SharedSatisfied" && Regex.IsMatch(fold,
            @"(?:ben thue|nguoi thue)\s+(?:phai|co nghia vu).{0,40}(?:nop|thanh toan|dong).{0,35}(?:tien dat coc|tien coc|tien thue ban dau|tien thue thang dau)", RegexOptions.CultureInvariant, TimeSpan.FromSeconds(1)))
            throw ContractException.Conflict("financial_clause_obligation_conflict");
    }
    internal static byte[] Insert(byte[] rendered, MainContractFinancialClauseSnapshot? clause)
    {
        if (clause is null) return rendered;
        using var output = new MemoryStream(); output.Write(rendered);
        using (var zip = new ZipArchive(output, ZipArchiveMode.Update, true))
        {
            var entry = zip.GetEntry("word/document.xml") ?? throw ContractException.Conflict("financial_clause_position_unresolved");
            var xml = DocxTemplateValidator.Read(entry); var body = xml.Root?.Element(W + "body") ?? throw ContractException.Conflict("financial_clause_position_unresolved");
            // Remove only paragraphs that this component generated. Owner XML is never deleted.
            body.Descendants(W + "p").Where(p => (string?)p.Attribute(Managed + "managed") == "1").ToArray().Remove();
            var paragraphs = body.Descendants(W + "p").ToArray();
            foreach (var p in paragraphs)
            {
                ValidateText(DocxTemplateValidator.Text(p), clause);
            }
            var anchor = paragraphs.FirstOrDefault(p => DocxTemplateValidator.Text(p).Contains(DocxPlaceholderProcessor.OwnerMarker, StringComparison.Ordinal) ||
                DocxTemplateValidator.Text(p).Contains(DocxPlaceholderProcessor.TenantMarker, StringComparison.Ordinal));
            XElement? signature = anchor?.AncestorsAndSelf().FirstOrDefault(e => e.Parent == body);
            if (signature?.Name == W + "p" && signature.ElementsBeforeSelf().LastOrDefault() is { } heading) signature = heading;
            // The legacy renderer uses an explicit signature table, without anchor markers.
            signature ??= body.Elements(W + "tbl").LastOrDefault(table => Regex.IsMatch(LogicalDocxParagraph.Fold(DocxTemplateValidator.Text(table)),
                @"dai dien ben [ab]|dai dien ben (?:cho )?thue", RegexOptions.CultureInvariant, TimeSpan.FromSeconds(1)));
            if (signature is null) throw ContractException.Conflict("financial_clause_position_unresolved");
            var preceding = signature.ElementsBeforeSelf().ToArray();
            var financial = preceding.Where(p => p.Name == W + "p").LastOrDefault(p => Regex.IsMatch(LogicalDocxParagraph.Fold(DocxTemplateValidator.Text(p)).Trim(),
                @"^(?:gia thue|tien thue|tien dat coc|tien coc|dieu kien thanh toan|hinh thuc thanh toan)\s*:", RegexOptions.CultureInvariant, TimeSpan.FromSeconds(1)));
            var style = financial ?? preceding.FirstOrDefault(p => p.Name == W + "p");
            XElement Paragraph(string text, bool title)
            {
                var properties = style?.Element(W + "pPr") is { } prop ? new XElement(prop) : new XElement(W + "pPr");
                properties.Elements(W + "pageBreakBefore").Remove(); properties.Elements(W + "keepNext").Remove();
                if (title) properties.Add(new XElement(W + "keepNext"));
                var rPr = style?.Descendants(W + "rPr").FirstOrDefault() is { } run ? new XElement(run) : new XElement(W + "rPr");
                if (title) { rPr.Elements(W + "b").Remove(); rPr.Add(new XElement(W + "b")); }
                return new XElement(W + "p", new XAttribute(Managed + "managed", "1"), properties, new XElement(W + "r", rPr, new XElement(W + "t", new XAttribute(XNamespace.Xml + "space", "preserve"), text)));
            }
            var section = new[] { Paragraph(MainContractFinancialClauseBuilder.Heading, true), Paragraph(clause.Text, false) };
            if (financial is not null) financial.AddAfterSelf(section); else signature.AddBeforeSelf(section);
            using var destination = entry.Open(); destination.SetLength(0); xml.Save(destination, SaveOptions.DisableFormatting);
        }
        return output.ToArray();
    }
}
