using BHome.Application.Common;
using System.Text.Json;
using BHome.Domain.IdentityAccess;
using BHome.Domain.PropertyManagement;
using BHome.Domain.TenantContracts;

namespace BHome.Application.Contracts;

public sealed partial class ContractService
{
    internal Task CompleteInternalHoldingSigningAsync(Contract contract, CancellationToken t, bool anonymousTenant = false)
    {
        if (!anonymousTenant) Role(Roles.Owner);
        return LockHoldingPriceAsync(contract, "SigningAndDepositCompleted", clock.GetUtcNow(), t, providerVerified: anonymousTenant);
    }
    private async Task ValidateHoldingOwnerSigningAsync(Contract c, CancellationToken t)
    {
        if (c.Kind != ContractKind.Holding) return;
        if (c.HoldingExpiryAt <= HoldingPaymentDeadline.LifecycleNow(c, clock)) throw ContractException.Conflict("holding_expired");
        if (AnonymousContractSigningService.HoldingOwnerHasSigned(c) || c.ApprovedAt is not null) return;
        if (c.Room.Status != RoomStatus.Available) throw ContractException.Conflict("room_not_available_for_holding");
        var prices = await repository.ResolvePricesAsync(c.RoomId, c.StartDate, t);
        if (prices.Charges.SingleOrDefault(x => x.ChargeCode == "RENT")?.Rate != c.RentAmount ||
            !ContractChargeSnapshot.Read(c).Charges.SequenceEqual(ContractChargeSnapshot.FromPolicies(c, prices.Charges)))
            throw ContractException.Conflict("holding_approved_price_changed");
    }
    private bool HoldingSigned(Contract c) => c.SigningMode == ContractSigningModes.Internal ? AnonymousContractSigningService.Complete(c) : new[] { c.OwnerSignerId, c.TenantUserId }.All(signer =>
        c.Signatures.Any(s => s.SignerUserId == signer && CompleteSignature(s, c) && s.SignedAt is not null &&
            s.SnapshotHash == c.SnapshotHashOrEmpty && !string.IsNullOrWhiteSpace(s.SignedObjectKey) &&
            !string.IsNullOrWhiteSpace(s.SignedHash) && !string.IsNullOrWhiteSpace(s.ProviderReference)));

    private async Task LockHoldingPriceAsync(Contract c, string trigger, DateTimeOffset at, CancellationToken token, decimal incomingAmount = 0, bool providerVerified = false)
    {
        if (c.Kind != ContractKind.Holding || c.PriceLockedAt.HasValue) return;
        if (c.ApprovedAt is null && !AnonymousContractSigningService.HoldingOwnerHasSigned(c))
            throw ContractException.Conflict("holding_owner_signature_required");
        // Legacy sandbox workflows historically did not lock a price snapshot
        // on simulated signatures. Only configured policy needs a timely lock.
        var simulated = c.IsDevelopmentDemo && HoldingPaymentDeadline.Policy(c) is not null &&
            SandboxSignatures.Read(c) is { TenantAt: not null } sandbox && sandbox.OwnerConfirmed(c);
        if ((!HoldingSigned(c) && !simulated) || await repository.DepositTotalAsync(c.Id, token) + incomingAmount != c.RequiredDeposit) return;
        if (HoldingPaymentDeadline.Policy(c) is not null && !HoldingPaymentDeadline.CanPay(c, at))
            throw ContractException.Conflict("holding_deposit_requires_manual_review");
        if (await repository.HoldingConflictAsync(c.RoomId, c.Id, c.StartDate, c.EndDate, token))
            throw ContractException.Conflict("room_contract_conflict");
        var approved = ContractChargeSnapshot.Read(c);
        var charges = approved.Charges;
        if (charges.SingleOrDefault(x => x.ChargeCode == "RENT")?.Rate != c.RentAmount)
            throw ContractException.Conflict("holding_approved_price_changed");
        var signedAt = HoldingPaymentDeadline.SigningCompletedAt(c) ?? (c.SigningMode == ContractSigningModes.Internal ? AnonymousContractSigningService.AcceptedEvidence(c)!.OwnerAcceptedAt!.Value :
            c.Signatures.Where(s => CompleteSignature(s, c)).Max(s => s.SignedAt)!.Value);
        var instant = (at > signedAt ? at : signedAt).ToUniversalTime();
        trigger = "SigningAndDepositCompleted";
        // Only the lock metadata changes. The signed charge list remains identical.
        var snapshot = approved with { Trigger = trigger, LockedAt = instant };
        c.AgreedPriceSnapshot = JsonSerializer.Serialize(snapshot);
        c.PriceLockTrigger = trigger;
        c.PriceLockedAt = instant;
        if (providerVerified) repository.AuditAnonymous("ProviderHoldingPriceLocked", c.Id, clock.GetUtcNow());
        else Audit("HoldingPriceLocked", c.Id);
    }

