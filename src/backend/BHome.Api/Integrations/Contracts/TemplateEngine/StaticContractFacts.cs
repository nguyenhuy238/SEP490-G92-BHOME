using System.Globalization;
using System.Text.RegularExpressions;

namespace BHome.Infrastructure.Contracts.TemplateEngine;

internal static class StaticContractFacts
{
    internal static bool HasFixedAmount(string text, string key)
    {
        var label = key == "Contract.MonthlyRent" ? @"(?:gia thue|tien thue|tien phong)" : @"(?:tien dat coc|tien coc)";
        return Regex.IsMatch(LogicalDocxParagraph.Fold(text), @"(?:^|\n)\s*" + label + @"\s*:\s*\d+(?:[.,]\d{3})*\s*(?:d|vnd|dong)\b", RegexOptions.CultureInvariant, TimeSpan.FromSeconds(1));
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
        foreach (var (label, key) in new[] { (@"(?:gia thue|tien thue|tien phong)", "Contract.MonthlyRent"), (@"(?:tien dat coc|tien coc)", values.ContainsKey("Holding.DepositAmount") ? "Holding.DepositAmount" : "Contract.SecurityDeposit") })
            foreach (Match match in Regex.Matches(folded, @"(?:^|\n)\s*" + label + @"\s*:\s*(?<amount>\d+(?:[.,]\d{3})*)\s*(?:d|vnd|dong)\b", RegexOptions.CultureInvariant, TimeSpan.FromSeconds(1)))
            {
                var numeric = match.Groups["amount"].Value.Replace(".", "", StringComparison.Ordinal).Replace(",", "", StringComparison.Ordinal);
                if (!decimal.TryParse(numeric, NumberStyles.None, CultureInfo.InvariantCulture, out var fixedAmount)) continue;
                if (!values.TryGetValue(key, out var actual) || actual is not decimal amount || amount != fixedAmount)
                    errors.Add(new("document_data_conflict", "Số tiền ghi cố định trong mẫu không khớp dữ liệu hợp đồng; hệ thống không ghi đè điều khoản.", key));
            }
        return errors;
    }
}
