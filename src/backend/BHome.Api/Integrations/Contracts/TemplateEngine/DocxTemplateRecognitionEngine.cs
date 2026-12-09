using System.IO.Compression;
using BHome.Application.Contracts;
using System.Text.RegularExpressions;
using System.Xml.Linq;
using BHome.Domain.TenantContracts;

namespace BHome.Infrastructure.Contracts.TemplateEngine;

internal sealed record RecognizedTemplateField(string CanonicalKey, string FriendlyName, string Group, string Part, int Order, string Method,
    int Start = -1, int End = -1, string RegionType = "Blank", string Format = "", string Confidence = "Exact", string Role = "None");
internal sealed record RecognitionIssue(string Code, string Message, string? Part = null, int? Order = null,
    string? Field = null, string Severity = "Error", bool Blocking = true, string? OriginalText = null,
    int? Start = null, int? End = null, int? Table = null, int? Row = null, int? Column = null,
    string? Section = null, string? Reason = null);
internal sealed record DocxRecognitionResult(byte[] NormalizedDocx, IReadOnlyList<RecognizedTemplateField> RecognizedFields,
    IReadOnlyList<RecognitionIssue> RecognitionIssues, TemplateValidation Validation)
{
    public bool IsValid => Validation.IsValid && !RecognitionIssues.Any(issue => issue.Blocking);
}

/// <summary>
/// Offline, fail-closed analyzer for the supported WordprocessingML subset. It never reads business data,
/// evaluates expressions, or writes storage. Only an explicitly labelled blank span can be changed.
/// </summary>
internal sealed class DocxTemplateRecognitionEngine
{
    private static readonly XNamespace W = DocxTemplateValidator.W;
    private static readonly Regex Token = new(@"\{\{([^{}]{1,120})\}\}", RegexOptions.CultureInvariant, TimeSpan.FromSeconds(1));
    private static readonly Regex Blank = new(@"(?:\.{3,}|…{2,}|_{3,})", RegexOptions.CultureInvariant, TimeSpan.FromSeconds(1));
    private static readonly IReadOnlyDictionary<string, string[]> Labels = BuildLabels();

