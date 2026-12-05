using BHome.Application.Ocr;
using BHome.Infrastructure.Ocr;
using System.Diagnostics;
using System.Security.Cryptography;
using System.Text.Json;
using OpenCvSharp;
using Xunit.Abstractions;

namespace BHome.IntegrationTests.Ocr;

public sealed class LabMechanicalWheelTests(ITestOutputHelper output)
{
    private static Mat Synthetic(bool rival = false, bool transition = false, string digits = "001234")
    {
        var image = new Mat(150, 410, MatType.CV_8UC3, new Scalar(30, 30, 30));
        for (var i = 0; i < digits.Length; i++)
        {
            Cv2.PutText(image, digits[i].ToString(), new Point(18 + i * 61, 62),
                HersheyFonts.HersheySimplex, 1.75, Scalar.White, 3, LineTypes.AntiAlias);
            Cv2.PutText(image, digits[i].ToString(), new Point(18 + i * 61, 125),
                HersheyFonts.HersheySimplex, rival ? 1.75 : .55, Scalar.White, rival ? 3 : 1, LineTypes.AntiAlias);
        }
        if (transition)
            Cv2.PutText(image, "5", new Point(18 + 5 * 61, 33), HersheyFonts.HersheySimplex,
                .8, Scalar.White, 2, LineTypes.AntiAlias);
        return image;
    }

    [Fact]
    public void GeometryFindsDominantAlignedRowAndRejectsComparableSecondRow()
    {
        using var image = Synthetic();
        using var gray = new Mat();
        Cv2.CvtColor(image, gray, ColorConversionCodes.BGR2GRAY);
        var row = LabMechanicalWheelReader.Locate(gray, out var ambiguous);
        Assert.False(ambiguous);
        Assert.NotNull(row);
        Assert.Equal(6, row.Cells.Length);
        Assert.True(row.Bounds.Bottom < 90);
        using var rival = Synthetic(rival: true);
        Cv2.CvtColor(rival, gray, ColorConversionCodes.BGR2GRAY);
        Assert.Null(LabMechanicalWheelReader.Locate(gray, out ambiguous));
        Assert.True(ambiguous);
    }

    [Fact]
    public void GeometryDoesNotInventAReadingOrDecimalWhenModelVariantsConflict()
    {
        using var image = Synthetic();
        var calls = 0;
        var result = LabMechanicalWheelReader.Read(image, _ => new OcrLine(++calls % 2 == 0 ? "001234" : "001235", .95f), default);
        Assert.Null(result.Reading);
        Assert.Contains("recognizer_conflict", result.Warnings);
        Assert.Contains(result.Observations, line => line.Text == "001234");
        Assert.Contains(result.Observations, line => line.Text == "001235");
    }

    [Theory]
    [InlineData("001234")]
    [InlineData("987650")]
    public void ConfirmedCellAgreementPreservesExactSixObservedDigits(string rowReading)
    {
        using var image = Synthetic(digits: rowReading);
        var calls = 0;
        var result = LabMechanicalWheelReader.Read(image, _ =>
        {
            var index = calls++;
            return new OcrLine(index < 5 ? rowReading : rowReading[(index - 5) / 5].ToString(), .93f);
        }, default);
        Assert.Equal(rowReading, result.Reading?.Text);
        Assert.Equal(.93f, result.Reading?.Confidence);
        Assert.Contains("lab_wheel_cells_agree", result.Warnings);
    }

    [Fact]
    public void IncompleteFiveWheelGeometryDoesNotInventSixthDigit()
    {
        using var image = Synthetic(digits: "01234");
        var result = LabMechanicalWheelReader.Read(image, _ => new OcrLine("01234", .99f), default);
        Assert.Null(result.Reading);
    }

    [Fact]
    public void BudgetExhaustionPreservesObservationsWithoutProducingPartialReading()
    {
        using var image = Synthetic();
        var calls = 0;
        var result = LabMechanicalWheelReader.Read(image, _ =>
        {
            calls++;
            return new OcrLine("001234", .99f);
        }, default, () => calls < 2);
        Assert.Null(result.Reading);
        Assert.Equal(2, result.Observations.Count);
        Assert.Contains("lab_wheel_budget_exhausted", result.Warnings);
    }