    public async Task<ContractId> CreateHoldingAsync(HoldingDraftInput input, Guid key, CancellationToken token)
    {
        Role(Roles.Owner, Roles.Staff); Validate(input); Money(input.HoldingDeposit);
        var now = clock.BusinessUtcNow();
        if (input.OwnerSignerId == input.TenantUserId || input.StartDate == default || input.EndDate <= input.StartDate ||
            input.ExpiresAt.Offset != TimeSpan.Zero || input.ExpiresAt <= (input.HoldingDays.HasValue ? clock.GetUtcNow() : now) || input.ResidentIds is null || input.ResidentIds.Length != 1 ||
            input.ResidentIds.Distinct().Count() != input.ResidentIds.Length || !input.ResidentIds.Contains(input.RepresentativeResidentId) ||
            input.ReservedCapacity is <= 0 || input.ReservedCapacity is { } capacity && capacity < input.ResidentIds.Length)
            throw ContractException.Invalid("invalid_holding_terms");
        await ScopeRoom(input.RoomId, token);
        return await repository.InTransactionAsync(input.RoomId, async () =>
        {
            await ScopeRoom(input.RoomId, token);
            if (await Replay(key, "holding-draft", input, token) is { } prior) return new ContractId(prior);
            var room = await repository.RoomAsync(input.RoomId, token) ?? throw ContractException.Missing();
            if (room.Status != RoomStatus.Available || input.ReservedCapacity > room.Capacity)
                throw ContractException.Conflict("room_not_available_for_holding");
            if (await repository.HoldingConflictAsync(input.RoomId, Guid.Empty, input.StartDate, input.EndDate, token))
                throw ContractException.Conflict("room_contract_conflict");
            if (!await repository.ActiveUserInRoleAsync(input.OwnerSignerId, Roles.Owner, token) ||
                input.TenantUserId is { } tenant && !await repository.ActiveUserInRoleAsync(tenant, Roles.Tenant, token))
                throw ContractException.Invalid("invalid_contract_signers");
            var residents = await repository.ResidentsAsync(input.RoomId, input.ResidentIds, token);
            if (residents.Count != input.ResidentIds.Length || residents.Any(r => r.VerificationStatus != IdentityVerificationStatus.Verified))
                throw ContractException.Invalid("verified_residents_required");
            if (residents.Any(r => r.Id != input.RepresentativeResidentId && r.ResidentType != ResidentType.CoOccupant))
                throw ContractException.Invalid("individual_representatives_require_separate_contracts");
            if (residents.Single(r => r.Id == input.RepresentativeResidentId).TenantUserId is { } linked && linked != input.TenantUserId)
                throw ContractException.Invalid("tenant_account_mismatch");
            var prices = await repository.ResolvePricesAsync(input.RoomId, input.StartDate, token);
            var rent = prices.Charges.SingleOrDefault(x => x.ChargeCode == "RENT")
                ?? throw ContractException.Conflict("rent_policy_required");
            Money(rent.Rate, false);
            var (configured, holdingConfiguration, lessor) = await PrepareHoldingCoreAsync(input.RoomId, room.LocationId, token, input.HoldingDays);
            if (input.OwnerSignerId != holdingConfiguration.OwnerUserId)
                throw ContractException.Invalid("invalid_contract_signers");
            if (input.SettingsVersion != configured.SettingsVersion ||
                !configured.IsLegacyPolicy && (input.HoldingDays != configured.HoldingDays || input.PreviewMonthlyRent != configured.MonthlyRent) ||
                configured.MonthlyRent != decimal.Truncate(rent.Rate) || configured.HoldingDeposit != input.HoldingDeposit ||
                configured.StartDate != input.StartDate || configured.EndDate != input.EndDate ||
                configured.ExpiresAt != input.ExpiresAt || configured.Terms != input.Terms.Trim())
                throw ContractException.Conflict("holding_configuration_changed_reload");
            var c = new Contract
            {
                RoomId = input.RoomId,
                OwnerSignerId = input.OwnerSignerId,
                TenantUserId = input.TenantUserId,
                SigningMode = input.TenantUserId is null ? ContractSigningModes.Internal : "",
                RepresentativeResidentId = input.RepresentativeResidentId,
                Kind = ContractKind.Holding,
                StartDate = configured.StartDate,
                EndDate = configured.EndDate,
                HoldingExpiryAt = configured.ExpiresAt,
                ReservedCapacity = input.ReservedCapacity ?? checked((short)input.ResidentIds.Length),
                // Policy rates have decimal scale, while contract VND columns use numeric(18,0).
                // Seal the representation that survives persistence so signing can verify it.
                RentAmount = configured.MonthlyRent,
                RequiredDeposit = configured.HoldingDeposit,
                Terms = configured.Terms,
                IsDevelopmentDemo = DemoEnabled,
                PaymentMode = await ConfiguredPaymentModeAsync(room.LocationId, input.OwnerSignerId, token)
            };
            c.Residents = residents.Select(r => new ContractResident
            {
                ContractId = c.Id,
                ResidentId = r.Id,
                Role = r.Id == input.RepresentativeResidentId ? ResidentType.Representative : ResidentType.CoOccupant,
                ResidenceFrom = c.StartDate
            }).ToList();
            await ContractChargeSnapshot.RejectUtilityProfileAsync(repository, c, token);
            var policySnapshot = configured.IsLegacyPolicy ? null : new HoldingPolicySnapshot(
                new(configured.MaxHoldingDays!.Value, configured.MinDepositPercent!.Value, configured.DailyDepositPercent!.Value, configured.PaymentDeadlineHours!.Value),
                configured.HoldingDays!.Value, configured.ExpiresAt, configured.MinDepositAmount!.Value,
                configured.DailyDepositAmount!.Value, configured.ExpectedSecurityDeposit!.Value);
            ContractChargeSnapshot.Store(c, ContractChargeSnapshot.FromPolicies(c, prices.Charges), "HoldingDraft", now,
                holdingSettingsVersion: configured.SettingsVersion, holdingPolicy: policySnapshot);
            if (operatingPolicies is not null) await operatingPolicies.BindDraftAsync(c, token);
            await repository.AssignDisplayCodeAsync(c, now, token);
            Seal(c); repository.Add(c); Audit("HoldingDraftCreated", c.Id);
            if (dynamicTemplates?.HoldingEnabled == true)
            {
                await repository.FlushAsync(token);
                var parties = handoverPartyData ?? throw new ContractException(503, "holding_contract_document_source_unavailable");
                var settings = lessor ?? throw ContractException.Conflict("owner_contract_settings_required");
                c.Room = room;
                await dynamicTemplates.BindHoldingAsync(c, room.LocationId, settings.Owner, await parties.IdentityAsync(c.RoomId, c.RepresentativeResidentId, token), await parties.PhoneAsync(c.RoomId, c.RepresentativeResidentId, token), token);
            }
            Remember(key, "holding-draft", input, c.Id); return new ContractId(c.Id);
        }, token);
    }

