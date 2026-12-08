using System.ComponentModel.DataAnnotations;
using System.Text.Json.Serialization;
using BHome.Application.IdentityAccess;

namespace BHome.Application.Operations;

public sealed class OperationsException(int status, string code) : Exception(code)
{
    public int Status { get; } = status;
    public string Code { get; } = code;
    public static OperationsException Invalid(string code) => new(400, code);
    public static OperationsException Missing() => new(404, "operations_resource_not_found");
    public static OperationsException Forbidden() => new(403, "operations_forbidden");
    public static OperationsException Conflict(string code) => new(409, code);
}

public sealed record OperationsPage<T>(IReadOnlyList<T> Items, int Page, int PageSize, int TotalCount);

public sealed record ProfileView(Guid UserId, string FullName, string? Phone, string? Email,
    IReadOnlyList<string> Roles, bool IsActive, string Version);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record ProfileUpdate(
    [Required, StringLength(150, MinimumLength = 2)] string FullName,
    [StringLength(30), ContactPhoneNumber] string? Phone,
    [Required, EmailAddress, StringLength(256)] string Email,
    [Required, StringLength(256)] string Version,
    [StringLength(1024)] string? CurrentPassword = null);

public sealed record EmploymentView(Guid Id, string? ContractNumber,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? EmploymentType,
    DateOnly StartDate, DateOnly? EndDate, string? SalaryType, decimal? BaseRate, string Status);

public sealed record EmploymentHistoryEntry(string Action, Guid ActorId, DateTimeOffset OccurredAt,
    string? Reason, EmploymentWrite? Before, EmploymentWrite? After);

public sealed record EmploymentPeriodView(Guid Id, string? ContractNumber,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? EmploymentType,
    DateOnly StartDate, DateOnly? EndDate, string? SalaryType, decimal? BaseRate, string Status,
    IReadOnlyList<EmploymentHistoryEntry> History, IReadOnlyList<EmploymentDocumentView>? Documents = null);

public sealed record EmploymentDocumentView(Guid Id, string FileName, string ContentType, long FileSize,
    int SortOrder, DateTimeOffset UploadedAt, string Status);

public sealed record OwnEmploymentPeriodView(Guid Id, string? ContractNumber, DateOnly StartDate,
    DateOnly? EndDate, string? SalaryType,
    [property: JsonNumberHandling(JsonNumberHandling.WriteAsString | JsonNumberHandling.AllowReadingFromString)] decimal? BaseRate,
    string Status,
    IReadOnlyList<EmploymentDocumentView> Documents);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record EmploymentPeriodCreate(
    [Required, StringLength(256)] string AccountVersion,
    [Required] EmploymentWrite Employment,
    [Required, StringLength(500)] string Reason);

public sealed record StaffResponsibilityAssignment(Guid Id, Guid LocationId, string LocationName,
    DateOnly StartDate, DateOnly EndDate);
public sealed record StaffResponsibilityTask(Guid Id, Guid LocationId, string LocationName,
    string Title, string TaskType, string Status);
public sealed record StaffResponsibilityMoveOut(Guid ContractId, Guid LocationId, string LocationName,
    Guid RoomId, string RoomNumber);
public sealed record StaffResponsibilitiesView(bool CanDeactivate,
    IReadOnlyList<StaffResponsibilityAssignment> Assignments,
    IReadOnlyList<StaffResponsibilityTask> Tasks,
    IReadOnlyList<StaffResponsibilityMoveOut> MoveOuts);

