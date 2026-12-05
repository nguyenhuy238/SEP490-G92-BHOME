namespace BHome.Application.Ocr;

// Coordinates refer to the upright, original evidence image, not the live preview.
public sealed record MeterOcrRegion
{
    public double X { get; }
    public double Y { get; }
    public double Width { get; }
    public double Height { get; }

    public MeterOcrRegion(double x, double y, double width, double height)
    {
        if (!double.IsFinite(x) || !double.IsFinite(y) || !double.IsFinite(width) || !double.IsFinite(height) ||
            x < 0 || y < 0 || width < .05 || height < .05 || x + width > 1 || y + height > 1)
            throw new OcrInputException("invalid_meter_roi");
        X = x;
        Y = y;
        Width = width;
        Height = height;
    }
}