    public Task<ContractView> ApproveHoldingAsync(Guid id, HoldingDecisionInput input, Guid key, CancellationToken token)
    {
        Validate(input);
        return Mutate(id, [Roles.Owner], async c =>
        {
            if (await Replay(key, "holding-approve", new { id, input }, token) is not null) return View(c);
            if (c.Kind != ContractKind.Holding || c.Status != ContractStatus.Draft || c.HoldingExpiryAt <= HoldingPaymentDeadline.LifecycleNow(c, clock))
                throw ContractException.Conflict("holding_not_pending_approval");
            if (c.ApprovedAt.HasValue) throw ContractException.Conflict("holding_already_approved");
            if (await repository.HoldingConflictAsync(c.RoomId, c.Id, c.StartDate, c.EndDate, token))
                throw ContractException.Conflict("room_contract_conflict");
            var prices = await repository.ResolvePricesAsync(c.RoomId, c.StartDate, token);
            if (prices.Charges.SingleOrDefault(x => x.ChargeCode == "RENT")?.Rate != c.RentAmount)
                throw ContractException.Conflict("holding_approved_price_changed");
            var charges = ContractChargeSnapshot.FromPolicies(c, prices.Charges);
            if (!string.IsNullOrWhiteSpace(c.AgreedPriceSnapshot) && c.AgreedPriceSnapshot != "{}" &&
                !ContractChargeSnapshot.SameDraftChargeReferences(ContractChargeSnapshot.Read(c).Charges, charges))
                throw ContractException.Conflict("holding_approved_price_changed");
            var approvedAt = clock.GetUtcNow();
            ContractChargeSnapshot.Store(c, charges, "OwnerApproved", approvedAt);
            await ContractChargeSnapshot.ValidateBindingAsync(repository, c, token);
            c.ApprovedByUserId = Actor; c.ApprovedAt = approvedAt; c.ApprovalReason = input.Reason.Trim();
            Seal(c);
            Audit("HoldingApproved", id); Remember(key, "holding-approve", new { id, input }, id); return View(c);
        }, token);
    }

