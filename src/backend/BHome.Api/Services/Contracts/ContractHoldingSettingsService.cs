using BHome.Application.Common;
using BHome.Domain.IdentityAccess;
using BHome.Domain.TenantContracts;

namespace BHome.Application.Contracts;

public sealed partial class ContractService
{
    private IHoldingSettingsData HoldingSettingsData => holdingSettings ?? throw new ContractException(503, "holding_settings_unavailable");

    public HoldingPolicyFields GlobalHoldingDefaults()
    {
        Role(Roles.Owner);
        return HoldingPolicyFields.Defaults;
    }
    public HoldingSimulationResult SimulateHolding(HoldingSimulationInput input)
    {
        Role(Roles.Owner);
        if (input.Policy is null || input.Rent <= 0 || input.Rent >= 1000000000000000000m ||
            decimal.Truncate(input.Rent) != input.Rent || !input.Policy.Valid() ||
            !HoldingPaymentDeadline.CanRepresent(clock.GetUtcNow().AddDays(input.Policy.MaxHoldingDays), input.Policy.PaymentDeadlineHours))
            throw ContractException.Invalid("invalid_holding_configuration");
        var amounts = input.Policy.Calculate(input.Rent, input.Days);
        return new(decimal.Round(input.Rent / 30m, 0, MidpointRounding.AwayFromZero),
            decimal.Round(input.Rent * input.Policy.DailyDepositPercent / 3000m, 0, MidpointRounding.AwayFromZero),
            amounts.Minimum, amounts.Daily, amounts.Deposit,
            input.Policy.DailyDepositPercent == 0 ? null : 30 * input.Policy.MinDepositPercent / input.Policy.DailyDepositPercent);
    }

    public Task<HoldingSettings?> GlobalHoldingSettingsAsync(CancellationToken t)
    {
        Role(Roles.Owner);
        return HoldingSettingsData.GetForOwnerAsync(Actor, t);
    }

    public Task<IReadOnlyList<HoldingSettings>> GlobalHoldingSettingsHistoryAsync(CancellationToken t)
    {
        Role(Roles.Owner);
        return HoldingSettingsData.HistoryForOwnerAsync(Actor, t);
    }

    public async Task SetGlobalHoldingSettingsAsync(HoldingSettingsInput input, CancellationToken t)
    {
        Role(Roles.Owner);
        Validate(input);
        if (string.IsNullOrWhiteSpace(input.Terms)) throw ContractException.Invalid("invalid_holding_configuration");
        ConfiguredContractTerms.Validate(input.Terms, ContractKind.Holding);
        if (input.MaxHoldingDays.HasValue || input.MinDepositPercent.HasValue || input.DailyDepositPercent.HasValue || input.PaymentDeadlineHours.HasValue)
        {
            var policy = new HoldingPolicyFields(input.MaxHoldingDays ?? 0, input.MinDepositPercent ?? 0, input.DailyDepositPercent ?? -1, input.PaymentDeadlineHours ?? 0);
            if (!policy.Valid() || !HoldingPaymentDeadline.CanRepresent(clock.GetUtcNow().AddDays(policy.MaxHoldingDays), policy.PaymentDeadlineHours))
                throw ContractException.Invalid("invalid_holding_configuration");
        }
        await HoldingSettingsData.SetForOwnerAsync(Actor, input with { Terms = input.Terms.Trim() }, Actor, clock.GetUtcNow(), t);
    }

    // Location routes remain for older clients, but now read/write the same Owner-wide policy.
    public async Task<HoldingSettings?> HoldingSettingsAsync(Guid locationId, CancellationToken t)
    {
        Role(Roles.Owner);
        if (!await access.CanAccessAsync(new(locationId, null), [Roles.Owner], t)) throw ContractException.Missing();
        return await HoldingSettingsData.GetForLocationAsync(locationId, t);
    }

    public async Task<IReadOnlyList<HoldingSettings>> HoldingSettingsHistoryAsync(Guid locationId, CancellationToken t)
    {
        Role(Roles.Owner);
        if (!await access.CanAccessAsync(new(locationId, null), [Roles.Owner], t)) throw ContractException.Missing();
        return await GlobalHoldingSettingsHistoryAsync(t);
    }

