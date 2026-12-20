using BHome.Application.Billing;
using BHome.Application.Contracts;
using BHome.Domain.Billing;
using BHome.Infrastructure.Contracts;

namespace BHome.Infrastructure.UnitTests;

public sealed class MoveOutDraftCoverageTests
{
    [Theory]
    [InlineData("covered", true)]
    [InlineData("missingWater", false)]
    [InlineData("otherReading", false)]
    [InlineData("unpricedUsage", false)]
    [InlineData("otherInput", false)]
    [InlineData("nonzero", false)]
    [InlineData("otherRoom", false)]
    public void OnlyContinuousFinalReadingsCanReplaceAnEmptyMeterDraft(string scenario, bool expected)
    {
        var anchor = new DateOnly(2026, 12, 17);
        var period = new ContractBillingPeriod(3, Guid.NewGuid(), anchor, anchor.AddMonths(2),
            anchor.AddMonths(3).AddDays(-1), anchor.AddMonths(1), anchor.AddMonths(2).AddDays(-1));
        var draft = new Invoice
        {
            RoomId = Guid.NewGuid(),
            BillingPeriod = new(2027, 2, 1),
            Status = InvoiceStatus.Draft,
            Total = scenario == "nonzero" ? 100 : 0,
            MissingInputs = scenario == "otherInput" ? ["missing_rate"] : ["confirmed_reading_Water", "confirmed_reading_Electricity"]
        };
        var previous = new Invoice
        {
            RoomId = scenario == "otherRoom" ? Guid.NewGuid() : draft.RoomId,
            BillingPeriod = new(2027, 1, 1),
            Status = InvoiceStatus.Final
        };
        SettlementUtilitySource Utility(string type, decimal quantity)
        {
            var line = new InvoiceItem { MeterReadingId = Guid.NewGuid() };
            previous.Lines.Add(line);
            var baseline = new BillableMeterPoint(line.MeterReadingId.Value, Guid.NewGuid(), new(2027, 1, 25),
                4, "hash", 1, "FinalInvoice", line.Id);
            var final = baseline with { ReadingId = Guid.NewGuid(), Date = new(2027, 3, 5), Value = 4 + quantity };
            return new(Guid.NewGuid(), type, new(2027, 3, 1), baseline, final, 0, quantity, "{}");
        }
        var electricity = Utility("Electricity", 1);
        var water = Utility("Water", 0);
        if (scenario == "unpricedUsage") electricity = electricity with { Quantity = 0 };
        Assert.Equal(expected, ContractSettlementLedger.CoversMeterDraft(draft, period, previous,
            scenario == "missingWater" ? [electricity] : [electricity, water],
            scenario == "otherReading" ? Guid.NewGuid() : electricity.Final.ReadingId, water.Final.ReadingId));
    }
}
