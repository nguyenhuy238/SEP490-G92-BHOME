using System.Text.Json;
using BHome.Application.Contracts;
using BHome.Domain.PropertyManagement;
using BHome.Domain.TenantContracts;
using NSubstitute;

namespace BHome.Application.UnitTests.Contracts;

public sealed partial class ContractServiceTests
{
    private static async Task<(Rig Rig, Contract Holding)> ConversionFixture(decimal obligation, decimal paid,
        IMainDraftData? parties = null, IDynamicContractTemplateBinding? binding = null)
    {
        var rig = new Rig(withInitialPayments: true, partyData: parties, templateBinding: binding);
        var id = await rig.Service.CreateHoldingAsync(rig.HoldingDraft, Guid.NewGuid(), default);
        var holding = rig.Contracts.Single(c => c.Id == id.Id);
        holding.RequiredDeposit = obligation;
        holding.EndDate = Today.AddDays(7);
        holding.HoldingExpiryAt = new Clock().GetUtcNow().AddDays(7);
        holding.Status = ContractStatus.Active;
        holding.PriceLockedAt = new Clock().GetUtcNow();
        rig.Room.Status = RoomStatus.OnHold;
        if (paid > 0) rig.Deposits.Add(new DepositVerification { ContractId = holding.Id, Amount = paid });
        rig.Holdings.ApplyAsync(default, default, default, default, default, default).ReturnsForAnyArgs(call =>
            new HoldingDepositApplication(holding.Id, holding.RoomId, holding.TenantUserId, paid, "verified-source-allocation"));
        return (rig, holding);
    }

    [Fact]
    public void HoldingSimulationUsesSamePolicyCalculatorAndIsOwnerOnly()
    {
        var r = new Rig();
        var policy = HoldingPolicyFields.Defaults;
        var expected = policy.Calculate(3000000m, 15);
        var quote = r.Service.SimulateHolding(new(3000000m, 15, policy));
        Assert.Equal(expected.Minimum, quote.MinDeposit);
        Assert.Equal(expected.Daily, quote.DepositByDays);
        Assert.Equal(expected.Deposit, quote.Total);
        Assert.Equal(750000m, quote.Total);
        Assert.Throws<ContractException>(() => r.Service.SimulateHolding(new(3000000m, 16, policy)));
        r.User.Role = BHome.Domain.IdentityAccess.Roles.Staff;
        Assert.Equal(403, Assert.Throws<ContractException>(() => r.Service.SimulateHolding(new(3000000m, 15, policy))).Status);
    }

    [Fact]
    public async Task DynamicConversionUsesEffectiveMainSettingsWithoutChangingHoldingTermsOrCredit()
    {
        var parties = Substitute.For<IMainDraftData>();
        var binding = Substitute.For<IDynamicContractTemplateBinding>();
        binding.Enabled.Returns(true);
        var (r, source) = await ConversionFixture(500000, 500000, parties, binding);
        var before = JsonSerializer.Serialize(source);
        var start = Today.AddDays(1);
        var input = new HoldingConversionInput(StartDate: start, EndDate: Today.AddMonths(6));
        var owner = source.OwnerSignerId;
        parties.SettingsAsync(owner, start, default).Returns((MainContractSettings?)null);
        var missing = await Assert.ThrowsAsync<ContractException>(() => r.Service.ConvertHoldingAsync(source.Id, input, Guid.NewGuid(), default));
        Assert.Equal("owner_contract_settings_required", missing.Code);
        Assert.Single(r.Contracts);
        await r.Holdings.DidNotReceiveWithAnyArgs().ApplyAsync(default, default, default, default, default, default);

        var profile = new LessorProfile("Synthetic Owner", Today.AddYears(-40), "000000000001", Today.AddYears(-1), "Synthetic issuer", "Synthetic address", "0900000000");
        var settings = new MainContractSettings(owner, start, null, "Synthetic Main payment {{Contract.RentPaymentPeriods}}", "Synthetic Main terms {{Contract.SecurityDeposit}}", profile, 4);
        parties.SettingsAsync(owner, start, default).Returns(settings);
        var key = Guid.NewGuid();
        var id = await r.Service.ConvertHoldingAsync(source.Id, input, key, default);
        var main = r.Contracts.Single(c => c.Id == id.Id);
        Assert.Equal(string.Join("\n", source.Terms, "Synthetic Main payment 1", "Synthetic Main terms 3.000.000"), main.Terms);
        Assert.Equal(new ConversionTermsSnapshot(4, "Synthetic Main payment 1", "Synthetic Main terms 3.000.000"), ContractChargeSnapshot.Read(main).ConversionTerms);
        Assert.Equal(500000, main.AppliedHoldingDeposit);
        Assert.Equal(3000000, main.RequiredDeposit);
        Assert.Equal(before, JsonSerializer.Serialize(source));
        Assert.True(ContractChargeSnapshot.IsIntact(main));
        await binding.Received(1).BindAsync(main, source.Room.LocationId, Arg.Is<MainDraftRenderData>(d => d.Settings == settings && d.State.SettingsVersion == settings.Version), default);
        await parties.Received(2).LockConfigurationAsync(owner, default);
        Assert.Equal(id, await r.Service.ConvertHoldingAsync(source.Id, input, key, default));
        await parties.Received(2).SettingsAsync(owner, start, default);
        parties.SettingsAsync(owner, start, default).Returns(settings with { AdditionalTerms = "Changed after conversion", Version = 5 });
        Assert.DoesNotContain("source_holding_not_convertible", (await r.Service.ReadinessAsync(id.Id, default)).Blockers);
        main.Terms += "\nUnapproved additional terms";
        Assert.Contains("source_holding_not_convertible", (await r.Service.ReadinessAsync(id.Id, default)).Blockers);
    }

