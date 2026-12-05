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

    internal async Task<bool> ConfirmDynamicHoldingPaymentAsync(Contract c, DateTimeOffset occurredAt, DateTimeOffset verifiedAt, CancellationToken t, decimal additionalVerifiedAmount = 0)
    {
        if (!ContractChargeSnapshot.Dynamic(c)) return false;
        var lifecycleState = ContractChargeSnapshot.ReadLifecycle(c);
        if (c.Status is ContractStatus.Cancelled or ContractStatus.Expired or ContractStatus.Converted ||
            lifecycleState.BothPartiesSignedAt is null || lifecycleState.PaymentDeadlineAt is null)
            throw ContractException.Conflict("holding_not_payable");
        var entries = await repository.DepositEntriesAsync(c.Id, t);
        if (entries.Sum(x => x.Amount) + additionalVerifiedAmount < c.RequiredDeposit) return false;
        if (occurredAt >= lifecycleState.PaymentDeadlineAt || verifiedAt >= lifecycleState.PaymentDeadlineAt)
        {
            if (lifecycleState.PaymentReviewReason is null)
                ContractChargeSnapshot.StoreLifecycle(c, lifecycleState with { SchemaVersion = 2, PaymentReviewReason = "holding_payment_late_manual_review" });
            repository.Audit(c.OwnerSignerId, "DynamicHoldingPaymentLateManualReview", c.Id, verifiedAt);
            return false;
        }
        if (lifecycleState.FullPaymentConfirmedAt is not null)
        {
            if (c.Status != ContractStatus.Active)
                return await ActivateDynamicHoldingAsync(c, t);
            return true;
        }
        // PostgreSQL timestamptz stores microsecond precision. Normalize before
        // deriving expiry so the immutable JSON timestamp and physical column
        // compare identically in the database CHECK constraint.
        var fullAt = ToPostgresTimestampPrecision(verifiedAt);
        var expiryAt = fullAt.AddDays(ContractChargeSnapshot.Read(c).HoldingPolicy!.HoldingDays);
        ContractChargeSnapshot.StoreLifecycle(c, lifecycleState with
        {
            SchemaVersion = 2,
            FullPaymentConfirmedAt = fullAt,
            HoldingExpiryAt = expiryAt,
            TimelyFullPaymentVerifiedAt = fullAt
        });
        c.HoldingExpiryAt = expiryAt;
        c.PriceLockTrigger = "DynamicHoldingFullPayment";
        c.PriceLockedAt = fullAt;
        ContractChargeSnapshot.Store(c, ContractChargeSnapshot.Read(c).Charges, c.PriceLockTrigger, fullAt,
            ContractChargeSnapshot.Read(c).HoldingSettingsVersion, ContractChargeSnapshot.Read(c).HoldingPolicy);
        repository.Audit(c.OwnerSignerId, "DynamicHoldingFullPaymentConfirmed", c.Id, fullAt);
        return await ActivateDynamicHoldingAsync(c, t);
    }

    private static DateTimeOffset ToPostgresTimestampPrecision(DateTimeOffset value)
    {
        var utcTicks = value.ToUniversalTime().Ticks;
        return new DateTimeOffset(utcTicks - utcTicks % 10, TimeSpan.Zero);
    }

    private async Task<bool> ActivateDynamicHoldingAsync(Contract c, CancellationToken t)
    {
        if (c.Status == ContractStatus.Active) return true;
        var state = ContractChargeSnapshot.ReadLifecycle(c);
        if (state.FullPaymentConfirmedAt is null || state.HoldingExpiryAt is null || clock.BusinessUtcNow() >= state.HoldingExpiryAt ||
            await repository.ConflictsAsync(c.RoomId, c.Id, c.StartDate, c.EndDate, c.Residents.Select(x => x.ResidentId).ToArray(), t) ||
            lifecycle is not null && (await lifecycle.RoomBlockersAsync(c.RoomId, t, c.Id, includeActiveContracts: false)).Count > 0)
        {
            c.Status = ContractStatus.Cancelled; c.ActualEndDate = clock.BusinessToday();
            c.LifecycleAt = clock.GetUtcNow(); c.LifecycleReason = "DynamicHoldingInventoryLost";
            repository.Audit(c.OwnerSignerId, "DynamicHoldingPaymentReceivedInventoryUnavailable", c.Id, c.LifecycleAt.Value);
            return false;
        }
        if (c.Room.Status != RoomStatus.Available || !c.Room.Location.IsActive || c.Room.RoomType is { IsActive: false })
            throw ContractException.Conflict("room_not_available_for_holding");
        var before = JsonSerializer.Serialize(new { c.Room.Status, c.Room.Version, ContractId = c.Id });
        c.Room.Status = RoomStatus.OnHold; c.Room.Version++;
        repository.Add(new PropertyChange
        {
            ActorId = c.OwnerSignerId,
            LocationId = c.Room.LocationId,
            TargetId = c.Room.Id,
            TargetType = nameof(Room),
            Action = RoomTransitionSource.HoldingActivation.ToString(),
            Reason = "DynamicHoldingPaid",
            Before = before,
            After = JsonSerializer.Serialize(new { c.Room.Status, c.Room.Version, ContractId = c.Id }),
            OccurredAt = clock.GetUtcNow()
        });
        c.Status = ContractStatus.Active; c.ActivatedByUserId = c.OwnerSignerId; c.ActivatedAt = state.FullPaymentConfirmedAt;
        c.PriceLockTrigger = "SigningAndDepositCompleted";
        repository.Audit(c.OwnerSignerId, "DynamicHoldingActivated", c.Id, clock.GetUtcNow());
        return true;
    }
    private async Task ValidateHoldingOwnerSigningAsync(Contract c, CancellationToken t)
    {
        if (c.Kind != ContractKind.Holding) return;
        if (c.HoldingExpiryAt <= clock.BusinessUtcNow()) throw ContractException.Conflict("holding_expired");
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
        if (!HoldingSigned(c) || await repository.DepositTotalAsync(c.Id, token) + incomingAmount != c.RequiredDeposit) return;
        if (await repository.HoldingConflictAsync(c.RoomId, c.Id, c.StartDate, c.EndDate, token))
            throw ContractException.Conflict("room_contract_conflict");
        var approved = ContractChargeSnapshot.Read(c);
        var charges = approved.Charges;
        if (charges.SingleOrDefault(x => x.ChargeCode == "RENT")?.Rate != c.RentAmount)
            throw ContractException.Conflict("holding_approved_price_changed");
        var signedAt = c.SigningMode == ContractSigningModes.Internal ? AnonymousContractSigningService.AcceptedEvidence(c)!.OwnerAcceptedAt!.Value :
            c.Signatures.Where(s => CompleteSignature(s, c)).Max(s => s.SignedAt)!.Value;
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
        await ScopeRoom(input.RoomId, token);
        return await repository.InTransactionAsync(input.RoomId, async () =>
        {
            await ScopeRoom(input.RoomId, token);
            if (await Replay(key, "holding-draft", input, token) is { } prior) return new ContractId(prior);
            var room = await repository.RoomAsync(input.RoomId, token) ?? throw ContractException.Missing();
            if (room.Status != RoomStatus.Available || input.ReservedCapacity > room.Capacity)
                throw ContractException.Conflict("room_not_available_for_holding");
            var configured = await HoldingPreparationAsync(input.RoomId, token, input.HoldingDays);
            if (configured.PolicySchemaVersion == 2)
            {
                if (input.PolicySchemaVersion != 2 || input.SettingsVersion != configured.SettingsVersion || input.HoldingDeposit != configured.HoldingDeposit || input.Terms.Trim() != configured.Terms)
                    throw ContractException.Conflict("holding_configuration_changed_reload");
                HoldingPolicyRules.RequireDraftLifecycleReady(configured.DynamicDraftEnabled);
            }
            if (input.OwnerSignerId == input.TenantUserId || input.StartDate == default ||
                configured.PolicySchemaVersion == 1 && input.EndDate <= input.StartDate ||
                configured.PolicySchemaVersion == 1 && (input.ExpiresAt.Offset != TimeSpan.Zero || input.ExpiresAt <= now) ||
                configured.PolicySchemaVersion == 2 && (input.HoldingDays != configured.HoldingDays || input.ExpiresAt != default || input.StartDate != configured.StartDate) ||
                input.ResidentIds is null || input.ResidentIds.Length != 1 ||
                input.ResidentIds.Distinct().Count() != input.ResidentIds.Length || !input.ResidentIds.Contains(input.RepresentativeResidentId) ||
                input.ReservedCapacity is <= 0 || input.ReservedCapacity is { } capacity && capacity < input.ResidentIds.Length)
                throw ContractException.Invalid("invalid_holding_terms");
            if (configured.PolicySchemaVersion == 1 && await repository.HoldingConflictAsync(input.RoomId, Guid.Empty, input.StartDate, input.EndDate, token))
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
            if (input.SettingsVersion != configured.SettingsVersion ||
                configured.PolicySchemaVersion == 2 && (input.PolicySchemaVersion != 2 || input.EndDate != input.StartDate) ||
                configured.PolicySchemaVersion == 1 && configured.MonthlyRent != decimal.Truncate(rent.Rate) || configured.HoldingDeposit != input.HoldingDeposit ||
                configured.StartDate != input.StartDate || configured.PolicySchemaVersion == 1 && configured.EndDate != input.EndDate ||
                configured.PolicySchemaVersion == 1 && configured.ExpiresAt != input.ExpiresAt || configured.Terms != input.Terms.Trim())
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
                EndDate = configured.EndDate ?? configured.StartDate,
                // Schema 1 retains its calendar-month expiry. Only schema 2 starts
                // without a Holding expiry and establishes it after full payment.
                HoldingExpiryAt = configured.PolicySchemaVersion == 1 ? configured.ExpiresAt : null,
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
            var dynamicPolicy = configured.PolicySchemaVersion == 2
                ? HoldingPolicyRules.Quote(await HoldingSettingsData.GetForLocationAsync(room.LocationId, token)
                    ?? throw ContractException.Conflict("holding_settings_required"), rent.Rate, input.HoldingDays)
                : null;
            if (dynamicPolicy is not null && dynamicPolicy.PolicyVersion != configured.SettingsVersion)
                throw ContractException.Conflict("holding_configuration_changed_reload");
            ContractChargeSnapshot.Store(c, ContractChargeSnapshot.FromPolicies(c, prices.Charges), "HoldingDraft", now,
                holdingSettingsVersion: configured.SettingsVersion, holdingPolicy: dynamicPolicy);
            if (operatingPolicies is not null) await operatingPolicies.BindDraftAsync(c, token);
            Seal(c); repository.Add(c); Audit("HoldingDraftCreated", c.Id);
            if (dynamicTemplates?.HoldingEnabled == true)
            {
                await repository.FlushAsync(token);
                var parties = handoverPartyData ?? throw new ContractException(503, "holding_contract_document_source_unavailable");
                var settings = await parties.SettingsAsync(c.OwnerSignerId, c.StartDate, token) ?? throw ContractException.Conflict("owner_contract_settings_required");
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
            if (c.Kind != ContractKind.Holding || c.Status != ContractStatus.Draft || c.HoldingExpiryAt <= clock.BusinessUtcNow())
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
        if (c.Status == ContractStatus.Expired && !user.IsInRole(Roles.Staff))
        {
            var expired = (await repository.SettlementReviewsAsync(id, token))
                .Where(r => r.Decision == HoldingExpiryDisposition.Decision)
                .Select(r => HoldingExpiryDisposition.Read(r.FinancialSnapshot)).FirstOrDefault(r => r is not null);
            if (expired is not null)
                disposition = new(HoldingExpiryDisposition.Reason, expired.FinancialStatus, expired.ForfeitedHolding,
                    expired.RefundOrReviewRequired, 0, 0, $"holding-expiry:{id:N}");
        }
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
            c.RequiredDeposit, verified, Math.Max(0, c.RequiredDeposit - verified), verified > c.RequiredDeposit || !user.IsInRole(Roles.Staff) && c.Status == ContractStatus.Cancelled && (disposition is null || disposition.Status == "PendingManualReview"),
            c.PriceLockedAt, c.PriceLockTrigger, disposition);
    }

    public async Task ConfirmHoldingDepositAllocationAsync(Guid id, decimal amount, DateTimeOffset verifiedAt, CancellationToken token)
    {
        Role(Roles.Owner); Money(amount, false);
        await repository.WithLockedContractAsync(id, async _ =>
        {
            var c = await Load(id, [Roles.Owner], token);
            if (c.Kind != ContractKind.Holding || c.ApprovedAt is null && !AnonymousContractSigningService.HoldingOwnerHasSigned(c) || c.Status is ContractStatus.Expired or ContractStatus.Cancelled or ContractStatus.Converted ||
                c.HoldingExpiryAt <= verifiedAt) throw ContractException.Conflict("holding_deposit_requires_manual_review");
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
    internal async Task<bool> ConfirmProviderHoldingDepositAsync(Guid id, decimal amount, DateTimeOffset occurredAt, DateTimeOffset verifiedAt, CancellationToken token)
    {
        Money(amount, false);
        return await repository.WithLockedContractAsync(id, async contract =>
        {
            if (contract.Kind != ContractKind.Holding || contract.ApprovedAt is null && !AnonymousContractSigningService.HoldingOwnerHasSigned(contract)) return false;
            if (ContractChargeSnapshot.Dynamic(contract))
                // Provider callers have already persisted the verified allocation in the
                // caller's payment-ledger transaction. Pass that incoming amount because
                // DepositEntriesAsync represents legacy/manual verification records, not
                // native SePay allocations.
                return await ConfirmDynamicHoldingPaymentAsync(contract, occurredAt, verifiedAt, token, amount);
            if (contract.HoldingExpiryAt <= verifiedAt || await repository.HoldingConflictAsync(contract.RoomId, id, contract.StartDate, contract.EndDate, token)) return false;
            // Legacy provider allocations are already visible to DepositTotalAsync here;
            // unlike manual verification, do not add the same receipt a second time.
            await LockHoldingPriceAsync(contract, "VerifiedDeposit", verifiedAt, token, providerVerified: true);
            return true;
        }, token);
    }

    private async Task<ActivationReadiness> HoldingReadiness(Contract c, CancellationToken token)
    {
        List<string> blockers = [];
        if (ContractChargeSnapshot.Dynamic(c))
        {
            var lifecycleState = ContractChargeSnapshot.ReadLifecycle(c);
            if (lifecycleState.BothPartiesSignedAt is null) blockers.Add("both_parties_signatures_required");
            if (lifecycleState.PaymentDeadlineAt is null || clock.BusinessUtcNow() >= lifecycleState.PaymentDeadlineAt) blockers.Add("holding_payment_deadline_passed");
            if (lifecycleState.FullPaymentConfirmedAt is null || lifecycleState.HoldingExpiryAt is null) blockers.Add("holding_full_payment_required");
            else if (clock.BusinessUtcNow() >= lifecycleState.HoldingExpiryAt) blockers.Add("holding_expired");
        }
        // HoldingConflictAsync owns contract-overlap checks for this workflow.
        if (lifecycle is not null) blockers.AddRange(await lifecycle.RoomBlockersAsync(c.RoomId, token, c.Id, includeActiveContracts: false));
        if (c.Kind != ContractKind.Holding) blockers.Add("holding_contract_required");
        if (c.Status != ContractStatus.PendingActivation) blockers.Add("holding_not_pending_activation");
        if (!ContractChargeSnapshot.Dynamic(c) && (c.HoldingExpiryAt is null || c.HoldingExpiryAt <= clock.BusinessUtcNow())) blockers.Add("holding_expired");
        if (c.Room.Status != RoomStatus.Available || !c.Room.Location.IsActive || c.Room.RoomType is { IsActive: false }) blockers.Add("room_not_available");
        if (!Intact(c) || !HoldingSigned(c)) blockers.Add("verified_signature_evidence_required");
        var deposit = await repository.DepositTotalAsync(c.Id, token);
        if (deposit < c.RequiredDeposit) blockers.Add("holding_deposit_insufficient");
        if (deposit > c.RequiredDeposit) blockers.Add("holding_deposit_excess_requires_review");
        if (!c.PriceLockedAt.HasValue || c.AgreedPriceSnapshot == "{}") blockers.Add("holding_price_not_locked");
        try { await ContractChargeSnapshot.ValidateBindingAsync(repository, c, token, checkProfile: false); }
        catch (ContractException ex) { blockers.Add(ex.Code); }
        if (!ContractChargeSnapshot.Dynamic(c) && await repository.HoldingConflictAsync(c.RoomId, c.Id, c.StartDate, c.EndDate, token)) blockers.Add("room_contract_conflict");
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
        if (!ContractChargeSnapshot.Dynamic(c))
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
            // Preserve the existing key normalization so old requests can replay their
            // already-created Main without changing its sealed financial obligations.
            input = input with { RequiredSecurityDeposit = holding.RequiredDeposit };
            Money(holding.RequiredDeposit);
            if (input.StartDate is null && input.EndDate is null && input.Notes == "")
            {
                var legacy = await repository.OperationAsync(Actor, key, "holding-convert", token);
                if (legacy is not null && legacy.Fingerprint == Hash(new
                {
                    id,
                    input = new
                    { input.RequiredSecurityDeposit, input.RequireInitialPayment, input.RentPaymentPeriods }
                }))
                    return new ContractId(legacy.ResultId);
            }
            if (await Replay(key, "holding-convert", new { id, input }, token) is { } replay) return new ContractId(replay);
            if (await repository.MainForHoldingAsync(id, token) is { } existing)
            {
                // A different-key retry must not silently accept different new terms.
                if (input.StartDate is not null && input.StartDate != existing.StartDate ||
                    input.EndDate is not null && input.EndDate != existing.EndDate)
                    throw ContractException.Conflict("holding_conversion_terms_mismatch");
                Remember(key, "holding-convert", new { id, input }, existing.Id); return new ContractId(existing.Id);
            }
            HoldingConversionRules.Source(holding, clock.BusinessUtcNow());
            Validate(input);
            if (input.Notes is null) throw ContractException.Invalid("invalid_main_draft_input");
            if (input.StartDate is null || input.EndDate is null)
                throw ContractException.Invalid("holding_conversion_dates_required");
            MainDraftService.ValidatePeriod(input.StartDate.Value, input.EndDate.Value);
            HoldingConversionRules.Deadline(holding, input.StartDate.Value);
            var verified = await repository.DepositTotalAsync(id, token);
            var mainDeposit = HoldingConversionRules.Deposit(holding, verified);
            if (await repository.ConflictsAsync(holding.RoomId, Guid.Empty, input.StartDate.Value, input.EndDate.Value,
                holding.Residents.Select(r => r.ResidentId).ToArray(), token))
                throw ContractException.Conflict("room_contract_conflict");
            await RequireRoomInventoryAsync(holding.RoomId, token);
            var partyData = handoverPartyData ?? throw new ContractException(503, "main_contract_document_source_unavailable");
            await partyData.LockConfigurationAsync(holding.OwnerSignerId, token);
            var settings = await partyData.SettingsAsync(holding.OwnerSignerId, input.StartDate.Value, token)
                ?? throw ContractException.Conflict("owner_contract_settings_required");
            var main = new Contract
            {
                RoomId = holding.RoomId,
                OwnerSignerId = holding.OwnerSignerId,
                TenantUserId = holding.TenantUserId,
                SigningMode = holding.SigningMode,
                RepresentativeResidentId = holding.RepresentativeResidentId,
                HoldingContractId = holding.Id,
                InitialPaymentRequired = true,
                StartDate = input.StartDate.Value,
                EndDate = input.EndDate.Value,
                RentAmount = holding.RentAmount,
                RequiredDeposit = mainDeposit,
                Terms = settings.AdditionalTerms + "\n" + input.Notes.Trim(),
                IsDevelopmentDemo = holding.IsDevelopmentDemo,
                PaymentMode = holding.PaymentMode
            };
            main.OperatingPolicySnapshot = holding.OperatingPolicySnapshot;
            var holdingPrices = ContractChargeSnapshot.Read(holding);
            ContractChargeSnapshot.Store(main, holdingPrices.Charges, HoldingConversionRules.SnapshotTrigger, clock.GetUtcNow(), holdingSettingsVersion: holdingPrices.HoldingSettingsVersion);
            await ContractChargeSnapshot.ValidateBindingAsync(repository, main, token, checkProfile: false);
            // The holding agreement is already binding; no new property lookup on conversion.
            ContractChargeSnapshot.MarkMainBound(main, holding.PriceLockedAt!.Value);
            var application = await holdings.ApplyAsync(id, main.Id, main.RoomId, main.TenantUserId, main.RequiredDeposit, token);
            if (application.HoldingContractId != id || application.RoomId != main.RoomId || application.TenantUserId != main.TenantUserId ||
                application.AppliedAmount != verified || application.AppliedAmount < 0 || application.AppliedAmount > main.RequiredDeposit || string.IsNullOrWhiteSpace(application.AllocationReference))
                throw ContractException.Conflict("invalid_holding_deposit_allocation");
            main.AppliedHoldingDeposit = application.AppliedAmount; main.HoldingAllocationReference = application.AllocationReference;
            main.Residents = holding.Residents.Select(r => new ContractResident
            { ContractId = main.Id, ResidentId = r.ResidentId, Role = r.Role, ResidenceFrom = main.StartDate }).ToList();
            _ = BHome.Application.PaymentsDebt.AdvanceRentPlan.Create(main.StartDate, main.EndDate, main.RentAmount, input.RentPaymentPeriods);
            if (advanceRent is not null) await advanceRent.RegisterAsync(main, input.RentPaymentPeriods, token);
            else if (input.RentPaymentPeriods != 1) throw ContractException.Conflict("advance_rent_runtime_unavailable");
            Seal(main);
            if (advanceRent is not null) await advanceRent.BindSnapshotAsync(main, token);
            repository.Add(main);
            await repository.FlushAsync(token);
            await holdings.PersistAsync(application, main.Id, token);
            if (dynamicTemplates?.Enabled == true)
            {
                var charges = ContractChargeSnapshot.Read(main).Charges.Select(p => new BHome.Application.PropertyManagement.PolicyDto(p.PolicyId, holding.Room.LocationId, main.RoomId, (BHome.Domain.PropertyManagement.ChargeCategory)p.Category, p.ChargeCode, p.Name ?? p.ChargeCode, (BHome.Domain.PropertyManagement.ChargingMethod)p.Method, p.Rate, p.EffectiveFrom, p.EffectiveTo, p.Version)).ToArray();
                var people = new List<string>(); foreach (var resident in main.Residents.Where(r => r.ResidentId != main.RepresentativeResidentId)) people.Add((await partyData.IdentityAsync(main.RoomId, resident.ResidentId, token)).FullName);
                var inputState = new MainDraftInput(main.RoomId, main.RepresentativeResidentId, main.Residents.Select(r => r.ResidentId).ToArray(), main.StartDate, main.EndDate, "", await partyData.PhoneAsync(main.RoomId, main.RepresentativeResidentId, token), "");
                var state = new MainDraftState(inputState, charges, settings.Version, "", "");
                await dynamicTemplates.BindAsync(main, holding.Room.LocationId, new(main, state, settings, await partyData.IdentityAsync(main.RoomId, main.RepresentativeResidentId, token), holding.Room.Location.Name, holding.Room.RoomNumber, holding.Room.Location.Address, people.ToArray()), token);
            }
            Audit("HoldingConversionPrepared", id); Audit("ContractDraftCreated", main.Id);
            Remember(key, "holding-convert", new { id, input }, main.Id); return new ContractId(main.Id);
        }, token);
    }
}
