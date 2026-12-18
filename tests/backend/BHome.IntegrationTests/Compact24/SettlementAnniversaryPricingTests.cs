using BHome.Application.Contracts;
using BHome.Application.PaymentsDebt;
using BHome.Domain.Billing;
using BHome.Domain.PropertyManagement;
using BHome.Domain.TenantContracts;
using BHome.IntegrationTests.Contracts;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace BHome.IntegrationTests.Compact24
{
    [Trait("Category", "CompactPostgres")]
    public sealed class SettlementAnniversaryPricingTests
    {
        [CompactPostgresFact]
        public Task SequentialRenewalUsesNewAnniversaryRateDespiteOldCalendarOccupancy() =>
            Run("new-anniversary");

        [CompactPostgresFact]
        public Task MidCycleRenewalWithChangedRentRequiresReviewAcrossCalendarBoundary() =>
            Run("mid-cycle");

        [CompactPostgresFact]
        public Task FirstPeriodProofUsesOriginalAnchorRateDespiteRenewalPriceChange() =>
            Run("first-period");

        private static async Task Run(string scenario)
        {
            var runtime = new Compact24WorkflowFixture();
            try
            {
                await runtime.InitializeAsync();
                await using var fixture = new ContractFixture(runtime.Capture, realSettlement: true);
                await fixture.InitializeAsync();
                await new ContractLifecycleApiTests(fixture).ExerciseSettlementAnniversaryPricingAsync(scenario);
            }
            finally { await runtime.DisposeAsync(); }
        }
    }
}

namespace BHome.IntegrationTests.Contracts
{
    public sealed partial class ContractLifecycleApiTests
    {
        internal async Task ExerciseSettlementAnniversaryPricingAsync(string scenario)
        {
            var anchor = new DateOnly(Today.Year, Today.Month, 20).AddMonths(-2);
            AdvanceTo(anchor);
            var w = await Setup();
            await ConfigureProperty(w);
            await ConfigureMoveOutBillingAsync(w);
            var anniversary = anchor.AddMonths(1);
            var renewalStart = scenario switch
            {
                "new-anniversary" => anniversary.AddDays(-10),
                "mid-cycle" => new DateOnly(anniversary.Year, anniversary.Month, 1).AddMonths(1),
                "first-period" => anchor.AddDays(5),
                _ => throw new ArgumentOutOfRangeException(nameof(scenario))
            };
            var checkout = scenario == "new-anniversary" ? anniversary.AddDays(5) : renewalStart.AddDays(4);
            AdvanceTo(checkout);

            // Seed two synthetic sealed and activated versions only. The
            // repository under test reads actual native PostgreSQL occupancy,
            // signed charge snapshots and calendar schedule; inspection and
            // payment acceptance are covered in the separate full E2E test.
            Contract root;
            Contract renewal;
            await using (var seed = fixture.Factory.Services.CreateAsyncScope())
            {
                var db = seed.ServiceProvider.GetFixturePersistence();
                var resident = await db.Set<Resident>().SingleAsync(r => r.Id == w.Resident);
                resident.TenantUserId = w.Tenant.Id;
                var policies = await db.Set<BillingPolicy>().Where(p => p.LocationId == w.Location).ToArrayAsync();
                Contract NewVersion(DateOnly start, DateOnly end, decimal rent, Contract? previous)
                {
                    var version = new Contract
                    {
                        RoomId = w.Room,
                        OwnerSignerId = w.Owner.Id,
                        TenantUserId = w.Tenant.Id,
                        RepresentativeResidentId = w.Resident,
                        Kind = previous is null ? ContractKind.Main : ContractKind.Renewal,
                        PreviousContractId = previous?.Id,
                        StartDate = start,
                        EndDate = end,
                        RentAmount = rent,
                        RequiredDeposit = 3000000m,
                        Terms = "Synthetic sealed anniversary pricing",
                        Status = previous is null ? ContractStatus.Superseded : ContractStatus.Active,
                        ActivatedAt = DateTimeOffset.UtcNow,
                        ActivatedByUserId = w.Owner.Id,
                        PaymentMode = "Test"
                    };
                    version.Residents = [new ContractResident
                    {
                        ContractId = version.Id, ResidentId = w.Resident,
                        Role = ResidentType.Representative, ResidenceFrom = start
                    }];
                    var charges = policies.Select(p => new HoldingPriceCharge(p.Id, p.ChargeCode,
                        (int)p.Category, (int)p.Method, p.Rate, p.EffectiveFrom, p.EffectiveTo, p.Version)).ToList();
                    charges.Add(new HoldingPriceCharge(Guid.Empty, "RENT", (int)ChargeCategory.Rent,
                        (int)ChargingMethod.FixedPerRoomPerMonth, rent, start, null, 0));
                    ContractChargeSnapshot.Store(version, charges.OrderBy(p => p.ChargeCode).ToArray(),
                        "SyntheticAnniversary", DateTimeOffset.UtcNow,
                        rentCycle: RentCycle.New(anchor, previous?.Id ?? version.Id));
                    version.SnapshotHashOrEmpty = ContractDocumentSnapshot.Hash(ContractService.Document(version));
                    return version;
                }
                root = NewVersion(anchor, renewalStart.AddDays(-1), 3000000m, null);
                renewal = NewVersion(renewalStart, checkout, 4000000m, root);
                db.AddRange(root, renewal);
                await db.SaveChangesAsync();
            }

            await using var scope = fixture.Factory.Services.CreateAsyncScope();
            var repository = scope.ServiceProvider.GetRequiredService<ISettlementReceivablesRepository>();
            var context = new SettlementChargeContext(
                new SettlementReceivablesView(renewal.Id, w.Room, "synthetic", 0, [], []),
                root.Id, Guid.NewGuid(), 1, true, false, [], [], [w.Tenant.Id], false);
            var result = await repository.FinalFixedAsync(renewal.Id, default, context);
            Assert.Equal(root.Id, result.RentCycleId);
            Assert.Equal(anchor, result.RentCycleAnchor);
            Assert.Equal(scenario == "first-period" ? anchor : anniversary, result.RentPeriodStart);
            Assert.Equal(result.RentPeriodStart, result.ServicePeriodStart);
            Assert.Equal(result.RentPeriodEnd, result.ServicePeriodEnd);
            Assert.NotNull(result.Schedule);
            var rentPolicy = Assert.Single(result.ContractCharges!, p => p.Category == ChargeCategory.Rent);
            if (scenario == "mid-cycle")
            {
                Assert.Contains("room_contract_price_conflict", result.MissingInputs);
                Assert.Equal(3000000m, rentPolicy.Rate);
                Assert.Equal(3000000m, result.MonthlyRent);
            }
            else
            {
                Assert.Empty(result.MissingInputs);
                var expected = scenario == "first-period" ? 3000000m : 4000000m;
                Assert.Equal(expected, rentPolicy.Rate);
                Assert.Equal(expected, result.MonthlyRent);
            }
        }
    }
}