    public async Task<HoldingDepositStatus> HoldingDepositAsync(Guid id, CancellationToken token)
    {
        var c = await Load(id, [Roles.Owner, Roles.Staff, Roles.Tenant], token);
        if (c.Kind != ContractKind.Holding) throw ContractException.Missing();
        var verified = await repository.DepositTotalAsync(id, token);
        HoldingDispositionView? disposition = null;
        if (c.Status == ContractStatus.Cancelled && !user.IsInRole(Roles.Staff))
        {
            var review = (await repository.SettlementReviewsAsync(id, token)).FirstOrDefault(r => HoldingCancellationRules.Decode(r) is not null);
            var decision = HoldingCancellationRules.Decode(review);
            if (decision is not null)
            {
                var reference = HoldingCancellationRules.Reference(id, review!);
                var position = depositPositions is null ? null : await depositPositions.ReadAsync([id], token, reference);
                var valid = position is not null && position.Received == decision.VerifiedDeposit && verified == decision.VerifiedDeposit && position.Allocated == 0 && position.UnclassifiedRefunds == 0;
                var status = !valid ? "PendingManualReview" : decision.VerifiedDeposit == 0 ? "NotRequired" : decision.Cause == HoldingCancellationCause.TenantVoluntary
                    ? position!.Refunded == 0 && position.Reserved == 0 ? "Forfeited" : "PendingManualReview"
                    : position!.Refunded == decision.RefundRequired && position.Reserved == 0 ? "RefundCompleted" : position.Reserved > 0 ? "RefundReserved" : "RefundPending";
                disposition = new(decision.Cause.ToString(), status, decision.ForfeitedAmount, decision.RefundRequired, position?.Refunded ?? 0, position?.Reserved ?? 0, reference);
            }
        }
        return new(id, verified >= c.RequiredDeposit ? "Verified" : verified > 0 ? "Partial" : "Pending",
            c.RequiredDeposit, verified, Math.Max(0, c.RequiredDeposit - verified), verified > c.RequiredDeposit || !user.IsInRole(Roles.Staff) &&
            (c.Status == ContractStatus.Expired && verified > 0 || c.Status == ContractStatus.Cancelled && (disposition is null || disposition.Status == "PendingManualReview")),
            c.PriceLockedAt, c.PriceLockTrigger, disposition, HoldingPaymentDeadline.DueAt(c));
    }

    public async Task ConfirmHoldingDepositAllocationAsync(Guid id, decimal amount, DateTimeOffset verifiedAt, CancellationToken token)
    {
        Role(Roles.Owner); Money(amount, false);
        await repository.WithLockedContractAsync(id, async _ =>
        {
            var c = await Load(id, [Roles.Owner], token);
            if (c.Kind != ContractKind.Holding || c.ApprovedAt is null && !AnonymousContractSigningService.HoldingOwnerHasSigned(c) || c.Status is ContractStatus.Expired or ContractStatus.Cancelled or ContractStatus.Converted ||
                !HoldingPaymentDeadline.CanPay(c, verifiedAt)) throw ContractException.Conflict("holding_deposit_requires_manual_review");
            if (await repository.HoldingConflictAsync(c.RoomId, c.Id, c.StartDate, c.EndDate, token)) throw ContractException.Conflict("room_contract_conflict");
            await LockHoldingPriceAsync(c, "VerifiedDeposit", verifiedAt, token, amount);
            return true;
        }, token);
    }
    public async Task<bool> CanAcceptHoldingDepositAsync(Guid id, CancellationToken t)
    {
        var c = await Load(id, [Roles.Owner], t);
        return !await repository.HoldingConflictAsync(c.RoomId, c.Id, c.StartDate, c.EndDate, t);
    }

