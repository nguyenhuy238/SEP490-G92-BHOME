using System.Buffers.Binary;
using BHome.Application.Ocr;
using BHome.Infrastructure.Ocr;
using Microsoft.Extensions.Logging.Abstractions;
using OpenCvSharp;

namespace BHome.IntegrationTests.Ocr;

public sealed class LocalOcrTests
{
    [Theory]
    [InlineData(100, 60, 60, 30, 0, true)]
    [InlineData(100, 60, 60, 30, 30, true)]
    [InlineData(80, 50, 60, 40, 0, true)]
    [InlineData(80, 50, 60, 40, 45, false)]
    [InlineData(148, 60, 10, 10, 0, false)]
    [InlineData(100, 30, 60, 30, 0, false)]
    [InlineData(180, 60, 20, 10, 0, false)]
    public void SelectedFrameMustContainEveryOrientedCorner(float x, float y, float width, float height, float angle, bool expected)
    {
        var frame = new MeterOcrRegion(.25, .25, .5, .5);
        var pose = new RotatedRect(new Point2f(x, y), new Size2f(width, height), angle);
        Assert.Equal(expected, OnnxOcrEngine.FrameContains(frame, pose, new Size(200, 120)));
    }

    [Fact]
    public void FramedMeterCropsExactOriginalPixelsBeforeProfileRotation()
    {
        var options = new OcrOptions();
        const OcrDocumentKind kind = OcrDocumentKind.DigitalElectricity;
        using var source = new Mat(101, 161, MatType.CV_8UC3);
        for (var y = 0; y < source.Height; y++)
            for (var x = 0; x < source.Width; x++)
                source.Set(y, x, new Vec3b((byte)x, (byte)y, (byte)(x + y)));
        var original = source.ImEncode(".png");
        var region = new MeterOcrRegion(.25, .125, .5, .375);
        var processor = new ImagePreprocessor(options);
        using var expected = new Mat(source, new Rect(40, 12, 81, 39));
        using var prepared = processor.PrepareFramedMeter(original, kind, region);
        // Fractional pixel edges must enclose the whole selected region.
        Assert.Equal(expected.Size(), prepared.Image.Size());
        Assert.Equal(0d, Cv2.Norm(expected, prepared.Image, NormTypes.INF));
        options.Profiles[kind].ClockwiseQuarterTurns = 1;
        using var rotated = processor.PrepareFramedMeter(original, kind, region);
        using var expectedRotated = new Mat();
        Cv2.Rotate(expected, expectedRotated, RotateFlags.Rotate90Clockwise);
        Assert.Equal(expectedRotated.Size(), rotated.Image.Size());
        Assert.Equal(0d, Cv2.Norm(expectedRotated, rotated.Image, NormTypes.INF));
        using var decoded = Cv2.ImDecode(original, ImreadModes.Color);
        Assert.Equal(0d, Cv2.Norm(source, decoded, NormTypes.INF));
    }

    [LocalMeterModelsFact]
    public async Task MeterLabRealModelsIgnoreEverythingOutsideSelectedRegion()
    {
        var root = Environment.GetEnvironmentVariable("BHOME_OCR_LOCAL_EVALUATION_ROOT")!;
        var options = new OcrOptions { ModelDirectory = Path.Combine(root, ".tools/ocr-models") };
        options.MeterDetector.Enabled = true;
        options.VisualClassifier.Enabled = true;
        var processor = new LabOnlyPreprocessor(options);
        var scene = new ForbiddenSceneInference();
        using var engine = new OnnxOcrEngine(options, processor, scene, scene);
        var frame = new MeterOcrRegion(.25, .25, .5, .5);
        using var first = new Mat(200, 640, MatType.CV_8UC3, Scalar.White);
        using var second = new Mat(200, 640, MatType.CV_8UC3, Scalar.Black);
        using var reading = new Mat(100, 320, MatType.CV_8UC3, Scalar.White);
        Cv2.PutText(reading, "00123.45", new Point(10, 65), HersheyFonts.HersheySimplex, 1.6, Scalar.Black, 3);
        using (var selected = new Mat(first, new Rect(160, 50, 320, 100))) reading.CopyTo(selected);
        using (var selected = new Mat(second, new Rect(160, 50, 320, 100))) reading.CopyTo(selected);
        Cv2.PutText(second, "999999", new Point(10, 35), HersheyFonts.HersheySimplex, 1, Scalar.White, 2);
        var one = await engine.RecognizeMeterLabRegionAsync(first.ImEncode(".png"), OcrDocumentKind.DigitalElectricity, frame, default);
        var two = await engine.RecognizeMeterLabRegionAsync(second.ImEncode(".png"), OcrDocumentKind.DigitalElectricity, frame, default);
        Assert.Equal(2, processor.Calls);
        Assert.NotEmpty(one.Lines);
        Assert.Equal(one.Lines.Select(line => line.Text), two.Lines.Select(line => line.Text));
        Assert.Equal(one.Warnings, two.Warnings);
        Assert.Contains("lab_region_only", one.Warnings);
        Assert.DoesNotContain("framed_region_detector_agree", one.Warnings);
    }

