using System.Net;
using System.Net.Http.Json;
using BHome.Application.Contracts;
using BHome.Infrastructure.Persistence.Compact24;
using BHome.Domain.TenantContracts;
using BHome.Domain.PropertyManagement;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using BHome.Infrastructure.Ocr;

namespace BHome.IntegrationTests.Compact24;

public sealed partial class Compact24OwnerSetupTests
{
    [CompactPostgresTheory]
    [InlineData(ContractStatus.Draft, 0)]
    [InlineData(ContractStatus.PendingSigning, 0)]
    [InlineData(ContractStatus.PendingActivation, 2400000)]
    public async Task Phase21ExpiryPreservesInvitedOrFundedMainAndRequiresOwnerReview(ContractStatus status, decimal extra)
    {
        var (w, holding) = await Phase2Holding(600000, 600000);
        var keys = fixture.Factory!.Services.GetRequiredService<IOptions<IdentityProtectionOptions>>();
        using var host = Host().WithWebHostBuilder(b => b.ConfigureServices(s => s.AddSingleton(keys)));
        using var owner = await Client(w.Owner, host);
        var main = await Read<ContractId>(await Keyed(owner, $"/api/v1/contracts/{holding}/holding-conversion",
            new HoldingConversionInput(), Guid.NewGuid()));
        if (extra > 0)
            await Read<ContractId>(await Keyed(owner, $"/api/v1/contracts/{main.Id}/deposit-verifications",
                new DepositInput("SYNTHETIC-EXPIRY-" + Guid.NewGuid(), extra, "Synthetic verified statement"), Guid.NewGuid()));
        await using (var s = host.Services.CreateAsyncScope())
        {
            var archive = s.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
            (await archive.Set<Contract>().SingleAsync(c => c.Id == main.Id)).Status = status;
            await archive.SaveChangesAsync();
            var invitationRepo = s.ServiceProvider.GetRequiredService<IContractRepository>();
            await invitationRepo.InTransactionAsync(w.Room, async () =>
            {
                await BHome.Infrastructure.Contracts.NativeInvitationPersistence.SaveAsync(
                    s.ServiceProvider.GetRequiredService<Compact24DbContext>(), new ContractSigningInvitation
                    {
                        ContractId = main.Id,
                        ResidentId = (await invitationRepo.FindAsync(main.Id, default))!.RepresentativeResidentId,
                        ApprovedByUserId = w.Owner.Id,
                        TokenHash = Guid.NewGuid().ToString("N"),
                        SnapshotHash = "synthetic",
                        SessionHash = "synthetic-session",
                        OtpHash = "synthetic-otp",
                        ExpiresAt = DateTimeOffset.UtcNow.AddDays(30)
                    }, default);
                return true;
            }, default);
        }
        AdvanceTo(BusinessDate.AddDays(8));
        await Task.WhenAll(RunExpiryJob(host.Services), RunExpiryJob(host.Services));
        await RunExpiryJob(host.Services);
        var view = await Read<ContractView>(await owner.GetAsync($"/api/v1/contracts/{main.Id}"));
        Assert.Equal(status.ToString(), view.Status);
        Assert.Null(view.HoldingExpiry);
        Assert.False((await owner.PostAsync($"/api/v1/contracts/{main.Id}/initial-payment/transfer-instructions", null)).IsSuccessStatusCode);
        Assert.False((await Keyed(owner, $"/api/v1/contracts/{main.Id}/activate", new { }, Guid.NewGuid())).IsSuccessStatusCode);
        await using var scope = host.Services.CreateAsyncScope();
        var repo = scope.ServiceProvider.GetRequiredService<IContractRepository>();
        var source = (await repo.FindAsync(holding, default))!;
        Assert.Equal(ContractStatus.Expired, source.Status);
        Assert.Equal(RoomStatus.OnHold, source.Room.Status);
        Assert.DoesNotContain(await repo.SettlementReviewsAsync(main.Id, default), r => r.Decision == HoldingExpiryDisposition.Decision);
        var review = Assert.Single(await repo.SettlementReviewsAsync(holding, default), r => r.Decision == "PendingManualReview");
        Assert.False(review.Settled);
        Assert.Equal(600000, await repo.DepositTotalAsync(holding, default));
        Assert.Equal(extra, await repo.DepositTotalAsync(main.Id, default));
        var db = scope.ServiceProvider.GetRequiredService<Compact24DbContext>();
        Assert.Equal(1, await db.Database.SqlQuery<int>($"SELECT count(*)::int AS \"Value\" FROM payment_allocations WHERE source_deposit_contract_id={holding}").SingleAsync());
        var invite = Assert.Single(await scope.ServiceProvider.GetRequiredService<IAnonymousSigningRepository>().ListAsync(main.Id, default));
        Assert.Null(invite.RevokedAt); Assert.NotNull(invite.SessionHash); Assert.NotNull(invite.OtpHash);
    }

