using System.Net;
using System.Net.Http.Json;
using BHome.Application.Contracts;
using BHome.Application.PropertyManagement;
using BHome.Domain.PropertyManagement;
using BHome.Domain.TenantContracts;
using BHome.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace BHome.IntegrationTests.Contracts;

public sealed partial class ContractLifecycleApiTests
{
    private async Task<RoomDto> ConfigureProperty(Workspace workspace)
    {
        await using var scope = fixture.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetFixturePersistence();
        var room = await db.Set<Room>().Include(r => r.Location).SingleAsync(r => r.Id == workspace.Room);
        room.Location.Address = "Synthetic address";
        room.RoomTypeId = null; room.Capacity = 2;
        await db.SaveChangesAsync();
        return (await workspace.Owner.Client.GetFromJsonAsync<RoomDto>($"/api/v1/rooms/{room.Id}"))!;
    }

    // Called by the Compact24 PostgreSQL 16 suite; signing/storage/settlement are explicit substitutes.
    internal async Task PropertyMutationRacesWithContractTransition(bool termination)
    {
        if (termination) BeginNoticePeriod();
        var w = await Setup();
        await ConfigureProperty(w);
        var id = await Draft(w);
        // Preserve the historical deposit-only activation and move-out fixture.
        await RestoreHistoricalDraftAsync(id, Input(w).Terms);
        await Signed(w, id); await Deposit(w, id);
        if (termination)
        {
            await Success<ContractView>(await Post(w.Owner, Path(id, "activate")));
            await ConfirmedPhysicalBoundary(w, id);
        }
        var before = (await w.Owner.Client.GetFromJsonAsync<RoomDto>($"/api/v1/rooms/{w.Room}"))!;
        var input = new RoomWrite(w.Location, "RENAMED", before.Floor, before.Capacity, before.Status,
            before.Version, "Synthetic rename");
        var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        async Task<HttpResponseMessage> Property() { await release.Task; return await w.Owner.Client.PutAsJsonAsync($"/api/v1/rooms/{w.Room}", input); }
        async Task<HttpResponseMessage> Transition()
        {
            await release.Task;
            return termination ? await Post(w.Owner, Path(id, "move-out/complete"), new CompletionInput(Today, "Available")) : await Post(w.Owner, Path(id, "activate"));
        }
        var property = Property(); var transition = Transition(); release.SetResult();
        await Task.WhenAll(property, transition);
        await Success<ContractView>(transition.Result);
        Assert.Contains(property.Result.StatusCode, new[] { HttpStatusCode.OK, HttpStatusCode.Conflict });
        if (property.Result.StatusCode == HttpStatusCode.Conflict)
            Assert.Contains("stale_version", await property.Result.Content.ReadAsStringAsync());
        var after = (await w.Owner.Client.GetFromJsonAsync<RoomDto>($"/api/v1/rooms/{w.Room}"))!;
        Assert.Equal(termination ? RoomStatus.Available : RoomStatus.Occupied, after.Status);
        Assert.Equal(before.Version + (property.Result.IsSuccessStatusCode ? 2 : 1), after.Version);
        Assert.Equal(property.Result.IsSuccessStatusCode ? input.RoomNumber : before.RoomNumber, after.RoomNumber);
        var stale = await w.Owner.Client.PutAsJsonAsync($"/api/v1/rooms/{w.Room}", input);
        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        Assert.Contains("stale_version", await stale.Content.ReadAsStringAsync());
        await using var verify = fixture.Factory.Services.CreateAsyncScope();
        var actual = verify.ServiceProvider.GetFixturePersistence();
        var history = await actual.Set<PropertyChange>().Where(a => a.TargetId == w.Room).ToArrayAsync();
        var action = termination ? "ContractTermination" : "ContractActivation";
        var change = Assert.Single(history, a => a.Action == action);
        Assert.Equal(w.Owner.Id, change.ActorId); Assert.Contains(id.ToString(), change.After);
        Assert.Equal(property.Result.IsSuccessStatusCode ? 1 : 0, history.Count(a => a.Action == "Updated"));
        Assert.Equal(termination ? ContractStatus.Terminated : ContractStatus.Active,
            (await actual.Set<Contract>().SingleAsync(c => c.Id == id)).Status);
    }

