using System.Text.Json;
using BHome.Application.Contracts;

namespace BHome.Infrastructure.UnitTests.ContractSigning;

public sealed class MainContractFinancialClauseTests
{
    internal static MainContractFinancialFacts Ordinary() => new(Guid.NewGuid(), Guid.NewGuid(), "Live", 3000000, 3000000, 0, 3000000, 3000000, 6000000, 0, [], null, 0, false);
    internal static MainContractFinancialFacts Shared()
    {
        var f = Ordinary(); return f with
        {
            OwnOutstandingDeposit = 0,
            OwnOutstandingRent = 0,
            CheckoutOutstanding = 0,
            SharedCoverage = 6000000,
            Sources = [new(Guid.NewGuid(), f.RoomId, f.PaymentMode, "source-hash", null, false, 0, 0)]
        };
    }
    [Fact]
    public void OrdinaryDescribesObligationWithoutInventingReceipt()
    {
        var clause = MainContractFinancialClauseBuilder.Build(Ordinary()); Assert.Equal("Ordinary", clause.Kind);
        Assert.Contains("6.000.000", clause.Text); Assert.DoesNotContain("Bên thuê đã thanh toán", clause.Text);
    }
    [Fact]
    public void HouseholdDoesNotCreatePerOccupantObligations()
    {
        var c = MainContractFinancialClauseBuilder.Build(Ordinary() with { HasCoOccupants = true }); Assert.Equal("Household", c.Kind);
        Assert.Contains("không phát sinh khoản thanh toán ban đầu riêng", c.Text);
    }
    [Fact]
    public void VerifiedSharedPaymentDoesNotClaimTheNewTenantTransferredOrOwnsTheDeposit()
    {
        var c = MainContractFinancialClauseBuilder.Build(Shared()); Assert.Equal("SharedSatisfied", c.Kind);
        Assert.Contains("không phải thanh toán bổ sung", c.Text); Assert.DoesNotContain("Bên thuê đã thanh toán", c.Text);
        Assert.Contains("không xác lập quyền nhận hoàn tiền cọc", c.Text); Assert.Contains("không miễn tiền thuê định kỳ", c.Text);
    }
    [Fact]
    public void NoEligibleSourceDoesNotGiveExemption()
    {
        Assert.Equal("Ordinary", MainContractFinancialClauseBuilder.Build(Ordinary()).Kind);
    }
    [Fact]
    public void PartiallyFundedSourceIsNotFullySatisfied()
    {
        var f = Shared(); var s = f.Sources[0] with { OutstandingDeposit = 1000000 };
        var c = MainContractFinancialClauseBuilder.Build(f with { Sources = [s], CheckoutOutstanding = 1000000 });
        Assert.Equal("SharedOutstanding", c.Kind); Assert.Contains("1.000.000", c.Text);
    }
    [Fact]
    public void UnknownCombinedCheckoutDoesNotInventAnAmount()
    {
        var f = Shared(); var c = MainContractFinancialClauseBuilder.Build(f with { Sources = [f.Sources[0] with { OutstandingRent = 100 }], CheckoutOutstanding = null });
        Assert.Equal("SharedOutstanding", c.Kind); Assert.DoesNotContain("Phần nghĩa vụ bắt buộc ban đầu còn lại", c.Text);
    }
    [Fact]
    public void LinkedUnpaidInvoicePreventsExemption()
    {
        Assert.Equal("SharedOutstanding", MainContractFinancialClauseBuilder.Build(Shared() with { InvoiceId = Guid.NewGuid(), InvoiceOutstanding = 2000000, CheckoutOutstanding = 2000000 }).Kind);
    }
    [Theory]
    [InlineData("room")]
    [InlineData("mode")]
    [InlineData("ended")]
    public void InvalidSourceCannotBeUsedToDeclareSharedSatisfaction(string type)
    {
        var f = Shared(); var s = f.Sources[0]; s = type switch { "room" => s with { RoomId = Guid.NewGuid() }, "mode" => s with { PaymentMode = "Test" }, _ => s with { ActualEndDate = new(2026, 12, 1) } };
        Assert.Equal("financial_clause_evidence_required", Assert.Throws<ContractException>(() => MainContractFinancialClauseBuilder.Build(f with { Sources = [s] })).Code);
    }
    [Fact]
    public void HoldingUsesTheBackendCreditAndOutstandingFigures()
    {
        var c = MainContractFinancialClauseBuilder.Build(Ordinary() with { HoldingCredit = 1000000, OwnOutstandingDeposit = 2000000, CheckoutOutstanding = 5000000 });
        Assert.Equal("HoldingCredit", c.Kind); Assert.Contains("1.000.000", c.Text); Assert.Contains("5.000.000", c.Text);
    }
    [Fact]
    public void RenewalDoesNotAutomaticallyWaiveRent()
    {
        var c = MainContractFinancialClauseBuilder.Build(Shared() with { Renewal = true }); Assert.Equal("Renewal", c.Kind); Assert.Contains("không mặc nhiên miễn", c.Text);
    }
    [Fact]
    public void LegacyWithoutReceiptsUsesNeutralTextAndNoPaidLabel()
    {
        var f = Shared(); var c = MainContractFinancialClauseBuilder.Build(f with { Sources = [f.Sources[0] with { LegacyWithoutReceipt = true }] });
        Assert.Equal("Legacy", c.Kind); Assert.DoesNotContain("đã được đáp ứng", c.Text);
        Assert.Null(MainFinancialSummary.From(c)!.Outstanding);
    }
    [Fact]
    public void MissingEvidenceDoesNotBecomeAZeroAmountExemption()
    {
        Assert.Throws<ContractException>(() => MainContractFinancialClauseBuilder.Build(Shared() with { Reliable = false }));
    }
    [Fact]
    public void SummaryDoesNotExposeAnotherContractsIdentifiers()
    {
        var summary = MainFinancialSummary.From(MainContractFinancialClauseBuilder.Build(Shared()));
        Assert.DoesNotContain("ContractId", JsonSerializer.Serialize(summary)); Assert.DoesNotContain("Sources", JsonSerializer.Serialize(summary));
    }
    [Fact]
    public void FinancialSnapshotIsBoundToDocumentHashWhileLegacySerializationRemainsAbsent()
    {
        var f = Ordinary(); var document = new ContractDocument(f.ContractId, f.RoomId, Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(), [], new(2026, 12, 1), new(2027, 12, 1), f.MonthlyRent, f.ContractDeposit, null, 0, "Điều khoản gốc", "");
        Assert.DoesNotContain("FinancialClause", JsonSerializer.Serialize(document));
        var historical = ContractDocumentSnapshot.Hash(document);
        var frozen = document with { FinancialClause = MainContractFinancialClauseBuilder.Build(f) };
        Assert.NotEqual(historical, ContractDocumentSnapshot.Hash(frozen));
        Assert.NotEqual(ContractDocumentSnapshot.Hash(frozen), ContractDocumentSnapshot.Hash(frozen with { FinancialClause = frozen.FinancialClause! with { Text = "Đã thay đổi" } }));
        Assert.Equal(historical, ContractDocumentSnapshot.Hash(document with { FinancialClause = null }));
    }
}
