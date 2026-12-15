using System.Net;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using BHome.Application.Contracts;
using BHome.Application.PaymentsDebt;
using BHome.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace BHome.IntegrationTests.Contracts;

public sealed partial class MainDraftApiTests
{
    internal async Task LegacyUnsignedDraftPreviewsSixMonthsAndRequiresSaveBeforeSigning()
    {
        var w = await Setup();
        var start = new DateOnly(2026, 12, 10);
        var end = new DateOnly(2027, 6, 9);
        // Keep effective configuration independent of the date the suite runs.
        if (start < Today) { start = Today.AddMonths(1); end = start.AddMonths(6).AddDays(-1); }
        var draft = await Save(w, Input(w) with { StartDate = start, EndDate = end });
        string legacySnapshot;
        await using (var scope = fixture.Factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetFixturePersistence();
            var c = await db.Set<BHome.Domain.TenantContracts.Contract>().SingleAsync(c => c.Id == draft.Id);
            var data = scope.ServiceProvider.GetRequiredService<IMainDraftData>();
            var state = data.Unprotect(c);
            var price = JsonNode.Parse(c.AgreedPriceSnapshot)!.AsObject();
            price.Remove("RentPeriodVersion"); price.Remove("RentCycleAnchor"); price.Remove("RentCycleId");
            c.AgreedPriceSnapshot = legacySnapshot = price.ToJsonString();
            state = state with { RentCycle = null, Input = state.Input with { RentPaymentPeriods = 7 } };
            c.DraftMetadata = data.Protect(c, state);
            c.SnapshotHashOrEmpty = MainDraftService.Snapshot(c, state);
            await db.SaveChangesAsync();
            var runtime = scope.ServiceProvider.GetRequiredService<BHomePersistenceContext>();
            await using var transaction = await runtime.Database.BeginTransactionAsync();
            await scope.ServiceProvider.GetRequiredService<IAdvanceRentPayments>().RegisterAsync(c, 7, default);
            await transaction.CommitAsync();
        }

        var preview = (await w.Staff.GetFromJsonAsync<MainDraftView>($"{Root}/{draft.Id}"))!;
        Assert.Equal(6, preview.Input.RentPaymentPeriods);
        Assert.Contains("rent_periods_save_again", preview.Preparation.Blockers);
        Assert.Null(preview.Preparation.InitialFinancialSummary);
        Assert.Equal(2, preview.Preparation.AdvanceRent!.RentPeriodVersion);
        Assert.Equal(6, preview.Preparation.AdvanceRent.MaxPeriods);
        Assert.Equal(end, preview.Preparation.AdvanceRent.Periods[^1].EndDate);
        await using (var scope = fixture.Factory.Services.CreateAsyncScope())
        {
            var c = await scope.ServiceProvider.GetFixturePersistence().Set<BHome.Domain.TenantContracts.Contract>().SingleAsync(c => c.Id == draft.Id);
            Assert.True(JsonNode.DeepEquals(JsonNode.Parse(legacySnapshot), JsonNode.Parse(c.AgreedPriceSnapshot)));
            Assert.Equal(7, scope.ServiceProvider.GetRequiredService<IMainDraftData>().Unprotect(c).Input.RentPaymentPeriods);
        }

        foreach (var endpoint in new[] { "documents", "signing-review" })
        {
            var response = await w.Staff.PostAsync($"{Root}/{draft.Id}/{endpoint}", null);
            Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
            Assert.Contains("rent_periods_save_again", await response.Content.ReadAsStringAsync());
        }
        var url = $"{Root}/preparation?roomId={w.Room}&representativeResidentId={w.Resident}&residentIds={w.Resident}&effectiveOn={start:yyyy-MM-dd}&endDate={end:yyyy-MM-dd}&contractId={draft.Id}";
        Assert.Equal(HttpStatusCode.BadRequest, (await w.Staff.GetAsync(url + "&rentPaymentPeriods=7")).StatusCode);
        using var invalid = new HttpRequestMessage(HttpMethod.Put, $"{Root}/{draft.Id}")
        {
            Content = JsonContent.Create(preview.Input with { RentPaymentPeriods = 7, ExpectedVersion = preview.Version })
        };
        invalid.Headers.Add("Idempotency-Key", Guid.NewGuid().ToString());
        Assert.Equal(HttpStatusCode.BadRequest, (await w.Staff.SendAsync(invalid)).StatusCode);

        using var save = new HttpRequestMessage(HttpMethod.Put, $"{Root}/{draft.Id}")
        {
            Content = JsonContent.Create(preview.Input with { ExpectedVersion = preview.Version })
        };
        save.Headers.Add("Idempotency-Key", Guid.NewGuid().ToString());
        var saved = await w.Staff.SendAsync(save); await Success(saved);
        var updated = (await saved.Content.ReadFromJsonAsync<MainDraftView>())!;
        Assert.DoesNotContain("rent_periods_save_again", updated.Preparation.Blockers);
        Assert.Equal(2, updated.Preparation.AdvanceRent!.RentPeriodVersion);
        Assert.Equal(6, updated.Preparation.AdvanceRent.RequestedPeriods);
        var read = (await w.Staff.GetFromJsonAsync<MainDraftView>($"{Root}/{draft.Id}"))!;
        Assert.Equal(6, read.Preparation.AdvanceRent!.MaxPeriods);
        Assert.DoesNotContain("rent_periods_save_again", read.Preparation.Blockers);
        await using (var scope = fixture.Factory.Services.CreateAsyncScope())
        {
            var runtime = scope.ServiceProvider.GetRequiredService<BHomePersistenceContext>();
            Assert.Equal(6, await runtime.Database.SqlQuery<int>($"SELECT requested_periods AS \"Value\" FROM advance_rent_batches WHERE source_contract_id={draft.Id}").SingleAsync());
        }
    }