    [Theory]
    [InlineData(500000, 2500000, 5500000)]
    [InlineData(3000000, 0, 3000000)]
    public async Task Phase2ConversionUsesLockedRentRentalDatesAndVerifiedCredit(decimal credit, decimal remaining, decimal total)
    {
        var (r, source) = await ConversionFixture(credit, credit);
        var before = JsonSerializer.Serialize(source);
        var request = new HoldingConversionInput(99000000, RequireInitialPayment: true,
            StartDate: Today.AddDays(1), EndDate: Today.AddMonths(6));
        var id = await r.Service.ConvertHoldingAsync(source.Id, request, Guid.NewGuid(), default);
        var main = r.Contracts.Single(c => c.Id == id.Id);
        Assert.Equal(3000000, main.RequiredDeposit);
        Assert.Equal(credit, main.AppliedHoldingDeposit);
        Assert.Equal(remaining, main.RequiredDeposit - main.AppliedHoldingDeposit);
        Assert.Equal(total, main.RequiredDeposit - main.AppliedHoldingDeposit + main.RentAmount);
        Assert.Equal(request.StartDate, main.StartDate);
        Assert.Equal(request.EndDate, main.EndDate);
        Assert.All(main.Residents, resident => Assert.Equal(request.StartDate, resident.ResidenceFrom));
        await r.Repo.Received(1).ConflictsAsync(source.RoomId, Guid.Empty, request.StartDate!.Value,
            request.EndDate!.Value, Arg.Any<Guid[]>(), default);
        Assert.True(main.InitialPaymentRequired);
        Assert.Equal(source.Terms, main.Terms);
        Assert.Equal(before, JsonSerializer.Serialize(source));
        Assert.Contains("HoldingConverted", main.AgreedPriceSnapshot);
        r.Repo.ClearReceivedCalls();
        var ready = await r.Service.ReadinessAsync(id.Id, default);
        Assert.Contains("initial_payment_required", ready.Blockers);
        Assert.DoesNotContain("source_holding_not_convertible", ready.Blockers);
        Assert.Equal(remaining, ready.RemainingDeposit);
        await r.Repo.DidNotReceiveWithAnyArgs().ResolvePricesAsync(default, default, default);
    }

    [Theory]
    [InlineData(3000000, 4000000, "invalid_holding_deposit_allocation")]
    [InlineData(3000000, 500000, "invalid_holding_deposit_allocation")]
    public async Task Phase2InvalidLedgerCreditDoesNotCreateMainOrPersistAllocation(decimal required, decimal paid, string code)
    {
        var (r, source) = await ConversionFixture(required, paid);
        var before = JsonSerializer.Serialize(source);
        var ex = await Assert.ThrowsAsync<ContractException>(() => r.Service.ConvertHoldingAsync(source.Id,
            new(StartDate: source.StartDate, EndDate: source.EndDate), Guid.NewGuid(), default));
        Assert.Equal(code, ex.Code);
        Assert.Single(r.Contracts);
        Assert.Equal(before, JsonSerializer.Serialize(source));
        Assert.Equal(RoomStatus.OnHold, r.Room.Status);
        await r.Holdings.Received(1).ApplyAsync(source.Id, Arg.Any<Guid>(), source.RoomId, source.TenantUserId, source.RentAmount, default);
        await r.Holdings.DidNotReceiveWithAnyArgs().PersistAsync(default!, default, default);
    }

