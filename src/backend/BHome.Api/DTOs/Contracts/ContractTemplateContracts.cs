namespace BHome.Application.Contracts;

public sealed record TemplateIssueSource(string OriginalText, int ParagraphIndex, int? Start, int? End,
    int? TableIndex, int? RowIndex, int? ColumnIndex, string? Section, string? Reason);
public sealed record TemplateIssue(string Code, string Message, string? Placeholder, string? Part,
    string? FieldIdentifier = null, string Severity = "Error", bool Blocking = true, TemplateIssueSource? Source = null);
public sealed record TemplateRecognitionItem(string State, string Name, string Group, string Location, string Explanation, bool Blocking,
    string Severity = "Passed", string? OriginalText = null, string? Resolution = null, TemplateCorrection? Correction = null);
public sealed record TemplateCorrection(string Type, string Reason, string Instruction, string? Example, string Stage);
public sealed record TemplateChecklistField(string FieldId, string Name, string Group, string State, bool Required,
    bool Detected, bool TemplateValidated, bool DataRequiredWhenReferenced, bool DisplayWhenNonempty,
    IReadOnlyList<TemplateRecognitionItem> Issues, TemplateCorrection Guidance);
public sealed record TemplateChecklist(string FileName, string ContractType, string Status, bool CanPreview, bool CanConfirm,
    int RequiredPassed, int RequiredTotal, int ErrorCount, int WarningCount, IReadOnlyList<TemplateChecklistField> Fields,
    IReadOnlyList<TemplateRecognitionItem> DocumentIssues);
public sealed record TemplateStandardField(string Name, string Group, bool RequiredInDocument, bool RequiredWhenReferenced,
    bool DisplayWhenNonempty, string Example, string UnsupportedExample, string Instruction);
public sealed record TemplateStandard(string ContractType, string Introduction, IReadOnlyList<TemplateStandardField> Fields);
public sealed record ManagedContractTemplateView(Guid Id, string Name, string ContractType, string Status, DateTimeOffset CreatedAt,
    IReadOnlyList<ContractTemplateVersionView> Versions);
public sealed record ContractTemplateVersionView(Guid Id, Guid TemplateId, int VersionNumber, string OriginalFileName,
    long FileSize, string Sha256, string Status, IReadOnlyList<TemplateIssue> Validation, string? PreviewHash,
    DateTimeOffset CreatedAt, DateTimeOffset? ConfirmedAt);
public sealed record TemplateConfirmation(string TemplateHash, string PreviewHash, bool HumanReviewed, bool TermsAccepted, bool WarningsAccepted = false);
public sealed record TemplateAssignmentInput(Guid TemplateVersionId, int ExpectedRevision);
public sealed record TemplateAssignmentView(Guid LocationId, string ContractType, Guid TemplateVersionId, string TemplateHash, bool IsDefault, int Revision);
// Reserved for Phase 4 metadata binding. Not written to Contracts in Phase 3.
public sealed record ContractTemplateBinding(Guid TemplateVersionId, string TemplateHash, int CatalogVersion, int RendererVersion);
public sealed record TemplatePlaceholderView(string Key, string Type, string Meaning, string Formatter, bool RequiredInTemplate,
    bool RequiredData, string RequiredCondition, string EmptyValue, string Classification = "Optional",
    string? Group = null, string? Example = null, IReadOnlyList<string>? Covers = null,
    bool UsableInConfiguration = false);
public sealed record TemplatePreviewView(Guid VersionId, string TemplateHash, string PreviewHash, string Status);
public sealed record ContractTemplateCreateInput(string Name);
public sealed record TemplateResolveView(Guid LocationId, string ContractType, Guid TemplateVersionId,
    string TemplateHash, bool IsDefault, int Revision, string OriginalFileName, long FileSize);
public sealed record ContractTemplateDefaultView(Guid Id, string Name, string ContractType, int VersionNumber,
    string Sha256, long FileSize, string Status, IReadOnlyList<TemplateIssue> Validation);
public sealed record TemplateFileDownload(byte[] Content, string FileName, string ContentType);

internal sealed class TemplateVersionRow
{
    public Guid Id { get; set; }
    public Guid TemplateId { get; set; }
    public Guid OwnerId { get; set; }
    public string ContractType { get; set; } = "";
    public int VersionNumber { get; set; }
    public string OriginalFileName { get; set; } = "";
    public string StorageKey { get; set; } = "";
    public long FileSize { get; set; }
    public string Sha256 { get; set; } = "";
    public string ValidationJson { get; set; } = "[]";
    public string Status { get; set; } = "";
    public string PreviewKey { get; set; } = "";
    public string? PreviewHash { get; set; }
    public long? PreviewSize { get; set; }
    public Guid? PreviewViewedBy { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset? ConfirmedAt { get; set; }
}