    public DocxRecognitionResult Analyze(byte[] source, ContractKind kind)
    {
        var preflight = new DocxTemplateValidator().Validate(source, kind, enforceRequiredPlaceholders: false);
        // A semantic issue does not make the package unreadable. Continue collecting
        // valid fields for an accurate checklist; final validation still blocks and
        // PrepareUpload never persists a partly normalized invalid document.
        if (preflight.Errors.Any(error => error.Source is null))
            return new(source, [], [], new(preflight.Errors, []));

        var recognized = new List<RecognizedTemplateField>();
        var issues = new List<RecognitionIssue>();
        using var output = new MemoryStream(); output.Write(source);
        try
        {
            using (var zip = new ZipArchive(output, ZipArchiveMode.Update, true))
            {
                var stories = DocxTemplateValidator.Stories(zip);
                foreach (var (part, xml) in stories)
                {
                    if (part == "word/document.xml") DocumentRecognitionPolicy.Mark(xml);
                    var paragraphs = xml.Descendants(W + "p").ToArray();
                    var originalTexts = paragraphs.Select(DocxTemplateValidator.Text).ToArray();
                    var roles = ResolvePartyRoles(string.Join("\n", paragraphs.Select(DocxTemplateValidator.Text)));
                    var contexts = ResolveContexts(paragraphs, roles);
                    for (var index = 0; index < paragraphs.Length; index++)
                    {
                        var paragraph = paragraphs[index];
                        var text = DocxTemplateValidator.Text(paragraph);
                        var context = contexts[paragraph];

                        CanonicalizeExistingTokens(paragraph, part, index, recognized, issues);
                        text = DocxTemplateValidator.Text(paragraph);
                        var unavailable = UnsupportedDocxRegions.Find(paragraph, originalTexts[index], kind, context.ToString());
                        if (unavailable.Count > 0)
                        {
                            issues.AddRange(unavailable.Select(issue => Locate(issue, paragraph, part, index, originalTexts[index])));
                            // Never fall through to generic identity or financial labels for another actor/source.
                            if (unavailable.Any(issue => issue.Blocking)) continue;
                        }
                        if (TrySignatureHeadings(paragraph, text, roles, part, index, recognized, issues)) continue;
                        var spans = ContextualDocxFields.Find(new(paragraph), kind, context.ToString(), out var spanIssues);
                        issues.AddRange(spanIssues.Select(issue => issue with { Part = part, Order = index }));
                        if (spans.Count > 0)
                        {
                            var ordered = spans.OrderBy(s => s.Start).ToArray();
                            if (ordered.Zip(ordered.Skip(1)).Any(pair => pair.First.End > pair.Second.Start))
                                issues.Add(new("recognition_overlap", "Các vùng điền chồng lấn; hệ thống chưa thể điền an toàn.", part, index));
                            else foreach (var span in ordered.Reverse())
                                {
                                    if (!new LogicalDocxParagraph(paragraph).ReplaceBlank(span.Start, span.End, "{{" + span.Key + "}}"))
                                    {
                                        issues.Add(Locate(new("recognition_region_unsupported", "Vùng điền cắt qua cấu trúc không thể thay thế an toàn.", Field: span.Key,
                                            Start: text == originalTexts[index] ? span.Start : null, End: text == originalTexts[index] ? span.End : null, Reason: "ControlBoundary"), paragraph, part, index, originalTexts[index]));
                                        continue;
                                    }
                                    var presentation = ContractPlaceholderAliases.Presentation(span.Key)!;
                                    recognized.Add(new(span.Key, presentation.Label, presentation.Group, part, index, span.Rule,
                                        span.Start, span.End, span.RegionType, span.Format, span.Confidence, span.Role));
                                }
                            continue;
                        }
                        var label = FindLabel(text, kind, context, roles);
                        if (label is null)
                        {
                            if (IsAmbiguousBlank(text)) issues.Add(new("recognition_ambiguous", "Nhãn hoặc vai trò của trường chưa đủ rõ để BHOME tự điền.", part, index));
                            continue;
                        }
                        if (!label.Value.HasUnambiguousRole)
                        {
                            issues.Add(new("recognition_ambiguous", "Không xác định rõ thông tin thuộc về chủ nhà hay người thuê; BHOME không tự điền trường này.", part, index));
                            continue;
                        }
                        if (label.Value.Field.Type == PlaceholderType.Signature)
                        {
                            if (!Blank.IsMatch(text) && Token.Matches(string.Join("\n", paragraphs.Select(DocxTemplateValidator.Text))).Cast<Match>()
                                .Any(m => ContractPlaceholderAliases.Resolve(m.Groups[1].Value)?.Key == label.Value.Field.Key)) continue;
                            if (TryReplaceSignatureBlank(paragraph, text, label.Value, index, part, recognized)) continue;
                            if (HasExplicitSignatureLabel(text) && !IsTableLabelCell(paragraph))
                                issues.Add(new("signature_position_unresolved", "Đã nhận ra mục chữ ký nhưng chưa xác định được vùng trống an toàn để đặt chữ ký.", part, index));
                            continue;
                        }
                        if (TryReplaceInlineBlank(paragraph, text, label.Value, index, part, recognized)) continue;
                    }

                    // Record a unit only when the source states it explicitly. Never infer or convert
                    // economic policy from a blank price field.
                    if (part == "word/document.xml") MarkExplicitWaterUnit(xml);

                    InjectLabeledEmptyTableCells(xml, kind, roles, part, recognized, issues, contexts, paragraphs);
                    for (var index = 0; index < paragraphs.Length; index++)
                        if (!issues.Any(issue => issue.Part == part && issue.Order == index))
                            issues.AddRange(UnsupportedDocxRegions.Remaining(DocxTemplateValidator.Text(paragraphs[index]), originalTexts[index])
                                .Select(issue => Locate(issue, paragraphs[index], part, index, originalTexts[index])));
                    for (var n = 0; n < issues.Count; n++)
                        if (issues[n] is { OriginalText: null, Part: var issuePart, Order: { } issueOrder } issue &&
                            issuePart == part && issueOrder >= 0 && issueOrder < paragraphs.Length)
                            issues[n] = Locate(issue, paragraphs[issueOrder], part, issueOrder, originalTexts[issueOrder]) with
                            { Reason = issue.Reason ?? issue.Code };
                    foreach (var storyPart in new[] { part })
                    {
                        using var stream = zip.GetEntry(storyPart)!.Open(); stream.SetLength(0); xml.Save(stream, SaveOptions.DisableFormatting);
                    }
                }
            }
        }
        catch (Exception ex) when (ex is InvalidDataException or IOException or ArgumentException or System.Xml.XmlException or InvalidOperationException)
        {
            var error = new TemplateError("docx_package_invalid", "Không phân tích được cấu trúc DOCX an toàn.");
            return new(source, recognized, [new("docx_package_invalid", error.Message)], new([error], []));
        }

        var normalized = output.ToArray();
        var validation = new DocxTemplateValidator().Validate(normalized, kind);
        if (validation.IsValid)
        {
            var text = DocumentRecognitionPolicy.Text(normalized);
            foreach (var key in StaticContractFacts.AmountKeys(kind))
            {
                var amounts = StaticContractFacts.FixedAmounts(text, key);
                if (amounts.Count > 1 || amounts.Any(amount => amount < 0))
                    issues.Add(new("document_fixed_amount_conflict", "Mẫu có số tiền cố định mâu thuẫn hoặc không hợp lệ.", Field: key));
                else if (amounts.Count == 1)
                    issues.Add(new("document_fixed_amount", "Số tiền cố định chỉ được dùng khi khớp dữ liệu hợp đồng thật.", Field: key, Severity: "Warning", Blocking: false));
            }
            if (kind == ContractKind.Main)
            {
                foreach (var key in StaticContractFacts.PaymentNumberKeys)
                {
                    var numbers = StaticContractFacts.FixedPaymentNumbers(text, key);
                    if (numbers.Count > 1 || numbers.Any(number => !StaticContractFacts.ValidPaymentNumber(key, number)))
                        issues.Add(new("document_fixed_schedule_conflict", "Mẫu có kỳ hoặc ngày thanh toán cố định mâu thuẫn hoặc không hợp lệ.", Field: key));
                    else if (numbers.Count == 1)
                        issues.Add(new("document_fixed_schedule", "Kỳ hoặc ngày thanh toán cố định phải khớp dữ liệu hợp đồng thật.", Field: key, Severity: "Warning", Blocking: false));
                }
                if (StaticContractFacts.FixedServiceFees(text).Count > 0)
                    issues.Add(new("document_fixed_fee", "Mẫu có phí dịch vụ cố định; cần đối chiếu tên, đơn giá và đơn vị với biểu phí đã chốt.", Field: "Charges.Additional", Severity: "Warning", Blocking: false));
            }
        }
        return new(normalized, recognized.DistinctBy(x => (x.CanonicalKey, x.Part, x.Order)).ToArray(), issues, validation);
    }

    private static void MarkExplicitWaterUnit(XDocument document)
    {
        var passages = document.Descendants(W + "p").Select(DocxTemplateValidator.Text).ToList();
        passages.AddRange(document.Descendants(W + "tr").Select(row => string.Join(" ",
            row.Elements(W + "tc").SelectMany(cell => cell.Descendants(W + "p")).Select(DocxTemplateValidator.Text))));
        var units = passages.Select(ExplicitWaterUnit).Where(unit => unit is not null).Distinct(StringComparer.Ordinal).ToArray();
        if (units.Length == 1)
            document.Root!.SetAttributeValue(DocumentRecognitionPolicy.Namespace + "waterUnit", units[0]);
        else if (units.Length > 1)
            document.Root!.SetAttributeValue(DocumentRecognitionPolicy.Namespace + "waterUnit", "ambiguous");
    }

    internal static IReadOnlyDictionary<XElement, string> SemanticContexts(XDocument document)
    {
        var paragraphs = document.Descendants(W + "p").ToArray();
        return ResolveContexts(paragraphs, ResolvePartyRoles(string.Join('\n', paragraphs.Select(DocxTemplateValidator.Text))))
            .ToDictionary(pair => pair.Key, pair => pair.Value.ToString());
    }

