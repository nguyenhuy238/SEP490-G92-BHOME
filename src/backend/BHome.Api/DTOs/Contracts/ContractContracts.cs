using System.ComponentModel.DataAnnotations;
using System.Text.Json.Serialization;
using BHome.Domain.TenantContracts;
using BHome.Domain.PropertyManagement;
using BHome.Domain.Billing;
using BHome.Application.PropertyManagement;

namespace BHome.Application.Contracts;

public sealed record ContractDraftInput(Guid RoomId, Guid OwnerSignerId, Guid? TenantUserId,
    Guid RepresentativeResidentId, [Required, MinLength(1), MaxLength(50)] Guid[] ResidentIds,
    DateOnly StartDate, DateOnly EndDate, [property: JsonNumberHandling(JsonNumberHandling.AllowReadingFromString | JsonNumberHandling.WriteAsString)] decimal MonthlyRent, [property: JsonNumberHandling(JsonNumberHandling.AllowReadingFromString | JsonNumberHandling.WriteAsString)] decimal RequiredDeposit,
    [Required, StringLength(12000, MinimumLength = 1)] string Terms, Guid? HoldingContractId = null, int RentPaymentPeriods = 1);
public sealed record HoldingDraftInput(Guid RoomId, Guid OwnerSignerId, Guid? TenantUserId,
    Guid RepresentativeResidentId, [Required, MinLength(1), MaxLength(50)] Guid[] ResidentIds,
    DateOnly StartDate, DateOnly EndDate, DateTimeOffset ExpiresAt,
    [property: JsonNumberHandling(JsonNumberHandling.AllowReadingFromString | JsonNumberHandling.WriteAsString)] decimal HoldingDeposit,
    [Required, StringLength(12000, MinimumLength = 1)] string Terms, short? ReservedCapacity = null, int? SettingsVersion = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] int? HoldingDays = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull), JsonNumberHandling(JsonNumberHandling.AllowReadingFromString | JsonNumberHandling.WriteAsString)] decimal? PreviewMonthlyRent = null);
public sealed record HoldingDecisionInput([Required, StringLength(2000, MinimumLength = 1)] string Reason);
public sealed record HoldingConversionInput(
    [property: JsonNumberHandling(JsonNumberHandling.AllowReadingFromString | JsonNumberHandling.WriteAsString)] decimal? RequiredSecurityDeposit = null, bool RequireInitialPayment = true,
    int RentPaymentPeriods = 1, DateOnly? StartDate = null, DateOnly? EndDate = null,
    [StringLength(4000)] string Notes = "");