    [Fact]
    public async Task ConversionRejectsPartiallySpecifiedRentalPeriod()
    {
        var (r, source) = await ConversionFixture(500000, 500000);
        foreach (var input in new[] { new HoldingConversionInput(StartDate: Today), new HoldingConversionInput(EndDate: Today.AddMonths(6)) })
        {
            var error = await Assert.ThrowsAsync<ContractException>(() => r.Service.ConvertHoldingAsync(source.Id, input, Guid.NewGuid(), default));
            Assert.Equal("invalid_contract_period_or_residents", error.Code);
        }
        Assert.Single(r.Contracts);
        await r.Holdings.DidNotReceiveWithAnyArgs().ApplyAsync(default, default, default, default, default, default);
    }

    [Theory]
    [InlineData(7)]
    [InlineData(8)]
    public async Task ConversionRejectsRentalStartAtOrAfterHoldingExpiryBeforeAllocating(int startDays)
    {
        var (r, source) = await ConversionFixture(500000, 500000);
        source.HoldingExpiryAt = new DateTimeOffset(Today.AddDays(7).ToDateTime(TimeOnly.MinValue), TimeSpan.FromHours(7));
        var error = await Assert.ThrowsAsync<ContractException>(() => r.Service.ConvertHoldingAsync(source.Id,
            new(StartDate: Today.AddDays(startDays), EndDate: Today.AddMonths(6)), Guid.NewGuid(), default));
        Assert.Equal("holding_conversion_terms_mismatch", error.Code);
        Assert.Single(r.Contracts);
        await r.Holdings.DidNotReceiveWithAnyArgs().ApplyAsync(default, default, default, default, default, default);
    }

    [Fact]
    public async Task ConversionRejectsPrepaymentBeyondRentalPeriodBeforeAllocatingMoney()
    {
        var (r, source) = await ConversionFixture(500000, 500000);
        var start = new DateOnly(Today.Year, Today.Month, 1);
        var end = start.AddDays(10);
        var error = await Assert.ThrowsAsync<ContractException>(() => r.Service.ConvertHoldingAsync(source.Id,
            new(StartDate: start, EndDate: end, RentPaymentPeriods: 2), Guid.NewGuid(), default));
        Assert.Equal("advance_rent_periods_invalid", error.Code);
        Assert.Single(r.Contracts);
        await r.Holdings.DidNotReceiveWithAnyArgs().ApplyAsync(default, default, default, default, default, default);
    }

    [Fact]
    public async Task ConversionRentalDatesRemainBoundToSealedDocument()
    {
        var (r, source) = await ConversionFixture(500000, 500000);
        var id = await r.Service.ConvertHoldingAsync(source.Id,
            new(StartDate: Today, EndDate: Today.AddMonths(6)), Guid.NewGuid(), default);
        var main = r.Contracts.Single(c => c.Id == id.Id);
        Assert.DoesNotContain("source_holding_not_convertible", (await r.Service.ReadinessAsync(id.Id, default)).Blockers);
        main.EndDate = main.EndDate.AddDays(1);
        Assert.Contains("source_holding_not_convertible", (await r.Service.ReadinessAsync(id.Id, default)).Blockers);
    }

    [Fact]
    public async Task Phase2AbsentDatesInheritSignedHoldingPeriod()
    {
        var (r, source) = await ConversionFixture(500000, 500000);
        var id = await r.Service.ConvertHoldingAsync(source.Id, new(), Guid.NewGuid(), default);
        var main = r.Contracts.Single(c => c.Id == id.Id);
        Assert.Equal(source.StartDate, main.StartDate);
        Assert.Equal(source.EndDate, main.EndDate);
        Assert.Equal(source.Terms, main.Terms);
    }

    [Theory]
    [InlineData(0)]
    [InlineData(-1)]
    public async Task Phase2RejectsEmptyOrReversedMainPeriod(int days)
    {
        var (r, source) = await ConversionFixture(500000, 500000);
        var ex = await Assert.ThrowsAsync<ContractException>(() => r.Service.ConvertHoldingAsync(source.Id,
            new(StartDate: Today, EndDate: Today.AddDays(days)), Guid.NewGuid(), default));
        Assert.Equal("invalid_contract_period_or_residents", ex.Code);
        Assert.Single(r.Contracts);
    }

