using BHome.Application.Billing;
using BHome.Application.Contracts;
using BHome.Application.PaymentsDebt;
using BHome.Application.PropertyManagement;
using BHome.Domain.Billing;
using BHome.Domain.Locations;
using BHome.Domain.PropertyManagement;
using BHome.Domain.TenantContracts;
using BHome.Infrastructure.Billing;
using NSubstitute;

namespace BHome.Infrastructure.UnitTests.Finance;

public sealed class InvoiceContractCycleTests
{
    [Theory]
    [InlineData(2026, 12, 0)]
    [InlineData(2027, 1, 2)]
    [InlineData(2027, 5, 6)]
    [InlineData(2027, 6, 0)]
    public void ScheduledMonthMapsToContractMonthAndSkipsCheckoutAndExpiryMonths(int year, int month, int ordinal)
    {
        var contract = new Contract
        {
            StartDate = new(2026, 12, 25),
            EndDate = new(2027, 6, 24),
            Kind = ContractKind.Main,
            Status = ContractStatus.Active,
            ActivatedAt = DateTimeOffset.UtcNow
        };
        var period = BillingReferenceContract.ContractPeriod(contract, new(year, month, 1));
        if (ordinal == 0) { Assert.Null(period); return; }
        Assert.NotNull(period);
        Assert.Equal(ordinal, period.Month);
        Assert.Equal(contract.StartDate.AddMonths(ordinal - 1), period.RentStart);
        Assert.Equal(contract.StartDate.AddMonths(ordinal).AddDays(-1), period.RentEnd);
        Assert.Equal(contract.StartDate.AddMonths(ordinal - 2), period.UsageStart);
        Assert.Equal(period.RentStart.AddDays(-1), period.UsageEnd);
    }

    [Fact]
    public void ContractMonthKeepsOriginalAnchorAcrossLeapFebruary()
    {
        var contract = new Contract
        {
            StartDate = new(2028, 1, 31),
            EndDate = new(2028, 7, 30),
            Kind = ContractKind.Main,
            Status = ContractStatus.Active,
            ActivatedAt = DateTimeOffset.UtcNow
        };
        var february = BillingReferenceContract.ContractPeriod(contract, new(2028, 2, 1))!;
        Assert.Equal(new DateOnly(2028, 1, 31), february.UsageStart);
        Assert.Equal(new DateOnly(2028, 2, 28), february.UsageEnd);
        Assert.Equal(new DateOnly(2028, 2, 29), february.RentStart);
        var march = BillingReferenceContract.ContractPeriod(contract, new(2028, 3, 1))!;
        Assert.Equal(new DateOnly(2028, 2, 29), march.UsageStart);
        Assert.Equal(new DateOnly(2028, 3, 30), march.UsageEnd);
        Assert.Equal(new DateOnly(2028, 3, 31), march.RentStart);
    }