public sealed record StaffView(Guid UserId, string FullName, string? Phone, string Email, bool IsActive,
    string AccountVersion, EmploymentView? Employment);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record EmploymentWrite(
    [StringLength(100)] string? ContractNumber,
    // Legacy persisted metadata; new Staff forms no longer collect this value.
    [StringLength(30)]
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? EmploymentType,
    DateOnly StartDate,
    DateOnly? EndDate,
    [StringLength(20)] string? SalaryType,
    [Range(typeof(decimal), "0", "999999999999999999")] decimal? BaseRate,
    [Required, RegularExpression("Active|Ended")] string Status);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record StaffCreate(
    [Required, EmailAddress, StringLength(256)] string Email,
    [Required, StringLength(150, MinimumLength = 2)] string FullName,
    [StringLength(30), ContactPhoneNumber] string? Phone,
    [StringLength(256)] string? InitialPassword,
    EmploymentWrite Employment);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record StaffUpdate(
    [Required, StringLength(256)] string AccountVersion,
    [Required, EmailAddress, StringLength(256)] string Email,
    [Required, StringLength(150, MinimumLength = 2)] string FullName,
    [StringLength(30), ContactPhoneNumber] string? Phone,
    bool IsActive,
    EmploymentWrite Employment,
    [Required, StringLength(500)] string Reason);

public sealed class StaffQuery
{
    [Range(1, int.MaxValue)] public int Page { get; set; } = 1;
    [Range(1, 100)] public int PageSize { get; set; } = 20;
    [StringLength(200)] public string? Search { get; set; }
    public bool? IsActive { get; set; }
}

public sealed record ResidenceTaskView(Guid ContractId, Guid ResidentId, Guid LocationId, Guid RoomId,
    string RoomNumber, string ResidentLabel, string ResidentRole, Guid? TenantUserId,
    DateOnly ResidenceFrom, DateOnly? ActualResidenceFrom, string Status, bool HasEvidence,
    DateTimeOffset? ResultAt, bool OwnerConfirmed, DateTimeOffset? OwnerConfirmedAt,
    IReadOnlyList<ResidenceHistoryView> History, string? Reference = null, bool AccommodationConfirmed = false,
    DateOnly? RegistrationDeadline = null, bool TrackingActive = false,
    DateOnly? RegistrationExpiresOn = null, bool RegistrationRequired = true, bool HouseholdCompleted = false,
    string? LocationName = null, IReadOnlyList<ResidenceEvidenceView>? Evidence = null);

public sealed record ResidenceEvidenceView(string Id, string ContentType, long Length, DateTimeOffset UploadedAt);

public sealed record OwnerResidenceStats(int Required, int Pending, int InProgress, int AwaitingConfirmation, int Confirmed, int Overdue);
public sealed record OwnerResidencePage(IReadOnlyList<ResidenceTaskView> Items, int Page, int PageSize,
    int TotalCount, OwnerResidenceStats Stats, DateOnly BusinessDate);
public sealed class OwnerResidenceQuery
{
    [Range(1, int.MaxValue)] public int Page { get; set; } = 1;
    [Range(1, 50)] public int PageSize { get; set; } = 20;
    public Guid? LocationId { get; set; }
    public Guid? RoomId { get; set; }
    [StringLength(100)] public string? Search { get; set; }
    [RegularExpression("^(All|Required|Pending|InProgress|AwaitingConfirmation|Confirmed|Overdue|NotRequired)$")]
    public string Filter { get; set; } = "All";
    [RegularExpression("^(Priority|Resident|Room|Deadline|Recent)$")]
    public string Sort { get; set; } = "Priority";
}

public sealed record ResidenceHomeTask(Guid ContractId, string RoomNumber, int CompletedResidents,
    int TotalResidents, string Status, DateOnly? RegistrationDeadline);

public sealed record ResidenceTrackingSettings(bool RegistrationRequired, DateOnly? RegistrationExpiresOn,
    [Required] string ExpectedReference, [Required, StringLength(1000)] string Reason);
public sealed record ResidenceEvidenceTarget(Guid ResidentId, string ExpectedReference);
public sealed record ResidenceTrackingSummary(Guid ContractId, Guid ResidentId, Guid LocationId, string RoomNumber,
    string ResidentLabel, string ResidentRole, DateOnly? ActualResidenceFrom, string Status, bool RegistrationRequired,
    DateOnly? RegistrationDeadline, DateOnly? RegistrationExpiresOn, DateTimeOffset? ResultAt,
    bool OwnerConfirmed, DateTimeOffset? OwnerConfirmedAt);