    private static Dictionary<XElement, PartyContext> ResolveContexts(XElement[] paragraphs, PartyRoles roles)
    {
        var result = new Dictionary<XElement, PartyContext>();
        var context = PartyContext.None;
        var tables = new Dictionary<XElement, (PartyContext Default, Dictionary<int, PartyContext> Columns)>();
        foreach (var p in paragraphs)
        {
            var text = DocxTemplateValidator.Text(p);
            var heading = PartyHeadingIn(text, roles);
            var table = p.Ancestors(W + "tbl").FirstOrDefault();
            if (table is null)
            {
                if (heading != PartyContext.None) context = heading;
                else if (!string.IsNullOrWhiteSpace(text) && !IsGenericPartyField(text)) context = PartyContext.None;
                result[p] = context;
                continue;
            }
            if (!tables.TryGetValue(table, out var state)) state = (context, new());
            var cell = p.Ancestors(W + "tc").First();
            var cells = cell.Parent!.Elements(W + "tc").ToArray();
            var column = Array.IndexOf(cells, cell);
            var merged = cell.Element(W + "tcPr")?.Element(W + "vMerge") is not null ||
                (int?)cell.Element(W + "tcPr")?.Element(W + "gridSpan")?.Attribute(W + "val") > 1;
            if (heading != PartyContext.None && cells.Length == 1)
            {
                state.Default = heading; state.Columns.Clear();
                // Word often stores each line of a personal form in a separate one-cell table.
                if (table.Elements(W + "tr").All(r => r.Elements(W + "tc").Count() == 1)) context = heading;
            }
            else if (heading != PartyContext.None && !merged) state.Columns[column] = heading;
            var current = merged && cells.Length > 1 ? PartyContext.None : state.Columns.GetValueOrDefault(column, state.Default);
            // A non-field section in one column must not leak its stale party into later rows.
            if (heading == PartyContext.None && !string.IsNullOrWhiteSpace(text) && !Blank.IsMatch(text) && !IsGenericPartyField(text))
                state.Columns[column] = current = PartyContext.None;
            result[p] = current;
            tables[table] = state;
        }
        return result;
    }

    private static RecognitionIssue Locate(RecognitionIssue issue, XElement paragraph, string part, int index, string original)
    {
        var table = paragraph.Ancestors(W + "tbl").FirstOrDefault();
        var row = paragraph.Ancestors(W + "tr").FirstOrDefault();
        var cell = paragraph.Ancestors(W + "tc").FirstOrDefault();
        return issue with
        {
            Part = part,
            Order = index,
            OriginalText = original,
            Section = paragraph.Document?.Descendants(W + "p").TakeWhile(p => p != paragraph).Select(DocxTemplateValidator.Text)
                .LastOrDefault(text => Regex.IsMatch(LogicalDocxParagraph.Fold(text), @"^\s*dieu\s+\d+\b", RegexOptions.CultureInvariant, TimeSpan.FromSeconds(1))),
            Table = table is null ? null : paragraph.Document!.Descendants(W + "tbl").ToList().IndexOf(table),
            Row = row is null || table is null ? null : table.Elements(W + "tr").ToList().IndexOf(row),
            Column = cell is null || row is null ? null : row.Elements(W + "tc").ToList().IndexOf(cell)
        };
    }

    private static string? ExplicitWaterUnit(string passage)
    {
        var folded = LogicalDocxParagraph.Fold(passage);
        if (!Regex.IsMatch(folded, @"\b(?:tien\s+nuoc|don\s+gia\s+nuoc|gia\s+nuoc|nuoc\s+sinh\s+hoat)\b", RegexOptions.CultureInvariant, TimeSpan.FromSeconds(1))) return null;
        if (Regex.IsMatch(folded, @"(?:/|theo\s+)\s*(?:nguoi|person)\b|\bnguoi\s*/\s*thang\b", RegexOptions.CultureInvariant, TimeSpan.FromSeconds(1))) return "person";
        if (Regex.IsMatch(folded, @"(?:/|theo\s+)\s*(?:phong|room)\b|\bphong\s*/\s*thang\b", RegexOptions.CultureInvariant, TimeSpan.FromSeconds(1))) return "room";
        if (Regex.IsMatch(folded, @"(?:/|theo\s+)\s*(?:m3|m³|khoi|dong\s+ho|chi\s+so|meter)(?=$|[^\p{L}\p{N}])|\b(?:dong\s+ho|chi\s+so)\b", RegexOptions.CultureInvariant, TimeSpan.FromSeconds(1))) return "metered";
        if (Regex.IsMatch(folded, @"\b(?:co\s+dinh|fixed)\b", RegexOptions.CultureInvariant, TimeSpan.FromSeconds(1))) return "fixed";
        return null;
    }

    private static void CanonicalizeExistingTokens(XElement paragraph, string part, int order,
        List<RecognizedTemplateField> recognized, List<RecognitionIssue> issues)
    {
        var text = DocxTemplateValidator.Text(paragraph);
        foreach (Match match in Token.Matches(text).Cast<Match>().Reverse())
        {
            var field = ContractPlaceholderAliases.Resolve(match.Groups[1].Value);
            if (field is null) continue; // Preflight already reports unsupported tokens.
            var canonical = "{{" + field.Key + "}}";
            if (!string.Equals(match.Value, canonical, StringComparison.Ordinal))
                DocxPlaceholderProcessor.Replace(paragraph, match.Index, match.Length, canonical);
            var p = ContractPlaceholderAliases.Presentation(field.Key)!;
            recognized.Add(new(field.Key, p.Label, p.Group, part, order, "Đã nhận diện placeholder/alias có sẵn"));
        }
    }

    private static bool TryReplaceInlineBlank(XElement paragraph, string text, LabelMatch label, int order, string part,
        List<RecognizedTemplateField> recognized)
    {
        var startAt = label.Start + label.Length;
        var match = Blank.Match(text, startAt);
        int start, length;
        if (match.Success && OnlySeparator(text[startAt..match.Index]))
        { start = match.Index; length = match.Length; }
        else if (text[startAt..].Contains(':') && OnlySeparator(text[startAt..]))
        { start = text.Length; length = 0; }
        else return false;

        if (length == 0 && IsTableLabelCell(paragraph)) return false;
        if (length == 0) AppendText(paragraph, "{{" + label.Field.Key + "}}");
        else DocxPlaceholderProcessor.Replace(paragraph, start, length, "{{" + label.Field.Key + "}}");
        AddRecognized(label.Field.Key, part, order, "Nhãn rõ ràng + vùng trống", recognized);
        return true;
    }

