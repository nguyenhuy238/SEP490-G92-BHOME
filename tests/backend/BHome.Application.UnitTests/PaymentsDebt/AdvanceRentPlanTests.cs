using System.Text.Json;
using System.Reflection;
using System.Security.Cryptography;
using BHome.Application.Contracts;
using BHome.Application.PaymentsDebt;
using BHome.Application.PropertyManagement;
using BHome.Domain.TenantContracts;

namespace BHome.Application.UnitTests.PaymentsDebt;

public sealed class AdvanceRentPlanTests
{
    private static string LegacyHash<T>(T value) => Convert.ToHexString(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(value)));
    private static string CommandHash<T>(Type service, T value) => (string)service
        .GetMethod("Hash", BindingFlags.Static | BindingFlags.NonPublic)!.MakeGenericMethod(typeof(T)).Invoke(null, [value])!;

    [Fact]
    public void DefaultMainDraftHashMatchesLegacyDecryptedStateAndMultiplePeriodsRemainBound()
    {
        var resident = Guid.NewGuid();
        var input = new MainDraftInput(Guid.NewGuid(), resident, [resident], new(2026, 12, 3), new(2027, 12, 3),
            "SYNTHETIC LEGACY TERMS", null, "SYNTHETIC", TenantEmail: "synthetic@example.invalid");
        var legacyInput = new
        {
            input.RoomId,
            input.RepresentativeResidentId,
            input.ResidentIds,
            input.StartDate,
            input.EndDate,
            input.Notes,
            input.TenantPhone,
            input.TenantPlaceOfIssue,
            input.ExpectedVersion,
            input.TenantEmail
        };
        var legacyState = new { Input = legacyInput, Charges = Array.Empty<PolicyDto>(), SettingsVersion = 1, SettingsHash = "SYNTHETIC SETTINGS", TemplateHash = "SYNTHETIC TEMPLATE" };
        var state = JsonSerializer.Deserialize<MainDraftState>(JsonSerializer.Serialize(legacyState))!;
        Assert.Equal(1, state.Input.RentPaymentPeriods);
        var contract = new Contract
        {
            RoomId = input.RoomId,
            OwnerSignerId = Guid.NewGuid(),
            RepresentativeResidentId = resident,
            StartDate = input.StartDate,
            EndDate = input.EndDate,
            RentAmount = 3000000,
            RequiredDeposit = 3000000,
            Terms = "SYNTHETIC LEGACY TERMS",
            Residents = [new ContractResident { ResidentId = resident }]
        };
        var expected = LegacyHash(new
        {
            contract.Id,
            contract.DraftVersion,
            contract.RoomId,
            contract.OwnerSignerId,
            contract.TenantUserId,
            contract.RepresentativeResidentId,
            People = new[] { resident },
            contract.StartDate,
            contract.EndDate,
            Rent = "3000000",
            Deposit = "3000000",
            contract.Terms,
            state = legacyState
        });
        Assert.Equal(expected, MainDraftService.Snapshot(contract, state));
        Assert.Equal(LegacyHash(legacyInput), CommandHash(typeof(MainDraftService), input));
        Assert.NotEqual(expected, MainDraftService.Snapshot(contract, state with { Input = input with { RentPaymentPeriods = 3 } }));
        Assert.NotEqual(CommandHash(typeof(MainDraftService), input), CommandHash(typeof(MainDraftService), input with { RentPaymentPeriods = 3 }));
    }

    [Fact]
    public void DefaultContractDraftFingerprintRetainsLegacyMoneyEncodingAndOmitsOnlyDefaultPeriodCount()
    {
        var resident = Guid.NewGuid();
        var input = new ContractDraftInput(Guid.NewGuid(), Guid.NewGuid(), null, resident, [resident],
            new(2026, 12, 3), new(2027, 12, 3), 3000000, 3000000, "SYNTHETIC LEGACY TERMS");
        var legacy = new
        {
            input.RoomId,
            input.OwnerSignerId,
            input.TenantUserId,
            input.RepresentativeResidentId,
            input.ResidentIds,
            input.StartDate,
            input.EndDate,
            MonthlyRent = "3000000",
            RequiredDeposit = "3000000",
            input.Terms,
            input.HoldingContractId
        };
        Assert.Equal(LegacyHash(legacy), CommandHash(typeof(ContractService), input));
        Assert.NotEqual(CommandHash(typeof(ContractService), input), CommandHash(typeof(ContractService), input with { RentPaymentPeriods = 3 }));
    }

    [Fact]
    public void DefaultHoldingConversionFingerprintRetainsLegacyShapeAndMultiplePeriodsRemainBound()
    {
        var input = new HoldingConversionInput(3000000, true);
        Assert.Equal(LegacyHash(new { RequiredSecurityDeposit = "3000000", input.RequireInitialPayment }), CommandHash(typeof(ContractService), input));
        Assert.NotEqual(CommandHash(typeof(ContractService), input), CommandHash(typeof(ContractService), input with { RentPaymentPeriods = 3 }));
        var absentDeposit = new HoldingConversionInput();
        Assert.Equal(LegacyHash(new { RequiredSecurityDeposit = (string?)null, absentDeposit.RequireInitialPayment }), CommandHash(typeof(ContractService), absentDeposit));
        foreach (var changed in new[] { input with { StartDate = new(2026, 12, 5) }, input with { EndDate = new(2027, 12, 5) }, input with { Notes = "Synthetic conversion note" } })
            Assert.NotEqual(CommandHash(typeof(ContractService), input), CommandHash(typeof(ContractService), changed));
    }

    [Theory]
    [InlineData(1)]
    [InlineData(3)]
    [InlineData(6)]
    public void CalendarPeriodsRetainFullMonthPricingAndNeverExceedSignedEnd(int count)
    {
        var periods = AdvanceRentPlan.Create(new(2026, 12, 17), new(2027, 5, 12), 3000000, count);
        Assert.Equal(count, periods.Count);
        Assert.Equal(new DateOnly(2026, 12, 17), periods[0].StartDate);
        Assert.Equal(new DateOnly(2026, 12, 31), periods[0].EndDate);
        Assert.All(periods, period =>
        {
            Assert.Equal(3000000m, period.Amount);
            Assert.Equal("REGISTERED", period.Status);
            Assert.True(period.EndDate <= new DateOnly(2027, 5, 12));
        });
        for (var index = 1; index < periods.Count; index++)
            Assert.Equal(periods[index - 1].EndDate.AddDays(1), periods[index].StartDate);
        if (count == 6) Assert.Equal(new DateOnly(2027, 5, 12), periods[^1].EndDate);
    }

    [Theory]
    [InlineData(2026, 12, 17, 2026, 12, 17, 1)]
    [InlineData(2026, 12, 17, 2027, 1, 1, 2)]
    [InlineData(2024, 2, 29, 2024, 3, 1, 2)]
    [InlineData(2026, 12, 17, 2026, 12, 16, 0)]
    public void MaximumUsesActualCalendarChargePeriods(int sy, int sm, int sd, int ey, int em, int ed, int expected) =>
        Assert.Equal(expected, AdvanceRentPlan.Maximum(new(sy, sm, sd), new(ey, em, ed)));

    [Theory]
    [InlineData(2026, 12, 9, 6)]
    [InlineData(2026, 12, 10, 6)]
    [InlineData(2026, 12, 1, 1)]
    [InlineData(2026, 11, 30, 3)]
    [InlineData(2024, 1, 31, 12)]
    [InlineData(2023, 1, 31, 24)]
    [InlineData(2024, 2, 29, 1)]
    [InlineData(2024, 2, 29, 12)]
    [InlineData(2026, 1, 31, 6)]
    public void ContractMonthPeriodsAreAnchoredToOriginalStart(int year, int month, int day, int count)
    {
        var start = new DateOnly(year, month, day);
        var end = start.AddMonths(count).AddDays(-1);
        var version = AdvanceRentPlan.ContractMonthVersion;
        Assert.Equal(count, AdvanceRentPlan.Maximum(start, end, version));
        var plan = AdvanceRentPlan.Create(start, end, 3000000, count, version);
        Assert.Equal(count * 3000000m, plan.Sum(p => p.Amount));
        for (var index = 0; index < count; index++)
        {
            var expectedStart = start.AddMonths(index);
            var expectedEnd = start.AddMonths(index + 1).AddDays(-1);
            Assert.Equal(expectedStart, plan[index].StartDate);
            Assert.Equal(expectedEnd, plan[index].EndDate);
            Assert.Equal(plan[index], AdvanceRentPlan.ContractMonthStartingIn(start, end, 3000000,
                new DateOnly(expectedStart.Year, expectedStart.Month, 1)));
            Assert.Equal(plan[index], AdvanceRentPlan.ContractMonthContaining(start, end, 3000000, expectedEnd));
        }
        Assert.Null(AdvanceRentPlan.ContractMonthContaining(start, end, 3000000, end.AddDays(1)));
        var error = Assert.Throws<ContractException>(() => AdvanceRentPlan.Create(start, end, 3000000, count + 1, version));
        Assert.Equal("advance_rent_periods_invalid", error.Code);
    }

    [Fact]
    public void ContractMonthScheduleDoesNotChangeLegacyCalendarPeriods()
    {
        var start = new DateOnly(2026, 12, 9);
        var end = new DateOnly(2027, 6, 8);
        Assert.Equal(7, AdvanceRentPlan.Maximum(start, end));
        Assert.Equal(6, AdvanceRentPlan.Maximum(start, end, AdvanceRentPlan.ContractMonthVersion));
        Assert.Equal(new DateOnly(2026, 12, 31), AdvanceRentPlan.Create(start, end, 3000000, 1)[0].EndDate);
        Assert.Equal(new DateOnly(2027, 1, 8), AdvanceRentPlan.Create(start, end, 3000000, 1, AdvanceRentPlan.ContractMonthVersion)[0].EndDate);
    }

    [Theory]
    [InlineData(0, 3000000)]
    [InlineData(-1, 3000000)]
    [InlineData(4, 3000000)]
    [InlineData(1, 0)]
    [InlineData(1, -1)]
    [InlineData(1, 1.5)]
    public void RejectsPeriodsOutsideContractAndInvalidVndAmounts(int count, decimal rent)
    {
        var error = Assert.Throws<ContractException>(() =>
            AdvanceRentPlan.Create(new(2026, 12, 1), new(2027, 2, 28), rent, count));
        Assert.Equal(400, error.Status);
        Assert.Equal("advance_rent_periods_invalid", error.Code);
    }

    [Fact]
    public void RejectsMissingStartAndEndBeforeStart()
    {
        Assert.Throws<ContractException>(() => AdvanceRentPlan.Create(default, new(2027, 2, 28), 3000000, 1));
        Assert.Throws<ContractException>(() => AdvanceRentPlan.Create(new(2026, 12, 2), new(2026, 12, 1), 3000000, 1));
    }

    [Theory]
    [InlineData(0, 0)]
    [InlineData(3999999, 0)]
    [InlineData(4000000, 0)]
    [InlineData(6999999, 0)]
    [InlineData(7000000, 1)]
    [InlineData(10000000, 2)]
    [InlineData(10999999, 2)]
    [InlineData(13000000, 3)]
    [InlineData(20000000, 3)]
    public void FundingRequiresMandatoryPaymentThenConsecutiveWholeRegisteredPeriods(decimal received, int expected)
    {
        var periods = AdvanceRentPlan.Create(new(2026, 12, 1), new(2027, 3, 31), 3000000, 4);
        Assert.Equal(expected, AdvanceRentPlan.FundedAdditional(received, 4000000, periods));
    }

    [Fact]
    public void FundingDoesNotSkipAnUnfundedEarlierPeriodOrBuyBeyondRegisteredPlan()
    {
        AdvanceRentPeriod[] periods =
        [
            new(new(2026, 12, 1), new(2026, 12, 31), 3000000, "REGISTERED"),
            new(new(2027, 1, 1), new(2027, 1, 31), 3000000, "REGISTERED"),
            new(new(2027, 2, 1), new(2027, 2, 28), 1000000, "REGISTERED")
        ];
        Assert.Equal(0, AdvanceRentPlan.FundedAdditional(6000000, 4000000, periods));
        Assert.Equal(2, AdvanceRentPlan.FundedAdditional(20000000, 4000000, periods));
        Assert.Equal(0, AdvanceRentPlan.FundedAdditional(20000000, 4000000, periods[..1]));
    }

    [Fact]
    public void SignedTermsDescribeMandatoryOptionalRoomScopeAndSourceBasedSettlement()
    {
        var periods = AdvanceRentPlan.Create(new(2026, 12, 17), new(2027, 2, 28), 3000000, 3);
        var quote = new AdvanceRentSummary(3, 0, true, 3, 4000000, 6000000, 10000000, 0, 0, "REGISTERED", periods);
        var terms = AdvanceRentPlan.Terms(quote);
        Assert.Contains("17/12/2026", terms);
        Assert.Contains("28/02/2027", terms);
        Assert.Contains("bắt buộc: 4000000", terms);
        Assert.Contains("tự nguyện bổ sung: 6000000", terms);
        Assert.Contains("tổng: 10000000", terms);
        Assert.Contains("sử dụng chung cho phòng", terms);
        Assert.Contains("tiếp tục sử dụng khi một khách rời phòng", terms);
        Assert.Contains("Điện, nước và dịch vụ thanh toán hàng tháng", terms);
        Assert.Contains("giao dịch nguồn", terms);
        var json = JsonSerializer.SerializeToElement(quote, new JsonSerializerOptions(JsonSerializerDefaults.Web));
        Assert.Equal("10000000", json.GetProperty("totalAmount").GetString());
        Assert.Equal("3000000", json.GetProperty("periods")[0].GetProperty("amount").GetString());
    }

    [Fact]
    public void LastRepresentableMonthDoesNotOverflowWhenCreatingOnePeriod()
    {
        var period = Assert.Single(AdvanceRentPlan.Create(new(9999, 12, 17), DateOnly.MaxValue, 1, 1));
        Assert.Equal(DateOnly.MaxValue, period.EndDate);
    }
}