    // Trusted provider pathway. The caller holds the payment, Location and Room locks.
    internal async Task<bool> ConfirmProviderHoldingDepositAsync(Guid id, decimal amount, DateTimeOffset verifiedAt, CancellationToken token)
    {
        Money(amount, false);
        return await repository.WithLockedContractAsync(id, async contract =>
        {
            if (contract.Kind != ContractKind.Holding || contract.ApprovedAt is null && !AnonymousContractSigningService.HoldingOwnerHasSigned(contract) || !HoldingPaymentDeadline.CanPay(contract, verifiedAt) ||
                await repository.HoldingConflictAsync(contract.RoomId, id, contract.StartDate, contract.EndDate, token)) return false;
            await LockHoldingPriceAsync(contract, "VerifiedDeposit", verifiedAt, token, amount, providerVerified: true);
            return true;
        }, token);
    }

    private async Task<ActivationReadiness> HoldingReadiness(Contract c, CancellationToken token)
    {
        List<string> blockers = [];
        // HoldingConflictAsync owns contract-overlap checks for this workflow.
        if (lifecycle is not null) blockers.AddRange(await lifecycle.RoomBlockersAsync(c.RoomId, token, c.Id, includeActiveContracts: false));
        if (c.Kind != ContractKind.Holding) blockers.Add("holding_contract_required");
        if (c.Status != ContractStatus.PendingActivation) blockers.Add("holding_not_pending_activation");
        if (c.Room.Status != RoomStatus.Available || !c.Room.Location.IsActive || c.Room.RoomType is { IsActive: false }) blockers.Add("room_not_available");
        if (!Intact(c) || !HoldingSigned(c)) blockers.Add("verified_signature_evidence_required");
        var deposit = await repository.DepositTotalAsync(c.Id, token);
        if (HoldingPaymentDeadline.LifecycleExpired(c, HoldingPaymentDeadline.LifecycleNow(c, clock), deposit)) blockers.Add("holding_expired");
        if (deposit < c.RequiredDeposit) blockers.Add("holding_deposit_insufficient");
        if (deposit > c.RequiredDeposit) blockers.Add("holding_deposit_excess_requires_review");
        if (!c.PriceLockedAt.HasValue || c.AgreedPriceSnapshot == "{}") blockers.Add("holding_price_not_locked");
        if (HoldingPaymentDeadline.Policy(c) is not null && !HoldingPaymentDeadline.TimelyDeposit(c))
            blockers.Add("holding_deposit_requires_manual_review");
        try { await ContractChargeSnapshot.ValidateBindingAsync(repository, c, token, checkProfile: false); }
        catch (ContractException ex) { blockers.Add(ex.Code); }
        if (await repository.HoldingConflictAsync(c.RoomId, c.Id, c.StartDate, c.EndDate, token)) blockers.Add("room_contract_conflict");
        return new(blockers.Count == 0, deposit, Math.Max(0, c.RequiredDeposit - deposit), blockers.Distinct().ToArray());
    }

    public Task<ContractView> ActivateHoldingAsync(Guid id, Guid key, CancellationToken token) => Mutate(id, [Roles.Owner], async c =>
    {
        if (await Replay(key, "holding-activate", id, token) is not null) return View(c);
        return await ActivateHoldingReadyAsync(c, key, false, token);
    }, token);

    private async Task<ContractView> ActivateHoldingReadyAsync(Contract c, Guid? key, bool automatic, CancellationToken token)
    {
        var id = c.Id;
        var policy = HoldingPaymentDeadline.Policy(c);
        if (policy is null)
            await LockHoldingPriceAsync(c, "SigningAndDepositCompleted", clock.GetUtcNow(), token, providerVerified: automatic);
        if (!(await HoldingReadiness(c, token)).Ready) throw ContractException.Conflict("holding_not_ready_for_activation");
        if (c.SigningMode == ContractSigningModes.Internal)
        {
            var evidence = AnonymousContractSigningService.AcceptedEvidence(c)!;
            using var bytes = new MemoryStream(); await storage.CopyToAsync(evidence.FinalDocumentKey!, bytes, token);
            if (FileHash(bytes.ToArray()) != evidence.FinalDocumentHash) throw ContractException.Conflict("signing_evidence_integrity_failed");
        }
        foreach (var signature in c.Signatures.Where(s => CompleteSignature(s, c)))
        {
            using var bytes = new MemoryStream(); await storage.CopyToAsync(signature.SignedObjectKey!, bytes, token);
            if (FileHash(bytes.ToArray()) != signature.SignedHash) throw ContractException.Conflict("signing_evidence_integrity_failed");
        }
        ChangeRoomStatus(c, RoomStatus.OnHold, RoomTransitionSource.HoldingActivation, approvedOwner: automatic ? c.OwnerSignerId : null);
        c.Status = ContractStatus.Active; c.ActivatedByUserId = automatic ? c.OwnerSignerId : Actor; c.ActivatedAt = clock.BusinessUtcNow();
        if (policy is not null) c.HoldingExpiryAt = c.ActivatedAt.Value.AddDays(policy.HoldingDays);
        if (automatic) repository.AuditAnonymous("Automatic:HoldingActivated", id, clock.GetUtcNow());
        else Audit("HoldingActivated", id);
        if (key is { } operationKey) Remember(operationKey, "holding-activate", id, id);
        return View(c);
    }

