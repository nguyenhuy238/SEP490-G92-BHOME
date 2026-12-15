using System.Text.Json.Serialization;
using BHome.Domain.TenantContracts;

namespace BHome.Application.Contracts;

public sealed record MainFinancialSource(Guid ContractId, Guid RoomId, string PaymentMode, string SnapshotHash,
    DateOnly? ActualEndDate, bool LegacyWithoutReceipt, decimal OutstandingDeposit, decimal OutstandingRent);
public sealed record MainContractFinancialFacts(Guid ContractId, Guid RoomId, string PaymentMode,
    decimal MonthlyRent, decimal ContractDeposit, decimal HoldingCredit,
    decimal OwnOutstandingDeposit, decimal OwnOutstandingRent, decimal? CheckoutOutstanding,
    decimal? SharedCoverage, IReadOnlyList<MainFinancialSource> Sources, Guid? InvoiceId,
    decimal InvoiceOutstanding, bool HasCoOccupants, bool Renewal = false, bool Reliable = true, bool LegacyObligation = false);
public sealed record MainContractFinancialClauseSnapshot(int Version, MainContractFinancialFacts Facts,
    string Kind, string Status, string Text);

public sealed record MainFinancialSummary(string Kind, string Status,
    [property: JsonNumberHandling(JsonNumberHandling.AllowReadingFromString | JsonNumberHandling.WriteAsString)] decimal MonthlyRent,
    [property: JsonNumberHandling(JsonNumberHandling.AllowReadingFromString | JsonNumberHandling.WriteAsString)] decimal ContractDeposit,
    [property: JsonNumberHandling(JsonNumberHandling.AllowReadingFromString | JsonNumberHandling.WriteAsString)] decimal? SharedCoverage,
    [property: JsonNumberHandling(JsonNumberHandling.AllowReadingFromString | JsonNumberHandling.WriteAsString)] decimal HoldingCredit,
    [property: JsonNumberHandling(JsonNumberHandling.AllowReadingFromString | JsonNumberHandling.WriteAsString)] decimal? Outstanding,
    string Clause)
{
    public static MainFinancialSummary? From(MainContractFinancialClauseSnapshot? snapshot) => snapshot is null ? null :
        new(snapshot.Kind, snapshot.Status, snapshot.Facts.MonthlyRent, snapshot.Facts.ContractDeposit, snapshot.Facts.SharedCoverage,
            snapshot.Facts.HoldingCredit, snapshot.Kind is "Legacy" or "Renewal" ? null : snapshot.Facts.CheckoutOutstanding, snapshot.Text);
}

public interface IMainContractFinancialClauses
{
    Task<MainContractFinancialClauseSnapshot> CaptureAsync(Contract contract, CancellationToken token);
    Task ValidateAsync(Contract contract, bool exact, CancellationToken token);
}