    private static bool TryReplaceSignatureBlank(XElement paragraph, string text, LabelMatch label, int order, string part,
        List<RecognizedTemplateField> recognized)
    {
        var startAt = label.Start + label.Length;
        var marker = Blank.Match(text, startAt);
        if (!marker.Success || !OnlySeparator(text[startAt..marker.Index])) return false;
        DocxPlaceholderProcessor.Replace(paragraph, marker.Index, marker.Length, "");
        var properties = paragraph.Element(W + "pPr") is { } pPr ? new XElement(pPr) : null;
        var sourceRun = paragraph.Elements(W + "r").FirstOrDefault();
        var runProperties = sourceRun?.Element(W + "rPr") is { } rPr ? new XElement(rPr) : null;
        var run = new XElement(W + "r"); if (runProperties is not null) run.Add(runProperties);
        run.Add(new XElement(W + "t", "{{" + label.Field.Key + "}}"));
        var anchor = new XElement(W + "p"); if (properties is not null) anchor.Add(properties); anchor.Add(run);
        paragraph.AddAfterSelf(anchor);
        AddRecognized(label.Field.Key, part, order, "Nhãn chữ ký + dòng ký riêng", recognized);
        return true;
    }

    private static void InjectLabeledEmptyTableCells(XDocument xml, ContractKind kind,
        PartyRoles roles, string part, List<RecognizedTemplateField> recognized, List<RecognitionIssue> issues,
        IReadOnlyDictionary<XElement, PartyContext> contexts, XElement[] originalParagraphs)
    {
        foreach (var row in xml.Descendants(W + "tr"))
        {
            var cells = row.Elements(W + "tc").ToArray();
            for (var i = 0; i + 1 < cells.Length; i++)
            {
                var labelText = string.Join(" ", cells[i].Descendants(W + "p").Select(DocxTemplateValidator.Text)).Trim();
                var nextText = string.Join(" ", cells[i + 1].Descendants(W + "p").Select(DocxTemplateValidator.Text)).Trim();
                if (labelText.Length == 0 || Blank.IsMatch(labelText) || Token.IsMatch(labelText) || (nextText.Length != 0 && !Blank.IsMatch(nextText))) continue;
                var labelParagraph = cells[i].Descendants(W + "p").FirstOrDefault();
                var context = labelParagraph is null ? PartyContext.None : contexts.GetValueOrDefault(labelParagraph);
                var order = labelParagraph is null ? -1 : Array.IndexOf(originalParagraphs, labelParagraph);
                var unavailable = labelParagraph is null ? [] : UnsupportedDocxRegions.Find(labelParagraph, labelText + ": " + (nextText.Length == 0 ? "____" : nextText), kind, context.ToString());
                if (labelParagraph is not null && unavailable.Count > 0)
                {
                    issues.AddRange(unavailable.Select(issue => Locate(issue with
                    {
                        Start = 0,
                        End = labelText.Length,
                        Reason = issue.Blocking ? "UnsupportedTableBlank" : issue.Reason
                    }, labelParagraph, part, order, labelText)));
                    if (unavailable.Any(issue => issue.Blocking)) continue;
                }
                var label = FindLabel(labelText, kind, context, roles);
                if (label is null)
                {
                    if (labelParagraph is not null)
                        issues.Add(Locate(new("recognition_ambiguous", "Nhãn ô bảng hoặc vai trò chưa xác định an toàn.", Start: 0, End: labelText.Length, Reason: "UnresolvedTableLabel"), labelParagraph, part, order, labelText));
                    continue;
                }
                var valueParagraph = cells[i + 1].Descendants(W + "p").FirstOrDefault();
                var valueContext = valueParagraph is null ? PartyContext.None : contexts.GetValueOrDefault(valueParagraph);
                if (labelParagraph is not null && (cells[i].Descendants(W + "p").Count() > 1 ||
                    context != PartyContext.None && valueContext != PartyContext.None && context != valueContext))
                {
                    issues.Add(Locate(new("recognition_ambiguous", "Ranh giới ô bảng không xác định an toàn.", Reason: "TableBoundary"), labelParagraph, part, order, labelText));
                    continue;
                }
                if (!label.Value.HasUnambiguousRole)
                {
                    issues.Add(new("recognition_ambiguous", "Ô bảng chưa xác định rõ thuộc tính hoặc bên hợp đồng; BHOME không tự điền.", part, order));
                    continue;
                }
                var paragraphs = cells[i + 1].Elements(W + "p").ToArray();
                if (paragraphs.Length == 0) continue;
                if (label.Value.Field.Type == PlaceholderType.Signature)
                {
                    var paragraph = paragraphs.FirstOrDefault(p => DocxTemplateValidator.Text(p).Length == 0);
                    if (paragraph is null) continue;
                    SetEmptyParagraph(paragraph, "{{" + label.Value.Field.Key + "}}");
                }
                else
                {
                    var paragraph = paragraphs.FirstOrDefault(p => Blank.IsMatch(DocxTemplateValidator.Text(p))) ?? paragraphs.First();
                    var text = DocxTemplateValidator.Text(paragraph);
                    if (text.Length > 0)
                    {
                        var marker = Blank.Match(text);
                        if (!marker.Success || text[..marker.Index].Trim().Length > 0 || text[(marker.Index + marker.Length)..].Trim().Length > 0) continue;
                        DocxPlaceholderProcessor.Replace(paragraph, marker.Index, marker.Length, "{{" + label.Value.Field.Key + "}}");
                    }
                    else SetEmptyParagraph(paragraph, "{{" + label.Value.Field.Key + "}}");
                }
                AddRecognized(label.Value.Field.Key, part, order, "Nhãn ô bảng + ô kế bên để trống", recognized);
            }
        }
    }

    private static void SetEmptyParagraph(XElement paragraph, string value)
    {
        var text = paragraph.Descendants(W + "t").FirstOrDefault();
        if (text is not null) { text.Value = value; return; }
        var run = paragraph.Elements(W + "r").FirstOrDefault();
        if (run is null) { run = new XElement(W + "r"); paragraph.Add(run); }
        run.Add(new XElement(W + "t", value));
    }