    [Fact]
    public async Task Phase2ExpiredSourceAndOverlappingMainAreRejectedBeforeAllocation()
    {
        var (r, source) = await ConversionFixture(500000, 500000);
        var input = new HoldingConversionInput(StartDate: source.StartDate, EndDate: source.EndDate);
        source.HoldingExpiryAt = new Clock().GetUtcNow().AddSeconds(-1);
        Assert.Equal("holding_not_convertible", (await Assert.ThrowsAsync<ContractException>(() =>
            r.Service.ConvertHoldingAsync(source.Id, input, Guid.NewGuid(), default))).Code);
        source.HoldingExpiryAt = new Clock().GetUtcNow().AddDays(7);
        r.Repo.ConflictsAsync(default, default, default, default, default!, default).ReturnsForAnyArgs(true);
        Assert.Equal("room_contract_conflict", (await Assert.ThrowsAsync<ContractException>(() =>
            r.Service.ConvertHoldingAsync(source.Id, input, Guid.NewGuid(), default))).Code);
        Assert.Single(r.Contracts);
        await r.Holdings.DidNotReceiveWithAnyArgs().ApplyAsync(default, default, default, default, default, default);
    }

    [Theory]
    [InlineData(ContractStatus.Draft)]
    [InlineData(ContractStatus.PendingSigning)]
    [InlineData(ContractStatus.PendingActivation)]
    [InlineData(ContractStatus.Active)]
    public async Task Phase2LegacyMainIsReturnedWithoutRecalculatingOrResealing(ContractStatus status)
    {
        var (r, source) = await ConversionFixture(4000000, 4000000);
        var oldMain = new Contract
        {
            RoomId = source.RoomId,
            Room = r.Room,
            Kind = ContractKind.Main,
            HoldingContractId = source.Id,
            Status = status,
            RentAmount = 3000000,
            RequiredDeposit = 4000000,
            AppliedHoldingDeposit = 4000000,
            InitialPaymentRequired = false,
            StartDate = source.StartDate,
            EndDate = source.EndDate,
            Terms = "Historical sealed terms",
            SnapshotHashOrEmpty = "historical-hash",
            AgreedPriceSnapshot = "historical-snapshot",
            HoldingAllocationReference = "historical-allocation"
        };
        r.Contracts.Add(oldMain);
        source.Status = ContractStatus.Converted;
        var before = JsonSerializer.Serialize(oldMain);
        var result = await r.Service.ConvertHoldingAsync(source.Id, new(), Guid.NewGuid(), default);
        Assert.Equal(oldMain.Id, result.Id);
        Assert.Equal(before, JsonSerializer.Serialize(oldMain));
        await r.Holdings.DidNotReceiveWithAnyArgs().PersistAsync(default!, default, default);
    }

    [Fact]
    public async Task Phase2RetryDifferentKeysReusesExactlyOneAllocationAndRejectsChangedDates()
    {
        var (r, source) = await ConversionFixture(500000, 500000);
        var key = Guid.NewGuid();
        var input = new HoldingConversionInput(StartDate: source.StartDate, EndDate: source.EndDate);
        var first = await r.Service.ConvertHoldingAsync(source.Id, input, key, default);
        Assert.Equal(first, await r.Service.ConvertHoldingAsync(source.Id, input, key, default));
        Assert.Equal(first, await r.Service.ConvertHoldingAsync(source.Id, input, Guid.NewGuid(), default));
        var changed = await Assert.ThrowsAsync<ContractException>(() => r.Service.ConvertHoldingAsync(source.Id,
            input with { EndDate = Today.AddMonths(12) }, Guid.NewGuid(), default));
        Assert.Equal("holding_conversion_terms_mismatch", changed.Code);
        await r.Holdings.Received(1).PersistAsync(Arg.Any<HoldingDepositApplication>(), first.Id, default);
        Assert.Equal(2, r.Contracts.Count);
    }

    [Fact]
    public async Task Phase2ExpiryAfterCreditBlocksActivationWithoutRemovingTheCredit()
    {
        var (r, source) = await ConversionFixture(500000, 500000);
        var id = await r.Service.ConvertHoldingAsync(source.Id,
            new(StartDate: source.StartDate, EndDate: source.EndDate), Guid.NewGuid(), default);
        source.HoldingExpiryAt = new Clock().GetUtcNow().AddSeconds(-1);
        var main = r.Contracts.Single(c => c.Id == id.Id);
        var snapshot = main.SnapshotHashOrEmpty;
        var ready = await r.Service.ReadinessAsync(id.Id, default);
        Assert.Contains("source_holding_not_convertible", ready.Blockers);
        await Assert.ThrowsAsync<ContractException>(() => r.Service.ActivateAsync(id.Id, Guid.NewGuid(), default));
        Assert.Equal(500000, main.AppliedHoldingDeposit);
        Assert.Equal(snapshot, main.SnapshotHashOrEmpty);
        Assert.Equal(ContractStatus.Draft, main.Status);
    }
}
