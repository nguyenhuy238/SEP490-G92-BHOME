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
        ["Contract.Id"] = c.Id,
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
        values["Contract.PaymentTerms"] = data.Settings.PaymentTerms;
        values["Utilities.ElectricityRate"] = data.State.Charges.Single(x => x.ChargeCode == "ELECTRICITY").Rate;
        values["Utilities.WaterRate"] = data.State.Charges.Single(x => x.ChargeCode == "WATER").Rate;
        values["Utilities.WaterUnit"] = data.State.Charges.Single(x => x.ChargeCode == "WATER").Method switch
        {
            ChargingMethod.FixedPerPersonPerMonth => "person",
            ChargingMethod.Metered => "metered",
            ChargingMethod.FixedPerRoomPerMonth => "room",
            _ => "unknown"
        };
        values["Charges.Additional"] = data.State.Charges.Where(x => x.ChargeCode is not ("RENT" or "ELECTRICITY" or "WATER"))
            .Select(x => $"{x.Name}: {x.Rate.ToString("#,0.####", CultureInfo.GetCultureInfo("vi-VN"))} đ/{(x.Method == ChargingMethod.FixedPerPersonPerMonth ? "người/tháng (tính theo sức chứa phòng)" : "phòng/tháng")}.").ToArray();
        values["Occupants.Names"] = data.Occupants ?? [];
        values["Contract.Terms"] = Regex.Replace(data.Contract.Terms, @"(?m)^NỘI QUY ĐƯỢC THỎA THUẬN [0-9a-fA-F-]{36} / phiên bản [0-9]+ / SHA256 [a-fA-F0-9]{64}\r?\n", "", RegexOptions.None, TimeSpan.FromSeconds(1));
        values["Document.DraftNotice"] = data.SigningReview ? "" : $"BẢN NHÁP – {data.Contract.Id}";
        return values;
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
