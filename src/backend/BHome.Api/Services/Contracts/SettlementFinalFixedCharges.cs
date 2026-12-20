using System.Text.Json;
using BHome.Application.Billing;
using BHome.Application.PropertyManagement;
using BHome.Domain.Billing;
using BHome.Domain.PropertyManagement;

namespace BHome.Application.Contracts;

public sealed record FinalFixedChargeContext(SettlementChargeContext Context, Guid LocationId, DateOnly Period, DateOnly HandoverDate,
    BillingSchedule? Schedule, decimal MonthlyRent, string SignedContractHash, int OccupiedDays, Guid[] RecipientUserIds,
    IReadOnlyList<string> MissingInputs, IReadOnlyList<PolicyDto>? ContractCharges = null,
    PersonMonthOccupancy? People = null, Guid? RentCycleId = null,
    DateOnly? RentPeriodStart = null, DateOnly? RentPeriodEnd = null, DateOnly? RentCycleAnchor = null,
    IReadOnlyList<BillingOccupancy>? Occupancies = null, DateOnly? ServicePeriodStart = null, DateOnly? ServicePeriodEnd = null);
public sealed record FinalFixedChargePreview(string ChargeCode, string Name, DateOnly BillingPeriod, string Reference,
    [property: System.Text.Json.Serialization.JsonNumberHandling(System.Text.Json.Serialization.JsonNumberHandling.AllowReadingFromString | System.Text.Json.Serialization.JsonNumberHandling.WriteAsString)] decimal? Amount,
    FixedChargeSource? Calculation, Guid? ExistingReceivableId, IReadOnlyList<string> MissingInputs);
public sealed record FinalFixedChargeApproval(string ChargeCode, string ExpectedReference, bool PolicyAppliesToSignedTermsConfirmed);