public sealed record ResidenceTrackingStats(int TotalResidents, int NotStarted, int Completed, int Overdue);
public sealed record ResidenceTrackingPage(IReadOnlyList<ResidenceTrackingSummary> Items, int Page, int PageSize,
    int TotalCount, ResidenceTrackingStats Stats, int LoadedCount = 0, DateOnly? BusinessDate = null);

public sealed class ResidenceTrackingQuery
{
    [Range(1, int.MaxValue)] public int Page { get; set; } = 1;
    [Range(1, 100)] public int PageSize { get; set; } = 20;
    public Guid? LocationId { get; set; }
    [StringLength(100)] public string? Search { get; set; }
    [RegularExpression("^(All|Pending|AwaitingReview|Completed|Overdue)$")]
    public string Filter { get; set; } = "All";
}

public sealed record ResidenceHistoryView(string Action, Guid ActorId, DateTimeOffset OccurredAt, string? Note);

public sealed class ResidenceQuery
{
    [Range(1, int.MaxValue)] public int Page { get; set; } = 1;
    [Range(1, 100)] public int PageSize { get; set; } = 20;
    public Guid? LocationId { get; set; }
    public Guid? ContractId { get; set; }
    public string? Status { get; set; }
    internal Guid? OwnerId { get; set; }
}

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record ResidenceUpdate(
    DateOnly ActualResidenceFrom,
    [Required, RegularExpression("Pending|InProgress|Completed")] string Status,
    DateTimeOffset? ResultAt,
    [StringLength(1000)] string? Note, string? ExpectedReference = null, DateOnly? RegistrationExpiresOn = null);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record ResidenceOwnerConfirmation([Required, StringLength(1000)] string Note);
public sealed record ResidenceAccommodationConfirmation([Required, StringLength(1000)] string Note,
    [Required] string ExpectedReference, DateOnly? RegistrationDeadline = null);

public sealed record OccupantSummary(Guid ResidentId, string DisplayLabel, string Role);
public sealed record RoomOccupancyView(Guid RoomId, Guid LocationId, string RoomNumber, string RoomStatus,
    Guid? ContractId, DateOnly? OccupancyFrom, DateOnly? OccupancyTo, IReadOnlyList<OccupantSummary> Occupants);
public sealed record RoomOccupancyPeriod(Guid ContractId, DateOnly From, DateOnly To, DateOnly? ActualEndDate,
    string ContractStatus, IReadOnlyList<OccupantSummary> Occupants);
public sealed record RoomOccupancyHistory(Guid RoomId, Guid LocationId, string RoomNumber,
    IReadOnlyList<RoomOccupancyPeriod> Periods);

public sealed class OccupancyQuery
{
    [Range(1, int.MaxValue)] public int Page { get; set; } = 1;
    [Range(1, 100)] public int PageSize { get; set; } = 20;
    public Guid? LocationId { get; set; }
    public string? RoomStatus { get; set; }
}

public sealed record PublicPhotoView(int Index, string ContentType, long Length, string Url);
public sealed record LocationPublicContent(Guid LocationId, string Name, string Address, string Summary,
    IReadOnlyList<string> Amenities, string? ContactPhone, string? ContactEmail,
    IReadOnlyList<PublicPhotoView> Photos, bool Published, DateTimeOffset? PublishedAt,
    string PublicationStatus = "Draft",
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] int Version = 0,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] int? AvailableRoomCount = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] decimal? MinPrice = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] decimal? MaxPrice = null);
public sealed record RoomPublicContent(Guid RoomId, Guid LocationId, string RoomNumber, string? Floor,
    int Capacity, string Description, IReadOnlyList<string> Amenities, decimal? IndicativePrice,
    string Vacancy, IReadOnlyList<PublicPhotoView> Photos, bool Published, DateTimeOffset? PublishedAt,
    string PublicationStatus = "Draft",
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] int Version = 0,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? LocationName = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? LocationAddress = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? RoomType = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] decimal? AreaM2 = null);

