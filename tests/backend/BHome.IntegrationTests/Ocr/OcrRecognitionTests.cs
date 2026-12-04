using BHome.Application.Ocr;
using BHome.Infrastructure.Ocr;
using OpenCvSharp;

namespace BHome.IntegrationTests.Ocr;

public sealed class OcrRecognitionTests
{
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void TensorPreservesChannelOrderNormalizationAndPixelPositions(bool detection)
    {
        // A submatrix intentionally has a larger parent stride than its width.
        using var canvas = new Mat(4, 5, MatType.CV_8UC3, Scalar.All(17));
        using var image = new Mat(canvas, new Rect(1, 1, 2, 2));
        image.Set(0, 0, new Vec3b(0, 64, 255));
        image.Set(0, 1, new Vec3b(15, 100, 230));
        image.Set(1, 0, new Vec3b(30, 120, 200));
        image.Set(1, 1, new Vec3b(255, 128, 0));
        var tensor = OnnxOcrEngine.Tensor(image, 2, 2, detection);
        Assert.Equal(new[] { 1, 3, 2, 2 }, tensor.Dimensions.ToArray());
        float[] means = [.485f, .456f, .406f];
        float[] deviations = [.229f, .224f, .225f];
        for (var y = 0; y < 2; y++)
            for (var x = 0; x < 2; x++)
                for (var channel = 0; channel < 3; channel++)
                {
                    var pixel = image.At<Vec3b>(y, x)[detection ? 2 - channel : channel] / 255f;
                    var expected = detection ? (pixel - means[channel]) / deviations[channel] : (pixel - .5f) / .5f;
                    Assert.Equal(expected, tensor[0, channel, y, x]);
                }
    }

    [Fact]
    public void TensorConversionHonorsCancellationBeforeReadingPixels()
    {
        using var image = new Mat(2, 2, MatType.CV_8UC3, Scalar.White);
        using var cancellation = new CancellationTokenSource();
        cancellation.Cancel();
        Assert.Throws<OperationCanceledException>(() => OnnxOcrEngine.Tensor(image, 2, 2, true, cancellation.Token));
    }

    [Fact]
    public void LongIdentityLinesSplitOnlyAtAnObservedWordGap()
    {
        using var words = new Mat(80, 900, MatType.CV_8UC3, Scalar.White);
        Cv2.Rectangle(words, new Rect(30, 20, 350, 40), Scalar.Black, -1);
        Cv2.Rectangle(words, new Rect(470, 20, 350, 40), Scalar.Black, -1);
        Assert.True(OcrLineSegmentation.TryWordBoundary(words, out var split));
        Assert.InRange(split, 380, 469);
        using var continuous = new Mat(80, 900, MatType.CV_8UC3, Scalar.White);
        Cv2.Rectangle(continuous, new Rect(30, 20, 790, 40), Scalar.Black, -1);
        Assert.False(OcrLineSegmentation.TryWordBoundary(continuous, out _));
    }

    [Theory]
    [InlineData(OcrDocumentKind.MechanicalElectricity, "kWh")]
    [InlineData(OcrDocumentKind.DigitalElectricity, "kWh")]
    [InlineData(OcrDocumentKind.MechanicalWater, "m^3")]
    [InlineData(OcrDocumentKind.DigitalWater, "㎥")]
    public void AllMeterKindsRefineOnlyTheQuantityBesideItsOwnUnit(OcrDocumentKind kind, string unit)
    {
        var quantity = new OcrLine("00123X45", .9f) { Bounds = new(20, 50, 180, 40) };
        OcrLine[] lines = [quantity, new(unit, .95f) { Bounds = new(150, 20, 45, 20) }];
        Assert.True(OcrNumericRefinement.HasUnit(quantity, lines, kind));
        Assert.False(OcrNumericRefinement.HasUnit(new("1600 imp/kWh", .99f), [], kind));
        Assert.False(OcrNumericRefinement.HasUnit(new("123 m3/h", .99f), [], kind));
    }
    [Theory]
    [InlineData(-20)]
    [InlineData(-8)]
    [InlineData(0)]
    [InlineData(8)]
    [InlineData(20)]
    public void LongTiltedTextIsRectifiedAlongItsLongEdge(float angle)
    {
        var region = new RotatedRect(new(500, 300), new(800, 30), angle);
        var corners = OcrImageGeometry.Corners(region);
        Assert.InRange(corners[0].DistanceTo(corners[1]), 799, 801);
        Assert.InRange(corners[0].DistanceTo(corners[3]), 29, 31);
        var expanded = OcrImageGeometry.Expand(region);
        Assert.True(expanded.Size.Height > region.Size.Height * 2);
        Assert.Equal(region.Center, expanded.Center);
    }