    public Task<ContractView> CancelHoldingAsync(Guid id, HoldingCancellationInput input, Guid key, CancellationToken token)
    {
        Validate(input);
        if (!input.HumanConfirmed || !Enum.IsDefined(input.Cause)) throw ContractException.Invalid("holding_cancellation_cause_required");
        return Mutate(id, [Roles.Owner], async c =>
        {
            if (await Replay(key, "holding-cancel", new { id, input }, token) is not null) return View(c);
            if (c.Kind != ContractKind.Holding || c.Status is not (ContractStatus.Draft or ContractStatus.PendingSigning or ContractStatus.PendingActivation or ContractStatus.Active))
                throw ContractException.Conflict("holding_not_cancellable");
            if (await repository.MainForHoldingAsync(c.Id, token) is not null) throw ContractException.Conflict("holding_conversion_in_progress");
            var received = await repository.DepositTotalAsync(c.Id, token);
            if (depositPositions is null) throw new ContractException(503, "deposit_position_unavailable");
            var position = await depositPositions.ReadAsync([id], token);
            if (position is null || position.Received != received || position.Allocated != 0 || position.Refunded != 0 || position.Reserved != 0 || position.UnclassifiedRefunds != 0)
                throw ContractException.Conflict("holding_deposit_requires_manual_review");
            if (c.Status == ContractStatus.Active)
            {
                ChangeRoomStatus(c, RoomStatus.Available, RoomTransitionSource.HoldingRelease);
            }
            c.Status = ContractStatus.Cancelled; c.ActualEndDate = Today; c.LifecycleActorId = Actor;
            c.LifecycleAt = clock.GetUtcNow(); c.LifecycleReason = input.Reason.Trim();
            var forfeited = input.Cause == HoldingCancellationCause.TenantVoluntary ? received : 0;
            var review = new ContractSettlementReview
            {
                ContractId = c.Id,
                Decision = input.Cause == HoldingCancellationCause.TenantVoluntary ? "HoldingDepositForfeited" : "HoldingRefundRequired",
                Settled = input.Cause == HoldingCancellationCause.TenantVoluntary || received == 0,
                ReviewedByUserId = Actor,
                ReviewedAt = clock.GetUtcNow(),
                FinancialSnapshot = JsonSerializer.Serialize(new HoldingCancellationDisposition(HoldingCancellationRules.Kind, input.Cause, received,
                    forfeited, received - forfeited, Actor, clock.GetUtcNow(), input.Reason.Trim()))
            };
            review.LedgerReference = HoldingCancellationRules.Reference(id, review);
            repository.Add(review);
            Audit("HoldingCancelled", id); Remember(key, "holding-cancel", new { id, input }, id); return View(c);
        }, token);
    }

