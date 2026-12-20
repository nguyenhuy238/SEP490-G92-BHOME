using BHome.Domain.Common;
using BHome.Domain.PropertyManagement;
using System.ComponentModel.DataAnnotations.Schema;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace BHome.Domain.IncidentMaintenance;

public sealed class MaintenanceWorkOrder : AuditableEntity
{
    internal static MaintenanceWorkOrder Rehydrate(Guid id, DateTimeOffset createdAt, DateTimeOffset updatedAt) =>
        new() { Id = id, CreatedAt = createdAt, UpdatedAt = updatedAt };

    public Guid? IncidentId { get; set; }
    public string Source { get; set; } = "Incident";
    public string Description { get; set; } = "";
    public string? CommonArea { get; set; }
    public Guid LocationId { get; set; }
    public Guid? RoomId { get; set; }
    public Guid? AssetId { get; set; }
    public Guid AssignedStaffId { get; set; }
    public string ExpectedOutcome { get; set; } = "";
    public DateTimeOffset TargetCompletionAt { get; set; }
    public WorkOrderStatus Status { get; set; }
    public string AssignmentMode { get; set; } = "ProposalRequired";
    public decimal? DirectCostLimit { get; set; }
    public string? ClosureKind { get; set; }
    public string? InspectionResult { get; set; }
    public string? ProposedSolution { get; set; }
    public string? Vendor { get; set; }
    public int? EstimatedMinutes { get; set; }
    [NotMapped] public DateTimeOffset? EstimatedCompletionAt { get; set; }
    public decimal? EstimatedCost { get; set; }
    [NotMapped] public List<WorkOrderCostAdjustment> CostAdjustments { get; set; } = [];
    public decimal OriginalCostLimit => DirectExecution ? DirectCostLimit ?? 0 : EstimatedCost ?? 0;
    public decimal EffectiveCostLimit => CostAdjustments
        .Where(x => x.Status == "Approved" && x.ProposalVersion == ProposalVersion && x.AssignmentMode == AssignmentMode)
        .Select(x => x.RequestedCost).Append(OriginalCostLimit).Max();
    public bool HasPendingCostAdjustment => CostAdjustments.Any(x => x.Status == "Pending");
    public bool UsesMaterials { get; set; }
    public int? FastRepairPolicyVersion { get; set; }
    public string? FastRepairCategory { get; set; }
    public DateTimeOffset? FastRepairAuthorizedAt { get; set; }
    public Guid? ProposedAssetId { get; set; }
    public string? ProposedAssetName { get; set; }
    public string? ProposedAssetCategory { get; set; }
    public string? ProposedAssetCondition { get; set; }
    public bool AssetProposalPending { get; set; }
    public int ProposalVersion { get; set; }
    public int? ApprovedProposalVersion { get; set; }
    public Guid? ApprovedById { get; set; }
    public DateTimeOffset? ApprovedAt { get; set; }
    public string? Result { get; set; }
    public Guid? CompletionActivityId { get; set; }
    public decimal? ActualCost { get; set; }
    public string? CostVarianceReason { get; set; }
    public string? AssetConditionAfter { get; set; }
    public AssetStatus? AssetStatusAfter { get; set; }
    public DateTimeOffset? CompletionSubmittedAt { get; set; }
    public Guid? VerifiedById { get; set; }
    public DateTimeOffset? VerifiedAt { get; set; }
    public int Version { get; set; } = 1;
    public bool PlanApproved => ApprovedProposalVersion == ProposalVersion && ApprovedAt is not null;
    public bool DirectExecution => AssignmentMode == "DirectExecution";
    public bool ExecutionAuthorized => PlanApproved || DirectExecution && (DirectCostLimit ?? 0) >= 0 ||
        FastRepairPolicyVersion > 0 && FastRepairAuthorizedAt is not null && EstimatedCost == 0 && !UsesMaterials;
    public bool CanStart => Status == WorkOrderStatus.Assigned && DirectExecution && ExecutionAuthorized ||
        Status == WorkOrderStatus.PendingApproval && PlanApproved;
    public bool IsOpen => Status is not (WorkOrderStatus.Verified or WorkOrderStatus.Cancelled);

