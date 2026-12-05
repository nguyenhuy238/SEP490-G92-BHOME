using BHome.Application.Ocr;
using Microsoft.AspNetCore.Http;
using System.Globalization;

namespace BHome.Api.Controllers.Ocr;

internal static class MeterOcrQuery
{
    public static MeterOcrRegion? ReadRegion(IQueryCollection query)
    {
        string[] names = ["roiX", "roiY", "roiWidth", "roiHeight"];
        if (names.All(name => !query.ContainsKey(name))) return null;
        var values = new double[4];
        for (var i = 0; i < names.Length; i++)
        {
            if (!query.TryGetValue(names[i], out var value) || value.Count != 1 ||
                !double.TryParse(value[0], NumberStyles.Float, CultureInfo.InvariantCulture, out values[i]))
                throw new OcrInputException("invalid_meter_roi");
        }
        return new MeterOcrRegion(values[0], values[1], values[2], values[3]);
    }

    public static int? ReadPrecision(IQueryCollection query)
    {
        if (!query.TryGetValue("decimalPlaces", out var value)) return null;
        if (value.Count != 1 || value[0] is not { Length: 1 } raw || raw[0] is < '0' or > '4')
            throw new OcrInputException("invalid_meter_precision");
        return raw[0] - '0';
    }
}
