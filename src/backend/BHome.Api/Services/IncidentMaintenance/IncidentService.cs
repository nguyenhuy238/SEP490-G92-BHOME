using System.Security.Cryptography;
using BHome.Application.Common;
using System.Text.Json;
using BHome.Application.IdentityAccess;
using BHome.Application.Jobs;
using BHome.Application.PropertyManagement;
using BHome.Domain.IdentityAccess;
using BHome.Domain.IncidentMaintenance;
using BHome.Domain.PropertyManagement;

namespace BHome.Application.IncidentMaintenance;

public sealed partial class IncidentService(IIncidentRepository repository, ICurrentUser user, PermissionAccess permissions,
    IIncidentFiles files, IBackgroundJobQueue jobs, TimeProvider clock,
    RoomInventoryReviewService? inventoryReview = null, AssetInventoryService? assetInventory = null)
{
    public const int MaximumImageBytes = 5_000_000;
    public const int MaximumImages = 5;
    private static readonly TimeZoneInfo Vietnam = TimeZoneInfo.FindSystemTimeZoneById("Asia/Ho_Chi_Minh");
    private DateTimeOffset Now => clock.GetUtcNow();
    private DateOnly Today => DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(Now, Vietnam).DateTime);
    private Guid Actor => user.UserId is { } id && id != Guid.Empty ? id : throw new IncidentException(401, "authentication_required");

    private async Task PermitAsync(string permission, CancellationToken t)
    {
        _ = Actor;
        if (!permissions.HasPermission(permission)) throw new IncidentException(403, "incident_permission_denied");
        foreach (var role in RolePermissions.GetAllowedRoles(permission))
            if (user.IsInRole(role) && await repository.ActiveRoleAsync(Actor, role, t)) return;
        throw new IncidentException(403, "incident_permission_denied");
    }
    private async Task<IncidentScope> ScopeAsync(CancellationToken t) => new(Actor,
        user.IsInRole(Roles.Owner) && await repository.ActiveRoleAsync(Actor, Roles.Owner, t),
        user.IsInRole(Roles.Staff) && await repository.ActiveRoleAsync(Actor, Roles.Staff, t),
        user.IsInRole(Roles.Tenant) && await repository.ActiveRoleAsync(Actor, Roles.Tenant, t), Today);

    private async Task<IncidentScope> AccessAsync(IncidentReport report, CancellationToken t)
    {
        var scope = await ScopeAsync(t);
        if (scope.Owner) return scope;
        var assigned = scope.Staff && await repository.StaffAssignedAsync(Actor, report.LocationId, Today, t);
        if (assigned) return scope;
        if (scope.Tenant && report.ReporterRole == Roles.Tenant && report.ReporterId == Actor) return scope with { Staff = false };
        throw IncidentException.Missing();
    }
    private async Task RequireExecutionAsync(MaintenanceContext report, MaintenanceWorkOrder work, CancellationToken t)
    {
        await PermitAsync(Permissions.WorkOrders.Execute, t);
        if (work.AssignedStaffId != Actor || !await repository.StaffAssignedAsync(Actor, report.LocationId, Today, t))
            throw IncidentException.Missing();
        if (report.Report is { Severity: IncidentSeverity.Emergency, EmergencyResponseStatus: not null } incident &&
            (incident.EmergencyResponseStatus != "Contained" || incident.EmergencyResponseDecision != "ConfirmAndRepair"))
            throw IncidentException.Conflict("emergency_response_confirmation_required");
    }
    private static string Text(string? value, int min = 1, int max = 8000)
    {
        value = value?.Trim();
        if (value is null || value.Length < min || value.Length > max) throw IncidentException.Invalid("invalid_incident_text");
        return value;
    }
    private static void Money(decimal? value, bool required = false)
    {
        if (required && value is null || value is { } v && (v < 0 || v > 999_999_999_999_999_999m || decimal.Truncate(v) != v))
            throw IncidentException.Invalid("invalid_vnd_amount");
    }
    private static void ValidateCompletionCost(MaintenanceWorkOrder order, decimal actualCost, string? varianceReason, bool verifyingExistingSubmission = false)
    {
        if (!order.ExecutionAuthorized) throw IncidentException.Conflict("invalid_work_order_transition");
        if (order.HasPendingCostAdjustment) throw IncidentException.Conflict("cost_adjustment_pending");
        if (order.FastRepairPolicyVersion is not null && (actualCost != 0 || order.UsesMaterials))
            throw IncidentException.Conflict("fast_repair_requires_normal_approval");
        if (order.DirectExecution && actualCost > order.EffectiveCostLimit)
            throw IncidentException.Conflict("direct_cost_limit_exceeded");
        if (!order.DirectExecution && actualCost > order.EffectiveCostLimit)
            throw IncidentException.Conflict("approved_cost_limit_exceeded");
        // Compare against the currently authorized estimate, not the original proposal.
        // Previously accepted submissions that matched the old estimate can still be verified.
        if (!order.DirectExecution && order.FastRepairPolicyVersion is null && order.PlanApproved &&
            order.EffectiveCostLimit != actualCost &&
            !(verifyingExistingSubmission && order.EstimatedCost == actualCost && varianceReason is null))
            _ = Text(varianceReason, 1, 2000);
        else if (varianceReason is not null)
            _ = Text(varianceReason, 1, 2000);
    }
    private static AssetStatus ValidateAssetOutcome(AssetStatus? status) =>
        status is AssetStatus.Active or AssetStatus.NeedsRepair or AssetStatus.Retired
            ? status.Value : throw IncidentException.Invalid("invalid_asset_outcome");
    private static void Key(Guid key) { if (key == Guid.Empty) throw IncidentException.Invalid("idempotency_key_required"); }
    private static void Page(int page, int size)
    { if (page is < 1 or > 1000000 || size is < 1 or > 100) throw IncidentException.Invalid("invalid_pagination"); }
    private static void Query(IncidentQuery q)
    {
        Page(q.Page, q.PageSize);
        if (q.LocationId == Guid.Empty || q.IncidentId == Guid.Empty || q.RoomId == Guid.Empty || q.AssetId == Guid.Empty ||
            q.Status is { } status && !Enum.IsDefined(status) || q.Severity is { } severity && !Enum.IsDefined(severity) ||
            q.WorkOrderStatus is { } work && !Enum.IsDefined(work)) throw IncidentException.Invalid("invalid_incident_filter");
    }
    private static void Open(IncidentReport report)
    { if (!report.IsOpen) throw IncidentException.Conflict("incident_closed"); }
    private static void Version(int expected, int actual)
    { if (expected != actual) throw IncidentException.Conflict("stale_version"); }
    private static void Transition(Action action)
    { try { action(); } catch (InvalidOperationException) { throw IncidentException.Conflict("invalid_work_order_transition"); } }
    private static string ValidateAssignmentMode(string? mode) =>
        mode is null ? "ProposalRequired" : mode is "ProposalRequired" or "DirectExecution" ? mode : throw IncidentException.Invalid("invalid_assignment_mode");
    private static decimal? ValidateDirectCostLimit(string? mode, decimal? limit)
    {
        Money(limit);
        if (mode == "DirectExecution") return limit ?? 0;
        if (limit is not null) throw IncidentException.Invalid("direct_cost_limit_requires_direct_execution");
        return null;
    }

    public async Task<IncidentPage<IncidentView>> ListAsync(IncidentQuery query, CancellationToken t)
    { await PermitAsync(Permissions.Incidents.View, t); Query(query); return await repository.ListAsync(await ScopeAsync(t), query, t); }
    public async Task<IncidentPage<IncidentReportingRoom>> ReportingRoomsAsync(IncidentLookupQuery query, CancellationToken t)
    {
        await PermitAsync(Permissions.Incidents.Report, t); Page(query.Page, query.PageSize);
        if (query.LocationId == Guid.Empty || query.RoomId == Guid.Empty) throw IncidentException.Invalid("invalid_incident_filter");
        return await repository.ReportingRoomsAsync((await ScopeAsync(t)) with { Owner = false }, query, t);
    }
    public async Task<IncidentPage<IncidentReportingAsset>> ReportingAssetsAsync(IncidentLookupQuery query, CancellationToken t)
    {
        await PermitAsync(Permissions.Incidents.Report, t); Page(query.Page, query.PageSize);
        if (query.LocationId == Guid.Empty || query.RoomId == Guid.Empty) throw IncidentException.Invalid("invalid_incident_filter");
        return await repository.ReportingAssetsAsync((await ScopeAsync(t)) with { Owner = false }, query, t);
    }
    public async Task<IncidentView> GetAsync(Guid id, CancellationToken t)
    {
        await PermitAsync(Permissions.Incidents.View, t);
        var report = await repository.IncidentAsync(id, t) ?? throw IncidentException.Missing();
        var scope = await AccessAsync(report, t);
        var available = await repository.StaffAvailableAsync(report.LocationId, Today, t);
        return IncidentProjection.Report(report, scope.Owner || scope.Staff ? available : null,
            scope.Tenant && !scope.Owner && !scope.Staff) with
        {
            LocationName = await repository.LocationNameAsync(report.LocationId, t),
            RoomNumber = report.RoomId is { } room ? await repository.RoomNumberAsync(room, t) : null,
            AssetName = report.AssetId is { } asset ? await repository.AssetNameAsync(asset, t) : null
        };
    }
    public async Task<IncidentPage<IncidentActivityView>> HistoryAsync(Guid id, int page, int size, CancellationToken t)
    {
        await PermitAsync(Permissions.Incidents.View, t); Page(page, size);
        var scope = await AccessAsync(await repository.IncidentAsync(id, t) ?? throw IncidentException.Missing(), t);
        return await repository.HistoryAsync(id, scope, page, size, t);
    }
    public async Task<TenantIncidentProgressView> TenantProgressAsync(Guid id, CancellationToken t)
    {
        await PermitAsync(Permissions.Incidents.View, t);
        var report = await repository.IncidentAsync(id, t) ?? throw IncidentException.Missing();
        var scope = await AccessAsync(report, t);
        if (!scope.Tenant || scope.Owner || scope.Staff) throw IncidentException.Missing();

        var events = new List<TenantIncidentProgressEvent>();
        for (var page = 1; ; page++)
        {
            var reportHistory = await repository.HistoryAsync(id, scope, page, 100, t);
            foreach (var item in reportHistory.Items)
            {
                var message = item.Action switch
                {
                    "submitted" => "Đã gửi báo cáo sự cố",
                    "reviewed" => "Owner đã tiếp nhận và phân loại sự cố",
                    "assigned" => "Đã giao nhân viên kiểm tra và xử lý",
                    "acknowledged" => "Nhân viên đã xác nhận tiếp nhận sự cố khẩn cấp",
                    "emergency_response_submitted" => "Nhân viên đã gửi kết quả ứng phó khẩn cấp, chờ Owner xác nhận",
                    "emergency_response_rework" => "Owner yêu cầu nhân viên tiếp tục ứng phó sự cố khẩn cấp",
                    "emergency_response_confirmed_repair" => "Owner đã xác nhận tình huống được kiểm soát, chuyển sang sửa chữa",
                    "emergency_response_confirmed_close" => "Owner đã xác nhận tình huống được kiểm soát và đóng sự cố",
                    "direct_completed" => "Owner đã hoàn tất xử lý trực tiếp",
                    "resolved" => "Sự cố đã được xác nhận giải quyết",
                    "reject" => "Báo cáo đã được xem xét và từ chối",
                    "duplicate" => "Báo cáo đã được xác định là trùng",
                    "cancel" => "Quy trình xử lý sự cố đã được đóng",
                    _ => null
                };
                if (message is not null) events.Add(new(message, item.OccurredAt));
            }
            if (reportHistory.Items.Count == 0 || page * 100 >= reportHistory.TotalCount) break;
        }

        var orders = await repository.WorkOrdersAsync(id, t);
        foreach (var order in orders)
        {
            for (var page = 1; ; page++)
            {
                var history = await repository.WorkHistoryAsync(order.Id, scope, page, 100, t);
                foreach (var item in history.Items)
                {
                    // Only approved public milestones are projected. Never forward the internal note,
                    // actor, IDs, DataJson, cost, vendor, or evidence from a Work Order event.
                    var message = item.Action switch
                    {
                        "proposal_submitted" => "Nhân viên đã kiểm tra thực tế và gửi phương án sửa chữa",
                        "plan_approved" => "Phương án sửa chữa đã được Owner phê duyệt",
                        "plan_rejected" => "Phương án đang được điều chỉnh trước khi sửa chữa",
                        "start" => "Nhân viên đã bắt đầu sửa chữa",
                        "fast_repair_started" => "Nhân viên đã bắt đầu sửa chữa nhanh",
                        "fast_repair_blocked" => "Công việc cần chuyển sang phương án sửa chữa phù hợp hơn",
                        "progress" => "Nhân viên đang thực hiện công việc",
                        "blocker" => "Công việc cần thêm thời gian xử lý",
                        "submit" => "Nhân viên đã hoàn thành sửa chữa và gửi chờ xác nhận",
                        "verified" => "Kết quả sửa chữa đã được Owner xác nhận",
                        "rework" => "Nhân viên đang tiếp tục hoàn thiện công việc",
                        "work_order_cancelled" => "Lệnh sửa chữa đã dừng, Owner đang cập nhật hướng xử lý",
                        "work_order_revoked" => "Owner đã thu hồi công việc và đang sắp xếp hướng xử lý",
                        _ => null
                    };
                    if (message is not null) events.Add(new(message, item.OccurredAt));
                }
                if (history.Items.Count == 0 || page * 100 >= history.TotalCount) break;
            }
        }

        var latest = orders.Where(order => order.IsOpen).OrderByDescending(order => order.CreatedAt).FirstOrDefault()
            ?? orders.OrderByDescending(order => order.CreatedAt).FirstOrDefault();
        var current = report.Status switch
        {
            IncidentStatus.Resolved => "Đã giải quyết",
            IncidentStatus.Rejected => "Báo cáo đã được từ chối",
            IncidentStatus.Duplicate => "Báo cáo đã được xác định là trùng",
            IncidentStatus.Cancelled => "Quy trình xử lý đã đóng",
            _ when latest is null && report.Status == IncidentStatus.Submitted => "Đã gửi báo cáo, chờ Owner tiếp nhận",
            _ when latest is null => "Owner đã tiếp nhận, đang sắp xếp xử lý",
            _ => latest.Status switch
            {
                WorkOrderStatus.Assigned => "Đã giao nhân viên, chờ kiểm tra thực tế",
                WorkOrderStatus.PendingApproval => "Nhân viên đã gửi phương án, chờ Owner phê duyệt",
                WorkOrderStatus.InProgress => "Nhân viên đang sửa chữa",
                WorkOrderStatus.PendingVerification => "Đã sửa xong, chờ Owner xác nhận kết quả",
                WorkOrderStatus.Verified => "Công việc đã được xác nhận hoàn thành",
                WorkOrderStatus.Cancelled => "Lệnh sửa chữa đã dừng, Owner đang cập nhật hướng xử lý",
                _ => "Đang xử lý"
            }
        };
        if (report.Severity == IncidentSeverity.Emergency && report.EmergencyResponseStatus is { } emergencyState)
        {
            current = emergencyState switch
            {
                "AwaitingAcknowledgement" => "Đang chờ nhân viên tiếp nhận sự cố khẩn cấp",
                "Responding" => "Nhân viên đang ứng phó sự cố khẩn cấp",
                "PendingOwnerConfirmation" => "Nhân viên đã gửi kết quả ứng phó, chờ Owner xác nhận",
                "ReworkRequired" => "Owner yêu cầu nhân viên tiếp tục ứng phó sự cố khẩn cấp",
                "Contained" when report.Status == IncidentStatus.Resolved => "Sự cố đã được kiểm soát và đóng",
                "Contained" when report.EmergencyResponseDecision == "ConfirmAndRepair" && latest is null => "Tình huống đã được kiểm soát, chờ tạo lệnh sửa chữa",
                "Contained" when report.EmergencyResponseDecision == "ConfirmAndRepair" => latest!.Status switch
                {
                    WorkOrderStatus.Assigned => "Đã giao nhân viên sửa chữa, chờ kiểm tra thực tế",
                    WorkOrderStatus.PendingApproval => "Nhân viên đã gửi phương án sửa chữa, chờ Owner phê duyệt",
                    WorkOrderStatus.InProgress => "Nhân viên đang sửa chữa sau ứng phó khẩn cấp",
                    WorkOrderStatus.PendingVerification => "Đã sửa xong, chờ Owner xác nhận kết quả",
                    WorkOrderStatus.Verified => "Công việc sửa chữa đã được Owner xác nhận hoàn thành",
                    WorkOrderStatus.Cancelled => "Lệnh sửa chữa đã dừng, Owner đang cập nhật hướng xử lý",
                    _ => current
                },
                _ => current
            };
        }
        else if (report.Severity == IncidentSeverity.Emergency && report.AcknowledgedAt is not null && latest is null)
            current = "Nhân viên đang ứng phó sự cố khẩn cấp";
        return new(current, events.OrderBy(item => item.OccurredAt).ToArray());
    }
    public async Task<IncidentPage<WorkOrderView>> WorkOrdersAsync(IncidentQuery query, CancellationToken t)
    { await PermitAsync(Permissions.WorkOrders.View, t); Query(query); return await repository.ListWorkOrdersAsync((await ScopeAsync(t)) with { Tenant = false }, query, Now, t); }
    public async Task<WorkOrderView> WorkOrderAsync(Guid id, CancellationToken t)
    {
        await PermitAsync(Permissions.WorkOrders.View, t);
        var work = await repository.WorkOrderAsync(id, t) ?? throw IncidentException.Missing();
        var report = await ContextAsync(work, t);
        var scope = await WorkAccessAsync(report, t);
        if (!scope.Owner && !scope.Staff) throw IncidentException.Missing();
        return IncidentProjection.Work(work, Now, scope.Owner || work.AssignedStaffId == Actor) with
        {
            LocationName = await repository.LocationNameAsync(work.LocationId, t),
            RoomNumber = work.RoomId is { } room ? await repository.RoomNumberAsync(room, t) : null,
            AssetName = work.AssetId is { } asset ? await repository.AssetNameAsync(asset, t) : null,
            AssignedStaffName = scope.Owner || work.AssignedStaffId == Actor
                ? await repository.StaffNameAsync(work.AssignedStaffId, t)
                : null
        };
    }
    public async Task<IncidentPage<MaintenanceHistoryView>> MaintenanceAsync(IncidentQuery query, CancellationToken t)
    { await PermitAsync(Permissions.WorkOrders.View, t); Query(query); return await repository.MaintenanceAsync((await ScopeAsync(t)) with { Tenant = false }, query, t); }
    public async Task<IReadOnlyList<ExpenseView>> ExpensesAsync(Guid id, CancellationToken t)
    { await PermitAsync(Permissions.Incidents.Manage, t); await GetAsync(id, t); return await repository.ExpensesAsync(id, t); }
    public async Task<IReadOnlyList<EmergencyActionView>> EmergencyActionsAsync(Guid id, CancellationToken t)
    {
        await PermitAsync(Permissions.WorkOrders.View, t);
        var scope = await AccessAsync(await repository.IncidentAsync(id, t) ?? throw IncidentException.Missing(), t);
        if (!scope.Owner && !scope.Staff) throw IncidentException.Missing();
        var actions = await repository.EmergencyActionsAsync(id, t);
        // Staff receives only their own operational cost claim, not aggregate Location finances.
        return actions.Select(a => new EmergencyActionView(a.Id, a.ActivityId,
            scope.Owner || a.ActorId == Actor ? a.RequestedCost : null,
            scope.Owner || a.ActorId == Actor ? a.CostApproved : null)).ToArray();
    }

    private async Task<IncidentCommandResult> CommandAsync(Guid location, Guid? room, Guid key, string operation, object input,
        Func<Task> authorize, Func<Task<IncidentCommandResult>> work, CancellationToken t)
    {
        Key(key);
        var fingerprint = CommandFingerprint.ForOperation(operation, input);
        return await repository.TransactionAsync(location, room, Actor, key, async () =>
        {
            // Recheck authority even for replay; a historical response is not a lasting access grant.
            await authorize();
            var previous = await repository.CommandAsync(Actor, key, t);
            if (previous is not null)
            {
                if (previous.Fingerprint != fingerprint) throw IncidentException.Conflict("idempotency_conflict");
                return JsonSerializer.Deserialize<IncidentCommandResult>(previous.ResponseJson)!;
            }
            var result = await work();
            repository.Add(new IncidentCommand
            {
                ActorId = Actor,
                Key = key,
                IncidentId = result.IncidentId,
                Fingerprint = fingerprint,
                ResponseJson = JsonSerializer.Serialize(result)
            });
            return result;
        }, t);
    }

    public async Task<IncidentCommandResult> SubmitAsync(IncidentSubmit input, IReadOnlyList<IncidentImage> images, Guid key, CancellationToken t)
    {
        await PermitAsync(Permissions.Incidents.Report, t); Key(key);
        if (input.LocationId == Guid.Empty || input.RoomId == Guid.Empty || input.AssetId == Guid.Empty || !Enum.IsDefined(input.Severity) ||
            (input.RoomId.HasValue == !string.IsNullOrWhiteSpace(input.CommonArea)) || images.Count > MaximumImages)
            throw IncidentException.Invalid("invalid_incident_scope_or_evidence");
        var description = Text(input.Description); var commonArea = input.RoomId.HasValue ? null : Text(input.CommonArea, 1, 200);
        if (input.IncidentOccurredAt > Now) throw IncidentException.Invalid("invalid_incident_time");
        var room = input.RoomId;
        var role = "";
        IncidentTenancy? tenancy = null;
        async Task Authorize()
        {
            await PermitAsync(Permissions.Incidents.Report, t);
            if (!await repository.ActiveLocationAsync(input.LocationId, t)) throw IncidentException.Missing();
            if (role.Length == 0)
                role = user.IsInRole(Roles.Staff) && await repository.StaffAssignedAsync(Actor, input.LocationId, Today, t) ? Roles.Staff : Roles.Tenant;
            if (role == Roles.Staff)
            {
                if (!await repository.ActiveRoleAsync(Actor, Roles.Staff, t) || !await repository.StaffAssignedAsync(Actor, input.LocationId, Today, t))
                    throw IncidentException.Missing();
            }
            else
            {
                if (!user.IsInRole(Roles.Tenant) || !await repository.ActiveRoleAsync(Actor, Roles.Tenant, t)) throw IncidentException.Missing();
                tenancy = await repository.TenancyAsync(Actor, input.LocationId, input.RoomId, Today, t) ?? throw IncidentException.Missing();
                room = tenancy.RoomId;
            }
        }
        await Authorize();
        var types = images.Select(i => files.Validate(i.Content)).ToArray();
        var hashes = images.Select(i => Convert.ToHexString(SHA256.HashData(i.Content))).ToArray();
        var authorizedRoom = room;
        return await CommandAsync(input.LocationId, room, key, "submit", new { input, Hashes = hashes }, Authorize, async () =>
        {
            if (room != authorizedRoom) throw IncidentException.Conflict("tenancy_changed_retry");
            if (input.RoomId is { } roomId && (await repository.RoomAsync(roomId, t))?.LocationId != input.LocationId) throw IncidentException.Missing();
            if (input.AssetId is { } assetId)
            {
                var asset = await repository.AssetAsync(assetId, t) ?? throw IncidentException.Missing();
                if (asset.LocationId != input.LocationId || asset.RoomId != input.RoomId ||
                    input.RoomId is null && !string.Equals(asset.CommonArea, commonArea, StringComparison.Ordinal)) throw IncidentException.Missing();
                if (asset.Status == AssetStatus.Retired) throw IncidentException.Conflict("asset_retired");
            }
            var report = new IncidentReport
            {
                LocationId = input.LocationId,
                RoomId = input.RoomId,
                CommonArea = commonArea,
                AssetId = input.AssetId,
                ContractId = tenancy?.ContractId,
                ReporterId = Actor,
                ReporterRole = role,
                Description = description,
                IncidentOccurredAt = input.IncidentOccurredAt,
                Severity = input.Severity
            };
            if (report.Severity == IncidentSeverity.Emergency)
            {
                report.EmergencyResponseStatus = role == Roles.Staff ? "Responding" : "AwaitingAcknowledgement";
                if (role == Roles.Staff)
                {
                    report.Status = IncidentStatus.InProgress;
                    report.AcknowledgedById = Actor;
                    report.AcknowledgedAt = Now;
                }
            }
            repository.Add(report);
            var entry = Activity(report, null, "submitted", "", true, new { report.Severity, report.AcknowledgedById });
            if (role == Roles.Staff && report.Severity == IncidentSeverity.Emergency)
                Activity(report, null, "acknowledged", "", true, new { report.AcknowledgedById, report.AcknowledgedAt });
            var evidence = images.Select((image, i) => NewEvidence(report, null, IncidentEvidenceKind.Report,
                entry.Id, image.Content, types[i], hashes[i])).ToArray();
            await files.PutBatchAsync(report.LocationId, evidence.Select((file, i) =>
                new IncidentFileWrite(file.ObjectKey, images[i].Content, file.ContentType)).ToArray(), t);
            foreach (var file in evidence) repository.Add(file);
            await NotifyAsync(report, entry, await repository.RecipientsAsync(report.LocationId, Today, report.Severity == IncidentSeverity.Emergency, t), t);
            return new(report.Id);
        }, t);
    }

    private async Task<IncidentCommandResult> MutateAsync(Guid id, int version, Guid key, string operation, object input,
        string permission, Func<IncidentReport, Task<IncidentCommandResult>> work, CancellationToken t)
    {
        await PermitAsync(permission, t);
        var initial = await repository.IncidentAsync(id, t) ?? throw IncidentException.Missing();
        await AccessAsync(initial, t);
        // A common-area Tenant report still serializes with its source tenancy's Room transitions.
        var lockRoom = initial.RoomId;
        if (lockRoom is null && initial.ContractId is not null)
            lockRoom = await repository.ContractRoomAsync(initial.ContractId.Value, t);
        return await CommandAsync(initial.LocationId, lockRoom, key, operation + ":" + id, input, async () =>
        {
            await PermitAsync(permission, t);
            await AccessAsync(await repository.IncidentAsync(id, t) ?? throw IncidentException.Missing(), t);
        }, async () =>
        {
            var report = await repository.IncidentAsync(id, t) ?? throw IncidentException.Missing();
            Version(version, report.Version); Open(report);
            var result = await work(report); report.Version++; return result;
        }, t);
    }

    public Task<IncidentCommandResult> ReviewAsync(Guid id, IncidentReview input, Guid key, CancellationToken t) =>
        MutateAsync(id, input.Version, key, "review", input, Permissions.Incidents.Manage, async report =>
        {
            report.Type = Text(input.Type, 1, 100); report.Category = Text(input.Category, 1, 100); report.OwnerDecisionAt ??= Now;
            var activity = Activity(report, null, "reviewed", "", true, new { report.Type, report.Category });
            await NotifyAsync(report, activity, [report.ReporterId], t); return new(report.Id);
        }, t);

    public Task<IncidentCommandResult> DecideAsync(Guid id, string action, IncidentDecision input, Guid key, CancellationToken t) =>
        MutateAsync(id, input.Version, key, action, input,
            action == "cancel" ? Permissions.Incidents.View : Permissions.Incidents.Manage, async report =>
        {
            var reason = Text(input.Reason, 1, 2000); var scope = await ScopeAsync(t);
            if (action == "cancel" && !scope.Owner && (report.ReporterId != Actor || report.OwnerDecisionAt is not null))
                throw new IncidentException(403, "reporter_cannot_cancel_after_owner_decision");
            if (action != "cancel" || scope.Owner) await PermitAsync(Permissions.Incidents.Manage, t);
            if (report.Severity == IncidentSeverity.Emergency && report.EmergencyResponseStatus is not null &&
                report.EmergencyResponseStatus != "AwaitingAcknowledgement" && (action is "reject" or "duplicate" or "cancel"))
                throw IncidentException.Conflict("emergency_response_decision_required");
            var orders = await repository.WorkOrdersAsync(id, t);
            if (orders.Any(w => w.IsOpen)) throw IncidentException.Conflict("open_work_orders_require_cancellation");
            if (orders.Any(w => w.Status == WorkOrderStatus.Verified) && (action is "reject" or "duplicate"))
                throw IncidentException.Conflict("verified_work_cannot_be_rejected");
            await NoPendingCostsAsync(report, t);
            if (action == "duplicate")
            {
                if (input.DuplicateOfId is not { } original || original == id) throw IncidentException.Invalid("invalid_duplicate_reference");
                var target = await repository.IncidentAsync(original, t) ?? throw IncidentException.Missing();
                if (target.LocationId != report.LocationId || target.RoomId != report.RoomId || target.AssetId != report.AssetId || target.CommonArea != report.CommonArea ||
                    target.Status is IncidentStatus.Duplicate or IncidentStatus.Rejected or IncidentStatus.Cancelled)
                    throw IncidentException.Invalid("invalid_duplicate_reference");
                report.DuplicateOfId = original;
            }
            if (action == "resolve" && report.Severity == IncidentSeverity.Emergency && report.EmergencyResponseStatus is not null &&
                (report.EmergencyResponseStatus != "Contained" || report.EmergencyResponseDecision != "ConfirmAndRepair" ||
                 orders.Count == 0 || report.EmergencySafetyStatus != "Safe"))
                throw IncidentException.Conflict("emergency_response_confirmation_required");
            if (action == "resolve" && orders.Any(w => w.Status != WorkOrderStatus.Cancelled || w.ClosureKind == "Revoked") &&
                !(report.Severity == IncidentSeverity.Emergency && report.EmergencyResponseStatus == "Contained" &&
                  report.EmergencyResponseDecision == "ConfirmAndRepair") &&
                (!orders.Any(w => w.ClosureKind == "Revoked") ||
                 !IncidentReport.CanResolveWorkOrders(orders.Where(w => w.ClosureKind != "Revoked").ToArray())))
                throw IncidentException.Conflict("work_order_verification_required");
            report.Status = action switch
            {
                "reject" => IncidentStatus.Rejected,
                "duplicate" => IncidentStatus.Duplicate,
                "cancel" => IncidentStatus.Cancelled,
                "resolve" => IncidentStatus.Resolved,
                _ => throw IncidentException.Invalid("unknown_incident_action")
            };
            if (scope.Owner) report.OwnerDecisionAt ??= Now;
            report.ResolutionNote = reason; report.ResolvedAt = Now;
            var activity = Activity(report, null, action, reason, true, new { report.DuplicateOfId });
            await NotifyAsync(report, activity, [report.ReporterId], t); return new(report.Id);
        }, t);

    public Task<IncidentCommandResult> AssignAsync(Guid id, WorkOrderAssign input, Guid key, CancellationToken t) =>
        MutateAsync(id, input.Version, key, "assign", input, Permissions.Incidents.Manage, async report =>
        {
            if (report.Severity == IncidentSeverity.Emergency && report.EmergencyResponseStatus is not null &&
                (report.EmergencyResponseStatus != "Contained" || report.EmergencyResponseDecision != "ConfirmAndRepair"))
                throw IncidentException.Conflict("emergency_response_confirmation_required");
            if (report.Severity == IncidentSeverity.Emergency && (await repository.WorkOrdersAsync(id, t)).Any(w => w.IsOpen))
                throw IncidentException.Conflict("emergency_repair_work_order_already_open");
            var staff = await repository.ResponsibleStaffAsync(report.LocationId, Today, t) ?? throw IncidentException.Conflict("staff_unavailable");
            if (input.StaffId is { } requested && requested != staff) throw IncidentException.Conflict("staff_unavailable");
            if (input.TargetCompletionAt <= Now)
                throw IncidentException.Invalid("invalid_target_completion");
            var order = new MaintenanceWorkOrder
            {
                IncidentId = id,
                LocationId = report.LocationId,
                RoomId = report.RoomId,
                CommonArea = report.CommonArea,
                AssetId = report.AssetId,
                Description = input.Description is null ? report.Description : Text(input.Description),
                AssignedStaffId = staff,
                ExpectedOutcome = Text(input.ExpectedOutcome, 1, 4000),
                TargetCompletionAt = input.TargetCompletionAt.ToUniversalTime(),
                AssignmentMode = ValidateAssignmentMode(input.AssignmentMode),
                DirectCostLimit = ValidateDirectCostLimit(input.AssignmentMode, input.DirectCostLimit)
            };
            repository.Add(order); report.Status = IncidentStatus.InProgress; report.OwnerDecisionAt ??= Now;
            if (report.AssetId is { } assetId)
            {
                var asset = await repository.AssetAsync(assetId, t) ?? throw IncidentException.Missing();
                if (asset.Status == AssetStatus.Retired) throw IncidentException.Conflict("asset_retired");
                if (asset.Status != AssetStatus.UnderRepair) { asset.Status = AssetStatus.NeedsRepair; asset.Version++; }
            }
            var activity = Activity(report, order, "assigned", "", true, new { order.AssignedStaffId, order.ExpectedOutcome, order.TargetCompletionAt, order.AssignmentMode, order.DirectCostLimit });
            await NotifyAsync(report, activity, [order.AssignedStaffId, report.ReporterId], t); return new(id, order.Id);
        }, t);

    public Task<IncidentCommandResult> AcknowledgeAsync(Guid id, WorkOrderAction input, Guid key, CancellationToken t) =>
        MutateAsync(id, input.Version, key, "acknowledge", input, Permissions.Incidents.Respond, async report =>
        {
            if (report.Severity != IncidentSeverity.Emergency) throw IncidentException.Conflict("emergency_required");
            if (!await repository.StaffAssignedAsync(Actor, report.LocationId, Today, t)) throw IncidentException.Missing();
            if (report.AcknowledgedAt is not null) throw IncidentException.Conflict("already_acknowledged");
            report.AcknowledgedById = Actor; report.AcknowledgedAt = Now;
            // Keep pre-lifecycle Emergency snapshots on their legacy workflow.
            if (report.EmergencyResponseStatus is not null) report.EmergencyResponseStatus = "Responding";
            report.Status = IncidentStatus.InProgress;
            var activity = Activity(report, null, "acknowledged", "", true, new { report.AcknowledgedById });
            await NotifyAsync(report, activity, (await repository.RecipientsAsync(report.LocationId, Today, false, t)).Append(report.ReporterId).ToArray(), t);
            return new(id);
        }, t);

    public Task<IncidentCommandResult> EmergencyEntryAsync(Guid id, EmergencyEntry input, Guid key, CancellationToken t) =>
        MutateAsync(id, input.Version, key, "emergency-action", input, Permissions.Incidents.View, async report =>
        {
            var scope = await ScopeAsync(t);
            if (!scope.Owner && !(scope.Staff && await repository.StaffAssignedAsync(Actor, report.LocationId, Today, t)))
                throw new IncidentException(403, "incident_permission_denied");
            if (report.Severity != IncidentSeverity.Emergency) throw IncidentException.Conflict("emergency_required");
            if (!scope.Owner && report.AcknowledgedAt is null) throw IncidentException.Conflict("acknowledgement_required");
            if (!scope.Owner && (report.EmergencyResponseStatus is "PendingOwnerConfirmation" or "Contained"))
                throw IncidentException.Conflict("emergency_response_already_submitted");
            if (!scope.Owner && report.EmergencyResponseStatus == "ReworkRequired")
                report.EmergencyResponseStatus = "Responding";
            Money(input.RequestedCost);
            var evidence = await SelectEvidenceAsync(report, null, IncidentEvidenceKind.EmergencyAction, input.EvidenceIds, t);
            if (input.RequestedCost > 0 && evidence.Count == 0) throw IncidentException.Conflict("cost_receipt_required");
            var activity = Activity(report, null, "emergency_action", Text(input.Note), false, new { input.RequestedCost, input.EvidenceIds });
            Link(evidence, activity.Id);
            var entry = new EmergencyAction { IncidentId = id, ActivityId = activity.Id, ActorId = Actor, RequestedCost = input.RequestedCost };
            repository.Add(entry);
            await NotifyAsync(report, activity, await repository.RecipientsAsync(report.LocationId, Today, false, t), t);
            return new(id, ResourceId: entry.Id);
        }, t);

    public Task<IncidentCommandResult> EmergencyCostAsync(Guid id, Guid entryId, EmergencyCostDecision input, Guid key, CancellationToken t) =>
        MutateAsync(id, input.Version, key, "emergency-cost:" + entryId, input, Permissions.Incidents.Manage, async report =>
        {
            var entry = (await repository.EmergencyActionsAsync(id, t)).SingleOrDefault(e => e.Id == entryId) ?? throw IncidentException.Missing();
            if (entry.RequestedCost is null || entry.CostApproved is not null) throw IncidentException.Conflict("cost_not_pending");
            var reason = Text(input.Reason, 1, 2000);
            if (input.Approve is null) throw IncidentException.Invalid("approval_decision_required");
            entry.CostApproved = input.Approve; entry.CostDecidedById = Actor; entry.CostDecidedAt = Now;
            var activity = Activity(report, null, "emergency_cost_decided", reason, false, new { entry.Id, input.Approve, entry.RequestedCost });
            if (input.Approve.Value) Expense(report, null, entry.Id, "EmergencyAction", entry.Id, entry.RequestedCost.Value);
            await TryResolveAsync(report, activity, t); return new(id, ResourceId: entryId);
        }, t);

    public Task<IncidentCommandResult> SubmitEmergencyResponseAsync(Guid id, EmergencyResponseSubmission input, Guid key, CancellationToken t) =>
        MutateAsync(id, input.Version, key, "emergency-response-submit", input, Permissions.Incidents.Respond, async report =>
        {
            if (report.Severity != IncidentSeverity.Emergency) throw IncidentException.Conflict("emergency_required");
            if (!await repository.StaffAssignedAsync(Actor, report.LocationId, Today, t)) throw IncidentException.Missing();
            if (report.AcknowledgedAt is null) throw IncidentException.Conflict("acknowledgement_required");
            if (report.EmergencyResponseStatus is not ("Responding" or "ReworkRequired"))
                throw IncidentException.Conflict("emergency_response_not_editable");
            if (input.EvidenceIds is null || input.EvidenceIds.Length is < 1 or > MaximumImages)
                throw IncidentException.Conflict("emergency_response_evidence_required");

            var result = Text(input.Result, 1, 4000);
            var safety = input.SafetyStatus?.Trim();
            if (safety is not ("Safe" or "TemporarilyContained" or "Uncontrolled"))
                throw IncidentException.Invalid("invalid_emergency_safety_status");
            if (input.RepairRequired is null)
                throw IncidentException.Invalid("emergency_repair_decision_required");
            var remainingRisk = string.IsNullOrWhiteSpace(input.RemainingRisk) ? null : Text(input.RemainingRisk, 1, 2000);
            if (safety != "Safe" && remainingRisk is null)
                throw IncidentException.Invalid("emergency_remaining_risk_required");

            var evidence = await SelectEvidenceAsync(report, null, IncidentEvidenceKind.EmergencyResponse, input.EvidenceIds, t);
            var activity = Activity(report, null, "emergency_response_submitted", "Nhân viên đã gửi kết quả ứng phó khẩn cấp.", true,
                new { Result = result, SafetyStatus = safety, RemainingRisk = remainingRisk, input.RepairRequired, input.EvidenceIds });
            Link(evidence, activity.Id);
            report.EmergencyResponseStatus = "PendingOwnerConfirmation";
            report.Status = IncidentStatus.InProgress;
            report.EmergencyResponseResult = result;
            report.EmergencySafetyStatus = safety;
            report.EmergencyRemainingRisk = remainingRisk;
            report.EmergencyRepairRequired = input.RepairRequired.Value;
            report.EmergencyResponseSubmittedById = Actor;
            report.EmergencyResponseSubmittedAt = Now;
            report.EmergencyResponseDecision = null;
            report.EmergencyResponseDecisionNote = null;
            report.EmergencyResponseDecisionById = null;
            report.EmergencyResponseDecisionAt = null;
            await NotifyAsync(report, activity, await repository.RecipientsAsync(report.LocationId, Today, false, t), t);
            return new(id, ResourceId: activity.Id);
        }, t);

    public Task<IncidentCommandResult> DecideEmergencyResponseAsync(Guid id, EmergencyResponseDecision input, Guid key, CancellationToken t) =>
        MutateAsync(id, input.Version, key, "emergency-response-decision", input, Permissions.Incidents.Manage, async report =>
        {
            if (report.Severity != IncidentSeverity.Emergency) throw IncidentException.Conflict("emergency_required");
            if (report.EmergencyResponseStatus != "PendingOwnerConfirmation")
                throw IncidentException.Conflict("emergency_response_not_pending_owner");
            var decision = input.Decision?.Trim();
            if (decision is not ("ConfirmAndClose" or "ConfirmAndRepair" or "RequireRework"))
                throw IncidentException.Invalid("invalid_emergency_response_decision");
            var reason = Text(input.Reason, 1, 2000);
            var orders = await repository.WorkOrdersAsync(id, t);
            if (orders.Any(w => w.IsOpen)) throw IncidentException.Conflict("open_work_orders_require_resolution");
            if (decision == "ConfirmAndClose")
            {
                if (report.EmergencySafetyStatus != "Safe" || report.EmergencyRepairRequired == true)
                    throw IncidentException.Conflict("emergency_repair_or_rework_required");
                await NoPendingCostsAsync(report, t);
                report.EmergencyResponseStatus = "Contained";
                report.Status = IncidentStatus.Resolved;
                report.ResolvedAt = Now;
                report.ResolutionNote = reason;
                report.OwnerDecisionAt ??= Now;
                report.EmergencyResponseDecision = decision;
                report.EmergencyResponseDecisionNote = reason;
                report.EmergencyResponseDecisionById = Actor;
                report.EmergencyResponseDecisionAt = Now;
                var activity = Activity(report, null, "emergency_response_confirmed_close",
                    "Owner đã xác nhận tình huống được kiểm soát và đóng sự cố.", true,
                    new { Decision = decision, Reason = reason, report.EmergencyResponseSubmittedAt });
                await NotifyAsync(report, activity, [report.ReporterId], t);
                return new(id, ResourceId: activity.Id);
            }

            if (decision == "ConfirmAndRepair")
            {
                if (report.EmergencySafetyStatus == "Uncontrolled")
                    throw IncidentException.Conflict("emergency_not_contained_rework_required");
                report.EmergencyResponseStatus = "Contained";
                report.Status = IncidentStatus.InProgress;
                report.OwnerDecisionAt ??= Now;
                report.EmergencyResponseDecision = decision;
                report.EmergencyResponseDecisionNote = reason;
                report.EmergencyResponseDecisionById = Actor;
                report.EmergencyResponseDecisionAt = Now;
                var activity = Activity(report, null, "emergency_response_confirmed_repair",
                    "Owner đã xác nhận tình huống được kiểm soát và chuyển sang sửa chữa.", true,
                    new { Decision = decision, Reason = reason, report.EmergencyResponseSubmittedAt });
                var staff = await repository.ResponsibleStaffAsync(report.LocationId, Today, t);
                await NotifyAsync(report, activity, staff is { } assigned ? [report.ReporterId, assigned] : [report.ReporterId], t);
                return new(id, ResourceId: activity.Id);
            }

            report.EmergencyResponseStatus = "ReworkRequired";
            report.Status = IncidentStatus.InProgress;
            report.OwnerDecisionAt ??= Now;
            report.EmergencyResponseDecision = decision;
            report.EmergencyResponseDecisionNote = reason;
            report.EmergencyResponseDecisionById = Actor;
            report.EmergencyResponseDecisionAt = Now;
            var rework = Activity(report, null, "emergency_response_rework",
                "Owner yêu cầu nhân viên tiếp tục ứng phó sự cố khẩn cấp.", true,
                new { Decision = decision, Reason = reason, report.EmergencyResponseSubmittedAt });
            var responsible = await repository.ResponsibleStaffAsync(report.LocationId, Today, t);
            await NotifyAsync(report, rework, responsible is { } currentStaff ? [report.ReporterId, currentStaff] : [report.ReporterId], t);
            return new(id, ResourceId: rework.Id);
        }, t);

    private async Task<IncidentCommandResult> WorkMutationAsync(Guid id, int version, Guid key, string operation, object input,
        string permission, bool execute, Func<MaintenanceContext, MaintenanceWorkOrder, Task<IncidentCommandResult>> work, CancellationToken t)
    {
        await PermitAsync(permission, t);
        var initial = await repository.WorkOrderAsync(id, t) ?? throw IncidentException.Missing();
        var report = await ContextAsync(initial, t);
        await WorkAccessAsync(report, t);
        if (execute) await RequireExecutionAsync(report, initial, t);
        return await CommandAsync(report.LocationId, report.RoomId, key, operation + ":" + id, input, async () =>
        {
            await PermitAsync(permission, t);
            var current = await repository.WorkOrderAsync(id, t) ?? throw IncidentException.Missing();
            var source = await ContextAsync(current, t);
            await WorkAccessAsync(source, t);
            if (execute) await RequireExecutionAsync(source, current, t);
        }, async () =>
        {
            var current = await repository.WorkOrderAsync(id, t) ?? throw IncidentException.Missing();
            var source = await ContextAsync(current, t);
            Version(version, current.Version);
            if (source.Report is { } incident) Open(incident);
            var result = await work(source, current); current.Version++;
            if (source.Report is { } changed) changed.Version++;
            return result;
        }, t);
    }

    public Task<IncidentCommandResult> ReassignAsync(Guid id, WorkOrderReassign input, Guid key, CancellationToken t) =>
        WorkMutationAsync(id, input.Version, key, "reassign", input, Permissions.Incidents.Manage, false, async (report, order) =>
        {
            if (!order.IsOpen) throw IncidentException.Conflict("work_order_closed");
            if (!await repository.StaffAssignedAsync(input.StaffId, report.LocationId, Today, t)) throw IncidentException.Conflict("staff_unavailable");
            var previous = order.AssignedStaffId; order.AssignedStaffId = input.StaffId;
            var activity = Activity(report, order, "reassigned", Text(input.Reason, 1, 2000), false, new { Previous = previous, order.AssignedStaffId });
            await NotifyAsync(report, activity, [order.AssignedStaffId], t); return new(report.IncidentId, id);
        }, t);

    public Task<IncidentCommandResult> ProposeAsync(Guid id, RepairProposal input, Guid key, CancellationToken t) =>
        WorkMutationAsync(id, input.Version, key, "propose", input, Permissions.WorkOrders.Execute, true, async (report, order) =>
        {
            Money(input.EstimatedCost);
            var minutes = input.EstimatedMinutes;
            if (input.EstimatedCompletionAt is { } completionAt)
            {
                var duration = Math.Ceiling((completionAt - Now).TotalMinutes);
                if (duration < 1 || duration > int.MaxValue) throw IncidentException.Invalid("invalid_estimated_time");
                minutes = (int)duration;
            }
            if (minutes is null or < 1) throw IncidentException.Invalid("invalid_estimated_time");
            var inspection = Text(input.InspectionResult); var solution = Text(input.Solution);
            var evidence = await SelectEvidenceAsync(report, order, IncidentEvidenceKind.Inspection, input.EvidenceIds, t);
            Transition(order.Propose); order.InspectionResult = inspection; order.ProposedSolution = solution;
            order.EstimatedCost = input.EstimatedCost; order.EstimatedMinutes = minutes;
            order.EstimatedCompletionAt = input.EstimatedCompletionAt;
            order.UsesMaterials = input.UsesMaterials;
            var activity = Activity(report, order, "proposal_submitted", "", false, new { input, order.ProposalVersion }); Link(evidence, activity.Id);
            await NotifyAsync(report, activity, await repository.RecipientsAsync(report.LocationId, Today, false, t), t); return new(report.IncidentId, id);
        }, t);

    public Task<IncidentCommandResult> PlanAsync(Guid id, PlanDecision input, Guid key, CancellationToken t) =>
        WorkMutationAsync(id, input.Version, key, "plan-decision", input, Permissions.WorkOrders.ApprovePlan, false, async (report, order) =>
        {
            if (input.Approve is null) throw IncidentException.Invalid("approval_decision_required");
            if (!input.Approve.Value) _ = Text(input.Reason, 1, 2000);
            if (input.Vendor is not null) order.Vendor = Text(input.Vendor, 1, 500);
            Transition(() => order.DecidePlan(input.Approve.Value, Actor, Now));
            var activity = Activity(report, order, input.Approve.Value ? "plan_approved" : "plan_rejected", input.Reason?.Trim() ?? "", false,
                new { order.ProposalVersion, input.Approve, order.Vendor });
            await NotifyAsync(report, activity, [order.AssignedStaffId], t); return new(report.IncidentId, id);
        }, t);

    public Task<IncidentCommandResult> ActAsync(Guid id, string action, WorkOrderAction input, Guid key, CancellationToken t) =>
        WorkMutationAsync(id, input.Version, key, action, input,
            action == "rework" ? Permissions.WorkOrders.Verify : Permissions.WorkOrders.Execute,
            action != "rework", async (report, order) =>
        {
            var note = action == "start" ? "" : Text(input.Note, 1, 2000);
            if (action is "start" or "rework" && input.EvidenceIds is { Length: > 0 }) throw IncidentException.Invalid("evidence_not_supported_for_action");
            if (action == "start")
            {
                Transition(order.Start);
                if (order.AssetId is { } assetId)
                {
                    var asset = await repository.AssetAsync(assetId, t) ?? throw IncidentException.Missing();
                    if (asset.Status == AssetStatus.Retired) throw IncidentException.Conflict("asset_retired");
                    asset.Status = AssetStatus.UnderRepair; asset.Version++;
                }
            }
            else if (action == "rework") Transition(order.Rework);
            else if (action == "progress")
            { if (order.Status != WorkOrderStatus.InProgress) throw IncidentException.Conflict("work_order_not_in_progress"); }
            else throw IncidentException.Invalid("unknown_work_order_action");
            var evidence = action == "progress"
                ? await SelectEvidenceAsync(report, order, IncidentEvidenceKind.Completion, input.EvidenceIds ?? [], t)
                : Array.Empty<IncidentEvidence>();
            var activity = Activity(report, order, action, note, false, new { input.EvidenceIds, order.Status });
            Link(evidence, activity.Id);
            await NotifyAsync(report, activity, [order.AssignedStaffId], t); return new(report.IncidentId, id);
        }, t);

    public async Task<IReadOnlyList<WorkOrderCostAdjustment>> CostAdjustmentsAsync(Guid id, CancellationToken t) =>
        (await WorkOrderAsync(id, t)).CostAdjustments ?? throw IncidentException.Missing();

    public Task<IncidentCommandResult> RequestCostAdjustmentAsync(Guid id, CostAdjustmentRequest input, Guid key, CancellationToken t) =>
        WorkMutationAsync(id, input.Version, key, "cost-adjustment", input, Permissions.WorkOrders.Execute, true, async (report, order) =>
        {
            if (order.Status != WorkOrderStatus.InProgress || !order.ExecutionAuthorized || order.FastRepairPolicyVersion is not null)
                throw IncidentException.Conflict("invalid_work_order_transition");
            if (order.HasPendingCostAdjustment) throw IncidentException.Conflict("cost_adjustment_pending");
            Money(input.RequestedCost, true);
            if (input.RequestedCost <= order.EffectiveCostLimit) throw IncidentException.Invalid("invalid_cost_adjustment");
            var reason = Text(input.Reason, 1, 2000);
            var evidence = await SelectEvidenceAsync(report, order, IncidentEvidenceKind.Completion, input.EvidenceIds ?? [], t);
            var adjustment = new WorkOrderCostAdjustment(Guid.NewGuid(), order.EffectiveCostLimit, input.RequestedCost,
                reason, Actor, Now, "Pending", order.ProposalVersion, order.AssignmentMode);
            order.CostAdjustments.Add(adjustment);
            var activity = Activity(report, order, "cost_adjustment_requested", reason, false, adjustment);
            Link(evidence, activity.Id);
            await NotifyAsync(report, activity, await repository.RecipientsAsync(report.LocationId, Today, false, t), t);
            return new(report.IncidentId, id, adjustment.Id);
        }, t);

    public Task<IncidentCommandResult> DecideCostAdjustmentAsync(Guid id, Guid requestId, CostAdjustmentDecision input, Guid key, CancellationToken t) =>
        WorkMutationAsync(id, input.Version, key, "cost-adjustment-decision", new { requestId, input }, Permissions.WorkOrders.ApprovePlan, false, async (report, order) =>
        {
            if (order.Status != WorkOrderStatus.InProgress || !order.ExecutionAuthorized || order.FastRepairPolicyVersion is not null)
                throw IncidentException.Conflict("invalid_work_order_transition");
            if (input.Approve is null) throw IncidentException.Invalid("approval_decision_required");
            var index = order.CostAdjustments.FindIndex(x => x.Id == requestId && x.Status == "Pending");
            if (index < 0) throw IncidentException.Conflict("cost_adjustment_not_pending");
            var previous = order.CostAdjustments[index];
            if (previous.ProposalVersion != order.ProposalVersion || previous.AssignmentMode != order.AssignmentMode || previous.PreviousCost != order.EffectiveCostLimit)
                throw IncidentException.Conflict("cost_adjustment_not_pending");
            var reason = input.Approve.Value && string.IsNullOrWhiteSpace(input.Reason) ? null : Text(input.Reason, 1, 2000);
            var decision = previous with { Status = input.Approve.Value ? "Approved" : "Rejected", DecidedById = Actor, DecidedAt = Now, DecisionReason = reason };
            order.CostAdjustments[index] = decision;
            var activity = Activity(report, order, input.Approve.Value ? "cost_adjustment_approved" : "cost_adjustment_rejected", reason ?? "", false, decision);
            await NotifyAsync(report, activity, [order.AssignedStaffId], t);
            return new(report.IncidentId, id, requestId);
        }, t);

    public Task<IncidentCommandResult> SubmitCompletionAsync(Guid id, WorkOrderCompletionSubmission input, Guid key, CancellationToken t) =>
        WorkMutationAsync(id, input.Version, key, "submit-completion", input, Permissions.WorkOrders.Execute, true, async (report, order) =>
        {
            Money(input.ActualCost, true);
            var result = Text(input.Result);
            if (order.AssetProposalPending) throw IncidentException.Conflict("asset_proposal_pending");
            ValidateCompletionCost(order, input.ActualCost!.Value, input.CostVarianceReason);
            AssetStatus? assetStatus = order.AssetId is null ? null : ValidateAssetOutcome(input.AssetStatus);
            // Status is the required outcome. Preserve explicit descriptions from older clients,
            // otherwise derive the persisted condition without requiring duplicate input.
            var assetCondition = assetStatus is null ? null : string.IsNullOrWhiteSpace(input.AssetCondition)
                ? assetStatus.Value switch
                {
                    AssetStatus.Active => "Hoạt động",
                    AssetStatus.NeedsRepair => "Cần sửa",
                    AssetStatus.Retired => "Ngừng sử dụng",
                    _ => throw IncidentException.Invalid("invalid_asset_outcome")
                }
                : Text(input.AssetCondition, 1, 1000);
            var evidence = await SelectEvidenceAsync(report, order, IncidentEvidenceKind.Completion, input.EvidenceIds, t);
            if (evidence.Count == 0) throw IncidentException.Conflict("completion_evidence_required");

            order.Result = result;
            order.ActualCost = input.ActualCost.Value;
            order.CostVarianceReason = input.CostVarianceReason is null ? null : Text(input.CostVarianceReason, 1, 2000);
            order.AssetConditionAfter = assetCondition;
            order.AssetStatusAfter = assetStatus;
            order.CompletionSubmittedAt = Now;
            var activity = Activity(report, order, "submit", result, false, new
            {
                order.ActualCost,
                order.CostVarianceReason,
                order.AssetConditionAfter,
                order.AssetStatusAfter,
                order.CompletionSubmittedAt,
                input.EvidenceIds
            });
            Transition(() => order.Submit(activity.Id));
            Link(evidence, activity.Id);
            await NotifyAsync(report, activity, await repository.RecipientsAsync(report.LocationId, Today, false, t), t);
            return new(report.IncidentId, id);
        }, t);

    public Task<IncidentCommandResult> ReworkAsync(Guid id, WorkOrderRework input, Guid key, CancellationToken t)
    {
        // Older clients can request a redo under the existing authorization, but cannot change its terms.
        if (input.Reason is null && input.Description is null && input.ExpectedOutcome is null &&
            input.TargetCompletionAt == default && input.MaxCost is null)
            return ActAsync(id, "rework", new WorkOrderAction(input.Version, input.Note, input.EvidenceIds), key, t);
        return WorkMutationAsync(id, input.Version, key, "rework", input, Permissions.WorkOrders.Verify, false, async (report, order) =>
        {
            if (input.Note is not null || input.EvidenceIds is { Length: > 0 }) throw IncidentException.Invalid("invalid_rework_request");
            var reason = Text(input.Reason, 1, 2000);
            if (input.TargetCompletionAt <= Now) throw IncidentException.Invalid("invalid_target_completion");
            Money(input.MaxCost, true);
            var description = Text(input.Description);
            var expectedOutcome = Text(input.ExpectedOutcome, 1, 4000);
            if (!order.DirectExecution && order.FastRepairPolicyVersion is null && !order.PlanApproved)
                throw IncidentException.Conflict("invalid_work_order_transition");
            var staff = await repository.ResponsibleStaffAsync(report.LocationId, Today, t) ?? throw IncidentException.Conflict("staff_unavailable");
            var before = new
            {
                order.Description,
                order.ExpectedOutcome,
                order.TargetCompletionAt,
                order.AssignedStaffId,
                order.AssignmentMode,
                order.DirectCostLimit,
                order.EstimatedCost,
                order.EffectiveCostLimit,
                order.ProposalVersion,
                order.ApprovedProposalVersion,
                order.ApprovedById,
                order.ApprovedAt,
                order.FastRepairPolicyVersion,
                order.FastRepairCategory,
                order.Result,
                order.CompletionActivityId,
                order.ActualCost,
                order.CostVarianceReason,
                order.AssetConditionAfter,
                order.AssetStatusAfter,
                order.CompletionSubmittedAt
            };
            Transition(order.Rework);
            order.Description = description;
            order.ExpectedOutcome = expectedOutcome;
            order.TargetCompletionAt = input.TargetCompletionAt.ToUniversalTime();
            order.AssignedStaffId = staff;
            // The Owner explicitly authorizes the renewed maximum; old terms remain in the event snapshot.
            // Prior supplementary approvals must not override an explicitly renewed cap.
            if (order.CostAdjustments.Any(x => x.Status == "Approved" && x.ProposalVersion == order.ProposalVersion && x.AssignmentMode == order.AssignmentMode))
            {
                order.ProposalVersion++;
                if (order.PlanApproved || order.ApprovedAt is not null)
                    order.ApprovedProposalVersion = order.ProposalVersion;
            }
            if (order.DirectExecution || order.FastRepairPolicyVersion is not null)
            {
                order.AssignmentMode = "DirectExecution";
                order.DirectCostLimit = input.MaxCost;
                order.FastRepairPolicyVersion = null; order.FastRepairCategory = null; order.FastRepairAuthorizedAt = null;
                order.ApprovedProposalVersion = null; order.ApprovedById = null; order.ApprovedAt = null;
            }
            else
            {
                order.EstimatedCost = input.MaxCost;
                order.ApprovedById = Actor; order.ApprovedAt = Now;
            }
            order.Result = null; order.ActualCost = null; order.VerifiedById = null; order.VerifiedAt = null;
            var activity = Activity(report, order, "rework", reason, false, new
            {
                Before = before,
                order.Description,
                order.ExpectedOutcome,
                order.TargetCompletionAt,
                order.AssignedStaffId,
                order.AssignmentMode,
                MaxCost = input.MaxCost,
                order.Status
            });
            await NotifyAsync(report, activity, [order.AssignedStaffId], t);
            return new(report.IncidentId, id);
        }, t);
    }

    public Task<IncidentCommandResult> VerifyAsync(Guid id, WorkOrderVerification input, Guid key, CancellationToken t) =>
        WorkMutationAsync(id, input.Version, key, "verify", input, Permissions.WorkOrders.Verify, false, async (report, order) =>
        {
            if (order.ActualCost is not { } actualCost || order.CompletionSubmittedAt is null || order.CompletionActivityId is null)
                throw IncidentException.Conflict("completion_submission_required");
            Money(actualCost, true);
            if (order.AssetProposalPending) throw IncidentException.Conflict("asset_proposal_pending");
            ValidateCompletionCost(order, actualCost, order.CostVarianceReason, verifyingExistingSubmission: true);
            if (order.AssetId is not null && (order.AssetStatusAfter is null || string.IsNullOrWhiteSpace(order.AssetConditionAfter)))
                throw IncidentException.Conflict("asset_outcome_required");
            var evidence = (await repository.WorkEvidenceAsync(id, t)).Where(e => e.Kind == IncidentEvidenceKind.Completion &&
                e.ActivityId != null && e.ActivityId == order.CompletionActivityId).ToArray();
            if (evidence.Length == 0) throw IncidentException.Conflict("completion_evidence_required");
            foreach (var image in evidence) await files.EnsureExistsAsync(image.ObjectKey, t);
            Transition(() => order.Verify(Actor, Now));
            var result = Text(order.Result);
            var activity = Activity(report, order, "verified", result, false, new
            {
                order.ActualCost,
                order.CostVarianceReason,
                order.AssetConditionAfter,
                order.AssetStatusAfter,
                order.CompletionActivityId
            });
            await CompleteAssetAsync(report, order, activity, order.AssetConditionAfter, order.AssetStatusAfter ?? AssetStatus.Active, actualCost, t);
            Expense(report, order, null, "WorkOrder", id, actualCost);
            await TryResolveAsync(report, activity, t);
            if (order.AssetStatusAfter == AssetStatus.Retired && order.AssetId is { } retired && report.Report?.Status == IncidentStatus.Resolved)
                await WithdrawResolvedAssetAsync(report, retired, t);
            await NotifyAsync(report, activity, [order.AssignedStaffId], t); return new(report.IncidentId, id);
        }, t);

    public Task<IncidentCommandResult> CancelWorkOrderAsync(Guid id, IncidentDecision input, Guid key, CancellationToken t) =>
        WorkMutationAsync(id, input.Version, key, "cancel-work-order", input, Permissions.Incidents.Manage, false, async (report, order) =>
        {
            var reason = Text(input.Reason, 1, 2000); Transition(order.Cancel);
            var activity = Activity(report, order, "work_order_cancelled", reason, false, new { input.AssetStatus, input.AssetCondition });
            if (order.AssetId is not null)
            {
                if (input.AssetStatus is null) throw IncidentException.Invalid("asset_outcome_required");
                await CompleteAssetAsync(report, order, activity, input.AssetCondition, input.AssetStatus.Value, 0, t);
            }
            await TryResolveAsync(report, activity, t);
            await NotifyAsync(report, activity, [order.AssignedStaffId], t); return new(report.IncidentId, id);
        }, t);

    public Task<IncidentCommandResult> RevokeWorkOrderAsync(Guid id, WorkOrderRevoke input, Guid key, CancellationToken t) =>
        WorkMutationAsync(id, input.Version, key, "revoke-work-order", input, Permissions.Incidents.Manage, false, async (report, order) =>
        {
            var reason = Text(input.Reason, 1, 2000);
            if (report.Report is null) throw IncidentException.Conflict("incident_work_order_required");
            Transition(order.Revoke);
            if (order.AssetId is { } assetId)
            {
                var asset = await repository.AssetAsync(assetId, t) ?? throw IncidentException.Missing();
                if (asset.Status != AssetStatus.Retired)
                {
                    asset.Status = await repository.OtherAssetExecutionAsync(assetId, id, t) ? AssetStatus.UnderRepair : AssetStatus.NeedsRepair;
                    asset.Version++;
                }
            }
            var activity = Activity(report, order, "work_order_revoked", reason, false, new { order.AssignedStaffId, order.ClosureKind });
            // Revocation returns responsibility to Owner; it does not verify or resolve the incident.
            await NotifyAsync(report, activity, [order.AssignedStaffId], t);
            return new(report.IncidentId, id);
        }, t);

    public Task<IncidentCommandResult> DirectAsync(Guid id, DirectCompletion input, Guid key, CancellationToken t) =>
        MutateAsync(id, input.Version, key, "direct-completion", input, Permissions.Incidents.Manage, async report =>
        {
            if (report.Severity == IncidentSeverity.Emergency && report.EmergencyResponseStatus is not null)
                throw IncidentException.Conflict("emergency_requires_response_decision");
            var orders = await repository.WorkOrdersAsync(id, t);
            if (orders.Any(w => w.IsOpen)) throw IncidentException.Conflict("existing_work_requires_verification");
            await NoPendingCostsAsync(report, t); Money(input.ActualCost, true);
            var evidence = await SelectEvidenceAsync(report, null, IncidentEvidenceKind.Direct, input.EvidenceIds, t);
            if (evidence.Count == 0) throw IncidentException.Conflict("completion_evidence_required");
            var result = Text(input.Result);
            var activity = Activity(report, null, "direct_completed", "", true, new { input.ActualCost, input.AssetStatus, Result = result, input.EvidenceIds }); Link(evidence, activity.Id);
            await CompleteAssetAsync(report, null, activity, input.AssetCondition, input.AssetStatus, input.ActualCost!.Value, t);
            Expense(report, null, null, "Direct", activity.Id, input.ActualCost.Value);
            report.Status = IncidentStatus.Resolved; report.OwnerDecisionAt ??= Now; report.ResolvedAt = Now; report.ResolutionNote = result;
            if (input.AssetStatus == AssetStatus.Retired && report.AssetId is { } retired)
                await WithdrawResolvedAssetAsync(report, retired, t);
            await NotifyAsync(report, activity, [report.ReporterId], t); return new(id);
        }, t);

    // Only advertise a recovery command for a verified retirement from the exact room and asset.
    public async Task<RoomInventoryWithdrawal?> FindRoomWithdrawalAsync(Guid location, Guid room, Guid assetId, CancellationToken t)
    {
        await PermitAsync(Permissions.Incidents.Manage, t);
        var scope = await ScopeAsync(t);
        if (!scope.Owner) throw new IncidentException(403, "incident_permission_denied");
        var history = await repository.MaintenanceAsync(scope, new IncidentQuery
            { LocationId = location, RoomId = room, AssetId = assetId, PageSize = 1 }, t);
        var retirement = history.Items.SingleOrDefault(h => h.StatusAfter == nameof(AssetStatus.Retired) &&
            h.RoomId == room && h.AssetId == assetId && h.IncidentId.HasValue);
        if (retirement?.IncidentId is not { } incidentId) return null;
        var report = await repository.IncidentAsync(incidentId, t);
        if (report is null || report.Status != IncidentStatus.Resolved || report.LocationId != location ||
            report.RoomId != room || report.AssetId != assetId) return null;
        return new(report.Id, report.Version);
    }

    // Recovery is explicit and restricted to a historical, verified Owner retirement.
    public async Task<IncidentCommandResult> ReconcileWithdrawalAsync(Guid id, WorkOrderAction input, Guid key, CancellationToken t)
    {
        await PermitAsync(Permissions.Incidents.Manage, t);
        var initial = await repository.IncidentAsync(id, t) ?? throw IncidentException.Missing();
        if (!(await AccessAsync(initial, t)).Owner) throw new IncidentException(403, "incident_permission_denied");
        return await CommandAsync(initial.LocationId, initial.RoomId, key, "reconcile-withdrawal:" + id, input, async () =>
        {
            await PermitAsync(Permissions.Incidents.Manage, t);
            if (!(await AccessAsync(await repository.IncidentAsync(id, t) ?? throw IncidentException.Missing(), t)).Owner)
                throw new IncidentException(403, "incident_permission_denied");
        }, async () =>
        {
            var report = await repository.IncidentAsync(id, t) ?? throw IncidentException.Missing();
            Version(input.Version, report.Version);
            if (report.Status != IncidentStatus.Resolved || report.AssetId is not { } assetId)
                throw IncidentException.Conflict("asset_withdrawal_not_verified");
            var asset = await repository.AssetAsync(assetId, t) ?? throw IncidentException.Missing();
            var history = await repository.MaintenanceAsync(await ScopeAsync(t), new IncidentQuery
                { IncidentId = id, AssetId = assetId, LocationId = report.LocationId, PageSize = 1 }, t);
            if (asset.Status != AssetStatus.Retired || asset.LocationId != report.LocationId || asset.RoomId != report.RoomId ||
                !history.Items.Any(h => h.RoomId == report.RoomId && h.StatusAfter == nameof(AssetStatus.Retired)))
                throw IncidentException.Conflict("asset_withdrawal_not_verified");
            await WithdrawResolvedAssetAsync(report, assetId, t);
            return new(id);
        }, t);
    }

    private async Task WithdrawResolvedAssetAsync(MaintenanceContext report, Guid assetId, CancellationToken t)
    {
        if (inventoryReview is null || assetInventory is null) return;
        // Native incident/asset writes must be visible to inventory queries, but remain inside the same transaction.
        await repository.FlushAsync(t);
        await inventoryReview.WithdrawRetiredAssetAsync(report.LocationId, report.RoomId, assetId, assetInventory, t);
    }

    private async Task NoPendingCostsAsync(IncidentReport report, CancellationToken t)
    {
        if ((await repository.EmergencyActionsAsync(report.Id, t)).Any(e => e.RequestedCost.HasValue && e.CostApproved is null))
            throw IncidentException.Conflict("emergency_cost_decision_required");
    }
    private async Task TryResolveAsync(MaintenanceContext context, IncidentActivity cause, CancellationToken t)
    {
        if (context.Report is not { } report) return;
        // Queries include current tracked changes; concurrent writes share the Location transaction lock.
        var orders = await repository.WorkOrdersAsync(report.Id, t);
        if (report.Severity == IncidentSeverity.Emergency && report.EmergencyResponseStatus is not null &&
            (report.EmergencyResponseStatus != "Contained" || report.EmergencyResponseDecision != "ConfirmAndRepair")) return;
        if (!IncidentReport.CanResolveWorkOrders(orders) ||
            (await repository.EmergencyActionsAsync(report.Id, t)).Any(e => e.RequestedCost.HasValue && e.CostApproved is null)) return;
        report.Status = IncidentStatus.Resolved; report.ResolvedAt = Now; report.ResolutionNote = "Công việc đã được Owner xác minh hoàn tất.";
        var activity = Activity(report, null, "resolved", report.ResolutionNote, true, new { CauseActivityId = cause.Id });
        await NotifyAsync(report, activity, [report.ReporterId], t);
    }
    private async Task CompleteAssetAsync(MaintenanceContext report, MaintenanceWorkOrder? order, IncidentActivity activity,
        string? condition, AssetStatus outcome, decimal actualCost, CancellationToken t)
    {
        if (outcome is not (AssetStatus.Active or AssetStatus.NeedsRepair or AssetStatus.Retired)) throw IncidentException.Invalid("invalid_asset_outcome");
        var assetId = order?.AssetId ?? report.AssetId;
        Asset? asset = null; string? beforeCondition = null; string? beforeStatus = null;
        if (assetId is { } id)
        {
            asset = await repository.AssetAsync(id, t) ?? throw IncidentException.Missing();
            beforeCondition = asset.Condition; beforeStatus = asset.Status.ToString(); var after = Text(condition, 1, 1000);
            var otherWork = await repository.OtherAssetWorkAsync(id, order?.Id, t);
            if (outcome == AssetStatus.Retired && otherWork) throw IncidentException.Conflict("asset_has_open_work");
            if (asset.Status == AssetStatus.Retired && outcome != AssetStatus.Retired) throw IncidentException.Conflict("asset_retired");
            asset.Condition = after;
            asset.Status = outcome == AssetStatus.Retired ? outcome :
                await repository.OtherAssetExecutionAsync(id, order?.Id, t) ? AssetStatus.UnderRepair :
                otherWork ? AssetStatus.NeedsRepair : outcome;
            asset.Version++;
        }
        repository.Add(new MaintenanceHistory
        {
            IncidentId = report.IncidentId,
            WorkOrderId = order?.Id,
            ActivityId = activity.Id,
            LocationId = report.LocationId,
            RoomId = report.RoomId,
            AssetId = assetId,
            ConditionBefore = beforeCondition,
            ConditionAfter = asset?.Condition,
            StatusBefore = beforeStatus,
            StatusAfter = asset?.Status.ToString(),
            ActualCost = actualCost,
            VerifiedById = Actor,
            VerifiedAt = Now
        });
    }
    private void Expense(MaintenanceContext report, MaintenanceWorkOrder? order, Guid? emergency, string sourceType, Guid source, decimal amount)
    {
        if (amount == 0) return;
        repository.Add(new MaintenanceExpense
        {
            IncidentId = report.IncidentId,
            LocationId = report.LocationId,
            RoomId = report.RoomId,
            AssetId = order?.AssetId ?? report.AssetId,
            WorkOrderId = order?.Id,
            EmergencyActionId = emergency,
            SourceType = sourceType,
            SourceId = source,
            Amount = amount,
            ExpenseDate = Today,
            ConfirmedById = Actor,
            ConfirmedAt = Now
        });
    }
    private IncidentActivity Activity(MaintenanceContext report, MaintenanceWorkOrder? work, string action, string note, bool tenantVisible, object data)
    {
        var activity = new IncidentActivity
        {
            IncidentId = report.IncidentId,
            WorkOrderId = work?.Id,
            ActorId = Actor,
            Action = action,
            Note = note,
            TenantVisible = tenantVisible,
            DataJson = JsonSerializer.Serialize(data),
            OccurredAt = Now
        };
        repository.Add(activity);
        if (action is not ("progress" or "blocker" or "emergency_action" or "evidence_uploaded"))
            repository.Audit(Actor, "Incident_" + action, activity.Id, Now);
        return activity;
    }
    private async Task NotifyAsync(MaintenanceContext report, IncidentActivity activity, IReadOnlyList<Guid> recipients, CancellationToken t)
    {
        var notifications = recipients.Distinct().Select(recipient => new IncidentNotification
        {
            IncidentId = report.IncidentId,
            WorkOrderId = activity.WorkOrderId,
            LocationId = report.LocationId,
            ActivityId = activity.Id,
            RecipientId = recipient,
            Event = activity.Action,
            HighPriority = report.Severity == IncidentSeverity.Emergency
        }).ToArray();
        foreach (var notification in notifications)
        {
            repository.Add(notification);
            var role = await repository.ActiveRoleAsync(notification.RecipientId, Roles.Owner, t) ? Roles.Owner :
                await repository.ActiveRoleAsync(notification.RecipientId, Roles.Staff, t) ? Roles.Staff : Roles.Tenant;
            repository.Add(new BHome.Domain.Notifications.UserNotification
            {
                RecipientUserId = notification.RecipientId,
                AudienceRole = role,
                LocationId = report.LocationId,
                Category = "Incident",
                EventKey = "incident:" + notification.Id,
                EventType = notification.EventType,
                Priority = notification.HighPriority ? "P0" : "P1",
                Channels = BHome.Application.Notifications.NotificationEmailPolicy.Channels(notification.EventType, role, ["IN_APP", "PUSH"]),
                Title = notification.HighPriority ? "Sự cố khẩn cấp có cập nhật" : "Sự cố và bảo trì có cập nhật",
                Summary = notification.HighPriority ? "Ưu tiên an toàn và liên hệ cơ quan khẩn cấp phù hợp nếu có nguy hiểm tính mạng. Mở hồ sơ để ghi nhận ứng phó." : "Mở hồ sơ để xem nội dung và thao tác trong phạm vi được phân công.",
                RelatedObjectType = report.IncidentId.HasValue && !activity.Action.StartsWith("cost_adjustment_", StringComparison.Ordinal) ? "Incident" : "WorkOrder",
                RelatedObjectId = (activity.Action.StartsWith("cost_adjustment_", StringComparison.Ordinal) ? activity.WorkOrderId : report.IncidentId ?? activity.WorkOrderId) ?? throw IncidentException.Missing(),
                CreatedAt = Now
            });
        }
        await repository.FlushAsync(t);
        foreach (var notification in notifications)
            await jobs.EnqueueAsync(new("incident.notification", notification.Id.ToString("N"), JsonSerializer.Serialize(new { NotificationId = notification.Id })), t);
    }

    private async Task<IReadOnlyList<IncidentEvidence>> SelectEvidenceAsync(MaintenanceContext report, MaintenanceWorkOrder? order,
        IncidentEvidenceKind kind, Guid[]? ids, CancellationToken t)
    {
        if (ids is null || ids.Length > MaximumImages || ids.Distinct().Count() != ids.Length) throw IncidentException.Invalid("invalid_incident_evidence");
        var available = order is not null ? await repository.WorkEvidenceAsync(order.Id, t) :
            await repository.EvidenceAsync(report.IncidentId ?? throw IncidentException.Missing(), t);
        var rows = available.Where(e => ids.Contains(e.Id)).ToArray();
        if (rows.Length != ids.Length || rows.Any(e => e.WorkOrderId != order?.Id || e.Kind != kind || e.UploadedById != Actor || e.ActivityId is not null))
            throw IncidentException.Invalid("invalid_incident_evidence");
        foreach (var row in rows) await files.EnsureExistsAsync(row.ObjectKey, t);
        return rows;
    }
    private static void Link(IEnumerable<IncidentEvidence> rows, Guid activity)
    { foreach (var row in rows) row.ActivityId = activity; }
    private IncidentEvidence NewEvidence(MaintenanceContext report, Guid? work, IncidentEvidenceKind kind, Guid? activity,
        byte[] bytes, string type, string hash)
    {
        return new IncidentEvidence
        {
            IncidentId = report.IncidentId,
            WorkOrderId = work,
            Kind = kind,
            ActivityId = activity,
            UploadedById = Actor,
            Length = bytes.Length,
            ContentType = type,
            Sha256 = hash,
            ObjectKey = BHome.Application.Storage.PrivateImageKeys.Evidence(report.LocationId, report.RoomId,
                "incidents", report.IncidentId ?? work ?? throw IncidentException.Missing(), Guid.NewGuid())
        };
    }
    private async Task<IncidentEvidence> StoreAsync(MaintenanceContext report, Guid? work, IncidentEvidenceKind kind, Guid? activity,
        byte[] bytes, string type, string hash, CancellationToken t)
    {
        var evidence = NewEvidence(report, work, kind, activity, bytes, type, hash);
        await files.PutAsync(report.LocationId, evidence.ObjectKey, bytes, type, t); repository.Add(evidence); return evidence;
    }
    public async Task<IncidentCommandResult> UploadAsync(Guid id, Guid? workOrderId, IncidentEvidenceKind kind, Guid key, Stream stream, CancellationToken t)
    {
        Key(key); await PermitAsync(Permissions.Incidents.View, t);
        if (!Enum.IsDefined(kind)) throw IncidentException.Invalid("invalid_evidence_kind");
        var initial = await repository.IncidentAsync(id, t) ?? throw IncidentException.Missing(); await AccessAsync(initial, t);
        var bytes = new byte[MaximumImageBytes + 1];
        try
        {
            var length = 0;
            while (length < bytes.Length) { var read = await stream.ReadAsync(bytes.AsMemory(length), t); if (read == 0) break; length += read; }
            if (length > MaximumImageBytes) throw new IncidentException(413, "incident_image_too_large");
            var content = bytes.AsSpan(0, length).ToArray();
            try
            {
                var type = files.Validate(content); var hash = Convert.ToHexString(SHA256.HashData(content));
                async Task Authorize()
                {
                    var report = await repository.IncidentAsync(id, t) ?? throw IncidentException.Missing(); var scope = await AccessAsync(report, t);
                    if (kind == IncidentEvidenceKind.Report)
                    {
                        if (report.ReporterId != Actor) throw IncidentException.Missing();
                        if (!await repository.ActiveLocationAsync(report.LocationId, t)) throw IncidentException.Missing();
                        if (report.ReporterRole == Roles.Tenant)
                        {
                            if (!scope.Tenant || !await repository.ActiveRoleAsync(Actor, Roles.Tenant, t) ||
                                (await repository.TenancyAsync(Actor, report.LocationId, report.RoomId, Today, t))?.ContractId != report.ContractId)
                                throw IncidentException.Missing();
                        }
                        else if (!scope.Staff || !await repository.StaffAssignedAsync(Actor, report.LocationId, Today, t)) throw IncidentException.Missing();
                    }
                    else if (kind == IncidentEvidenceKind.Direct)
                    { await PermitAsync(Permissions.Incidents.Manage, t); }
                    else if (kind == IncidentEvidenceKind.EmergencyAction)
                    {
                        if (!scope.Owner && !(scope.Staff && await repository.StaffAssignedAsync(Actor, report.LocationId, Today, t)))
                            throw new IncidentException(403, "incident_permission_denied");
                        if (!scope.Owner && (report.EmergencyResponseStatus is "PendingOwnerConfirmation" or "Contained"))
                            throw IncidentException.Conflict("emergency_response_already_submitted");
                    }
                    else if (kind == IncidentEvidenceKind.EmergencyResponse)
                    {
                        if (!scope.Staff || scope.Owner || !await repository.StaffAssignedAsync(Actor, report.LocationId, Today, t))
                            throw new IncidentException(403, "incident_permission_denied");
                        if (report.Severity != IncidentSeverity.Emergency) throw IncidentException.Conflict("emergency_required");
                        if (report.AcknowledgedAt is null) throw IncidentException.Conflict("acknowledgement_required");
                        if (report.EmergencyResponseStatus is not ("Responding" or "ReworkRequired"))
                            throw IncidentException.Conflict("emergency_response_not_editable");
                    }
                    else
                    {
                        var work = await repository.WorkOrderAsync(workOrderId ?? Guid.Empty, t) ?? throw IncidentException.Missing();
                        if (work.IncidentId != id) throw IncidentException.Missing(); await RequireExecutionAsync(report, work, t);
                    }
                }
                await Authorize();
                var lockRoom = initial.RoomId ?? (initial.ContractId is { } contract ? await repository.ContractRoomAsync(contract, t) : null);
                return await CommandAsync(initial.LocationId, lockRoom, key, "upload:" + id,
                    new { workOrderId, kind, Hash = hash }, Authorize, async () =>
                {
                    var report = await repository.IncidentAsync(id, t) ?? throw IncidentException.Missing(); Open(report);
                    if ((kind is IncidentEvidenceKind.Report or IncidentEvidenceKind.Direct or IncidentEvidenceKind.EmergencyAction or IncidentEvidenceKind.EmergencyResponse) && workOrderId is not null)
                        throw IncidentException.Invalid("invalid_evidence_scope");
                    if (kind == IncidentEvidenceKind.Report && (report.Status != IncidentStatus.Submitted || report.OwnerDecisionAt is not null))
                        throw IncidentException.Conflict("report_evidence_locked");
                    if (kind == IncidentEvidenceKind.EmergencyAction && report.Severity != IncidentSeverity.Emergency) throw IncidentException.Conflict("emergency_required");
                    if (kind == IncidentEvidenceKind.EmergencyAction && (report.EmergencyResponseStatus is "PendingOwnerConfirmation" or "Contained"))
                        throw IncidentException.Conflict("emergency_response_already_submitted");
                    if (kind == IncidentEvidenceKind.EmergencyResponse && (report.Severity != IncidentSeverity.Emergency ||
                        report.AcknowledgedAt is null || report.EmergencyResponseStatus is not ("Responding" or "ReworkRequired")))
                        throw IncidentException.Conflict("emergency_response_not_editable");
                    if (workOrderId is { } workId)
                    {
                        var order = await repository.WorkOrderAsync(workId, t) ?? throw IncidentException.Missing();
                        if (kind == IncidentEvidenceKind.Inspection && order.Status is not (WorkOrderStatus.Assigned or WorkOrderStatus.PendingApproval) ||
                            kind == IncidentEvidenceKind.Completion && order.Status != WorkOrderStatus.InProgress)
                            throw IncidentException.Conflict("evidence_not_allowed_in_state");
                    }
                    var evidence = await repository.EvidenceAsync(id, t);
                    var count = evidence.Count(e => e.Kind == kind && e.WorkOrderId == workOrderId &&
                        (kind == IncidentEvidenceKind.Report || e.ActivityId is null && e.UploadedById == Actor));
                    if (count >= MaximumImages) throw IncidentException.Conflict("incident_evidence_limit");
                    var row = await StoreAsync(report, workOrderId, kind, null, content, type, hash, t);
                    var activity = Activity(report, null, "evidence_uploaded", "", false, new { EvidenceId = row.Id });
                    if (kind == IncidentEvidenceKind.Report) row.ActivityId = activity.Id;
                    report.Version++; return new(id, workOrderId, row.Id);
                }, t);
            }
            finally { CryptographicOperations.ZeroMemory(content); }
        }
        finally { CryptographicOperations.ZeroMemory(bytes); }
    }
    public async Task<IReadOnlyList<IncidentEvidenceView>> EvidenceAsync(Guid id, CancellationToken t)
    {
        await PermitAsync(Permissions.Incidents.View, t);
        var scope = await AccessAsync(await repository.IncidentAsync(id, t) ?? throw IncidentException.Missing(), t);
        var rows = await repository.EvidenceAsync(id, t);
        return rows.Where(e => scope.Owner || scope.Staff || e.Kind == IncidentEvidenceKind.Report)
            .Select(e => new IncidentEvidenceView(e.Id, e.WorkOrderId, e.ActivityId, e.Kind.ToString(), e.ContentType, e.Length)).ToArray();
    }
    public async Task<string> CopyEvidenceAsync(Guid id, Guid imageId, Stream output, CancellationToken t)
    {
        var source = await EvidenceSourceAsync(id, imageId, t);
        await source.CopyAsync(output, t); return source.ContentType;
    }
    public async Task<BHome.Application.Storage.AuthorizedImageSource> EvidenceSourceAsync(Guid id, Guid imageId, CancellationToken t)
    {
        await PermitAsync(Permissions.Incidents.View, t);
        var scope = await AccessAsync(await repository.IncidentAsync(id, t) ?? throw IncidentException.Missing(), t);
        var evidence = (await repository.EvidenceAsync(id, t)).SingleOrDefault(e => e.Id == imageId &&
            (scope.Owner || scope.Staff || e.Kind == IncidentEvidenceKind.Report)) ?? throw IncidentException.Missing();
        return new(evidence.ObjectKey, evidence.ContentType, (output, token) => files.CopyAsync(evidence.ObjectKey, output, token));
    }
    public async Task<IncidentPage<IncidentNotificationView>> NotificationsAsync(int page, int size, CancellationToken t)
    { await PermitAsync(Permissions.Incidents.View, t); Page(page, size); return await repository.NotificationsAsync(await ScopeAsync(t), page, size, t); }
    public async Task MarkReadAsync(Guid id, CancellationToken t)
    {
        await PermitAsync(Permissions.Incidents.View, t);
        var row = await repository.NotificationAsync(id, Actor, t) ?? throw IncidentException.Missing();
        if (row.IncidentId is { } incident) await GetAsync(incident, t);
        else await WorkOrderAsync(row.WorkOrderId ?? throw IncidentException.Missing(), t);
        row.ReadAt ??= Now; await repository.FlushAsync(t);
    }
}