    private static bool TrySignatureHeadings(XElement paragraph, string text, PartyRoles roles, string part, int order,
        List<RecognizedTemplateField> recognized, List<RecognitionIssue> issues)
    {
        if (Token.IsMatch(text) || part != "word/document.xml") return false;
        var matching = new LogicalDocxParagraph(paragraph).MatchingText();
        var folded = matching.Text;
        const string signaturePattern = @"(?:dai\s+dien\s+)?(?:ben\s+(?:cho\s+thue|thue|a\b|b\b)|chu\s+nha|nguoi\s+thue|khach\s+thue)";
        var matches = Regex.Matches(folded, signaturePattern, RegexOptions.CultureInvariant, TimeSpan.FromSeconds(1)).Cast<Match>().ToArray();
        if (matches.Length is < 1 or > 2 ||
            Regex.Replace(folded, signaturePattern, "", RegexOptions.CultureInvariant, TimeSpan.FromSeconds(1)).Trim().Trim(':').Length != 0) return false;
        // Party definitions are not signature headings.
        if (paragraph.ElementsAfterSelf().FirstOrDefault() is { } next && IsGenericPartyField(DocxTemplateValidator.Text(next))) return false;
        var keys = new List<string>();
        foreach (var match in matches)
        {
            var label = ContractPlaceholderAliases.Normalize(match.Value);
            string? key = label.EndsWith("cho thue", StringComparison.Ordinal) || label.EndsWith("chu nha", StringComparison.Ordinal) ? "Signature.Owner" : label.EndsWith("thue", StringComparison.Ordinal) ? "Signature.Tenant" :
                label.EndsWith("ben a", StringComparison.Ordinal) ? roles.OwnerIsA == true ? "Signature.Owner" : roles.TenantIsA == true ? "Signature.Tenant" : null :
                roles.OwnerIsA == false ? "Signature.Owner" : roles.TenantIsA == false ? "Signature.Tenant" : null;
            if (key is null || keys.Contains(key))
            { issues.Add(new("signature_role_ambiguous", "Chưa xác định được bên cho thuê và bên thuê tại vùng ký.", part, order)); return true; }
            keys.Add(key);
        }
        var existingAnchors = Token.Matches(string.Join("\n", paragraph.Document!.Descendants(W + "p").Select(DocxTemplateValidator.Text)))
            .Cast<Match>().Select(m => ContractPlaceholderAliases.Resolve(m.Groups[1].Value)?.Key).ToHashSet();
        if (keys.All(existingAnchors.Contains)) return true;
        if (keys.Any(existingAnchors.Contains))
        { issues.Add(new("signature_position_unresolved", "Mẫu đã có một vùng ký nhưng chưa xác định an toàn vùng ký còn lại.", part, order)); return true; }
        // Keep headings in place; add only the reserved empty signing line beneath them.
        var anchor = new XElement(W + "p");
        for (var i = 0; i < keys.Count; i++)
            anchor.SetAttributeValue(DocumentRecognitionPolicy.Namespace + (keys[i] == "Signature.Owner" ? "ownerHeading" : "tenantHeading"), text[matching.Starts[matches[i].Index]..matching.Ends[matches[i].Index + matches[i].Length - 1]].Trim());
        var properties = paragraph.Element(W + "pPr") is { } sourceProperties ? new XElement(sourceProperties) : new XElement(W + "pPr");
        properties.Elements(W + "pageBreakBefore").Remove();
        properties.Elements(W + "jc").Remove();
        if (keys.Count == 2)
        {
            var section = paragraph.Document?.Descendants(W + "sectPr").LastOrDefault();
            var pageWidth = (int?)section?.Element(W + "pgSz")?.Attribute(W + "w") ?? 12240;
            var left = (int?)section?.Element(W + "pgMar")?.Attribute(W + "left") ?? 1440;
            var right = (int?)section?.Element(W + "pgMar")?.Attribute(W + "right") ?? 1440;
            var cellWidth = (int?)paragraph.Ancestors(W + "tc").FirstOrDefault()?.Element(W + "tcPr")?.Element(W + "tcW")?.Attribute(W + "w");
            var midpoint = (cellWidth is > 0 ? cellWidth.Value : pageWidth - left - right) / 2;
            if (midpoint < 1500) { issues.Add(new("signature_position_unresolved", "Vùng ký quá hẹp để đặt hai chữ ký an toàn.", part, order)); return true; }
            properties.Elements(W + "tabs").Remove();
            properties.Add(new XElement(W + "tabs", new XElement(W + "tab", new XAttribute(W + "val", "left"), new XAttribute(W + "pos", midpoint))));
        }
        properties.Elements(W + "spacing").Remove();
        properties.Add(new XElement(W + "spacing", new XAttribute(W + "after", "0")));
        properties.Elements(W + "keepNext").Remove(); properties.Add(new XElement(W + "keepNext"));
        anchor.Add(properties);
        for (var i = 0; i < keys.Count; i++)
        {
            if (i != 0) anchor.Add(new XElement(W + "r", new XElement(W + "tab")));
            anchor.Add(new XElement(W + "r", new XElement(W + "rPr", new XElement(W + "sz", new XAttribute(W + "val", "12"))), new XElement(W + "t", "{{" + keys[i] + "}}")));
            AddRecognized(keys[i], part, order, "Vai trò đã định nghĩa + tiêu đề vùng ký", recognized);
        }
        // Keep the role heading with its generated signing line. Otherwise a
        // different preview value length can push only the marker to the next page.
        var headingProperties = paragraph.Element(W + "pPr");
        if (headingProperties is null) { headingProperties = new XElement(W + "pPr"); paragraph.AddFirst(headingProperties); }
        if (headingProperties.Element(W + "keepNext") is null) headingProperties.Add(new XElement(W + "keepNext"));
        // Word may discard paragraph-after spacing at a page boundary. Reserve
        // real flow height, kept with heading + anchor, rather than relying on it.
        var reserve = new XElement(W + "p", new XElement(W + "pPr",
            new XElement(W + "spacing", new XAttribute(W + "before", "0"), new XAttribute(W + "after", "0"), new XAttribute(W + "line", "2200"), new XAttribute(W + "lineRule", "exact"))),
            new XElement(W + "r", new XElement(W + "t", new XAttribute(XNamespace.Xml + "space", "preserve"), " ")));
        paragraph.AddAfterSelf(anchor, reserve);
        return true;
    }