    [Fact]
    public void TextAxisIgnoresSquareSymbols()
    {
        Assert.True(OcrImageGeometry.IsVertical([new(new(100, 100), new(30, 400), 0)]));
        Assert.False(OcrImageGeometry.IsVertical([new(new(100, 100), new(400, 30), 0)]));
        Assert.False(OcrImageGeometry.IsVertical([new(new(100, 100), new(30, 30), 0)]));
    }

    [Theory]
    [InlineData(-20)]
    [InlineData(-8)]
    [InlineData(0)]
    [InlineData(8)]
    [InlineData(20)]
    public void LayoutCoordinatesUndoTiltWithoutInflatingTextHeight(float degrees)
    {
        var radians = degrees * Math.PI / 180;
        RotatedRect Region(float x, float y) => new(
            new Point2f((float)(x * Math.Cos(radians) - y * Math.Sin(radians)),
                (float)(x * Math.Sin(radians) + y * Math.Cos(radians))), new Size2f(500, 25), degrees);
        var first = Region(500, 100); var second = Region(500, 150);
        var angle = OcrImageGeometry.PageAngle([first, second]);
        var a = OcrImageGeometry.LayoutBounds(first, angle);
        var b = OcrImageGeometry.LayoutBounds(second, angle);
        Assert.InRange(b.Y - a.Y, 49.9f, 50.1f);
        Assert.InRange(Math.Abs(b.X - a.X), 0, .1f);
        Assert.Equal(25, a.Height);
    }

    [Theory]
    [InlineData("03257H", "032514", "032514", false)]
    [InlineData("00123.45", "0012345", "00123.45", false)]
    [InlineData("0012345", "00123.45", "00123.45", false)]
    [InlineData("00123.45", "00124.45", "", true)]
    [InlineData("00123.45", "0123.45", "", true)]
    [InlineData("00123.45", "unreadable", "00123.45", false)]
    public void NumericRefinementNeverChoosesBetweenConflictingValidReadings(string original, string candidate, string expected, bool conflict)
    {
        var line = new OcrLine(original, .95f) { Bounds = new(20, 30, 100, 40) };
        var result = OcrNumericRefinement.Select(line, new(candidate, .99f), OcrDocumentKind.DigitalElectricity);
        Assert.Equal(expected, result.Line.Text);
        Assert.Equal(conflict, result.Conflicting);
        Assert.Equal(line.Bounds, result.Line.Bounds);
    }

    [Theory]
    [InlineData("003251.4 kWh", "0032514 kWh", "003251.4 kWh", false)]
    [InlineData("0032514", "0032514 kWh", "0032514 kWh", false)]
    [InlineData("0032514 kWh", "0032518 kWh", "", true)]
    [InlineData("00325.14 kWh", "003251.4 kWh", "", true)]
    [InlineData("0032514 kWh", "0032518 m3", "0032514 kWh", false)]
    [InlineData("0032514 m3", "0032514 kWh", "", true)]
    [InlineData("0032514 V", "0032514 kWh", "", true)]
    public void MeterRowSplittingCannotOverrideConflictingDigits(string original, string split, string expected, bool conflict)
    {
        var result = OcrNumericRefinement.SelectSplit(new(original, .91f), new(split, .99f), OcrDocumentKind.DigitalElectricity);
        Assert.Equal(expected, result.Line.Text);
        Assert.Equal(conflict, result.Conflicting);
        Assert.True(result.Line.Confidence <= .91f);
    }

    [Fact]
    public void UnitAndConflictArePreservedThroughRefinementAndParsing()
    {
        var result = OcrNumericRefinement.Select(new("03257H kWh", .95f), new("032514", .95f), OcrDocumentKind.DigitalElectricity);
        Assert.Equal("032514 kWh", result.Line.Text);
        var proposal = OcrFieldParser.Parse(new([new("123 kWh", .99f)], "synthetic", ["conflicting_reading"]), OcrDocumentKind.DigitalElectricity);
        Assert.Empty(proposal.ProposedFields);
        Assert.True(proposal.IsFallback);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void LcdNormalizationPreservesQuantityAndNormalizesPolarity(bool inverted)
    {
        using var image = new Mat(70, 350, MatType.CV_8UC3, Scalar.All(inverted ? 50 : 150));
        Cv2.PutText(image, "03251.4", new Point(10, 48), HersheyFonts.HersheySimplex, 1,
            Scalar.All(inverted ? 150 : 50), 2);
        using var binary = OcrNumericRefinement.Binarize(image);
        Assert.Equal(image.Size(), binary.Size());
        using var gray = new Mat();
        Cv2.CvtColor(binary, gray, ColorConversionCodes.BGR2GRAY);
        Assert.InRange((double)Cv2.CountNonZero(gray) / gray.Total(), .6, .99);
    }
}