public static class IncidentProjection
{
    public static IncidentView Report(IncidentReport r, bool? available, bool tenant = false) => new(r.Id, "INC-" + r.Id.ToString("N"), r.LocationId,
        r.RoomId, r.CommonArea, r.AssetId, r.Description, r.Severity.ToString(), r.Status.ToString(),
        tenant ? null : r.Type, tenant ? null : r.Category, r.AcknowledgedAt,
        !tenant || r.Status == IncidentStatus.Resolved ? r.ResolutionNote : null, r.Version, r.CreatedAt, available,
        EmergencyResponseStatus: tenant ? null : r.EmergencyResponseStatus,
        EmergencyResponseResult: tenant ? null : r.EmergencyResponseResult,
        EmergencySafetyStatus: tenant ? null : r.EmergencySafetyStatus,
        EmergencyRemainingRisk: tenant ? null : r.EmergencyRemainingRisk,
        EmergencyRepairRequired: tenant ? null : r.EmergencyRepairRequired,
        EmergencyResponseSubmittedAt: tenant ? null : r.EmergencyResponseSubmittedAt,
        EmergencyResponseDecision: tenant ? null : r.EmergencyResponseDecision,
        EmergencyResponseDecisionNote: tenant ? null : r.EmergencyResponseDecisionNote,
        IncidentOccurredAt: r.IncidentOccurredAt);
    public static WorkOrderView Work(MaintenanceWorkOrder w, DateTimeOffset now, bool financial) => new(w.Id, w.IncidentId,
        w.LocationId, w.RoomId, w.AssetId, w.AssignedStaffId, w.ExpectedOutcome, w.TargetCompletionAt, w.IsOpen && w.TargetCompletionAt < now,
        w.Status.ToString(), w.InspectionResult, w.ProposedSolution, w.EstimatedMinutes, financial ? w.EstimatedCost : null,
        financial ? w.Vendor : null, w.ProposalVersion, w.PlanApproved, w.CanStart,
        w.ApprovedById, w.ApprovedAt, w.Result, financial ? w.ActualCost : null, w.VerifiedById, w.VerifiedAt, w.Version,
        w.Source, w.Description, w.CommonArea, w.UsesMaterials, w.FastRepairPolicyVersion, w.FastRepairCategory,
        w.AssetProposalPending, w.ProposedAssetId, w.ProposedAssetName, w.ProposedAssetCategory, w.ProposedAssetCondition,
        AssignmentMode: w.AssignmentMode, ClosureKind: w.ClosureKind ?? (w.Status == WorkOrderStatus.Cancelled ? "Cancelled" : null),
        DirectCostLimit: financial && w.DirectExecution ? w.DirectCostLimit ?? 0 : null,
        CostVarianceReason: financial ? w.CostVarianceReason : null,
        AssetConditionAfter: w.AssetConditionAfter,
        AssetStatusAfter: w.AssetStatusAfter?.ToString(),
        CompletionSubmittedAt: w.CompletionSubmittedAt,
        CompletionActivityId: w.CompletionActivityId,
        EstimatedCompletionAt: w.EstimatedCompletionAt,
        EffectiveCostLimit: financial && w.ExecutionAuthorized ? w.EffectiveCostLimit : null,
        CostAdjustments: financial ? w.CostAdjustments : null);
}