    [Fact]
    public async Task NewInvoiceUsesOneSignedContractPeriodWithoutAdvancingAlreadyCoveredRent()
    {
        var (repository, coverage, invoice, cycle, _) = BillingScenario(new DateOnly(2027, 1, 1));
        var reference = BillingReferenceContract.SelectContractPeriod(await repository.OccupanciesAsync(invoice.RoomId,
            new(2026, 12, 1), new(2027, 2, 28), default), invoice.BillingPeriod)!;
        var period = BillingReferenceContract.ContractPeriod(reference.Contract, invoice.BillingPeriod)!;
        var rent = FixedChargeCalculation.CalculateContractRent(period.RentStart, period.RentEnd, cycle.Id!.Value,
            RentPolicy(), new BillingSchedule { PartialMonth = PartialMonthRule.FullMonth }, []);
        SetCoverage(coverage, new Dictionary<DateOnly, FixedChargeCoverage[]> { [period.RentStart] = [new(Guid.NewGuid(), rent.Source)] });
        var schedule = new BillingSchedule { PartialMonth = PartialMonthRule.FullMonth, ContractPeriod = period };
        invoice.ScheduleSnapshot = System.Text.Json.JsonSerializer.Serialize(schedule);
        await InvoiceCalculator.CalculateAsync(repository, coverage, TimeProvider.System, invoice, schedule, default);
        var line = Assert.Single(invoice.Lines, l => l.ChargeCode == "RENT");
        Assert.Equal(0, line.Amount);
        Assert.Contains("15/01/2027", line.Name);
        Assert.Contains("14/02/2027", line.Name);
        var service = Assert.Single(invoice.Lines, l => l.ChargeCode == "INTERNET");
        Assert.Contains("15/12/2026", service.Name);
        Assert.Contains("14/01/2027", service.Name);
        Assert.Equal(150_000, invoice.Total);
        Assert.Equal(period, InvoiceService.View(invoice).ContractPeriod);
    }
    [Fact]
    public void CalendarInvoiceChargesOnlyTheFollowingMonthsActualAnniversaryAndSkipsInitialRoomCycle()
    {
        var cycle = new RentCycle(AdvanceRentPlan.ContractMonthVersion, new DateOnly(2026, 11, 15), Guid.NewGuid());
        Assert.Null(InvoiceCalculator.V2RentStartingNextCalendarMonth(new(2026, 10, 1), cycle, 3_000_000));
        Assert.Null(InvoiceCalculator.V2RentStartingNextCalendarMonth(new(2026, 9, 1), cycle, 3_000_000));
        var december = InvoiceCalculator.V2RentStartingNextCalendarMonth(new(2026, 11, 1), cycle, 3_000_000);
        Assert.NotNull(december);
        Assert.Equal(new DateOnly(2026, 12, 15), december.StartDate);
        Assert.Equal(new DateOnly(2027, 1, 14), december.EndDate);
        Assert.Equal(3_000_000m, december.Amount);
        var january = InvoiceCalculator.V2RentStartingNextCalendarMonth(new(2026, 12, 1), cycle, 3_000_000);
        Assert.Equal(new DateOnly(2027, 1, 15), january!.StartDate);
    }

    [Fact]
    public void CalendarInvoiceRetainsTheOriginalAnchorAcrossShortFebruary()
    {
        var cycle = new RentCycle(AdvanceRentPlan.ContractMonthVersion, new DateOnly(2028, 1, 31), Guid.NewGuid());
        var february = InvoiceCalculator.V2RentStartingNextCalendarMonth(new(2028, 1, 1), cycle, 3_000_000);
        Assert.Equal(new DateOnly(2028, 2, 29), february!.StartDate);
        Assert.Equal(new DateOnly(2028, 3, 30), february.EndDate);
        var march = InvoiceCalculator.V2RentStartingNextCalendarMonth(new(2028, 2, 1), cycle, 3_000_000);
        Assert.Equal(new DateOnly(2028, 3, 31), march!.StartDate);
        Assert.Equal(new DateOnly(2028, 4, 29), march.EndDate);
        var may = InvoiceCalculator.V2RentStartingNextCalendarMonth(new(2028, 4, 1), cycle, 3_000_000);
        Assert.Equal(new DateOnly(2028, 5, 31), may!.StartDate);
        Assert.Equal(new DateOnly(2028, 6, 29), may.EndDate);
        Assert.Null(InvoiceCalculator.V2RentStartingNextCalendarMonth(new(2028, 4, 1),
            RentCycle.Legacy(cycle.Anchor), 3_000_000));
    }

    [Fact]
    public void RenewalActivatedAfterPreviousInvoiceFinalizationCatchesUpCurrentUnbilledAnniversary()
    {
        var cycle = new RentCycle(AdvanceRentPlan.ContractMonthVersion, new DateOnly(2026, 11, 15), Guid.NewGuid());
        var current = InvoiceCalculator.V2RentStartingInCalendarMonth(new(2026, 12, 1), cycle, 3_000_000);
        Assert.NotNull(current);
        Assert.Equal(new DateOnly(2026, 12, 15), current.StartDate);
        Assert.Equal(new DateOnly(2027, 1, 14), current.EndDate);
        Assert.Equal([new DateOnly(2026, 12, 15), new DateOnly(2027, 1, 15)],
            InvoiceCalculator.V2RentCandidates(new(2026, 12, 1), cycle, 3_000_000)
                .Select(p => p.StartDate).ToArray());
        var policy = RentPolicy();
        var schedule = new BillingSchedule { PartialMonth = PartialMonthRule.FullMonth };
        // Nov invoice was already finalized before this renewal activated;
        // the Dec 15 charge did not exist in finalized coverage.
        var unpaid = FixedChargeCalculation.CalculateContractRent(current.StartDate, current.EndDate,
            cycle.Id!.Value, policy, schedule, []);
        Assert.Equal(3_000_000m, unpaid.Amount);
        Assert.False(InvoiceCalculator.V2RentFullyCovered(unpaid));
        Assert.Equal(current.StartDate, unpaid.Source.BillingPeriod);
        Assert.Equal(cycle.Id, unpaid.Source.RentCycleId);
    }

