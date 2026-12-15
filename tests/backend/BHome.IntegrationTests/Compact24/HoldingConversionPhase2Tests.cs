using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text.Json;
using BHome.Application.Contracts;
using BHome.Application.IdentityAccess;
using BHome.Application.Ocr;
using BHome.Application.PaymentsDebt;
using BHome.Domain.PropertyManagement;
using BHome.Domain.TenantContracts;
using BHome.Infrastructure.Persistence.Compact24;
using BHome.Infrastructure.Ocr;
using BHome.Infrastructure.Contracts;
using BHome.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Options;

namespace BHome.IntegrationTests.Compact24;

public sealed partial class Compact24OwnerSetupTests
{
    // Synthetic historical Holding fixtures exercise native ledger transactions, not
    // the still-fixed Owner Holding Settings configuration or a real signing provider.
    private async Task<(Workspace Workspace, Guid Holding)> Phase2Holding(decimal required, decimal paid)
    {
        var w = await Seed();
        using var owner = await Client(w.Owner);
        await BHome.IntegrationTests.Fixtures.OwnerInventoryTestSetup.ConfirmAsync(owner, w.Location, w.Room);
        await using var scope = fixture.Factory!.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
        var keys = scope.ServiceProvider.GetRequiredService<IOptions<IdentityProtectionOptions>>().Value;
        if (!keys.EncryptionKeys.ContainsKey("phase2"))
        {
            keys.ActiveEncryptionVersion = keys.ActiveHmacVersion = "phase2";
            keys.EncryptionKeys["phase2"] = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32));
            keys.HmacKeys["phase2"] = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32));
        }
        var room = await db.Set<Room>().Include(r => r.Location).SingleAsync(r => r.Id == w.Room);
        room.Status = RoomStatus.OnHold;
        var resident = new Resident
        {
            RoomId = w.Room,
            OwnerUserId = w.Owner.Id,
            TenantUserId = w.Tenant.Id,
            DisplayLabel = "Synthetic Phase2 Tenant",
            VerificationStatus = IdentityVerificationStatus.Verified
        };
        var identity = JsonSerializer.SerializeToUtf8Bytes(new IdentityConfirmation(true, "000000000123", "Synthetic Phase2 Tenant",
            new(2000, 1, 1), "Synthetic address", "VN", null, null, new(2020, 1, 1), new(2030, 1, 1)));
        try { resident.IdentityData = JsonSerializer.Serialize(scope.ServiceProvider.GetRequiredService<IIdentityProtection>().Encrypt(identity, new(w.Owner.Id, resident.Id))); }
        finally { CryptographicOperations.ZeroMemory(identity); }
        db.Add(resident);
        var c = new Contract
        {
            RoomId = w.Room,
            Room = room,
            OwnerSignerId = w.Owner.Id,
            TenantUserId = w.Tenant.Id,
            RepresentativeResidentId = resident.Id,
            Kind = ContractKind.Holding,
            Status = ContractStatus.Active,
            StartDate = BusinessDate,
            EndDate = BusinessDate.AddMonths(6),
            HoldingExpiryAt = null,
            RentAmount = 3000000,
            RequiredDeposit = required,
            Terms = "Synthetic Holding terms only",
            ApprovedAt = DateTimeOffset.UtcNow,
            ApprovedByUserId = w.Owner.Id,
            ActivatedAt = DateTimeOffset.UtcNow,
            ActivatedByUserId = w.Owner.Id,
            PriceLockedAt = DateTimeOffset.UtcNow,
            PriceLockTrigger = "SigningAndDepositCompleted",
            PaymentMode = "Live"
        };
        c.HoldingExpiryAt = c.ActivatedAt!.Value.AddDays(7);
        c.Residents = [new ContractResident { ContractId = c.Id, ResidentId = resident.Id, Role = ResidentType.Representative, ResidenceFrom = c.StartDate }];
        ContractChargeSnapshot.Store(c, [
            new(Guid.NewGuid(), "RENT", (int)ChargeCategory.Rent, (int)ChargingMethod.FixedPerRoomPerMonth, 3000000, BusinessDate, null, 1),
            new(Guid.NewGuid(), "ELECTRICITY", (int)ChargeCategory.Electricity, (int)ChargingMethod.Metered, 3500, BusinessDate, null, 1),
            new(Guid.NewGuid(), "WATER", (int)ChargeCategory.Water, (int)ChargingMethod.Metered, 15000, BusinessDate, null, 1)
        ], "SigningAndDepositCompleted", DateTimeOffset.UtcNow,
            holdingPolicy: required == 900000 ? new HoldingPolicySnapshot(new(15, 30, 100, 24), 7, c.HoldingExpiryAt!.Value, 900000, 700000, 3000000) : null);
        c.SnapshotHashOrEmpty = ContractDocumentSnapshot.Hash(ContractService.Document(c));
        db.Add(c);
        await db.SaveChangesAsync();
        if (paid > 0)
        {
            db.Add(new DepositVerification
            {
                ContractId = c.Id,
                Amount = paid,
                BankTransactionReference = "SYNTHETIC-PHASE2-" + Guid.NewGuid(),
                VerificationReason = "Synthetic fixture verified bank receipt",
                VerifiedByUserId = w.Owner.Id,
                VerifiedAt = DateTimeOffset.UtcNow
            });
            await db.SaveChangesAsync();
        }
        await BHome.IntegrationTests.Fixtures.MainDraftTestSettings.ResetOwnerPolicyAsync(db, w.Owner.Id);
        await scope.ServiceProvider.GetRequiredService<IMainDraftData>().SetSettingsAsync(w.Location,
            new(w.Owner.Id, BusinessDate.AddYears(-1), null, "Synthetic payment terms", "Synthetic independent Main terms",
                new("Synthetic Owner", new(1980, 1, 1), "000000000456", new(2020, 1, 1), "Synthetic issuer", "Synthetic address", "0900000000"), 0), w.Owner.Id, default);
        return (w, c.Id);
    }

    [CompactPostgresTheory]
    [InlineData(500000, 2500000, 5500000, 1)]
    [InlineData(3000000, 0, 3000000, 1)]
    [InlineData(900000, 2100000, 5100000, 1)]
    [InlineData(500000, 2500000, 5500000, 3)]
    public async Task Phase2NativeConversionQuotesAndAllocatesOnce(decimal credit, decimal remaining, decimal total, int rentPeriods)
    {
        var (w, holding) = await Phase2Holding(credit, credit);
        using var owner = await Client(w.Owner);
        using var staff = await Client(w.Staff);
        Contract before;
        await using (var s = fixture.Factory!.Services.CreateAsyncScope())
            before = (await s.ServiceProvider.GetRequiredService<IContractRepository>().FindAsync(holding, default))!;
        if (credit == 900000)
        {
            var snapshot = ContractChargeSnapshot.Read(before);
            Assert.NotNull(snapshot.HoldingPolicy);
            ContractChargeSnapshot.Store(before, snapshot.Charges, snapshot.Trigger, snapshot.LockedAt);
            Assert.Equal(snapshot.HoldingPolicy, ContractChargeSnapshot.Read(before).HoldingPolicy);
            Assert.Throws<ContractException>(() => ContractChargeSnapshot.Store(before, snapshot.Charges, snapshot.Trigger, snapshot.LockedAt,
                holdingPolicy: snapshot.HoldingPolicy with { HoldingDays = 1 }));
        }
        var from = before.StartDate.AddDays(1); var through = before.EndDate.AddMonths(6);
        await using (var changed = fixture.Factory!.Services.CreateAsyncScope())
        {
            var archive = changed.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
            archive.Add(new BillingPolicy
            {
                LocationId = w.Location,
                RoomId = w.Room,
                Category = ChargeCategory.Rent,
                ChargeCode = "RENT",
                Name = "Synthetic new rent",
                Method = ChargingMethod.FixedPerRoomPerMonth,
                Rate = 3500000,
                EffectiveFrom = BusinessDate
            });
            await archive.SaveChangesAsync();
        }
        var preparation = await Read<MainDraftPreparation>(await staff.GetAsync(
            $"/api/v1/contracts/main-drafts/preparation?roomId={w.Room}&representativeResidentId={before.RepresentativeResidentId}&residentIds={before.RepresentativeResidentId}&effectiveOn={from:yyyy-MM-dd}&endDate={through:yyyy-MM-dd}&contractId={holding}&rentPaymentPeriods={rentPeriods}"));
        Assert.Equal(3000000, preparation.SecurityDeposit);
        Assert.Equal(2, preparation.AdvanceRent!.RentPeriodVersion);
        Assert.Equal(AdvanceRentPlan.Maximum(from, through, AdvanceRentPlan.ContractMonthVersion), preparation.AdvanceRent.MaxPeriods);
        Assert.Equal(from, preparation.AdvanceRent.Periods[0].StartDate);
        Assert.Equal(from.AddMonths(1).AddDays(-1), preparation.AdvanceRent.Periods[0].EndDate);
        if (rentPeriods > 1) Assert.Equal(from.AddMonths(1), preparation.AdvanceRent.Periods[1].StartDate);
        Assert.Equal(credit, preparation.AdvanceRent!.HoldingCredit);
        Assert.Equal(remaining, preparation.AdvanceRent.OutstandingDeposit);
        Assert.Equal(total, preparation.AdvanceRent.MandatoryAmount);
        Assert.Equal(total + (rentPeriods - 1) * 3000000, preparation.AdvanceRent.TotalAmount);
        var path = $"/api/v1/contracts/{holding}/holding-conversion";
        var request = new HoldingConversionInput(9999999, RequireInitialPayment: true, RentPaymentPeriods: rentPeriods, StartDate: from, EndDate: through);
        var key = Guid.NewGuid();
        var first = await Read<ContractId>(await Keyed(staff, path, request, key));
        Assert.Equal(first, await Read<ContractId>(await Keyed(staff, path, request, key)));
        var parallel = await Task.WhenAll(Enumerable.Range(0, 2).Select(_ => Keyed(staff, path, request, Guid.NewGuid())));
        foreach (var response in parallel) Assert.Equal(first, await Read<ContractId>(response));
        await using var scope = fixture.Factory!.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<Compact24DbContext>();
        var repo = scope.ServiceProvider.GetRequiredService<IContractRepository>();
        var main = (await repo.FindAsync(first.Id, default))!;
        var source = (await repo.FindAsync(holding, default))!;
        Assert.Equal(3000000, main.RequiredDeposit); Assert.Equal(credit, main.AppliedHoldingDeposit);
        Assert.Equal(from, main.StartDate); Assert.Equal(through, main.EndDate); Assert.True(main.InitialPaymentRequired);
        Assert.Equal(RentCycle.New(from, main.Id), ContractChargeSnapshot.RentCycleOf(main));
        Assert.Equal(before.SnapshotHashOrEmpty, source.SnapshotHashOrEmpty);
        if (credit != 900000) Assert.Equal(before.AgreedPriceSnapshot, source.AgreedPriceSnapshot);
        Assert.Equal(before.HoldingExpiryAt, source.HoldingExpiryAt);
        Assert.Equal(ContractStatus.Active, source.Status); Assert.Equal(RoomStatus.OnHold, source.Room.Status);
        Assert.Equal(1, await db.Database.SqlQuery<int>($"SELECT count(*)::int AS \"Value\" FROM contracts WHERE source_holding_contract_id={holding}").SingleAsync());
        Assert.Equal(1, await db.Database.SqlQuery<int>($"SELECT count(*)::int AS \"Value\" FROM payment_allocations WHERE source_deposit_contract_id={holding}").SingleAsync());
        var order = new MainInitialOrder(main.Id, w.Location, main.SnapshotHashOrEmpty, main.RequiredDeposit, main.RentAmount, [], DateTimeOffset.UtcNow, CalculationVersion: 2);
        var balance = await scope.ServiceProvider.GetRequiredService<IMainInitialPaymentLedger>().OutstandingAsync(order, default);
        Assert.Equal(remaining, balance.Deposit); Assert.Equal(total, balance.Deposit + balance.RentAndFees);
        var readiness = await owner.GetFromJsonAsync<ActivationReadiness>($"/api/v1/contracts/{main.Id}/activation-readiness");
        Assert.Contains("initial_payment_required", readiness!.Blockers);
        Assert.DoesNotContain("source_holding_not_convertible", readiness.Blockers);
    }

    [CompactPostgresFact]
    public async Task Phase2NativeExpiryAfterConversionRetainsAllocationAndRejectsActivation()
    {
        var (w, holding) = await Phase2Holding(500000, 500000);
        var identityOptions = fixture.Factory!.Services.GetRequiredService<IOptions<IdentityProtectionOptions>>();
        using var host = Host().WithWebHostBuilder(b => b.ConfigureServices(s => s.AddSingleton(identityOptions)));
        using var owner = await Client(w.Owner, host);
        var conversionResponse = await Keyed(owner, $"/api/v1/contracts/{holding}/holding-conversion",
            new HoldingConversionInput(), Guid.NewGuid());
        Assert.True(conversionResponse.IsSuccessStatusCode, await conversionResponse.Content.ReadAsStringAsync() + string.Join(";", ApiFactory.Diagnostics.TakeLast(3)));
        var result = (await conversionResponse.Content.ReadFromJsonAsync<ContractId>())!;
        AdvanceTo(BusinessDate.AddDays(8));
        await RunExpiryJob(host.Services);
        var readiness = await Read<ActivationReadiness>(await owner.GetAsync($"/api/v1/contracts/{result.Id}/activation-readiness"));
        Assert.Contains("source_holding_not_convertible", readiness.Blockers);
        var denied = await Keyed(owner, $"/api/v1/contracts/{result.Id}/activate", new { }, Guid.NewGuid());
        Assert.Equal(HttpStatusCode.Conflict, denied.StatusCode);
        await using var scope = host.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<Compact24DbContext>();
        Assert.Equal(500000, await db.Database.SqlQuery<decimal>($"SELECT sum(amount) AS \"Value\" FROM payment_allocations WHERE source_deposit_contract_id={holding}").SingleAsync());
        var source = (await scope.ServiceProvider.GetRequiredService<IContractRepository>().FindAsync(holding, default))!;
        Assert.Equal(ContractStatus.Expired, source.Status);
        var cancelled = (await scope.ServiceProvider.GetRequiredService<IContractRepository>().FindAsync(result.Id, default))!;
        Assert.Equal(ContractStatus.Cancelled, cancelled.Status);
    }

    [CompactPostgresFact]
    public async Task Phase2NativeFailureAfterAllocationRollsBackMainCreditAndCommand()
    {
        var (w, holding) = await Phase2Holding(500000, 500000);
        using var broken = fixture.Factory!.WithWebHostBuilder(b => b.ConfigureServices(services =>
        {
            services.RemoveAll<IContractHoldingLedger>();
            services.AddScoped<IContractHoldingLedger>(sp => new FailingConversionLedger(new CompactContractHoldingLedger(
                sp.GetRequiredService<BHomePersistenceContext>(), sp.GetRequiredService<TimeProvider>())));
        }));
        using var owner = await Client(w.Owner, broken);
        var key = Guid.NewGuid();
        var input = new HoldingConversionInput();
        var response = await Keyed(owner, $"/api/v1/contracts/{holding}/holding-conversion", input, key);
        Assert.Equal(HttpStatusCode.InternalServerError, response.StatusCode);
        await using (var scope = fixture.Factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<Compact24DbContext>();
            Assert.Equal(0, await db.Database.SqlQuery<int>($"SELECT count(*)::int AS \"Value\" FROM contracts WHERE source_holding_contract_id={holding}").SingleAsync());
            Assert.Equal(0, await db.Database.SqlQuery<int>($"SELECT count(*)::int AS \"Value\" FROM payment_allocations WHERE source_deposit_contract_id={holding}").SingleAsync());
            var repo = scope.ServiceProvider.GetRequiredService<IContractRepository>();
            Assert.Null(await repo.OperationAsync(w.Owner.Id, key, "holding-convert", default));
            Assert.Equal(500000, await repo.DepositTotalAsync(holding, default));
        }
        using var retry = await Client(w.Owner);
        await Read<ContractId>(await Keyed(retry, $"/api/v1/contracts/{holding}/holding-conversion", input, key));
    }

    private sealed class FailingConversionLedger(IContractHoldingLedger inner) : IContractHoldingLedger
    {
        public Task<HoldingDepositApplication> ApplyAsync(Guid holding, Guid main, Guid room, Guid? tenant, decimal required, CancellationToken t)
            => inner.ApplyAsync(holding, main, room, tenant, required, t);
        public async Task PersistAsync(HoldingDepositApplication application, Guid main, CancellationToken t)
        {
            await inner.PersistAsync(application, main, t);
            throw new IOException("Synthetic Phase2 failure after native allocation write");
        }
    }

    [CompactPostgresTheory]
    [InlineData(3000000, 500000, "holding_deposit_cannot_be_applied")]
    public async Task Phase2NativeRejectedCreditLeavesMoneyAndRoomUnchanged(decimal required, decimal paid, string error)
    {
        var (w, holding) = await Phase2Holding(required, paid);
        using var owner = await Client(w.Owner);
        var response = await Keyed(owner, $"/api/v1/contracts/{holding}/holding-conversion",
            new HoldingConversionInput(), Guid.NewGuid());
        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
        Assert.Contains(error, await response.Content.ReadAsStringAsync());
        await using var scope = fixture.Factory!.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<Compact24DbContext>();
        Assert.Equal(0, await db.Database.SqlQuery<int>($"SELECT count(*)::int AS \"Value\" FROM contracts WHERE source_holding_contract_id={holding}").SingleAsync());
        Assert.Equal(0, await db.Database.SqlQuery<int>($"SELECT count(*)::int AS \"Value\" FROM payment_allocations WHERE source_deposit_contract_id={holding}").SingleAsync());
        var repo = scope.ServiceProvider.GetRequiredService<IContractRepository>();
        Assert.Equal(paid, await repo.DepositTotalAsync(holding, default));
        var source = (await repo.FindAsync(holding, default))!;
        Assert.Equal(ContractStatus.Active, source.Status); Assert.Equal(RoomStatus.OnHold, source.Room.Status);
    }

    [CompactPostgresFact]
    public async Task Phase2NativeDatabaseRejectsOverallocatedHoldingDeposit()
    {
        var error = await Assert.ThrowsAsync<DbUpdateException>(() => Phase2Holding(3000000, 4000000));
        Assert.IsType<Npgsql.PostgresException>(error.InnerException);
        Assert.Equal("23514", ((Npgsql.PostgresException)error.InnerException!).SqlState);
    }
}