    private static void AppendText(XElement paragraph, string value)
    {
        var text = paragraph.Descendants(W + "t").LastOrDefault();
        if (text is not null) { text.Value += value; text.SetAttributeValue(XNamespace.Xml + "space", "preserve"); return; }
        paragraph.Add(new XElement(W + "r", new XElement(W + "t", new XAttribute(XNamespace.Xml + "space", "preserve"), value)));
    }

    private static bool IsTableLabelCell(XElement paragraph)
    {
        var cell = paragraph.Ancestors(W + "tc").FirstOrDefault();
        var row = cell?.Parent;
        if (cell is null || row?.Name != W + "tr") return false;
        var cells = row.Elements(W + "tc").ToArray();
        var index = Array.IndexOf(cells, cell);
        return index >= 0 && index + 1 < cells.Length &&
            cells[index + 1].Descendants(W + "p").Select(DocxTemplateValidator.Text).All(x => string.IsNullOrWhiteSpace(x) || Blank.IsMatch(x));
    }

    private static LabelMatch? FindLabel(string text, ContractKind kind, PartyContext context,
        PartyRoles roles)
    {
        var normalized = ContractPlaceholderAliases.Normalize(text);
        var leadingText = Blank.Match(text) is { Success: true } blank ? text[..blank.Index] : text;
        var normalizedLeading = ContractPlaceholderAliases.Normalize(leadingText).Trim();
        var candidateKeys = new HashSet<string>(StringComparer.Ordinal);
        foreach (var (key, labels) in Labels)
        {
            if (ContractPlaceholderCatalog.Find(key) is not { } field || !field.Kinds.Contains(kind)) continue;
            if (labels.Any(label => BeginsWithLabel(normalized, ContractPlaceholderAliases.Normalize(label)))) candidateKeys.Add(key);
        }
        foreach (var field in ContractPlaceholderCatalog.All.Where(x => x.Kinds.Contains(kind)))
        {
            var presentation = ContractPlaceholderAliases.Presentation(field.Key)!;
            if (new[] { presentation.Label }.Concat(presentation.Aliases)
                .Any(label => BeginsWithLabel(normalized, ContractPlaceholderAliases.Normalize(label)))) candidateKeys.Add(field.Key);
        }
        if (candidateKeys.Count == 0 && context != PartyContext.None)
        {
            var generic = normalized.Trim();
            var prefix = context == PartyContext.Owner ? "Owner." : "Tenant.";
            var property = new (string Label, string Property)[]
            {
                ("ho va ten", "FullName"), ("ho ten", "FullName"), ("ten", "FullName"), ("ong ba", "FullName"),
                ("so cccd", "CitizenNumber"), ("cccd", "CitizenNumber"), ("can cuoc cong dan", "CitizenNumber"), ("so can cuoc", "CitizenNumber"), ("cmnd so", "CitizenNumber"), ("so cmnd", "CitizenNumber"), ("cmnd", "CitizenNumber"),
                ("ngay cap cccd", "IdentityIssueDate"), ("ngay cap", "IdentityIssueDate"),
                ("noi cap cccd", "IdentityIssuePlace"), ("noi cap", "IdentityIssuePlace"),
                ("dia chi thuong tru", "Address"), ("noi dang ky hk thuong tru", "Address"), ("noi dang ky hk", "Address"), ("dia chi", "Address"),
                ("so dien thoai", "Phone"), ("dien thoai", "Phone"),
                ("ngay sinh", "DateOfBirth"), ("sinh ngay", "DateOfBirth"),
                ("nam sinh", kind == ContractKind.Holding ? "BirthYear" : "DateOfBirth"),
                ("chu ky", "Signature"), ("ky ten", "Signature"), ("dai dien ky", "Signature")
            }.FirstOrDefault(x => BeginsWithLabel(generic, x.Label)).Property;
            if (property is not null) candidateKeys.Add(property == "Signature" ? prefix == "Owner." ? "Signature.Owner" : "Signature.Tenant" : prefix + property);
        }
        if (candidateKeys.Count == 0 && roles.OwnerIsA.HasValue && roles.TenantIsA.HasValue && roles.OwnerIsA != roles.TenantIsA)
        {
            if (normalizedLeading is "ben a" or "ben b")
            {
                var isA = normalizedLeading == "ben a";
                var owner = isA == roles.OwnerIsA.Value;
                candidateKeys.Add(owner ? "Owner.FullName" : "Tenant.FullName");
            }
        }
        if (candidateKeys.Count != 1) return null;
        var candidate = candidateKeys.Single();
        var fieldDefinition = ContractPlaceholderCatalog.Find(candidate);
        if (fieldDefinition is null || !fieldDefinition.Kinds.Contains(kind)) return null;
        if (fieldDefinition.Type == PlaceholderType.Signature && !HasExplicitSignatureLabel(text) && context == PartyContext.None)
            return new(fieldDefinition, 0, 0, false);
        var rawIndex = text.Length - text.TrimStart().Length;
        var trimmed = text[rawIndex..];
        var matchingLabels = (Labels.GetValueOrDefault(candidate) ?? []).Concat(
            new[] { ContractPlaceholderAliases.Presentation(candidate)!.Label }
                .Concat(ContractPlaceholderAliases.Presentation(candidate)!.Aliases)).Distinct(StringComparer.Ordinal);
        var rawLength = matchingLabels.Select(x => RawPrefixLength(trimmed, x)).Where(x => x > 0).DefaultIfEmpty(0).Min();
        if (rawLength == 0 && context != PartyContext.None)
        {
            var genericLabels = new[] { "Họ và tên", "Họ tên", "Tên", "Ông/bà", "Số CCCD", "CCCD", "CMND số", "Số CMND", "Căn cước công dân", "Số căn cước", "Ngày cấp CCCD", "Ngày cấp", "Nơi cấp CCCD", "Nơi cấp", "Địa chỉ thường trú", "Nơi đăng ký HK thường trú", "Nơi đăng ký HK", "Địa chỉ", "Số điện thoại", "Điện thoại", "Ngày sinh", "Sinh ngày", "Năm sinh", "Chữ ký", "Ký tên", "Đại diện ký" };
            var genericLabel = genericLabels.FirstOrDefault(x => BeginsWithLabel(normalized, ContractPlaceholderAliases.Normalize(x)));
            if (genericLabel is not null) rawLength = RawPrefixLength(trimmed, genericLabel);
        }
        if (rawLength == 0 && candidate is "Owner.FullName" or "Tenant.FullName" or "Owner.CitizenNumber" or "Tenant.CitizenNumber")
        {
            var roleLabel = candidate.StartsWith("Owner.", StringComparison.Ordinal) ? "Bên cho thuê" : "Bên thuê";
            if (BeginsWithLabel(normalized, ContractPlaceholderAliases.Normalize(roleLabel))) rawLength = RawPrefixLength(trimmed, roleLabel);
        }
        if (rawLength == 0 && normalizedLeading is "ben a" or "ben b") rawLength = RawPrefixLength(trimmed, normalizedLeading == "ben a" ? "Bên A" : "Bên B");
        return new(fieldDefinition, rawIndex, rawLength, rawLength > 0);
    }