public sealed class PublicRoomSearchQuery
{
    [StringLength(100)] public string? Q { get; set; }
    public Guid? LocationId { get; set; }
    [Range(typeof(decimal), "0", "999999999999999999")] public decimal? MinPrice { get; set; }
    [Range(typeof(decimal), "0", "999999999999999999")] public decimal? MaxPrice { get; set; }
    [StringLength(150)] public string? RoomType { get; set; }
    [Range(typeof(decimal), "0", "1000000")] public decimal? MinArea { get; set; }
    [Range(typeof(decimal), "0", "1000000")] public decimal? MaxArea { get; set; }
    [Range(1, 32767)] public int? Capacity { get; set; }
    [StringLength(200)] public string? Amenity { get; set; }
    public string? Vacancy { get; set; }
    public string Sort { get; set; } = "available";
    [Range(1, int.MaxValue)] public int Page { get; set; } = 1;
    [Range(1, 100)] public int PageSize { get; set; } = 20;
}
public sealed record PublicRoomSearchPage(IReadOnlyList<RoomPublicContent> Items, int Total, int Page, int PageSize);

public sealed record PublicRoomTypeSuggestion(Guid Id, string Name, int Version, string Description,
    int Capacity, decimal AreaM2, IReadOnlyList<string> Amenities, decimal? ReferenceRent,
    PublicRoomTypeOverride? PublicOverride = null);
public sealed record PublicRoomSuggestion(Guid RoomId, string RoomNumber, Guid? RoomTypeId,
    string? RoomType, decimal? AreaM2, int Capacity, string Vacancy,
    IReadOnlyList<string> Amenities, decimal? ReferenceRent, IReadOnlyList<string> Assets,
    decimal? EffectiveRent = null);
public sealed record PublicContentSuggestions(Guid LocationId, string Name, string Address,
    IReadOnlyList<PublicRoomTypeSuggestion> RoomTypes, IReadOnlyList<PublicRoomSuggestion> Rooms);

public sealed record PublicRoomTypeOverride(string Description, IReadOnlyList<string> Amenities, decimal? IndicativePrice);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record PublicRoomTypeOverrideWrite(
    [Required(AllowEmptyStrings = true), StringLength(2000)] string Description,
    [MaxLength(50)] string[] Amenities,
    [Range(typeof(decimal), "0", "999999999999999999")] decimal? IndicativePrice,
    [Range(1, int.MaxValue)] int ExpectedVersion);
public sealed record PublicRoomTypeOverrideView(Guid LocationId, Guid RoomTypeId, int Version,
    PublicRoomTypeOverride? PublicOverride);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record PublicRoomPhotoReuse(
    Guid SourceRoomId, [Range(0, int.MaxValue)] int SourcePhotoIndex,
    [Range(1, int.MaxValue)] int ExpectedVersion, Guid RequestKey);
public sealed record PublicPhotoCleanupItem(string ObjectKey, bool IsReferenced);

public sealed record PublicRoomBulkTarget(Guid RoomId, [Range(1, int.MaxValue)] int ExpectedVersion);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record PublicRoomBulkRequest(
    [MinLength(1), MaxLength(100)] PublicRoomBulkTarget[] Targets,
    [Required, RegularExpression("^(RoomDefaults|Room|Manual|Publish|Unpublish)$")] string Mode,
    Guid? SourceId, int? SourceVersion,
    [MaxLength(3)] string[] Fields, bool FillEmptyOnly = true,
    [StringLength(2000)] string? Description = null,
    [MaxLength(50)] string[]? Amenities = null,
    [Range(typeof(decimal), "0", "999999999999999999")] decimal? IndicativePrice = null,
    string? PreviewHash = null);