public sealed record HoldingPriceCharge(Guid PolicyId, string ChargeCode, int Category, int Method,
    [property: JsonNumberHandling(JsonNumberHandling.WriteAsString | JsonNumberHandling.AllowReadingFromString)] decimal Rate,
    DateOnly EffectiveFrom, DateOnly? EffectiveTo, int Version)
{
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public string? Name { get; init; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public Guid? PolicyLocationId { get; init; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public Guid? PolicyRoomId { get; init; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public Guid? PolicyRoomTypeId { get; init; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public int? MinimumChargeAge { get; init; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] public bool UseActualResidents { get; init; }
}
public sealed record HoldingPriceSnapshot(
    [property: JsonNumberHandling(JsonNumberHandling.WriteAsString | JsonNumberHandling.AllowReadingFromString)] decimal AgreedRent,
    [property: JsonNumberHandling(JsonNumberHandling.WriteAsString | JsonNumberHandling.AllowReadingFromString)] decimal HoldingDeposit,
    DateOnly TenancyFrom, DateOnly TenancyTo, DateTimeOffset HoldingExpiresAt, string Trigger, DateTimeOffset LockedAt,
    IReadOnlyList<HoldingPriceCharge> Charges)
{
    // Version 0 is the existing historical holding format. Version 1 binds the
    // charge list into the signed document hash for new contracts.
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] public int SnapshotVersion { get; init; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public int? HoldingSettingsVersion { get; init; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public HoldingPolicySnapshot? HoldingPolicy { get; init; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public MainContractFinancialClauseSnapshot? FinancialClause { get; init; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public ConversionTermsSnapshot? ConversionTerms { get; init; }
    // Omitted on historical contracts to preserve the original signed format.
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public int? RentPeriodVersion { get; init; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public DateOnly? RentCycleAnchor { get; init; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public Guid? RentCycleId { get; init; }
}
// Capture only the effective Main policy used during conversion. Historical
// documents omit this property and retain their existing hash representation.
public sealed record ConversionTermsSnapshot(int SettingsVersion, string PaymentTerms, string AdditionalTerms);
public sealed record HoldingPolicySnapshot(HoldingPolicyFields Policy, int HoldingDays, DateTimeOffset ExpiresAt,
    decimal MinimumDeposit, decimal DepositByDays, decimal ExpectedSecurityDeposit);
public sealed record HoldingDepositStatus(Guid ContractId, string Status,
    [property: JsonNumberHandling(JsonNumberHandling.WriteAsString | JsonNumberHandling.AllowReadingFromString)] decimal Required,
    [property: JsonNumberHandling(JsonNumberHandling.WriteAsString | JsonNumberHandling.AllowReadingFromString)] decimal Verified,
    [property: JsonNumberHandling(JsonNumberHandling.WriteAsString | JsonNumberHandling.AllowReadingFromString)] decimal Remaining,
    bool RequiresManualReview, DateTimeOffset? PriceLockedAt, string? PriceLockTrigger, HoldingDispositionView? Disposition = null,
    DateTimeOffset? PaymentDueAt = null);
public sealed record RenewalInput(DateOnly EndDate, [property: JsonNumberHandling(JsonNumberHandling.AllowReadingFromString | JsonNumberHandling.WriteAsString)] decimal MonthlyRent,
    [Required, StringLength(12000, MinimumLength = 1)] string Terms);
public sealed record ContractId(Guid Id);
public sealed record ContractVersionView(Guid Id, Guid? PreviousContractId, string Kind, string Status, DateOnly StartDate, DateOnly EndDate,
    [property: JsonNumberHandling(JsonNumberHandling.WriteAsString | JsonNumberHandling.AllowReadingFromString)] decimal? MonthlyRent, string Terms);
public sealed record ContractSummary(Guid Id, Guid RoomId, Guid LocationId, string LocationName, string RoomNumber,
    string Kind, string Status, DateOnly StartDate, DateOnly EndDate,
    [property: JsonNumberHandling(JsonNumberHandling.WriteAsString | JsonNumberHandling.AllowReadingFromString)] decimal MonthlyRent, bool OnboardingDraft = false,
    [property: JsonNumberHandling(JsonNumberHandling.WriteAsString | JsonNumberHandling.AllowReadingFromString)] decimal RequiredDeposit = 0,
    DateTimeOffset? HoldingExpiresAt = null, HoldingCustomerView? HoldingCustomer = null, string? RepresentativeName = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? RepresentativeCitizenNumber = null,
    int? HoldingDays = null, string? ContractCode = null);
public sealed record ContractPage(IReadOnlyList<ContractSummary> Items, int Page, int PageSize, int TotalCount);
public sealed record ContractListScope(Guid ActorId, bool Owner, bool Staff, bool Tenant, DateOnly Today, ContractKind? Kind = null, string? Search = null);
// Placement null puts the signature in the signer's own box of the contract's signature block. UsePicture null/true
// shows the signer's saved signature picture (when there is one) above "Ký bởi / Ngày ký"; false shows the text only.
// Method: OTP (in-app electronic signature) or null for the certificate-based provider of the deployment.
public sealed record SigningInput(Guid CertificateId, SignaturePlacementInput? Placement = null, bool? UsePicture = null,
    [System.ComponentModel.DataAnnotations.StringLength(20)] string? Method = null, bool Consent = false);
// Page is 1-based; X, Y and Width are fractions of the page measured from its top-left corner.
public sealed record SignaturePlacementInput(int Page, double X, double Y, double Width)
{
    [System.Text.Json.Serialization.JsonIgnore]
    public bool IsValid => Page is >= 1 and <= 500 && X is >= 0 and < 1 && Y is >= 0 and < 1 && Width is >= 0.08 and <= 0.6 && X + Width <= 1.0001;
}
public sealed record SigningAppearance(SignaturePlacementInput? Placement, bool UsePicture, string? Method = null,
    // Only trusted server-rendered PNG bytes from Owner's own strokes for
    // the one handover PDF being signed. Never falls back to a profile image.
    byte[]? HandwrittenInkPng = null);
// What a signer sees before choosing where to sign: the pages of the PDF they will sign, and their suggested box.
public sealed record SigningPageSize(double Width, double Height);
public sealed record SigningLayout(int PageCount, IReadOnlyList<SigningPageSize> Pages, SignaturePlacementInput? Suggested,
    string Party, bool HasPicture, string SignerName);
public interface IContractSigningPages
{
    SigningLayoutInfo Inspect(byte[] pdf, bool owner);
    byte[] RenderPage(byte[] pdf, int page, int maxWidth);
}
public sealed record SigningLayoutInfo(IReadOnlyList<SigningPageSize> Pages, SignaturePlacementInput? Suggested);
public sealed record DepositInput([Required, StringLength(150, MinimumLength = 1)] string BankTransactionReference,
    [property: JsonNumberHandling(JsonNumberHandling.AllowReadingFromString | JsonNumberHandling.WriteAsString)] decimal Amount, [Required, StringLength(2000, MinimumLength = 1)] string VerificationReason);
public sealed record TerminationRejection([Required, StringLength(2000)] string Reason, int? ExpectedVersion = null);
public sealed record TerminationApproval(
    [property: JsonNumberHandling(JsonNumberHandling.AllowReadingFromString | JsonNumberHandling.WriteAsString)] decimal? EarlyTerminationDepositReturn = null);
public sealed record TerminationReview(string Status, int Version, string LocationName, string RoomNumber, string? TenantName,
    DateOnly StartDate, DateOnly EndDate, DateOnly ProposedDate, string Reason,
    DateTimeOffset? DecidedAt, string? DecidedBy, string? RejectionReason, bool IsForced = false,
    bool CanChooseDepositReturn = false,
    [property: JsonNumberHandling(JsonNumberHandling.WriteAsString | JsonNumberHandling.AllowReadingFromString)] decimal? AvailableDeposit = null,
    [property: JsonNumberHandling(JsonNumberHandling.WriteAsString | JsonNumberHandling.AllowReadingFromString)] decimal? ApprovedEarlyTerminationDepositReturn = null);
public sealed record TerminationInput(DateOnly ProposedDate,
    [Required, StringLength(2000, MinimumLength = 1)] string Reason);
public sealed record MoveOutConsentInput(bool Confirmed, int ExpectedVersion);
public sealed record InspectionScheduleInput(DateTimeOffset ScheduledAt, Guid? StaffUserId = null, int? ExpectedVersion = null);
// Move-Out-only evidence for an individually tracked physical asset.
// Separate from Move-In physical observations and its signed snapshot format.
public sealed record MoveOutPhysicalItemEvidence(Guid AssetId, Guid PhysicalAssetId,
    string? Notes, Guid[] EvidenceIds);
public sealed record InspectionInput(Guid ElectricityReadingId, Guid WaterReadingId,
    [StringLength(4000)] string? Notes = null,
    [MaxLength(10)] Guid[]? EvidenceIds = null,
    HandoverAssetInput[]? Assets = null, string? RoomCondition = null, string? KeysAndAccess = null, int? ExpectedVersion = null,
    string? InventoryToken = null, string? ProposedCompensation = null,
    HandoverRoomCheck[]? RoomChecks = null, HandoverAccessItem[]? AccessItems = null,
    Guid[]? KeyEvidenceIds = null, MoveOutPhysicalItemEvidence[]? PhysicalItemEvidence = null);
// Owner reviews observations with a versioned decision, never a signature.
// Legacy TenantException fields are ignored for compatibility with older clients;
// no Tenant/Owner signer or Move-Out report is required.
public sealed record InspectionReviewInput(int Version, bool Confirmed, string Reason, bool NoAdditionalCharges = false,
    bool TenantException = false, string? TenantExceptionReason = null);
public sealed record FinalInspectionView(Guid Id, int Version, Guid BaselineContractId, int BaselineVersion, HandoverSnapshot? Baseline,
    HandoverSnapshot Observed, Guid StaffId, DateTimeOffset InspectedAt, string? OwnerDecision, string? OwnerReason, DateTimeOffset? ReviewedAt);
public sealed record InspectionPreparation(HandoverView? Baseline, Guid? BaselineContractId, IReadOnlyList<HandoverReading> FinalReadings, bool OtherTenantsRemain,
    HandoverInventory? Inventory = null, HandoverAsset[]? InspectionGroups = null, string? LegacyExceptionReason = null, bool LegacyExceptionRequired = false);
public sealed record SettlementInput([Required, StringLength(2000, MinimumLength = 1)] string Decision, string? ExpectedReference = null);
public sealed record CompletionInput(DateOnly ActualEndDate, string? RoomDisposition = null);
public sealed record SigningRecoveryInput([Required, StringLength(200, MinimumLength = 1)] string ProviderReference);
// Method: OTP / UPLOAD_PROOF / VIETTEL_MYSIGN / SIMULATED. ExpiresAt: until when a pending signature can complete.
// CertificateSubject/Issuer: the certificate that produced the signature (BHOME seal for OTP).
public sealed record SignatureView(Guid Id, Guid SignerUserId, string Status, DateTimeOffset? SignedAt, string Method = "",
    DateTimeOffset? ExpiresAt = null, string? CertificateSubject = null, string? CertificateIssuer = null);
public sealed record ContractOccupantView(Guid Id, string Label, bool Representative);
public sealed record RoomOccupantView(Guid Id, string Label);
public sealed record HoldingCustomerView(string FullName, string MaskedCitizenNumber);
public sealed record ContractView(Guid Id, Guid RoomId, string Kind, string Status, DateOnly StartDate, DateOnly EndDate,
    [property: JsonNumberHandling(JsonNumberHandling.AllowReadingFromString | JsonNumberHandling.WriteAsString)] decimal MonthlyRent, [property: JsonNumberHandling(JsonNumberHandling.AllowReadingFromString | JsonNumberHandling.WriteAsString)] decimal RequiredDeposit, string Terms, Guid? PreviousContractId,
    IReadOnlyList<Guid> ResidentIds, IReadOnlyList<SignatureView> Signatures, DateTimeOffset? ActivatedAt,
    Guid OwnerSignerId, Guid? TenantUserId, Guid RepresentativeResidentId, Guid? HoldingContractId,
    [property: JsonNumberHandling(JsonNumberHandling.AllowReadingFromString | JsonNumberHandling.WriteAsString)] decimal AppliedHoldingDeposit,
    Guid LocationId = default, bool IsDevelopmentDemo = false, string RoomNumber = "", string LocationName = "", IReadOnlyList<ContractOccupantView>? Occupants = null, DateOnly? ActualEndDate = null, bool OnboardingDraft = false,
    DateTimeOffset? HoldingExpiresAt = null, short? ReservedCapacity = null, DateTimeOffset? ApprovedAt = null,
    DateTimeOffset? PriceLockedAt = null, string? PriceLockTrigger = null, Guid? ConvertedMainContractId = null,
    string SigningMode = "", string SnapshotHash = "", IReadOnlyList<HoldingPriceCharge>? AgreedCharges = null, bool InitialPaymentRequired = false,
    bool OwnerOnlySandboxConfirmed = false, bool SandboxTenantSimulated = false, string? PaymentMode = null, HoldingCustomerView? HoldingCustomer = null,
    IReadOnlyList<RoomOccupantView>? RoomOccupants = null, int? HoldingDays = null,
    HoldingExpiryDisposition? HoldingExpiry = null, string? CancellationReason = null, string? ContractCode = null, MainFinancialSummary? InitialFinancialSummary = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] BHome.Application.PaymentsDebt.AdvanceRentSummary? AdvanceRent = null);
public sealed record ActivationReadiness(bool Ready, [property: JsonNumberHandling(JsonNumberHandling.AllowReadingFromString | JsonNumberHandling.WriteAsString)] decimal VerifiedDeposit, [property: JsonNumberHandling(JsonNumberHandling.AllowReadingFromString | JsonNumberHandling.WriteAsString)] decimal RemainingDeposit,
    IReadOnlyList<string> Blockers);
public interface IAdministrativeContractReadiness
{
    Task<IReadOnlyList<string>> BlockersAsync(Guid contractId, Guid roomId, CancellationToken token);
}
public sealed record MoveOutView(Guid Id, string Status, DateOnly ProposedDate, string Reason,
    DateTimeOffset? InspectionScheduledAt, string PendingReason, string? InspectionNotes = null,
    DateTimeOffset? InspectedAt = null, Guid? ElectricityReadingId = null, Guid? WaterReadingId = null,
    IReadOnlyList<Guid>? EvidenceIds = null, Guid? InspectionStaffId = null, int Version = 1,
    bool OwnerConfirmedInspection = false, string FinancialReviewStatus = "PendingReview",
    bool IsForced = false, int? RequiredConsents = null, int? ReceivedConsents = null,
    bool CanConfirm = false, bool IsGroupPrimary = true, bool CanReject = false, bool NotYetDue = false);
public sealed record MoveOutHistoryView(int Version, string Action, Guid ActorId, DateTimeOffset OccurredAt, string Snapshot);
public sealed record MoveOutAssignment(Guid ContractId, Guid RoomId, string RoomNumber, string LocationName, string Status, DateOnly ProposedDate, DateTimeOffset? ScheduledAt, int Version);
public sealed record OwnerMoveOutInboxItem(Guid ContractId, string RoomNumber, Guid LocationId, string LocationName,
    string Status, DateOnly ProposedDate, DateTimeOffset? InspectedAt, bool OwnerConfirmedInspection,
    string? ProposalStatus = null, string? ProposalSettlementStatus = null, bool NotYetDue = false, string? PendingReason = null);
public sealed record OwnerMoveOutInboxPage(IReadOnlyList<OwnerMoveOutInboxItem> Items, int Page, int PageSize, int TotalCount);
public sealed record SettlementReviewView(Guid Id, string Decision, bool Settled, Guid ReviewedByUserId, DateTimeOffset ReviewedAt, string FinancialSnapshot = "{}");

public sealed class ContractException(int status, string code) : Exception(code)
{
    public int Status { get; } = status;
    public string Code { get; } = code;
    public static ContractException Missing() => new(404, "contract_resource_not_found");
    public static ContractException Conflict(string code) => new(409, code);
    public static ContractException Invalid(string code) => new(400, code);
}

// All PDF input comes from the immutable server snapshot. No uploaded arbitrary PDF can replace signed terms.
public sealed record ContractDocument(Guid ContractId, Guid RoomId, Guid OwnerSignerId, Guid TenantUserId,
    Guid RepresentativeResidentId, Guid[] ResidentIds, DateOnly StartDate, DateOnly EndDate, [property: JsonNumberHandling(JsonNumberHandling.AllowReadingFromString | JsonNumberHandling.WriteAsString)] decimal MonthlyRent,
    [property: JsonNumberHandling(JsonNumberHandling.AllowReadingFromString | JsonNumberHandling.WriteAsString)] decimal RequiredDeposit, Guid? HoldingContractId, decimal AppliedHoldingDeposit, string Terms, string SnapshotHash)
{
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? ContractCode { get; init; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public MainContractFinancialClauseSnapshot? FinancialClause { get; init; }
    // Server-derived rendering context; excluded from the persisted historical document/hash format.
    [JsonIgnore] public bool IsOperatingPolicyAmendment { get; init; }
    [JsonIgnore] public bool IsInternalResidentAcceptance { get; init; }
    [JsonIgnore] public bool IsTestOnlyDownload { get; init; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<HoldingPriceCharge>? AgreedCharges { get; init; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public HoldingPolicySnapshot? HoldingPolicy { get; init; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public ConversionTermsSnapshot? ConversionTerms { get; init; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public int? RentPeriodVersion { get; init; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public DateOnly? RentCycleAnchor { get; init; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public Guid? RentCycleId { get; init; }
}
public sealed record SigningPreparation(byte[] SourcePdf, byte[] PreparedPdf, string FieldName, string DocumentDigest,
    string DataToSignDigest, string CertificateChain, string ProviderUserId, string CredentialId);
// CertificateChain (base64 DER, newline separated): set when the provider learns the signer's certificate only now.
public sealed record SigningOutcome(string State, byte[]? SignedPdf = null, string? CertificateChain = null);
public interface IContractSigningProvider
{
    // Signs in the signer's box of the signature block with their picture when they have one.
    Task<SigningPreparation> PrepareAsync(ContractDocument document, Guid certificateId, byte[]? previousPdf, CancellationToken t);
    // A placement or picture choice made on the signing screen. Providers that draw nothing may ignore it.
    Task<SigningPreparation> PrepareAsync(ContractDocument document, Guid certificateId, byte[]? previousPdf,
        SigningAppearance appearance, CancellationToken t) => PrepareAsync(document, certificateId, previousPdf, t);
    // Signer display data for the layout screen: whether a picture is saved, and the name the box will show.
    Task<(bool HasPicture, string SignerName)> SignerAsync(CancellationToken t) => Task.FromResult((false, ""));
    Task<string> RequestAsync(ContractSigning signature, CancellationToken t);
    Task<SigningOutcome> PollAsync(ContractSigning signature, byte[] preparedPdf, CancellationToken t);
    // OTP only: the signer types the code that RequestAsync sent. A wrong code throws; too many wrong codes or an
    // expired code returns "Failed" so the signer starts again.
    Task<SigningOutcome> ConfirmAsync(ContractSigning signature, byte[] preparedPdf, string code, CancellationToken t)
        => throw ContractException.Conflict("signing_confirmation_not_supported");
    // OTP only: a new code (after the resend delay); returns when the next resend is allowed.
    Task<SigningOtpView> ResendAsync(ContractSigning signature, CancellationToken t)
        => throw ContractException.Conflict("signing_confirmation_not_supported");
    // OTP only: where the code was sent and until when it is valid, for the confirmation screen.
    Task<SigningOtpView?> ChallengeAsync(ContractSigning signature, CancellationToken t) => Task.FromResult<SigningOtpView?>(null);
}
public interface IContractDocumentRenderer
{
    Task<ContractTemplateView> ConfigurationAsync(CancellationToken t);
    // Check snapshot integrity and template eligibility even when reusing the first signer's PDF.
    Task ValidateAsync(ContractDocument document, CancellationToken t);
    Task<byte[]> RenderAsync(ContractDocument document, CancellationToken t);
}
public interface IContractFileStore
{
    Task PutAsync(Guid roomId, string key, byte[] bytes, string contentType, CancellationToken t);
}
public interface IContractImageValidator { string Validate(byte[] content); }

// Implemented by the invoice/payment/deposit module. A caller's confirmation or screenshot cannot satisfy this gate.
public sealed record SettlementLedgerState(bool AllObligationsResolved, bool DepositResolved,
    bool TransfersVerified, string DecisionReference);
public interface IContractSettlementLedger
{
    Task<SettlementLedgerState?> ReadAsync(Guid contractId, Guid electricityReadingId, Guid waterReadingId, CancellationToken t);
}
public sealed record SettlementInvoice(Guid InvoiceId, DateOnly BillingPeriod, bool Shared, BHome.Application.Billing.InvoiceFinancialView Financials);
public sealed record ContractSettlementSummary(Guid ContractId, Guid DepositContractId, Guid RoomId, string RoomNumber, Guid TenantUserId,
    [property: JsonNumberHandling(JsonNumberHandling.WriteAsString | JsonNumberHandling.AllowReadingFromString)] decimal VerifiedSecurityDeposit,
    [property: JsonNumberHandling(JsonNumberHandling.WriteAsString | JsonNumberHandling.AllowReadingFromString)] decimal AppliedHoldingDeposit,
    [property: JsonNumberHandling(JsonNumberHandling.WriteAsString | JsonNumberHandling.AllowReadingFromString)] decimal? ContractSpecificOutstanding,
    [property: JsonNumberHandling(JsonNumberHandling.WriteAsString | JsonNumberHandling.AllowReadingFromString)] decimal? ApprovedFinalCharges,
    [property: JsonNumberHandling(JsonNumberHandling.WriteAsString | JsonNumberHandling.AllowReadingFromString)] decimal? ApprovedDeductions,
    [property: JsonNumberHandling(JsonNumberHandling.WriteAsString | JsonNumberHandling.AllowReadingFromString)] decimal? RefundAmount,
    IReadOnlyList<SettlementInvoice> Invoices, IReadOnlyList<string> UnresolvedItems, bool OtherActiveContracts, bool Resolved, string Reference,
    string TransferVerificationStatus = "PendingReview", SettlementCalculation? Calculation = null, string FinancialReference = "",
    DepositDeductionPlan? DepositDeductions = null, string ObligationReference = "",
    IReadOnlyList<SettlementReceivableBalance>? Receivables = null, SettlementChargeReview? ChargeReview = null,
    [property: JsonNumberHandling(JsonNumberHandling.WriteAsString | JsonNumberHandling.AllowReadingFromString)] decimal ApprovedDepositOffsets = 0,
    [property: JsonNumberHandling(JsonNumberHandling.WriteAsString | JsonNumberHandling.AllowReadingFromString)] decimal MaintenanceDeductions = 0,
    [property: JsonNumberHandling(JsonNumberHandling.WriteAsString | JsonNumberHandling.AllowReadingFromString), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] decimal AdvanceRentRefundPending = 0)
{
    // Internal approval provenance, not a new public API field.
    [JsonIgnore] public Guid? AcceptedMoveOutProposalId { get; init; }
    [JsonIgnore] public decimal? AcceptedMoveOutRefundAmount { get; init; }
}
public interface IContractSettlementDetails
{
    Task<ContractSettlementSummary> SummaryAsync(Guid contractId, CancellationToken t);
    Task<bool> VerifiedInitialRentCoveredAsync(Guid contractId, DateOnly period, decimal rent, CancellationToken t) => Task.FromResult(false);
}

public sealed record HoldingDepositApplication(Guid HoldingContractId, Guid RoomId, Guid? TenantUserId,
    decimal AppliedAmount, string AllocationReference);
// The BF-03A adapter MUST validate signed/active/unexpired Holding + verified funds, then durably
// allocate/convert in the SAME DbContext transaction as the Main Contract. No remote financial mutation here.
public interface IContractHoldingLedger
{
    Task<decimal> EligibleCreditAsync(Guid holdingContractId, Guid roomId, Guid? tenantUserId, decimal requiredDeposit, CancellationToken t)
        => throw new ContractException(503, "holding_ledger_unavailable");
    Task<HoldingDepositApplication> ApplyAsync(Guid holdingContractId, Guid mainContractId, Guid roomId,
        Guid? tenantUserId, decimal requiredDeposit, CancellationToken t);
    Task PersistAsync(HoldingDepositApplication application, Guid mainContractId, CancellationToken t) => Task.CompletedTask;
}

public interface IContractRepository
{
    // Called only for a new contract inside the existing Location/Room transaction.
    Task AssignDisplayCodeAsync(Contract contract, DateTimeOffset at, CancellationToken t) => Task.CompletedTask;
    Task<ContractPage> ListAsync(ContractListScope scope, int page, int pageSize, Guid? locationId, ContractStatus? status, CancellationToken t);
    Task<T> InTransactionAsync<T>(Guid roomId, Func<Task<T>> work, CancellationToken t);
    async Task<T> WithLockedContractAsync<T>(Guid id, Func<Contract, Task<T>> work, CancellationToken t)
        => await work(await FindAsync(id, t) ?? throw ContractException.Missing());
    Task FlushAsync(CancellationToken t);
    Task<Contract?> FindAsync(Guid id, CancellationToken t);
    Task<Room?> RoomAsync(Guid id, CancellationToken t);
    Task<IReadOnlyList<Resident>> ResidentsAsync(Guid roomId, Guid[] ids, CancellationToken t);
    Task<bool> ActiveUserInRoleAsync(Guid id, string role, CancellationToken t);
    Task<bool> StaffAssignedAsync(Guid staffId, Guid locationId, DateOnly today, CancellationToken t);
    Task<bool> ConflictsAsync(Guid roomId, Guid exceptId, DateOnly from, DateOnly to, Guid[] residentIds, CancellationToken t);
    Task<IReadOnlySet<Guid>> RoomsAwaitingMainOwnerSignatureAsync(Guid[] roomIds, Guid exceptContractId, CancellationToken t);
    Task<bool> HasOtherActiveContractsAsync(Guid roomId, Guid exceptId, CancellationToken t);
    Task<IReadOnlyList<Contract>> RoomActiveContractsAsync(Guid roomId, CancellationToken t);
    Task<bool> OpenRenewalAsync(Guid contractId, CancellationToken t);
    Task<IReadOnlyList<Contract>> VersionsAsync(Guid roomId, Guid tenantId, CancellationToken t);
    Task<IReadOnlyList<ContractMoveOutHistory>> MoveOutHistoryAsync(Guid contractId, CancellationToken t);
    Task<string?> DecisionActorNameAsync(Guid userId, CancellationToken t);
    Task<IReadOnlyList<ContractFinalInspection>> FinalInspectionsAsync(Guid contractId, CancellationToken t);
    Task<IReadOnlyList<HandoverReading>> FinalReadingsAsync(Guid contractId, Guid roomId, DateOnly today, CancellationToken t);
    Task<HandoverReading?> ConfirmedFinalInspectionReadingAsync(Guid contractId, Guid roomId, Guid readingId, CancellationToken t);
    Task<IReadOnlyList<MoveOutAssignment>> AssignmentsAsync(Guid staffId, DateOnly today, CancellationToken t);
    Task<OwnerMoveOutInboxPage> OwnerMoveOutInboxAsync(int page, int pageSize,
        Guid? locationId, MoveOutStatus? status, string? room, CancellationToken t,
        Guid? roomId = null, string? stage = null);
    Task<IReadOnlyList<ContractChoice>> MoveOutInboxRoomsAsync(Guid locationId, CancellationToken t);
    Task<decimal> DepositTotalAsync(Guid contractId, CancellationToken t);
    Task<IReadOnlyList<DepositVerification>> DepositEntriesAsync(Guid contractId, CancellationToken t) => Task.FromResult<IReadOnlyList<DepositVerification>>([]);
    Task<DepositVerification?> BankReferenceAsync(string reference, CancellationToken t);
    Task<ResolvedPrices> ResolvePricesAsync(Guid roomId, DateOnly effectiveOn, CancellationToken t);
    Task<bool> HasUtilityProfileAsync(Guid roomId, DateOnly from, DateOnly to, CancellationToken t);
    Task<IReadOnlyList<Contract>> BindingContractsAsync(Guid roomId, Guid exceptId, DateOnly from, DateOnly to, CancellationToken t);
    Task<bool> HoldingConflictAsync(Guid roomId, Guid exceptId, DateOnly from, DateOnly to, CancellationToken t);
    Task<Contract?> MainForHoldingAsync(Guid holdingId, CancellationToken t);
    Task<ContractMoveOut?> MoveOutAsync(Guid contractId, CancellationToken t);
    Task<IReadOnlyList<ContractInspectionEvidence>> InspectionEvidenceAsync(Guid contractId, CancellationToken t);
    Task<IReadOnlyList<ContractSettlementReview>> SettlementReviewsAsync(Guid contractId, CancellationToken t);
    Task<bool> ValidFinalReadingAsync(Guid readingId, Guid contractId, Guid roomId, UtilityType type, DateOnly on, CancellationToken t);
    Task<ContractOperation?> OperationAsync(Guid actorId, Guid key, string operation, CancellationToken t);
    void Add(object entity);
    void Audit(Guid actorId, string action, Guid targetId, DateTimeOffset at);
    void AuditAnonymous(string action, Guid targetId, DateTimeOffset at);
    Task CloseResidenceAsync(Contract contract, DateOnly actualEndDate, Guid actorId, DateTimeOffset at, CancellationToken t);
    Task<IReadOnlyList<ContractOccupantView>> OccupantsAsync(Guid contractId, CancellationToken t);
    Task<HoldingCustomerView?> HoldingCustomerAsync(Guid contractId, Guid residentId, CancellationToken t) => Task.FromResult<HoldingCustomerView?>(null);
}