public sealed partial class SettlementReceivablesService
{
    private async Task<IReadOnlyList<FinalFixedChargePreview>> FixedPreviewAsync(Guid id, CancellationToken token,
        bool staffProposal = false, bool servicesOnly = false, SettlementChargeContext? context = null)
    {
        if (fixedCoverage is null) throw new ContractException(503, "fixed_charge_pricing_unavailable");
        var source = await repository.FinalFixedAsync(id, token, context); var missing = source.MissingInputs.ToList();
        if (!staffProposal && !source.Context.InspectionConfirmed) missing.Add("owner_confirmed_inspection_required");
        if (source.Context.HasLegacyDeductions) missing.Add("legacy_deduction_requires_migration_review");
        if (source.Context.IsDevelopmentDemo && mode?.AllowDevelopmentDemo != true && mode?.AllowSandboxReceivingAccounts != true) throw ContractException.Conflict("development_payment_unavailable");
        if (source.Schedule is null) missing.Add("billing_schedule_required");
        if (missing.Count > 0) return [new("", "Tiền thuê và phí cố định", source.Period, "", null, null, null, missing.Distinct().Order().ToArray())];
        var schedule = source.Schedule!;
        var policies = (source.ContractCharges ?? []).Where(p => p.Method is ChargingMethod.FixedPerRoomPerMonth or ChargingMethod.FixedPerPersonPerMonth).ToList();
        if (source.ContractCharges is null) missing.Add("contract_price_snapshot_missing");
        if (!servicesOnly && !policies.Any(p => p.Category == ChargeCategory.Rent)) missing.Add("rate_Rent");
        if (missing.Count > 0) return [new("", "Tiền thuê và phí cố định", source.Period, "", null, null, null, missing)];
        var result = new List<FinalFixedChargePreview>();
        foreach (var policy in policies.Where(p => !servicesOnly || p.Category == ChargeCategory.ServiceFee).OrderBy(p => p.ChargeCode))
        {
            var v2Rent = policy.Category == ChargeCategory.Rent && source.RentCycleId is not null;
            var chargePeriod = v2Rent ? source.RentPeriodStart!.Value : policy.Category == ChargeCategory.Rent ? source.Period : source.ServicePeriodStart ?? source.Period;
            if (v2Rent && chargePeriod == source.RentCycleAnchor)
            {
                // The first rent is an initial-payment obligation, never a new
                // settlement receivable. Missing evidence blocks final review.
                if (settlementLedger is not IContractSettlementDetails details ||
                    !await details.VerifiedInitialRentCoveredAsync(id, chargePeriod, source.MonthlyRent, token))
                    result.Add(new(policy.ChargeCode, policy.Name, chargePeriod, "", null, null, null, ["initial_rent_payment_review_required"]));
                continue;
            }
            var coverage = v2Rent
                ? await fixedCoverage.ReadAsync(source.Context.View.RoomId, chargePeriod, policy.ChargeCode, token, source.RentCycleId)
                : await fixedCoverage.ReadAsync(source.Context.View.RoomId, chargePeriod, policy.ChargeCode, token);
            FixedChargeResult calculated;
            try
            {
                calculated = v2Rent
                    ? FixedChargeCalculation.CalculateContractRent(chargePeriod, source.RentPeriodEnd!.Value,
                        source.RentCycleId!.Value, policy, schedule, coverage)
                    : policy.Category != ChargeCategory.Rent && source.ServicePeriodEnd is { } serviceEnd && source.People is not null
                        ? FixedChargeCalculation.CalculateContractService(chargePeriod, serviceEnd, policy, schedule, source.SignedContractHash, coverage,
                            policy.UseActualResidents == true && source.Occupancies is not null
                                ? PersonMonthOccupancy.ForPolicy(chargePeriod, serviceEnd, source.Occupancies, policy, source.People) : source.People,
                            source.OccupiedDays)
                        : FixedChargeCalculation.Calculate(chargePeriod, policy, schedule, source.SignedContractHash, source.OccupiedDays, coverage,
                        policy.UseActualResidents == true
                            ? source.Occupancies is not null && source.People is not null
                                ? PersonMonthOccupancy.ForPolicy(chargePeriod, source.Occupancies, policy, source.People) : null
                            : source.People);
            }
            catch (Exception error) when (error is OverflowException or ArgumentOutOfRangeException) { throw ContractException.Invalid("settlement_amount_out_of_range"); }
            var existing = source.Context.View.Receivables.FirstOrDefault(r => r.Charge.ChargeLines().Any(line => line.FixedCharge == calculated.Source))?.Charge.Id;
            // The latest cumulative source remains authoritative after a zero acknowledgement.
            if (existing is null && calculated.Amount == 0)
                existing = source.Context.View.Receivables.FirstOrDefault(r => r.Charge.ChargeLines().Any(line => line.FixedCharge is { } prior &&
                    prior.BillingPeriod == chargePeriod && prior.ChargeCode == policy.ChargeCode && prior.PolicyReference == calculated.Source.PolicyReference &&
                    prior.RentCycleId == calculated.Source.RentCycleId &&
                    prior.CumulativePricedAmount == calculated.Source.CumulativePricedAmount && prior.OccupiedDays == calculated.Source.OccupiedDays &&
                    prior.ResidentCount == calculated.Source.ResidentCount && prior.PersonDays == calculated.Source.PersonDays))?.Charge.Id;
            var row = new FinalFixedChargePreview(policy.ChargeCode, policy.Name, chargePeriod, "", calculated.Amount, calculated.Source, existing, calculated.MissingInputs);
            result.Add(row with { Reference = "FIXED-" + Fingerprint(id, new { source.Context.View.Reference, source.HandoverDate, source.RecipientUserIds, row }) });
        }
        return result;
    }
    public async Task<IReadOnlyList<FinalFixedChargePreview>> PreviewFinalFixedAsync(Guid id, CancellationToken token)
    { await AuthorizeAsync(id, true, token); return await FixedPreviewAsync(id, token); }
    public async Task<SettlementReceivable> ApproveFinalFixedAsync(Guid id, FinalFixedChargeApproval input, Guid key, CancellationToken token)
    {
        await AuthorizeAsync(id, true, token);
        if (key == Guid.Empty || !input.PolicyAppliesToSignedTermsConfirmed || string.IsNullOrWhiteSpace(input.ChargeCode) || string.IsNullOrWhiteSpace(input.ExpectedReference))
            throw ContractException.Invalid("fixed_charge_policy_confirmation_required");
        return await repository.TransactionAsync(id, async () =>
        {
            var fingerprint = Fingerprint(id, input); var previous = await repository.ChargeOperationAsync(Actor, key, token);
            if (previous is not null)
            {
                if (previous.ContractId != id || previous.Kind != "FinalFixed" || previous.Fingerprint != fingerprint) throw ContractException.Conflict("settlement_idempotency_conflict");
                if (previous.IsDevelopmentDemo && mode?.AllowDevelopmentDemo != true && mode?.AllowSandboxReceivingAccounts != true) throw ContractException.Conflict("development_payment_unavailable");
                return previous;
            }
            await AuthorizeAsync(id, true, token);
            if (await repository.LatestFinancialCloseAsync(id, token) is not null)
                throw ContractException.Conflict("settlement_financial_already_closed");
            var row = (await FixedPreviewAsync(id, token)).SingleOrDefault(p => p.ChargeCode == input.ChargeCode) ?? throw ContractException.Conflict("fixed_charge_inputs_required");
            if (row.Reference != input.ExpectedReference) throw ContractException.Conflict("settlement_review_changed");
            if (row.ExistingReceivableId is not null) throw ContractException.Conflict("settlement_source_already_charged");
            if (row.MissingInputs.Count > 0 || row.Amount is null || row.Calculation is null) throw ContractException.Conflict("fixed_charge_inputs_required");
            var channel = await NewPaymentModeAsync(id, token);
            var charge = await BuildFinalFixedChargeAsync(id, row, Actor, key, fingerprint, channel, token);
            await repository.SaveChargeAsync(charge, token); return charge;
        }, token);
    }
    private async Task<SettlementReceivable> BuildFinalFixedChargeAsync(Guid id, FinalFixedChargePreview row,
        Guid owner, Guid key, string fingerprint, string? channel, CancellationToken token,
        SettlementChargeContext? settlementContext = null, IReadOnlyList<DeductionEvidence>? verifiedProofs = null)
    {
        if (row.MissingInputs.Count > 0 || row.Amount is null || row.Calculation is null || row.ExistingReceivableId is not null)
            throw ContractException.Conflict("fixed_charge_inputs_required");
        var context = await repository.FinalFixedAsync(id, token, settlementContext);
        var proofs = verifiedProofs ?? await SettlementInspectionEvidence.CaptureAsync(evidence, id, context.Context.EvidenceIds, token);
        return new SettlementReceivable(Guid.NewGuid(), id, context.Context.View.RoomId, "FinalFixed",
            $"fixed:{id:N}:{row.BillingPeriod:yyyyMM}:{row.ChargeCode}:{Fingerprint(id, row.Calculation)}",
            context.Context.InspectionId, context.Context.InspectionVersion, null, row.Amount.Value, row.Name,
            JsonSerializer.Serialize(new
            {
                kind = "OwnerConfirmedFixedSettlement/v1",
                row.Calculation,
                context.SignedContractHash,
                context.HandoverDate,
                scheduleVersion = context.Schedule!.Version,
                policyAppliesToSignedTermsConfirmed = true
            }),
            proofs, context.RecipientUserIds, owner, clock.GetUtcNow(), key, fingerprint, channel is null ? context.Context.IsDevelopmentDemo : channel == "Test", FixedCharge: row.Calculation, PaymentMode: channel);
    }
}
