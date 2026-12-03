using System.Text.Json;
using BHome.Application.Billing;
using BHome.Application.PaymentsDebt;
using BHome.Domain.Billing;
using BHome.Infrastructure.PaymentsDebt;

namespace BHome.Infrastructure.UnitTests.Finance;

public sealed class AdvanceRentUsageTests
{
    [Theory]
    [InlineData(3000000, 0, 3000000, 3500000, 0, 3000000)]
    [InlineData(3000000, 0, 0, 500000, 0, 0)]
    [InlineData(3000000, 0, 2500000, 3000000, 0, 2500000)]
    [InlineData(3000000, 0, 3500000, 4000000, 0, 3000000)]
    [InlineData(3000000, 0, 3000000, 3500000, 3500000, 0)]
    [InlineData(3000000, 0, 3000000, 3500000, 1000000, 2500000)]
    [InlineData(3000000, 1000000, 3000000, 3500000, 0, 2000000)]
    public void OnlySamePeriodRentAndActualOutstandingCanConsumeFundedMoney(decimal funded,
        decimal otherUsage, decimal rent, decimal invoice, decimal ordinary, decimal expected) =>
        Assert.Equal(expected, AdvanceRentUsage.DesiredAmount(funded, otherUsage, rent, invoice, ordinary));

    [Theory]
    [InlineData(0, 0, 1, 1, 0)]
    [InlineData(1, -1, 1, 1, 0)]
    [InlineData(1, 2, 1, 1, 0)]
    [InlineData(1, 0, -1, 1, 0)]
    [InlineData(1, 0, 1, 1, -1)]
    public void InvalidMoneyPositionRequiresReview(decimal funded, decimal used, decimal rent,
        decimal invoice, decimal ordinary) => Assert.Throws<PaymentException>(() =>
            AdvanceRentUsage.DesiredAmount(funded, used, rent, invoice, ordinary));

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void RentUsesActualChargePeriodRatherThanInvoiceMonth(bool webSnapshot)
    {
        var invoice = new Invoice { BillingPeriod = new(2026, 10, 1) };
        var period = new DateOnly(2026, 11, 1);
        var source = new FixedChargeSource(period, "RENT", "Rent", null, null, 3000000,
            "synthetic-signed-policy", PartialMonthRule.FullMonth, VndRounding.AwayFromZero, 30, 30, 3000000, 0);
        var line = new InvoiceItem
        {
            UtilityCalculationSnapshot = JsonSerializer.Serialize(new { kind = "FixedChargeCoverage/v1", source },
                webSnapshot ? new JsonSerializerOptions(JsonSerializerDefaults.Web) : new JsonSerializerOptions())
        };
        Assert.Equal(period, AdvanceRentUsage.RentPeriod(invoice, line));
    }

    [Fact]
    public void HistoricalLineWithoutChargeSnapshotRetainsItsOriginalBillingMonth()
    {
        var invoice = new Invoice { BillingPeriod = new(2026, 10, 1) };
        Assert.Equal(invoice.BillingPeriod, AdvanceRentUsage.RentPeriod(invoice, new InvoiceItem()));
    }

    [Fact]
    public void ZeroPrepaymentPreservesHistoricalFinancialSourceJson()
    {
        var before = new InvoiceFinancialView(3000000, 0, 3000000, 0, 3000000, 0, 0, "None");
        Assert.DoesNotContain("PrepaidRentApplied", JsonSerializer.Serialize(before));
        var after = before with { AllocatedPayments = 3000000, OutstandingAmount = 0, PrepaidRentApplied = 3000000 };
        Assert.Contains("\"PrepaidRentApplied\":\"3000000\"", JsonSerializer.Serialize(after));
    }
}
