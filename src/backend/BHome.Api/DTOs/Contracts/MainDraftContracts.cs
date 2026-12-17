using BHome.Application.Ocr;
using BHome.Application.PropertyManagement;
using BHome.Domain.TenantContracts;
using System.ComponentModel.DataAnnotations;

namespace BHome.Application.Contracts;

// A draft has an identified, verified Resident; an online Tenant account is not required yet.
public sealed record MainDraftInput(Guid RoomId, Guid RepresentativeResidentId,
    Guid[] ResidentIds, DateOnly StartDate, DateOnly EndDate,
    [StringLength(4000)] string Notes, [StringLength(30)] string? TenantPhone,
    [StringLength(200)] string TenantPlaceOfIssue, int ExpectedVersion = 0,
    [EmailAddress, StringLength(256)]
    [property: System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    string? TenantEmail = null, int RentPaymentPeriods = 1)
{ public override string ToString() => "Main tenancy draft input (personal supplements omitted)"; }
public sealed record LessorProfile(string FullName, DateOnly DateOfBirth, string CitizenNumber,
    DateOnly DateOfIssue, string PlaceOfIssue, string Address, string Phone)
{ public override string ToString() => "Lessor profile (redacted)"; }
public sealed record MainContractSettingsInput(Guid OwnerSignerId, DateOnly EffectiveFrom, DateOnly? EffectiveTo,
    string PaymentTerms, string AdditionalTerms, LessorProfile Owner, int ExpectedVersion);
public sealed record MainContractSettings(Guid OwnerSignerId, DateOnly EffectiveFrom, DateOnly? EffectiveTo,
    string PaymentTerms, string AdditionalTerms, LessorProfile Owner, int Version);
public sealed record DraftTenantSummary(Guid Id, string FullName, string MaskedCitizenNumber, DateOnly? DateOfIssue, bool Representative, string? Phone = null, string? Email = null,
    DateOnly? DateOfBirth = null, string? Relationship = null);
public sealed record MainDraftPreparation(Guid RoomId, Guid LocationId, string LocationName, string RoomNumber,
    string Address, DateOnly EffectiveOn, IReadOnlyList<DraftTenantSummary> Residents,
    IReadOnlyList<PolicyDto> Charges, [property: System.Text.Json.Serialization.JsonNumberHandling(System.Text.Json.Serialization.JsonNumberHandling.WriteAsString | System.Text.Json.Serialization.JsonNumberHandling.AllowReadingFromString)] decimal? SecurityDeposit, string? PaymentTerms,
    string? OwnerName, IReadOnlyList<string> Blockers, BHome.Application.PaymentsDebt.AdvanceRentSummary? AdvanceRent = null,
    HoldingConversionQuote? HoldingConversion = null, MainFinancialSummary? InitialFinancialSummary = null)
{
    public IReadOnlyList<DraftPersonFee> PersonFees => Charges.Where(p => p.UseActualResidents == true).Select(p =>
    {
        var exempt = Residents.Where(r => BHome.Application.Billing.PersonMonthOccupancy.IsExempt(r.DateOfBirth, EffectiveOn, p.MinimumChargeAge)).ToArray();
        return new DraftPersonFee(p.Id, p.Name, p.MinimumChargeAge, Residents.Count - exempt.Length,
            exempt.Select(r => r.FullName).ToArray(), p.Rate * (Residents.Count - exempt.Length));
    }).ToArray();
}
public sealed record DraftPersonFee(Guid PolicyId, string Name, int? MinimumChargeAge, int PayingCount, string[] ExemptNames,
    [property: System.Text.Json.Serialization.JsonNumberHandling(System.Text.Json.Serialization.JsonNumberHandling.WriteAsString)] decimal MonthlyAmount);
public sealed record HoldingConversionQuote(
    [property: System.Text.Json.Serialization.JsonNumberHandling(System.Text.Json.Serialization.JsonNumberHandling.WriteAsString | System.Text.Json.Serialization.JsonNumberHandling.AllowReadingFromString)] decimal RequiredDeposit,
    [property: System.Text.Json.Serialization.JsonNumberHandling(System.Text.Json.Serialization.JsonNumberHandling.WriteAsString | System.Text.Json.Serialization.JsonNumberHandling.AllowReadingFromString)] decimal EligibleCredit,
    [property: System.Text.Json.Serialization.JsonNumberHandling(System.Text.Json.Serialization.JsonNumberHandling.WriteAsString | System.Text.Json.Serialization.JsonNumberHandling.AllowReadingFromString)] decimal RemainingDeposit);
public sealed record ContractPaymentSchedule(Guid LocationId, DateOnly EffectiveOn, int DueDay, int DueMonthOffset, int Version);
public sealed record MainDraftState(MainDraftInput Input, IReadOnlyList<PolicyDto> Charges,
    int SettingsVersion, string SettingsHash, string TemplateHash,
    [property: System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    ContractPaymentSchedule? PaymentSchedule = null,
    [property: System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    MainContractFinancialClauseSnapshot? FinancialClause = null,
    [property: System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    string? ResolvedPaymentTerms = null,
    [property: System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    IReadOnlyList<MainDraftAppendix>? Appendices = null,
    [property: System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    BHome.Application.PaymentsDebt.RentCycle? RentCycle = null,
    [property: System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    ContractHouseholdSnapshot? Household = null);
public sealed record MainDraftAppendix(Guid FileId, string Name, string SourceHash, string FileHash, int PageCount, long Length);
public sealed record MainDraftAppendixChange(int Version, IReadOnlyList<MainDraftAppendix> Appendices);
public sealed record MainDraftView(Guid Id, string Status, int Version, MainDraftInput Input, MainDraftPreparation Preparation, string? ContractCode = null,
    IReadOnlyList<MainDraftAppendix>? Appendices = null);
public sealed record MainDraftFiles(ContractDocumentView Docx, ContractDocumentView? Pdf, string? PreviewError);
public sealed record MainDraftReleaseInput(Guid? TenantUserId, int ExpectedVersion, Guid ReviewedFileId,
    [property: System.Text.Json.Serialization.JsonRequired] bool HumanReviewed, bool EmailSigning = false);
public sealed record MainDraftRenderData(Contract Contract, MainDraftState State, MainContractSettings Settings,
    IdentityConfirmation Tenant, string LocationName, string RoomNumber, string Address, string[]? Occupants = null, bool SigningReview = false);
public interface IMainDraftData
{
    Task<ContractPaymentSchedule?> PaymentScheduleAsync(Guid locationId, DateOnly on, CancellationToken t) => Task.FromResult<ContractPaymentSchedule?>(null);
    Task<MainContractSettings?> SettingsAsync(Guid ownerId, DateOnly on, CancellationToken t);
    Task<MainContractSettings?> OwnerSettingsAsync(Guid locationId, CancellationToken t);
    Task<MainContractSettings?> OwnerWideSettingsAsync(Guid ownerId, CancellationToken t);
    Task SetSettingsAsync(Guid locationId, MainContractSettingsInput input, Guid actor, CancellationToken t);
    Task SetOwnerSettingsAsync(Guid ownerId, MainContractSettingsInput input, Guid actor, CancellationToken t);
    Task<IdentityConfirmation> IdentityAsync(Guid roomId, Guid residentId, CancellationToken t);
    Task<string?> PhoneAsync(Guid roomId, Guid residentId, CancellationToken t);
    Task<HouseholdMemberInput?> HouseholdMemberAsync(Guid roomId, Guid residentId, CancellationToken t) => Task.FromResult<HouseholdMemberInput?>(null);
    Task<string?> EmailAsync(Guid roomId, Guid residentId, CancellationToken t) => Task.FromResult<string?>(null);
    Task<bool> DuplicateAsync(Guid roomId, Guid except, Guid[] people, DateOnly from, DateOnly to, CancellationToken t);
    string Protect(Contract contract, MainDraftState value);
    MainDraftState Unprotect(Contract contract);
    Task<ContractDocumentFile?> FileAsync(Guid contractId, Guid fileId, CancellationToken t);
    Task<IReadOnlyList<ContractDocumentFile>> FilesAsync(Guid contractId, string hash, CancellationToken t);
    Task LockConfigurationAsync(Guid ownerId, CancellationToken t);
}
public interface IMainDraftRenderer
{
    string TemplateHash { get; }
    bool SigningReviewAvailable => false;
    bool CanUseSigningReview(Contract contract) => SigningReviewAvailable;
    bool IsProductionSigningTemplate(Contract contract) => false;
    int DocumentVersion => 1;
    Task<byte[]> DocxAsync(MainDraftRenderData data, CancellationToken t);
    Task<byte[]> PdfAsync(byte[] docx, CancellationToken t);
}
public sealed record DraftPreviewPage(int Number, float Width, float Height);
public sealed record DraftPreviewInfo(Guid FileId, IReadOnlyList<DraftPreviewPage> Pages);
internal static class MainDraftAppendixLimits
{
    internal const int MaxUploadBytes = 5 * 1024 * 1024;
    internal const int MaxFiles = 3;
    internal const int MaxPages = 5;
    internal const int MaxTotalPages = 10;
    internal const int MaxBundleBytes = 10 * 1024 * 1024;
}
public interface IMainDraftPreviewRenderer
{
    IReadOnlyList<DraftPreviewPage> Inspect(byte[] pdf);
    Task<byte[]> PageAsync(byte[] pdf, int page, CancellationToken token);
    // Called only after the appendix-specific bounded PDF parser validates the source and page.
    Task<byte[]> AppendixPageAsync(byte[] pdf, int page, CancellationToken token) => PageAsync(pdf, page, token);
    Task<(byte[] Pdf, int Pages)> NormalizeAppendixAsync(byte[] source, CancellationToken token);
    byte[] CombineAppendices(byte[] main, IReadOnlyList<byte[]> appendices);
}