    private static bool BeginsWithLabel(string normalizedText, string normalizedLabel) => normalizedLabel.Length > 0 &&
        (normalizedText == normalizedLabel || normalizedText.StartsWith(normalizedLabel + " ", StringComparison.Ordinal));

    private static int RawPrefixLength(string text, string label)
    {
        var normalizedLabel = ContractPlaceholderAliases.Normalize(label);
        for (var length = 1; length <= text.Length; length++)
        {
            var normalizedPrefix = ContractPlaceholderAliases.Normalize(text[..length]);
            if (normalizedPrefix == normalizedLabel) return length;
            if (normalizedPrefix.Length > normalizedLabel.Length && !normalizedPrefix.StartsWith(normalizedLabel, StringComparison.Ordinal)) break;
        }
        return 0;
    }

    private static bool IsAmbiguousBlank(string text)
    {
        var normalized = ContractPlaceholderAliases.Normalize(text);
        var generic = new[] { "ho ten", "ten", "dia chi", "cccd", "so cccd", "ngay sinh", "nam sinh", "ben a", "ben b", "tien coc", "tien dat coc", "dia chi" };
        if (!generic.Any(x => BeginsWithLabel(normalized, x)) && !IsGenericPartyField(text)) return false;
        var marker = Blank.Match(text);
        if (marker.Success) return true;
        var colon = text.IndexOfAny([':', '：']);
        return colon >= 0 && text[(colon + 1)..].Trim().Length == 0;
    }

    private static bool OnlySeparator(string text) => text.All(c => char.IsWhiteSpace(c) || c is ':' or '：' or '-' or '–' or '—');

    private static bool HasExplicitSignatureLabel(string text)
    {
        var normalized = ContractPlaceholderAliases.Normalize(text);
        return normalized.Contains("chu ky", StringComparison.Ordinal) || normalized.Contains("ky ten", StringComparison.Ordinal) ||
            normalized.Contains("dai dien", StringComparison.Ordinal);
    }

    private static PartyContext PartyHeadingIn(string text, PartyRoles roles)
    {
        var normalized = Regex.Replace(ContractPlaceholderAliases.Normalize(text), @"^\d+\.?\s*", "", RegexOptions.CultureInvariant, TimeSpan.FromSeconds(1));
        var ownerTerm = normalized.Contains("chu nha", StringComparison.Ordinal) || normalized.Contains("ben cho thue", StringComparison.Ordinal) || normalized.Contains("nguoi cho thue", StringComparison.Ordinal);
        var tenantTerm = normalized.Contains("nguoi thue", StringComparison.Ordinal) || normalized.Contains("ben thue", StringComparison.Ordinal) || normalized.Contains("khach thue", StringComparison.Ordinal);
        var heading = normalized.StartsWith("dai dien", StringComparison.Ordinal) || normalized.StartsWith("thong tin", StringComparison.Ordinal) ||
            normalized.StartsWith("chu nha", StringComparison.Ordinal) || normalized.StartsWith("ben cho thue", StringComparison.Ordinal) || normalized.StartsWith("nguoi cho thue", StringComparison.Ordinal) ||
            normalized.StartsWith("nguoi thue", StringComparison.Ordinal) || normalized.StartsWith("ben thue", StringComparison.Ordinal) || normalized.StartsWith("khach thue", StringComparison.Ordinal) || normalized is "ben a" or "ben b";
        var ownerParty = normalized.Contains("ben a", StringComparison.Ordinal) && roles.OwnerIsA == true || normalized.Contains("ben b", StringComparison.Ordinal) && roles.OwnerIsA == false;
        var tenantParty = normalized.Contains("ben a", StringComparison.Ordinal) && roles.TenantIsA == true || normalized.Contains("ben b", StringComparison.Ordinal) && roles.TenantIsA == false;
        var owner = normalized is "chu nha" or "ben cho thue" or "nguoi cho thue" or "thong tin chu nha" or "thong tin ben cho thue" || heading && ownerTerm && ownerParty ||
            roles.OwnerIsA == true && normalized is "ben a" or "thong tin ben a" || roles.OwnerIsA == false && normalized is "ben b" or "thong tin ben b";
        var tenant = normalized is "nguoi thue" or "ben thue" or "khach thue" or "thong tin nguoi thue" or "thong tin ben thue" || heading && tenantTerm && tenantParty ||
            roles.TenantIsA == true && normalized is "ben a" or "thong tin ben a" || roles.TenantIsA == false && normalized is "ben b" or "thong tin ben b";
        if (owner == tenant) return PartyContext.None;
        return owner ? PartyContext.Owner : PartyContext.Tenant;
    }

    private static bool IsGenericPartyField(string text)
    {
        if (ContextualDocxFields.IsPartyField(text)) return true;
        var normalized = ContractPlaceholderAliases.Normalize(text);
        return new[] { "ho va ten", "ho ten", "ten", "ong ba", "so cccd", "cccd", "can cuoc cong dan", "so can cuoc", "so cmnd", "cmnd", "ngay cap cccd", "ngay cap", "noi cap cccd", "noi cap", "hktt", "ho khau thuong tru", "dia chi thuong tru", "noi dang ky hk", "dia chi", "so dien thoai", "dien thoai", "ngay sinh", "sinh ngay", "nam sinh", "chu ky", "ky ten", "dai dien ky" }
            .Any(label => BeginsWithLabel(normalized, label));
    }