    [Fact]
    public void OldestUnissuedStartsAfterRootCheckoutAndPreservesAllEarlierAnniversaries()
    {
        var cycle = RentCycle.New(new DateOnly(2026, 11, 15), Guid.NewGuid());
        Assert.Equal([new DateOnly(2026, 12, 15), new DateOnly(2027, 1, 15),
                new DateOnly(2027, 2, 15), new DateOnly(2027, 3, 15)],
            InvoiceCalculator.V2RentCandidates(new DateOnly(2027, 2, 1), cycle, 3_000_000)
                .Select(p => p.StartDate).ToArray());
        Assert.DoesNotContain(InvoiceCalculator.V2RentCandidates(new DateOnly(2027, 2, 1), cycle, 3_000_000),
            p => p.StartDate == cycle.Anchor);
        Assert.Empty(InvoiceCalculator.V2RentCandidates(new DateOnly(2026, 10, 1), cycle, 3_000_000));
        var old = Assert.Throws<InvoiceException>(() => InvoiceCalculator.V2RentCandidates(
            new DateOnly(2037, 1, 1), cycle, 3_000_000));
        Assert.Equal("room_rent_history_review_required", old.Code);
    }

    [Fact]
    public async Task LateInvoiceUsesOldestUnissuedAnniversaryEvenWhenNextPeriodWasCovered()
    {
        var (repository, coverage, invoice, cycle, _) = BillingScenario(new DateOnly(2027, 2, 1));
        var january = new DateOnly(2027, 1, 15);
        var source = FixedChargeCalculation.CalculateContractRent(january, new DateOnly(2027, 2, 14),
            cycle.Id!.Value, RentPolicy(), new BillingSchedule { PartialMonth = PartialMonthRule.FullMonth }, []);
        SetCoverage(coverage, new Dictionary<DateOnly, FixedChargeCoverage[]>
        {
            [january] = [new(Guid.NewGuid(), source.Source)]
        });

        await InvoiceCalculator.CalculateAsync(repository, coverage, TimeProvider.System,
            invoice, new BillingSchedule { PartialMonth = PartialMonthRule.FullMonth }, default);
        var rent = Assert.Single(invoice.Lines, line => line.ChargeCode == "RENT");
        Assert.Equal(3_000_000m, rent.Amount);
        Assert.Contains("15/12/2026", rent.Name);
        using var json = System.Text.Json.JsonDocument.Parse(rent.UtilityCalculationSnapshot!);
        Assert.Equal("2026-12-15", json.RootElement.GetProperty("source").GetProperty("BillingPeriod").GetString());
        Assert.Equal(cycle.Id, json.RootElement.GetProperty("source").GetProperty("RentCycleId").GetGuid());
        var view = InvoiceService.View(invoice);
        var rentView = Assert.Single(view.Lines, line => line.ChargeCode == "RENT");
        Assert.Equal(new DateOnly(2026, 12, 15), rentView.RentPeriodStart);
        Assert.Equal(new DateOnly(2027, 1, 14), rentView.RentPeriodEnd);
        Assert.Null(Assert.Single(view.Lines, line => line.ChargeCode == "INTERNET").RentPeriodStart);
        Assert.DoesNotContain("room_rent_multiple_arrears_requires_review", invoice.MissingInputs);
        Assert.Equal(150_000m, Assert.Single(invoice.Lines, line => line.ChargeCode == "INTERNET").Amount);
        Assert.Equal(3_150_000m, invoice.Total);
    }