    [CompactPostgresFact]
    public async Task Phase21AlreadyActiveMainIsNeverCancelledOrReleased()
    {
        var (w, holding) = await Phase2Holding(600000, 600000);
        var keys = fixture.Factory!.Services.GetRequiredService<IOptions<IdentityProtectionOptions>>();
        using var host = Host().WithWebHostBuilder(b => b.ConfigureServices(s => s.AddSingleton(keys)));
        using var owner = await Client(w.Owner, host);
        var main = await Read<ContractId>(await Keyed(owner, $"/api/v1/contracts/{holding}/holding-conversion",
            new HoldingConversionInput(), Guid.NewGuid()));
        await using (var s = host.Services.CreateAsyncScope())
        {
            var archive = s.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
            var m = await archive.Set<Contract>().SingleAsync(c => c.Id == main.Id);
            m.Status = ContractStatus.Active; m.ActivatedAt = DateTimeOffset.UtcNow; m.ActivatedByUserId = w.Owner.Id;
            (await archive.Set<Contract>().SingleAsync(c => c.Id == holding)).Status = ContractStatus.Converted;
            (await archive.Set<Room>().SingleAsync(r => r.Id == w.Room)).Status = RoomStatus.Occupied;
            await archive.SaveChangesAsync();
        }
        AdvanceTo(BusinessDate.AddDays(8)); await RunExpiryJob(host.Services);
        await using var scope = host.Services.CreateAsyncScope();
        var repo = scope.ServiceProvider.GetRequiredService<IContractRepository>();
        var current = (await repo.FindAsync(main.Id, default))!;
        Assert.Equal(ContractStatus.Active, current.Status); Assert.Equal(RoomStatus.Occupied, current.Room.Status);
        Assert.Equal(ContractStatus.Converted, (await repo.FindAsync(holding, default))!.Status);
        Assert.DoesNotContain(await repo.SettlementReviewsAsync(main.Id, default), r => r.Decision == HoldingExpiryDisposition.Decision);
    }

