using System.Globalization;
using System.Text.RegularExpressions;
using BHome.Application.Contracts;
using BHome.Application.Ocr;
using BHome.Domain.PropertyManagement;
using BHome.Domain.TenantContracts;

namespace BHome.Infrastructure.Contracts.TemplateEngine;

// Adapters accept already-authorized, backend-owned snapshots. No database access or financial decisions.
internal static class ContractTemplateData
{
    private static Dictionary<string, object?> Common(Contract c, LessorProfile owner, IdentityConfirmation tenant, string? phone, DateOnly date) => new()
    {
        ["Contract.Id"] = ContractDisplayCode.For(c),
        ["Document.Date"] = date,
        ["Owner.FullName"] = owner.FullName,
        ["Owner.CitizenNumber"] = owner.CitizenNumber,
        ["Owner.IdentityIssueDate"] = owner.DateOfIssue,
        ["Owner.IdentityIssuePlace"] = owner.PlaceOfIssue,
        ["Owner.Address"] = owner.Address,
        ["Owner.Phone"] = owner.Phone,
        ["Tenant.FullName"] = tenant.FullName,
        ["Tenant.CitizenNumber"] = tenant.CitizenIdentityNumber,
        ["Tenant.IdentityIssueDate"] = tenant.DateOfIssue,
        ["Tenant.Address"] = tenant.ResidentialAddress,
        ["Tenant.Phone"] = phone,
        ["Contract.StartDate"] = c.StartDate,
        ["Contract.EndDate"] = c.EndDate,
        ["Contract.MonthlyRent"] = c.RentAmount,
        ["Contract.Terms"] = c.Terms
    };

    public static IReadOnlyDictionary<string, object?> ForMain(MainDraftRenderData data, DateOnly documentDate)
    {
        var values = Common(data.Contract, data.Settings.Owner, data.Tenant, data.State.Input.TenantPhone, documentDate);
        values["Owner.DateOfBirth"] = data.Settings.Owner.DateOfBirth;
        values["Tenant.DateOfBirth"] = data.Tenant.DateOfBirth;
        values["Tenant.IdentityIssuePlace"] = data.State.Input.TenantPlaceOfIssue;
        values["Location.Name"] = data.LocationName; values["Location.Address"] = data.Address; values["Room.Number"] = data.RoomNumber;
        values["Document.SigningPlace"] = data.Address;
        values["Contract.SecurityDeposit"] = data.Contract.RequiredDeposit;
        values["Contract.PaymentTerms"] = data.State.ResolvedPaymentTerms ?? data.Settings.PaymentTerms;
        values["Room.Area"] = null; // No agreed area snapshot in Main; never read mutable public listing data.
        values["Contract.PaymentDueDay"] = PaymentDueDay(data);
        values["Contract.RentPaymentPeriods"] = data.State.Input.RentPaymentPeriods.ToString(CultureInfo.InvariantCulture);
        values["Utilities.ElectricityRate"] = data.State.Charges.Single(x => x.ChargeCode == "ELECTRICITY").Rate;
        values["Utilities.WaterRate"] = data.State.Charges.Single(x => x.ChargeCode == "WATER").Rate;
        values["Utilities.WaterUnit"] = data.State.Charges.Single(x => x.ChargeCode == "WATER").Method switch
        {
            ChargingMethod.FixedPerPersonPerMonth => "person",
            ChargingMethod.Metered => "metered",
            ChargingMethod.FixedPerRoomPerMonth => "room",
            _ => "unknown"
        };
        values["Charges.Additional"] = new ContractChargeRows(data.State.Charges.Where(x => x.ChargeCode is not ("RENT" or "ELECTRICITY" or "WATER"))
            .Select(x => new ContractChargeRow(x.Name, x.Rate, x.Method, x.UseActualResidents == true, x.MinimumChargeAge)).ToArray());
        values["Occupants.Names"] = data.State.Household is { } household ? new ContractHouseholdRows(household) : data.Occupants ?? [];
        values["Contract.Terms"] = Regex.Replace(data.Contract.Terms, @"(?m)^NỘI QUY ĐƯỢC THỎA THUẬN [0-9a-fA-F-]{36} / phiên bản [0-9]+ / SHA256 [a-fA-F0-9]{64}\r?\n", "", RegexOptions.None, TimeSpan.FromSeconds(1));
        values["Document.DraftNotice"] = data.SigningReview ? "" : $"BẢN NHÁP – {ContractDisplayCode.For(data.Contract)}";
        return values;
    }
    private static string? PaymentDueDay(MainDraftRenderData data)
    {
        var s = data.State.PaymentSchedule;
        if (s is null) return null;
        if (s.LocationId != data.Contract.Room.LocationId || s.EffectiveOn != data.Contract.StartDate ||
            s.DueDay is < 1 or > 31 || s.DueMonthOffset is < 0 or > 2 || s.Version < 1)
            throw new TemplateEngineException([new("payment_schedule_snapshot_invalid", "Lịch thanh toán không khớp cơ sở hoặc thời hạn hợp đồng.", "Contract.PaymentDueDay")]);
        var month = s.DueMonthOffset == 0 ? "tháng thuộc kỳ hóa đơn" : s.DueMonthOffset == 1 ? "tháng liền sau kỳ hóa đơn" : "tháng thứ hai sau kỳ hóa đơn";
        return $"Ngày {s.DueDay:00} của {month} (nếu tháng không có ngày này, dùng ngày cuối tháng)";
    }
    public static IReadOnlyDictionary<string, object?> Holding(Contract c, LessorProfile owner, IdentityConfirmation tenant, string? phone)
    {
        var values = Common(c, owner, tenant, phone, DateOnly.FromDateTime(c.CreatedAt.ToOffset(TimeSpan.FromHours(7)).DateTime));
        values["Owner.BirthYear"] = owner.DateOfBirth.Year.ToString(CultureInfo.InvariantCulture);
        values["Tenant.BirthYear"] = tenant.DateOfBirth.Year.ToString(CultureInfo.InvariantCulture);
        values["Location.Name"] = c.Room.Location.Name; values["Location.Address"] = c.Room.Location.Address; values["Room.Number"] = c.Room.RoomNumber;
        values["Document.SigningPlace"] = c.Room.Location.Address;
        values["Room.Area"] = c.Room.RoomType?.AreaM2?.ToString("0.##", CultureInfo.GetCultureInfo("vi-VN"));
        values["Holding.DepositAmount"] = c.RequiredDeposit;
        values["Holding.ExpiresAt"] = (object?)HoldingPaymentDeadline.SignedTimingTerms(c) ?? c.HoldingExpiryAt;
        return values;
    }
}