    public Task<ContractId> ConvertHoldingAsync(Guid id, HoldingConversionInput input, Guid key, CancellationToken token)
    {
        return Mutate(id, [Roles.Owner, Roles.Staff], async holding =>
        {
            // Conversion inherits the persisted Holding deposit. Legacy client amounts cannot override it.
            input = input with { RequiredSecurityDeposit = holding.RequiredDeposit };
            Money(holding.RequiredDeposit);
            if (await Replay(key, "holding-convert", new { id, input }, token) is { } replay) return new ContractId(replay);
            if (!string.IsNullOrEmpty(input.Notes))
                throw ContractException.Conflict("holding_conversion_terms_mismatch");
            if (holding.Kind == ContractKind.Holding && holding.Status is ContractStatus.Active or ContractStatus.Converted &&
                await repository.MainForHoldingAsync(id, token) is { } existing)
            {
                if (input.StartDate is { } requestedStart && requestedStart != existing.StartDate ||
                    input.EndDate is { } requestedEnd && requestedEnd != existing.EndDate)
                    throw ContractException.Conflict("holding_conversion_terms_mismatch");
                Remember(key, "holding-convert", new { id, input }, existing.Id); return new ContractId(existing.Id);
            }
            // Optional dates retain compatibility for older clients. Current clients must
            // collect the rental period explicitly, independently of the Holding period.
            if (input.StartDate.HasValue != input.EndDate.HasValue)
                throw ContractException.Invalid("invalid_contract_period_or_residents");
            var start = input.StartDate ?? holding.StartDate;
            var end = input.EndDate ?? holding.EndDate;
            HoldingConversionRules.ValidatePeriod(start, end);
            _ = BHome.Application.PaymentsDebt.AdvanceRentPlan.Create(start, end, holding.RentAmount, input.RentPaymentPeriods);
            if (holding.Kind != ContractKind.Holding || holding.Status != ContractStatus.Active ||
                holding.HoldingExpiryAt is not { } expiry || expiry <= clock.BusinessUtcNow() ||
                holding.ConvertedMainContractId is not null ||
                holding.Room.Status != RoomStatus.OnHold || holding.PriceLockedAt is null ||
                !HoldingConversionRules.ConfiguredTermsIntact(holding))
                throw ContractException.Conflict("holding_not_convertible");
            if (!HoldingConversionRules.StartsBeforeExpiry(start, expiry))
                throw ContractException.Conflict("holding_conversion_terms_mismatch");
            await RequireRoomInventoryAsync(holding.RoomId, token);
            if (await repository.ConflictsAsync(holding.RoomId, Guid.Empty, start, end,
                holding.Residents.Select(r => r.ResidentId).ToArray(), token))
                throw ContractException.Conflict("room_contract_conflict");
            MainContractSettings? mainSettings = null;
            if (handoverPartyData is not null || dynamicTemplates?.Enabled == true)
            {
                var parties = handoverPartyData ?? throw new ContractException(503, "main_contract_document_source_unavailable");
                await parties.LockConfigurationAsync(holding.OwnerSignerId, token);
                mainSettings = await parties.SettingsAsync(holding.OwnerSignerId, start, token);
                if (mainSettings is null && dynamicTemplates?.Enabled == true ||
                    mainSettings is not null && mainSettings.OwnerSignerId != holding.OwnerSignerId)
                    throw ContractException.Conflict("owner_contract_settings_required");
            }
            var holdingPrices = ContractChargeSnapshot.Read(holding);
            var securityDeposit = holdingPrices.HoldingPolicy?.ExpectedSecurityDeposit ?? Math.Max(holding.RentAmount, holding.RequiredDeposit);
            var conversionTerms = mainSettings is null ? null :
                new ConversionTermsSnapshot(mainSettings.Version,
                    ConfiguredContractTerms.Resolve(mainSettings.PaymentTerms, ContractKind.Main, start, end, holding.RentAmount, securityDeposit, input.RentPaymentPeriods),
                    ConfiguredContractTerms.Resolve(mainSettings.AdditionalTerms, ContractKind.Main, start, end, holding.RentAmount, securityDeposit, input.RentPaymentPeriods));
            var main = new Contract
            {
                RoomId = holding.RoomId,
                OwnerSignerId = holding.OwnerSignerId,
                TenantUserId = holding.TenantUserId,
                SigningMode = holding.SigningMode,
                RepresentativeResidentId = holding.RepresentativeResidentId,
                HoldingContractId = holding.Id,
                InitialPaymentRequired = input.RequireInitialPayment || holdingPrices.HoldingPolicy is not null || input.RentPaymentPeriods > 1,
                StartDate = start,
                EndDate = end,
                RentAmount = holding.RentAmount,
                RequiredDeposit = securityDeposit,
                Terms = HoldingConversionRules.BaseTerms(holding, conversionTerms),
                IsDevelopmentDemo = holding.IsDevelopmentDemo,
                PaymentMode = holding.PaymentMode
            };
            main.OperatingPolicySnapshot = holding.OperatingPolicySnapshot;
            var rentCycle = advanceRent is null ? null :
                await advanceRent.ResolveCycleAsync(main.RoomId, start, end, ContractPaymentModes.Of(main), main.Id, token);
            if (rentCycle?.Version == BHome.Application.PaymentsDebt.AdvanceRentPlan.ContractMonthVersion)
                main.InitialPaymentRequired = true;
            ContractChargeSnapshot.Store(main, holdingPrices.Charges, HoldingConversionRules.RentalPeriodTrigger, clock.GetUtcNow(),
                holdingSettingsVersion: holdingPrices.HoldingSettingsVersion, conversionTerms: conversionTerms, rentCycle: rentCycle);
            await ContractChargeSnapshot.ValidateBindingAsync(repository, main, token, checkProfile: false);
            // The holding agreement is already binding; no new property lookup on conversion.
            ContractChargeSnapshot.MarkMainBound(main, holding.PriceLockedAt.Value);
            var application = await holdings.ApplyAsync(id, main.Id, main.RoomId, main.TenantUserId, main.RequiredDeposit, token);
            if (application.HoldingContractId != id || application.RoomId != main.RoomId || application.TenantUserId != main.TenantUserId ||
                application.AppliedAmount != holding.RequiredDeposit || application.AppliedAmount < 0 ||
                application.AppliedAmount > main.RequiredDeposit || string.IsNullOrWhiteSpace(application.AllocationReference))
                throw ContractException.Conflict("invalid_holding_deposit_allocation");
            main.AppliedHoldingDeposit = application.AppliedAmount; main.HoldingAllocationReference = application.AllocationReference;
            main.Residents = holding.Residents.Select(r => new ContractResident
            { ContractId = main.Id, ResidentId = r.ResidentId, Role = r.Role, ResidenceFrom = main.StartDate }).ToList();
            _ = BHome.Application.PaymentsDebt.AdvanceRentPlan.Create(main.StartDate, main.EndDate, main.RentAmount, input.RentPaymentPeriods);
            if (advanceRent is not null) await advanceRent.RegisterAsync(main, input.RentPaymentPeriods, token);
            else if (input.RentPaymentPeriods != 1) throw ContractException.Conflict("advance_rent_runtime_unavailable");
            await repository.AssignDisplayCodeAsync(main, clock.GetUtcNow(), token);
            Seal(main);
            repository.Add(main);
            await repository.FlushAsync(token);
            await holdings.PersistAsync(application, main.Id, token);
            if (financialClauses is not null)
            {
                ContractChargeSnapshot.StoreFinancial(main, await financialClauses.CaptureAsync(main, token)); Seal(main);
                await repository.FlushAsync(token);
            }
            if (advanceRent is not null) await advanceRent.BindSnapshotAsync(main, token);
            if (dynamicTemplates?.Enabled == true)
            {
                var partyData = handoverPartyData ?? throw new ContractException(503, "main_contract_document_source_unavailable");
                var settings = mainSettings ?? throw ContractException.Conflict("owner_contract_settings_required");
                var charges = ContractChargeSnapshot.Read(main).Charges.Select(p => new BHome.Application.PropertyManagement.PolicyDto(p.PolicyId, holding.Room.LocationId, main.RoomId, (BHome.Domain.PropertyManagement.ChargeCategory)p.Category, p.ChargeCode, p.Name ?? p.ChargeCode, (BHome.Domain.PropertyManagement.ChargingMethod)p.Method, p.Rate, p.EffectiveFrom, p.EffectiveTo, p.Version) { UseActualResidents = p.UseActualResidents, MinimumChargeAge = p.MinimumChargeAge }).ToArray();
                var people = new List<string>(); foreach (var resident in main.Residents.Where(r => r.ResidentId != main.RepresentativeResidentId)) people.Add((await partyData.IdentityAsync(main.RoomId, resident.ResidentId, token)).FullName);
                var inputState = new MainDraftInput(main.RoomId, main.RepresentativeResidentId, main.Residents.Select(r => r.ResidentId).ToArray(), main.StartDate, main.EndDate, "", await partyData.PhoneAsync(main.RoomId, main.RepresentativeResidentId, token), "", RentPaymentPeriods: input.RentPaymentPeriods);
                var state = new MainDraftState(inputState, charges, settings.Version, "", "",
                    await partyData.PaymentScheduleAsync(holding.Room.LocationId, main.StartDate, token),
                    ResolvedPaymentTerms: conversionTerms?.PaymentTerms,
                    Household: await ContractHouseholdSnapshot.CaptureAsync(main, repository, partyData, token));
                await dynamicTemplates.BindAsync(main, holding.Room.LocationId, new(main, state, settings, await partyData.IdentityAsync(main.RoomId, main.RepresentativeResidentId, token), holding.Room.Location.Name, holding.Room.RoomNumber, holding.Room.Location.Address, people.ToArray()), token);
            }
            Audit("HoldingConversionPrepared", id); Audit("ContractDraftCreated", main.Id);
            Remember(key, "holding-convert", new { id, input }, main.Id); return new ContractId(main.Id);
        }, token);
    }
}
