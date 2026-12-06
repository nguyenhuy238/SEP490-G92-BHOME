using System.ComponentModel.DataAnnotations;
using System.Reflection;
using System.Security.Cryptography;
using BHome.Application.Common;
using BHome.Application.IdentityAccess;
using BHome.Domain.IdentityAccess;

namespace BHome.Application.Operations;

public sealed partial class OperationsService(IOperationsRepository repository, IOperationsFiles files,
    ICurrentUser user, PermissionAccess permissions, TimeProvider clock)
{
    private Guid Actor => user.UserId is { } id && id != Guid.Empty ? id : throw new OperationsException(401, "authentication_required");
    private DateTimeOffset Now => clock.GetUtcNow();
    private DateOnly Today => DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(Now,
        TimeZoneInfo.FindSystemTimeZoneById("Asia/Ho_Chi_Minh")).DateTime);

    private void Require(string permission)
    {
        _ = Actor;
        if (!permissions.HasPermission(permission)) throw OperationsException.Forbidden();
    }

    private static void Validate(object input)
    {
        if (!Validator.TryValidateObject(input, new ValidationContext(input), [], true))
            throw OperationsException.Invalid("invalid_operations_input");
        foreach (var parameter in input.GetType().GetConstructors().OrderByDescending(x => x.GetParameters().Length)
                     .FirstOrDefault()?.GetParameters() ?? [])
        {
            var value = input.GetType().GetProperty(parameter.Name!, BindingFlags.Public | BindingFlags.Instance |
                BindingFlags.IgnoreCase)?.GetValue(input);
            if (parameter.GetCustomAttributes<ValidationAttribute>().Any(a => !a.IsValid(value)))
                throw OperationsException.Invalid("invalid_operations_input");
        }
    }

    private static void Page(int page, int size)
    {
        if (page < 1 || size is < 1 or > 100 || (long)(page - 1) * size > int.MaxValue)
            throw OperationsException.Invalid("invalid_pagination");
    }

    public async Task<ProfileView> ProfileAsync(CancellationToken t)
    {
        Require(Permissions.Account.ViewOwn);
        return await repository.ProfileAsync(Actor, t) ?? throw OperationsException.Missing();
    }

    public async Task<ProfileView> UpdateProfileAsync(ProfileUpdate input, CancellationToken t)
    {
        Require(Permissions.Account.UpdateOwn); Validate(input);
        if (string.IsNullOrWhiteSpace(input.FullName) || input.FullName.Trim().Length < 2 || string.IsNullOrWhiteSpace(input.Email))
            throw OperationsException.Invalid("profile_fields_required");
        if (user.IsInRole(Roles.Tenant) && string.IsNullOrWhiteSpace(input.Phone))
            throw OperationsException.Invalid("tenant_profile_phone_required");
        return await repository.UpdateProfileAsync(Actor, input with
        {
            FullName = input.FullName.Trim(),
            Email = input.Email.Trim(),
            Phone = Phone(input.Phone)
        }, Now, t);
    }

    public async Task<OperationsPage<StaffView>> StaffAsync(StaffQuery query, CancellationToken t)
    {
        Require(Permissions.StaffAccounts.Manage); Validate(query); Page(query.Page, query.PageSize);
        return await repository.StaffAsync(query, t);
    }

    public async Task<StaffView> StaffAsync(Guid id, CancellationToken t)
    {
        Require(Permissions.StaffAccounts.Manage);
        return await repository.StaffAsync(id, t) ?? throw OperationsException.Missing();
    }

    public async Task<StaffView> CreateStaffAsync(StaffCreate input, CancellationToken t)
    {
        Require(Permissions.StaffAccounts.Manage); StaffInputValidation.Validate(input, input.Employment, input.Phone);
        RequireActiveNewEmployment(input.Employment);
        ValidateSalaryType(input.Employment);
        return await repository.CreateStaffAsync(Actor, input with
        {
            Email = input.Email.Trim(),
            FullName = input.FullName.Trim(),
            Phone = Phone(input.Phone),
            Employment = Normalize(input.Employment)
        }, Now, t);
    }

    public async Task<StaffView> UpdateStaffAsync(Guid id, StaffUpdate input, CancellationToken t)
    {
        Require(Permissions.StaffAccounts.Manage); StaffInputValidation.Validate(input, input.Employment, input.Phone);
        var current = await repository.StaffAsync(id, t) ?? throw OperationsException.Missing();
        if (current.Employment is null) RequireActiveNewEmployment(input.Employment);
        ValidateSalaryType(input.Employment, current.Employment?.SalaryType);
        if (string.IsNullOrWhiteSpace(input.Reason)) throw OperationsException.Invalid("reason_required");
        Validate(input); Validate(input.Employment);
        ValidateEmployment(input.Employment);
        return await repository.UpdateStaffAsync(Actor, id, input with
        {
            Email = input.Email.Trim(),
            FullName = input.FullName.Trim(),
            Phone = Phone(input.Phone),
            // Older employment rows may still carry this metadata. Preserve it on an
            // ordinary edit without exposing it as a new Staff input field.
            Employment = Normalize(input.Employment with
            {
                EmploymentType = Clean(input.Employment.EmploymentType) ?? current.Employment?.EmploymentType
            }),
            Reason = input.Reason.Trim()
        }, Now, t);
    }

    public async Task<IReadOnlyList<EmploymentPeriodView>> StaffEmploymentsAsync(Guid id, CancellationToken t)
    {
        Require(Permissions.StaffAccounts.Manage);
        return await repository.StaffEmploymentsAsync(id, t);
    }

    public async Task<StaffView> CreateEmploymentPeriodAsync(Guid id, EmploymentPeriodCreate input, CancellationToken t)
    {
        Require(Permissions.StaffAccounts.Manage); Validate(input);
        if (input.Employment is null) throw OperationsException.Invalid("invalid_employment");
        Validate(input.Employment);
        if (string.IsNullOrWhiteSpace(input.Reason)) throw OperationsException.Invalid("reason_required");
        var current = await repository.StaffAsync(id, t) ?? throw OperationsException.Missing();
        if (current.Employment is null) RequireActiveNewEmployment(input.Employment);
        ValidateSalaryType(input.Employment);
        ValidateEmployment(input.Employment);
        return await repository.CreateEmploymentPeriodAsync(Actor, id, input with
        {
            Employment = Normalize(input.Employment),
            Reason = input.Reason.Trim()
        }, Now, t);
    }

    public async Task<StaffResponsibilitiesView> StaffResponsibilitiesAsync(Guid id, CancellationToken t)
    {
        Require(Permissions.StaffAccounts.Manage);
        return await repository.StaffResponsibilitiesAsync(id, Today, t);
    }

    public async Task<OperationsPage<ResidenceTaskView>> ResidenceAsync(ResidenceQuery query, CancellationToken t)
    {
        Validate(query); Page(query.Page, query.PageSize);
        if (query.LocationId == Guid.Empty || query.ContractId == Guid.Empty || query.Status is not (null or "Pending" or "InProgress" or "Completed"))
            throw OperationsException.Invalid("invalid_residence_filter");
        if (user.IsInRole(Roles.Owner)) { query.OwnerId = Actor; return await repository.ResidenceAsync(query, null, t); }
        if (user.IsInRole(Roles.Tenant)) return await repository.ResidenceAsync(query, Actor, t);
        throw OperationsException.Forbidden();
    }

    public async Task<ResidenceTaskView> ResidenceAsync(Guid contractId, Guid residentId, CancellationToken t)
    {
        if (user.IsInRole(Roles.Owner) && !await repository.OwnsResidenceAsync(Actor, contractId, residentId, t))
            throw OperationsException.Missing();
        Guid? tenant = user.IsInRole(Roles.Owner) ? null : user.IsInRole(Roles.Tenant) ? Actor : throw OperationsException.Forbidden();
        return await repository.ResidenceAsync(contractId, residentId, tenant, t) ?? throw OperationsException.Missing();
    }

    public async Task<ResidenceTaskView> UpdateResidenceAsync(Guid contractId, Guid residentId,
        ResidenceUpdate input, CancellationToken t)
    {
        if (!user.IsInRole(Roles.Tenant)) throw OperationsException.Forbidden();
        Validate(input);
        if (input.ActualResidenceFrom == default || input.ActualResidenceFrom > Today || input.ResultAt is { } result && result > Now.AddMinutes(5) ||
            input.Status == "Completed" && input.ResultAt is null || input.RegistrationExpiresOn < input.ActualResidenceFrom)
            throw OperationsException.Invalid("invalid_residence_state");
        _ = await repository.ResidenceAsync(contractId, residentId, Actor, t) ?? throw OperationsException.Missing();
        return await repository.UpdateResidenceAsync(Actor, contractId, residentId,
            input with { Note = Clean(input.Note) }, Now, t);
    }

    public async Task<ResidenceTaskView> ConfirmResidenceAsync(Guid contractId, Guid residentId,
        ResidenceOwnerConfirmation input, CancellationToken t)
    {
        if (!user.IsInRole(Roles.Owner)) throw OperationsException.Forbidden();
        Validate(input);
        if (string.IsNullOrWhiteSpace(input.Note)) throw OperationsException.Invalid("confirmation_note_required");
        _ = await ResidenceAsync(contractId, residentId, t);
        return await repository.ConfirmResidenceAsync(Actor, contractId, residentId,
            input with { Note = input.Note.Trim() }, Now, t);
    }

    public async Task<ResidenceTaskView> ConfirmAccommodationAsync(Guid contractId, Guid residentId,
        ResidenceAccommodationConfirmation input, CancellationToken t)
    {
        if (!user.IsInRole(Roles.Owner)) throw OperationsException.Forbidden();
        Validate(input);
        if (string.IsNullOrWhiteSpace(input.Note) || string.IsNullOrWhiteSpace(input.ExpectedReference))
            throw OperationsException.Invalid("confirmation_note_and_reference_required");
        _ = await ResidenceAsync(contractId, residentId, t);
        return await repository.ConfirmAccommodationAsync(Actor, contractId, residentId,
            input with { Note = input.Note.Trim() }, Now, t);
    }

    public async Task<ResidenceTaskView> UploadResidenceEvidenceAsync(Guid contractId, Guid residentId,
        Stream input, CancellationToken t)
    {
        if (!user.IsInRole(Roles.Tenant)) throw OperationsException.Forbidden();
        var current = await repository.ResidenceAsync(contractId, residentId, Actor, t) ?? throw OperationsException.Missing();
        var content = await ReadImageAsync(input, t);
        var type = files.ValidateImage(content);
        var key = BHome.Application.Storage.PrivateImageKeys.Evidence(current.LocationId, current.RoomId,
            "residence", contractId, Guid.NewGuid());
        await files.PutAsync(key, content, type, t);
        try
        {
            var result = await repository.AttachResidenceEvidenceAsync(Actor, contractId, residentId,
                new(key, type, content.LongLength, current.Reference, Guid.NewGuid()), Now, t);
            return result;
        }
        catch
        {
            await files.DeleteAsync(key, CancellationToken.None);
            throw;
        }
    }

    public async Task<string> CopyResidenceEvidenceAsync(Guid contractId, Guid residentId, Stream output, CancellationToken t)
    {
        var source = await ResidenceEvidenceSourceAsync(contractId, residentId, t);
        await source.CopyAsync(output, t); return source.ContentType;
    }
    public async Task<BHome.Application.Storage.AuthorizedImageSource> ResidenceEvidenceSourceAsync(Guid contractId, Guid residentId, CancellationToken t)
    {
        _ = await ResidenceAsync(contractId, residentId, t);
        Guid? tenant = user.IsInRole(Roles.Owner) ? null : user.IsInRole(Roles.Tenant) ? Actor : throw OperationsException.Forbidden();
        var file = await repository.ResidenceEvidenceAsync(contractId, residentId, tenant, t) ?? throw OperationsException.Missing();
        return new(file.ObjectKey, file.ContentType, (output, token) => files.CopyAsync(file.ObjectKey, output, token));
    }

    public async Task<BHome.Application.Storage.AuthorizedImageSource> ResidenceEvidenceSourceAsync(Guid contractId,
        Guid residentId, string evidenceId, CancellationToken t)
    {
        if (!Guid.TryParse(evidenceId, out _) && !System.Text.RegularExpressions.Regex.IsMatch(evidenceId, "^[a-f0-9]{32}$"))
            throw OperationsException.Missing();
        _ = await ResidenceAsync(contractId, residentId, t);
        Guid? tenant = user.IsInRole(Roles.Owner) ? null : user.IsInRole(Roles.Tenant) ? Actor : throw OperationsException.Forbidden();
        var file = await repository.ResidenceEvidenceAsync(contractId, residentId, evidenceId, tenant, t) ?? throw OperationsException.Missing();
        return new(file.ObjectKey, file.ContentType, (output, token) => files.CopyAsync(file.ObjectKey, output, token));
    }

    public async Task<OperationsPage<RoomOccupancyView>> OccupancyAsync(OccupancyQuery query, CancellationToken t)
    {
        Require(Permissions.Property.View); Validate(query); Page(query.Page, query.PageSize);
        if (query.LocationId == Guid.Empty || query.RoomStatus is not (null or "Available" or "OnHold" or "Occupied" or "Unavailable"))
            throw OperationsException.Invalid("invalid_occupancy_filter");
        return await repository.OccupancyAsync(query, user.IsInRole(Roles.Owner) ? null : Actor, Today, t);
    }

    public async Task<RoomOccupancyHistory> OccupancyHistoryAsync(Guid roomId, CancellationToken t)
    {
        Require(Permissions.Property.View);
        return await repository.OccupancyHistoryAsync(roomId, user.IsInRole(Roles.Owner) ? null : Actor, Today, t)
            ?? throw OperationsException.Missing();
    }

    public async Task<LocationPublicContent> LocationContentAsync(Guid id, CancellationToken t)
    {
        Require(Permissions.PublicContent.Publish);
        return await repository.LocationContentAsync(id, false, t) ?? throw OperationsException.Missing();
    }

    public async Task<RoomPublicContent> RoomContentAsync(Guid id, CancellationToken t)
    {
        Require(Permissions.PublicContent.Publish);
        return await repository.RoomContentAsync(id, false, t) ?? throw OperationsException.Missing();
    }

    public async Task<IReadOnlyList<RoomPublicContent>> ManagedRoomsAsync(Guid locationId, CancellationToken t)
    {
        Require(Permissions.PublicContent.Publish);
        if (locationId == Guid.Empty) throw OperationsException.Missing();
        return await repository.ManagedRoomsAsync(locationId, t);
    }

    public async Task<PublicContentSuggestions> PublicSuggestionsAsync(Guid locationId, CancellationToken t)
    {
        Require(Permissions.PublicContent.Publish);
        if (locationId == Guid.Empty) throw OperationsException.Missing();
        return await repository.PublicSuggestionsAsync(locationId, Today, t);
    }

    public async Task<PublicRoomTypeOverrideView> PublicRoomTypeOverrideAsync(Guid locationId, Guid typeId,
        CancellationToken t)
    {
        Require(Permissions.PublicContent.Publish);
        if (locationId == Guid.Empty || typeId == Guid.Empty) throw OperationsException.Missing();
        return await repository.PublicRoomTypeOverrideAsync(locationId, typeId, t);
    }

    public async Task<PublicRoomTypeOverrideView> UpdatePublicRoomTypeOverrideAsync(Guid locationId, Guid typeId,
        PublicRoomTypeOverrideWrite input, CancellationToken t)
    {
        Require(Permissions.PublicContent.Publish);
        Validate(input);
        ValidateAmenities(input.Amenities);
        if (locationId == Guid.Empty || typeId == Guid.Empty) throw OperationsException.Missing();
        return await repository.UpdatePublicRoomTypeOverrideAsync(Actor, locationId, typeId,
            new(input.Description.Trim(), NormalizeAmenities(input.Amenities), input.IndicativePrice),
            input.ExpectedVersion, Now, t);
    }

    public async Task<PublicRoomTypeOverrideView> ClearPublicRoomTypeOverrideAsync(Guid locationId, Guid typeId,
        int expectedVersion, CancellationToken t)
    {
        Require(Permissions.PublicContent.Publish);
        if (locationId == Guid.Empty || typeId == Guid.Empty) throw OperationsException.Missing();
        if (expectedVersion < 1) throw OperationsException.Invalid("public_version_required");
        return await repository.UpdatePublicRoomTypeOverrideAsync(Actor, locationId, typeId,
            null, expectedVersion, Now, t);
    }

    private static void ValidateBulkPublicRooms(PublicRoomBulkRequest input)
    {
        Validate(input);
        if (input.Targets is null || input.Targets.Length is < 1 or > 100 ||
            input.Targets.Any(x => x.RoomId == Guid.Empty || x.ExpectedVersion <= 0) ||
            input.Targets.Select(x => x.RoomId).Distinct().Count() != input.Targets.Length ||
            input.Fields is null || input.Fields.Distinct().Count() != input.Fields.Length ||
            input.Fields.Any(x => x is not ("description" or "amenities" or "indicativePrice")) ||
            input.Mode is not ("Room" or "RoomDefaults" or "Manual" or "Publish" or "Unpublish") ||
            (input.Mode is "Room" or "RoomDefaults" && (!input.SourceId.HasValue || input.SourceId.Value == Guid.Empty || input.SourceVersion < 1)) ||
            (input.Mode is "Manual" && input.SourceId is not null) ||
            (input.Mode is "Publish" or "Unpublish" && (input.Fields.Length != 0 || input.SourceId is not null)) ||
            (input.Mode is "Room" or "RoomDefaults" or "Manual" && input.Fields.Length == 0))
            throw OperationsException.Invalid("invalid_public_room_bulk");
        if (input.Amenities is { } amenities) ValidateAmenities(amenities);
    }

    public async Task<PublicRoomBulkPreview> PreviewPublicRoomBulkAsync(Guid locationId, PublicRoomBulkRequest input, CancellationToken t)
    {
        Require(Permissions.PublicContent.Publish);
        ValidateBulkPublicRooms(input);
        return await repository.PreviewPublicRoomBulkAsync(locationId, input, Today, t);
    }

    public async Task<PublicRoomBulkResult> ApplyPublicRoomBulkAsync(Guid locationId, PublicRoomBulkRequest input, CancellationToken t)
    {
        Require(Permissions.PublicContent.Publish);
        ValidateBulkPublicRooms(input);
        if (string.IsNullOrWhiteSpace(input.PreviewHash)) throw OperationsException.Invalid("public_bulk_preview_required");
        var result = await repository.ApplyPublicRoomBulkAsync(Actor, locationId, input, Now, Today, t);
        await TryCleanupPublicPhotosAsync(locationId, t);
        return result;
    }

    public async Task<LocationPublicContent> UpdateLocationContentAsync(Guid id, LocationPublicContentWrite input, CancellationToken t)
    {
        Require(Permissions.PublicContent.Publish); Validate(input); ValidateAmenities(input.Amenities);
        return await repository.UpdateLocationContentAsync(Actor, id, input with
        {
            Summary = input.Summary.Trim(),
            Amenities = NormalizeAmenities(input.Amenities),
            ContactPhone = Phone(input.ContactPhone),
            ContactEmail = Clean(input.ContactEmail)
        }, Now, t);
    }

    public async Task<RoomPublicContent> UpdateRoomContentAsync(Guid id, RoomPublicContentWrite input, CancellationToken t)
    {
        Require(Permissions.PublicContent.Publish); Validate(input); ValidateAmenities(input.Amenities);
        return await repository.UpdateRoomContentAsync(Actor, id, input with
        { Description = input.Description.Trim(), Amenities = NormalizeAmenities(input.Amenities) }, Now, t);
    }

    public async Task<LocationPublicContent> PublishLocationAsync(Guid id, bool publish, CancellationToken t,
        int expectedVersion = 0)
    {
        Require(Permissions.PublicContent.Publish);
        if (expectedVersion < 0) throw OperationsException.Invalid("invalid_public_version");
        var result = await repository.PublishLocationAsync(Actor, id, publish, Now, t, expectedVersion);
        await TryCleanupPublicPhotosAsync(id, t);
        return result;
    }

    public async Task<RoomPublicContent> PublishRoomAsync(Guid id, bool publish, CancellationToken t,
        int expectedVersion = 0)
    {
        Require(Permissions.PublicContent.Publish);
        if (expectedVersion < 0) throw OperationsException.Invalid("invalid_public_version");
        var result = await repository.PublishRoomAsync(Actor, id, publish, Now, t, expectedVersion);
        await TryCleanupPublicPhotosAsync(result.LocationId, t);
        return result;
    }

    public async Task<LocationPublicContent> UploadLocationPhotoAsync(Guid id, Stream input, CancellationToken t, Guid? requestKey = null)
    {
        Require(Permissions.PublicContent.Publish);
        return await UploadPublicPhotoAsync("location", id, input,
            (file, token) => repository.AttachLocationPhotoAsync(Actor, id, file, Now, token), t, requestKey);
    }

    public async Task<RoomPublicContent> UploadRoomPhotoAsync(Guid id, Stream input, CancellationToken t, Guid? requestKey = null)
    {
        Require(Permissions.PublicContent.Publish);
        return await UploadPublicPhotoAsync("room", id, input,
            (file, token) => repository.AttachRoomPhotoAsync(Actor, id, file, Now, token), t, requestKey);
    }

    public async Task<RoomPublicContent> ReuseRoomPublicPhotoAsync(Guid roomId,
        PublicRoomPhotoReuse input, CancellationToken t)
    {
        Require(Permissions.PublicContent.Publish);
        Validate(input);
        if (roomId == Guid.Empty || input.SourceRoomId == Guid.Empty || input.RequestKey == Guid.Empty)
            throw OperationsException.Invalid("invalid_public_photo_reuse");
        return await repository.ReuseRoomPublicPhotoAsync(Actor, roomId, input, Now, t);
    }

    public async Task RemovePublicPhotoAsync(string target, Guid id, int index, CancellationToken t,
        int expectedVersion = 0)
    {
        Require(Permissions.PublicContent.Publish);
        if (target is not ("location" or "room") || index < 0 || expectedVersion < 0)
            throw OperationsException.Invalid("invalid_public_photo");
        var locationId = target == "location" ? id :
            (await repository.RoomContentAsync(id, false, t) ?? throw OperationsException.Missing()).LocationId;
        var file = target == "location"
            ? await repository.RemoveLocationPhotoAsync(Actor, id, index, Now, t, expectedVersion)
            : await repository.RemoveRoomPhotoAsync(Actor, id, index, Now, t, expectedVersion);
        if (file is null) throw OperationsException.Missing();
        await TryCleanupPublicPhotosAsync(locationId, t);
    }

    // A committed edit must succeed if object deletion temporarily fails. The storage
    // key stays in location.public_profile.photoCleanupKeys and is retried next time.
    private async Task TryCleanupPublicPhotosAsync(Guid locationId, CancellationToken t)
    {
        try
        {
            await repository.CleanupPublicPhotosAsync(locationId, files.DeleteAsync, t);
        }
        catch (Exception) when (!t.IsCancellationRequested)
        {
            // Cleanup is best-effort and can be retried after committed content changes.
        }
    }

    private async Task<T> UploadPublicPhotoAsync<T>(string target, Guid id, Stream input,
        Func<OperationsFile, CancellationToken, Task<PublicPhotoAttachment<T>>> attach, CancellationToken t,
        Guid? requestKey)
    {
        var content = await ReadImageAsync(input, t); var type = files.ValidateImage(content);
        var location = target == "location"
            ? (await repository.LocationContentAsync(id, false, t) ?? throw OperationsException.Missing()).LocationId :
            (await repository.RoomContentAsync(id, false, t) ?? throw OperationsException.Missing()).LocationId;
        var key = BHome.Application.Storage.PrivateImageKeys.Evidence(location, target == "room" ? id : null,
            "public-photos", id, Guid.NewGuid());
        try
        {
            await files.PutAsync(key, content, type, t);
            var result = await attach(new(key, type, content.LongLength, RequestKey: requestKey,
                Sha256: requestKey.HasValue ? Convert.ToHexString(SHA256.HashData(content)) : null), t);
            if (!result.Attached) await QueueAndCleanupPublicPhotoCandidateAsync(location, key);
            return result.Content;
        }
        catch
        {
            // Attach can commit and then fail while reading the response or when a
            // client disconnects. Never delete the newly stored object without
            // checking both draft and published references under the Location lock.
            await QueueAndCleanupPublicPhotoCandidateAsync(location, key);
            throw;
        }
    }

    private async Task QueueAndCleanupPublicPhotoCandidateAsync(Guid locationId, string key)
    {
        try
        {
            // Use a new token: a cancelled upload request must still attempt to
            // persist this key for retry without masking the original exception.
            await repository.QueuePublicPhotoCandidateCleanupAsync(locationId, key, CancellationToken.None);
            await repository.CleanupPublicPhotosAsync(locationId, files.DeleteAsync, CancellationToken.None);
        }
        catch
        {
            // If the DB is unavailable the object may remain orphaned; retaining
            // it is safer than deleting a possibly committed publication.
        }
    }

    public Task<IReadOnlyList<LocationPublicContent>> PublishedLocationsAsync(CancellationToken t) =>
        repository.PublishedLocationsAsync(t);
    public Task<PublicRoomSearchPage> SearchPublishedRoomsAsync(PublicRoomSearchQuery query, CancellationToken t)
    {
        Validate(query);
        Page(query.Page, query.PageSize);
        if (query.LocationId == Guid.Empty || query.MinPrice > query.MaxPrice ||
            query.MinArea > query.MaxArea || query.Sort is not ("available" or "priceAsc" or "priceDesc" or "areaDesc") ||
            query.Vacancy is not (null or "Available" or "OnHold" or "Occupied" or "Unavailable"))
            throw OperationsException.Invalid("invalid_public_room_filter");
        return repository.SearchPublishedRoomsAsync(query, t);
    }
    public Task<IReadOnlyList<RoomPublicContent>> PublishedRoomsAsync(Guid locationId, CancellationToken t)
    {
        if (locationId == Guid.Empty) throw OperationsException.Missing();
        return repository.PublishedRoomsAsync(locationId, t);
    }
    public async Task<LocationPublicContent> PublishedLocationAsync(Guid id, CancellationToken t) =>
        await repository.LocationContentAsync(id, true, t) ?? throw OperationsException.Missing();
    public async Task<RoomPublicContent> PublishedRoomAsync(Guid id, CancellationToken t) =>
        await repository.RoomContentAsync(id, true, t) ?? throw OperationsException.Missing();

    public async Task<string> CopyPublicPhotoAsync(string targetType, Guid id, int index, Stream output, CancellationToken t)
    {
        var source = await PublicPhotoSourceAsync(targetType, id, index, false, t);
        await source.CopyAsync(output, t); return source.ContentType;
    }
    public async Task<BHome.Application.Storage.AuthorizedImageSource> PublicPhotoSourceAsync(string targetType, Guid id, int index, bool managed, CancellationToken t)
    {
        if (managed) Require(Permissions.PublicContent.Publish);
        if (targetType is not ("location" or "room") || index < 0) throw OperationsException.Missing();
        var file = await repository.PublicPhotoAsync(targetType, id, index, !managed, t) ?? throw OperationsException.Missing();
        return new(file.ObjectKey, file.ContentType, (output, token) => files.CopyAsync(file.ObjectKey, output, token));
    }

    public async Task<string> CopyManagedPublicPhotoAsync(string targetType, Guid id, int index, Stream output, CancellationToken t)
    {
        var source = await PublicPhotoSourceAsync(targetType, id, index, true, t);
        await source.CopyAsync(output, t); return source.ContentType;
    }

    public async Task<IReadOnlyList<RecurringTaskTemplateView>> TemplatesAsync(Guid locationId, CancellationToken t)
    {
        Require(Permissions.OperationalTasks.Manage);
        if (locationId == Guid.Empty) throw OperationsException.Invalid("location_required");
        return await repository.TemplatesAsync(locationId, t);
    }

    public async Task<RecurringTaskTemplateView> SaveTemplateAsync(Guid? id,
        RecurringTaskTemplateWrite input, CancellationToken t)
    {
        Require(Permissions.OperationalTasks.Manage); Validate(input);
        if (input.LocationId == Guid.Empty || input.NextRunAt == default || string.IsNullOrWhiteSpace(input.Title) ||
            string.IsNullOrWhiteSpace(input.Requirements) || !RecurringTaskSchedule.IsValid(input))
            throw OperationsException.Invalid("invalid_recurring_task_template");
        return await repository.SaveTemplateAsync(Actor, id, input with
        {
            Title = input.Title.Trim(),
            Requirements = input.Requirements.Trim(),
            NextRunAt = input.NextRunAt.ToUniversalTime()
        }, Now, t);
    }

    public async Task RemoveTemplateAsync(Guid locationId, Guid id, int version, CancellationToken t)
    {
        Require(Permissions.OperationalTasks.Manage);
        if (locationId == Guid.Empty || id == Guid.Empty || version < 1) throw OperationsException.Invalid("invalid_recurring_task_template");
        await repository.RemoveTemplateAsync(Actor, locationId, id, version, Now, t);
    }

    private static string? Clean(string? value) => string.IsNullOrWhiteSpace(value) ? null : value.Trim();
    private static void RequireActiveNewEmployment(EmploymentWrite input)
    {
        if (input.Status != "Active")
            throw new InputValidationException(new Dictionary<string, string[]>
            {
                ["employment.status"] = ["Hợp đồng mới phải có trạng thái Đang làm việc."]
            });
    }
    private static void ValidateSalaryType(EmploymentWrite input, string? preservedLegacyType = null)
    {
        var salaryType = Clean(input.SalaryType);
        if (salaryType is not null && salaryType != "Monthly" &&
            !string.Equals(salaryType, Clean(preservedLegacyType), StringComparison.Ordinal))
            throw new InputValidationException(new Dictionary<string, string[]>
            {
                ["employment.salaryType"] = ["Chỉ hỗ trợ hình thức lương theo tháng."]
            });
    }
    private static string? Phone(string? value)
    {
        if (string.IsNullOrWhiteSpace(value)) return null;
        return ContactPhone.Normalize(value) ?? throw OperationsException.Invalid("invalid_phone_number");
    }
    private static EmploymentWrite Normalize(EmploymentWrite input) => input with
    {
        ContractNumber = Clean(input.ContractNumber),
        EmploymentType = Clean(input.EmploymentType),
        SalaryType = Clean(input.SalaryType),
        Status = input.Status.Trim()
    };
    private static void ValidateEmployment(EmploymentWrite input)
    {
        if (input.StartDate == default || input.EndDate < input.StartDate ||
            input.Status == "Ended" && input.EndDate is null ||
            input.BaseRate is { } rate && decimal.Truncate(rate) != rate)
            throw OperationsException.Invalid("invalid_employment");
    }
    private static string[] NormalizeAmenities(IEnumerable<string> values) => values.Select(x => x.Trim())
        .Where(x => x.Length > 0).Distinct(StringComparer.OrdinalIgnoreCase).Order(StringComparer.OrdinalIgnoreCase).ToArray();
    private static void ValidateAmenities(string[]? values)
    {
        if (values is null || values.Length > 50 || values.Any(x => x is null || x.Length > 100))
            throw OperationsException.Invalid("invalid_public_amenities");
    }
    private static async Task<byte[]> ReadImageAsync(Stream input, CancellationToken t)
    {
        const int maximum = 5 * 1024 * 1024;
        var bytes = new byte[maximum + 1]; var length = 0;
        while (length < bytes.Length)
        {
            var read = await input.ReadAsync(bytes.AsMemory(length), t); if (read == 0) break; length += read;
        }
        if (length > maximum) throw new OperationsException(413, "operations_image_too_large");
        if (length == 0) throw OperationsException.Invalid("invalid_operations_image");
        return bytes.AsSpan(0, length).ToArray();
    }
}
