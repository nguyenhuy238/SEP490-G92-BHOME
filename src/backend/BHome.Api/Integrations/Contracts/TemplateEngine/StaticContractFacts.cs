using System.Globalization;
using System.Text.RegularExpressions;
using BHome.Domain.TenantContracts;

namespace BHome.Infrastructure.Contracts.TemplateEngine;

internal static class StaticContractFacts
{
    internal static bool HasFixedAmount(string text, string key)
        => FixedAmounts(text, key).Count != 0;

    internal static string[] AmountKeys(ContractKind kind) => kind == ContractKind.Main
        ? ["Contract.MonthlyRent", "Contract.SecurityDeposit", "Utilities.ElectricityRate", "Utilities.WaterRate"]
        : ["Contract.MonthlyRent", "Holding.DepositAmount"];

    internal static readonly string[] PaymentNumberKeys = ["Contract.PaymentDueDay", "Contract.RentPaymentPeriods"];

    internal static IReadOnlyList<int> FixedPaymentNumbers(string text, string key)
    {
        var pattern = key switch
        {
            "Contract.PaymentDueDay" => @"(?:^|\n)[ \t]*(?:ngay (?:den han )?thanh toan(?: dinh ky)?)[ \t]*[:：][ \t]*(?:ngay[ \t]+)?(?<number>\d{1,2})[ \t]+(?:hang thang|moi thang)(?=[ \t]*[.;]?[ \t]*(?:\r?\n|$))",
            "Contract.RentPaymentPeriods" => @"(?:^|\n)[ \t]*(?:(?:chu ky thanh toan tien thue|ky thanh toan tien thue)[ \t]*[:：][ \t]*(?<number>\d{1,2})[ \t]+ky|so thang tra truoc[ \t]*[:：][ \t]*(?<number>\d{1,2})[ \t]+thang)(?=[ \t]*[.;]?[ \t]*(?:\r?\n|$))",
            _ => null
        };
        if (pattern is null) return [];
        return Regex.Matches(LogicalDocxParagraph.Fold(text), pattern, RegexOptions.CultureInvariant, TimeSpan.FromSeconds(1))
            .Select(match => int.Parse(match.Groups["number"].Value, CultureInfo.InvariantCulture)).Distinct().ToArray();
    }

    internal static bool ValidPaymentNumber(string key, int number) => key == "Contract.PaymentDueDay"
        ? number is >= 1 and <= 31 : number > 0;

    // Only explicit monthly service-fee statements are candidates. Match an
    // authoritative charge by exact normalized name, never by substring.
    internal sealed record FixedFee(string Name, decimal Rate, string Unit);
    internal static IReadOnlyList<FixedFee> FixedServiceFees(string text) =>
        Regex.Matches(LogicalDocxParagraph.Fold(text),
            @"(?:^|\n)[ \t]*phi[ \t]+(?<name>[\p{L}][\p{L}\p{N} \t-]{0,79})[ \t]*[:：][ \t]*(?<amount>\d+(?:[.,]\d{3})*)[ \t]*(?:d|vnd|dong)[ \t]*/[ \t]*(?<unit>nguoi|phong)[ \t]*/[ \t]*thang(?=[ \t]*[.;]?[ \t]*(?:\r?\n|$))",
            RegexOptions.CultureInvariant, TimeSpan.FromSeconds(1))
            .Select(match => new FixedFee(match.Groups["name"].Value.Trim(), ParseAmount(match.Groups["amount"].Value), match.Groups["unit"].Value)).Distinct().ToArray();

    private static decimal ParseAmount(string value) =>
        decimal.TryParse(value.Replace(".", "", StringComparison.Ordinal).Replace(",", "", StringComparison.Ordinal),
            NumberStyles.None, CultureInfo.InvariantCulture, out var amount) ? amount : -1m;