    public void Propose()
    {
        Require(Status == WorkOrderStatus.Assigned || Status == WorkOrderStatus.PendingApproval);
        AssignmentMode = "ProposalRequired";
        DirectCostLimit = null;
        ProposalVersion++; ApprovedProposalVersion = null; ApprovedById = null; ApprovedAt = null;
        Status = WorkOrderStatus.PendingApproval;
    }
    public void DecidePlan(bool approve, Guid actor, DateTimeOffset now)
    {
        Require(Status == WorkOrderStatus.PendingApproval && !PlanApproved);
        if (!approve) { Status = WorkOrderStatus.Assigned; return; }
        ApprovedProposalVersion = ProposalVersion; ApprovedById = actor; ApprovedAt = now;
    }
    public void Start()
    {
        Require(CanStart);
        Status = WorkOrderStatus.InProgress;
    }
    public void Submit(Guid activity)
    {
        Require(Status == WorkOrderStatus.InProgress && ExecutionAuthorized);
        CompletionActivityId = activity; Status = WorkOrderStatus.PendingVerification;
    }
    public void Verify(Guid actor, DateTimeOffset now)
    {
        Require(Status == WorkOrderStatus.PendingVerification && CompletionActivityId is not null);
        Status = WorkOrderStatus.Verified; VerifiedById = actor; VerifiedAt = now;
    }
    public void Rework()
    {
        Require(Status == WorkOrderStatus.PendingVerification);
        Status = WorkOrderStatus.InProgress;
        CompletionActivityId = null;
        Result = null;
        ActualCost = null;
        CostVarianceReason = null;
        AssetConditionAfter = null;
        AssetStatusAfter = null;
        CompletionSubmittedAt = null;
        VerifiedById = null;
        VerifiedAt = null;
    }
    public void Cancel()
    {
        Require(IsOpen); ClosePendingCostAdjustments(); Status = WorkOrderStatus.Cancelled; ClosureKind = "Cancelled";
    }
    public void Revoke()
    {
        Require(IsOpen); ClosePendingCostAdjustments(); Status = WorkOrderStatus.Cancelled; ClosureKind = "Revoked";
    }
    public void StartFastRepair(int policyVersion, string category, DateTimeOffset now)
    {
        Require(Status == WorkOrderStatus.Assigned && !DirectExecution && policyVersion > 0 && EstimatedCost == 0 && !UsesMaterials);
        FastRepairPolicyVersion = policyVersion; FastRepairCategory = category; FastRepairAuthorizedAt = now;
        Status = WorkOrderStatus.InProgress;
    }
    public void RequireNormalApproval()
    {
        Require(Status == WorkOrderStatus.InProgress && (FastRepairPolicyVersion is not null || DirectExecution));
        ClosePendingCostAdjustments();
        AssignmentMode = "ProposalRequired";
        DirectCostLimit = null;
        FastRepairPolicyVersion = null; FastRepairCategory = null; FastRepairAuthorizedAt = null;
        ApprovedAt = null; ApprovedById = null; ApprovedProposalVersion = null;
        Status = WorkOrderStatus.Assigned;
    }
    private void ClosePendingCostAdjustments()
    {
        for (var i = 0; i < CostAdjustments.Count; i++)
            if (CostAdjustments[i].Status == "Pending") CostAdjustments[i] = CostAdjustments[i] with { Status = "Cancelled" };
    }
    private static void Require(bool condition)
    { if (!condition) throw new InvalidOperationException("invalid_work_order_transition"); }
}

public sealed record WorkOrderCostAdjustment(Guid Id, decimal PreviousCost, decimal RequestedCost, string Reason,
    Guid RequestedById, DateTimeOffset RequestedAt, string Status, int ProposalVersion, string AssignmentMode,
    Guid? DecidedById = null, DateTimeOffset? DecidedAt = null, string? DecisionReason = null);

public sealed class FastRepairPolicy : AuditableEntity
{
    internal static FastRepairPolicy Rehydrate(Guid id, DateTimeOffset createdAt, DateTimeOffset updatedAt) =>
        new() { Id = id, CreatedAt = createdAt, UpdatedAt = updatedAt };

    public static readonly Guid GlobalId = Guid.Parse("ba000000-0000-0000-0000-000000000071");
    public FastRepairPolicy() { Id = GlobalId; }
    public int Version { get; set; } = 1;
    public string CategoriesJson { get; set; } = "[]";
    public Guid ApprovedById { get; set; }
    public DateTimeOffset ApprovedAt { get; set; }
}

// Immutable event payload retains proposal/decision/assignment snapshots; public notes are separate.
public sealed class IncidentActivity : AuditableEntity
{
    internal static IncidentActivity Rehydrate(Guid id, DateTimeOffset createdAt, DateTimeOffset updatedAt) =>
        new() { Id = id, CreatedAt = createdAt, UpdatedAt = updatedAt };

    public Guid? IncidentId { get; set; }
    public Guid? WorkOrderId { get; set; }
    public Guid ActorId { get; set; }
    public string Action { get; set; } = "";
    public string Note { get; set; } = "";
    public bool TenantVisible { get; set; }
    public string DataJson { get; set; } = "{}";
    public DateTimeOffset OccurredAt { get; set; }
}

public sealed class IncidentEvidence : AuditableEntity
{
    internal static IncidentEvidence Rehydrate(Guid id, DateTimeOffset createdAt, DateTimeOffset updatedAt) =>
        new() { Id = id, CreatedAt = createdAt, UpdatedAt = updatedAt };

    public Guid? IncidentId { get; set; }
    public Guid? WorkOrderId { get; set; }
    public Guid? ActivityId { get; set; }
    public Guid UploadedById { get; set; }
    public IncidentEvidenceKind Kind { get; set; }
    public string ObjectKey { get; set; } = "";
    public string ContentType { get; set; } = "";
    public string Sha256 { get; set; } = "";
    public long Length { get; set; }
}