    [Fact]
    public async Task TwoOlderUnissuedAnniversariesRequireReviewAndNeverIssueTwoRentLines()
    {
        var (repository, coverage, invoice, _, _) = BillingScenario(new DateOnly(2027, 2, 1));
        SetCoverage(coverage, new Dictionary<DateOnly, FixedChargeCoverage[]>());
        await InvoiceCalculator.CalculateAsync(repository, coverage, TimeProvider.System,
            invoice, new BillingSchedule { PartialMonth = PartialMonthRule.FullMonth }, default);
        var rent = Assert.Single(invoice.Lines, line => line.ChargeCode == "RENT");
        Assert.Contains("15/12/2026", rent.Name);
        Assert.Contains("room_rent_multiple_arrears_requires_review", invoice.MissingInputs);
        Assert.Equal(150_000m, Assert.Single(invoice.Lines, line => line.ChargeCode == "INTERNET").Amount);
    }

    [Fact]
    public async Task RootCheckoutPeriodIsNeverReissuedWhenNextSignedOccupantIsNotActivated()
    {
        var (repository, coverage, invoice, _, _) = BillingScenario(new DateOnly(2026, 11, 1),
            renewalActivated: false);
        SetCoverage(coverage, new Dictionary<DateOnly, FixedChargeCoverage[]>());
        await InvoiceCalculator.CalculateAsync(repository, coverage, TimeProvider.System,
            invoice, new BillingSchedule { PartialMonth = PartialMonthRule.FullMonth }, default);
        Assert.DoesNotContain(invoice.Lines, line => line.ChargeCode == "RENT");
        Assert.Equal(150_000m, Assert.Single(invoice.Lines, line => line.ChargeCode == "INTERNET").Amount);
    }

    [Fact]
    public void FullyCoveredCurrentAnniversaryAdvancesToOneNextMonthPeriod()
    {
        var cycle = new RentCycle(AdvanceRentPlan.ContractMonthVersion, new DateOnly(2026, 11, 15), Guid.NewGuid());
        var current = InvoiceCalculator.V2RentStartingInCalendarMonth(new(2026, 12, 1), cycle, 3_000_000)!;
        var schedule = new BillingSchedule { PartialMonth = PartialMonthRule.FullMonth };
        var source = FixedChargeCalculation.CalculateContractRent(current.StartDate, current.EndDate,
            cycle.Id!.Value, RentPolicy(), schedule, []);
        var covered = FixedChargeCalculation.CalculateContractRent(current.StartDate, current.EndDate,
            cycle.Id!.Value, RentPolicy(), schedule, [new(Guid.NewGuid(), source.Source)]);
        Assert.True(InvoiceCalculator.V2RentFullyCovered(covered));
        Assert.Equal(0m, covered.Amount);
        var next = InvoiceCalculator.V2RentStartingNextCalendarMonth(new(2026, 12, 1), cycle, 3_000_000);
        Assert.NotNull(next);
        Assert.Equal(new DateOnly(2027, 1, 15), next.StartDate);
        Assert.Equal(new DateOnly(2027, 2, 14), next.EndDate);
        // The mapping produces exactly one next candidate, not two rent rows.
    }

    [Fact]
    public void PartiallyBilledOrConflictingCurrentCycleCannotBeSilentlyAdvanced()
    {
        var cycle = new RentCycle(AdvanceRentPlan.ContractMonthVersion, new DateOnly(2028, 1, 31), Guid.NewGuid());
        Assert.Null(InvoiceCalculator.V2RentStartingInCalendarMonth(new(2028, 1, 1), cycle, 3_000_000));
        Assert.Equal([new DateOnly(2028, 2, 29)],
            InvoiceCalculator.V2RentCandidates(new(2028, 1, 1), cycle, 3_000_000)
                .Select(p => p.StartDate).ToArray());
        var current = InvoiceCalculator.V2RentStartingInCalendarMonth(new(2028, 2, 1), cycle, 3_000_000)!;
        Assert.Equal(new DateOnly(2028, 2, 29), current.StartDate);
        var schedule = new BillingSchedule { PartialMonth = PartialMonthRule.FullMonth };
        var policy = RentPolicy();
        var partialSource = FixedChargeCalculation.CalculateContractRent(current.StartDate, current.EndDate,
            cycle.Id!.Value, policy, schedule, []);
        var partial = FixedChargeCalculation.CalculateContractRent(current.StartDate, current.EndDate,
            cycle.Id!.Value, policy, schedule,
            [new(Guid.NewGuid(), partialSource.Source with { CumulativePricedAmount = 1_000_000 })]);
        Assert.Equal(2_000_000m, partial.Amount);
        Assert.False(InvoiceCalculator.V2RentFullyCovered(partial));
        var foreign = FixedChargeCalculation.CalculateContractRent(current.StartDate, current.EndDate,
            cycle.Id!.Value, policy, schedule,
            [new(Guid.NewGuid(), partialSource.Source with { RentCycleId = Guid.NewGuid() })]);
        Assert.Null(foreign.Amount);
        Assert.Contains("fixed_charge_rent_cycle_conflict", foreign.MissingInputs);
        Assert.False(InvoiceCalculator.V2RentFullyCovered(foreign));
    }