    internal static IReadOnlyList<decimal> FixedAmounts(string text, string key)
    {
        var label = key switch
        {
            "Contract.MonthlyRent" => @"(?:gia thue|tien thue|tien phong)(?:\s+(?:hang thang|moi thang|thang|phong))?",
            "Contract.SecurityDeposit" or "Holding.DepositAmount" => @"(?:tien dat coc|tien coc|tien giu cho)(?:\s+(?:thue|giu cho|bao dam))?",
            "Utilities.ElectricityRate" => @"(?:don gia dien|gia dien|tien dien)",
            "Utilities.WaterRate" => @"(?:don gia nuoc|gia nuoc|tien nuoc)",
            _ => null
        };
        if (label is null) return [];
        // Utilities require an explicit unit so a monthly total cannot be
        // mistaken for a unit rate.
        var unit = key switch
        {
            "Utilities.ElectricityRate" => @"\s*/\s*kwh\b",
            "Utilities.WaterRate" => @"\s*/\s*(?:m[³3]|(?:nguoi|phong)(?:\s*/\s*thang)?)(?=$|[^\p{L}\p{N}])",
            _ => ""
        };
        return Regex.Matches(LogicalDocxParagraph.Fold(text), @"(?:^|\n)\s*" + label + @"\s*(?:[:：]|la)\s*(?<amount>\d+(?:[.,]\d{3})*)\s*(?:d|vnd|dong)\b" + unit,
                RegexOptions.CultureInvariant, TimeSpan.FromSeconds(1))
            .Select(match => ParseAmount(match.Groups["amount"].Value))
            .Distinct().ToArray();
    }
    // Library-only illustration: preserve each unique explicit amount without changing runtime facts.
    internal static void ApplySyntheticAmounts(string text, bool holding, IDictionary<string, object?> values)
    {
        foreach (var key in AmountKeys(holding ? ContractKind.Holding : ContractKind.Main))
        {
            var amounts = FixedAmounts(text, key);
            if (amounts.Count > 1 || amounts.Any(amount => amount < 0))
                throw new TemplateEngineException([new("document_data_conflict", "Các số tiền cố định mâu thuẫn hoặc không thể đọc an toàn; cần kiểm tra lại mẫu.", key)]);
            if (amounts.Count == 1) values[key] = amounts[0];
        }
    }
    internal static IReadOnlyList<TemplateError> Check(string text, IReadOnlyDictionary<string, object?> values)
    {
        var errors = new List<TemplateError>();
        foreach (var terms in DocumentRecognitionPolicy.StaticPaymentTerms(text))
            if (!values.TryGetValue("Contract.PaymentTerms", out var suppliedTerms) || suppliedTerms is not string actualTerms ||
                LogicalDocxParagraph.Fold(terms).Trim().TrimEnd('.') != LogicalDocxParagraph.Fold(actualTerms).Trim().TrimEnd('.'))
                errors.Add(new("document_data_conflict", "Điều khoản thanh toán cố định không khớp điều kiện đã chốt trong hợp đồng; BHOME giữ nguyên văn bản và không phát hành bản có nội dung mâu thuẫn.", "Contract.PaymentTerms"));
        var room = DocumentRecognitionPolicy.FixedRoom(text);
        if (room is not null && (!values.TryGetValue("Room.Number", out var roomNumber) ||
            LogicalDocxParagraph.Fold(roomNumber?.ToString() ?? "") != room))
            errors.Add(new("document_data_conflict", "Số phòng ghi cố định trong mẫu không khớp phòng đang tạo hợp đồng.", "Room.Number"));
        var folded = LogicalDocxParagraph.Fold(text);
        foreach (var (label, key) in new[] { (@"(?:ke tu ngay|bat dau tu ngay|co hieu luc tu ngay)", "Contract.StartDate"), (@"(?:den ngay|ket thuc vao ngay|het han ngay)", "Contract.EndDate") })
            foreach (Match match in Regex.Matches(folded, label + @"\s*(?<day>\d{1,2})\s*(?:/|thang)\s*(?<month>\d{1,2})\s*(?:/|nam)\s*(?<year>\d{4})\b", RegexOptions.CultureInvariant, TimeSpan.FromSeconds(1)))
            {
                var dateText = $"{match.Groups["day"].Value}/{match.Groups["month"].Value}/{match.Groups["year"].Value}";
                if (!DateOnly.TryParseExact(dateText, "d/M/yyyy", CultureInfo.InvariantCulture, DateTimeStyles.None, out var fixedDate) ||
                    !values.TryGetValue(key, out var suppliedDate) || suppliedDate is not DateOnly actualDate || actualDate != fixedDate)
                    errors.Add(new("document_data_conflict", "Thời hạn ghi cố định trong mẫu không khớp ngày thuê của hợp đồng.", key));
            }
        foreach (var key in AmountKeys(values.ContainsKey("Holding.DepositAmount") ? ContractKind.Holding : ContractKind.Main))
            foreach (var fixedAmount in FixedAmounts(text, key))
            {
                if (fixedAmount < 0 || !values.TryGetValue(key, out var actual) || actual is not decimal amount || amount != fixedAmount)
                    errors.Add(new("document_data_conflict", "Số tiền ghi cố định trong mẫu không khớp dữ liệu hợp đồng; hệ thống không ghi đè điều khoản.", key));
            }
        if (!values.ContainsKey("Holding.DepositAmount"))
        {
            foreach (var key in PaymentNumberKeys)
                foreach (var number in FixedPaymentNumbers(text, key))
                {
                    values.TryGetValue(key, out var supplied);
                    var actual = key == "Contract.PaymentDueDay"
                        ? Regex.Match(LogicalDocxParagraph.Fold(supplied as string ?? ""), @"^ngay\s+(?<number>\d{1,2})\b", RegexOptions.CultureInvariant, TimeSpan.FromSeconds(1)).Groups["number"].Value
                        : supplied as string;
                    if (!ValidPaymentNumber(key, number) || !int.TryParse(actual, NumberStyles.None, CultureInfo.InvariantCulture, out var parsed) || parsed != number)
                        errors.Add(new("document_data_conflict", "Kỳ hoặc ngày thanh toán ghi cố định không khớp dữ liệu hợp đồng đã chốt.", key));
                }
            if (values.TryGetValue("Charges.Additional", out var suppliedFees) && suppliedFees is ContractChargeRows charges && charges.IsValid)
                foreach (var fee in FixedServiceFees(text))
                {
                    var matching = Enumerable.Range(0, charges.RowCount).Select(charges.Row).Where(row =>
                    {
                        var name = LogicalDocxParagraph.Fold(row.Name).Trim();
                        return name == fee.Name || name == "phi " + fee.Name;
                    }).ToArray();
                    if (matching.Length == 1 && (matching[0].Rate != fee.Rate ||
                        LogicalDocxParagraph.Fold(matching[0].Unit) != fee.Unit + "/thang"))
                        errors.Add(new("document_data_conflict", "Phí dịch vụ ghi cố định không khớp đơn giá hoặc đơn vị của khoản phí cùng tên đã chốt.", "Charges.Additional"));
                }
        }
        return errors;
    }
}
