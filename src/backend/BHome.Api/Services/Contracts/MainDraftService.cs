using System.Security.Cryptography;
using System.Text.Json;
using BHome.Application.Common;
using BHome.Application.IdentityAccess;
using BHome.Application.PaymentsDebt;
using BHome.Application.PropertyManagement;
using BHome.Application.Storage;
using BHome.Domain.IdentityAccess;
using BHome.Domain.PropertyManagement;
using BHome.Domain.TenantContracts;

namespace BHome.Application.Contracts;

public sealed class MainDraftService(IContractRepository repository, IMainDraftData data, ICurrentUser user,
    ResourceAccess access, PropertyService prices, IMainDraftRenderer renderer, IContractFileStore files,
    IObjectStorage storage, TimeProvider clock, IMainDraftPreviewRenderer preview, IContractRoomInventoryGate inventoryGate, IContractWorkflowMode? workflowMode = null,
    IOperatingPolicyWorkflow? operatingPolicies = null, BHome.Application.PaymentsDebt.SePay.SePayOptions? paymentOptions = null,
    IHoldingTestScope? paymentScope = null, BHome.Application.PaymentsDebt.IPaymentRepository? paymentAccounts = null,
    BHome.Application.PaymentsDebt.SePay.ISePayOwnerConnections? paymentConnections = null,
    BHome.Application.PaymentsDebt.IAdvanceRentPayments? advanceRent = null,
    IDynamicContractTemplateBinding? dynamicTemplates = null,
    IContractHoldingLedger? holdingLedger = null, IMainContractFinancialClauses? financialClauses = null)
{
    private Guid Actor => user.UserId is { } id && id != Guid.Empty ? id : throw new ContractException(401, "authentication_required");
    private void Role() { _ = Actor; if (!user.IsInRole(Roles.Staff) && !user.IsInRole(Roles.Owner)) throw new ContractException(403, "contract_role_forbidden"); }
    private static string Hash<T>(T value) => Convert.ToHexString(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(value, ContractInputJson.HashOptions)));
    private static void RequireDraftRentCycle(Contract c, MainDraftState state)
    {
        if (state.RentCycle != (ContractChargeSnapshot.RentPeriodVersion(c) == AdvanceRentPlan.ContractMonthVersion
            ? ContractChargeSnapshot.RentCycleOf(c) : null))
            throw ContractException.Conflict("signed_terms_changed");
    }
    private async Task<RentCycle> ResolveDraftCycleAsync(Contract c, DateOnly start, DateOnly end, CancellationToken t) =>
        advanceRent is null || c.Status != ContractStatus.Draft || c.Signatures.Count > 0
            ? ContractChargeSnapshot.RentCycleOf(c)
            : await advanceRent.ResolveCycleAsync(c.RoomId, start, end, ContractPaymentModes.Of(c), c.Id, t);

    private async Task RequireCurrentDraftCycleAsync(Contract c, CancellationToken t)
    {
        if (await ResolveDraftCycleAsync(c, c.StartDate, c.EndDate, t) != ContractChargeSnapshot.RentCycleOf(c))
            throw ContractException.Conflict("rent_periods_save_again");
    }
    public static string Snapshot(Contract c, MainDraftState state) => Hash(new
    {
        c.Id,
        c.DraftVersion,
        c.RoomId,
        c.OwnerSignerId,
        c.TenantUserId,
        c.RepresentativeResidentId,
        People = c.Residents.Select(r => r.ResidentId).Order().ToArray(),
        c.StartDate,
        c.EndDate,
        Rent = c.RentAmount.ToString("0", System.Globalization.CultureInfo.InvariantCulture),
        Deposit = c.RequiredDeposit.ToString("0", System.Globalization.CultureInfo.InvariantCulture),
        c.Terms,
        state,
        c.ContractCode
    });
    private async Task<Room> Room(Guid id, CancellationToken t)
    {
        Role(); var room = await repository.RoomAsync(id, t) ?? throw ContractException.Missing();
        if (!room.Location.IsActive || !await access.CanAccessAsync(new(room.LocationId, null), [Roles.Staff, Roles.Owner], t)) throw ContractException.Missing();
        return room;
    }
    private async Task<Contract> Load(Guid id, CancellationToken t)
    {
        Role(); var c = await repository.FindAsync(id, t) ?? throw ContractException.Missing();
        await Room(c.RoomId, t);
        if (c.DraftMetadata == "{}") throw ContractException.Conflict("not_onboarding_draft");
        return c;
    }
    public async Task<MainContractSettings?> OwnerSettingsAsync(CancellationToken t)
    {
        if (!user.IsInRole(Roles.Owner)) throw new ContractException(403, "contract_role_forbidden");
        return await data.OwnerWideSettingsAsync(Actor, t);
    }
    public Task SetSettingsAsync(MainContractSettingsInput input, CancellationToken t)
    {
        if (!user.IsInRole(Roles.Owner)) throw new ContractException(403, "contract_role_forbidden");
        if (input.OwnerSignerId != Actor) throw new ContractException(403, "owner_profile_must_be_own");
        var p = input.Owner;
        if (p is null || string.IsNullOrWhiteSpace(p.FullName) || p.FullName.Length > 150 ||
           !System.Text.RegularExpressions.Regex.IsMatch(p.CitizenNumber ?? "", "^[0-9]{12}$") ||
           p.DateOfBirth == default || p.DateOfIssue == default || p.DateOfBirth > input.EffectiveFrom || p.DateOfIssue > input.EffectiveFrom ||
           string.IsNullOrWhiteSpace(p.Address) || p.Address.Length > 1000 || string.IsNullOrWhiteSpace(p.PlaceOfIssue) || p.PlaceOfIssue.Length > 200 ||
           ContactPhone.Normalize(p.Phone) is null || input.EffectiveFrom == default || input.EffectiveTo < input.EffectiveFrom ||
           string.IsNullOrWhiteSpace(input.PaymentTerms) || input.PaymentTerms.Length > 1000 || input.AdditionalTerms is null || input.AdditionalTerms.Length > 4000)
            throw ContractException.Invalid("invalid_contract_settings");
        ConfiguredContractTerms.Validate(input.PaymentTerms, ContractKind.Main);
        ConfiguredContractTerms.Validate(input.AdditionalTerms, ContractKind.Main);
        return data.SetOwnerSettingsAsync(Actor, input with { Owner = p with { Phone = ContactPhone.Normalize(p.Phone)! } }, Actor, t);
    }
    // Compatibility for the former Location-scoped route. The persisted configuration is Owner-wide.
    public async Task<MainContractSettings?> OwnerSettingsAsync(Guid locationId, CancellationToken t)
    {
        if (!user.IsInRole(Roles.Owner)) throw new ContractException(403, "contract_role_forbidden");
        _ = await prices.GetLocationAsync(locationId, t);
        return await OwnerSettingsAsync(t);
    }
    public async Task SetSettingsAsync(Guid locationId, MainContractSettingsInput input, CancellationToken t)
    {
        if (!user.IsInRole(Roles.Owner)) throw new ContractException(403, "contract_role_forbidden");
        _ = await prices.GetLocationAsync(locationId, t);
        await SetSettingsAsync(input, t);
    }
    public async Task<MainDraftPreparation> PrepareAsync(Guid roomId, Guid representative, Guid[] ids, DateOnly on, CancellationToken t,
        DateOnly? endDate = null, int rentPaymentPeriods = 1, Guid? contractId = null)
    {
        var preparation = await PrepareCoreAsync(roomId, representative, ids, on, requireInventory: true, t);
        if (endDate is null) return preparation;
        var room = await Room(roomId, t);
        var source = contractId is { } existing ? await repository.FindAsync(existing, t) ?? throw ContractException.Missing() : null;
        if (source is not null && source.RoomId != roomId) throw ContractException.Missing();
        var owner = (await repository.ResidentsAsync(roomId, [representative], t)).Single().OwnerUserId;
        var mode = await ContractPaymentModes.ConfiguredAsync(paymentOptions, paymentAccounts, room.LocationId, owner, t, paymentConnections);
        if (source?.Kind == ContractKind.Holding)
        {
            HoldingConversionRules.ValidatePeriod(on, endDate.Value);
            if (source.Status != ContractStatus.Active ||
                source.HoldingExpiryAt is not { } expiry || expiry <= clock.BusinessUtcNow() || source.PriceLockedAt is null ||
                source.RepresentativeResidentId != representative ||
                !source.Residents.Select(r => r.ResidentId).Order().SequenceEqual(ids.Order()))
                throw ContractException.Invalid("holding_not_convertible");
            if (!HoldingConversionRules.StartsBeforeExpiry(on, expiry))
                throw ContractException.Conflict("holding_conversion_terms_mismatch");
            var holdingPrices = ContractChargeSnapshot.Read(source);
            ContractChargeSnapshot.RequireComplete(source);
            var required = holdingPrices.HoldingPolicy?.ExpectedSecurityDeposit ?? Math.Max(source.RentAmount, source.RequiredDeposit);
            if (await repository.MainForHoldingAsync(source.Id, t) is not null)
                throw ContractException.Conflict("holding_conversion_in_progress");
            var credit = await (holdingLedger ?? throw new ContractException(503, "holding_ledger_unavailable"))
                .EligibleCreditAsync(source.Id, roomId, source.TenantUserId, required, t);
            var holdingCycle = advanceRent is null ? null :
                await advanceRent.ResolveCycleAsync(roomId, on, endDate.Value, ContractPaymentModes.Of(source), source.Id, t);
            return preparation with
            {
                PaymentTerms = preparation.PaymentTerms is null ? null : ConfiguredContractTerms.Resolve(preparation.PaymentTerms, ContractKind.Main,
                    on, endDate.Value, source.RentAmount, required, rentPaymentPeriods),
                SecurityDeposit = required,
                Charges = holdingPrices.Charges.Select(p => new PolicyDto(p.PolicyId, p.PolicyLocationId ?? room.LocationId,
                    p.PolicyRoomId, (ChargeCategory)p.Category, p.ChargeCode, p.Name ?? p.ChargeCode, (ChargingMethod)p.Method,
                    p.Rate, p.EffectiveFrom, p.EffectiveTo, p.Version)
                { RoomTypeId = p.PolicyRoomTypeId, MinimumChargeAge = p.MinimumChargeAge, UseActualResidents = p.UseActualResidents }).ToArray(),
                Blockers = preparation.Blockers.Where(b => b != "room_not_available" && b != "unsupported_contract_charge_unit" &&
                    !b.StartsWith("missing_policy_", StringComparison.Ordinal)).ToArray(),
                HoldingConversion = new(required, credit, required - credit),
                AdvanceRent = advanceRent is null ? null : await advanceRent.QuoteAsync(roomId, on, endDate.Value,
                source.RentAmount, rentPaymentPeriods, ContractPaymentModes.Of(source), source.Id, t,
                    required, credit, holdingCycle)
            };
        }
        var monthlyRent = preparation.Charges.SingleOrDefault(p => p.ChargeCode == "RENT")?.Rate;
        if (preparation.SecurityDeposit is not > 0 || monthlyRent is not > 0) return preparation;
        if (preparation.PaymentTerms is { } paymentTerms)
            preparation = preparation with
            {
                PaymentTerms = ConfiguredContractTerms.Resolve(paymentTerms, ContractKind.Main,
                    on, endDate.Value, monthlyRent.Value, preparation.SecurityDeposit.Value, rentPaymentPeriods)
            };
        if (advanceRent is null) return preparation;
        var cycle = source is not null
            ? await ResolveDraftCycleAsync(source, on, endDate.Value, t)
            : await advanceRent.ResolveCycleAsync(roomId, on, endDate.Value, mode ?? "Live", contractId, t);
        MainFinancialSummary? financialSummary = null;
        if (financialClauses is not null && preparation.Blockers.Count == 0)
        {
            var proposed = new Contract
            {
                RoomId = roomId,
                Room = room,
                OwnerSignerId = owner,
                StartDate = on,
                EndDate = endDate.Value,
                RentAmount = monthlyRent.Value,
                RequiredDeposit = preparation.SecurityDeposit.Value,
                InitialPaymentRequired = true,
                PaymentMode = source?.PaymentMode ?? mode,
                RepresentativeResidentId = representative,
                Residents = ids.Select(id => new ContractResident { ResidentId = id, Role = id == representative ? ResidentType.Representative : ResidentType.CoOccupant }).ToList()
            };
            ContractChargeSnapshot.Store(proposed, ContractChargeSnapshot.FromPolicies(proposed, preparation.Charges),
                "MainDraftQuote", clock.GetUtcNow(), rentCycle: cycle);
            financialSummary = MainFinancialSummary.From(await financialClauses.CaptureAsync(proposed, t));
        }
        return preparation with
        {
            InitialFinancialSummary = financialSummary,
            AdvanceRent = await advanceRent.QuoteAsync(roomId, on, endDate.Value,
            monthlyRent.Value, rentPaymentPeriods, source is null ? mode ?? "Live" : ContractPaymentModes.Of(source), contractId, t, cycle: cycle)
        };
    }

    private async Task<MainDraftPreparation> PrepareCoreAsync(Guid roomId, Guid representative, Guid[] ids, DateOnly on, bool requireInventory, CancellationToken t)
    {
        var room = await Room(roomId, t);
        if (on == default || ids is null || ids.Length is < 1 or > 50 || ids.Distinct().Count() != ids.Length || !ids.Contains(representative)) throw ContractException.Invalid("invalid_contract_period_or_residents");
        if (ids.Length > room.Capacity) throw ContractException.Conflict("room_capacity_exceeded");
        var residents = await repository.ResidentsAsync(roomId, ids, t);
        if (residents.Count != ids.Length || residents.Any(r => !BHome.Application.Ocr.ContractResidentEligibility.Ready(r, representative))) throw ContractException.Invalid("verified_residents_required");
        var settings = await data.SettingsAsync(residents.Single(r => r.Id == representative).OwnerUserId, on, t);
        var pricing = await prices.ResolvePricesAsync(roomId, on, t);
        var blockers = new List<string>();
        if (residents.Single(r => r.Id == representative).ResidentType != ResidentType.Representative || residents.Any(r => r.Id != representative && r.ResidentType == ResidentType.Representative)) blockers.Add("individual_representatives_require_separate_contracts");
        if (room.Status is not (RoomStatus.Available or RoomStatus.Occupied)) blockers.Add("room_not_available");
        if (requireInventory && !await inventoryGate.IsConfirmedAsync(roomId, t)) blockers.Add("room_inventory_confirmation_required");
        if (string.IsNullOrWhiteSpace(room.Location.Address)) blockers.Add("location_address_required");
        if (settings is null) blockers.Add("owner_contract_settings_required");
        blockers.AddRange(pricing.MissingRequiredCharges.Select(code => "missing_policy_" + code.ToLowerInvariant()));
        if (pricing.Charges.Any(p => !PropertyRules.ValidCharge(p.Category, p.Method, p.ChargeCode))) blockers.Add("unsupported_contract_charge_unit");
        var summaries = new List<DraftTenantSummary>();
        foreach (var r in residents)
        {
            var identity = await data.IdentityAsync(roomId, r.Id, t);
            if (string.IsNullOrWhiteSpace(identity.FullName) || !identity.HumanConfirmed || identity.DateOfBirth == default ||
                r.Id == representative && !System.Text.RegularExpressions.Regex.IsMatch(identity.CitizenIdentityNumber ?? "", "^[0-9]{12}$")) blockers.Add("confirmed_identity_required");
            if (r.Id == representative && (identity.DateOfIssue is null || string.IsNullOrWhiteSpace(identity.ResidentialAddress))) blockers.Add("tenant_issue_date_and_address_required");
            var number = identity.CitizenIdentityNumber;
            var member = r.Id != representative ? await data.HouseholdMemberAsync(roomId, r.Id, t) : null;
            summaries.Add(new(r.Id, identity.FullName, number is { Length: >= 4 } ? "********" + number[^4..] : "Chưa cung cấp", identity.DateOfIssue, r.Id == representative,
                member?.Phone ?? await data.PhoneAsync(roomId, r.Id, t), r.Id == representative ? await data.EmailAsync(roomId, r.Id, t) : null, identity.DateOfBirth, member?.Relationship));
        }
        return new(roomId, room.LocationId, room.Location.Name, room.RoomNumber, room.Location.Address, on, summaries,
            pricing.Charges.Select(p => p.Method == ChargingMethod.FixedPerPersonPerMonth ? p with { UseActualResidents = true } : p).ToArray(),
            pricing.Charges.SingleOrDefault(p => p.ChargeCode == "RENT")?.Rate,
            settings?.PaymentTerms, settings?.Owner.FullName, blockers.Distinct().ToArray());
    }
    private static void Validate(MainDraftInput x)
    {
        if (x.StartDate == default || x.EndDate <= x.StartDate || x.Notes is null || x.Notes.Length > 4000 ||
           x.TenantPhone?.Length > 30 || x.TenantPlaceOfIssue is null || x.TenantPlaceOfIssue.Length > 200 ||
           x.TenantEmail is { } email && (string.IsNullOrWhiteSpace(email) || email.Length > 256 || !new System.ComponentModel.DataAnnotations.EmailAddressAttribute().IsValid(email)))
            throw ContractException.Invalid("invalid_main_draft_input");
    }
    public async Task<MainDraftView> SaveAsync(Guid? id, MainDraftInput x, Guid key, CancellationToken t)
    {
        if (key == Guid.Empty) throw ContractException.Invalid("idempotency_key_required");
        await Room(x.RoomId, t);
        var existingPhone = await data.PhoneAsync(x.RoomId, x.RepresentativeResidentId, t);
        if (!string.IsNullOrWhiteSpace(existingPhone)) x = x with { TenantPhone = existingPhone };
        else if (!user.IsInRole(Roles.Owner) && string.IsNullOrWhiteSpace(x.TenantPhone)) x = x with { TenantPhone = "" };
        else if (ContactPhone.Normalize(x.TenantPhone) is { } phone) x = x with { TenantPhone = phone };
        else throw ContractException.Invalid("invalid_phone_number");
        // Collect delivery email only when sending the signing invitation, never while saving a draft.
        x = x with { TenantEmail = null };
        Validate(x);
        _ = BHome.Application.PaymentsDebt.AdvanceRentPlan.Create(x.StartDate, x.EndDate, 1, x.RentPaymentPeriods);
        return await repository.InTransactionAsync(x.RoomId, async () =>
        {
            var room = await Room(x.RoomId, t);
            var representativeRecord = (await repository.ResidentsAsync(x.RoomId, [x.RepresentativeResidentId], t)).Single();
            await data.LockConfigurationAsync(representativeRecord.OwnerUserId, t);
            var fingerprint = Hash(new { id, input = x });
            var operation = await repository.OperationAsync(Actor, key, "main-draft", t);
            if (operation is not null)
            {
                if (operation.Fingerprint != fingerprint) throw ContractException.Conflict("idempotency_key_reused");
                return await GetAsync(operation.ResultId, t);
            }
            var preparation = await PrepareCoreAsync(x.RoomId, x.RepresentativeResidentId, x.ResidentIds, x.StartDate, requireInventory: id is null, t);
            if (preparation.Blockers.Count > 0) throw ContractException.Conflict(preparation.Blockers[0]);
            var settings = (await data.SettingsAsync(representativeRecord.OwnerUserId, x.StartDate, t))!;
            if (!await repository.ActiveUserInRoleAsync(settings.OwnerSignerId, Roles.Owner, t)) throw ContractException.Conflict("owner_contract_settings_required");
            Contract c;
            IReadOnlyList<MainDraftAppendix>? appendices = null;
            if (id is { } existing)
            {
                c = await Load(existing, t);
                if (c.RoomId != x.RoomId || c.Status != ContractStatus.Draft || c.DraftVersion != x.ExpectedVersion || c.Signatures.Count > 0) throw ContractException.Conflict("draft_version_or_status_changed");
                if (c.RepresentativeResidentId != x.RepresentativeResidentId || !c.Residents.Select(r => r.ResidentId).Order().SequenceEqual(x.ResidentIds.Order())) throw ContractException.Invalid("draft_people_immutable");
                appendices = data.Unprotect(c).Appendices;
                c.DraftVersion++;
            }
            else
            {
                _ = paymentScope; // Retain constructor compatibility; payment selection does not grant simulated signing authority.
                c = new Contract
                {
                    RoomId = x.RoomId,
                    OwnerSignerId = settings.OwnerSignerId,
                    RepresentativeResidentId = x.RepresentativeResidentId,
                    Status = ContractStatus.Draft,
                    InitialPaymentRequired = true,
                    IsDevelopmentDemo = workflowMode?.SimulatedSigningEnabled == true,
                    PaymentMode = await ContractPaymentModes.ConfiguredAsync(paymentOptions, paymentAccounts, room.LocationId, settings.OwnerSignerId, t, paymentConnections)
                };
                var representative = (await repository.ResidentsAsync(x.RoomId, [x.RepresentativeResidentId], t)).Single();
                c.TenantUserId = representative.TenantUserId;
                c.Residents = x.ResidentIds.Select(r => new ContractResident { ContractId = c.Id, ResidentId = r, Role = r == x.RepresentativeResidentId ? ResidentType.Representative : ResidentType.CoOccupant, ResidenceFrom = x.StartDate }).ToList();
                repository.Add(c);
            }
            if ((await repository.RoomsAwaitingMainOwnerSignatureAsync([x.RoomId], c.Id, t)).Count != 0)
                throw ContractException.Conflict("room_waiting_for_owner_signature");
            if (await data.DuplicateAsync(x.RoomId, c.Id, x.ResidentIds, x.StartDate, x.EndDate, t) || await repository.ConflictsAsync(x.RoomId, c.Id, x.StartDate, x.EndDate, x.ResidentIds, t)) throw ContractException.Conflict("room_contract_conflict");
            var rentCycle = advanceRent is null ? null : await ResolveDraftCycleAsync(c, x.StartDate, x.EndDate, t);
            c.StartDate = x.StartDate; c.EndDate = x.EndDate; c.OwnerSignerId = settings.OwnerSignerId;
            foreach (var resident in c.Residents) resident.ResidenceFrom = x.StartDate;
            c.RentAmount = preparation.Charges.Single(p => p.ChargeCode == "RENT").Rate;
            if (c.RentAmount <= 0 || decimal.Truncate(c.RentAmount) != c.RentAmount) throw ContractException.Invalid("invalid_vnd_amount");
            c.RequiredDeposit = c.RentAmount;
            var paymentTerms = ConfiguredContractTerms.ResolveMain(settings.PaymentTerms, c, x.RentPaymentPeriods);
            c.Terms = ConfiguredContractTerms.ResolveMain(settings.AdditionalTerms, c, x.RentPaymentPeriods) + "\n" + x.Notes.Trim();
            await ContractChargeSnapshot.RejectUtilityProfileAsync(repository, c, t);
            ContractChargeSnapshot.Store(c, ContractChargeSnapshot.FromPolicies(c, preparation.Charges), "MainDraft", clock.GetUtcNow(), rentCycle: rentCycle);
            if (advanceRent is not null) await advanceRent.RegisterAsync(c, x.RentPaymentPeriods, t);
            else if (x.RentPaymentPeriods != 1) throw ContractException.Conflict("advance_rent_runtime_unavailable");
            c.OperatingPolicySnapshot = "";
            if (operatingPolicies is not null) await operatingPolicies.BindDraftAsync(c, t);
            var state = new MainDraftState(x, preparation.Charges, settings.Version, Hash(settings), renderer.TemplateHash,
                await data.PaymentScheduleAsync(room.LocationId, x.StartDate, t), ResolvedPaymentTerms: paymentTerms, Appendices: appendices,
                RentCycle: rentCycle?.Version == AdvanceRentPlan.ContractMonthVersion ? ContractChargeSnapshot.RentCycleOf(c) : null,
                Household: await ContractHouseholdSnapshot.CaptureAsync(c, repository, data, t));
            if (id is null) await repository.AssignDisplayCodeAsync(c, clock.GetUtcNow(), t);
            if (financialClauses is not null)
            {
                var financial = await financialClauses.CaptureAsync(c, t);
                ContractChargeSnapshot.StoreFinancial(c, financial); state = state with { FinancialClause = financial };
            }
            c.DraftMetadata = data.Protect(c, state); c.SnapshotHashOrEmpty = Snapshot(c, state);
            if (dynamicTemplates is not null && (id is null ? dynamicTemplates.Enabled : await dynamicTemplates.ReadTemplateHashAsync(c.Id, t) is not null))
            {
                await repository.FlushAsync(t);
                await dynamicTemplates.BindAsync(c, room.LocationId, new(c, state, settings, await data.IdentityAsync(c.RoomId, c.RepresentativeResidentId, t), room.Location.Name, room.RoomNumber, room.Location.Address, preparation.Residents.Where(r => !r.Representative).Select(r => r.FullName).ToArray()), t, allowNew: id is null);
                if (await dynamicTemplates.ReadTemplateHashAsync(c.Id, t) is { } templateHash)
                {
                    state = state with { TemplateHash = templateHash };
                    c.DraftMetadata = data.Protect(c, state); c.SnapshotHashOrEmpty = Snapshot(c, state);
                }
            }
            repository.Add(new ContractOperation { ActorId = Actor, Key = key, Operation = "main-draft", Fingerprint = fingerprint, ResultId = c.Id, CreatedAt = clock.GetUtcNow() });
            repository.Audit(Actor, id is null ? "MainDraftCreated" : "MainDraftUpdated", c.Id, clock.GetUtcNow());
            return new MainDraftView(c.Id, "Draft", c.DraftVersion, x, preparation with
            {
                PaymentTerms = paymentTerms,
                InitialFinancialSummary = MainFinancialSummary.From(state.FinancialClause),
                AdvanceRent = advanceRent is null ? null :
                await advanceRent.QuoteAsync(c.RoomId, c.StartDate, c.EndDate, c.RentAmount, x.RentPaymentPeriods, ContractPaymentModes.Of(c), c.Id, t, cycle: ContractChargeSnapshot.RentCycleOf(c))
            }, c.ContractCode, state.Appendices);
        }, t);
    }
    public async Task<MainDraftView> GetAsync(Guid id, CancellationToken t)
    {
        var c = await Load(id, t); var state = data.Unprotect(c);
        var preparation = await PrepareCoreAsync(c.RoomId, c.RepresentativeResidentId, c.Residents.Select(r => r.ResidentId).ToArray(), c.StartDate, requireInventory: false, t);
        var cycle = await ResolveDraftCycleAsync(c, c.StartDate, c.EndDate, t);
        var cycleChanged = cycle != ContractChargeSnapshot.RentCycleOf(c);
        // Preview the proposed unsigned terms without mutating a GET. A fresh save
        // rebinds the financial snapshot and retires the old reviewed documents.
        var input = cycleChanged ? state.Input with
        {
            RentPaymentPeriods = Math.Min(state.Input.RentPaymentPeriods, AdvanceRentPlan.MaximumForCycle(c.StartDate, c.EndDate, cycle))
        } : state.Input;
        var advance = advanceRent is null ? null : c.Status == ContractStatus.Draft
            ? await advanceRent.QuoteAsync(c.RoomId, c.StartDate, c.EndDate, c.RentAmount, input.RentPaymentPeriods, ContractPaymentModes.Of(c), c.Id, t, cycle: cycle)
            : await advanceRent.ReadAsync(c.Id, user.IsInRole(Roles.Owner), t);
        return new(c.Id, c.Status.ToString(), c.DraftVersion, input, preparation with
        {
            Blockers = cycleChanged ? preparation.Blockers.Append("rent_periods_save_again").ToArray() : preparation.Blockers,
            PaymentTerms = state.ResolvedPaymentTerms ?? preparation.PaymentTerms,
            Charges = state.Charges,
            SecurityDeposit = c.RequiredDeposit,
            AdvanceRent = advance,
            InitialFinancialSummary = cycleChanged ? null : MainFinancialSummary.From(state.FinancialClause)
        }, c.ContractCode, state.Appendices);
    }
    private static ContractDocumentView FileView(ContractDocumentFile f) => ContractDocumentView.From(f);
    public async Task<MainDraftFiles> GenerateAsync(Guid id, CancellationToken t)
    {
        var before = await Load(id, t);
        return await repository.InTransactionAsync(before.RoomId, async () =>
        {
            var c = await Load(id, t);
            if (c.Status != ContractStatus.Draft || c.Signatures.Count > 0) throw ContractException.Conflict("draft_version_or_status_changed");
            var state = data.Unprotect(c); var settings = await data.SettingsAsync(c.OwnerSignerId, c.StartDate, t) ?? throw ContractException.Conflict("owner_contract_settings_required");
            RequireDraftRentCycle(c, state);
            if (financialClauses is not null)
            {
                if (state.FinancialClause is null) throw ContractException.Conflict("financial_clause_save_again");
                await financialClauses.ValidateAsync(c, true, t);
            }
            await RequireCurrentDraftCycleAsync(c, t);
            if (c.SnapshotHashOrEmpty != Snapshot(c, state)) throw ContractException.Conflict("signed_terms_changed");
            if (await LegacyTemplateChanged(c, state, t)) throw ContractException.Conflict("draft_template_changed_save_again");
            if (Hash(settings) != state.SettingsHash) throw ContractException.Conflict("draft_configuration_changed_save_again");
            var prep = await PrepareCoreAsync(c.RoomId, c.RepresentativeResidentId, c.Residents.Select(r => r.ResidentId).ToArray(), c.StartDate, requireInventory: false, t);
            if (prep.Blockers.Count > 0) throw ContractException.Conflict(prep.Blockers[0]);
            if (!prep.Charges.Select(p => (p.Id, p.Version, p.Rate)).SequenceEqual(state.Charges.Select(p => (p.Id, p.Version, p.Rate)))) throw ContractException.Conflict("draft_configuration_changed_save_again");
            var existing = await data.FilesAsync(id, c.SnapshotHashOrEmpty, t);
            var docx = existing.FirstOrDefault(f => f.Kind == ContractFileKind.DraftDocx && f.TemplateVersion == renderer.DocumentVersion);
            var pdf = existing.FirstOrDefault(f => f.Kind == ContractFileKind.DraftPdf && f.TemplateVersion == renderer.DocumentVersion);
            // Existing database metadata is not proof that storage accepted a prior upload.
            // Only this explicit Draft-generation operation may replace an unavailable file;
            // retain every old record and never change an approved/signed document in place.
            var storedDocx = docx is null ? null : await ReusableDraftFile(docx, t);
            if (storedDocx is null) docx = null;
            if (pdf is not null)
            {
                var storedPdf = await ReusableDraftFile(pdf, t);
                if (storedPdf is null) pdf = null;
                else CryptographicOperations.ZeroMemory(storedPdf);
            }
            byte[] bytes;
            if (docx is null)
            {
                bytes = await renderer.DocxAsync(new(c, state, settings, await data.IdentityAsync(c.RoomId, c.RepresentativeResidentId, t), c.Room.Location.Name, c.Room.RoomNumber, c.Room.Location.Address, prep.Residents.Where(r => !r.Representative).Select(r => r.FullName).ToArray()), t);
                docx = await Store(c, bytes, "application/vnd.openxmlformats-officedocument.wordprocessingml.document", ContractFileKind.DraftDocx, "docx", t);
            }
            else
            {
                bytes = storedDocx!;
            }
            string? error = null;
            if (pdf is null)
            {
                try { pdf = await Store(c, await BundlePdfAsync(c, state, await renderer.PdfAsync(bytes, t), t), "application/pdf", ContractFileKind.DraftPdf, "pdf", t); }
                catch (ContractException ex) when (ex.Status == 503) { error = ex.Code; }
            }
            repository.Audit(Actor, "MainDraftDocumentsGenerated", id, clock.GetUtcNow());
            return new MainDraftFiles(FileView(docx), pdf is null ? null : FileView(pdf), error);
        }, t);
    }
    private async Task<byte[]?> ReusableDraftFile(ContractDocumentFile file, CancellationToken t)
    {
        using var buffer = new MemoryStream();
        try
        {
            await storage.CopyToAsync(file.ObjectKey, buffer, t);
            var bytes = buffer.ToArray();
            if (bytes.Length == file.Length && FileHash(bytes) == file.FileHash) return bytes;
            CryptographicOperations.ZeroMemory(bytes);
            return null;
        }
        catch (FileNotFoundException) { return null; }
        finally { CryptographicOperations.ZeroMemory(buffer.GetBuffer().AsSpan(0, (int)buffer.Length)); }
    }
    private static IReadOnlyList<MainDraftAppendix> Appendices(MainDraftState state) => state.Appendices ?? [];

    public async Task<MainDraftAppendixChange> AddAppendixAsync(Guid id, int expectedVersion, string name, byte[] source, Guid key, CancellationToken t)
    {
        if (key == Guid.Empty) throw ContractException.Invalid("idempotency_key_required");
        if (source.Length is < 5 or > MainDraftAppendixLimits.MaxUploadBytes)
            throw ContractException.Invalid("draft_appendix_limit");
        name = name.Replace('\\', '/').Split('/').Last().Trim();
        if (name.Length is < 5 or > 150 || name.Any(char.IsControl) || !name.EndsWith(".pdf", StringComparison.OrdinalIgnoreCase))
            throw ContractException.Invalid("draft_appendix_invalid_name");
        var before = await Load(id, t);
        var sourceHash = FileHash(source);
        var fingerprint = Hash(new { id, expectedVersion, name, sourceHash });
        var initialState = data.Unprotect(before);
        var completed = await repository.OperationAsync(Actor, key, "main-draft-appendix-add", t);
        if (completed is not null)
        {
            if (completed.Fingerprint != fingerprint) throw ContractException.Conflict("idempotency_key_reused");
            return new MainDraftAppendixChange(before.DraftVersion, Appendices(initialState));
        }
        RequireAppendixEdit(before, initialState, expectedVersion);
        RequireAppendixCapacity(Appendices(initialState), sourceHash);
        // Conversion of untrusted uploads must not hold the payment/Room lock.
        var (pdf, pages) = await preview.NormalizeAppendixAsync(source, t);
        try
        {
            return await repository.InTransactionAsync(before.RoomId, async () =>
            {
                var c = await Load(id, t);
                var state = data.Unprotect(c);
                var prior = await repository.OperationAsync(Actor, key, "main-draft-appendix-add", t);
                if (prior is not null)
                {
                    if (prior.Fingerprint != fingerprint) throw ContractException.Conflict("idempotency_key_reused");
                    return new MainDraftAppendixChange(c.DraftVersion, Appendices(state));
                }
                RequireAppendixEdit(c, state, expectedVersion);
                var current = Appendices(state);
                RequireAppendixCapacity(current, sourceHash);
                if (current.Sum(a => a.PageCount) + pages > MainDraftAppendixLimits.MaxTotalPages ||
                    current.Sum(a => a.Length) + pdf.Length > MainDraftAppendixLimits.MaxUploadBytes)
                    throw ContractException.Invalid("draft_appendix_limit");
                var file = await Store(c, pdf, "application/pdf", ContractFileKind.DraftAppendix, "pdf", t);
                var updated = current.Append(new MainDraftAppendix(file.Id, name, sourceHash, file.FileHash, pages, file.Length)).ToArray();
                UpdateAppendices(c, state, updated);
                repository.Add(new ContractOperation { ActorId = Actor, Key = key, Operation = "main-draft-appendix-add", Fingerprint = fingerprint, ResultId = id, CreatedAt = clock.GetUtcNow() });
                repository.Audit(Actor, "MainDraftAppendixAdded", id, clock.GetUtcNow());
                return new MainDraftAppendixChange(c.DraftVersion, updated);
            }, t);
        }
        finally { CryptographicOperations.ZeroMemory(pdf); }
    }

    private static void RequireAppendixCapacity(IReadOnlyList<MainDraftAppendix> current, string sourceHash)
    {
        if (current.Count >= MainDraftAppendixLimits.MaxFiles) throw ContractException.Invalid("draft_appendix_limit");
        if (current.Any(a => a.SourceHash == sourceHash)) throw ContractException.Conflict("draft_appendix_duplicate");
    }

    public async Task<MainDraftAppendixChange> RemoveAppendixAsync(Guid id, Guid fileId, int expectedVersion, Guid key, CancellationToken t)
    {
        if (key == Guid.Empty) throw ContractException.Invalid("idempotency_key_required");
        var before = await Load(id, t);
        var fingerprint = Hash(new { id, fileId, expectedVersion });
        return await repository.InTransactionAsync(before.RoomId, async () =>
        {
            var c = await Load(id, t);
            var state = data.Unprotect(c);
            var prior = await repository.OperationAsync(Actor, key, "main-draft-appendix-remove", t);
            if (prior is not null)
            {
                if (prior.Fingerprint != fingerprint) throw ContractException.Conflict("idempotency_key_reused");
                return new MainDraftAppendixChange(c.DraftVersion, Appendices(state));
            }
            RequireAppendixEdit(c, state, expectedVersion);
            if (!Appendices(state).Any(a => a.FileId == fileId)) throw ContractException.Missing();
            var updated = Appendices(state).Where(a => a.FileId != fileId).ToArray();
            UpdateAppendices(c, state, updated);
            repository.Add(new ContractOperation { ActorId = Actor, Key = key, Operation = "main-draft-appendix-remove", Fingerprint = fingerprint, ResultId = id, CreatedAt = clock.GetUtcNow() });
            repository.Audit(Actor, "MainDraftAppendixRemoved", id, clock.GetUtcNow());
            return new MainDraftAppendixChange(c.DraftVersion, updated);
        }, t);
    }

    private static void RequireAppendixEdit(Contract c, MainDraftState state, int expectedVersion)
    {
        if (c.Kind != ContractKind.Main || c.Status != ContractStatus.Draft || c.Signatures.Count > 0 || c.DraftVersion != expectedVersion)
            throw ContractException.Conflict("draft_version_or_status_changed");
        RequireDraftRentCycle(c, state);
        if (c.SnapshotHashOrEmpty != Snapshot(c, state)) throw ContractException.Conflict("signed_terms_changed");
    }

    private void UpdateAppendices(Contract c, MainDraftState state, IReadOnlyList<MainDraftAppendix> appendices)
    {
        c.DraftVersion++;
        state = state with { Appendices = appendices.Count == 0 ? null : appendices };
        c.DraftMetadata = data.Protect(c, state);
        c.SnapshotHashOrEmpty = Snapshot(c, state);
    }

    private async Task<byte[]> BundlePdfAsync(Contract c, MainDraftState state, byte[] main, CancellationToken t)
    {
        var appendices = new List<byte[]>();
        try
        {
            foreach (var appendix in Appendices(state))
            {
                t.ThrowIfCancellationRequested();
                appendices.Add(await ReadAppendixAsync(c, appendix, t));
            }
            return preview.CombineAppendices(main, appendices);
        }
        finally { foreach (var bytes in appendices) CryptographicOperations.ZeroMemory(bytes); }
    }
    private async Task<byte[]> ReadAppendixAsync(Contract c, MainDraftAppendix appendix, CancellationToken t)
    {
        var file = await data.FileAsync(c.Id, appendix.FileId, t);
        if (file is null || file.Kind != ContractFileKind.DraftAppendix || file.ContractId != c.Id ||
            file.ContentType != "application/pdf" || file.FileHash != appendix.FileHash || file.Length != appendix.Length)
            throw ContractException.Conflict("contract_document_integrity_failed");
        return await ReusableDraftFile(file, t) ?? throw ContractException.Conflict("contract_document_integrity_failed");
    }

    // A standalone appendix is a normalized draft artifact, not independent signed evidence.
    // After release the parties retrieve the immutable signed bundle through /contracts/{id}/document.
    public async Task<string> CopyAppendixAsync(Guid id, Guid fileId, int expectedVersion, Stream output, CancellationToken t)
    {
        var c = await Load(id, t);
        var state = data.Unprotect(c);
        RequireAppendixEdit(c, state, expectedVersion);
        var appendix = Appendices(state).SingleOrDefault(a => a.FileId == fileId) ?? throw ContractException.Missing();
        var bytes = await ReadAppendixAsync(c, appendix, t);
        try { await output.WriteAsync(bytes, t); }
        finally { CryptographicOperations.ZeroMemory(bytes); }
        return appendix.Name;
    }
    private async Task<ContractDocumentFile> Store(Contract c, byte[] bytes, string contentType, ContractFileKind kind, string extension, CancellationToken t)
    {
        var f = new ContractDocumentFile
        {
            ContractId = c.Id,
            Kind = kind,
            SnapshotHash = c.SnapshotHashOrEmpty,
            TemplateId = "main-tenancy-docx-v1",
            TemplateVersion = renderer.DocumentVersion,
            ContentType = contentType,
            Length = bytes.Length,
            FileHash = Convert.ToHexString(SHA256.HashData(bytes)),
            RecordedByUserId = Actor,
            RecordedAt = clock.GetUtcNow()
        };
        f.ObjectKey = $"contracts/{c.Id:N}/draft/{f.Id:N}.{extension}";
        await files.PutAsync(c.RoomId, f.ObjectKey, bytes, contentType, t); repository.Add(f); return f;
    }
    public async Task<string> CopyFileAsync(Guid id, Guid fileId, Stream output, CancellationToken t)
    {
        var c = await Load(id, t);
        var f = await data.FileAsync(id, fileId, t) ?? throw ContractException.Missing();
        if (f.Kind is not (ContractFileKind.DraftDocx or ContractFileKind.DraftPdf or ContractFileKind.SigningReview) || f.SnapshotHash != c.SnapshotHashOrEmpty) throw ContractException.Conflict("draft_document_outdated");
        using var buffer = new MemoryStream();
        try { await storage.CopyToAsync(f.ObjectKey, buffer, t); }
        catch (FileNotFoundException) { throw new ContractException(404, "draft_document_missing"); }
        if (buffer.Length != f.Length || Convert.ToHexString(SHA256.HashData(buffer.ToArray())) != f.FileHash) throw ContractException.Conflict("contract_document_integrity_failed");
        buffer.Position = 0; await buffer.CopyToAsync(output, t); return f.ContentType;
    }
    private async Task<byte[]> PreviewPdfAsync(Guid id, Guid fileId, CancellationToken t)
    {
        using var buffer = new MemoryStream();
        try
        {
            // Reuse role/location authorization, current snapshot and stored file hash checks.
            var type = await CopyFileAsync(id, fileId, buffer, t);
            if (type != "application/pdf") throw ContractException.Invalid("draft_preview_pdf_required");
            return buffer.ToArray();
        }
        finally { CryptographicOperations.ZeroMemory(buffer.GetBuffer().AsSpan(0, (int)buffer.Length)); }
    }
    public async Task<DraftPreviewInfo> PreviewInfoAsync(Guid id, Guid fileId, CancellationToken t)
    {
        var pdf = await PreviewPdfAsync(id, fileId, t);
        try { return new(fileId, preview.Inspect(pdf)); }
        finally { CryptographicOperations.ZeroMemory(pdf); }
    }
    public async Task<byte[]> PreviewPageAsync(Guid id, Guid fileId, int page, CancellationToken t)
    {
        if (page < 1) throw ContractException.Invalid("draft_preview_page_invalid");
        var pdf = await PreviewPdfAsync(id, fileId, t);
        try
        {
            if (page > preview.Inspect(pdf).Count) throw ContractException.Invalid("draft_preview_page_invalid");
            return await preview.PageAsync(pdf, page, t);
        }
        finally { CryptographicOperations.ZeroMemory(pdf); }
    }

    private async Task<(MainDraftState State, MainContractSettings Settings, MainDraftPreparation Preparation)> ReviewInputs(Contract c, CancellationToken t)
    {
        if (c.Status != ContractStatus.Draft || c.Signatures.Count > 0) throw ContractException.Conflict("draft_version_or_status_changed");
        await data.LockConfigurationAsync(c.OwnerSignerId, t);
        var state = data.Unprotect(c);
        RequireDraftRentCycle(c, state);
        if (financialClauses is not null)
        {
            if (state.FinancialClause is null) throw ContractException.Conflict("financial_clause_save_again");
            await financialClauses.ValidateAsync(c, true, t);
        }
        await RequireCurrentDraftCycleAsync(c, t);
        if (c.SnapshotHashOrEmpty != Snapshot(c, state)) throw ContractException.Conflict("signed_terms_changed");
        var settings = await data.SettingsAsync(c.OwnerSignerId, c.StartDate, t) ?? throw ContractException.Conflict("owner_contract_settings_required");
        if (await LegacyTemplateChanged(c, state, t) || Hash(settings) != state.SettingsHash) throw ContractException.Conflict("draft_configuration_changed_save_again");
        var prep = await PrepareCoreAsync(c.RoomId, c.RepresentativeResidentId, c.Residents.Select(r => r.ResidentId).ToArray(), c.StartDate, requireInventory: false, t);
        if (prep.Blockers.Count > 0) throw ContractException.Conflict(prep.Blockers[0]);
        if (!prep.Charges.Select(p => (p.Id, p.Version, p.Rate)).SequenceEqual(state.Charges.Select(p => (p.Id, p.Version, p.Rate))))
            throw ContractException.Conflict("draft_configuration_changed_save_again");
        return (state, settings, prep);
    }
    public async Task<ContractDocumentView> CreateSigningReviewAsync(Guid id, CancellationToken t)
    {
        var before = await Load(id, t);
        return await repository.InTransactionAsync(before.RoomId, async () =>
        {
            var c = await Load(id, t); var (state, settings, prep) = await ReviewInputs(c, t);
            var developmentOnly = !renderer.IsProductionSigningTemplate(c);
            var existing = (await data.FilesAsync(id, c.SnapshotHashOrEmpty, t)).FirstOrDefault(f =>
                f.Kind == ContractFileKind.SigningReview && f.DevelopmentOnly == developmentOnly && f.TemplateVersion == renderer.DocumentVersion);
            if (existing is not null)
            {
                var stored = await ReusableDraftFile(existing, t);
                if (stored is not null) { CryptographicOperations.ZeroMemory(stored); return FileView(existing); }
            }
            var docx = await renderer.DocxAsync(new(c, state, settings, await data.IdentityAsync(c.RoomId, c.RepresentativeResidentId, t),
                c.Room.Location.Name, c.Room.RoomNumber, c.Room.Location.Address, prep.Residents.Where(r => !r.Representative).Select(r => r.FullName).ToArray(), SigningReview: true), t);
            var file = await Store(c, await BundlePdfAsync(c, state, await renderer.PdfAsync(docx, t), t), "application/pdf", ContractFileKind.SigningReview, "pdf", t);
            file.DevelopmentOnly = developmentOnly;
            repository.Audit(Actor, "MainDraftSigningReviewGenerated", id, clock.GetUtcNow()); return FileView(file);
        }, t);
    }
    public async Task<ContractId> ReleaseAsync(Guid id, MainDraftReleaseInput input, Guid key, CancellationToken t)
    {
        Role();
        if (key == Guid.Empty || input.TenantUserId == Guid.Empty || input.ReviewedFileId == Guid.Empty || !input.HumanReviewed)
            throw ContractException.Invalid("main_draft_release_confirmation_required");
        var before = await Load(id, t);
        return await repository.InTransactionAsync(before.RoomId, async () =>
        {
            var c = await Load(id, t);
            var fingerprint = input.EmailSigning
                ? Hash(new { id, input })
                : Hash(new { id, input = new { input.TenantUserId, input.ExpectedVersion, input.ReviewedFileId, input.HumanReviewed } });
            var prior = await repository.OperationAsync(Actor, key, "main-draft-release", t);
            if (prior is not null)
            {
                if (prior.Fingerprint != fingerprint) throw ContractException.Conflict("idempotency_key_reused");
                return new ContractId(c.Id);
            }
            var owner = user.IsInRole(Roles.Owner);
            if (owner && c.OwnerSignerId != Actor) throw new ContractException(403, "contract_signer_required");
            if (c.IsDevelopmentDemo != (workflowMode?.SimulatedSigningEnabled == true)) throw ContractException.Conflict("signing_mode_mismatch");
            if (c.DraftVersion != input.ExpectedVersion) throw ContractException.Conflict("draft_version_or_status_changed");
            var (state, settings, _) = await ReviewInputs(c, t);
            var representative = (await repository.ResidentsAsync(c.RoomId, [c.RepresentativeResidentId], t)).Single();
            // Staff does not read Owner-only resident account details. Resolve the existing link on the server.
            var tenantUserId = representative.TenantUserId;
            if (((owner || input.TenantUserId.HasValue) && input.TenantUserId != tenantUserId) ||
                c.TenantUserId is { } signer && signer != tenantUserId)
                throw ContractException.Conflict("resident_account_already_linked");
            if (tenantUserId is { } tenant && !await repository.ActiveUserInRoleAsync(tenant, Roles.Tenant, t)) throw ContractException.Invalid("verified_tenant_account_required");
            if ((await repository.RoomsAwaitingMainOwnerSignatureAsync([c.RoomId], c.Id, t)).Count != 0)
                throw ContractException.Conflict("room_waiting_for_owner_signature");
            if (await repository.ConflictsAsync(c.RoomId, c.Id, c.StartDate, c.EndDate, c.Residents.Select(r => r.ResidentId).ToArray(), t))
                throw ContractException.Conflict("room_contract_conflict");
            var review = await data.FileAsync(id, input.ReviewedFileId, t) ?? throw ContractException.Missing();
            if (review.Kind != ContractFileKind.SigningReview || review.SnapshotHash != c.SnapshotHashOrEmpty || review.TemplateVersion != renderer.DocumentVersion) throw ContractException.Conflict("draft_document_outdated");
            using var bytes = new MemoryStream(); await CopyFileAsync(id, review.Id, bytes, t);
            if (bytes.Length != review.Length || FileHash(bytes.ToArray()) != review.FileHash) throw ContractException.Conflict("contract_document_integrity_failed");
            c.TenantUserId = tenantUserId;
            c.SigningMode = input.EmailSigning || tenantUserId is null ? ContractSigningModes.Internal : "";
            c.Terms = string.Join("\n", new[] { state.ResolvedPaymentTerms ?? settings.PaymentTerms, c.Terms }.Where(term => !string.IsNullOrWhiteSpace(term)));
            // The reviewed draft is the authoritative source. Legacy unsigned drafts
            // are upgraded from the reviewed encrypted state, never live prices.
            ContractChargeSnapshot.Store(c, ContractChargeSnapshot.FromPolicies(c, state.Charges.Select(p => p with { UseActualResidents = p.UseActualResidents == true }).ToArray()), "MainDraftReleased", clock.GetUtcNow());
            await ContractChargeSnapshot.ValidateBindingAsync(repository, c, t);
            ContractChargeSnapshot.MarkMainBound(c, clock.GetUtcNow());
            c.SnapshotHashOrEmpty = ContractDocumentSnapshot.Hash(ContractService.Document(c)); c.Status = ContractStatus.PendingSigning;
            if (advanceRent is not null) await advanceRent.BindSnapshotAsync(c, t);
            var canonical = new ContractDocumentFile
            {
                ContractId = id,
                Kind = ContractFileKind.Preview,
                SnapshotHash = c.SnapshotHashOrEmpty,
                TemplateId = review.TemplateId,
                TemplateVersion = review.TemplateVersion,
                DevelopmentOnly = review.DevelopmentOnly,
                FileHash = review.FileHash,
                ContentType = review.ContentType,
                Length = review.Length,
                RecordedByUserId = Actor,
                RecordedAt = clock.GetUtcNow()
            };
            canonical.ObjectKey = $"contracts/{id:N}/review/{canonical.Id:N}.pdf";
            await files.PutAsync(c.RoomId, canonical.ObjectKey, bytes.ToArray(), canonical.ContentType, t);
            repository.Add(canonical);
            repository.Add(new ContractOperation { ActorId = Actor, Key = key, Operation = "main-draft-release", Fingerprint = fingerprint, ResultId = id, CreatedAt = clock.GetUtcNow() });
            repository.Audit(Actor, "MainDraftReleasedForSigning", id, clock.GetUtcNow()); return new ContractId(id);
        }, t);
    }
    private async Task<bool> LegacyTemplateChanged(Contract contract, MainDraftState state, CancellationToken token) =>
        (dynamicTemplates is null || await dynamicTemplates.ReadTemplateHashAsync(contract.Id, token) is null) && state.TemplateHash != renderer.TemplateHash;
    private static string FileHash(byte[] bytes) => Convert.ToHexString(SHA256.HashData(bytes));
}