    [LocalMeterModelsFact]
    public async Task RealPinnedRecognizerComparesSyntheticAndPublicWheelCrops()
    {
        var root = Environment.GetEnvironmentVariable("BHOME_OCR_LOCAL_EVALUATION_ROOT")!;
        var options = new OcrOptions { ModelDirectory = Path.Combine(root, ".tools", "ocr-models") };
        using var engine = new OnnxOcrEngine(options, new ImagePreprocessor(options));
        using var synthetic = Synthetic();
        Assert.Equal("001234", (await Compare("synthetic-clear", synthetic, OcrDocumentKind.MechanicalElectricity)).Lines.Single().Text);
        using var rival = Synthetic(rival: true);
        var ambiguous = await Compare("synthetic-two-rows", rival, OcrDocumentKind.MechanicalElectricity);
        Assert.Empty(ambiguous.Lines);
        Assert.Contains("ambiguous_reading", ambiguous.Warnings);
        using var water = Synthetic();
        var unchangedWater = await engine.RecognizeMeterLabRegionAsync(water.ImEncode(".png"), OcrDocumentKind.MechanicalWater, new(0, 0, 1, 1), default);
        Assert.DoesNotContain(unchangedWater.Warnings, warning => warning.StartsWith("lab_wheel_", StringComparison.Ordinal));
        var publicDir = Path.Combine(root, ".tools", "ocr-typed-20261201");
        foreach (var (file, bounds) in new[]
        {
            ("commons_77534681.jpg", new Rect(432, 455, 467, 73)),
            ("commons_4508761.jpg", new Rect(378, 349, 400, 99))
        })
        {
            var path = Path.Combine(publicDir, "commons", file);
            if (!File.Exists(path)) continue;
            using var original = Cv2.ImRead(path);
            // Explicit pre-selected display crops, not inferred full-meter accuracy.
            using var crop = new Mat(original, bounds);
            var result = await Compare(file, crop, OcrDocumentKind.MechanicalElectricity);
            if (file == "commons_4508761.jpg") Assert.Empty(result.Lines);
            else if (result.Lines.Count > 0) Assert.Equal("011049", result.Lines.Single().Text);
        }
        var screenshotPath = Path.Combine(publicDir, "mechanical-lab-review", "screenshot-roi-240x78.jpg");
        if (File.Exists(screenshotPath))
        {
            using var screenshot = Cv2.ImRead(screenshotPath);
            var result = await Compare("derived-screenshot-ambiguous-last-wheel", screenshot, OcrDocumentKind.MechanicalElectricity);
            Assert.Empty(result.Lines);
        }

        // Optional, explicitly configured local diagnostic. Never train on,
        // mutate, or enumerate beyond the two requested confirmed samples.
        var confirmedRoot = Environment.GetEnvironmentVariable("BHOME_OCR_LAB_CONFIRMED_SAMPLE_ROOT");
        if (!string.IsNullOrWhiteSpace(confirmedRoot))
        {
            var sampleCount = 0;
            foreach (var directory in Directory.EnumerateDirectories(confirmedRoot).OrderBy(Directory.GetCreationTimeUtc).Take(5))
            {
                var metadataPath = Path.Combine(directory, "sample.json");
                var metadataBytes = await File.ReadAllBytesAsync(metadataPath);
                using var metadata = JsonDocument.Parse(metadataBytes);
                var sample = metadata.RootElement;
                if (sample.GetProperty("profile").GetString() != "mechanical-electricity") continue;
                var roi = sample.GetProperty("roi").Deserialize<MeterOcrRegion>(new JsonSerializerOptions(JsonSerializerDefaults.Web))!;
                var path = File.Exists(Path.Combine(directory, "image.jpg")) ? Path.Combine(directory, "image.jpg") : Path.Combine(directory, "image.png");
                var bytes = await File.ReadAllBytesAsync(path);
                Assert.Equal(sample.GetProperty("id").GetString(), Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant());
                var clock = Stopwatch.StartNew();
                using var prepared = new ImagePreprocessor(options).PrepareFramedMeter(bytes, OcrDocumentKind.MechanicalElectricity, roi);
                var before = engine.InspectMeterCrop(prepared.Image, false, default);
                var baselineMs = clock.ElapsedMilliseconds;
                clock.Restart();
                var after = await engine.RecognizeMeterLabRegionAsync(bytes, OcrDocumentKind.MechanicalElectricity, roi, default);
                output.WriteLine($"confirmed sample {++sampleCount}: label={sample.GetProperty("reading").GetString()} baseline=[{Describe(before.Lines)}] ({baselineMs}ms) lab=[{Describe(after.Lines)}] ({clock.ElapsedMilliseconds}ms) observed=[{Describe(after.LabObservedLines ?? [])}] warnings={string.Join(',', after.Warnings)}");
                Assert.Equal(metadataBytes, await File.ReadAllBytesAsync(metadataPath));
                Assert.Equal(bytes, await File.ReadAllBytesAsync(path));
            }
            output.WriteLine($"Read-only confirmed mechanical electricity samples checked: {sampleCount}");
        }

        async Task<OcrText> Compare(string label, Mat crop, OcrDocumentKind kind)
        {
            var clock = Stopwatch.StartNew();
            var baseline = engine.InspectMeterCrop(crop, false, default);
            var baselineMs = clock.ElapsedMilliseconds;
            clock.Restart();
            var actual = await engine.RecognizeMeterLabRegionAsync(crop.ImEncode(".png"), kind, new(0, 0, 1, 1), default);
            output.WriteLine($"{label}: baseline=[{Describe(baseline.Lines)}] ({baselineMs}ms) lab=[{Describe(actual.Lines)}] ({clock.ElapsedMilliseconds}ms) observed=[{Describe(actual.LabObservedLines ?? [])}] warnings={string.Join(',', actual.Warnings)}");
            Assert.NotNull(actual.LabObservedLines);
            Assert.Contains("lab_region_only", actual.Warnings);
            Assert.True(actual.Lines.Count <= 1);
            return actual;
        }
    }