public sealed class EmergencyAction : AuditableEntity
{
    internal static EmergencyAction Rehydrate(Guid id, DateTimeOffset createdAt, DateTimeOffset updatedAt) =>
        new() { Id = id, CreatedAt = createdAt, UpdatedAt = updatedAt };

    public Guid IncidentId { get; set; }
    public Guid ActivityId { get; set; }
    public Guid ActorId { get; set; }
    public decimal? RequestedCost { get; set; }
    public bool? CostApproved { get; set; }
    public Guid? CostDecidedById { get; set; }
    public DateTimeOffset? CostDecidedAt { get; set; }
}

// SourceId is a WorkOrder ID, direct-completion Activity ID or EmergencyAction ID, never an aggregate total.
public sealed class MaintenanceExpense : AuditableEntity
{
    internal static MaintenanceExpense Rehydrate(Guid id, DateTimeOffset createdAt, DateTimeOffset updatedAt) =>
        new() { Id = id, CreatedAt = createdAt, UpdatedAt = updatedAt };

    public Guid? IncidentId { get; set; }
    public Guid LocationId { get; set; }
    public Guid? RoomId { get; set; }
    public Guid? AssetId { get; set; }
    public Guid? WorkOrderId { get; set; }
    public Guid? EmergencyActionId { get; set; }
    public string Category { get; set; } = "Maintenance";
    public string SourceType { get; set; } = "";
    public Guid SourceId { get; set; }
    public decimal Amount { get; set; }
    public DateOnly ExpenseDate { get; set; }
    public Guid ConfirmedById { get; set; }
    public DateTimeOffset ConfirmedAt { get; set; }
}

public sealed class MaintenanceHistory : AuditableEntity
{
    internal static MaintenanceHistory Rehydrate(Guid id, DateTimeOffset createdAt, DateTimeOffset updatedAt) =>
        new() { Id = id, CreatedAt = createdAt, UpdatedAt = updatedAt };

    public Guid? IncidentId { get; set; }
    public Guid? WorkOrderId { get; set; }
    public Guid ActivityId { get; set; }
    public Guid LocationId { get; set; }
    public Guid? RoomId { get; set; }
    public Guid? AssetId { get; set; }
    public string? ConditionBefore { get; set; }
    public string? ConditionAfter { get; set; }
    public string? StatusBefore { get; set; }
    public string? StatusAfter { get; set; }
    public decimal ActualCost { get; set; }
    public Guid VerifiedById { get; set; }
    public DateTimeOffset VerifiedAt { get; set; }
}

public sealed class IncidentCommand : AuditableEntity
{
    internal static IncidentCommand Rehydrate(Guid id, DateTimeOffset createdAt, DateTimeOffset updatedAt) =>
        new() { Id = id, CreatedAt = createdAt, UpdatedAt = updatedAt };

    public Guid ActorId { get; set; }
    public Guid Key { get; set; }
    public Guid? IncidentId { get; set; }
    public string Fingerprint { get; set; } = "";
    public string ResponseJson { get; set; } = "";
}

public sealed class IncidentNotification : AuditableEntity
{
    internal static IncidentNotification Rehydrate(Guid id, DateTimeOffset createdAt, DateTimeOffset updatedAt) =>
        new() { Id = id, CreatedAt = createdAt, UpdatedAt = updatedAt };

    public string EventType => Event switch
    {
        "submitted" => HighPriority ? "INCIDENT_EMERGENCY_SUBMITTED" : "INCIDENT_NORMAL_SUBMITTED",
        "acknowledged" => "EMERGENCY_ACKNOWLEDGED",
        "assigned" or "reassigned" => "WORK_ORDER_ASSIGNED",
        "proposal_submitted" => "REPAIR_PROPOSAL_REQUIRES_APPROVAL",
        "submit" => "WORK_ORDER_VERIFICATION_REQUIRED",
        "rework" => "WORK_ORDER_REWORK_REQUESTED",
        "resolved" or "rejected" or "duplicate" => "INCIDENT_CLOSED",
        _ => "INCIDENT_UPDATED"
    };
    public Guid? IncidentId { get; set; }
    public Guid? WorkOrderId { get; set; }
    public Guid LocationId { get; set; }
    public Guid ActivityId { get; set; }
    public Guid RecipientId { get; set; }
    public string Event { get; set; } = "";
    public bool HighPriority { get; set; }
    public DateTimeOffset? ReadAt { get; set; }
    public string DeliveryState { get; set; } = "Pending";
    public string? DeliveryReference { get; set; }
    public string? DeliveryError { get; set; }
}

// No business FK: submission may roll back or never finish; cleanup still owns this object key.
public sealed class IncidentFileUpload : AuditableEntity
{
    internal static IncidentFileUpload Rehydrate(Guid id, DateTimeOffset createdAt, DateTimeOffset updatedAt) =>
        new() { Id = id, CreatedAt = createdAt, UpdatedAt = updatedAt };

    public Guid LocationId { get; set; }
    public string ObjectKey { get; set; } = "";
    public DateTimeOffset CleanupAfter { get; set; }
}
