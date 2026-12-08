using BHome.Api.Controllers.Ocr;
using BHome.Application.Ocr;

namespace BHome.Api.Controllers.Development;

// The local mechanical-electricity profile represents exactly six wheels:
// five whole kWh digits and one tenth. This is not a business meter rule.
internal static class MeterLabElectricityFormat
{
    public static int? Precision(string profile, IQueryCollection query)
    {
        var requested = MeterOcrQuery.ReadPrecision(query);
        if (profile != "mechanical-electricity") return requested;
        if (requested is not (null or 1)) throw new OcrInputException("invalid_meter_precision");
        return 1;
    }

    public static string? Normalize(string? reading)
    {
        if (reading is { Length: 6 } && reading.All(char.IsAsciiDigit)) return reading.Insert(5, ".");
        return reading is { Length: 7 } && reading[5] == '.' && reading.Take(5).All(char.IsAsciiDigit) &&
            char.IsAsciiDigit(reading[6]) ? reading : null;
    }

    public static OcrProposal Apply(OcrProposal raw)
    {
        if (!raw.ProposedFields.TryGetValue("reading", out var reading)) return raw;
        var normalized = Normalize(reading);
        var fields = raw.ProposedFields.ToDictionary(x => x.Key, x => x.Value);
        if (normalized is not null)
        {
            fields["reading"] = normalized;
            return raw with
            {
                ProposedFields = fields,
                Warnings = normalized == reading ? raw.Warnings : [.. raw.Warnings, "decimal_places_applied"]
            };
        }
        fields.Remove("reading");
        return raw with
        {
            ProposedFields = fields,
            Confidence = raw.Confidence.Where(x => x.Key != "reading").ToDictionary(x => x.Key, x => x.Value),
            MissingFields = [.. raw.MissingFields.Where(x => x != "reading"), "reading"],
            Warnings = [.. raw.Warnings, "lab_electricity_six_digits_required"],
            IsFallback = fields.Count == 0,
            LabDiagnostic = raw.LabDiagnostic is { } diagnostic ? diagnostic with { Stage = "reading_not_extracted" } : null
        };
    }
}