    [LocalMeterModelsFact]
    public async Task ExistingVerifiedWaterDigitModelKeepsItsPositiveControlInLab()
    {
        var root = Environment.GetEnvironmentVariable("BHOME_OCR_LOCAL_EVALUATION_ROOT")!;
        var options = new OcrOptions
        {
            ModelDirectory = Path.Combine(root, ".tools", "ocr-models"),
            MeterDetector = new() { Enabled = true, WaterDigitsEnabled = true, ModelDirectory = Path.Combine(root, ".tools", "meter-detection-models") }
        };
        using var detector = new YoloMeterSceneDetector(options);
        using var digits = new YoloWaterDigitRecognizer(options);
        using var engine = new OnnxOcrEngine(options, new ImagePreprocessor(options), detector, waterDigits: digits);
        var bytes = await File.ReadAllBytesAsync(Path.Combine(root, ".tools", "ocr-typed-20261201", "worker2", "positive-control",
            "wm_clean_000058-mobile1600.jpg"));
        // Offline fixture selection only. Lab inference receives the rectified crop
        // as its fixed ROI and does not run whole-image detection itself.
        using var prepared = new ImagePreprocessor(options).Prepare(bytes, OcrDocumentKind.MechanicalWater);
        var scene = MeterSceneSelection.Select(detector.Detect(prepared.Image, default), prepared.Image.Size(),
            OcrDocumentKind.MechanicalWater, options.MeterDetectionMinConfidence);
        Assert.True(scene.CanRecognize);
        Assert.NotNull(scene.OrientedCrop);
        using var crop = OnnxOcrEngine.Crop(prepared.Image, scene.OrientedCrop.Value);
        var baseline = MeterRecognitionFusion.Combine(engine.InspectMeterCrop(crop, false, default), digits.Recognize(crop, default));
        var actual = await engine.RecognizeMeterLabRegionAsync(crop.ImEncode(".png"), OcrDocumentKind.MechanicalWater, new(0, 0, 1, 1), default);
        output.WriteLine($"water positive control: baseline=[{Describe(baseline.Lines)}] lab=[{Describe(actual.Lines)}] observed=[{Describe(actual.LabObservedLines ?? [])}]");
        Assert.Equal("00431469", baseline.Lines.Single().Text);
        Assert.Equal(baseline.Lines.Single().Text, actual.Lines.Single().Text);
        Assert.Contains("recognizers_agree", actual.Warnings);
    }

    private static string Describe(IReadOnlyList<OcrLine> lines) =>
        string.Join(" | ", lines.Select(line => $"{line.Text}:{line.Confidence:F3}"));
}
