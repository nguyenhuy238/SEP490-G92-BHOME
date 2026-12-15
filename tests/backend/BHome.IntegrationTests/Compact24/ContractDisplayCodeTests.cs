using System.Net.Http.Json;
using BHome.Application.Contracts;
using BHome.Application.Ocr;
using BHome.Application.PropertyManagement;
using BHome.Domain.TenantContracts;
using BHome.Infrastructure.Persistence.Compact24;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace BHome.IntegrationTests.Compact24;

public sealed partial class Compact24OwnerSetupTests
{
    [CompactPostgresFact]
    public async Task RentalPresentationConversionKeepsItsNumberAndSealedFinancialEvidenceOnRetry()
    {
        var (w, holding) = await Phase2Holding(500000, 500000);
        await using (var scope = fixture.Factory!.Services.CreateAsyncScope())
        {
            var store = scope.ServiceProvider.GetRequiredService<ISetupWorkspaceStore>();
            var prior = await store.GetAsync(LocationSetupKeys.Metadata(w.Location), "LocationMetadata", default);
            await store.TransactionAsync(w.Location, () => store.SaveAsync(LocationSetupKeys.Metadata(w.Location), w.Location,
                "LocationMetadata", "Recorded", new { code = "ST" }, prior?.Version ?? 0, w.Owner.Id, default), default);
        }
        using var staff = await Client(w.Staff);
        var path = $"/api/v1/contracts/{holding}/holding-conversion";
        var input = new HoldingConversionInput(StartDate: BusinessDate, EndDate: BusinessDate.AddMonths(6), RentPaymentPeriods: 3);
        var key = Guid.NewGuid();
        var first = await Read<ContractId>(await Keyed(staff, path, input, key));
        Assert.Equal(first, await Read<ContractId>(await Keyed(staff, path, input, key)));
        var view = await staff.GetFromJsonAsync<ContractView>($"/api/v1/contracts/{first.Id}");
        Assert.StartsWith("ST - ", view!.ContractCode);
        Assert.EndsWith(" - THUE - 001", view.ContractCode);
        var readiness = await staff.GetFromJsonAsync<ActivationReadiness>($"/api/v1/contracts/{first.Id}/activation-readiness");
        Assert.DoesNotContain("source_holding_not_convertible", readiness!.Blockers);
        await using var read = fixture.Factory!.Services.CreateAsyncScope();
        var main = await read.ServiceProvider.GetRequiredService<IContractRepository>().FindAsync(first.Id, default);
        Assert.Equal(view.ContractCode, main!.ContractCode);
        Assert.True(ContractChargeSnapshot.IsIntact(main));
        var db = read.ServiceProvider.GetRequiredService<Compact24DbContext>();
        Assert.Equal(1, await db.Database.SqlQuery<int>($"SELECT count(*)::int AS \"Value\" FROM payment_allocations WHERE source_deposit_contract_id={holding}").SingleAsync());
    }

    [CompactPostgresFact]
    public async Task RentalPresentationReturnsActualRoomFloorAndAllocatesUniqueStableCodes()
    {
        var (w, holding) = await Phase2Holding(500000, 500000);
        await using (var scope = fixture.Factory!.Services.CreateAsyncScope())
        {
            var store = scope.ServiceProvider.GetRequiredService<ISetupWorkspaceStore>();
            var prior = await store.GetAsync(LocationSetupKeys.Metadata(w.Location), "LocationMetadata", default);
            await store.TransactionAsync(w.Location, () => store.SaveAsync(LocationSetupKeys.Metadata(w.Location), w.Location,
                "LocationMetadata", "Recorded", new { code = "ST" }, prior?.Version ?? 0, w.Owner.Id, default), default);
            await scope.ServiceProvider.GetRequiredService<Compact24DbContext>().Database.ExecuteSqlInterpolatedAsync(
                $"UPDATE rooms SET floor='2' WHERE id={w.Room}");
        }
        using var staff = await Client(w.Staff);
        var rooms = await staff.GetFromJsonAsync<NamedResource[]>($"/api/v1/capture/locations/{w.Location}/rooms");
        Assert.Equal("2", rooms!.Single(r => r.Id == w.Room).Floor);

        var at = new DateTimeOffset(2026, 12, 6, 18, 0, 0, TimeSpan.Zero);
        async Task<(Guid Id, string Code)> Create(ContractKind kind, DateTimeOffset time)
        {
            await using var scope = fixture.Factory!.Services.CreateAsyncScope();
            var repo = scope.ServiceProvider.GetRequiredService<IContractRepository>();
            var result = await repo.InTransactionAsync(w.Room, async () =>
            {
                var source = (await repo.FindAsync(holding, default))!;
                var c = new Contract
                {
                    RoomId = w.Room,
                    RepresentativeResidentId = source.RepresentativeResidentId,
                    OwnerSignerId = source.OwnerSignerId,
                    TenantUserId = source.TenantUserId,
                    Kind = kind,
                    Status = ContractStatus.Draft,
                    StartDate = BusinessDate,
                    EndDate = BusinessDate.AddMonths(6),
                    RentAmount = 3000000,
                    RequiredDeposit = 3000000,
                    Terms = "Synthetic terms",
                    HoldingExpiryAt = kind == ContractKind.Holding ? time.AddDays(7) : null,
                    ReservedCapacity = kind == ContractKind.Holding ? (short)1 : null
                };
                await repo.AssignDisplayCodeAsync(c, time, default);
                var assigned = c.ContractCode;
                await repo.AssignDisplayCodeAsync(c, time.AddDays(5), default);
                Assert.Equal(assigned, c.ContractCode);
                repo.Add(c);
                return new ContractId(c.Id);
            }, default);
            var saved = (await repo.FindAsync(result.Id, default))!;
            return (saved.Id, Assert.IsType<string>(saved.ContractCode));
        }

        var parallel = await Task.WhenAll(Create(ContractKind.Main, at), Create(ContractKind.Main, at));
        Assert.Equal(2, parallel.Select(c => c.Code).Distinct().Count());
        Assert.Contains(parallel, c => c.Code.EndsWith(" - THUE - 001"));
        Assert.Contains(parallel, c => c.Code.EndsWith(" - THUE - 002"));
        Assert.All(parallel, c => Assert.Contains(" - 07/12/2026 - ", c.Code));
        Assert.EndsWith(" - THUE - 001", (await Create(ContractKind.Main, at.AddDays(1))).Code);
        Assert.EndsWith(" - GC - 001", (await Create(ContractKind.Holding, at)).Code);
        await using var readScope = fixture.Factory!.Services.CreateAsyncScope();
        var loaded = await readScope.ServiceProvider.GetRequiredService<IContractRepository>().FindAsync(parallel[0].Id, default);
        Assert.Equal(parallel[0].Code, loaded!.ContractCode);
    }
}
