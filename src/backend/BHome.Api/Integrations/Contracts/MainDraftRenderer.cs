using System.IO.Compression;
using System.Xml.Linq;
using BHome.Application.Contracts;
using BHome.Domain.TenantContracts;
using BHome.Infrastructure.Contracts.TemplateEngine;
using Microsoft.Extensions.Configuration;

namespace BHome.Infrastructure.Contracts;

// Edit paragraph slots in the supplied OOXML package. All untouched clauses, styles and relationships survive.
internal sealed class MainDraftRenderer(IConfiguration configuration, TimeProvider clock, DynamicMainTemplateBinding? dynamicTemplates = null) : IMainDraftRenderer
{
    public bool SigningReviewAvailable => true;
    public bool CanUseSigningReview(Contract contract) => true;

    // Live documents use the supplied template without an environment/hash approval gate.
    public bool IsProductionSigningTemplate(Contract contract) =>
        !contract.IsDevelopmentDemo && !ContractPaymentModes.IsTest(contract);
    public int DocumentVersion => 7;
    public string TemplateHash
    {
        get
        {
            using var stream = typeof(MainDraftRenderer).Assembly.GetManifestResourceStream(SystemContractTemplates.Resource("Main"))
                ?? throw new ContractException(503, "contract_template_not_found");
            return Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(stream));
        }
    }
    private static readonly XNamespace W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

    internal static void Text(XElement p, string value)
    {
        var properties = p.Element(W + "pPr"); var runProperties = p.Elements(W + "r").Select(r => r.Element(W + "rPr")).FirstOrDefault(r => r is not null);
        p.Elements().Where(e => e != properties).Remove();
        var run = new XElement(W + "r", runProperties is null ? null : new XElement(runProperties));
        var lines = value.Replace("\r\n", "\n").Split('\n');
        for (var i = 0; i < lines.Length; i++) { if (i > 0) run.Add(new XElement(W + "br")); run.Add(new XElement(W + "t", new XAttribute(XNamespace.Xml + "space", "preserve"), lines[i])); }
        p.Add(run);
    }
    public async Task<byte[]> DocxAsync(MainDraftRenderData data, CancellationToken t)
    {
        var processed = dynamicTemplates is null ? null : await dynamicTemplates.ProcessAsync(data, t);
        if (processed is null)
        {
            if (data.Tenant.DateOfIssue is null || string.IsNullOrWhiteSpace(data.Tenant.ResidentialAddress))
                throw ContractException.Conflict("tenant_issue_date_and_address_required");
            var source = await SystemContractTemplates.ReadAsync("Main", t);
            var date = DateOnly.FromDateTime(clock.GetUtcNow().ToOffset(TimeSpan.FromHours(7)).DateTime);
            try
            {
                var values = new Dictionary<string, object?>(ContractTemplateData.ForMain(data, date))
                {
                    ["Contract.Terms"] = ContractTermsPresentation.ForDocument(data.Contract.Terms)
                };
                source = PrepareTraditionalTemplate(source, values);
                processed = new DocxPlaceholderProcessor().Process(source, ContractKind.Main, values);
            }
            catch (TemplateEngineException error)
            {
                throw ContractException.Conflict("contract_template_" + error.Errors[0].Code);
            }
        }
        return ContractTermsPresentation.FormatDocx(MainFinancialClauseDocx.Insert(processed.Bytes,
            data.State.FinancialClause ?? ContractChargeSnapshot.DocumentFinancial(data.Contract)));
    }

    private static byte[] PrepareTraditionalTemplate(byte[] bytes, IReadOnlyDictionary<string, object?> values)
    {
        using var output = new MemoryStream();
        output.Write(bytes);
        using (var package = new ZipArchive(output, ZipArchiveMode.Update, true))
        {
            var entry = package.GetEntry("word/document.xml")!;
            var xml = DocxTemplateValidator.Read(entry);
            var meteredWater = values["Utilities.WaterUnit"] is "metered";
            if (!meteredWater)
                xml.Root!.SetAttributeValue(DocumentRecognitionPolicy.Namespace + "waterUnit", null);

            foreach (var paragraph in xml.Descendants(W + "p").ToArray())
            {
                var text = DocxTemplateValidator.Text(paragraph);
                if (text == "HỢP ĐỒNG THUÊ PHÒNG TRỌ" && values["Document.DraftNotice"] is string { Length: > 0 })
                {
                    var notice = new XElement(paragraph);
                    Text(notice, "{{Document.DraftNotice}}");
                    paragraph.AddAfterSelf(notice);
                }
                else if (values["Contract.PaymentDueDay"] is null && text.Contains("{{Contract.PaymentDueDay}}", StringComparison.Ordinal))
                    Text(paragraph, text.Replace("; \nngày thanh toán: {{Contract.PaymentDueDay}}", "", StringComparison.Ordinal));
                else if (!meteredWater && text.Contains("{{Utilities.WaterRate}}", StringComparison.Ordinal))
                    Text(paragraph, text.Replace("{{Utilities.WaterRate}} đ/m³", "{{Utilities.WaterRate}} đ/{{Utilities.WaterUnit}}", StringComparison.Ordinal));
                else if (string.IsNullOrWhiteSpace(values["Tenant.IdentityIssuePlace"] as string) && text.Contains("{{Tenant.IdentityIssuePlace}}", StringComparison.Ordinal))
                    Text(paragraph, text.Replace(" tại: {{Tenant.IdentityIssuePlace}}", "", StringComparison.Ordinal));
            }
            using var destination = entry.Open();
            destination.SetLength(0);
            xml.Save(destination, SaveOptions.DisableFormatting);
        }
        return output.ToArray();
    }

    public async Task<byte[]> PdfAsync(byte[] docx, CancellationToken t)
    {
        using var zip = new ZipArchive(new MemoryStream(docx));
        using var reader = new StreamReader(zip.GetEntry("word/document.xml")!.Open());
        if ((await reader.ReadToEndAsync(t)).Contains(TemplateEngine.DocxPlaceholderProcessor.OwnerMarker, StringComparison.Ordinal))
            try
            {
                var source = await TemplateEngine.ContractTemplatePdfProof.RenderAsync(configuration, new(docx, []), t);
                using var output = new MemoryStream();
                using (var pdf = new iText.Kernel.Pdf.PdfDocument(new iText.Kernel.Pdf.PdfReader(new MemoryStream(source)), new iText.Kernel.Pdf.PdfWriter(output)))
                {
                    pdf.GetDocumentInfo().SetMoreInfo(MainTemplateSignatureSlots.SourceTemplate, MainTemplateSignatureSlots.TemplateId);
                    pdf.GetDocumentInfo().SetMoreInfo("BHomeRenderer", "dynamic-main-v1");
                }
                return output.ToArray();
            }
            catch (TemplateEngine.TemplateEngineException error) { throw ContractException.Conflict("contract_template_" + error.Errors[0].Code); }
        return MainTemplateSignatureSlots.Add(await ConvertPdfAsync(configuration, docx, t));
    }

    internal static async Task<byte[]> ConvertPdfAsync(IConfiguration configuration, byte[] docx, CancellationToken t)
    {
        var bytes = await PrivateContractConversion.RunAsync(configuration, docx, "draft.docx", "draft.pdf",
            configuration["MainDraft:LibreOfficePath"], null,
            ["-env:UserInstallation={profile}", "--headless", "--convert-to", "pdf", "--outdir", "{work}", "{work}/draft.docx"], t);
        if (!bytes.AsSpan(0, 5).SequenceEqual("%PDF-"u8)) throw new ContractException(503, "contract_pdf_conversion_failed");
        return bytes;
    }
}