    public async Task SetHoldingSettingsAsync(Guid locationId, HoldingSettingsInput input, CancellationToken t)
    {
        Role(Roles.Owner);
        if (!await access.CanAccessAsync(new(locationId, null), [Roles.Owner], t)) throw ContractException.Missing();
        await SetGlobalHoldingSettingsAsync(input, t);
    }

    public async Task<HoldingPreparation> HoldingPreparationAsync(Guid roomId, CancellationToken t, int? holdingDays = null)
    {
        Role(Roles.Owner, Roles.Staff);
        await ScopeRoom(roomId, t);
        var room = (await repository.RoomAsync(roomId, t))!;
        return (await PrepareHoldingCoreAsync(roomId, room.LocationId, t, holdingDays)).Preparation;
    }

    private async Task<(HoldingPreparation Preparation, HoldingSettings Settings, MainContractSettings? Lessor)> PrepareHoldingCoreAsync(
        Guid roomId, Guid locationId, CancellationToken t, int? holdingDays)
    {
        var settings = await HoldingSettingsData.GetForLocationAsync(locationId, t)
            ?? throw ContractException.Conflict("holding_settings_required");
        var room = (await repository.RoomAsync(roomId, t))!;
        var today = Today;
        MainContractSettings? lessor = null;
        if (dynamicTemplates?.HoldingEnabled == true)
        {
            var parties = handoverPartyData ?? throw new ContractException(503, "holding_contract_document_source_unavailable");
            lessor = await parties.SettingsAsync(settings.OwnerUserId, today, t);
            if (lessor is null || lessor.OwnerSignerId != settings.OwnerUserId)
                throw ContractException.Conflict("owner_contract_settings_required");
        }
        var prices = await repository.ResolvePricesAsync(roomId, today, t);
        var rent = prices.Charges.SingleOrDefault(p => p.ChargeCode == "RENT")?.Rate
            ?? throw ContractException.Conflict("rent_policy_required");
        Money(decimal.Truncate(rent), false);
        var end = today.AddMonths(1);
        var expiry = new DateTimeOffset(end.ToDateTime(TimeOnly.MinValue), TimeSpan.FromHours(7)).ToUniversalTime();
        var monthlyRent = decimal.Truncate(rent);
        if (!settings.IsLegacyPolicy)
        {
            var policy = settings.Policy();
            var days = holdingDays ?? policy.MaxHoldingDays;
            var amounts = policy.Calculate(monthlyRent, days);
            var realToday = DateOnly.FromDateTime(clock.GetUtcNow().ToOffset(TimeSpan.FromHours(7)).DateTime);
            var holdingExpiry = new DateTimeOffset(realToday.AddDays(days).ToDateTime(TimeOnly.MinValue), TimeSpan.FromHours(7)).ToUniversalTime();
            if (amounts.Deposit <= 0 || amounts.Deposit > monthlyRent ||
                !HoldingPaymentDeadline.CanRepresent(holdingExpiry, policy.PaymentDeadlineHours))
                throw ContractException.Conflict("invalid_holding_configuration");
            return (new(roomId, room.LocationId, room.RoomNumber, settings.Version, 1, today, end, holdingExpiry,
                monthlyRent, amounts.Deposit, ConfiguredContractTerms.Resolve(settings.Terms, ContractKind.Holding, today, end, monthlyRent, amounts.Deposit), days, policy.MaxHoldingDays, policy.MinDepositPercent,
                policy.DailyDepositPercent, policy.PaymentDeadlineHours, amounts.Minimum, amounts.Daily, monthlyRent, false,
                monthlyRent - amounts.Deposit), settings, lessor);
        }
        if (holdingDays.HasValue) throw ContractException.Conflict("holding_configuration_changed_reload");
        return (new(roomId, room.LocationId, room.RoomNumber, settings.Version, 1, today, end, expiry,
            monthlyRent, monthlyRent, ConfiguredContractTerms.Resolve(settings.Terms, ContractKind.Holding, today, end, monthlyRent, monthlyRent), ExpectedSecurityDeposit: monthlyRent, RemainingSecurityDeposit: 0), settings, lessor);
    }
}