    internal async Task ReleasedLegacyDraftRetainsItsOriginalRentCycle()
    {
        var w = await Setup();
        var start = Today.AddMonths(1);
        var end = start.AddMonths(6).AddDays(-1);
        var draft = await Save(w, Input(w) with { StartDate = start, EndDate = end });
        await using (var scope = fixture.Factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetFixturePersistence();
            var c = await db.Set<BHome.Domain.TenantContracts.Contract>().SingleAsync(c => c.Id == draft.Id);
            var data = scope.ServiceProvider.GetRequiredService<IMainDraftData>();
            var state = data.Unprotect(c);
            var price = JsonNode.Parse(c.AgreedPriceSnapshot)!.AsObject();
            price.Remove("RentPeriodVersion"); price.Remove("RentCycleAnchor"); price.Remove("RentCycleId");
            c.AgreedPriceSnapshot = price.ToJsonString();
            c.Status = BHome.Domain.TenantContracts.ContractStatus.PendingSigning;
            c.DraftMetadata = data.Protect(c, state with { RentCycle = null });
            await db.SaveChangesAsync();
        }
        var url = $"{Root}/preparation?roomId={w.Room}&representativeResidentId={w.Resident}&residentIds={w.Resident}&effectiveOn={start:yyyy-MM-dd}&endDate={end:yyyy-MM-dd}&contractId={draft.Id}&rentPaymentPeriods=1";
        var preview = (await w.Staff.GetFromJsonAsync<MainDraftPreparation>(url))!;
        Assert.Null(preview.AdvanceRent!.RentPeriodVersion);
        Assert.Equal(AdvanceRentPlan.Maximum(start, end), preview.AdvanceRent.MaxPeriods);
        Assert.Equal(new DateOnly(start.Year, start.Month, 1).AddMonths(1).AddDays(-1), preview.AdvanceRent.Periods[0].EndDate);
        var read = (await w.Staff.GetFromJsonAsync<MainDraftView>($"{Root}/{draft.Id}"))!;
        Assert.Equal("PendingSigning", read.Status);
        Assert.DoesNotContain("rent_periods_save_again", read.Preparation.Blockers);
    }
}