    [Fact]
    public void V2CoverageIncludesLaterCatchUpCalendarInvoiceWhileV1AndUtilitiesKeepOldSelection()
    {
        var actualAnniversary = new DateOnly(2026, 12, 15);
        var window = FixedChargeCoverageRepository.V2InvoiceWindow(actualAnniversary);
        Assert.Equal(new DateOnly(2026, 11, 1), window.First);
        Assert.True(new DateOnly(2027, 3, 1) <= window.Last); // A future invoice can contain a Dec arrear.
        Assert.True(new DateOnly(2037, 1, 1) > window.Last); // Bounded SQL retrieval.
        Assert.Equal([actualAnniversary, new DateOnly(2026, 11, 15)],
            FixedChargeCoverageRepository.InvoiceMonthsForCharge(actualAnniversary, "RENT", v2Rent: false));
        Assert.Equal([actualAnniversary, new DateOnly(2026, 12, 1), new DateOnly(2027, 1, 1)],
            FixedChargeCoverageRepository.InvoiceMonthsForCharge(actualAnniversary, "INTERNET", v2Rent: true));
        Assert.Equal([new DateOnly(2026, 12, 1), new DateOnly(2026, 11, 1)],
            FixedChargeCoverageRepository.InvoiceMonthsForCharge(new DateOnly(2026, 12, 1), "RENT", v2Rent: false));
    }

    [Fact]
    public void RenewalRateSourceMustBeOccupancyAtActualAnniversaryNotOldCalendarRepresentative()
    {
        var root = new Contract
        {
            StartDate = new(2026, 11, 15),
            EndDate = new(2026, 12, 14),
            RentAmount = 3_000_000
        };
        var renewal = new Contract
        {
            StartDate = new(2026, 12, 15),
            EndDate = new(2027, 5, 14),
            RentAmount = 3_500_000
        };
        var following = new Contract
        {
            StartDate = new(2027, 1, 1),
            EndDate = new(2027, 5, 14),
            RentAmount = 3_500_000
        };
        var candidates = new[]
        {
            new BillingOccupancy(root, []),
            new BillingOccupancy(following, []),
            new BillingOccupancy(renewal, [])
        };
        var atAnniversary = InvoiceCalculator.V2StartOccupancies(candidates, new(2026, 12, 15));
        Assert.Equal(renewal.Id, Assert.Single(atAnniversary).Contract.Id);
        Assert.Equal(3_500_000m, atAnniversary[0].Contract.RentAmount);
        Assert.Empty(InvoiceCalculator.V2StartOccupancies(candidates, new(2026, 11, 14)));
    }

    private static PolicyDto RentPolicy() => new(Guid.Empty, Guid.Empty, null, ChargeCategory.Rent,
        "RENT", "Synthetic signed rent", ChargingMethod.FixedPerRoomPerMonth, 3_000_000,
        new DateOnly(2026, 1, 1), null, 0);