    [CompactPostgresFact]
    public async Task Phase21ExpiryWithoutMainRequiresReviewAndRejectsStartAfterHoldingExpiry()
    {
        var (w, holding) = await Phase2Holding(600000, 600000);
        var keys = fixture.Factory!.Services.GetRequiredService<IOptions<IdentityProtectionOptions>>();
        using var host = Host().WithWebHostBuilder(b => b.ConfigureServices(s => s.AddSingleton(keys)));
        using var owner = await Client(w.Owner, host);
        await using (var read = host.Services.CreateAsyncScope())
        {
            var sourceForQuote = (await read.ServiceProvider.GetRequiredService<IContractRepository>().FindAsync(holding, default))!;
            var quote = await owner.GetAsync($"/api/v1/contracts/main-drafts/preparation?roomId={w.Room}&representativeResidentId={sourceForQuote.RepresentativeResidentId}&residentIds={sourceForQuote.RepresentativeResidentId}&effectiveOn={BusinessDate.AddDays(8):yyyy-MM-dd}&endDate={BusinessDate.AddMonths(6):yyyy-MM-dd}&contractId={holding}");
            Assert.Equal(HttpStatusCode.Conflict, quote.StatusCode);
            Assert.Contains("holding_conversion_terms_mismatch", await quote.Content.ReadAsStringAsync());
        }
        var denied = await Keyed(owner, $"/api/v1/contracts/{holding}/holding-conversion",
            new HoldingConversionInput(StartDate: BusinessDate.AddDays(8), EndDate: BusinessDate.AddMonths(6)), Guid.NewGuid());
        Assert.Equal(HttpStatusCode.Conflict, denied.StatusCode);
        Assert.Contains("holding_conversion_terms_mismatch", await denied.Content.ReadAsStringAsync());
        AdvanceTo(BusinessDate.AddDays(8));
        await RunExpiryJob(host.Services);
        var source = await Read<ContractView>(await owner.GetAsync($"/api/v1/contracts/{holding}"));
        Assert.Equal("Expired", source.Status);
        Assert.Null(source.HoldingExpiry);
        await using var scope = host.Services.CreateAsyncScope();
        var repo = scope.ServiceProvider.GetRequiredService<IContractRepository>();
        var review = Assert.Single(await repo.SettlementReviewsAsync(holding, default), r => r.Decision == "PendingManualReview");
        Assert.False(review.Settled);
        Assert.Equal(600000, await repo.DepositTotalAsync(holding, default));
    }

    [CompactPostgresFact]
    public async Task Phase21ExpiryFailureRollsBackCancellationDispositionAndRoomRelease()
    {
        var (w, holding) = await Phase2Holding(600000, 600000);
        var keys = fixture.Factory!.Services.GetRequiredService<IOptions<IdentityProtectionOptions>>();
        using var host = Host().WithWebHostBuilder(b => b.ConfigureServices(s => s.AddSingleton(keys)));
        using var owner = await Client(w.Owner, host);
        var main = await Read<ContractId>(await Keyed(owner, $"/api/v1/contracts/{holding}/holding-conversion",
            new HoldingConversionInput(), Guid.NewGuid()));
        await using var scope = host.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<Compact24DbContext>();
        // Failure injection exists only in the disposable database; no production schema changes.
        await db.Database.ExecuteSqlRawAsync("""
            CREATE FUNCTION phase21_fail_expiry() RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN IF NEW.status=7 AND OLD.status<>7 THEN RAISE EXCEPTION 'Synthetic expiry rollback'; END IF; RETURN NEW; END $$;
            CREATE TRIGGER phase21_fail_expiry BEFORE UPDATE ON contracts FOR EACH ROW EXECUTE FUNCTION phase21_fail_expiry();
            """);
        AdvanceTo(BusinessDate.AddDays(8));
        await Assert.ThrowsAnyAsync<Exception>(() => RunExpiryJob(host.Services));
        var repo = scope.ServiceProvider.GetRequiredService<IContractRepository>();
        Assert.Equal(ContractStatus.Draft, (await repo.FindAsync(main.Id, default))!.Status);
        Assert.Equal(ContractStatus.Active, (await repo.FindAsync(holding, default))!.Status);
        Assert.DoesNotContain(await repo.SettlementReviewsAsync(main.Id, default), r => r.Decision == HoldingExpiryDisposition.Decision);
        Assert.Equal(RoomStatus.OnHold, (await repo.FindAsync(holding, default))!.Room.Status);
        await db.Database.ExecuteSqlRawAsync("DROP TRIGGER phase21_fail_expiry ON contracts; DROP FUNCTION phase21_fail_expiry();");
        await RunExpiryJob(host.Services);
        Assert.Equal(ContractStatus.Cancelled, (await repo.FindAsync(main.Id, default))!.Status);
    }
}