    private static PartyRoles ResolvePartyRoles(string text)
    {
        var lines = text.Split('\n').Select(ContractPlaceholderAliases.Normalize).ToArray();
        bool HasRole(string role, params string[] terms) => lines.Any(line =>
            Regex.IsMatch(line, @"^(?:\d+\.?\s*)?(?:dai dien |thong tin )?(?:ben |chu nha|chu tro|nguoi |khach )", RegexOptions.CultureInvariant, TimeSpan.FromSeconds(1)) &&
            !line.Contains("dong y cho", StringComparison.Ordinal) && !line.Contains("trach nhiem", StringComparison.Ordinal) &&
            line.Contains(role, StringComparison.Ordinal) && terms.Any(term => line.Contains(term, StringComparison.Ordinal)));
        var ownerTerms = new[] { "chu nha", "ben cho thue", "nguoi cho thue" };
        var tenantTerms = new[] { "nguoi thue", "ben thue", "khach thue" };
        var ownerA = HasRole("ben a", ownerTerms);
        var tenantA = HasRole("ben a", tenantTerms);
        var ownerB = HasRole("ben b", ownerTerms);
        var tenantB = HasRole("ben b", tenantTerms);
        if (ownerA && ownerB || tenantA && tenantB || ownerA && tenantA || ownerB && tenantB) return new(null, null);
        bool? ownerIsA = ownerA == ownerB ? null : ownerA;
        bool? tenantIsA = tenantA == tenantB ? null : tenantA;
        if (ownerIsA == tenantIsA) { ownerIsA = null; tenantIsA = null; }
        return new(ownerIsA, tenantIsA);
    }

    private static void AddRecognized(string key, string part, int order, string method, List<RecognizedTemplateField> list)
    {
        var presentation = ContractPlaceholderAliases.Presentation(key)!;
        list.Add(new(key, presentation.Label, presentation.Group, part, order, method));
    }

    private static IReadOnlyDictionary<string, string[]> BuildLabels() => new Dictionary<string, string[]>(StringComparer.Ordinal)
    {
        ["Owner.FullName"] = ["Tên chủ nhà", "Họ tên chủ nhà", "Họ và tên chủ nhà", "Người cho thuê", "Bên cho thuê", "Đại diện bên cho thuê"],
        ["Owner.CitizenNumber"] = ["CCCD chủ nhà", "Số CCCD chủ nhà", "CCCD bên cho thuê", "Số CCCD bên cho thuê"],
        ["Owner.DateOfBirth"] = ["Ngày sinh chủ nhà"],
        ["Owner.BirthYear"] = ["Năm sinh chủ nhà"],
        ["Owner.IdentityIssueDate"] = ["Ngày cấp CCCD chủ nhà"],
        ["Owner.IdentityIssuePlace"] = ["Nơi cấp CCCD chủ nhà"],
        ["Owner.Address"] = ["Địa chỉ thường trú chủ nhà"],
        ["Owner.Phone"] = ["Số điện thoại chủ nhà"],
        ["Tenant.FullName"] = ["Tên người thuê", "Họ tên người thuê", "Họ và tên người thuê", "Khách thuê", "Người thuê phòng", "Bên thuê", "Đại diện bên thuê"],
        ["Tenant.CitizenNumber"] = ["CCCD người thuê", "Số CCCD người thuê", "CCCD bên thuê", "Số CCCD bên thuê"],
        ["Tenant.DateOfBirth"] = ["Ngày sinh người thuê"],
        ["Tenant.BirthYear"] = ["Năm sinh người thuê"],
        ["Tenant.IdentityIssueDate"] = ["Ngày cấp CCCD người thuê"],
        ["Tenant.IdentityIssuePlace"] = ["Nơi cấp CCCD người thuê"],
        ["Tenant.Address"] = ["Địa chỉ thường trú người thuê"],
        ["Tenant.Phone"] = ["Số điện thoại người thuê"],
        ["Contract.Id"] = ["Mã hợp đồng"],
        ["Document.Date"] = ["Ngày lập hợp đồng"],
        ["Room.Number"] = ["Số phòng", "Phòng số", "Số hiệu phòng"],
        ["Location.Name"] = ["Tên cơ sở"],
        ["Location.Address"] = ["Địa chỉ cơ sở", "Địa chỉ phòng thuê"],
        ["Room.Area"] = ["Diện tích phòng"],
        ["Contract.StartDate"] = ["Ngày bắt đầu thuê", "Ngày bắt đầu hợp đồng"],
        ["Contract.EndDate"] = ["Ngày kết thúc thuê", "Ngày kết thúc hợp đồng"],
        ["Contract.MonthlyRent"] = ["Giá thuê", "Tiền thuê", "Tiền phòng", "Đơn giá thuê", "Giá thuê hàng tháng", "Giá thuê tháng"],
        ["Contract.SecurityDeposit"] = ["Tiền đặt cọc thuê", "Tiền cọc thuê", "Tiền bảo đảm thuê"],
        ["Holding.DepositAmount"] = ["Tiền giữ chỗ", "Tiền đặt cọc giữ chỗ", "Tiền cọc giữ chỗ"],
        ["Holding.ExpiresAt"] = ["Hạn giữ chỗ", "Ngày hết hạn giữ chỗ"],
        ["Contract.PaymentTerms"] = ["Điều kiện thanh toán"],
        ["Utilities.ElectricityRate"] = ["Đơn giá điện"],
        ["Utilities.WaterRate"] = ["Đơn giá nước"],
        ["Charges.Additional"] = ["Các khoản phí bổ sung"],
        ["Occupants.Names"] = ["Danh sách người cùng ở", "Người cùng ở"],
        ["Contract.Terms"] = ["Điều khoản hợp đồng", "Điều khoản bổ sung", "Nội quy đã thỏa thuận"],
        ["Document.DraftNotice"] = ["Nhãn bản nháp"],
        ["Signature.Owner"] = ["Chữ ký chủ nhà", "Chữ ký bên cho thuê", "Đại diện bên cho thuê ký", "Chủ nhà ký"],
        ["Signature.Tenant"] = ["Chữ ký người thuê", "Chữ ký bên thuê", "Đại diện bên thuê ký", "Người thuê ký"]
    };

    private enum PartyContext { None, Owner, Tenant }
    private readonly record struct PartyRoles(bool? OwnerIsA, bool? TenantIsA);
    private readonly record struct LabelMatch(PlaceholderDefinition Field, int Start, int Length, bool HasUnambiguousRole);
}