public sealed record PublicRoomFieldChange(string Field, string OldValue, string NewValue, bool Conflict);
public sealed record PublicRoomBulkRow(Guid RoomId, string RoomNumber, int CurrentVersion,
    string Status, IReadOnlyList<PublicRoomFieldChange> Changes, string? Issue = null);
public sealed record PublicRoomBulkPreview(string PreviewHash, IReadOnlyList<PublicRoomBulkRow> Rooms);
public sealed record PublicRoomBulkResult(IReadOnlyList<PublicRoomBulkRow> Rooms);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record LocationPublicContentWrite(
    [Required(AllowEmptyStrings = true), StringLength(2000)] string Summary,
    [MaxLength(50)] string[] Amenities,
    [Phone, StringLength(30)] string? ContactPhone,
    [EmailAddress, StringLength(256)] string? ContactEmail,
    [MaxLength(20)] int[]? PhotoOrder = null,
    [Range(0, int.MaxValue)] int ExpectedVersion = 0);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record RoomPublicContentWrite(
    [Required(AllowEmptyStrings = true), StringLength(2000)] string Description,
    [MaxLength(50)] string[] Amenities,
    [Range(typeof(decimal), "0", "999999999999999999")] decimal? IndicativePrice,
    [MaxLength(20)] int[]? PhotoOrder = null,
    [Range(0, int.MaxValue)] int ExpectedVersion = 0);

public sealed record RecurringTaskTemplateView(Guid Id, Guid LocationId, string Title, string Requirements,
    string Priority, bool EvidenceRequired, int IntervalDays, DateTimeOffset NextRunAt,
    int DueAfterHours, bool IsActive, int Version, string ScheduleType = "IntervalDays",
    int? DayOfWeek = null, int? DayOfMonth = null);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record RecurringTaskTemplateWrite(
    Guid LocationId,
    [Required, StringLength(200, MinimumLength = 1)] string Title,
    [Required, StringLength(8000, MinimumLength = 1)] string Requirements,
    [Required, RegularExpression("Normal|High")] string Priority,
    bool EvidenceRequired,
    [Range(1, 365)] int IntervalDays,
    DateTimeOffset NextRunAt,
    [Range(1, 720)] int DueAfterHours,
    bool IsActive,
    int Version = 0,
    [RegularExpression("IntervalDays|Daily|Weekly|Monthly")] string ScheduleType = "IntervalDays",
    [Range(1, 7)] int? DayOfWeek = null,
    [Range(1, 31)] int? DayOfMonth = null);

public sealed record OperationsFile(string ObjectKey, string ContentType, long Length, string? ExpectedReference = null,
    Guid? RequestKey = null, string? Sha256 = null);
public sealed record PublicPhotoAttachment<T>(T Content, bool Attached);

