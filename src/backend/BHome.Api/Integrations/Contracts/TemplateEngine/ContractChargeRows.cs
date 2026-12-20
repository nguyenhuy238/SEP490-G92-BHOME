using System.Collections;
using System.Globalization;
using BHome.Domain.PropertyManagement;

namespace BHome.Infrastructure.Contracts.TemplateEngine;

// Keep the legacy list contract while exposing actual snapshot columns.
internal sealed record ContractChargeRow(string Name, decimal Rate, ChargingMethod Method,
    [property: System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingDefault)] bool UseActualResidents = false,
    [property: System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)] int? MinimumChargeAge = null)
{
    internal string Amount => Rate.ToString("#,0.####", CultureInfo.GetCultureInfo("vi-VN"));
    internal string Unit => Method switch
    {
        ChargingMethod.FixedPerPersonPerMonth => "người/tháng",
        ChargingMethod.FixedPerRoomPerMonth => "phòng/tháng",
        _ => throw new ArgumentException("Đơn vị phí bổ sung không được hỗ trợ.")
    };
    internal string Calculation => Method != ChargingMethod.FixedPerPersonPerMonth ? "Cố định" : !UseActualResidents ? "Theo sức chứa phòng" :
        MinimumChargeAge is { } age ? $"Theo số cư dân thực tế; miễn dưới {age} tuổi tại ngày bắt đầu cư trú theo hợp đồng" : "Theo số cư dân thực tế";
    internal string Summary => $"{Name}: {Amount} đ/{Unit}{(Method == ChargingMethod.FixedPerPersonPerMonth ? UseActualResidents ? $" ({Calculation})" : " (tính theo sức chứa phòng)" : "")}.";
}

internal sealed record ContractChargeRowsSnapshot(int Version, ContractChargeRow[] Rows, string[] SupplementaryLines);

internal sealed class ContractChargeRows(IReadOnlyList<ContractChargeRow> rows, IReadOnlyList<string>? supplementary = null) : IReadOnlyList<string>
{
    internal IReadOnlyList<string> SupplementaryLines { get; } = supplementary ?? [];
    internal int RowCount => rows.Count;
    public int Count => rows.Count + SupplementaryLines.Count;
    internal bool IsValid => rows.All(row => row is not null && !string.IsNullOrWhiteSpace(row.Name) && row.Rate >= 0 &&
        row.Method is ChargingMethod.FixedPerRoomPerMonth or ChargingMethod.FixedPerPersonPerMonth) &&
        SupplementaryLines.All(line => !string.IsNullOrWhiteSpace(line));
    public string this[int index] => index < rows.Count ? rows[index].Summary : SupplementaryLines[index - rows.Count];
    internal ContractChargeRow Row(int index) => rows[index];
    internal ContractChargeRows WithSupplementary(params string[] lines) => new(rows, SupplementaryLines.Concat(lines).ToArray());
    internal ContractChargeRowsSnapshot Snapshot() => new(1, rows.ToArray(), SupplementaryLines.ToArray());
    public IEnumerator<string> GetEnumerator() => rows.Select(row => row.Summary).Concat(SupplementaryLines).GetEnumerator();
    IEnumerator IEnumerable.GetEnumerator() => GetEnumerator();
}