    private sealed class LabOnlyPreprocessor(OcrOptions options) : IImagePreprocessor
    {
        public int Calls { get; private set; }
        public PreparedImage Prepare(ReadOnlyMemory<byte> bytes, OcrDocumentKind kind) => throw new InvalidOperationException("Lab must not preprocess the full image.");
        public PreparedImage PrepareFramedMeter(ReadOnlyMemory<byte> bytes, OcrDocumentKind kind, MeterOcrRegion region)
        {
            Calls++;
            return new ImagePreprocessor(options).PrepareFramedMeter(bytes, kind, region);
        }
    }

    private sealed class ForbiddenSceneInference : IMeterSceneDetector, IImageCategoryClassifier
    {
        public MeterScene Detect(Mat image, CancellationToken token) => throw new InvalidOperationException("Lab must not run scene detection.");
        public OcrCategoryDecision? Classify(Mat image, CancellationToken token) => throw new InvalidOperationException("Lab must not classify the full meter.");
    }

    [Theory]
    [InlineData(-.01, 0, .5, .5)]
    [InlineData(0, -.01, .5, .5)]
    [InlineData(0, 0, .049, .5)]
    [InlineData(0, 0, .5, .049)]
    [InlineData(.6, 0, .5, .5)]
    [InlineData(0, .6, .5, .5)]
    [InlineData(double.NaN, 0, .5, .5)]
    [InlineData(0, 0, double.PositiveInfinity, .5)]
    public void InvalidNormalizedMeterRegionsAreRejected(double x, double y, double width, double height)
        => Assert.Equal("invalid_meter_roi", Assert.Throws<OcrInputException>(() => new MeterOcrRegion(x, y, width, height)).Code);

    [Theory]
    [InlineData(.25, .125)]
    [InlineData(.5, .0625)]
    public void FramedMeterRejectsRegionsTooSmallInDecodedPixels(double width, double height)
    {
        using var source = new Mat(100, 100, MatType.CV_8UC3, Scalar.White);
        var processor = new ImagePreprocessor(new OcrOptions());
        var exception = Assert.Throws<OcrInputException>(() => processor.PrepareFramedMeter(
            source.ImEncode(".png"), OcrDocumentKind.DigitalWater, new MeterOcrRegion(0, 0, width, height)));
        Assert.Equal("meter_roi_too_small", exception.Code);
    }

    [Fact]
    public async Task ModelFailureReturnsManualFallbackWithoutVerifiedFields()
    {
        var engine = new DelegateEngine((_, _, _) => throw new InvalidDataException("PRIVATE_TEST_MODEL_DETAIL"));
        using var service = Service(engine);
        using var input = new MemoryStream(PngHeader(100, 100));
        var result = await service.ExtractAsync(input, OcrDocumentKind.IdentityFront, default);
        Assert.True(result.IsFallback);
        Assert.True(result.ManualEntryAvailable);
        Assert.True(result.RequiresConfirmation);
        Assert.Empty(result.ProposedFields);
        Assert.Equal(new[] { "ocr_unavailable" }, result.Warnings);
        Assert.DoesNotContain("PRIVATE_TEST_MODEL_DETAIL", System.Text.Json.JsonSerializer.Serialize(result));
    }