public interface IOperationsRepository
{
    Task<OwnerResidencePage> OwnerResidenceAsync(Guid ownerId, DateOnly today, OwnerResidenceQuery query, CancellationToken t);
    Task<bool> OwnsResidenceAsync(Guid ownerId, Guid contractId, Guid residentId, CancellationToken t);
    Task<IReadOnlyList<ResidenceHomeTask>> ResidenceHomeTasksAsync(Guid tenantId, DateOnly today, CancellationToken t);
    Task<ProfileView?> ProfileAsync(Guid userId, CancellationToken t);
    Task<ProfileView> UpdateProfileAsync(Guid userId, ProfileUpdate input, DateTimeOffset now, CancellationToken t);
    Task<OperationsPage<StaffView>> StaffAsync(StaffQuery query, CancellationToken t);
    Task<StaffView?> StaffAsync(Guid userId, CancellationToken t);
    Task<StaffView> CreateStaffAsync(Guid actorId, StaffCreate input, DateTimeOffset now, CancellationToken t);
    Task<StaffView> UpdateStaffAsync(Guid actorId, Guid userId, StaffUpdate input, DateTimeOffset now, CancellationToken t);
    Task<IReadOnlyList<EmploymentPeriodView>> StaffEmploymentsAsync(Guid userId, CancellationToken t);
    Task<StaffView> CreateEmploymentPeriodAsync(Guid actorId, Guid userId, EmploymentPeriodCreate input,
        DateTimeOffset now, CancellationToken t);
    Task<StaffResponsibilitiesView> StaffResponsibilitiesAsync(Guid userId, DateOnly today, CancellationToken t);
    Task<OperationsPage<ResidenceTaskView>> ResidenceAsync(ResidenceQuery query, Guid? tenantUserId, CancellationToken t);
    Task<ResidenceTaskView?> ResidenceAsync(Guid contractId, Guid residentId, Guid? tenantUserId, CancellationToken t);
    Task<ResidenceTaskView> UpdateResidenceAsync(Guid actorId, Guid contractId, Guid residentId,
        ResidenceUpdate input, DateTimeOffset now, CancellationToken t);
    Task<ResidenceTaskView> ConfirmResidenceAsync(Guid actorId, Guid contractId, Guid residentId,
        ResidenceOwnerConfirmation input, DateTimeOffset now, CancellationToken t);
    Task<ResidenceTaskView> ConfirmAccommodationAsync(Guid actorId, Guid contractId, Guid residentId,
        ResidenceAccommodationConfirmation input, DateTimeOffset now, CancellationToken t);
    Task<ResidenceTaskView> AttachResidenceEvidenceAsync(Guid actorId, Guid contractId, Guid residentId,
        OperationsFile file, DateTimeOffset now, CancellationToken t);
    Task<ResidenceTaskView> ConfigureResidenceAsync(Guid actorId, Guid contractId, Guid residentId,
        ResidenceTrackingSettings input, DateTimeOffset now, CancellationToken t);
    Task<ResidenceTrackingPage> ResidenceTrackingAsync(Guid staffId, DateOnly today, ResidenceTrackingQuery query, CancellationToken t);
    Task<IReadOnlyList<ResidenceTaskView>> AttachHouseholdEvidenceAsync(Guid actorId, Guid contractId,
        ResidenceEvidenceTarget[] targets, OperationsFile file, DateTimeOffset now, CancellationToken t);
    Task<OperationsFile?> ResidenceEvidenceAsync(Guid contractId, Guid residentId, string evidenceId,
        Guid? tenantUserId, CancellationToken t);
    Task<OperationsFile?> ResidenceEvidenceAsync(Guid contractId, Guid residentId, Guid? tenantUserId, CancellationToken t);
    Task<OperationsPage<RoomOccupancyView>> OccupancyAsync(OccupancyQuery query, Guid? staffUserId,
        DateOnly today, CancellationToken t);
    Task<RoomOccupancyHistory?> OccupancyHistoryAsync(Guid roomId, Guid? staffUserId, DateOnly today, CancellationToken t);
    Task<LocationPublicContent?> LocationContentAsync(Guid locationId, bool publishedOnly, CancellationToken t);
    Task<RoomPublicContent?> RoomContentAsync(Guid roomId, bool publishedOnly, CancellationToken t);
    Task<IReadOnlyList<RoomPublicContent>> ManagedRoomsAsync(Guid locationId, CancellationToken t);
    Task<PublicContentSuggestions> PublicSuggestionsAsync(Guid locationId, DateOnly effectiveOn, CancellationToken t);
    Task<PublicRoomTypeOverrideView> PublicRoomTypeOverrideAsync(Guid locationId, Guid typeId, CancellationToken t);
    Task<PublicRoomTypeOverrideView> UpdatePublicRoomTypeOverrideAsync(Guid actorId, Guid locationId, Guid typeId,
        PublicRoomTypeOverride? input, int expectedVersion, DateTimeOffset now, CancellationToken t);
    Task<PublicRoomSearchPage> SearchPublishedRoomsAsync(PublicRoomSearchQuery query, CancellationToken t);
    Task<PublicRoomBulkPreview> PreviewPublicRoomBulkAsync(Guid locationId, PublicRoomBulkRequest input,
        DateOnly effectiveOn, CancellationToken t);
    Task<PublicRoomBulkResult> ApplyPublicRoomBulkAsync(Guid actorId, Guid locationId, PublicRoomBulkRequest input,
        DateTimeOffset now, DateOnly effectiveOn, CancellationToken t);
    Task<IReadOnlyList<LocationPublicContent>> PublishedLocationsAsync(CancellationToken t);
    Task<IReadOnlyList<RoomPublicContent>> PublishedRoomsAsync(Guid locationId, CancellationToken t);
    Task<LocationPublicContent> UpdateLocationContentAsync(Guid actorId, Guid locationId,
        LocationPublicContentWrite input, DateTimeOffset now, CancellationToken t);
    Task<RoomPublicContent> UpdateRoomContentAsync(Guid actorId, Guid roomId,
        RoomPublicContentWrite input, DateTimeOffset now, CancellationToken t);
    Task<LocationPublicContent> PublishLocationAsync(Guid actorId, Guid locationId, bool publish,
        DateTimeOffset now, CancellationToken t, int expectedVersion = 0);
    Task<RoomPublicContent> PublishRoomAsync(Guid actorId, Guid roomId, bool publish,
        DateTimeOffset now, CancellationToken t, int expectedVersion = 0);
    Task<PublicPhotoAttachment<LocationPublicContent>> AttachLocationPhotoAsync(Guid actorId, Guid locationId,
        OperationsFile file, DateTimeOffset now, CancellationToken t);
    Task<PublicPhotoAttachment<RoomPublicContent>> AttachRoomPhotoAsync(Guid actorId, Guid roomId,
        OperationsFile file, DateTimeOffset now, CancellationToken t);
    Task<RoomPublicContent> ReuseRoomPublicPhotoAsync(Guid actorId, Guid roomId, PublicRoomPhotoReuse input,
        DateTimeOffset now, CancellationToken t);
    Task<OperationsFile?> RemoveLocationPhotoAsync(Guid actorId, Guid locationId, int index, DateTimeOffset now,
        CancellationToken t, int expectedVersion = 0);
    Task<OperationsFile?> RemoveRoomPhotoAsync(Guid actorId, Guid roomId, int index, DateTimeOffset now,
        CancellationToken t, int expectedVersion = 0);
    Task<OperationsFile?> PublicPhotoAsync(string targetType, Guid id, int index, bool publishedOnly, CancellationToken t);
    Task QueuePublicPhotoCandidateCleanupAsync(Guid locationId, string key, CancellationToken t);
    Task CleanupPublicPhotosAsync(Guid locationId,
        Func<string, CancellationToken, Task> deleteObject, CancellationToken t);
    Task<IReadOnlyList<RecurringTaskTemplateView>> TemplatesAsync(Guid locationId, CancellationToken t);
    Task<RecurringTaskTemplateView> SaveTemplateAsync(Guid actorId, Guid? id, RecurringTaskTemplateWrite input,
        DateTimeOffset now, CancellationToken t);
    Task RemoveTemplateAsync(Guid actorId, Guid locationId, Guid id, int version, DateTimeOffset now, CancellationToken t);
    Task<int> GenerateDueRecurringTasksAsync(DateTimeOffset now, CancellationToken t);
}

public interface IOperationsFiles
{
    string ValidateImage(byte[] content);
    Task PutAsync(string key, byte[] content, string contentType, CancellationToken t);
    Task CopyAsync(string key, Stream output, CancellationToken t);
    Task DeleteAsync(string key, CancellationToken t);
}