    private static (IInvoiceRepository Repository, IFixedChargeCoverage Coverage, Invoice Invoice, RentCycle Cycle, Guid Owner)
        BillingScenario(DateOnly invoiceMonth, bool renewalActivated = true)
    {
        var owner = Guid.NewGuid();
        var tenant = Guid.NewGuid();
        var room = new Room { Location = new Location("SYNTHETIC UNIT") { Address = "SYNTHETIC" }, Capacity = 2 };
        room.LocationId = room.Location.Id;
        var cycle = RentCycle.New(new DateOnly(2026, 11, 15), Guid.NewGuid());
        var root = SignedOccupant(room.Id, owner, tenant, new DateOnly(2026, 11, 15),
            new DateOnly(2026, 12, 14), cycle, ContractKind.Main);
        var renewal = SignedOccupant(room.Id, owner, tenant, new DateOnly(2026, 12, 15),
            new DateOnly(2027, 5, 14), cycle, ContractKind.Renewal);
        if (!renewalActivated) renewal.ActivatedAt = null;
        var contracts = new[] { root, renewal };
        var repository = Substitute.For<IInvoiceRepository>();
        repository.RoomAsync(room.Id, Arg.Any<CancellationToken>()).Returns(Task.FromResult<Room?>(room));
        repository.OccupanciesAsync(room.Id, Arg.Any<DateOnly>(), Arg.Any<DateOnly>(), Arg.Any<CancellationToken>())
            .Returns(call =>
            {
                var from = call.ArgAt<DateOnly>(1);
                var to = call.ArgAt<DateOnly>(2);
                return Task.FromResult<IReadOnlyList<BillingOccupancy>>(contracts
                    .Where(c => c.ActivatedAt is not null && c.StartDate <= to && (c.ActualEndDate ?? c.EndDate) >= from)
                    .Select(c => new BillingOccupancy(c, [tenant])).ToArray());
            });
        repository.DraftCorrectionsAsync(Arg.Any<Guid>(), Arg.Any<CancellationToken>())
            .Returns(Task.FromResult<IReadOnlyList<InvoiceAdjustmentDecision>>([]));
        repository.RecordPolicyUsageAsync(Arg.Any<Guid[]>(), Arg.Any<DateTimeOffset>(), Arg.Any<CancellationToken>())
            .Returns(Task.CompletedTask);
        var coverage = Substitute.For<IFixedChargeCoverage>();
        return (repository, coverage, new Invoice
        {
            RoomId = room.Id,
            LocationId = room.LocationId,
            BillingPeriod = invoiceMonth
        }, cycle, owner);
    }

    private static Contract SignedOccupant(Guid room, Guid owner, Guid tenant, DateOnly start, DateOnly end,
        RentCycle cycle, ContractKind kind)
    {
        var contract = new Contract
        {
            RoomId = room,
            OwnerSignerId = owner,
            TenantUserId = tenant,
            RepresentativeResidentId = Guid.NewGuid(),
            Kind = kind,
            Status = ContractStatus.Active,
            StartDate = start,
            EndDate = end,
            RentAmount = 3_000_000,
            RequiredDeposit = 100_000,
            SigningMode = ContractSigningModes.Internal,
            Terms = "SYNTHETIC AGREED RENT",
            ActivatedAt = DateTimeOffset.UtcNow
        };
        contract.Residents = [new ContractResident
        {
            ResidentId = contract.RepresentativeResidentId,
            Role = ResidentType.Representative,
            ResidenceFrom = start
        }];
        ContractChargeSnapshot.Store(contract,
            [
                new HoldingPriceCharge(Guid.Empty, "RENT", (int)ChargeCategory.Rent,
                    (int)ChargingMethod.FixedPerRoomPerMonth, contract.RentAmount, start, null, 0),
                new HoldingPriceCharge(Guid.NewGuid(), "INTERNET", (int)ChargeCategory.ServiceFee,
                    (int)ChargingMethod.FixedPerRoomPerMonth, 150_000, start, null, 1)
            ],
            "Synthetic", DateTimeOffset.UtcNow, rentCycle: cycle);
        contract.SnapshotHashOrEmpty = ContractDocumentSnapshot.Hash(ContractService.Document(contract));
        return contract;
    }

    private static void SetCoverage(IFixedChargeCoverage coverage,
        IReadOnlyDictionary<DateOnly, FixedChargeCoverage[]> completed)
    {
        coverage.ReadAsync(Arg.Any<Guid>(), Arg.Any<DateOnly>(), Arg.Any<string>(), Arg.Any<CancellationToken>())
            .Returns(Task.FromResult<IReadOnlyList<FixedChargeCoverage>>([]));
        coverage.ReadAsync(Arg.Any<Guid>(), Arg.Any<DateOnly>(), "RENT",
                Arg.Any<CancellationToken>(), Arg.Any<Guid?>())
            .Returns(call => Task.FromResult<IReadOnlyList<FixedChargeCoverage>>(
                completed.TryGetValue(call.ArgAt<DateOnly>(1), out var records) ? records : []));
    }
}
