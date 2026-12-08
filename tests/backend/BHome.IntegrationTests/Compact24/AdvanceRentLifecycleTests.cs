using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using BHome.Application.Contracts;
using BHome.Application.Finance;
using BHome.Application.PaymentsDebt;
using BHome.Domain.TenantContracts;
using BHome.Infrastructure.PaymentsDebt;
using BHome.Infrastructure.Persistence;
using BHome.Infrastructure.Persistence.Compact24;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace BHome.IntegrationTests.Compact24;

public sealed partial class SePayIntegrationTests
{
    [CompactPostgresFact]
    public async Task AdvanceRentSurvivesSourceDepartureAndReturnsUnusedRentOnlyToVerifiedSourcePayerAtRoomEnd()
    {
        await using var scenario = await Create();
        var source = await AdvanceContract(scenario);
        using var owner = await scenario.Client(scenario.Owner);
        async Task<HttpResponseMessage> Command(string path, object input, Guid? key = null)
        {
            using var request = new HttpRequestMessage(HttpMethod.Post, path) { Content = JsonContent.Create(input) };
            request.Headers.Add("Idempotency-Key", (key ?? Guid.NewGuid()).ToString());
            return await owner.SendAsync(request);
        }
        var instructions = await owner.PostAsync($"/api/v1/contracts/{source.Id}/initial-payment/transfer-instructions", null);
        instructions.EnsureSuccessStatusCode();
        var quote = (await instructions.Content.ReadFromJsonAsync<MainInitialPaymentView>())!;
        (await scenario.Send(12100000, code: quote.TransferReference)).EnsureSuccessStatusCode();
        await using var scope = scenario.Host.Services.CreateAsyncScope();
        var archive = scope.ServiceProvider.GetRequiredService<Compact24ArchiveContext>();
        var runtime = scope.ServiceProvider.GetRequiredService<BHomePersistenceContext>();
        var advance = scope.ServiceProvider.GetRequiredService<IAdvanceRentPayments>();
        var funded = (await advance.ReadAsync(source.Id, true, default))!;
        var receiptId = funded.SourcePaymentId!.Value;
        var payerRoute = $"/api/v1/payment-transactions/{receiptId}/external-payer";
        var context = (await owner.GetFromJsonAsync<ExternalPaymentPayerContext>(payerRoute))!;
        Assert.Empty(context.Problems);
        var confirmed = await Command(payerRoute, new ExternalPaymentPayerInput(context.TransferFingerprint,
            "SYNTHETIC PARENT PAYER", "SYNTHETIC VERIFIED BANK SOURCE", true, true));
        Assert.True(confirmed.IsSuccessStatusCode, await confirmed.Content.ReadAsStringAsync());
        var payer = (await confirmed.Content.ReadFromJsonAsync<ExternalPaymentPayer>())!;
        var first = await archive.Set<Contract>().SingleAsync(c => c.Id == source.Id);
        first.Status = ContractStatus.Active; first.ActivatedAt = DateTimeOffset.UtcNow; first.ActivatedByUserId = scenario.Owner;
        await archive.SaveChangesAsync();
        var remaining = await AdvanceContract(scenario, 1, source.RoomId, 1);
        // The existing initial-payment read joins a newly signed MAIN to the
        // room's ongoing tenancy under the same protected room transaction.
        var shared = (await owner.GetFromJsonAsync<MainInitialPaymentView>($"/api/v1/contracts/{remaining.Id}/initial-payment"))!;
        Assert.True(shared.Paid);
        Assert.Equal(0, shared.OutstandingAmount);
        Assert.Equal(1, await runtime.Database.SqlQuery<int>($"""
            SELECT count(*)::integer AS "Value" FROM advance_rent_tenancy_contracts WHERE contract_id={remaining.Id}
            """).SingleAsync());
        var roomQuote = await advance.QuoteAsync(source.RoomId, remaining.StartDate, remaining.EndDate,
            remaining.RentAmount, 1, "Test", remaining.Id, default);
        Assert.False(roomQuote.RegistrationAllowed);
        Assert.Single(roomQuote.Periods);
        Assert.NotNull(roomQuote.RoomPaidPeriods);
        Assert.Equal(4, roomQuote.RoomPaidPeriods.Count);
        Assert.Equal(funded.Periods, roomQuote.RoomPaidPeriods);
        Assert.Equal(new[] { "INITIAL", "AVAILABLE", "AVAILABLE", "AVAILABLE" },
            roomQuote.RoomPaidPeriods.Select(p => p.Status));
        Assert.Null(roomQuote.SourcePaymentId);
        Assert.Null(roomQuote.Allocations);
        var webJson = new JsonSerializerOptions(JsonSerializerDefaults.Web);
        var paidJson = JsonSerializer.SerializeToElement(roomQuote, webJson).GetProperty("roomPaidPeriods");
        foreach (var period in paidJson.EnumerateArray())
            Assert.Equal(new[] { "amount", "endDate", "startDate", "status" },
                period.EnumerateObject().Select(p => p.Name).OrderBy(name => name, StringComparer.Ordinal));
        var otherModeQuote = await advance.QuoteAsync(source.RoomId, remaining.StartDate, remaining.EndDate,
            remaining.RentAmount, 1, "Live", remaining.Id, default);
        Assert.Null(otherModeQuote.RoomPaidPeriods);
        Assert.False(JsonSerializer.SerializeToElement(otherModeQuote, webJson).TryGetProperty("roomPaidPeriods", out _));
        var last = await archive.Set<Contract>().SingleAsync(c => c.Id == remaining.Id);
        last.Status = ContractStatus.Active; last.ActivatedAt = DateTimeOffset.UtcNow; last.ActivatedByUserId = scenario.Owner;
        first.Status = ContractStatus.Terminated; first.ActualEndDate = source.StartDate;
        var inspection = new HandoverSnapshot(source.StartDate, "SYNTHETIC", "SYNTHETIC", "SYNTHETIC", "SYNTHETIC", [], null!, null!, []);
        archive.Add(new ContractFinalInspection
        {
            ContractId = source.Id,
            BaselineContractId = source.Id,
            BaselineVersion = 1,
            Version = 1,
            BaselineSnapshot = JsonSerializer.Serialize(inspection),
            ObservedSnapshot = JsonSerializer.Serialize(inspection),
            StaffId = scenario.Owner,
            InspectedAt = DateTimeOffset.UtcNow,
            OwnerDecision = "Confirmed",
            OwnerId = scenario.Owner,
            OwnerReason = "SYNTHETIC VERIFIED",
            ReviewedAt = DateTimeOffset.UtcNow,
            NoAdditionalCharges = true
        });
        archive.Add(new ContractMoveOut
        {
            ContractId = source.Id,
            Status = MoveOutStatus.Inspected,
            ProposedDate = source.StartDate,
            Reason = "SYNTHETIC SOURCE DEPARTURE",
            RequestedByUserId = scenario.Tenants[0],
            ApprovedByUserId = scenario.Owner,
            ApprovedAt = DateTimeOffset.UtcNow,
            InspectedAt = DateTimeOffset.UtcNow
        });
        await archive.SaveChangesAsync();
        async Task TryRelease(Guid? departing = null)
        {
            await using var transaction = await runtime.Database.BeginTransactionAsync();
            await AdvanceRentUsage.ReleaseAtAcceptedRoomEndAsync(runtime, departing ?? source.Id, default);
            await transaction.CommitAsync();
        }
        await TryRelease();
        var continuing = await advance.ReadAsync(last.Id, false, default);
        Assert.NotNull(continuing);
        Assert.Equal("FUNDED", continuing.Status);
        Assert.Equal(9000000m, continuing.UnusedAmount);
        Assert.Null(continuing.SourcePaymentId);
        Assert.Equal(0m, (await scope.ServiceProvider.GetRequiredService<IRefundRepository>().SourceAsync(receiptId, default)).Excess);
        last.Status = ContractStatus.Expired;
        await archive.SaveChangesAsync();
        await TryRelease();
        Assert.Equal("FUNDED", (await advance.ReadAsync(last.Id, true, default))!.Status);
        last.Status = ContractStatus.Active;
        await archive.SaveChangesAsync();
        // Capture a checkout while the old physical tenancy is still open.
        // It must not activate a never-arrived tenant after the accepted exit.
        var staleArrival = await AdvanceContract(scenario, 1, source.RoomId, 0);
        var staleRoute = $"/api/v1/contracts/{staleArrival.Id}/initial-payment";
        var staleResponse = await owner.GetAsync(staleRoute);
        Assert.True(staleResponse.IsSuccessStatusCode, await staleResponse.Content.ReadAsStringAsync());
        var initialLedger = scope.ServiceProvider.GetRequiredService<IMainInitialPaymentLedger>();
        // Current GET delegates to the common checkout and need not persist a
        // peer order. Preserve a genuine pre-PA1-style shared order explicitly
        // to prove such historical checkout evidence cannot cross room end.
        var historicalCheckout = JsonSerializer.Serialize(new MainInitialOrder(staleArrival.Id, scenario.Location,
            staleArrival.SnapshotHashOrEmpty, staleArrival.RequiredDeposit, staleArrival.RentAmount, [], DateTimeOffset.UtcNow,
            SharedDepositContractId: source.Id, SharedRentContractId: source.Id, RoomScopeResolved: true,
            RoomScopeMode: "Test", CalculationVersion: 2), webJson);
        await runtime.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO operational_tasks(id,task_type,location_id,source_key,status,task_data)
            VALUES({Guid.NewGuid()},'COMMAND',{scenario.Location},{"main-initial-v2:" + staleArrival.Id},'Issued',
              jsonb_build_object('recordType','MainInitialPaymentV1','state',CAST({historicalCheckout} AS jsonb)))
            """);
        var oldCheckout = (await initialLedger.ReadAsync(staleArrival.Id, default))!;
        Assert.NotNull(oldCheckout.SharedDepositContractId);
        Assert.True(await initialLedger.SatisfiedAsync(staleArrival.Id, default));
        archive.Add(new ContractFinalInspection
        {
            ContractId = last.Id,
            BaselineContractId = last.Id,
            BaselineVersion = 1,
            Version = 1,
            BaselineSnapshot = JsonSerializer.Serialize(inspection),
            ObservedSnapshot = JsonSerializer.Serialize(inspection),
            StaffId = scenario.Owner,
            InspectedAt = DateTimeOffset.UtcNow,
            OwnerDecision = "Confirmed",
            OwnerId = scenario.Owner,
            OwnerReason = "SYNTHETIC ACCEPTED FINAL ROOM DEPARTURE",
            ReviewedAt = DateTimeOffset.UtcNow,
            NoAdditionalCharges = true
        });
        archive.Add(new ContractMoveOut
        {
            ContractId = last.Id,
            Status = MoveOutStatus.Inspected,
            ProposedDate = source.StartDate,
            Reason = "SYNTHETIC FINAL ROOM DEPARTURE",
            RequestedByUserId = scenario.Tenants[1],
            ApprovedByUserId = scenario.Owner,
            ApprovedAt = DateTimeOffset.UtcNow,
            InspectedAt = DateTimeOffset.UtcNow
        });
        await archive.SaveChangesAsync();
        // Real close ordering: the last contract remains Active until verified
        // refunds complete; PA1 source release must not make the room reusable.
        await TryRelease(last.Id);
        await TryRelease(last.Id);
        var released = (await advance.ReadAsync(source.Id, true, default))!;
        Assert.Equal("SETTLED", released.Status);
        Assert.Equal(ContractStatus.Active, last.Status);
        Assert.Null(last.ActualEndDate);
        Assert.Equal(HttpStatusCode.OK, (await owner.GetAsync($"/api/v1/contracts/{last.Id}/initial-payment")).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await owner.GetAsync(staleRoute)).StatusCode);
        Assert.False(await initialLedger.SatisfiedAsync(staleArrival.Id, default));
        var blockedQuote = await Assert.ThrowsAsync<ContractException>(() => advance.QuoteAsync(source.RoomId,
            source.StartDate, source.EndDate, source.RentAmount, 1, "Test", null, default));
        Assert.Equal("shared_initial_payment_requires_review", blockedQuote.Code);
        await using (var pendingJoin = await runtime.Database.BeginTransactionAsync())
        {
            var error = await Assert.ThrowsAsync<ContractException>(() =>
                AdvanceRentUsage.JoinCurrentTenancyAsync(runtime, staleArrival, default));
            Assert.Equal("shared_initial_payment_requires_review", error.Code);
        }
        var refunds = scope.ServiceProvider.GetRequiredService<IRefundRepository>();
        var refundSource = await refunds.SourceAsync(receiptId, default);
        Assert.Equal(9000000m, refundSource.Excess);
        Assert.Empty(refundSource.Beneficiaries);
        Assert.NotNull(refundSource.ExternalBeneficiary);
        Assert.Equal(payer.Id, refundSource.ExternalBeneficiary.AttestationId);
        Assert.Equal(last.Id, refundSource.AdvanceRentSettlementContractId);
        var refundRoute = $"/api/v1/payment-transactions/{receiptId}/refunds";
        var wrong = await Command(refundRoute, new RefundInput(last.RepresentativeResidentId, 9000000,
            "SYNTHETIC WRONG LAST REPRESENTATIVE", true));
        Assert.Equal(HttpStatusCode.Conflict, wrong.StatusCode);
        var key = Guid.NewGuid();
        var input = new RefundInput(null, 9000000, "SYNTHETIC RETURN UNUSED RENT TO SOURCE PAYER", true, payer.Id);
        var responses = await Task.WhenAll(Command(refundRoute, input, key), Command(refundRoute, input, key));
        foreach (var response in responses) Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync());
        var requested = (await responses[0].Content.ReadFromJsonAsync<RefundView>())!;
        Assert.Equal(requested.Id, (await responses[1].Content.ReadFromJsonAsync<RefundView>())!.Id);
        Assert.Equal("EXTERNAL", requested.BeneficiaryKind);
        Assert.Null(requested.BeneficiaryResidentId);
        Assert.Equal(payer.Id, requested.ExternalPayerAttestationId);
        Assert.Equal(HttpStatusCode.Conflict, (await Command(refundRoute,
            new RefundInput(null, 1, "SYNTHETIC DOUBLE REFUND", true, payer.Id))).StatusCode);
        last.Status = ContractStatus.Terminated; last.ActualEndDate = source.StartDate;
        await archive.SaveChangesAsync();
        // Completing the old contract does not revive a stale shared order.
        Assert.False(await initialLedger.SatisfiedAsync(staleArrival.Id, default));
        Assert.Equal(HttpStatusCode.Conflict, (await owner.GetAsync(staleRoute)).StatusCode);
        var newcomer = await AdvanceContract(scenario, 1, source.RoomId, 1);
        Assert.Null(await advance.ReadAsync(newcomer.Id, false, default));
        Assert.Null((await advance.QuoteAsync(source.RoomId, newcomer.StartDate, newcomer.EndDate,
            newcomer.RentAmount, 1, "Test", newcomer.Id, default)).RoomPaidPeriods);
        var newCheckoutResponse = await owner.GetAsync($"/api/v1/contracts/{newcomer.Id}/initial-payment");
        Assert.True(newCheckoutResponse.IsSuccessStatusCode, await newCheckoutResponse.Content.ReadAsStringAsync());
        var newCheckout = (await newCheckoutResponse.Content.ReadFromJsonAsync<MainInitialPaymentView>())!;
        Assert.Equal(100000m, newCheckout.OutstandingDeposit);
        Assert.Null((await initialLedger.ReadAsync(newcomer.Id, default))!.SharedDepositContractId);
        Assert.Equal(HttpStatusCode.OK, (await owner.GetAsync($"/api/v1/contracts/{newcomer.Id}/initial-payment")).StatusCode);
        Assert.Equal(0, await runtime.Database.SqlQuery<int>($"""
            SELECT count(*)::integer AS "Value" FROM advance_rent_tenancy_contracts
            WHERE contract_id={newcomer.Id}
            """).SingleAsync());
    }
}