    [Fact]
    public async Task BadHeadersAndDecompressionBombsAreRejectedBeforeInference()
    {
        var engine = new DelegateEngine((_, _, _) => throw new InvalidOperationException("Must not infer"));
        using var service = Service(engine);
        foreach (var bytes in new[] { Array.Empty<byte>(), "not an image"u8.ToArray(), PngHeader(50000, 50000), new byte[5 * 1024 * 1024 + 1] })
        {
            using var input = new MemoryStream(bytes);
            await Assert.ThrowsAsync<OcrInputException>(() => service.ExtractAsync(input, OcrDocumentKind.IdentityFront, default));
        }
    }

    [Fact]
    public async Task ImageBufferIsClearedAfterInferenceAndStreamRemainsCallerOwned()
    {
        ReadOnlyMemory<byte> captured = default;
        var engine = new DelegateEngine((bytes, _, _) =>
        {
            captured = bytes;
            return Task.FromResult(new OcrText([new("123.45", .99f)], "synthetic", []));
        });
        using var service = Service(engine);
        using var input = new MemoryStream(PngHeader(100, 100));
        var proposal = await service.ExtractAsync(input, OcrDocumentKind.DigitalWater, default);
        Assert.Equal("123.45", proposal.ProposedFields["reading"]);
        Assert.True(input.CanRead);
        Assert.All(captured.ToArray(), b => Assert.Equal(0, b));
    }

    [Fact]
    public async Task ConcurrencyAndTimeoutReturnManualFallbackWithoutLeakingSlots()
    {
        var entered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var engine = new DelegateEngine(async (_, _, token) =>
        { entered.TrySetResult(); await Task.Delay(Timeout.Infinite, token); throw new InvalidOperationException(); });
        using var service = Service(engine, 150);
        using var input = new MemoryStream(PngHeader(100, 100));
        var first = service.ExtractAsync(input, OcrDocumentKind.IdentityFront, default);
        await entered.Task;
        using var secondInput = new MemoryStream(PngHeader(100, 100));
        Assert.Contains("ocr_busy", (await service.ExtractAsync(secondInput, OcrDocumentKind.IdentityBack, default)).Warnings);
        Assert.Contains("ocr_timeout", (await first).Warnings);
        using var thirdInput = new MemoryStream(PngHeader(100, 100));
        Assert.Contains("ocr_timeout", (await service.ExtractAsync(thirdInput, OcrDocumentKind.IdentityFront, default)).Warnings);
    }

    [Fact]
    public async Task ExtendedIdentityBudgetDoesNotExtendMeterDeadline()
    {
        var options = new OcrOptions { Enabled = true, TimeoutMilliseconds = 100, IdentityTimeoutMilliseconds = 3000 };
        var engine = new DelegateEngine(async (_, _, token) =>
        {
            await Task.Delay(300, token);
            return new OcrText([new("Số: 000000000000", .99f)], "synthetic", ["ocr_partial"]);
        });
        using var service = new LocalOcrService(options, new Lazy<IOcrEngine>(() => engine), NullLogger<LocalOcrService>.Instance);
        using var identity = new MemoryStream(PngHeader(100, 100));
        var proposal = await service.ExtractAsync(identity, OcrDocumentKind.IdentityFront, default);
        Assert.Equal("000000000000", proposal.ProposedFields["citizenIdentityNumber"]);
        Assert.Contains("ocr_partial", proposal.Warnings);
        Assert.True(proposal.RequiresConfirmation);
        using var meter = new MemoryStream(PngHeader(100, 100));
        Assert.Contains("ocr_timeout", (await service.ExtractAsync(meter, OcrDocumentKind.DigitalWater, default)).Warnings);
    }

    [Theory]
    [InlineData(0, true)]
    [InlineData(8999, false)]
    [InlineData(18000, true)]
    [InlineData(20000, true)]
    [InlineData(20001, false)]
    public void IdentityDeadlineIsBoundedAndOrdinaryDeadlineIsUnchanged(int identityTimeout, bool valid)
    {
        var options = new OcrOptions { IdentityTimeoutMilliseconds = identityTimeout };
        Assert.Equal(valid, options.IsValid());
        Assert.Equal(identityTimeout == 0 ? 9000 : identityTimeout, options.TimeoutFor(OcrDocumentKind.IdentityBack));
        Assert.Equal(9000, options.TimeoutFor(OcrDocumentKind.DigitalWater));
        Assert.Equal(9000, options.TimeoutFor(null));
    }

