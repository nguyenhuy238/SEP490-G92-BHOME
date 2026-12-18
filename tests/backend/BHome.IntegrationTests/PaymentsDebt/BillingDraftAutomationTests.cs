using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using BHome.Application.Billing;
using BHome.Application.Contracts;
using BHome.Application.Ocr;
using BHome.Domain.Billing;
using BHome.Domain.PropertyManagement;
using BHome.Domain.TenantContracts;
using BHome.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
namespace BHome.IntegrationTests.PaymentsDebt;
public sealed partial class PaymentLedgerTests
{
    internal async Task ContractServiceCoverageUsesActualRangeAcrossScheduledInvoiceMonths(bool calendarOverlap)
    {
        var w = await Setup();
        await using var scope = fixture.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetFixturePersistence();
        var usageStart = CurrentPeriod().AddMonths(-1).AddDays(24);
        var usageEnd = CurrentPeriod().AddDays(23);
        var schedule = new BillingSchedule { PartialMonth = PartialMonthRule.FullMonth };
        var storedPolicy = new BillingPolicy
        {
            LocationId = w.Location,
            RoomId = w.Room,
            Category = ChargeCategory.ServiceFee,
            ChargeCode = "CLEANING",
            Name = "Synthetic cleaning",
            Method = ChargingMethod.FixedPerRoomPerMonth,
            Rate = 150000m,
            EffectiveFrom = usageStart
        };
        db.Add(storedPolicy); await db.SaveChangesAsync();
        var policy = new BHome.Application.PropertyManagement.PolicyDto(storedPolicy.Id, w.Location, w.Room,
            ChargeCategory.ServiceFee, "CLEANING", "Synthetic cleaning", ChargingMethod.FixedPerRoomPerMonth, 150000m, usageStart, null, 1);
        var people = PersonMonthOccupancy.ForRoomCapacity(3, usageEnd.DayNumber - usageStart.DayNumber + 1);
        var priced = calendarOverlap
            ? FixedChargeCalculation.Calculate(CurrentPeriod().AddMonths(-1), policy, schedule, "signed", DateTime.DaysInMonth(usageStart.Year, usageStart.Month), [], people)
            : FixedChargeCalculation.CalculateContractService(usageStart, usageEnd, policy, schedule, "signed", [], people);
        var invoice = new Invoice
        {
            RoomId = w.Room,
            LocationId = w.Location,
            RepresentativeContractId = w.Contract,
            RepresentativeTenantUserId = w.Tenants[0],
            BillingPeriod = CurrentPeriod(),
            Total = 150000m,
            CreatedByUserId = w.Owner,
            ScheduleSnapshot = JsonSerializer.Serialize(schedule),
            ScheduledFinalDate = CurrentPeriod(),
            DueDate = CurrentPeriod().AddMonths(1),
            Recipients = [new InvoiceRecipient { TenantUserId = w.Tenants[0] }],
            Lines = [new InvoiceItem { Category = ChargeCategory.ServiceFee, ChargeCode = policy.ChargeCode,
                Name = policy.Name, Rate = policy.Rate, Quantity = 1, Amount = 150000m, RateDate = usageStart,
                PolicyId = policy.Id, PolicyVersion = policy.Version, OccupiedDays = priced.Source.OccupiedDays,
                PeriodDays = priced.Source.PeriodDays,
                UtilityCalculationSnapshot = JsonSerializer.Serialize(new { kind = "FixedChargeCoverage/v1", source = priced.Source }) }]
        };
        db.Add(invoice); await db.SaveChangesAsync();
        var repository = scope.ServiceProvider.GetRequiredService<IInvoiceRepository>();
        await repository.WithRoomLockAsync(w.Room, async () =>
        {
            var current = (await repository.ForPeriodAsync(w.Room, CurrentPeriod(), default))!;
            current.Status = InvoiceStatus.Final; current.Version++; current.FinalizedAt = DateTimeOffset.UtcNow;
            current.FinalizedByUserId = w.Owner; return true;
        }, default);
        var coverage = await scope.ServiceProvider.GetRequiredService<IFixedChargeCoverage>()
            .ReadAsync(w.Room, usageStart, policy.ChargeCode, default);
        Assert.Single(coverage);
        var next = FixedChargeCalculation.CalculateContractService(usageStart, usageEnd, policy, schedule, "signed", coverage, people);
        if (calendarOverlap)
        {
            Assert.Null(next.Amount);
            Assert.Contains("fixed_charge_policy_changed", next.MissingInputs);
        }
        else { Assert.Equal(0m, next.Amount); Assert.Empty(next.MissingInputs); }
    }
    [Theory]
    [InlineData(0, false)]
    [InlineData(1, true)]
    [InlineData(5, true)]
    [InlineData(6, false)]
    public async Task ContractBillingKeepsConfiguredScheduleAndUsesSignedAnniversaryRanges(int offset, bool expected)
    {
        var (w, plan, _) = await MeterWorkspace();
        var anchor = CurrentPeriod().AddMonths(-offset).AddDays(24);
        await using (var scope = fixture.Factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetFixturePersistence();
            foreach (var contract in await db.Set<Contract>().Include(c => c.Residents).Where(c => c.RoomId == w.Room).ToArrayAsync())
            {
                contract.StartDate = anchor;
                contract.EndDate = anchor.AddMonths(6).AddDays(-1);
                foreach (var resident in contract.Residents) resident.ResidenceFrom = anchor;
            }
            await db.SaveChangesAsync();
        }
        await AddAutomationRates(w);
        await RunMeter(w);
        await RunPhase(w, "Draft");
        using var owner = await Client(w.Owner);
        Guid? invoiceId;
        OperationalTask[] tasks;
        await using (var scope = fixture.Factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetFixturePersistence();
            tasks = await db.Set<OperationalTask>().Where(t => t.AutomationPlanId == plan.Id).ToArrayAsync();
            invoiceId = await db.Set<Invoice>().Where(i => i.RoomId == w.Room && i.BillingPeriod == CurrentPeriod())
                .Select(i => (Guid?)i.Id).SingleOrDefaultAsync();
        }
        Assert.Equal(expected ? 2 : 0, tasks.Length);
        Assert.Equal(expected, invoiceId.HasValue);
        if (!expected)
        {
            Assert.Equal(HttpStatusCode.Conflict, (await owner.PostAsJsonAsync("/api/v1/invoices/drafts", new DraftInvoiceInput(w.Room, CurrentPeriod()))).StatusCode);
            using var scheduleTenant = await Client(w.Tenants[0]);
            Assert.Empty((await scheduleTenant.GetFromJsonAsync<TenantInvoicePeriodView>("/api/v1/invoices/current-period"))!.DraftDates);
            return;
        }
        Assert.All(tasks, task => Assert.Equal(CurrentPeriod(), task.ReadingDate));
        if (offset == 1)
        {
            await using var scope = fixture.Factory.Services.CreateAsyncScope();
            var repository = scope.ServiceProvider.GetRequiredService<IInvoiceRepository>();
            await repository.WithRoomLockAsync(w.Room, async () =>
            {
                var draft = (await repository.ForPeriodAsync(w.Room, CurrentPeriod(), default))!;
                var oldSchedule = JsonSerializer.Deserialize<BillingSchedule>(draft.ScheduleSnapshot)!;
                oldSchedule.ContractPeriod = null;
                draft.ScheduleSnapshot = JsonSerializer.Serialize(oldSchedule);
                draft.Version++;
                return true;
            }, default);
        }
        foreach (var task in tasks)
        {
            var initial = await owner.PostAsJsonAsync("/api/v1/capture/meter-tasks", new MeterTaskInput(task.MeterId!.Value,
                ReadingPurpose.Initial, CurrentPeriod().AddDays(-1), null));
            initial.EnsureSuccessStatusCode();
            await ConfirmSyntheticTask(w, (await initial.Content.ReadFromJsonAsync<IdResult>())!.Id, 100);
            await ConfirmSyntheticTask(w, task.Id, 110);
        }
        await RunPhase(w, "Draft");
        var invoice = (await owner.GetFromJsonAsync<InvoiceView>($"/api/v1/invoices/{invoiceId}"))!;
        var period = Assert.IsType<ContractBillingPeriod>(invoice.ContractPeriod);
        Assert.Equal(offset + 1, period.Month);
        Assert.Equal(anchor.AddMonths(offset), period.RentStart);
        Assert.Equal(anchor.AddMonths(offset + 1).AddDays(-1), period.RentEnd);
        Assert.Equal(anchor.AddMonths(offset - 1), period.UsageStart);
        Assert.Equal(period.RentStart.AddDays(-1), period.UsageEnd);
        Assert.Empty(invoice.MissingInputs);
        Assert.Equal(100050m, invoice.Total);
        Assert.Equal(100000m, Assert.Single(invoice.Lines, l => l.Category == "Rent").Amount);
        Assert.Equal(20m, Assert.Single(invoice.Lines, l => l.Category == "Electricity").Amount);
        Assert.Equal(30m, Assert.Single(invoice.Lines, l => l.Category == "Water").Amount);
        await RunMeter(w); await RunPhase(w, "Draft");
        Assert.Equal(invoice.Version, (await owner.GetFromJsonAsync<InvoiceView>($"/api/v1/invoices/{invoiceId}"))!.Version);
        using var tenant = await Client(w.Tenants[0]);
        Assert.Equal(period, (await tenant.GetFromJsonAsync<InvoiceView>($"/api/v1/invoices/{invoiceId}"))!.ContractPeriod);
    }
    private async Task<BillingAutomationExecution?> RunPhase(Workspace w, string phase)
    { using var owner = await Client(w.Owner); var r = await owner.PostAsJsonAsync("/api/v1/billing-automation/run-now", new BillingRunInput(w.Location, CurrentPeriod(), phase)); r.EnsureSuccessStatusCode(); return r.StatusCode == HttpStatusCode.NoContent ? null : await r.Content.ReadFromJsonAsync<BillingAutomationExecution>(); }
    private async Task AddAutomationRates(Workspace w)
    {
        await using var s = fixture.Factory.Services.CreateAsyncScope(); var db = s.ServiceProvider.GetFixturePersistence();
        var policies = new[] { (ChargeCategory.Rent, "RENT", 100000m), (ChargeCategory.Electricity, "ELECTRICITY", 2m), (ChargeCategory.Water, "WATER", 3m) }
            .Select(p => new BillingPolicy { LocationId = w.Location, Category = p.Item1, ChargeCode = p.Item2, Name = "Synthetic automation " + p.Item2, Rate = p.Item3, Method = p.Item1 == ChargeCategory.Rent ? ChargingMethod.FixedPerRoomPerMonth : ChargingMethod.Metered, EffectiveFrom = CurrentPeriod().AddMonths(-1) }).ToArray();
        db.AddRange(policies);
        foreach (var c in await db.Set<Contract>().Include(c => c.Residents).Where(c => c.RoomId == w.Room).ToArrayAsync())
        {
            var charges = policies.Select(p => new HoldingPriceCharge(p.Id, p.ChargeCode, (int)p.Category, (int)p.Method, p.Category == ChargeCategory.Rent ? c.RentAmount : p.Rate, p.EffectiveFrom, p.EffectiveTo, p.Version) { Name = p.Name }).ToArray();
            c.AgreedPriceSnapshot = JsonSerializer.Serialize(new HoldingPriceSnapshot(c.RentAmount, c.RequiredDeposit, c.StartDate, c.EndDate, default, "SyntheticSigned", DateTimeOffset.UtcNow, charges) { SnapshotVersion = 1 });
            c.SnapshotHashOrEmpty = ContractDocumentSnapshot.Hash(new ContractDocument(c.Id, c.RoomId, c.OwnerSignerId, c.TenantUserId!.Value, c.RepresentativeResidentId, c.Residents.Select(r => r.ResidentId).Order().ToArray(), c.StartDate, c.EndDate, c.RentAmount, c.RequiredDeposit, c.HoldingContractId, c.AppliedHoldingDeposit, c.Terms, c.SnapshotHashOrEmpty) { AgreedCharges = charges });
        }
        await db.SaveChangesAsync();
    }
    [Fact]
    public async Task DraftJobRequiresSharedRepresentativeAndPreservesApprovedCorrectionOnReplay()
    {
        var (w, p, _) = await MeterWorkspace(); await AddAutomationRates(w); using var owner = await Client(w.Owner); using var tenant = await Client(w.Tenants[0]);
        var generated = (await RunPhase(w, "Draft"))!; Assert.DoesNotContain("representative_selection_required", generated.ExceptionsJson);
        await Task.WhenAll(RunPhase(w, "Draft"), RunPhase(w, "Draft"));
        InvoiceView draft; await using (var s = fixture.Factory.Services.CreateAsyncScope()) { var db = s.ServiceProvider.GetFixturePersistence(); Assert.Equal(1, await db.Set<Invoice>().CountAsync(i => i.RoomId == w.Room && i.BillingPeriod == CurrentPeriod())); var invoice = await db.Set<Invoice>().SingleAsync(i => i.RoomId == w.Room && i.BillingPeriod == CurrentPeriod()); draft = (await owner.GetFromJsonAsync<InvoiceView>($"/api/v1/invoices/{invoice.Id}"))!; Assert.Equal(p.Id, invoice.AutomationPlanId); Assert.Equal(3, await db.Set<InvoiceRecipient>().CountAsync(r => r.InvoiceId == invoice.Id)); }
        Assert.Equal("Draft", draft.Status); Assert.Contains("confirmed_reading_Electricity", draft.MissingInputs); Assert.DoesNotContain(draft.Lines, l => l.MeterReadingId != null);
        Assert.Equal(CurrentPeriod(), draft.ContractPeriod!.RentStart);
        var request = await Post(tenant, $"/api/v1/invoices/{draft.Id}/adjustment-requests", new AdjustmentSubmit(draft.Lines.Single(l => l.ChargeCode == "RENT").Id, 90000, "Synthetic draft rent correction", [], draft.Version)); request.EnsureSuccessStatusCode(); var adjustment = (await request.Content.ReadFromJsonAsync<AdjustmentView>())!;
        (await Post(owner, $"/api/v1/invoice-adjustments/{adjustment.Id}/approve", new AdjustmentDecisionInput(1, draft.Version, 0, 90000, "RENT", "Owner checked synthetic correction", true))).EnsureSuccessStatusCode();
        var before = (await owner.GetFromJsonAsync<InvoiceView>($"/api/v1/invoices/{draft.Id}"))!; await RunPhase(w, "Draft"); var after = (await tenant.GetFromJsonAsync<InvoiceView>($"/api/v1/invoices/{draft.Id}"))!;
        Assert.Equal(before.Version, after.Version); Assert.Equal(before.Total, after.Total); Assert.Equal(90000, after.Lines.Single(l => l.ChargeCode == "RENT").Amount); Assert.Equal(adjustment.Id, after.Lines.Single(l => l.ChargeCode == "RENT").CorrectionRequestId);
    }
    [Fact]
    public async Task ManualAndAutomaticDraftRaceKeepsOneRoomInvoiceAndNoUnconfirmedOcrCharge()
    {
        var (w, _, _) = await MeterWorkspace(); await AddAutomationRates(w); await RunMeter(w); using var owner = await Client(w.Owner);
        (await owner.PutAsJsonAsync("/api/v1/billing-automation/representative", new BillingRepresentativeInput(w.Room, CurrentPeriod(), w.Contract, 0))).EnsureSuccessStatusCode();
        await using (var s = fixture.Factory.Services.CreateAsyncScope()) { var db = s.ServiceProvider.GetFixturePersistence(); await db.Set<OperationalTask>().Where(t => t.BillingRoomId == w.Room).ExecuteUpdateAsync(v => v.SetProperty(t => t.OcrProposedValue, 999)); }
        var manual = owner.PostAsJsonAsync("/api/v1/invoices/drafts", new DraftInvoiceInput(w.Room, CurrentPeriod(), w.Contract)); var automated = RunPhase(w, "Draft"); await Task.WhenAll(manual, automated); (await manual).EnsureSuccessStatusCode();
        var invoice = (await (await manual).Content.ReadFromJsonAsync<InvoiceView>())!; Assert.Equal(100000, invoice.Total); Assert.DoesNotContain(invoice.Lines, l => l.Category is "Electricity" or "Water");
        foreach (var tenantId in w.Tenants) { using var tenant = await Client(tenantId); Assert.Equal(HttpStatusCode.OK, (await tenant.GetAsync($"/api/v1/invoices/{invoice.Id}")).StatusCode); }
        await using var scope = fixture.Factory.Services.CreateAsyncScope(); Assert.Equal(1, await scope.ServiceProvider.GetFixturePersistence().Set<Invoice>().CountAsync(i => i.RoomId == w.Room && i.BillingPeriod == CurrentPeriod()));
    }
}
