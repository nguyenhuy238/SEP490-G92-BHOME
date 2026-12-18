using BHome.IntegrationTests.Compact24;
using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using BHome.Application.Common;
using BHome.Application.Finance;
using BHome.Application.IdentityAccess;
using BHome.Application.IncidentMaintenance;
using BHome.Application.Integrations;
using BHome.Application.Jobs;
using BHome.Application.Storage;
using BHome.Domain.IdentityAccess;
using BHome.Domain.IncidentMaintenance;
using BHome.Domain.Locations;
using BHome.Domain.PropertyManagement;
using BHome.Domain.TenantContracts;
using BHome.Infrastructure.Modules.IncidentMaintenance;
using BHome.Infrastructure.Persistence;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Npgsql;
using OpenCvSharp;
using ExpenseView = BHome.Application.IncidentMaintenance.ExpenseView;

namespace BHome.IntegrationTests.IncidentMaintenance;

[Trait("Category", "CompactPostgres")]
public sealed partial class IncidentApiTests(IncidentFixture fixture) : IClassFixture<IncidentFixture>
{
    private const string Base = "/api/v1/incidents";
    private const string Orders = "/api/v1/work-orders";
    private const string Password = "Synthetic-Incident-Password!123";
    private static DateOnly Today => DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeBySystemTimeZoneId(DateTimeOffset.UtcNow, "Asia/Ho_Chi_Minh").DateTime);
    private sealed record Actor(Guid Id, HttpClient Client);
    private sealed record Workspace(Actor Owner, Actor Staff, Actor Tenant, Guid Location, Guid Room, Guid Asset, Guid Contract);
    private async Task<Actor> User(string role)
    {
        var id = Guid.NewGuid(); var email = id.ToString("N") + "@example.invalid";
        await using (var scope = fixture.Factory.Services.CreateAsyncScope())
        {
            var manager = scope.ServiceProvider.GetRequiredService<UserManager<User>>();
            var user = new User { Id = id, Email = email, UserName = email, LockoutEnabled = true };
            user = await WorkflowTestUsers.CreateAsync(scope.ServiceProvider, user, role, Password);
            id = user.Id; email = user.Email!;
        }
        var client = fixture.Factory.CreateClient();
        var response = await client.PostAsJsonAsync("/api/v1/auth/login", new { email, password = Password });
        response.EnsureSuccessStatusCode(); var login = (await response.Content.ReadFromJsonAsync<LoginResult>())!;
        client.DefaultRequestHeaders.Authorization = new("Bearer", login.AccessToken); return new(id, client);
    }
    private async Task<Workspace> Setup(bool assigned = true, decimal requiredDeposit = 0)
    {
        var owner = await User(Roles.Owner); var staff = await User(Roles.Staff); var tenant = await User(Roles.Tenant);
        await using var scope = fixture.Factory.Services.CreateAsyncScope(); var db = scope.ServiceProvider.GetFixturePersistence();
        var location = new Location("Synthetic incident location") { Address = "Synthetic address" };
        var room = new Room { LocationId = location.Id, RoomNumber = "SYNTHETIC-01", Status = RoomStatus.Occupied };
        var resident = new Resident { RoomId = room.Id, OwnerUserId = owner.Id, DisplayLabel = "Synthetic representative" };
        var asset = new Asset { LocationId = location.Id, RoomId = room.Id, Name = "Synthetic pump", Category = "Synthetic", Condition = "Before" };
        var contract = new Contract
        {
            RoomId = room.Id,
            OwnerSignerId = owner.Id,
            TenantUserId = tenant.Id,
            RepresentativeResidentId = resident.Id,
            StartDate = Today.AddDays(-10),
            EndDate = Today.AddDays(100),
            RentAmount = 1000000,
            RequiredDeposit = requiredDeposit,
            Status = ContractStatus.Active,
            ActivatedByUserId = owner.Id,
            ActivatedAt = DateTimeOffset.UtcNow,
            Terms = "Synthetic terms",
            Residents = [new() { ResidentId = resident.Id, Role = ResidentType.Representative, ResidenceFrom = Today.AddDays(-10) }]
        };
        db.AddRange(location, room, resident, asset, contract);
        if (assigned) db.Add(new StaffLocationAssignment(location.Id, staff.Id, owner.Id, Today.AddDays(-20), Today.AddDays(20)));
        await db.SaveChangesAsync(); return new(owner, staff, tenant, location.Id, room.Id, asset.Id, contract.Id);
    }
    private static byte[] Image()
    { using var image = new Mat(12, 12, MatType.CV_8UC3, Scalar.White); Cv2.ImEncode(".png", image, out var bytes); return bytes; }
    private static async Task<T> Ok<T>(HttpResponseMessage response)
    {
        Assert.True(response.IsSuccessStatusCode, $"{response.StatusCode}: {await response.Content.ReadAsStringAsync()}");
        return (await response.Content.ReadFromJsonAsync<T>())!;
    }
    private static async Task<HttpResponseMessage> Send(Actor actor, string path, object input, Guid? key = null)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, path) { Content = JsonContent.Create(input) };
        request.Headers.Add("Idempotency-Key", (key ?? Guid.NewGuid()).ToString()); return await actor.Client.SendAsync(request);
    }
    private static async Task<HttpResponseMessage> SendJson(Actor actor, string path, string json, Guid key)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, path)
        { Content = new StringContent(json, Encoding.UTF8, "application/json") };
        request.Headers.Add("Idempotency-Key", key.ToString()); return await actor.Client.SendAsync(request);
    }
    private static async Task<HttpResponseMessage> Submit(Actor actor, Workspace w, bool emergency = false, Guid? key = null,
        byte[]? photo = null, Guid? room = null, Guid? asset = null, string description = "Synthetic incident description", bool omitAsset = false,
        byte[][]? additionalPhotos = null)
    {
        using var form = new MultipartFormDataContent();
        form.Add(new StringContent(w.Location.ToString()), "locationId"); form.Add(new StringContent((room ?? w.Room).ToString()), "roomId");
        if (!omitAsset) form.Add(new StringContent((asset ?? w.Asset).ToString()), "assetId");
        form.Add(new StringContent(description), "description");
        form.Add(new StringContent(emergency ? "Emergency" : "Normal"), "severity");
        if (photo is not null)
        { var content = new ByteArrayContent(photo); content.Headers.ContentType = new("image/png"); form.Add(content, "images", "synthetic.png"); }
        foreach (var bytes in additionalPhotos ?? [])
        {
            var content = new ByteArrayContent(bytes);
            content.Headers.ContentType = new("image/png");
            form.Add(content, "images", "synthetic-additional.png");
        }
        using var request = new HttpRequestMessage(HttpMethod.Post, Base) { Content = form };
        request.Headers.Add("Idempotency-Key", (key ?? Guid.NewGuid()).ToString()); return await actor.Client.SendAsync(request);
    }
    private static Task<IncidentView?> Report(Actor actor, Guid id) => actor.Client.GetFromJsonAsync<IncidentView>($"{Base}/{id}");
    private static Task<WorkOrderView?> Work(Actor actor, Guid id) => actor.Client.GetFromJsonAsync<WorkOrderView>($"{Orders}/{id}");
    private async Task<Guid> Create(Workspace w, Actor? reporter = null, bool emergency = false)
        => (await Ok<IncidentCommandResult>(await Submit(reporter ?? w.Tenant, w, emergency))).IncidentId!.Value;
    private static async Task Review(Workspace w, Guid incident)
    {
        var report = (await Report(w.Owner, incident))!;
        await Ok<IncidentCommandResult>(await Send(w.Owner, $"{Base}/{incident}/review", new IncidentReview(report.Version, "Technical", "Water")));
    }
    private static async Task<Guid> Assign(Workspace w, Guid incident)
    {
        var report = (await Report(w.Owner, incident))!;
        return (await Ok<IncidentCommandResult>(await Send(w.Owner, $"{Base}/{incident}/work-orders",
            new WorkOrderAssign(report.Version, w.Staff.Id, "Synthetic expected outcome", DateTimeOffset.UtcNow.AddDays(2))))).WorkOrderId!.Value;
    }
    private static async Task<Guid> Upload(Actor actor, Guid incident, IncidentEvidenceKind kind, Guid? work = null)
        => (await Ok<IncidentCommandResult>(await UploadResponse(actor, incident, kind, work, Image()))).ResourceId!.Value;
    private static async Task<HttpResponseMessage> UploadResponse(Actor actor, Guid incident, IncidentEvidenceKind kind, Guid? work, byte[] bytes, Guid? key = null)
    {
        using var request = new HttpRequestMessage(HttpMethod.Put, $"{Base}/{incident}/evidence?kind={kind}" + (work is { } id ? "&workOrderId=" + id : ""))
        { Content = new ByteArrayContent(bytes) };
        request.Content.Headers.ContentType = new("image/png"); request.Headers.Add("Idempotency-Key", (key ?? Guid.NewGuid()).ToString());
        return await actor.Client.SendAsync(request);
    }
    private static async Task ProposeAndStart(Workspace w, Guid work)
    {
        var before = (await Work(w.Staff, work))!;
        await Ok<IncidentCommandResult>(await Send(w.Staff, $"{Orders}/{work}/proposal", new RepairProposal(before.Version, "Synthetic inspection", "Synthetic solution", 60, 100000m, [])));
        before = (await Work(w.Owner, work))!;
        await Ok<IncidentCommandResult>(await Send(w.Owner, $"{Orders}/{work}/plan-decision", new PlanDecision(before.Version, true)));
        before = (await Work(w.Staff, work))!;
        Assert.True(before.PlanApproved); Assert.True(before.CanStart); Assert.Equal("PendingApproval", before.Status);
        await Ok<IncidentCommandResult>(await Send(w.Staff, $"{Orders}/{work}/start", new WorkOrderAction(before.Version)));
    }
    private static async Task<HttpResponseMessage> SubmitCompletion(Workspace w, Guid work, Guid evidence,
        decimal actualCost = 100000m, string? costVarianceReason = null, string result = "Synthetic completed result")
    {
        var state = (await Work(w.Staff, work))!;
        return await Send(w.Staff, $"{Orders}/{work}/submit", new WorkOrderCompletionSubmission(state.Version, result,
            actualCost, costVarianceReason, state.AssetId is null ? null : "Repaired",
            state.AssetId is null ? null : AssetStatus.Active, [evidence]));
    }
    private static async Task Complete(Workspace w, Guid incident, Guid work, decimal actualCost = 100000m, string? costVarianceReason = null)
    {
        var evidence = await Upload(w.Staff, incident, IncidentEvidenceKind.Completion, work);
        await Ok<IncidentCommandResult>(await SubmitCompletion(w, work, evidence, actualCost, costVarianceReason));
    }
    private static async Task<HttpResponseMessage> Verify(Workspace w, Guid work, Guid? key = null)
    {
        var state = (await Work(w.Owner, work))!;
        return await Send(w.Owner, $"{Orders}/{work}/verify", new WorkOrderVerification(state.Version), key);
    }

    [CompactPostgresFact]
    public async Task CostAdjustmentApprovalPreservesOriginalEstimateAndOnlyVerificationCreatesExpense()
    {
        var w = await Setup(); var incident = await Create(w); await Review(w, incident); var work = await Assign(w, incident);
        var path = $"{Orders}/{work}";
        var state = (await Work(w.Staff, work))!;
        var completionAt = DateTimeOffset.UtcNow.AddHours(2);
        await Ok<IncidentCommandResult>(await Send(w.Staff, path + "/proposal", new RepairProposal(state.Version, "Inspection", "Repair", null, 100000m, [], EstimatedCompletionAt: completionAt)));
        state = (await Work(w.Owner, work))!;
        Assert.Equal(completionAt, state.EstimatedCompletionAt);
        await Ok<IncidentCommandResult>(await Send(w.Owner, path + "/plan-decision", new PlanDecision(state.Version, true)));
        state = (await Work(w.Staff, work))!;
        await Ok<IncidentCommandResult>(await Send(w.Staff, path + "/start", new WorkOrderAction(state.Version)));
        state = (await Work(w.Staff, work))!;
        var request = new CostAdjustmentRequest(state.Version, 150000m, "Higher material cost");
        var key = Guid.NewGuid();
        var adjustment = await Ok<IncidentCommandResult>(await Send(w.Staff, path + "/cost-adjustments", request, key));
        var replay = await Ok<IncidentCommandResult>(await Send(w.Staff, path + "/cost-adjustments", request, key));
        Assert.Equal(adjustment.ResourceId, replay.ResourceId);
        state = (await Work(w.Owner, work))!;
        Assert.Equal(100000m, state.EffectiveCostLimit);
        Assert.Single(state.CostAdjustments!);
        Assert.Equal(HttpStatusCode.Conflict, (await Send(w.Staff, path + "/cost-adjustments", request with { Version = state.Version, RequestedCost = 160000m })).StatusCode);
        var decisionPath = path + $"/cost-adjustments/{adjustment.ResourceId}/decision";
        Assert.Equal(HttpStatusCode.Forbidden, (await Send(w.Staff, decisionPath, new CostAdjustmentDecision(state.Version, true))).StatusCode);
        var evidence = await Upload(w.Staff, incident, IncidentEvidenceKind.Completion, work);
        Assert.Equal(HttpStatusCode.Conflict, (await SubmitCompletion(w, work, evidence, 100000m)).StatusCode);
        state = (await Work(w.Owner, work))!;
        await Ok<IncidentCommandResult>(await Send(w.Owner, decisionPath, new CostAdjustmentDecision(state.Version, false, "Need another quote")));
        state = (await Work(w.Staff, work))!;
        Assert.Equal(100000m, state.EffectiveCostLimit);
        adjustment = await Ok<IncidentCommandResult>(await Send(w.Staff, path + "/cost-adjustments", new CostAdjustmentRequest(state.Version, 140000m, "New quote")));
        state = (await Work(w.Owner, work))!;
        await Ok<IncidentCommandResult>(await Send(w.Owner, path + $"/cost-adjustments/{adjustment.ResourceId}/decision", new CostAdjustmentDecision(state.Version, true)));
        state = (await Work(w.Staff, work))!;
        Assert.Equal(100000m, state.EstimatedCost);
        Assert.Equal(140000m, state.EffectiveCostLimit);
        Assert.Equal(new[] { "Rejected", "Approved" }, state.CostAdjustments!.Select(x => x.Status));
        Assert.Equal(HttpStatusCode.Conflict, (await SubmitCompletion(w, work, evidence, 140001m, "Higher")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await SubmitCompletion(w, work, evidence, 100000m)).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await SubmitCompletion(w, work, evidence, 130000m)).StatusCode);
        await Ok<IncidentCommandResult>(await SubmitCompletion(w, work, evidence, 140000m));
        state = (await Work(w.Owner, work))!;
        Assert.Null(state.CostVarianceReason);
        await using (var scope = fixture.Factory.Services.CreateAsyncScope())
            Assert.Empty(await scope.ServiceProvider.GetFixturePersistence().Set<MaintenanceExpense>().Where(e => e.WorkOrderId == work).ToArrayAsync());
        await Ok<IncidentCommandResult>(await Verify(w, work));
        await using (var scope = fixture.Factory.Services.CreateAsyncScope())
            Assert.Equal(140000m, (await scope.ServiceProvider.GetFixturePersistence().Set<MaintenanceExpense>().SingleAsync(e => e.WorkOrderId == work)).Amount);
    }

    [CompactPostgresFact]
    public async Task FullWorkflowRetainsReworkAndClosesOnlyAfterAllRequiredOrders()
    {
        var w = await Setup(); var incident = await Create(w); await Review(w, incident); var work = await Assign(w, incident);
        var other = await Assign(w, incident);
        var reportRoute = $"/api/v1/financial-reports?from={Today.AddDays(-1):yyyy-MM-dd}&to={Today.AddDays(1):yyyy-MM-dd}&locationId={w.Location}";
        var expensesRoute = $"/api/v1/expenses?locationId={w.Location}&includeTotalAmount=true";
        async Task AssertFinance(string accrued, string paid, string unknown, string unpaid)
        {
            var report = await Ok<FinancialReport>(await w.Owner.Client.GetAsync(reportRoute));
            Assert.Equal(accrued, report.Total.OperatingExpenses);
            Assert.Equal(paid, report.Total.Management!.OperatingPaymentsConfirmed);
            Assert.Equal(unknown, report.Total.Management.OperatingUnknownPaymentAmount);
            Assert.Equal(unpaid, report.Total.Management.OperatingUnpaidConfirmed);
        }
        await AssertFinance("0", "0", "0", "0");
        var initial = (await Work(w.Staff, work))!;
        Assert.Equal(HttpStatusCode.Conflict, (await Send(w.Staff, $"{Orders}/{work}/start", new WorkOrderAction(initial.Version))).StatusCode);
        await ProposeAndStart(w, work);
        await AssertFinance("0", "0", "0", "0");
        var running = (await Work(w.Staff, work))!;
        Assert.Equal(HttpStatusCode.Conflict, (await Send(w.Staff, $"{Orders}/{work}/submit",
            new WorkOrderCompletionSubmission(running.Version, "Missing evidence", 100000m, null, "Repaired", AssetStatus.Active, []))).StatusCode);
        await Complete(w, incident, work);
        var state = (await Work(w.Owner, work))!;
        Assert.Equal(HttpStatusCode.BadRequest, (await Send(w.Owner, $"{Orders}/{work}/rework", new WorkOrderAction(state.Version))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await Send(w.Owner, $"{Orders}/{work}/rework", new WorkOrderAction(state.Version, "   "))).StatusCode);
        await Ok<IncidentCommandResult>(await Send(w.Owner, $"{Orders}/{work}/rework", new WorkOrderAction(state.Version, "Xem lại")));
        state = (await Work(w.Owner, work))!;
        Assert.Equal("ProposalRequired", state.AssignmentMode);
        Assert.Equal(100000m, state.EstimatedCost);
        Assert.Null(state.ActualCost); Assert.Null(state.CostVarianceReason); Assert.Null(state.AssetConditionAfter);
        Assert.Null(state.AssetStatusAfter); Assert.Null(state.CompletionSubmittedAt); Assert.Null(state.CompletionActivityId); Assert.Null(state.Result);
        var overBudgetEvidence = await Upload(w.Staff, incident, IncidentEvidenceKind.Completion, work);
        Assert.Equal(HttpStatusCode.Conflict, (await SubmitCompletion(w, work, overBudgetEvidence, 100001m, "Over approved estimate")).StatusCode);
        var completionEvidence = await Upload(w.Staff, incident, IncidentEvidenceKind.Completion, work);
        state = (await Work(w.Staff, work))!;
        var completion = new WorkOrderCompletionSubmission(state.Version, "Synthetic completed result", 100000m,
            null, "Repaired", AssetStatus.Active, [completionEvidence]);
        var submitKey = Guid.NewGuid();
        var submitResponses = await Task.WhenAll(Enumerable.Range(0, 3).Select(_ =>
            Send(w.Staff, $"{Orders}/{work}/submit", completion, submitKey)));
        foreach (var response in submitResponses) await Ok<IncidentCommandResult>(response);
        Assert.Equal(HttpStatusCode.Conflict, (await Send(w.Staff, $"{Orders}/{work}/submit",
            completion with { ActualCost = 99999m, CostVarianceReason = "Changed after submit" }, submitKey)).StatusCode);
        await AssertFinance("0", "0", "0", "0");
        var key = Guid.NewGuid(); state = (await Work(w.Owner, work))!;
        Assert.Equal(100000m, state.ActualCost);
        Assert.Equal("Synthetic completed result", state.Result);
        Assert.NotNull(state.CompletionSubmittedAt);
        Assert.NotNull(state.CompletionActivityId);
        Assert.Equal("Repaired", state.AssetConditionAfter);
        Assert.Equal(AssetStatus.Active.ToString(), state.AssetStatusAfter);
        var linkedCompletionEvidence = (await w.Owner.Client.GetFromJsonAsync<IReadOnlyList<IncidentEvidenceView>>($"{Orders}/{work}/evidence"))!
            .Single(e => e.Id == completionEvidence);
        Assert.Equal(state.CompletionActivityId, linkedCompletionEvidence.ActivityId);
        await using (var submittedScope = fixture.Factory.Services.CreateAsyncScope())
        {
            var submittedDb = submittedScope.ServiceProvider.GetFixturePersistence();
            Assert.Equal(AssetStatus.UnderRepair, (await submittedDb.Set<Asset>().SingleAsync(a => a.Id == w.Asset)).Status);
            Assert.Empty(await submittedDb.Set<MaintenanceHistory>().Where(h => h.WorkOrderId == work).ToArrayAsync());
            Assert.Empty(await submittedDb.Set<MaintenanceExpense>().Where(e => e.WorkOrderId == work).ToArrayAsync());
        }
        var verification = new WorkOrderVerification(state.Version);
        var responses = await Task.WhenAll(Enumerable.Range(0, 3).Select(_ => Send(w.Owner, $"{Orders}/{work}/verify", verification, key)));
        foreach (var response in responses) await Ok<IncidentCommandResult>(response);
        await AssertFinance("100000", "0", "100000", "0");
        var expensePage = await Ok<ExpensePage>(await w.Owner.Client.GetAsync(expensesRoute));
        var official = Assert.Single(expensePage.Items);
        Assert.Equal("100000", expensePage.TotalAmount);
        Assert.Equal(w.Location, official.LocationId);
        Assert.Equal(w.Room, official.RoomId);
        Assert.Equal(w.Asset, official.AssetId);
        Assert.Equal(work, official.TaskId);
        Assert.False(official.CanEdit);
        var paymentRoute = $"/api/v1/expenses/{official.Id}/payments";
        var payment = await Ok<ExpensePaymentView>(await w.Owner.Client.GetAsync(paymentRoute));
        Assert.Equal("Unknown", payment.Status);
        Assert.Null(payment.PaidAmount);
        var paymentKey = Guid.NewGuid();
        var paymentInput = new ExpensePaymentInput(40000, Today, payment.Version, "Synthetic partial payment");
        var partial = await Ok<ExpensePaymentView>(await Send(w.Owner, paymentRoute, paymentInput, paymentKey));
        Assert.Equal("PartiallyPaid", partial.Status);
        Assert.Equal(60000m, partial.RemainingAmount);
        var paymentReplay = await Ok<ExpensePaymentView>(await Send(w.Owner, paymentRoute, paymentInput, paymentKey));
        Assert.Equal(partial.Version, paymentReplay.Version);
        await AssertFinance("100000", "40000", "0", "60000");
        var fullyPaid = await Ok<ExpensePaymentView>(await Send(w.Owner, paymentRoute,
            new ExpensePaymentInput(60000, Today, partial.Version, "Synthetic final payment")));
        Assert.Equal("Paid", fullyPaid.Status);
        await AssertFinance("100000", "100000", "0", "0");
        Assert.Equal(HttpStatusCode.Forbidden, (await w.Staff.Client.GetAsync(paymentRoute)).StatusCode);
        Assert.Equal("InProgress", (await Report(w.Owner, incident))!.Status);
        await using (var scope = fixture.Factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetFixturePersistence();
            Assert.Equal(AssetStatus.NeedsRepair, (await db.Set<Asset>().SingleAsync(a => a.Id == w.Asset)).Status);
            Assert.Single(await db.Set<MaintenanceExpense>().Where(e => e.IncidentId == incident).ToArrayAsync());
        }
        var remaining = (await Work(w.Owner, other))!;
        await Ok<IncidentCommandResult>(await Send(w.Owner, $"{Orders}/{other}/cancel", new IncidentDecision(remaining.Version, "No additional work needed", AssetStatus: AssetStatus.Active, AssetCondition: "Repaired")));
        Assert.Equal("Resolved", (await Report(w.Tenant, incident))!.Status);
        var history = (await w.Tenant.Client.GetFromJsonAsync<IncidentPage<IncidentActivityView>>($"{Base}/{incident}/history"))!;
        Assert.All(history.Items, a => { Assert.Null(a.DataJson); Assert.Null(a.ActorId); });
        Assert.DoesNotContain(history.Items, a => a.Action is "proposal_submitted" or "plan_approved" or "verified");
        var notification = (await w.Tenant.Client.GetFromJsonAsync<IncidentPage<IncidentNotificationView>>($"{Base}/notifications"))!;
        Assert.Contains(notification.Items, n => n.IncidentId == incident && n.Event == "resolved" && n.DeliveryState == "Pending");
        await using var finalScope = fixture.Factory.Services.CreateAsyncScope(); var finalDb = finalScope.ServiceProvider.GetFixturePersistence();
        Assert.Equal(AssetStatus.Active, (await finalDb.Set<Asset>().SingleAsync(a => a.Id == w.Asset)).Status);
        Assert.Single(await finalDb.Set<MaintenanceHistory>().Where(h => h.WorkOrderId == work).ToArrayAsync());
        var maintenance = (await w.Owner.Client.GetFromJsonAsync<IncidentPage<MaintenanceHistoryView>>($"{Orders}/maintenance-history?locationId={w.Location}"))!;
        Assert.Contains(maintenance.Items, h => h.WorkOrderId == work && h.Action == "verified" && h.ActualCost == 100000);
        Assert.Contains(maintenance.Items, h => h.WorkOrderId == other && h.Action == "work_order_cancelled");
        Assert.Single(await finalDb.SecurityAudit.Where(a => a.Event == "Incident_verified" && finalDb.Set<IncidentActivity>().Any(h => h.Id == a.TargetId && h.IncidentId == incident)).ToArrayAsync());
        var physicalDb = finalScope.ServiceProvider.GetRequiredService<BHome.Infrastructure.Persistence.Compact24.Compact24DbContext>();
        var physical = await physicalDb.Set<IncidentReport>().AsNoTracking().SingleAsync(r => r.Id == incident);
        Assert.Equal(IncidentStatus.Resolved, physical.Status);
        Assert.Equal("Resolved", await physicalDb.Database.SqlQuery<string>(
            $"SELECT status AS \"Value\" FROM incident_reports WHERE id={incident}").SingleAsync());
        var workRow = await physicalDb.Set<BHome.Domain.Billing.OperationalTask>().AsNoTracking().SingleAsync(r => r.Id == work);
        Assert.Equal("Verified", workRow.Status);
        Assert.Equal("MaintenanceWorkOrder", workRow.TaskData.GetProperty("recordType").GetString());
        Assert.Equal((int)WorkOrderStatus.Verified, workRow.TaskData.GetProperty("state").GetProperty("status").GetInt32());
        Assert.Contains(physical.History.EnumerateArray(), h => h.GetProperty("recordType").GetString() == "MaintenanceHistory" &&
            h.GetProperty("state").GetProperty("workOrderId").GetGuid() == work);
        Assert.Contains(workRow.Evidence.EnumerateArray(), e => e.GetProperty("recordType").GetString() == "IncidentEvidence");
        Assert.Single(await finalDb.Set<BHome.Domain.Entities.Expense>().AsNoTracking()
            .Where(e => e.TaskId == work && e.SourceKey == "WorkOrder:" + work).ToArrayAsync());
    }

    [CompactPostgresFact]
    public async Task AcceptedZeroCostWorkNeverCreatesAnExpense()
    {
        var w = await Setup(); var incident = await Create(w); await Review(w, incident);
        var work = await Assign(w, incident);
        await ProposeAndStart(w, work);
        await Complete(w, incident, work, actualCost: 0, costVarianceReason: "No actual expenditure");
        var state = (await Work(w.Owner, work))!;
        var verification = new WorkOrderVerification(state.Version);
        var key = Guid.NewGuid();
        await Ok<IncidentCommandResult>(await Send(w.Owner, $"{Orders}/{work}/verify", verification, key));
        await Ok<IncidentCommandResult>(await Send(w.Owner, $"{Orders}/{work}/verify", verification, key));
        await using var scope = fixture.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetFixturePersistence();
        Assert.Empty(await db.Set<MaintenanceExpense>().Where(e => e.IncidentId == incident).ToArrayAsync());
        var report = await Ok<FinancialReport>(await w.Owner.Client.GetAsync($"/api/v1/financial-reports?from={Today.AddDays(-1):yyyy-MM-dd}&to={Today.AddDays(1):yyyy-MM-dd}&locationId={w.Location}"));
        Assert.Equal("0", report.Total.OperatingExpenses);
        Assert.Equal("0", report.Total.Management!.OperatingPaymentsConfirmed);
        Assert.Equal("0", report.Total.Management.OperatingUnknownPaymentAmount);
    }

    [CompactPostgresFact]
    public async Task TenantIsolationFilesAndHistoricalAccessAreCheckedServerSide()
    {
        var w = await Setup(); var stranger = await User(Roles.Tenant); var incident = await Create(w);
        var photo = await Upload(w.Tenant, incident, IncidentEvidenceKind.Report);
        Assert.Equal(HttpStatusCode.NotFound, (await stranger.Client.GetAsync($"{Base}/{incident}")).StatusCode);
        using var imageRequest = new HttpRequestMessage(HttpMethod.Get, $"{Base}/{incident}/evidence/{photo}"); imageRequest.Headers.Accept.ParseAdd("image/png");
        var denied = await stranger.Client.SendAsync(imageRequest); Assert.Equal(HttpStatusCode.NotFound, denied.StatusCode);
        Assert.Equal("application/problem+json", denied.Content.Headers.ContentType!.MediaType);
        var thumbnailPath = $"{Base}/{incident}/evidence/{photo}?variant=thumbnail";
        var thumbnail = await w.Tenant.Client.GetAsync(thumbnailPath);
        thumbnail.EnsureSuccessStatusCode();
        Assert.Equal("image/jpeg", thumbnail.Content.Headers.ContentType!.MediaType);
        Assert.Equal(HttpStatusCode.NotFound, (await stranger.Client.GetAsync(thumbnailPath)).StatusCode);
        Assert.Equal(Image(), await w.Tenant.Client.GetByteArrayAsync($"{Base}/{incident}/evidence/{photo}"));
        Assert.DoesNotContain("objectKey", await w.Tenant.Client.GetStringAsync($"{Base}/{incident}/evidence"));
        Assert.Equal(HttpStatusCode.Forbidden, (await w.Tenant.Client.GetAsync(Orders)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await w.Tenant.Client.GetAsync($"{Base}/{incident}/expenses")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await Send(w.Staff, $"{Base}/{incident}/review", new IncidentReview(1, "x", "x"))).StatusCode);
        var otherRoom = Guid.NewGuid(); Assert.Equal(HttpStatusCode.NotFound, (await Submit(w.Tenant, w, room: otherRoom)).StatusCode);
        var page = (await stranger.Client.GetFromJsonAsync<IncidentPage<IncidentView>>($"{Base}?locationId={w.Location}"))!;
        Assert.Equal(0, page.TotalCount); Assert.Empty(page.Items);
        await using (var scope = fixture.Factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetFixturePersistence();
            (await db.Set<Contract>().SingleAsync(c => c.Id == w.Contract)).Status = ContractStatus.Terminated;
            await db.SaveChangesAsync();
        }
        Assert.Equal(HttpStatusCode.OK, (await w.Tenant.Client.GetAsync($"{Base}/{incident}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await Submit(w.Tenant, w)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await UploadResponse(w.Tenant, incident, IncidentEvidenceKind.Report, null, Image())).StatusCode);
    }

    [CompactPostgresFact]
    public async Task ReplacementStaffNeedsOwnerReassignmentAndOldStaffCannotReplay()
    {
        var w = await Setup(); var key = Guid.NewGuid();
        var incident = (await Ok<IncidentCommandResult>(await Submit(w.Staff, w, key: key))).IncidentId!.Value;
        await Review(w, incident); var work = await Assign(w, incident); var next = await User(Roles.Staff);
        await using (var scope = fixture.Factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetFixturePersistence();
            foreach (var assignment in await db.StaffLocationAssignments.Where(a => a.LocationId == w.Location).ToArrayAsync())
                db.Entry(assignment).Property(a => a.EndDate).CurrentValue = Today.AddDays(-1);
            await db.SaveChangesAsync();
            db.Add(new StaffLocationAssignment(w.Location, next.Id, w.Owner.Id, Today, Today.AddDays(10))); await db.SaveChangesAsync();
        }
        Assert.Equal(HttpStatusCode.NotFound, (await Submit(w.Staff, w, key: key)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await w.Staff.Client.GetAsync($"{Orders}/{work}")).StatusCode);
        var view = (await Work(next, work))!; Assert.Null(view.EstimatedCost);
        Assert.Equal(HttpStatusCode.NotFound, (await Send(next, $"{Orders}/{work}/proposal", new RepairProposal(view.Version, "Inspection", "Solution", 10, 0, []))).StatusCode);
        await Ok<IncidentCommandResult>(await Send(w.Owner, $"{Orders}/{work}/reassign", new WorkOrderReassign(view.Version, next.Id, "Responsibility changed")));
        var updated = w with { Staff = next }; await ProposeAndStart(updated, work);
        var history = (await w.Owner.Client.GetFromJsonAsync<IncidentPage<IncidentActivityView>>($"{Base}/{incident}/history?pageSize=100"))!;
        Assert.Contains(history.Items, h => h.Action == "reassigned" && h.DataJson!.Contains(w.Staff.Id.ToString()));
        var staffHistory = (await next.Client.GetFromJsonAsync<IncidentPage<IncidentActivityView>>($"{Base}/{incident}/history?pageSize=100"))!;
        Assert.All(staffHistory.Items, h => Assert.Null(h.DataJson));
    }

    [CompactPostgresFact]
    public async Task EmergencyPersistsNotificationsAndCostMustBeConfirmedExactlyOnce()
    {
        var w = await Setup(); var incident = await Create(w, emergency: true);
        Assert.False((await Report(w.Owner, incident))!.EscalationEnabled);
        var notifications = (await w.Staff.Client.GetFromJsonAsync<IncidentPage<IncidentNotificationView>>($"{Base}/notifications"))!;
        Assert.Contains(notifications.Items, n => n.IncidentId == incident && n.HighPriority);
        var report = (await Report(w.Staff, incident))!;
        var ackInput = new WorkOrderAction(report.Version);
        var ack = await Task.WhenAll(Enumerable.Range(0, 2).Select(_ => Send(w.Staff, $"{Base}/{incident}/acknowledge", ackInput)));
        Assert.Single(ack, r => r.StatusCode == HttpStatusCode.OK); Assert.Single(ack, r => r.StatusCode == HttpStatusCode.Conflict);
        var progressAfterAck = await Ok<TenantIncidentProgressView>(await w.Tenant.Client.GetAsync($"{Base}/{incident}/progress"));
        Assert.Equal("Nhân viên đang ứng phó sự cố khẩn cấp", progressAfterAck.CurrentStep);
        var receipt = await Upload(w.Staff, incident, IncidentEvidenceKind.EmergencyAction);
        report = (await Report(w.Staff, incident))!;
        var entry = await Ok<IncidentCommandResult>(await Send(w.Staff, $"{Base}/{incident}/emergency-actions", new EmergencyEntry(report.Version, "Synthetic containment", [receipt], 50000)));
        await Review(w, incident); report = (await Report(w.Owner, incident))!;
        Assert.Equal(HttpStatusCode.Conflict, (await Send(w.Owner, $"{Base}/{incident}/resolve", new IncidentDecision(report.Version, "Safe now"))).StatusCode);
        var cost = new EmergencyCostDecision(report.Version, true, "Receipt checked"); var costKey = Guid.NewGuid();
        foreach (var response in await Task.WhenAll(Enumerable.Range(0, 3).Select(_ => Send(w.Owner, $"{Base}/{incident}/emergency-actions/{entry.ResourceId}/cost-decision", cost, costKey))))
            await Ok<IncidentCommandResult>(response);
        var expenses = (await w.Owner.Client.GetFromJsonAsync<ExpenseView[]>($"{Base}/{incident}/expenses"))!;
        Assert.Equal(50000m, Assert.Single(expenses).Amount);
        var responseEvidence = await Upload(w.Staff, incident, IncidentEvidenceKind.EmergencyResponse);
        report = (await Report(w.Staff, incident))!;
        var submission = new EmergencyResponseSubmission(report.Version, "Đã cô lập khu vực và xử lý nguồn rò rỉ, hiện không còn nguy cơ.",
            "Safe", null, false, [responseEvidence]);
        await Ok<IncidentCommandResult>(await Send(w.Staff, $"{Base}/{incident}/emergency-response/submit", submission));
        report = (await Report(w.Owner, incident))!;
        Assert.Equal("PendingOwnerConfirmation", report.EmergencyResponseStatus);
        Assert.Equal("Safe", report.EmergencySafetyStatus);
        Assert.Equal(submission.Result, report.EmergencyResponseResult);
        var progressAfterSubmit = await Ok<TenantIncidentProgressView>(await w.Tenant.Client.GetAsync($"{Base}/{incident}/progress"));
        Assert.Equal("Nhân viên đã gửi kết quả ứng phó, chờ Owner xác nhận", progressAfterSubmit.CurrentStep);
        Assert.Equal(HttpStatusCode.Conflict, (await Send(w.Owner, $"{Base}/{incident}/resolve", new IncidentDecision(report.Version, "Bypass response review"))).StatusCode);
        await Ok<IncidentCommandResult>(await Send(w.Owner, $"{Base}/{incident}/emergency-response/decision",
            new EmergencyResponseDecision(report.Version, "ConfirmAndClose", "Đã xác minh khu vực an toàn, không cần sửa chữa.")));
        report = (await Report(w.Owner, incident))!;
        Assert.Equal("Resolved", report.Status);
        Assert.Equal("Contained", report.EmergencyResponseStatus);
        Assert.Equal("ConfirmAndClose", report.EmergencyResponseDecision);
        var tenantProgress = await Ok<TenantIncidentProgressView>(await w.Tenant.Client.GetAsync($"{Base}/{incident}/progress"));
        Assert.Equal("Sự cố đã được kiểm soát và đóng", tenantProgress.CurrentStep);
        Assert.DoesNotContain(tenantProgress.Events, e => e.Message.Contains(submission.Result, StringComparison.Ordinal));
        var tenantView = (await Report(w.Tenant, incident))!;
        Assert.Null(tenantView.EmergencyResponseStatus);
        Assert.Null(tenantView.EmergencyResponseResult);
        var auto = await Create(w, w.Staff, true);
        Assert.NotNull((await Report(w.Owner, auto))!.AcknowledgedAt);
        Assert.Equal("Responding", (await Report(w.Owner, auto))!.EmergencyResponseStatus);
    }

    [CompactPostgresFact]
    public async Task EmergencyResponseMustBeSubmittedByAssignedStaffAndOwnerChoosesReworkOrRepair()
    {
        var w = await Setup(); var incident = await Create(w, emergency: true);
        var report = (await Report(w.Staff, incident))!;
        Assert.Equal("AwaitingAcknowledgement", report.EmergencyResponseStatus);
        Assert.Equal(HttpStatusCode.Conflict, (await Send(w.Staff, $"{Base}/{incident}/emergency-response/submit",
            new EmergencyResponseSubmission(report.Version, "Ứng phó xong", "Safe", null, false, []))).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await Send(w.Owner, $"{Base}/{incident}/work-orders",
            new WorkOrderAssign(report.Version, w.Staff.Id, "Repair before response", DateTimeOffset.UtcNow.AddDays(1)))).StatusCode);
        await Ok<IncidentCommandResult>(await Send(w.Staff, $"{Base}/{incident}/acknowledge", new WorkOrderAction(report.Version)));
        report = (await Report(w.Staff, incident))!;
        Assert.Equal("Responding", report.EmergencyResponseStatus);
        Assert.Equal(HttpStatusCode.Conflict, (await Send(w.Owner, $"{Base}/{incident}/cancel",
            new IncidentDecision(report.Version, "Không thể hủy sau khi Staff đã tiếp nhận ứng phó"))).StatusCode);
        var photo = await Upload(w.Staff, incident, IncidentEvidenceKind.EmergencyResponse);
        report = (await Report(w.Staff, incident))!;
        var missingRepairChoice = JsonSerializer.Serialize(new
        {
            version = report.Version,
            result = "Đã cô lập tạm thời và kiểm tra khu vực liên quan.",
            safetyStatus = "TemporarilyContained",
            remainingRisk = "Đường ống cần thay thế, khu vực đang được cô lập.",
            evidenceIds = new[] { photo }
        });
        Assert.Equal(HttpStatusCode.BadRequest, (await SendJson(w.Staff,
            $"{Base}/{incident}/emergency-response/submit", missingRepairChoice, Guid.NewGuid())).StatusCode);
        report = (await Report(w.Staff, incident))!;
        Assert.Equal(HttpStatusCode.BadRequest, (await Send(w.Staff, $"{Base}/{incident}/emergency-response/submit",
            new EmergencyResponseSubmission(report.Version, "   ", "TemporarilyContained", "Còn rò rỉ", true, [photo]))).StatusCode);
        await Ok<IncidentCommandResult>(await Send(w.Staff, $"{Base}/{incident}/emergency-response/submit",
            new EmergencyResponseSubmission(report.Version, "Cô lập",
                "TemporarilyContained", "Đường ống cần thay thế, khu vực đang được cô lập.", true, [photo])));
        Assert.Equal(HttpStatusCode.Conflict, (await UploadResponse(w.Staff, incident, IncidentEvidenceKind.EmergencyResponse, null, Image())).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await UploadResponse(w.Staff, incident, IncidentEvidenceKind.EmergencyAction, null, Image())).StatusCode);
        report = (await Report(w.Owner, incident))!;
        Assert.Equal(HttpStatusCode.BadRequest, (await Send(w.Owner, $"{Base}/{incident}/emergency-response/decision",
            new EmergencyResponseDecision(report.Version, "RequireRework", "   "))).StatusCode);
        await Ok<IncidentCommandResult>(await Send(w.Owner, $"{Base}/{incident}/emergency-response/decision",
            new EmergencyResponseDecision(report.Version, "RequireRework", "Xem lại")));
        report = (await Report(w.Staff, incident))!;
        Assert.Equal("ReworkRequired", report.EmergencyResponseStatus);
        Assert.Equal("Xem lại", report.EmergencyResponseDecisionNote);
        var nextPhoto = await Upload(w.Staff, incident, IncidentEvidenceKind.EmergencyResponse);
        report = (await Report(w.Staff, incident))!;
        await Ok<IncidentCommandResult>(await Send(w.Staff, $"{Base}/{incident}/emergency-response/submit",
            new EmergencyResponseSubmission(report.Version, "Đã kiểm tra lại, khu vực đã an toàn; vẫn cần thay đường ống.",
                "Safe", null, true, [nextPhoto])));
        report = (await Report(w.Owner, incident))!;
        Assert.Equal("PendingOwnerConfirmation", report.EmergencyResponseStatus);
        await Ok<IncidentCommandResult>(await Send(w.Owner, $"{Base}/{incident}/emergency-response/decision",
            new EmergencyResponseDecision(report.Version, "ConfirmAndRepair", "Đã kiểm soát được nguy cơ, cần tạo lệnh thay đường ống.")));
        report = (await Report(w.Owner, incident))!;
        Assert.Equal("Contained", report.EmergencyResponseStatus);
        Assert.Equal("ConfirmAndRepair", report.EmergencyResponseDecision);
        var work = await Ok<IncidentCommandResult>(await Send(w.Owner, $"{Base}/{incident}/work-orders",
            new WorkOrderAssign(report.Version, w.Staff.Id, "Thay đường ống bị hỏng", DateTimeOffset.UtcNow.AddDays(2))));
        var order = (await Work(w.Staff, work.WorkOrderId!.Value))!;
        Assert.Equal("Assigned", order.Status);
        var updatedReport = (await Report(w.Owner, incident))!;
        Assert.Equal(HttpStatusCode.Conflict, (await Send(w.Owner, $"{Base}/{incident}/direct-completion",
            new DirectCompletion(updatedReport.Version, 0, "Bypass work order", [], "Fixed"))).StatusCode);
        var orderBeforeRevoke = (await Work(w.Owner, work.WorkOrderId!.Value))!;
        await Ok<IncidentCommandResult>(await Send(w.Owner, $"{Orders}/{work.WorkOrderId}/revoke",
            new WorkOrderRevoke(orderBeforeRevoke.Version, "Owner xác nhận không cần tiếp tục lệnh sửa chữa này.")));
        var afterRevoke = (await Report(w.Owner, incident))!;
        Assert.Equal("InProgress", afterRevoke.Status);
        await Ok<IncidentCommandResult>(await Send(w.Owner, $"{Base}/{incident}/resolve",
            new IncidentDecision(afterRevoke.Version, "Owner đã xác nhận tình huống an toàn và quyết định không cần sửa chữa tiếp.")));
        Assert.Equal("Resolved", (await Report(w.Owner, incident))!.Status);
    }

    [CompactPostgresFact]
    public async Task LegacyEmergencyWithoutResponseSnapshotRemainsOnLegacyWorkflow()
    {
        var w = await Setup();
        var incident = Guid.NewGuid();
        var now = DateTimeOffset.UtcNow;
        var state = new
        {
            id = incident,
            createdAt = now,
            updatedAt = now,
            locationId = w.Location,
            roomId = (Guid?)w.Room,
            commonArea = (string?)null,
            assetId = (Guid?)w.Asset,
            contractId = (Guid?)w.Contract,
            reporterId = w.Tenant.Id,
            reporterRole = Roles.Tenant,
            description = "Synthetic legacy emergency without response snapshot",
            severity = IncidentSeverity.Emergency,
            status = IncidentStatus.Submitted,
            type = (string?)null,
            category = (string?)null,
            duplicateOfId = (Guid?)null,
            acknowledgedById = (Guid?)null,
            acknowledgedAt = (DateTimeOffset?)null,
            ownerDecisionAt = (DateTimeOffset?)null,
            resolutionNote = (string?)null,
            resolvedAt = (DateTimeOffset?)null,
            version = 1
        };
        var envelope = JsonSerializer.Serialize(new
        {
            schemaVersion = 1,
            recordType = "IncidentReport",
            recordKey = incident.ToString(),
            deleted = false,
            state
        }, new JsonSerializerOptions(JsonSerializerDefaults.Web));
        await using (var connection = new NpgsqlConnection(fixture.ConnectionString))
        {
            await connection.OpenAsync();
            await using var command = new NpgsqlCommand("""
                INSERT INTO incident_reports(id,location_id,room_id,asset_id,reporter_user_id,severity,summary,
                    description,status,reported_at,resolved_at,version,history)
                VALUES(@id,@location,@room,@asset,@reporter,'EMERGENCY',@summary,@description,'Submitted',@reported,NULL,1,
                    jsonb_build_array(CAST(@history AS jsonb)))
                """, connection);
            command.Parameters.AddWithValue("id", incident);
            command.Parameters.AddWithValue("location", w.Location);
            command.Parameters.AddWithValue("room", w.Room);
            command.Parameters.AddWithValue("asset", w.Asset);
            command.Parameters.AddWithValue("reporter", w.Tenant.Id);
            command.Parameters.AddWithValue("summary", "Synthetic legacy emergency");
            command.Parameters.AddWithValue("description", state.description);
            command.Parameters.AddWithValue("reported", now);
            command.Parameters.AddWithValue("history", envelope);
            await command.ExecuteNonQueryAsync();
        }

        var report = (await Report(w.Staff, incident))!;
        Assert.Null(report.EmergencyResponseStatus);
        await Ok<IncidentCommandResult>(await Send(w.Staff, $"{Base}/{incident}/acknowledge", new WorkOrderAction(report.Version)));
        report = (await Report(w.Staff, incident))!;
        Assert.Equal("InProgress", report.Status);
        Assert.NotNull(report.AcknowledgedAt);
        Assert.Null(report.EmergencyResponseStatus);
        Assert.Equal(HttpStatusCode.Conflict, (await UploadResponse(w.Staff, incident,
            IncidentEvidenceKind.EmergencyResponse, null, Image())).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await Send(w.Staff, $"{Base}/{incident}/emergency-response/submit",
            new EmergencyResponseSubmission(report.Version, "Không được chuyển legacy sang response lifecycle mới.",
                "Safe", null, false, []))).StatusCode);

        var legacyEvidence = await Upload(w.Staff, incident, IncidentEvidenceKind.EmergencyAction);
        report = (await Report(w.Staff, incident))!;
        await Ok<IncidentCommandResult>(await Send(w.Staff, $"{Base}/{incident}/emergency-actions",
            new EmergencyEntry(report.Version, "Đã cô lập khu vực theo quy trình khẩn cấp cũ.", [legacyEvidence])));
        report = (await Report(w.Owner, incident))!;
        Assert.Null(report.EmergencyResponseStatus);
        await Ok<IncidentCommandResult>(await Send(w.Owner, $"{Base}/{incident}/resolve",
            new IncidentDecision(report.Version, "Owner xác nhận hoàn tất theo quy trình khẩn cấp cũ.")));
        Assert.Equal("Resolved", (await Report(w.Owner, incident))!.Status);
    }

    [CompactPostgresFact]
    public async Task EmergencyRepairVerificationPublishesClosedIncidentAsTenantCurrentStep()
    {
        var w = await Setup();
        var incident = await Create(w, emergency: true);
        var report = (await Report(w.Staff, incident))!;
        await Ok<IncidentCommandResult>(await Send(w.Staff, $"{Base}/{incident}/acknowledge", new WorkOrderAction(report.Version)));
        var responseEvidence = await Upload(w.Staff, incident, IncidentEvidenceKind.EmergencyResponse);
        report = (await Report(w.Staff, incident))!;
        await Ok<IncidentCommandResult>(await Send(w.Staff, $"{Base}/{incident}/emergency-response/submit",
            new EmergencyResponseSubmission(report.Version, "Đã cô lập nguồn nguy hiểm, cần thay đường ống hỏng.",
                "TemporarilyContained", "Đường ống đang được cô lập và chờ thay mới.", true, [responseEvidence])));
        report = (await Report(w.Owner, incident))!;
        await Ok<IncidentCommandResult>(await Send(w.Owner, $"{Base}/{incident}/emergency-response/decision",
            new EmergencyResponseDecision(report.Version, "ConfirmAndRepair", "Nguy cơ tức thời đã được kiểm soát, cần thay đường ống.")));
        report = (await Report(w.Owner, incident))!;
        var work = await Ok<IncidentCommandResult>(await Send(w.Owner, $"{Base}/{incident}/work-orders",
            new WorkOrderAssign(report.Version, w.Staff.Id, "Thay đường ống", DateTimeOffset.UtcNow.AddDays(2))));
        await ProposeAndStart(w, work.WorkOrderId!.Value);
        await Complete(w, incident, work.WorkOrderId.Value);
        await Ok<IncidentCommandResult>(await Verify(w, work.WorkOrderId.Value));

        Assert.Equal("Resolved", (await Report(w.Owner, incident))!.Status);
        var tenantProgress = await Ok<TenantIncidentProgressView>(await w.Tenant.Client.GetAsync($"{Base}/{incident}/progress"));
        Assert.Equal("Sự cố đã được kiểm soát và đóng", tenantProgress.CurrentStep);
    }

    [CompactPostgresFact]
    public async Task EmergencyOwnerCannotCloseWhenUnsafeOrRepairStillRequiredOrCostPending()
    {
        var w = await Setup(); var incident = await Create(w, emergency: true);
        var report = (await Report(w.Staff, incident))!;
        await Ok<IncidentCommandResult>(await Send(w.Staff, $"{Base}/{incident}/acknowledge", new WorkOrderAction(report.Version)));
        var actionReceipt = await Upload(w.Staff, incident, IncidentEvidenceKind.EmergencyAction);
        report = (await Report(w.Staff, incident))!;
        await Ok<IncidentCommandResult>(await Send(w.Staff, $"{Base}/{incident}/emergency-actions",
            new EmergencyEntry(report.Version, "Mua vật tư ứng phó tạm thời", [actionReceipt], 25000)));
        var responsePhoto = await Upload(w.Staff, incident, IncidentEvidenceKind.EmergencyResponse);
        report = (await Report(w.Staff, incident))!;
        await Ok<IncidentCommandResult>(await Send(w.Staff, $"{Base}/{incident}/emergency-response/submit",
            new EmergencyResponseSubmission(report.Version, "Đã cô lập nguồn nguy hiểm nhưng còn nguy cơ tái diễn.",
                "Uncontrolled", "Nguồn nguy hiểm chưa được loại bỏ triệt để.", true, [responsePhoto])));
        report = (await Report(w.Owner, incident))!;
        Assert.Equal(HttpStatusCode.Conflict, (await Send(w.Owner, $"{Base}/{incident}/emergency-response/decision",
            new EmergencyResponseDecision(report.Version, "ConfirmAndClose", "Đóng sự cố"))).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await Send(w.Owner, $"{Base}/{incident}/emergency-response/decision",
            new EmergencyResponseDecision(report.Version, "ConfirmAndRepair", "Tạo Work Order"))).StatusCode);
        var actions = await Ok<EmergencyActionView[]>(await w.Owner.Client.GetAsync($"{Base}/{incident}/emergency-actions"));
        var cost = Assert.Single(actions);
        await Ok<IncidentCommandResult>(await Send(w.Owner, $"{Base}/{incident}/emergency-actions/{cost.Id}/cost-decision",
            new EmergencyCostDecision(report.Version, true, "Đã kiểm tra chứng từ")));
        Assert.Equal("PendingOwnerConfirmation", (await Report(w.Owner, incident))!.EmergencyResponseStatus);
    }

    [CompactPostgresFact]
    public async Task EmergencySafeResponseCannotCloseUntilEveryRequestedCostHasAnOwnerDecision()
    {
        var w = await Setup(); var incident = await Create(w, emergency: true);
        var report = (await Report(w.Staff, incident))!;
        await Ok<IncidentCommandResult>(await Send(w.Staff, $"{Base}/{incident}/acknowledge", new WorkOrderAction(report.Version)));
        var actionPhoto = await Upload(w.Staff, incident, IncidentEvidenceKind.EmergencyAction);
        report = (await Report(w.Staff, incident))!;
        var action = await Ok<IncidentCommandResult>(await Send(w.Staff, $"{Base}/{incident}/emergency-actions",
            new EmergencyEntry(report.Version, "Đã mua vật tư để xử lý rò rỉ", [actionPhoto], 30000)));
        var responsePhoto = await Upload(w.Staff, incident, IncidentEvidenceKind.EmergencyResponse);
        report = (await Report(w.Staff, incident))!;
        await Ok<IncidentCommandResult>(await Send(w.Staff, $"{Base}/{incident}/emergency-response/submit",
            new EmergencyResponseSubmission(report.Version, "Đã xử lý xong, khu vực an toàn và không cần sửa chữa.",
                "Safe", null, false, [responsePhoto])));
        report = (await Report(w.Owner, incident))!;
        Assert.Equal(HttpStatusCode.Conflict, (await Send(w.Owner, $"{Base}/{incident}/emergency-response/decision",
            new EmergencyResponseDecision(report.Version, "ConfirmAndClose", "Khu vực an toàn"))).StatusCode);
        report = (await Report(w.Owner, incident))!;
        await Ok<IncidentCommandResult>(await Send(w.Owner, $"{Base}/{incident}/emergency-actions/{action.ResourceId}/cost-decision",
            new EmergencyCostDecision(report.Version, true, "Đã kiểm tra hóa đơn vật tư")));
        report = (await Report(w.Owner, incident))!;
        await Ok<IncidentCommandResult>(await Send(w.Owner, $"{Base}/{incident}/emergency-response/decision",
            new EmergencyResponseDecision(report.Version, "ConfirmAndClose", "Đã xác minh an toàn, không còn nguy cơ và không cần sửa chữa.")));
        Assert.Equal("Resolved", (await Report(w.Owner, incident))!.Status);
    }

    [CompactPostgresFact]
    public async Task DirectCompletionRequiresPhotoAndExplicitCostAndDoesNotDuplicateExpenses()
    {
        var w = await Setup(); var incident = await Create(w); await Review(w, incident);
        var report = (await Report(w.Owner, incident))!;
        Assert.Equal(HttpStatusCode.Conflict, (await Send(w.Owner, $"{Base}/{incident}/direct-completion", new DirectCompletion(report.Version, 10000, "Fixed", [], "Fixed"))).StatusCode);
        var image = await Upload(w.Owner, incident, IncidentEvidenceKind.Direct); report = (await Report(w.Owner, incident))!;
        var input = new DirectCompletion(report.Version, 10000, "Synthetic direct fix", [image], "Fixed"); var key = Guid.NewGuid();
        foreach (var response in await Task.WhenAll(Enumerable.Range(0, 3).Select(_ => Send(w.Owner, $"{Base}/{incident}/direct-completion", input, key))))
            await Ok<IncidentCommandResult>(response);
        Assert.Equal("Resolved", (await Report(w.Owner, incident))!.Status);
        Assert.Single((await w.Owner.Client.GetFromJsonAsync<ExpenseView[]>($"{Base}/{incident}/expenses"))!);
        var noCost = await Create(w); await Review(w, noCost); var zeroImage = await Upload(w.Owner, noCost, IncidentEvidenceKind.Direct);
        report = (await Report(w.Owner, noCost))!;
        await Ok<IncidentCommandResult>(await Send(w.Owner, $"{Base}/{noCost}/direct-completion", new DirectCompletion(report.Version, 0, "No cost repair", [zeroImage], "Fixed")));
        Assert.Empty((await w.Owner.Client.GetFromJsonAsync<ExpenseView[]>($"{Base}/{noCost}/expenses"))!);
    }

    [CompactPostgresFact]
    public async Task UnclassifiedIncidentAllowsDirectWorkAssignmentReworkAndOwnerDirectCompletion()
    {
        var w = await Setup();
        var incident = await Create(w);
        var report = (await Report(w.Owner, incident))!;
        Assert.Null(report.Type);
        Assert.Null(report.Category);

        var work = (await Ok<IncidentCommandResult>(await Send(w.Owner, $"{Base}/{incident}/work-orders",
            new WorkOrderAssign(report.Version, w.Staff.Id, "Initial repair outcome", DateTimeOffset.UtcNow.AddDays(2),
                "DirectExecution", 100000m, "Initial repair description")))).WorkOrderId!.Value;
        var state = (await Work(w.Staff, work))!;
        Assert.Equal("DirectExecution", state.AssignmentMode);
        Assert.Equal(100000m, (await Work(w.Owner, work))!.DirectCostLimit);
        await Ok<IncidentCommandResult>(await Send(w.Staff, $"{Orders}/{work}/start", new WorkOrderAction(state.Version)));
        await Complete(w, incident, work);

        var oldEvidence = (await w.Owner.Client.GetFromJsonAsync<IReadOnlyList<IncidentEvidenceView>>($"{Orders}/{work}/evidence"))!
            .Single(e => e.Kind == "Completion" && e.ActivityId is not null);
        var beforeRework = (await Work(w.Owner, work))!;
        var rework = new WorkOrderRework(beforeRework.Version, "The first repair result needs further work",
            "Updated repair description", "Repair and verify the fixture again", DateTimeOffset.UtcNow.AddDays(5), 150000m);
        var reworkPayload = JsonSerializer.Serialize(new
        {
            version = rework.Version,
            reason = rework.Reason,
            description = rework.Description,
            expectedOutcome = rework.ExpectedOutcome,
            targetCompletionAt = rework.TargetCompletionAt,
            maxCost = "150000"
        });
        var key = Guid.NewGuid();
        await Ok<IncidentCommandResult>(await SendJson(w.Owner, $"{Orders}/{work}/rework", reworkPayload, key));
        await Ok<IncidentCommandResult>(await SendJson(w.Owner, $"{Orders}/{work}/rework", reworkPayload, key));

        state = (await Work(w.Owner, work))!;
        Assert.Equal(work, state.Id);
        Assert.Equal("InProgress", state.Status);
        Assert.Equal("DirectExecution", state.AssignmentMode);
        Assert.Equal(150000m, state.DirectCostLimit);
        Assert.Equal(w.Staff.Id, state.AssignedStaffId);
        Assert.Equal("Updated repair description", state.Description);
        Assert.Equal("Repair and verify the fixture again", state.ExpectedOutcome);
        Assert.Equal(rework.TargetCompletionAt.ToUnixTimeMilliseconds(), state.TargetCompletionAt.ToUnixTimeMilliseconds());
        var retained = (await w.Owner.Client.GetFromJsonAsync<IReadOnlyList<IncidentEvidenceView>>($"{Orders}/{work}/evidence"))!
            .Single(e => e.Id == oldEvidence.Id);
        Assert.Equal(oldEvidence.ActivityId, retained.ActivityId);
        Assert.Equal(HttpStatusCode.BadRequest, (await Send(w.Staff, $"{Orders}/{work}/submit",
            new WorkOrderCompletionSubmission(state.Version, "Attempt to reuse old completion evidence", 100000m,
                null, "Repaired", AssetStatus.Active, [oldEvidence.Id]))).StatusCode);
        var history = (await w.Owner.Client.GetFromJsonAsync<IncidentPage<IncidentActivityView>>($"{Orders}/{work}/history?pageSize=100"))!;
        var reworkActivity = Assert.Single(history.Items, h => h.Action == "rework");
        Assert.Equal(rework.Reason, reworkActivity.Note);
        Assert.Contains(oldEvidence.ActivityId!.Value.ToString(), reworkActivity.DataJson!);
        Assert.Contains("Initial repair description", reworkActivity.DataJson!);

        var revisedCompletionPhoto = await Upload(w.Staff, incident, IncidentEvidenceKind.Completion, work);
        state = (await Work(w.Staff, work))!;
        Assert.Equal(HttpStatusCode.Conflict, (await SubmitCompletion(w, work, revisedCompletionPhoto, 150001m)).StatusCode);
        await Ok<IncidentCommandResult>(await SubmitCompletion(w, work, revisedCompletionPhoto, 150000m));
        var allEvidence = await w.Owner.Client.GetFromJsonAsync<IReadOnlyList<IncidentEvidenceView>>($"{Orders}/{work}/evidence");
        var completionEvidence = allEvidence!.Where(e => e.Kind == "Completion" && e.ActivityId is not null).ToArray();
        Assert.Equal(2, completionEvidence.Length);
        Assert.NotEqual(oldEvidence.ActivityId, completionEvidence.Single(e => e.Id != oldEvidence.Id).ActivityId);
        await Ok<IncidentCommandResult>(await Verify(w, work));
        report = (await Report(w.Owner, incident))!;
        Assert.Null(report.Type);
        Assert.Null(report.Category);
        Assert.Equal("Resolved", report.Status);

        var directIncident = await Create(w);
        var directImage = await Upload(w.Owner, directIncident, IncidentEvidenceKind.Direct);
        report = (await Report(w.Owner, directIncident))!;
        await Ok<IncidentCommandResult>(await Send(w.Owner, $"{Base}/{directIncident}/direct-completion",
            new DirectCompletion(report.Version, 0, "Owner completed without classification", [directImage], "Fixed")));
        report = (await Report(w.Owner, directIncident))!;
        Assert.Null(report.Type);
        Assert.Null(report.Category);
        Assert.Equal("Resolved", report.Status);
    }

    [CompactPostgresFact]
    public async Task DirectAssignmentPersistsModeAndProgressAndCannotVerifyUnapprovedCost()
    {
        var w = await Setup(); var incident = await Create(w); await Review(w, incident);
        var report = (await Report(w.Owner, incident))!;
        var work = (await Ok<IncidentCommandResult>(await Send(w.Owner, $"{Base}/{incident}/work-orders",
            new WorkOrderAssign(report.Version, null, "Synthetic direct execution", DateTimeOffset.UtcNow.AddDays(2), "DirectExecution", 5000, "Synthetic independent work description")))).WorkOrderId!.Value;
        var state = (await Work(w.Staff, work))!;
        Assert.Equal("DirectExecution", state.AssignmentMode); Assert.True(state.CanStart); Assert.False(state.PlanApproved);
        Assert.Equal(5000, state.DirectCostLimit);
        Assert.Equal(w.Staff.Id, state.AssignedStaffId);
        Assert.Equal("Synthetic independent work description", state.Description);
        await Ok<IncidentCommandResult>(await Send(w.Staff, $"{Orders}/{work}/start", new WorkOrderAction(state.Version)));
        state = (await Work(w.Staff, work))!;
        await Ok<IncidentCommandResult>(await Send(w.Staff, $"{Orders}/{work}/progress", new WorkOrderAction(state.Version, "First progress")));
        state = (await Work(w.Staff, work))!;
        await Ok<IncidentCommandResult>(await Send(w.Staff, $"{Orders}/{work}/progress", new WorkOrderAction(state.Version, "Second progress")));
        Assert.Null((await Work(w.Staff, work))!.ProposedSolution);
        var completionPhoto = await Upload(w.Staff, incident, IncidentEvidenceKind.Completion, work);
        Assert.Equal(HttpStatusCode.Conflict, (await SubmitCompletion(w, work, completionPhoto, 10000m)).StatusCode);
        await Ok<IncidentCommandResult>(await SubmitCompletion(w, work, completionPhoto, 5000m));
        var verificationKey = Guid.NewGuid();
        await Ok<IncidentCommandResult>(await Verify(w, work, verificationKey));
        Assert.Equal("Resolved", (await Report(w.Owner, incident))!.Status);
        Assert.Equal(5000, Assert.Single((await w.Owner.Client.GetFromJsonAsync<ExpenseView[]>($"{Base}/{incident}/expenses"))!).Amount);
        var history = (await w.Owner.Client.GetFromJsonAsync<IncidentPage<IncidentActivityView>>($"{Orders}/{work}/history?pageSize=100"))!;
        Assert.Contains(history.Items, h => h.Action == "progress" && h.Note == "First progress");
        Assert.Contains(history.Items, h => h.Action == "progress" && h.Note == "Second progress");
    }

    [CompactPostgresFact]
    public async Task IncidentAssignmentAutomaticallyResolvesCurrentStaffAndRejectsMismatchedLegacyAssignee()
    {
        var w = await Setup(); var other = await Setup(); var incident = await Create(w); await Review(w, incident);
        var report = (await Report(w.Owner, incident))!;
        var assignment = (await w.Owner.Client.GetFromJsonAsync<MaintenanceAssignment>($"{Orders}/assignment?locationId={w.Location}"))!;
        Assert.True(assignment.Available);
        Assert.Equal(w.Staff.Id, assignment.StaffId);
        var input = new WorkOrderAssign(report.Version, other.Staff.Id, "Synthetic outcome", DateTimeOffset.UtcNow.AddDays(2));
        Assert.Equal(HttpStatusCode.Conflict, (await Send(w.Owner, $"{Base}/{incident}/work-orders", input)).StatusCode);
        var auto = await Ok<IncidentCommandResult>(await Send(w.Owner, $"{Base}/{incident}/work-orders", input with { StaffId = null }));
        var order = (await Work(w.Owner, auto.WorkOrderId!.Value))!;
        Assert.Equal(w.Staff.Id, order.AssignedStaffId);
        Assert.Equal(report.Description, order.Description);
        var unassigned = await Setup(assigned: false); var unavailable = await Create(unassigned); await Review(unassigned, unavailable);
        var noStaff = (await unassigned.Owner.Client.GetFromJsonAsync<MaintenanceAssignment>($"{Orders}/assignment?locationId={unassigned.Location}"))!;
        Assert.False(noStaff.Available);
        Assert.Null(noStaff.StaffId);
        var state = (await Report(unassigned.Owner, unavailable))!;
        Assert.Equal(HttpStatusCode.Conflict, (await Send(unassigned.Owner, $"{Base}/{unavailable}/work-orders", input with { Version = state.Version, StaffId = null })).StatusCode);
    }

    [CompactPostgresFact]
    public async Task RevokedAssignmentRemainsOpenAndOwnerDirectCompletionNeedsOwnEvidence()
    {
        var w = await Setup(); var incident = await Create(w); await Review(w, incident); var work = await Assign(w, incident);
        var state = (await Work(w.Owner, work))!;
        Assert.Equal(HttpStatusCode.Forbidden, (await Send(w.Staff, $"{Orders}/{work}/revoke", new WorkOrderRevoke(state.Version, "Not allowed"))).StatusCode);
        var key = Guid.NewGuid(); var revoke = new WorkOrderRevoke(state.Version, "Owner takes responsibility");
        await Ok<IncidentCommandResult>(await Send(w.Owner, $"{Orders}/{work}/revoke", revoke, key));
        await Ok<IncidentCommandResult>(await Send(w.Owner, $"{Orders}/{work}/revoke", revoke, key));
        state = (await Work(w.Owner, work))!;
        Assert.Equal("Cancelled", state.Status); Assert.Equal("Revoked", state.ClosureKind);
        var report = (await Report(w.Owner, incident))!;
        Assert.Equal("InProgress", report.Status);
        Assert.Equal(HttpStatusCode.Conflict, (await Send(w.Owner, $"{Base}/{incident}/resolve", new IncidentDecision(report.Version, "No proof"))).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await Send(w.Owner, $"{Base}/{incident}/direct-completion", new DirectCompletion(report.Version, 0, "Fixed", [], "Fixed"))).StatusCode);
        var photo = await Upload(w.Owner, incident, IncidentEvidenceKind.Direct);
        report = (await Report(w.Owner, incident))!;
        await Ok<IncidentCommandResult>(await Send(w.Owner, $"{Base}/{incident}/direct-completion", new DirectCompletion(report.Version, 0, "Fixed", [photo], "Fixed")));
        Assert.Equal("Resolved", (await Report(w.Owner, incident))!.Status);
        var history = (await w.Owner.Client.GetFromJsonAsync<IncidentPage<IncidentActivityView>>($"{Orders}/{work}/history?pageSize=100"))!;
        Assert.Single(history.Items, h => h.Action == "work_order_revoked");
    }

    [CompactPostgresFact]
    public async Task RevokedWorkOrderCannotBeMistakenForCancelledWhenAnotherWorkOrderIsVerified()
    {
        var w = await Setup(); var incident = await Create(w); await Review(w, incident);
        var first = await Assign(w, incident); var revoked = await Assign(w, incident); var final = await Assign(w, incident);
        await ProposeAndStart(w, first); await ProposeAndStart(w, final);
        await Complete(w, incident, first); await Ok<IncidentCommandResult>(await Verify(w, first));
        var revokedState = (await Work(w.Owner, revoked))!;
        await Ok<IncidentCommandResult>(await Send(w.Owner, $"{Orders}/{revoked}/revoke",
            new WorkOrderRevoke(revokedState.Version, "Owner must still decide the remaining repair")));
        await Complete(w, incident, final); await Ok<IncidentCommandResult>(await Verify(w, final));
        var pendingOwnerDecision = (await Report(w.Owner, incident))!;
        Assert.Equal("InProgress", pendingOwnerDecision.Status);
        await Ok<IncidentCommandResult>(await Send(w.Owner, $"{Base}/{incident}/resolve",
            new IncidentDecision(pendingOwnerDecision.Version, "Owner đã kiểm tra lệnh bị thu hồi và xác nhận các công việc còn lại đã hoàn tất.")));
        Assert.Equal("Resolved", (await Report(w.Owner, incident))!.Status);
    }

    [CompactPostgresFact]
    public async Task CancelledOnlyWorkDoesNotAutoResolveAndAssetTracksOtherIncidents()
    {
        var w = await Setup(); var first = await Create(w); await Review(w, first); var work = await Assign(w, first); await ProposeAndStart(w, work);
        var second = await Create(w); await Review(w, second); var secondWork = await Assign(w, second);
        var secondState = (await Work(w.Owner, secondWork))!;
        await Ok<IncidentCommandResult>(await Send(w.Owner, $"{Orders}/{secondWork}/cancel", new IncidentDecision(secondState.Version, "Owner cancelled", AssetStatus: AssetStatus.Active, AssetCondition: "Still other repair")));
        Assert.Equal("InProgress", (await Report(w.Owner, second))!.Status);
        await using (var scope = fixture.Factory.Services.CreateAsyncScope())
            Assert.Equal(AssetStatus.UnderRepair, (await scope.ServiceProvider.GetFixturePersistence().Set<Asset>().SingleAsync(a => a.Id == w.Asset)).Status);
        var report = (await Report(w.Owner, second))!;
        await Ok<IncidentCommandResult>(await Send(w.Owner, $"{Base}/{second}/resolve", new IncidentDecision(report.Version, "Handled by original incident")));
        await Complete(w, first, work); await Ok<IncidentCommandResult>(await Verify(w, work));
        await using var final = fixture.Factory.Services.CreateAsyncScope();
        Assert.Equal(AssetStatus.Active, (await final.ServiceProvider.GetFixturePersistence().Set<Asset>().SingleAsync(a => a.Id == w.Asset)).Status);
    }

    [CompactPostgresFact]
    public async Task MultiplePhotosRetainOriginalBytesAndReplayDoesNotDuplicateEvidence()
    {
        var w = await Setup();
        var first = Image();
        using var larger = new Mat(640, 800, MatType.CV_8UC3, Scalar.Black);
        Cv2.ImEncode(".png", larger, out var second);
        var key = Guid.NewGuid();
        var result = await Ok<IncidentCommandResult>(await Submit(w.Tenant, w, key: key, photo: first, additionalPhotos: [second]));
        var incident = result.IncidentId!.Value;
        var replay = await Ok<IncidentCommandResult>(await Submit(w.Tenant, w, key: key, photo: first, additionalPhotos: [second]));
        Assert.Equal(incident, replay.IncidentId);
        var rows = (await w.Tenant.Client.GetFromJsonAsync<IncidentEvidenceView[]>($"{Base}/{incident}/evidence"))!;
        Assert.Equal(2, rows.Length);
        var originals = new List<byte[]>();
        foreach (var row in rows)
        {
            var path = $"{Base}/{incident}/evidence/{row.Id}";
            originals.Add(await w.Tenant.Client.GetByteArrayAsync(path));
            var response = await w.Tenant.Client.GetAsync(path + "?variant=thumbnail");
            response.EnsureSuccessStatusCode();
            Assert.Equal("image/jpeg", response.Content.Headers.ContentType!.MediaType);
            using var thumbnail = Cv2.ImDecode(await response.Content.ReadAsByteArrayAsync(), ImreadModes.Color);
            Assert.False(thumbnail.Empty());
            Assert.InRange(Math.Max(thumbnail.Width, thumbnail.Height), 1, 480);
        }
        Assert.Contains(originals, bytes => bytes.SequenceEqual(first));
        Assert.Contains(originals, bytes => bytes.SequenceEqual(second));
    }

    [CompactPostgresFact]
    public async Task FailedUploadRollsBackBusinessRowsAndDurableStagingCleansOrphan()
    {
        var w = await Setup(); fixture.Storage.FailWrites = true;
        try { Assert.Equal(HttpStatusCode.InternalServerError, (await Submit(w.Tenant, w, photo: Image(), additionalPhotos: [Image()])).StatusCode); }
        finally { fixture.Storage.FailWrites = false; }
        await using var scope = fixture.Factory.Services.CreateAsyncScope(); var db = scope.ServiceProvider.GetFixturePersistence();
        Assert.False(await db.Set<IncidentReport>().AnyAsync(r => r.LocationId == w.Location));
        var uploads = await db.Set<IncidentFileUpload>().Where(u => u.LocationId == w.Location).ToArrayAsync();
        Assert.Equal(2, uploads.Length);
        Assert.Contains(uploads, upload => fixture.Storage.Objects.ContainsKey(upload.ObjectKey));
        var runtime = scope.ServiceProvider.GetRequiredService<BHomePersistenceContext>();
        await IncidentFileCleanup.CleanupAsync(runtime, fixture.Storage, DateTimeOffset.UtcNow.AddHours(2), default);
        foreach (var upload in uploads)
        {
            Assert.False(fixture.Storage.Objects.ContainsKey(upload.ObjectKey));
            var deletedIntent = await runtime.Set<BHome.Domain.Billing.OperationalTask>().AsNoTracking().SingleAsync(r => r.Id == upload.Id);
            Assert.True(deletedIntent.TaskData.GetProperty("deleted").GetBoolean());
            Assert.True(deletedIntent.History.EnumerateArray().Last().GetProperty("deleted").GetBoolean());
        }
        var incident = await Create(w); var photo = await Upload(w.Tenant, incident, IncidentEvidenceKind.Report);
        await IncidentFileCleanup.CleanupAsync(runtime, fixture.Storage, DateTimeOffset.UtcNow.AddHours(2), default);
        Assert.Equal(HttpStatusCode.OK, (await w.Tenant.Client.GetAsync($"{Base}/{incident}/evidence/{photo}")).StatusCode);
    }

    [CompactPostgresFact]
    public async Task StaleCompetingVerificationAndCancellationHaveOneWinner()
    {
        var w = await Setup(); var incident = await Create(w); await Review(w, incident); var work = await Assign(w, incident);
        await ProposeAndStart(w, work); await Complete(w, incident, work); var state = (await Work(w.Owner, work))!;
        var responses = await Task.WhenAll(
            Send(w.Owner, $"{Orders}/{work}/verify", new WorkOrderVerification(state.Version)),
            Send(w.Owner, $"{Orders}/{work}/cancel", new IncidentDecision(state.Version, "Cancelled", AssetStatus: AssetStatus.NeedsRepair, AssetCondition: "Pending repair")));
        Assert.Single(responses, r => r.IsSuccessStatusCode); Assert.Single(responses, r => r.StatusCode == HttpStatusCode.Conflict);
        var final = (await Work(w.Owner, work))!;
        var expenses = (await w.Owner.Client.GetFromJsonAsync<ExpenseView[]>($"{Base}/{incident}/expenses"))!;
        Assert.Equal(final.Status == "Verified" ? 1 : 0, expenses.Length);
    }

    [CompactPostgresFact]
    public async Task InputScopeLimitsClassificationCancellationAndDuplicatesRejectInvalidPaths()
    {
        var w = await Setup(); var key = Guid.NewGuid();
        var created = await Ok<IncidentCommandResult>(await Submit(w.Tenant, w, key: key));
        Assert.Equal(created, await Ok<IncidentCommandResult>(await Submit(w.Tenant, w, key: key)));
        Assert.Equal(HttpStatusCode.Conflict, (await Submit(w.Tenant, w, key: key, description: "Different description")).StatusCode);
        var shortReport = await Ok<IncidentCommandResult>(await Submit(w.Tenant, w, description: "Leak"));
        Assert.Equal("Leak", (await Report(w.Owner, shortReport.IncidentId!.Value))!.Description);
        Assert.Equal(HttpStatusCode.BadRequest, (await Submit(w.Tenant, w, description: "   ")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await Submit(w.Tenant, w, photo: [1, 2, 3])).StatusCode);
        var report = (await Report(w.Owner, created.IncidentId!.Value))!;
        Assert.Equal(HttpStatusCode.BadRequest, (await Send(w.Owner, $"{Base}/{report.Id}/duplicate",
            new IncidentDecision(report.Version, "Duplicate", report.Id))).StatusCode);

        var unclassifiedIncident = await Create(w);
        var unclassifiedReport = (await Report(w.Owner, unclassifiedIncident))!;
        var unclassifiedWork = await Ok<IncidentCommandResult>(await Send(w.Owner, $"{Base}/{unclassifiedReport.Id}/work-orders",
            new WorkOrderAssign(unclassifiedReport.Version, w.Staff.Id, "Do work", DateTimeOffset.UtcNow.AddDays(1))));
        Assert.NotNull(unclassifiedWork.WorkOrderId);
        unclassifiedReport = (await Report(w.Owner, unclassifiedReport.Id))!;
        Assert.Null(unclassifiedReport.Type);
        Assert.Null(unclassifiedReport.Category);
        Assert.Equal("InProgress", unclassifiedReport.Status);
        await Review(w, unclassifiedReport.Id); unclassifiedReport = (await Report(w.Owner, unclassifiedReport.Id))!;
        Assert.Equal("Technical", unclassifiedReport.Type);
        Assert.Equal("Water", unclassifiedReport.Category);
        var tenantReport = (await Report(w.Tenant, unclassifiedReport.Id))!;
        Assert.Equal(HttpStatusCode.Forbidden, (await Send(w.Tenant, $"{Base}/{unclassifiedReport.Id}/cancel", new IncidentDecision(tenantReport.Version, "Changed mind"))).StatusCode);
        var duplicate = await Create(w); var dupState = (await Report(w.Owner, duplicate))!;
        await Ok<IncidentCommandResult>(await Send(w.Owner, $"{Base}/{duplicate}/duplicate", new IncidentDecision(dupState.Version, "Same issue", report.Id)));
        var foreign = await Setup(); Assert.Equal(HttpStatusCode.NotFound, (await Submit(w.Staff, w, asset: foreign.Asset)).StatusCode);
        var beforeReview = await Create(w); var before = (await Report(w.Tenant, beforeReview))!;
        await Ok<IncidentCommandResult>(await Send(w.Tenant, $"{Base}/{beforeReview}/cancel", new IncidentDecision(before.Version, "No longer needed")));
        Assert.Equal("Cancelled", (await Report(w.Tenant, beforeReview))!.Status);
        var limited = await Create(w);
        for (var i = 0; i < 5; i++) await Upload(w.Tenant, limited, IncidentEvidenceKind.Report);
        Assert.Equal(HttpStatusCode.Conflict, (await UploadResponse(w.Tenant, limited, IncidentEvidenceKind.Report, null, Image())).StatusCode);
        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, (await UploadResponse(w.Tenant, limited, IncidentEvidenceKind.Report, null, new byte[5_000_001])).StatusCode);
    }

    [CompactPostgresFact]
    public async Task DatabaseGuardsHistoryAndRejectsInvalidWorkState()
    {
        var w = await Setup(); var incident = await Create(w);
        await using var scope = fixture.Factory.Services.CreateAsyncScope(); var db = scope.ServiceProvider.GetFixturePersistence();
        await using var connection = new NpgsqlConnection(fixture.ConnectionString); await connection.OpenAsync();
        await using (var command = new NpgsqlCommand("UPDATE incident_reports SET history='[]'::jsonb WHERE id=@id", connection))
        { command.Parameters.AddWithValue("id", incident); Assert.Equal("P0001", (await Assert.ThrowsAsync<PostgresException>(() => command.ExecuteNonQueryAsync())).SqlState); }
        var history = await db.Set<IncidentActivity>().FirstAsync(a => a.IncidentId == incident); history.Note = "tampered";
        await Assert.ThrowsAsync<InvalidOperationException>(() => db.SaveChangesAsync()); db.ChangeTracker.Clear();
        var order = new MaintenanceWorkOrder
        {
            IncidentId = incident,
            LocationId = w.Location,
            RoomId = w.Room,
            AssignedStaffId = w.Staff.Id,
            Status = WorkOrderStatus.InProgress,
            ExpectedOutcome = "Invalid unapproved",
            TargetCompletionAt = DateTimeOffset.UtcNow
        };
        db.Add(order); var invalid = await Assert.ThrowsAsync<DbUpdateException>(() => db.SaveChangesAsync());
        Assert.Equal("23514", Assert.IsType<PostgresException>(invalid.InnerException).SqlState); db.ChangeTracker.Clear();
        Assert.True(await db.IsSchemaReadyAsync());
    }

    [CompactPostgresFact]
    public async Task NotificationFailureLeavesCommittedIncidentAndDeliveryCanReplayWithoutDoubleSend()
    {
        var w = await Setup(); var incident = await Create(w, emergency: true); Guid notification;
        await using (var scope = fixture.Factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetFixturePersistence();
            notification = await db.Set<IncidentNotification>().Where(n => n.IncidentId == incident && n.RecipientId == w.Owner.Id).Select(n => n.Id).SingleAsync();
            var handler = scope.ServiceProvider.GetServices<IBackgroundJobHandler>().Single(h => h.Name == "incident.notification");
            await Assert.ThrowsAsync<IntegrationUnavailableException>(() => handler.ExecuteAsync(new(Guid.NewGuid(), notification.ToString("N"), JsonSerializer.Serialize(new { NotificationId = notification })), default));
        }
        Assert.Equal("Submitted", (await Report(w.Tenant, incident))!.Status);
        var delivery = new RecordingProvider();
        using var host = fixture.Factory.WithWebHostBuilder(b => b.ConfigureTestServices(s => { s.RemoveAll<INotificationProvider>(); s.AddSingleton<INotificationProvider>(delivery); }));
        async Task Deliver()
        {
            await using var scope = host.Services.CreateAsyncScope(); var handler = scope.ServiceProvider.GetServices<IBackgroundJobHandler>().Single(h => h.Name == "incident.notification");
            await handler.ExecuteAsync(new(Guid.NewGuid(), notification.ToString("N"), JsonSerializer.Serialize(new { NotificationId = notification })), default);
        }
        await Task.WhenAll(Deliver(), Deliver(), Deliver()); Assert.Equal(1, delivery.Count);
        var notifications = (await w.Owner.Client.GetFromJsonAsync<IncidentPage<IncidentNotificationView>>($"{Base}/notifications?pageSize=100"))!;
        Assert.Equal("Delivered", Assert.Single(notifications.Items, n => n.Id == notification).DeliveryState);
    }
    private sealed class RecordingProvider : INotificationProvider
    {
        private int count; public int Count => count;
        public Task<string> DeliverAsync(NotificationDelivery delivery, CancellationToken cancellationToken)
        { Interlocked.Increment(ref count); Assert.DoesNotContain("cost", delivery.Parameters.Keys); return Task.FromResult("synthetic-reference"); }
    }

    [CompactPostgresFact]
    public async Task MultiRoleTenantCannotUseUnassignedStaffRoleToReadInternalWorkOrEvidence()
    {
        var w = await Setup(); var incident = await Create(w); await Review(w, incident); var work = await Assign(w, incident);
        var internalPhoto = await Upload(w.Staff, incident, IncidentEvidenceKind.Inspection, work);
        await using (var scope = fixture.Factory.Services.CreateAsyncScope())
        {
            var users = scope.ServiceProvider.GetRequiredService<UserManager<User>>();
            var tenant = (await users.FindByIdAsync(w.Tenant.Id.ToString()))!;
            Assert.True((await users.AddToRoleAsync(tenant, Roles.Staff)).Succeeded);
        }
        var loginResponse = await w.Tenant.Client.PostAsJsonAsync("/api/v1/auth/login", new { email = w.Tenant.Id.ToString("N") + "@example.invalid", password = Password });
        var login = await Ok<LoginResult>(loginResponse); w.Tenant.Client.DefaultRequestHeaders.Authorization = new("Bearer", login.AccessToken);
        Assert.Equal(HttpStatusCode.OK, (await w.Tenant.Client.GetAsync($"{Base}/{incident}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await w.Tenant.Client.GetAsync($"{Orders}/{work}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await w.Tenant.Client.GetAsync($"{Base}/{incident}/emergency-actions")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await w.Tenant.Client.GetAsync($"{Base}/{incident}/evidence/{internalPhoto}")).StatusCode);
        var history = (await w.Tenant.Client.GetFromJsonAsync<IncidentPage<IncidentActivityView>>($"{Base}/{incident}/history"))!;
        Assert.All(history.Items, h => { Assert.Null(h.DataJson); Assert.Null(h.ActorId); });
        var listing = (await w.Tenant.Client.GetFromJsonAsync<IncidentPage<WorkOrderView>>($"{Orders}?locationId={w.Location}"))!;
        Assert.Equal(0, listing.TotalCount); Assert.Empty(listing.Items);
        var maintenance = (await w.Tenant.Client.GetFromJsonAsync<IncidentPage<MaintenanceHistoryView>>($"{Orders}/maintenance-history?locationId={w.Location}"))!;
        Assert.Equal(0, maintenance.TotalCount); Assert.Empty(maintenance.Items);
        var ownReport = await Ok<IncidentCommandResult>(await Submit(w.Tenant, w));
        Assert.Equal("Submitted", (await Report(w.Tenant, ownReport.IncidentId!.Value))!.Status);
    }

    [CompactPostgresFact]
    public async Task ReportingLookupsExposeOnlyAssignedOrActiveTenancyRoomsAndAllowedAssets()
    {
        var w = await Setup(); var foreign = await Setup(); Guid otherRoomId; Guid commonAssetId;
        await using (var scope = fixture.Factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetFixturePersistence();
            var other = new Room { LocationId = w.Location, RoomNumber = "SYNTHETIC-OTHER" };
            var privateAsset = new Asset { LocationId = w.Location, RoomId = other.Id, Name = "Other Tenant asset", Category = "Synthetic", Condition = "Synthetic" };
            var common = new Asset { LocationId = w.Location, CommonArea = "Synthetic corridor", Name = "Common light", Category = "Synthetic", Condition = "Synthetic" };
            db.AddRange(other, privateAsset, common); await db.SaveChangesAsync(); otherRoomId = other.Id; commonAssetId = common.Id;
        }
        var rooms = (await w.Tenant.Client.GetFromJsonAsync<IncidentPage<IncidentReportingRoom>>($"{Base}/reporting-rooms?locationId={w.Location}"))!;
        Assert.Equal(w.Room, Assert.Single(rooms.Items).RoomId); Assert.Equal(1, rooms.TotalCount);
        var staffRooms = (await w.Staff.Client.GetFromJsonAsync<IncidentPage<IncidentReportingRoom>>($"{Base}/reporting-rooms?locationId={w.Location}"))!;
        Assert.Equal(2, staffRooms.TotalCount);
        var assets = (await w.Tenant.Client.GetFromJsonAsync<IncidentPage<IncidentReportingAsset>>($"{Base}/reporting-assets?locationId={w.Location}"))!;
        Assert.Equal(2, assets.TotalCount); Assert.Contains(assets.Items, a => a.AssetId == w.Asset); Assert.Contains(assets.Items, a => a.AssetId == commonAssetId);
        var hidden = (await w.Tenant.Client.GetFromJsonAsync<IncidentPage<IncidentReportingAsset>>($"{Base}/reporting-assets?roomId={otherRoomId}"))!;
        Assert.Equal(0, hidden.TotalCount);
        var foreignRooms = (await w.Staff.Client.GetFromJsonAsync<IncidentPage<IncidentReportingRoom>>($"{Base}/reporting-rooms?locationId={foreign.Location}"))!;
        Assert.Equal(0, foreignRooms.TotalCount);
        Assert.Equal(HttpStatusCode.Forbidden, (await w.Owner.Client.GetAsync($"{Base}/reporting-assets")).StatusCode);
        var report = await Create(w); await Review(w, report); var order = await Assign(w, report);
        var linked = (await w.Owner.Client.GetFromJsonAsync<IncidentPage<WorkOrderView>>($"{Orders}?incidentId={report}"))!;
        Assert.Equal(order, Assert.Single(linked.Items).Id);
    }

    [CompactPostgresFact]
    public async Task ProposalRevisionInvalidatesApprovalAndEvidenceCannotBeTakenFromAnotherWorkOrder()
    {
        var w = await Setup(); var incident = await Create(w); await Review(w, incident); var work = await Assign(w, incident);
        var second = await Assign(w, incident); var state = (await Work(w.Staff, work))!;
        await Ok<IncidentCommandResult>(await Send(w.Staff, $"{Orders}/{work}/proposal", new RepairProposal(state.Version, "Inspection", "Solution", 30, 100000, [])));
        state = (await Work(w.Owner, work))!;
        Assert.Equal(HttpStatusCode.BadRequest, (await Send(w.Owner, $"{Orders}/{work}/plan-decision", new { version = state.Version, reason = "Missing decision" })).StatusCode);
        await Ok<IncidentCommandResult>(await Send(w.Owner, $"{Orders}/{work}/plan-decision", new PlanDecision(state.Version, true)));
        state = (await Work(w.Staff, work))!;
        await Ok<IncidentCommandResult>(await Send(w.Staff, $"{Orders}/{work}/proposal", new RepairProposal(state.Version, "Revised inspection", "Revised solution", 40, 100000, [])));
        state = (await Work(w.Staff, work))!; Assert.False(state.PlanApproved);
        Assert.Equal(HttpStatusCode.Conflict, (await Send(w.Staff, $"{Orders}/{work}/start", new WorkOrderAction(state.Version))).StatusCode);
        await Ok<IncidentCommandResult>(await Send(w.Owner, $"{Orders}/{work}/plan-decision", new PlanDecision(state.Version, false, "Revise again")));
        Assert.Equal("Assigned", (await Work(w.Staff, work))!.Status);
        await ProposeAndStart(w, work); await ProposeAndStart(w, second);
        var foreign = await Upload(w.Staff, incident, IncidentEvidenceKind.Completion, second);
        state = (await Work(w.Staff, work))!;
        Assert.Equal(HttpStatusCode.BadRequest, (await Send(w.Staff, $"{Orders}/{work}/submit",
            new WorkOrderCompletionSubmission(state.Version, "Completed", 100000m, null, "Fixed", AssetStatus.Active, [foreign]))).StatusCode);
        var completionPhoto = await Upload(w.Staff, incident, IncidentEvidenceKind.Completion, work);
        state = (await Work(w.Staff, work))!;
        Assert.Equal(HttpStatusCode.BadRequest, (await Send(w.Staff, $"{Orders}/{work}/submit",
            new { version = state.Version, result = "Missing amount", evidenceIds = new[] { completionPhoto }, assetCondition = "Fixed", assetStatus = AssetStatus.Active })).StatusCode);
        foreach (var cost in new[] { -1m, 0.5m })
            Assert.Equal(HttpStatusCode.BadRequest, (await Send(w.Staff, $"{Orders}/{work}/submit",
                new WorkOrderCompletionSubmission(state.Version, "Invalid amount", cost, "Variance", "Fixed", AssetStatus.Active, [completionPhoto]))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await Send(w.Staff, $"{Orders}/{work}/submit",
            new WorkOrderCompletionSubmission(state.Version, "Missing asset outcome", 100000m, null, null, null, [completionPhoto]))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await Send(w.Staff, $"{Orders}/{work}/submit",
            new WorkOrderCompletionSubmission(state.Version, "Missing variance reason", 90000m, null, "Fixed", AssetStatus.Active, [completionPhoto]))).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await Send(w.Staff, $"{Orders}/{work}/submit",
            new WorkOrderCompletionSubmission(state.Version, "Over approved estimate", 200000m, "Variance supplied", "Fixed", AssetStatus.Active, [completionPhoto]))).StatusCode);
        await Ok<IncidentCommandResult>(await Send(w.Staff, $"{Orders}/{work}/submit",
            new WorkOrderCompletionSubmission(state.Version, "Completed", 100000m, null, "Fixed", AssetStatus.Active, [completionPhoto])));
        state = (await Work(w.Owner, work))!;
        Assert.Equal(HttpStatusCode.BadRequest, (await Send(w.Owner, $"{Orders}/{work}/verify",
            new { version = state.Version, actualCost = 100000, result = "Owner override", assetCondition = "Fixed", assetStatus = AssetStatus.Active })).StatusCode);
        var rework = new WorkOrderRework(state.Version, "Owner authorizes a revised repair cap after rework",
            "Updated proposal repair description", "Complete the revised repair scope", DateTimeOffset.UtcNow.AddDays(4), 200000m);
        await Ok<IncidentCommandResult>(await Send(w.Owner, $"{Orders}/{work}/rework", rework));
        var revisedPhoto = await Upload(w.Staff, incident, IncidentEvidenceKind.Completion, work);
        state = (await Work(w.Staff, work))!;
        Assert.Equal(HttpStatusCode.Conflict, (await SubmitCompletion(w, work, revisedPhoto, 200001m, "Over revised cap")).StatusCode);
        await Ok<IncidentCommandResult>(await SubmitCompletion(w, work, revisedPhoto, 200000m));
        await Ok<IncidentCommandResult>(await Verify(w, work));
    }

    [CompactPostgresFact]
    public async Task PropertyApiCannotOverrideAssetWhileWorkIsAssigned()
    {
        var w = await Setup(); var incident = await Create(w); await Review(w, incident); await Assign(w, incident);
        var asset = (await w.Owner.Client.GetFromJsonAsync<BHome.Application.PropertyManagement.AssetDto>($"/api/v1/assets/{w.Asset}"))!;
        var input = new BHome.Application.PropertyManagement.AssetWrite(w.Location, w.Room, null, null, asset.Name, asset.Category,
            "Bypassed", AssetStatus.Active, asset.Version, "Attempted manual change");
        Assert.Equal(HttpStatusCode.Conflict, (await w.Owner.Client.PutAsJsonAsync($"/api/v1/assets/{w.Asset}", input)).StatusCode);
    }

    [CompactPostgresFact]
    public async Task CommonAreaUsesActiveResidenceAndMissingStaffRemainsVisibleToOwner()
    {
        var w = await Setup(false);
        async Task<HttpResponseMessage> CommonArea()
        {
            using var content = new MultipartFormDataContent();
            content.Add(new StringContent(w.Location.ToString()), "locationId"); content.Add(new StringContent("Synthetic corridor"), "commonArea");
            content.Add(new StringContent("Normal"), "severity"); content.Add(new StringContent("Synthetic common area issue"), "description");
            using var request = new HttpRequestMessage(HttpMethod.Post, Base) { Content = content };
            request.Headers.Add("Idempotency-Key", Guid.NewGuid().ToString()); return await w.Tenant.Client.SendAsync(request);
        }
        var created = await Ok<IncidentCommandResult>(await CommonArea()); var report = (await Report(w.Owner, created.IncidentId!.Value))!;
        Assert.Null(report.RoomId); Assert.False(report.StaffAvailable); await Review(w, report.Id);
        report = (await Report(w.Owner, report.Id))!;
        Assert.Equal(HttpStatusCode.Conflict, (await Send(w.Owner, $"{Base}/{report.Id}/work-orders", new WorkOrderAssign(report.Version, w.Staff.Id, "Expected", DateTimeOffset.UtcNow.AddDays(1)))).StatusCode);
        await using var scope = fixture.Factory.Services.CreateAsyncScope(); var db = scope.ServiceProvider.GetFixturePersistence();
        (await db.Set<ContractResident>().SingleAsync(r => r.ContractId == w.Contract)).ResidenceFrom = Today.AddDays(1);
        await db.SaveChangesAsync();
        Assert.Equal(HttpStatusCode.NotFound, (await CommonArea()).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await UploadResponse(w.Tenant, report.Id, IncidentEvidenceKind.Report, null, Image())).StatusCode);
    }

    [CompactPostgresFact]
    public async Task ConcurrentAddingWorkAndFinalVerificationNeverCloseWithOpenWork()
    {
        var w = await Setup(); var incident = await Create(w); await Review(w, incident); var work = await Assign(w, incident);
        await ProposeAndStart(w, work); await Complete(w, incident, work);
        var state = (await Work(w.Owner, work))!; var report = (await Report(w.Owner, incident))!;
        var results = await Task.WhenAll(
            Send(w.Owner, $"{Orders}/{work}/verify", new WorkOrderVerification(state.Version)),
            Send(w.Owner, $"{Base}/{incident}/work-orders", new WorkOrderAssign(report.Version, w.Staff.Id, "Additional work", DateTimeOffset.UtcNow.AddDays(1))));
        Assert.True(results[0].IsSuccessStatusCode);
        Assert.True(results[1].IsSuccessStatusCode || results[1].StatusCode == HttpStatusCode.Conflict);
        report = (await Report(w.Owner, incident))!;
        await using var scope = fixture.Factory.Services.CreateAsyncScope(); var db = scope.ServiceProvider.GetFixturePersistence();
        var open = await db.Set<MaintenanceWorkOrder>().AnyAsync(w => w.IncidentId == incident && w.Status != WorkOrderStatus.Verified && w.Status != WorkOrderStatus.Cancelled);
        Assert.Equal(open ? "InProgress" : "Resolved", report.Status);
    }

    [CompactPostgresFact]
    public async Task NativeIncidentSchemaHasOnlyReviewedTablesAndNoLegacyTables()
    {
        await using var connection = new NpgsqlConnection(fixture.ConnectionString); await connection.OpenAsync();
        await using var count = new NpgsqlCommand("SELECT count(*) FROM pg_tables WHERE schemaname='public'", connection);
        Assert.Equal(28L, await count.ExecuteScalarAsync());
        await using var advance = new NpgsqlCommand("SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename LIKE 'advance_rent_%' ORDER BY tablename", connection);
        var advanceTables = new List<string>();
        await using (var reader = await advance.ExecuteReaderAsync())
            while (await reader.ReadAsync()) advanceTables.Add(reader.GetString(0));
        Assert.Equal(BHome.IntegrationTests.Compact24.AdvanceRentSchemaTables.Names.Order(StringComparer.Ordinal), advanceTables);
        await using var legacy = new NpgsqlCommand("SELECT count(*) FROM pg_tables WHERE schemaname='public' AND tablename IN ('IncidentReports','MaintenanceWorkOrders','IncidentActivities','__EFMigrationsHistory')", connection);
        Assert.Equal(0L, await legacy.ExecuteScalarAsync());
    }

    [CompactPostgresFact]
    public async Task ExpiredStaffDoesNotReceiveQueuedDeliveryAndSwaggerDescribesMultipartAndBinaryBodies()
    {
        var w = await Setup(); var incident = await Create(w, w.Staff, true); Guid notification;
        await using (var scope = fixture.Factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetFixturePersistence();
            var users = scope.ServiceProvider.GetRequiredService<UserManager<User>>();
            Assert.True((await users.AddToRoleAsync((await users.FindByIdAsync(w.Staff.Id.ToString()))!, Roles.Tenant)).Succeeded);
            notification = await db.Set<IncidentNotification>().Where(n => n.IncidentId == incident && n.RecipientId == w.Staff.Id).Select(n => n.Id).SingleAsync();
            foreach (var assignment in await db.StaffLocationAssignments.Where(a => a.LocationId == w.Location).ToArrayAsync())
                db.Entry(assignment).Property(a => a.EndDate).CurrentValue = Today.AddDays(-1);
            await db.SaveChangesAsync();
            var handler = scope.ServiceProvider.GetServices<IBackgroundJobHandler>().Single(h => h.Name == "incident.notification");
            await handler.ExecuteAsync(new(Guid.NewGuid(), notification.ToString("N"), JsonSerializer.Serialize(new { NotificationId = notification })), default);
            Assert.Equal("Suppressed", (await db.Set<IncidentNotification>().SingleAsync(n => n.Id == notification)).DeliveryState);
        }
        using var development = fixture.Factory.WithWebHostBuilder(b => b.UseEnvironment("Development"));
        using var client = development.CreateClient();
        using var swagger = JsonDocument.Parse(await client.GetStringAsync("/swagger/v1/swagger.json"));
        var paths = swagger.RootElement.GetProperty("paths"); var submit = paths.GetProperty(Base).GetProperty("post");
        Assert.True(submit.GetProperty("requestBody").GetProperty("content").TryGetProperty("multipart/form-data", out _));
        Assert.True(submit.GetProperty("responses").TryGetProperty("201", out _));
        Assert.Contains(submit.GetProperty("parameters").EnumerateArray(), p => p.GetProperty("name").GetString() == "Idempotency-Key" && p.GetProperty("required").GetBoolean());
        var upload = paths.GetProperty(Base + "/{id}/evidence").GetProperty("put");
        Assert.Equal("binary", upload.GetProperty("requestBody").GetProperty("content").GetProperty("image/png").GetProperty("schema").GetProperty("format").GetString());
    }
}