    private async Task ConfirmedPhysicalBoundary(Workspace w, Guid id)
    {
        await Success<MoveOutView>(await Post(w.Tenant, Path(id, "termination-requests"), new TerminationInput(Today.AddDays(30), "Synthetic reviewed move-out")));
        await ApproveDueMoveOut(w, id);
        await Success<MoveOutView>(await Post(w.Staff, Path(id, "move-out/schedule"), new InspectionScheduleInput(DateTimeOffset.UtcNow.AddMinutes(5))));
        await StartMoveOutTaskForInspection(w, id);
        var electricity = await FinalReading(w, id, BHome.Domain.Billing.UtilityType.Electricity);
        var water = await FinalReading(w, id, BHome.Domain.Billing.UtilityType.Water);
        var choices = await EmptyRoomHandoverChoices(w, id);
        var openingElectricity = choices.Readings.First(r => r.UtilityType == 0); var openingWater = choices.Readings.First(r => r.UtilityType == 1);
        await PrepareHistoricalHandoverFixture(id);
        using var openingPhoto = new ByteArrayContent(Image()); openingPhoto.Headers.ContentType = new("image/png");
        var openingFile = (await Success<ContractId>(await w.Staff.Client.PostAsync(Path(id, "handover/evidence"), openingPhoto))).Id;
        await Success<HandoverView>(await Post(w.Staff, Path(id, "handover"), new HandoverInput(0, openingElectricity.Date,
            "Synthetic original room", "Synthetic original keys", "", [], openingElectricity.Id, openingWater.Id, [openingFile], choices.InventoryToken)));
        await Success<HandoverView>(await Post(w.Tenant, Path(id, "handover/tenant-confirmation"), new HandoverDecision(1, "Synthetic present")));
        await Success<HandoverView>(await Post(w.Staff, Path(id, "handover/staff-confirmation"), new HandoverDecision(1, "Synthetic checked")));
        using var photo = new ByteArrayContent(Image()); photo.Headers.ContentType = new("image/png");
        var evidence = (await Success<ContractId>(await w.Staff.Client.PostAsync(Path(id, "move-out/evidence"), photo))).Id;
        var preparation = await Success<InspectionPreparation>(await w.Staff.Client.GetAsync(Path(id, "move-out/inspection-preparation")));
        await Success<MoveOutView>(await Post(w.Staff, Path(id, "move-out/inspection"), new InspectionInput(electricity, water,
            "Synthetic physical condition", [evidence], [], "Synthetic final room", "Synthetic returned keys", InventoryToken: preparation.Inventory?.StateToken,
            RoomChecks: await PassedMoveOutRoomChecks(w.Staff, id), AccessItems: [new HandoverAccessItem("RoomKey", 0, "Returned")],
            KeyEvidenceIds: [await MoveOutPhoto(w.Staff, id)])));
        var inspection = (await Success<FinalInspectionView[]>(await w.Owner.Client.GetAsync(Path(id, "move-out/inspections")))).First();
        await Success<MoveOutView>(await Post(w.Owner, Path(id, "move-out/inspection-review"), new InspectionReviewInput(inspection.Version, true, "Synthetic Owner physical approval", true, true, "Synthetic Tenant unavailable; explicit Owner exception")));
    }