    [Fact]
    public async Task RequestCancellationPropagatesRatherThanClaimingSuccess()
    {
        var engine = new DelegateEngine(async (_, _, token) =>
        { await Task.Delay(Timeout.Infinite, token); throw new InvalidOperationException(); });
        using var service = Service(engine);
        using var input = new MemoryStream(PngHeader(100, 100));
        using var cancellation = new CancellationTokenSource(50);
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => service.ExtractAsync(input, OcrDocumentKind.IdentityFront, cancellation.Token));
    }

    [Fact]
    public void OpenCvDecodesChecksQualityRotatesAndRejectsCorruption()
    {
        var settings = new OcrOptions();
        settings.Profiles[OcrDocumentKind.IdentityFront].ClockwiseQuarterTurns = 1;
        using var image = new Mat(100, 200, MatType.CV_8UC3, Scalar.White);
        var bytes = image.ImEncode(".png");
        var preprocessor = new ImagePreprocessor(settings);
        using var processed = preprocessor.Prepare(bytes, OcrDocumentKind.IdentityFront);
        Assert.Equal(100, processed.Image.Width); Assert.Equal(200, processed.Image.Height);
        Assert.Contains("blur_or_low_detail", processed.Warnings);
        Assert.Contains("possible_glare", processed.Warnings);
        Assert.Throws<OcrInputException>(() => preprocessor.Prepare(PngHeader(100, 100), OcrDocumentKind.IdentityFront));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void DisplaySplitSeparatesUnitWithoutCuttingObservedDecimal(bool inverted)
    {
        var background = inverted ? Scalar.Black : Scalar.White;
        var foreground = inverted ? Scalar.White : Scalar.Black;
        using var image = new Mat(70, 430, MatType.CV_8UC3, background);
        Cv2.PutText(image, "00123.45", new Point(10, 48), HersheyFonts.HersheySimplex, 1, foreground, 2);
        Cv2.PutText(image, "kWh", new Point(250, 48), HersheyFonts.HersheySimplex, 1, foreground, 2);
        Assert.True(MeterDisplaySplitter.TrySplit(image, out var split));
        Assert.InRange(split, 185, 248);
        using var number = new Mat(image, new Rect(0, 0, split, image.Height));
        using var prepared = MeterDisplaySplitter.PrepareSegment(number);
        Assert.True(prepared.Width < number.Width);
        Assert.True(prepared.Height < number.Height);
        Assert.True(prepared.Width > 145); // keep all digits and the printed decimal separator
    }

    [Fact]
    public void BlankDisplayDoesNotInventAUnitBoundary()
    {
        using var blank = new Mat(70, 300, MatType.CV_8UC3, Scalar.White);
        Assert.False(MeterDisplaySplitter.TrySplit(blank, out _));
        using var prepared = MeterDisplaySplitter.PrepareSegment(blank);
        Assert.Equal(blank.Size(), prepared.Size());
    }

    private static LocalOcrService Service(IOcrEngine engine, int timeout = 1000) => new(
        new OcrOptions { Enabled = true, TimeoutMilliseconds = timeout }, new Lazy<IOcrEngine>(() => engine), NullLogger<LocalOcrService>.Instance);

    private static byte[] PngHeader(int width, int height)
    {
        var bytes = new byte[24];
        new byte[] { 137, 80, 78, 71, 13, 10, 26, 10 }.CopyTo(bytes, 0);
        "IHDR"u8.CopyTo(bytes.AsSpan(12));
        BinaryPrimitives.WriteInt32BigEndian(bytes.AsSpan(16), width);
        BinaryPrimitives.WriteInt32BigEndian(bytes.AsSpan(20), height);
        return bytes;
    }

    private sealed class DelegateEngine(Func<ReadOnlyMemory<byte>, OcrDocumentKind, CancellationToken, Task<OcrText>> run) : IOcrEngine
    {
        public Task<OcrText> RecognizeAsync(ReadOnlyMemory<byte> image, OcrDocumentKind kind, CancellationToken token) => run(image, kind, token);
    }
}
