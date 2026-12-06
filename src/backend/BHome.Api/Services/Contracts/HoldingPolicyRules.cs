namespace BHome.Application.Contracts;

// Dynamic policy configuration and quoting are independent from enabling dynamic contract creation.
public static class HoldingPolicyRules
{
    public static bool DynamicDraftEnabled(string? environmentName, bool testSwitch) =>
        string.Equals(environmentName, "Testing", StringComparison.OrdinalIgnoreCase) && testSwitch;

    public static void Validate(int maximumDays, int percentage, int paymentHours)
    {
        if (maximumDays is < 1 or > 30 || percentage is < 5 or > 100 || paymentHours is not (12 or 24 or 48 or 72))
            throw ContractException.Invalid("invalid_dynamic_holding_configuration");
    }

    public static HoldingSettings Next(HoldingSettings? current, Guid owner, HoldingSettingsInput input, Guid actor, DateTimeOffset at)
    {
        var hasAny = input.MaxHoldingDays.HasValue || input.MinimumDepositPercentage.HasValue || input.PaymentDeadlineHours.HasValue;
        var dynamic = hasAny || current?.PolicySchemaVersion == 2;
        if (current?.PolicySchemaVersion is not (null or 1 or 2))
            throw ContractException.Conflict("holding_policy_schema_unsupported");
        if (hasAny && (input.MaxHoldingDays is null || input.MinimumDepositPercentage is null || input.PaymentDeadlineHours is null))
            throw ContractException.Invalid("holding_policy_parameters_required");
        var maximum = hasAny ? input.MaxHoldingDays : current?.MaxHoldingDays;
        var percentage = hasAny ? input.MinimumDepositPercentage : current?.MinimumDepositPercentage;
        var hours = hasAny ? input.PaymentDeadlineHours : current?.PaymentDeadlineHours;
        if (dynamic) Validate(maximum ?? 0, percentage ?? 0, hours ?? 0);
        return new(owner, dynamic ? 0 : current?.HoldingMonths ?? 1, dynamic ? 0 : current?.DepositRentMonths ?? 1m,
            input.Terms, input.ExpectedVersion + 1, at, actor, dynamic ? 2 : 1, maximum, percentage, hours);
    }

    public static HoldingPolicySnapshot Quote(HoldingSettings settings, decimal monthlyRent, int? days)
    {
        if (settings.PolicySchemaVersion != 2) throw ContractException.Conflict("holding_policy_schema_unsupported");
        Validate(settings.MaxHoldingDays ?? 0, settings.MinimumDepositPercentage ?? 0, settings.PaymentDeadlineHours ?? 0);
        if (days is null or <= 0 || days > settings.MaxHoldingDays)
            throw ContractException.Invalid("invalid_holding_days");
        if (monthlyRent <= 0 || monthlyRent >= 1_000_000_000_000_000_000m || monthlyRent != decimal.Truncate(monthlyRent))
            throw ContractException.Invalid("invalid_holding_monthly_rent");
        var daily = monthlyRent * days.Value / 30m;
        var minimum = monthlyRent * settings.MinimumDepositPercentage!.Value / 100m;
        // Match the billing default: round VND once, after choosing the larger raw amount.
        var required = decimal.Round(Math.Max(daily, minimum), 0, MidpointRounding.AwayFromZero);
        if (required <= 0 || required > monthlyRent) throw ContractException.Invalid("invalid_holding_deposit");
        return new(2, settings.Version, monthlyRent, days.Value, settings.MaxHoldingDays!.Value,
            settings.MinimumDepositPercentage.Value, settings.PaymentDeadlineHours!.Value, daily, minimum, required,
            "MAX_DAILY_AND_MINIMUM", 30, "AwayFromZero");
    }

    public static void RequireDraftLifecycleReady(bool enabled)
    {
        if (!enabled) throw ContractException.Conflict("dynamic_holding_lifecycle_not_ready");
    }
}
