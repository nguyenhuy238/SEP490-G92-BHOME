using System.Text.Json;
using BHome.Application.Contracts;
using BHome.Application.IdentityAccess;
using BHome.Application.PaymentsDebt;
using BHome.Application.PaymentsDebt.SePay;
using BHome.Domain.IdentityAccess;
using BHome.Domain.PaymentsDebt;
using BHome.Domain.PropertyManagement;
using BHome.Domain.TenantContracts;
using NSubstitute;

namespace BHome.Application.UnitTests.PaymentsDebt;

public sealed class DepositPositionTests
{
    private static readonly DateTimeOffset Now = new(2026, 12, 5, 10, 0, 0, TimeSpan.Zero);
    private sealed class Clock : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => Now;
    }

    private sealed class Rig
    {
        public readonly IPaymentRepository Repository = Substitute.For<IPaymentRepository>();
        public readonly IPaymentCodeRegistry Codes = Substitute.For<IPaymentCodeRegistry>();
        public readonly PaymentService Service;
        public Rig()
        {
            var user = Substitute.For<ICurrentUser>();
            user.UserId.Returns(Guid.NewGuid());
            user.IsInRole(Roles.Owner).Returns(true);
            Service = new(Repository, user, new Clock(), codes: Codes);
        }
        public void Register(Contract contract, decimal received)
        {
            Repository.HoldingAsync(contract.Id, default).Returns(contract);
            Repository.DepositAllocatedAsync(contract.Id, default).Returns(received);
        }
    }

    [Theory]
    [InlineData(ContractStatus.Terminated, true)]
    [InlineData(ContractStatus.Superseded, false)]
    [InlineData(ContractStatus.Expired, true)]
    public async Task HistoricalConvertedMainReturnsBalancesWithoutIssuingCode(ContractStatus status, bool hasCode)
    {
        var rig = new Rig();
        var source = new Contract { Kind = ContractKind.Holding, Status = ContractStatus.Converted };
        var main = new Contract
        {
            Kind = ContractKind.Main,
            Status = status,
            HoldingContractId = source.Id,
            ActivatedAt = Now.AddMonths(-1),
            RequiredDeposit = 3000000,
            AppliedHoldingDeposit = 750000,
            Room = new Room { LocationId = Guid.NewGuid() }
        };
        source.ConvertedMainContractId = main.Id;
        rig.Repository.HoldingAsync(source.Id, default).Returns(source);
        rig.Register(main, 3000000);
        var existing = hasCode ? "BH12345678" : null;
        rig.Codes.GetAsync("Deposit", main.Id, default).Returns(existing);

        var result = await rig.Service.DepositPositionAsync(main.Id, default);

        Assert.Equal(main.Id, result.ContractId);
        Assert.Equal("3000000", result.Required);
        Assert.Equal("3000000", result.Received);
        Assert.Equal("0", result.Remaining);
        Assert.Equal(existing ?? PaymentRules.DepositReference(main.Id), result.TransferReference);
        await rig.Codes.Received(1).GetAsync("Deposit", main.Id, default);
        await rig.Codes.DidNotReceive().IssueAsync(Arg.Any<string>(), Arg.Any<Guid>(), Arg.Any<Guid>(), Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task UnactivatedConvertedMainWithExpiredSourceStillRejectsDepositPosition()
    {
        var rig = new Rig();
        var source = new Contract { Kind = ContractKind.Holding, Status = ContractStatus.Expired };
        var main = new Contract { Kind = ContractKind.Main, Status = ContractStatus.PendingActivation, HoldingContractId = source.Id };
        rig.Repository.HoldingAsync(source.Id, default).Returns(source);
        rig.Register(main, 750000);

        var error = await Assert.ThrowsAsync<PaymentException>(() => rig.Service.DepositPositionAsync(main.Id, default));

        Assert.Equal("source_holding_not_convertible", error.Code);
        await rig.Codes.DidNotReceive().IssueAsync(Arg.Any<string>(), Arg.Any<Guid>(), Arg.Any<Guid>(), Arg.Any<CancellationToken>());
    }

    private static Contract ConfiguredHolding(bool signed, bool late)
    {
        var signedAt = Now.AddHours(late ? -25 : -1);
        var policy = HoldingPolicyFields.Defaults;
        var amounts = policy.Calculate(3000000, 15);
        var holding = new Contract
        {
            Kind = ContractKind.Holding,
            Status = signed ? ContractStatus.PendingActivation : ContractStatus.Draft,
            Room = new Room { LocationId = Guid.NewGuid() },
            OwnerSignerId = Guid.NewGuid(),
            TenantUserId = Guid.NewGuid(),
            RepresentativeResidentId = Guid.NewGuid(),
            StartDate = new DateOnly(2026, 12, 5),
            EndDate = new DateOnly(2027, 12, 4),
            RentAmount = 3000000,
            RequiredDeposit = amounts.Deposit,
            HoldingExpiryAt = signedAt.AddHours(2),
            Terms = "Synthetic agreed terms"
        };
        holding.RoomId = holding.Room.Id;
        holding.Residents.Add(new ContractResident { ResidentId = holding.RepresentativeResidentId, Role = ResidentType.Representative, ResidenceFrom = holding.StartDate });
        HoldingPriceCharge[] charges = [new(Guid.Empty, "RENT", (int)ChargeCategory.Rent,
            (int)ChargingMethod.FixedPerRoomPerMonth, holding.RentAmount, holding.StartDate, null, 0)];
        var terms = new HoldingPolicySnapshot(policy, 15, holding.HoldingExpiryAt.Value,
            amounts.Minimum, amounts.Daily, holding.RentAmount);
        holding.AgreedPriceSnapshot = JsonSerializer.Serialize(new HoldingPriceSnapshot(holding.RentAmount,
            holding.RequiredDeposit, holding.StartDate, holding.EndDate, holding.HoldingExpiryAt.Value,
            "HoldingDraft", signedAt.AddHours(-1), charges)
        { SnapshotVersion = 1, HoldingPolicy = terms });
        holding.SnapshotHashOrEmpty = ContractDocumentSnapshot.Hash(new ContractDocument(holding.Id,
            holding.RoomId, holding.OwnerSignerId, holding.TenantUserId!.Value, holding.RepresentativeResidentId,
            [holding.RepresentativeResidentId], holding.StartDate, holding.EndDate, holding.RentAmount,
            holding.RequiredDeposit, null, 0, holding.Terms, "")
        { AgreedCharges = charges, HoldingPolicy = terms });
        if (signed)
            foreach (var signer in new[] { holding.OwnerSignerId, holding.TenantUserId!.Value })
                holding.Signatures.Add(new ContractSigning
                {
                    ContractId = holding.Id,
                    SignerUserId = signer,
                    Status = SignatureStatus.Signed,
                    SnapshotHash = holding.SnapshotHashOrEmpty,
                    SignedAt = signedAt,
                    SignedObjectKey = "synthetic",
                    SignedHash = "synthetic",
                    ProviderReference = "synthetic"
                });
        return holding;
    }

    [Theory]
    [InlineData(false, false, false)]
    [InlineData(true, true, true)]
    public async Task ConfiguredHoldingOutsidePaymentWindowKeepsBalancesAndExistingReference(bool signed, bool late, bool hasCode)
    {
        var rig = new Rig();
        var holding = ConfiguredHolding(signed, late);
        rig.Register(holding, signed ? 100000 : 0);
        var existing = hasCode ? "BH12345678" : null;
        rig.Codes.GetAsync("Deposit", holding.Id, default).Returns(existing);
        Assert.False(HoldingPaymentDeadline.CanPay(holding, Now));

        var result = await rig.Service.DepositPositionAsync(holding.Id, default);

        Assert.Equal("750000", result.Required);
        Assert.Equal(signed ? "100000" : "0", result.Received);
        Assert.Equal(signed ? "650000" : "750000", result.Remaining);
        Assert.Equal(existing ?? PaymentRules.DepositReference(holding.Id), result.TransferReference);
        await rig.Codes.Received(1).GetAsync("Deposit", holding.Id, default);
        await rig.Codes.DidNotReceive().IssueAsync(Arg.Any<string>(), Arg.Any<Guid>(), Arg.Any<Guid>(), Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task InvalidHoldingSnapshotKeepsBalanceForReviewWithoutIssuingCode()
    {
        var rig = new Rig();
        var holding = ConfiguredHolding(signed: true, late: false);
        holding.RequiredDeposit += 1;
        rig.Register(holding, 100000);
        rig.Codes.GetAsync("Deposit", holding.Id, default).Returns("BH12345678");

        var result = await rig.Service.DepositPositionAsync(holding.Id, default);

        Assert.Equal("BH12345678", result.TransferReference);
        Assert.Equal("100000", result.Received);
        await rig.Codes.DidNotReceive().IssueAsync(Arg.Any<string>(), Arg.Any<Guid>(), Arg.Any<Guid>(), Arg.Any<CancellationToken>());
    }

    [Theory]
    [InlineData(false, false)]
    [InlineData(false, true)]
    [InlineData(true, true)]
    public async Task LegacyOrPayableConfiguredHoldingKeepsCodeIssuance(bool configured, bool hasSnapshot)
    {
        var rig = new Rig();
        var holding = configured ? ConfiguredHolding(signed: true, late: false) : new Contract
        {
            Kind = ContractKind.Holding,
            Status = ContractStatus.Draft,
            RequiredDeposit = 750000,
            Room = new Room { LocationId = Guid.NewGuid() }
        };
        if (!configured && hasSnapshot)
        {
            holding.RentAmount = 3000000;
            holding.AgreedPriceSnapshot = JsonSerializer.Serialize(new HoldingPriceSnapshot(holding.RentAmount,
                holding.RequiredDeposit, holding.StartDate, holding.EndDate, Now, "Legacy", Now,
                [new(Guid.Empty, "RENT", (int)ChargeCategory.Rent, (int)ChargingMethod.FixedPerRoomPerMonth,
                    holding.RentAmount, holding.StartDate, null, 0)]));
        }
        if (configured) Assert.True(HoldingPaymentDeadline.CanPay(holding, Now));
        rig.Register(holding, 0);
        rig.Codes.IssueAsync("Deposit", holding.Id, holding.Room.LocationId, default).Returns("BH12345678");

        var result = await rig.Service.DepositPositionAsync(holding.Id, default);

        Assert.Equal("BH12345678", result.TransferReference);
        Assert.Equal("750000", result.Remaining);
        await rig.Codes.Received(1).IssueAsync("Deposit", holding.Id, holding.Room.LocationId, default);
        await rig.Codes.DidNotReceive().GetAsync(Arg.Any<string>(), Arg.Any<Guid>(), Arg.Any<CancellationToken>());
    }
}