    internal async Task RemainingContractKeepsRoomOccupiedWithoutVersionBump()
    {
        BeginNoticePeriod();
        // This occupancy regression starts from historical individual contracts/deposits.
        // Current shared-payment activation is covered by FinancialClauseFinalAcceptanceTests.
        var w = await Setup(); await ConfigureProperty(w); var first = await Active(w, historicalDocument: true);
        var tenant = await User(BHome.Domain.IdentityAccess.Roles.Tenant);
        var resident = new Resident
        {
            RoomId = w.Room,
            OwnerUserId = w.Owner.Id,
            DisplayLabel = "Synthetic second occupant",
            VerificationStatus = IdentityVerificationStatus.Verified
        };
        await using (var seed = fixture.Factory.Services.CreateAsyncScope())
        {
            var db = seed.ServiceProvider.GetFixturePersistence();
            db.Add(resident); await db.SaveChangesAsync();
        }
        var second = await Active(w with { Tenant = tenant, Resident = resident.Id }, historicalDocument: true);
        var before = (await w.Owner.Client.GetFromJsonAsync<RoomDto>($"/api/v1/rooms/{w.Room}"))!;
        Assert.Equal(2, before.Version);
        var due = Today.AddDays(30);
        await Success<MoveOutView>(await Post(w.Tenant, Path(first, "termination-requests"), new TerminationInput(due, "Synthetic individual departure")));
        Assert.Equal(HttpStatusCode.NotFound, (await tenant.Client.GetAsync(Path(second, "move-out"))).StatusCode);
        Assert.Equal(HttpStatusCode.Gone, (await Post(tenant, Path(second, "move-out/consent"), new MoveOutConsentInput(true, 1))).StatusCode);
        await ApproveDueMoveOut(w, first);
        await using (var job = fixture.Factory.Services.CreateAsyncScope())
            await job.ServiceProvider.GetServices<BHome.Application.Jobs.IBackgroundJobHandler>().Single(h => h.Name == "contract-expiry")
                .ExecuteAsync(new(Guid.NewGuid(), "individual-departure", "{}"), default);
        Assert.Equal("Terminated", (await Success<ContractView>(await w.Tenant.Client.GetAsync(Path(first)))).Status);
        var after = (await w.Owner.Client.GetFromJsonAsync<RoomDto>($"/api/v1/rooms/{w.Room}"))!;
        Assert.Equal(RoomStatus.Occupied, after.Status); Assert.Equal(before.Version, after.Version);
        await using var verify = fixture.Factory.Services.CreateAsyncScope();
        var actual = verify.ServiceProvider.GetFixturePersistence();
        Assert.Equal(ContractStatus.Active, (await actual.Set<Contract>().SingleAsync(c => c.Id == second)).Status);
        Assert.False(await actual.Set<PropertyChange>().AnyAsync(c => c.TargetId == w.Room && c.Action == "ContractTermination"));
    }

    internal async Task PropertyObligationsDistinguishDraftSignedAndActive(bool paymentOnly)
    {
        var w = await Setup(); await ConfigureProperty(w); var id = await Draft(w);
        // This regression deliberately varies the order of historical deposit and signing.
        await RestoreHistoricalDraftAsync(id, Input(w).Terms);
        async Task<RoomObligations> Read()
        {
            await using var scope = fixture.Factory.Services.CreateAsyncScope();
            return await scope.ServiceProvider.GetRequiredService<IPropertyRepository>()
                .ObligationsAsync(w.Location, w.Room, Today, default);
        }
        var draft = await Read();
        Assert.True(draft.HasResidentRecords); Assert.False(draft.HasCurrentOccupancy);
        Assert.False(draft.HasActiveContracts); Assert.False(draft.HasBindingPendingContracts);
        if (paymentOnly) await Deposit(w, id); else await Signed(w, id);
        Assert.True((await Read()).HasBindingPendingContracts);
        if (paymentOnly) await Signed(w, id); else await Deposit(w, id);
        await Success<ContractView>(await Post(w.Owner, Path(id, "activate")));
        var active = await Read();
        Assert.True(active.HasActiveContracts); Assert.True(active.HasCurrentOccupancy);
        Assert.False(active.HasBindingPendingContracts);
    }
}