// Text only: all balances and source eligibility come from the backend ledger projection.
public static class MainContractFinancialClauseBuilder
{
    public const string Heading = "Điều khoản về nghĩa vụ thanh toán ban đầu";
    private const string Future = "Điều khoản này không miễn tiền thuê định kỳ, điện, nước hoặc các khoản phát sinh về sau; không xác lập quyền nhận hoàn tiền cọc của người khác và không phải biên nhận người thuê đã chuyển tiền.";
    public static MainContractFinancialClauseSnapshot Build(MainContractFinancialFacts f)
    {
        if (!f.Reliable || f.MonthlyRent <= 0 || f.ContractDeposit < 0 || f.HoldingCredit < 0 ||
            f.OwnOutstandingDeposit < 0 || f.OwnOutstandingRent < 0 || f.CheckoutOutstanding < 0 || f.InvoiceOutstanding < 0 ||
            f.Sources.Any(s => s.RoomId != f.RoomId || s.PaymentMode != f.PaymentMode || s.ActualEndDate is not null || s.OutstandingDeposit < 0 || s.OutstandingRent < 0))
            throw ContractException.Conflict("financial_clause_evidence_required");
        string kind, status, text;
        if (f.Renewal)
        {
            kind = "Renewal"; status = "Theo nghĩa vụ gia hạn";
            text = "Nghĩa vụ tiền đặt cọc tiếp tục được đối chiếu với hợp đồng gốc theo cơ chế gia hạn hiện hành. Việc gia hạn không mặc nhiên miễn tiền thuê hoặc nghĩa vụ tài chính còn lại.";
        }
        else if (f.LegacyObligation || f.Sources.Any(s => s.LegacyWithoutReceipt))
        {
            kind = "Legacy"; status = "Đối chiếu nguồn hợp đồng cũ";
            text = "Nghĩa vụ thanh toán ban đầu được đối chiếu với nguồn hợp đồng cũ đang được hệ thống công nhận. Trạng thái này không xác nhận đã nhận đủ tiền hoặc bên thuê đã trực tiếp thực hiện giao dịch; các khoản còn phải thanh toán thực hiện theo kết quả đối chiếu của backend.";
        }
        else if (f.Sources.Count > 0 || f.InvoiceId is not null)
        {
            var complete = f.OwnOutstandingDeposit == 0 && f.OwnOutstandingRent == 0 && f.InvoiceOutstanding == 0 &&
                f.Sources.All(s => s.OutstandingDeposit == 0 && s.OutstandingRent == 0) && f.CheckoutOutstanding == 0;
            kind = complete ? "SharedSatisfied" : "SharedOutstanding"; status = complete ? "Được đáp ứng từ nguồn thanh toán chung" : "Cần thanh toán bổ sung";
            text = complete ? "Nghĩa vụ tiền đặt cọc và tiền thuê ban đầu của phòng đã được đáp ứng từ nguồn thanh toán chung hợp lệ. Bên thuê không phải thanh toán bổ sung các khoản này tại thời điểm lập tài liệu này." :
                "Nghĩa vụ thanh toán ban đầu có tham chiếu nguồn thanh toán chung của phòng và chưa được đáp ứng đầy đủ. Phần còn thiếu được thanh toán theo đơn thanh toán hoặc hóa đơn liên quan do backend xác định; không phát sinh phân bổ nợ riêng mới chỉ do điều khoản này.";
        }
        else if (f.HoldingCredit > 0)
        {
            kind = "HoldingCredit"; status = "Được cấn trừ từ tiền giữ chỗ";
            text = $"Khoản tiền giữ chỗ hợp lệ {Money(f.HoldingCredit)} đồng được cấn trừ vào nghĩa vụ tiền đặt cọc của hợp đồng thuê chính thức. Bên thuê có trách nhiệm thanh toán phần nghĩa vụ còn lại theo quy định của hợp đồng.";
        }
        else
        {
            kind = f.HasCoOccupants ? "Household" : "Ordinary"; status = "Cần thanh toán ban đầu";
            text = f.HasCoOccupants ? "Nghĩa vụ thanh toán tiền đặt cọc và tiền thuê được xác định theo hợp đồng. Người đại diện thực hiện nghĩa vụ thanh toán theo thỏa thuận. Hệ thống không phát sinh khoản thanh toán ban đầu riêng đối với từng thành viên cùng ở." :
                "Bên thuê có nghĩa vụ thanh toán tiền đặt cọc và tiền thuê ban đầu theo giá trị và điều kiện thanh toán được quy định trong hợp đồng.";
        }
        if (f.CheckoutOutstanding is { } due && kind != "Legacy" && kind != "Renewal")
            text += $" Phần nghĩa vụ bắt buộc ban đầu còn lại tại thời điểm lập tài liệu: {Money(due)} đồng. Giá trị tiền đặt cọc theo hợp đồng là {Money(f.ContractDeposit)} đồng; giá trị này không đồng nghĩa số tiền bên thuê đã nộp.";
        if (f.HasCoOccupants && kind is not "Household") text += " Không phát sinh khoản thanh toán ban đầu riêng cho từng thành viên cùng ở.";
        return new(1, f, kind, status, text + " " + Future);
    }
    private static string Money(decimal amount) => amount.ToString("#,0.####", System.Globalization.CultureInfo.GetCultureInfo("vi-VN"));
}
