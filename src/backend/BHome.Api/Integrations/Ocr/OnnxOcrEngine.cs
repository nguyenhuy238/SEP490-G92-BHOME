using System.Security.Cryptography;
using System.Runtime.InteropServices;
using System.Diagnostics;
using System.Text;
using BHome.Application.Ocr;
using Microsoft.ML.OnnxRuntime;
using SessionOptions = Microsoft.ML.OnnxRuntime.SessionOptions;
using Microsoft.ML.OnnxRuntime.Tensors;
using OpenCvSharp;

namespace BHome.Infrastructure.Ocr;

// One detector + recognizer per process. No network, file writes or image logging.
public sealed class OnnxOcrEngine : IOcrEngine, IOcrAnalysisEngine, IExperimentalMeterAnalysisEngine, IDisposable
{
    public const string Version = "ocrdoc-ppocrv6-vi-run6-9b534643-yolo2-cache1-category2-identity-staging11";
    private readonly OcrOptions options;
    private readonly IImagePreprocessor preprocessor;
    private readonly InferenceSession detector;
    private readonly InferenceSession recognizer;
    private readonly string[] dictionary;
    private readonly IMeterSceneDetector? meterDetector;
    private readonly IImageCategoryClassifier? categoryClassifier;
    private readonly YoloWaterDigitRecognizer? waterDigits;
    private readonly ExperimentalMeterRecognizer? experimentalMeter;

    public OnnxOcrEngine(OcrOptions options, IImagePreprocessor preprocessor, IMeterSceneDetector? meterDetector = null,
        IImageCategoryClassifier? categoryClassifier = null, YoloWaterDigitRecognizer? waterDigits = null,
        ExperimentalMeterRecognizer? experimentalMeter = null)
    {
        this.options = options;
        this.preprocessor = preprocessor;
        this.meterDetector = meterDetector;
        this.categoryClassifier = categoryClassifier;
        this.waterDigits = waterDigits;
        this.experimentalMeter = experimentalMeter;
        VerifyFile("detection.onnx", "eb13b44b25bb36f89528b68720af8a61d9cf381176107f465db1757b65d086e1");
        VerifyFile("recognition.onnx", "767305d37d06728fe9578ff8132595ce23f66139df5e2937fd4131bd1dc34f12");
        VerifyFile("charset.txt", "5d801bf60472c4c1b184b6b6843aa2c754d8daf1429247e07658ee0bd79ab448");
        dictionary = ["", .. File.ReadAllLines(Path.Combine(options.ModelDirectory, "charset.txt"), Encoding.UTF8), " "];
        using var sessionOptions = new SessionOptions
        {
            IntraOpNumThreads = Math.Min(options.InferenceThreads, Environment.ProcessorCount),
            InterOpNumThreads = 1,
            GraphOptimizationLevel = GraphOptimizationLevel.ORT_ENABLE_ALL,
            LogSeverityLevel = OrtLoggingLevel.ORT_LOGGING_LEVEL_FATAL
        };
        // Detector and recognizer run sequentially. Idle session workers must not
        // consume the CPU budget needed by the active model in a shared container.
        sessionOptions.AddSessionConfigEntry("session.intra_op.allow_spinning", "0");
        sessionOptions.AddSessionConfigEntry("session.inter_op.allow_spinning", "0");
        detector = new InferenceSession(Path.Combine(options.ModelDirectory, "detection.onnx"), sessionOptions);
        try
        {
            recognizer = new InferenceSession(Path.Combine(options.ModelDirectory, "recognition.onnx"), sessionOptions);
            if (detector.InputMetadata.Count != 1 || recognizer.InputMetadata.Count != 1 ||
                detector.InputMetadata.First().Value.Dimensions.Length != 4 || recognizer.InputMetadata.First().Value.Dimensions.Length != 4)
                throw new InvalidDataException("Unsupported OCR model contract.");
        }
        catch { detector.Dispose(); recognizer?.Dispose(); throw; }
    }

    private void VerifyFile(string name, string expected)
    {
        using var stream = File.OpenRead(Path.Combine(options.ModelDirectory, name));
        if (!Convert.ToHexString(SHA256.HashData(stream)).Equals(expected, StringComparison.OrdinalIgnoreCase))
            throw new InvalidDataException("OCR model checksum mismatch.");
    }

    public Task<OcrText> RecognizeAsync(ReadOnlyMemory<byte> image, OcrDocumentKind kind, CancellationToken cancellationToken)
        => Task.Run(() => Recognize(image, kind, cancellationToken), cancellationToken);

    public Task<OcrText> RecognizeFramedMeterAsync(ReadOnlyMemory<byte> image, OcrDocumentKind kind, MeterOcrRegion region, CancellationToken cancellationToken)
        => Task.Run(() => Recognize(image, kind, cancellationToken, region), cancellationToken);

    public Task<OcrText> RecognizeMeterLabRegionAsync(ReadOnlyMemory<byte> image, OcrDocumentKind kind, MeterOcrRegion region, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(region);
        if (kind is not (OcrDocumentKind.MechanicalElectricity or OcrDocumentKind.DigitalElectricity or
            OcrDocumentKind.MechanicalWater or OcrDocumentKind.DigitalWater)) throw new OcrInputException("unsupported_profile");
        return Task.Run(() => Recognize(image, kind, cancellationToken, region, labRegionOnly: true), cancellationToken);
    }

    public Task<OcrImageAnalysis> AnalyzeAsync(ReadOnlyMemory<byte> image, CancellationToken token) =>
        Task.Run(() => Analyze(image, token), token);

    private OcrImageAnalysis Analyze(ReadOnlyMemory<byte> image, CancellationToken token)
    {
        token.ThrowIfCancellationRequested();
        using var prepared = preprocessor.PrepareUnclassified(image);
        using var run = new RunOptions { LogSeverityLevel = OrtLoggingLevel.ORT_LOGGING_LEVEL_FATAL };
        using var registration = token.Register(() => run.Terminate = true);
        using var localized = new Mat();
        using var upright = new Mat();
        using var reversed = new Mat();
        var clock = Stopwatch.StartNew();
        try
        {
            var source = prepared.Image;
            var visual = categoryClassifier?.Classify(source, token);
            OcrDocumentKind? kind = null;
            float? readingDetection = null;
            var warnings = prepared.Warnings.ToList();
            // An optional model outage must not suppress working CCCD/text OCR.
            if (visual?.Status == "unavailable")
            {
                warnings.AddRange(visual.Warnings ?? []);
                visual = null;
            }
            if (visual is not null && visual.Status != "unknown")
            {
                if (visual.Status != "classified" || visual.Candidates is { Count: > 1 } ||
                    (visual.Warnings ?? []).Any(w => w is "multiple_meters" or "ambiguous_reading" or "multiple_reading_regions") ||
                    visual.Kind is null || !Enum.IsDefined(visual.Kind.Value) ||
                    visual.Confidence is not { } confidence || !float.IsFinite(confidence) ||
                    confidence < options.AutomaticClassificationMinConfidence || confidence > 1)
                    return new(new([], Version, warnings), visual);
                kind = visual.Kind;
                if (kind is not (OcrDocumentKind.IdentityFront or OcrDocumentKind.IdentityBack))
                {
                    var scene = meterDetector is not null && meterDetector.Supports(kind.Value) ? meterDetector.Detect(source, token) : null;
                    var selection = MeterSceneSelection.Select(scene, source.Size(),
                        kind.Value, options.MeterDetectionMinConfidence);
                    warnings.AddRange(selection.Warnings);
                    if (!selection.CanRecognize)
                        return new(new([], Version, warnings), visual with { Status = "ambiguous", Kind = null });
                    if (selection.Crop is { } rect)
                    {
                        if (selection.OrientedCrop is { } oriented) { using var crop = Crop(source, oriented); crop.CopyTo(localized); }
                        else { using var roi = new Mat(source, rect); roi.CopyTo(localized); }
                        source = localized;
                        if (!selection.Warnings.Contains("reading_region_unverified"))
                            readingDetection = scene!.Meters.SelectMany(m => m.ReadingRegions ?? []).Concat(scene.StandaloneReadingRegions).Single().Confidence;
                    }
                }
            }
            var regions = Detect(source, run, token);
            if (OcrImageGeometry.IsVertical(regions))
            {
                Cv2.Rotate(source, upright, RotateFlags.Rotate90Counterclockwise);
                source = upright; regions = Detect(source, run, token);
                warnings.Add("orientation_corrected");
            }
            var recognizedLines = new Dictionary<RotatedRect, OcrLine>();
            // Match the typed water reader: PP is independent evidence for the
            // same verified display crop, then stage2/fusion retains every veto.
            var useWaterDigits = kind == OcrDocumentKind.MechanicalWater && readingDetection is not null &&
                options.MeterDetector.WaterDigitsEnabled && waterDigits is not null;
            var text = ReadPage(source, regions, useWaterDigits ? null : kind, run, token, recognizedLines);
            // Only unresolved neutral text gets an opposite-direction attempt. We
            // never run all six OCR pipelines or let a flip erase ambiguous evidence.
            if ((visual is null || visual.Status == "unknown") && OcrCategoryRules.Evaluate(text).Status == "unknown" &&
                regions.Count > 0 && !text.Warnings.Contains("text_region_limit") &&
                clock.ElapsedMilliseconds < options.TimeoutMilliseconds / 2)
            {
                Cv2.Rotate(source, reversed, RotateFlags.Rotate180);
                var alternativeRegions = Detect(reversed, run, token);
                // A different image/orientation must have a separate recognition cache.
                var alternativeLines = new Dictionary<RotatedRect, OcrLine>();
                var alternative = ReadPage(reversed, alternativeRegions, null, run, token, alternativeLines);
                if (OcrCategoryRules.Evaluate(alternative).Status != "unknown")
                {
                    text = alternative;
                    source = reversed;
                    regions = alternativeRegions;
                    recognizedLines = alternativeLines;
                    warnings.Add("orientation_corrected");
                }
            }
            token.ThrowIfCancellationRequested();
            var fullText = text with { Warnings = [.. warnings, .. text.Warnings] };
            if (useWaterDigits)
                fullText = MeterRecognitionFusion.Combine(fullText, waterDigits!.Recognize(source, token));
            var categoryEvidence = OcrCategoryRules.Evaluate(fullText);
            // A meter-only model has no identity classes. Strong identity text
            // keeps the established route when the model found no meter.
            if (visual?.Status == "unknown" && categoryEvidence.Kind is OcrDocumentKind.IdentityFront or OcrDocumentKind.IdentityBack)
                return new(fullText);
            // A water-domain model must not be applied to an explicitly identified
            // electricity or digital-water device. Its typed PP path remains available.
            if (visual is null && categoryEvidence.Kind is OcrDocumentKind.DigitalElectricity or OcrDocumentKind.MechanicalElectricity or OcrDocumentKind.DigitalWater)
            {
                // Reuse the already detected boxes with the now-supported meter
                // profile (numeric/unit refinement), rather than running six OCR
                // profiles or feeding an electricity image to a water model.
                var profiled = ReadPage(source, regions, categoryEvidence.Kind, run, token, recognizedLines);
                return new(profiled with { Warnings = [.. fullText.Warnings, .. profiled.Warnings] });
            }
            if (visual is null && meterDetector is not null)
            {
                var scene = meterDetector.Detect(prepared.Image, token);
                if (!scene.IsAvailable && scene.Warnings.Count > 0)
                    fullText = fullText with { Warnings = [.. fullText.Warnings, .. scene.Warnings] };
                if (scene.IsAvailable && (scene.Meters.Count > 0 || scene.StandaloneReadingRegions.Count > 0))
                {
                    var rules = OcrCategoryRules.Evaluate(fullText);
                    if (rules.Kind is OcrDocumentKind.IdentityFront or OcrDocumentKind.IdentityBack ||
                        (rules.Candidates ?? []).Any(k => k is OcrDocumentKind.IdentityFront or OcrDocumentKind.IdentityBack))
                        return new(fullText, new("ambiguous", null, "yolo_reading_region", Warnings: ["classification_conflict"]));
                    var selection = MeterSceneSelection.Select(scene, prepared.Image.Size(), null, options.MeterDetectionMinConfidence);
                    if (!selection.CanRecognize || selection.Crop is null)
                        return new(fullText, new("ambiguous", null, "yolo_reading_region", Warnings: selection.Warnings));
                    using var roi = new Mat(prepared.Image, selection.Crop.Value);
                    using var reading = selection.OrientedCrop is { } oriented ? Crop(prepared.Image, oriented) : roi.Clone();
                    try
                    {
                        var croppedText = ReadPage(reading, Detect(reading, run, token), null, run, token);
                        if (croppedText.Lines.Count == 0)
                            croppedText = new([ReadLine(reading, run, wideLine: true)], Version, []);
                        var knownWater = rules.Kind == OcrDocumentKind.MechanicalWater ||
                            rules.Candidates is { Count: > 0 } choices && choices.All(k => k is OcrDocumentKind.MechanicalWater or OcrDocumentKind.DigitalWater);
                        if (knownWater && options.MeterDetector.WaterDigitsEnabled && waterDigits is not null)
                            croppedText = MeterRecognitionFusion.Combine(croppedText, waterDigits.Recognize(reading, token));
                        else if (options.MeterDetector.WaterDigitsEnabled)
                            croppedText = new([], Version, [.. croppedText.Warnings, "recognizer_profile_required"]);
                        croppedText = croppedText with { Warnings = [.. selection.Warnings, .. croppedText.Warnings] };
                        var score = scene.Meters.SelectMany(m => m.ReadingRegions ?? []).Concat(scene.StandaloneReadingRegions).Single().Confidence;
                        return new(fullText, MeterRegion: ReviewRegion(reading, croppedText, score));
                    }
                    finally { reading.SetTo(Scalar.All(0)); }
                }
            }
            return new(fullText, visual, readingDetection is { } detection ? ReviewRegion(source, fullText, detection) : null);
        }
        catch (OnnxRuntimeException) when (token.IsCancellationRequested) { throw new OperationCanceledException(token); }
        finally
        {
            // Automatic input may be a CCCD even when classified as unknown/meter.
            foreach (var temporary in new[] { localized, upright, reversed })
                if (!temporary.Empty()) temporary.SetTo(Scalar.All(0));
        }
    }

    private static LocalizedMeterText ReviewRegion(Mat reading, OcrText text, float confidence)
    {
        using var preview = new Mat();
        var ratio = Math.Min(1d, 480d / reading.Width);
        Cv2.Resize(reading, preview, new Size(Math.Max(1, (int)(reading.Width * ratio)), Math.Max(1, (int)(reading.Height * ratio))));
        var encoded = preview.ImEncode(".jpg");
        try { return new(text, confidence, "data:image/jpeg;base64," + Convert.ToBase64String(encoded)); }
        finally { CryptographicOperations.ZeroMemory(encoded); preview.SetTo(Scalar.All(0)); }
    }

    private OcrText Recognize(ReadOnlyMemory<byte> image, OcrDocumentKind kind, CancellationToken token, MeterOcrRegion? frame = null, bool labRegionOnly = false)
    {
        token.ThrowIfCancellationRequested();
        var timeoutMilliseconds = options.TimeoutFor(kind);
        // Preprocessing consumes the same request deadline as recognition. Do
        // not let a late decorative line discard identity fields already read.
        var clock = Stopwatch.StartNew();
        using var prepared = frame is null ? preprocessor.Prepare(image, kind) : preprocessor.PrepareFramedMeter(image, kind, frame);
        using var run = new RunOptions { LogSeverityLevel = OrtLoggingLevel.ORT_LOGGING_LEVEL_FATAL };
        using var registration = token.Register(() => run.Terminate = true);
        try
        {
            using var upright = new Mat();
            using var reversed = new Mat();
            using var localized = new Mat();
            var source = prepared.Image;
            IReadOnlyList<string> localizationWarnings = [];
            List<OcrLine>? labObserved = labRegionOnly ? [] : null;
            if (labRegionOnly)
            {
                // The lab deliberately reads only the user-confirmed crop. No full-image
                // category/scene inference, and no expansion or replacement of this ROI.
                localizationWarnings = ["user_selected_reading_region", "reading_region_unverified", "lab_region_only"];
                if (kind == OcrDocumentKind.MechanicalWater && options.MeterDetector.WaterDigitsEnabled && waterDigits is not null)
                {
                    var baseline = ReadPage(source, Detect(source, run, token), null, run, token, labObserved: labObserved);
                    // Preserve the original water-specific model and fallback
                    // semantics. The new PP wheel reader is electricity-only.
                    var digits = waterDigits.Recognize(source, token);
                    var fused = MeterRecognitionFusion.Combine(baseline with
                    { Warnings = [.. prepared.Warnings, .. localizationWarnings, .. baseline.Warnings] }, digits);
                    return fused with
                    {
                        LabObservedLines = [.. labObserved!,
                        .. (digits.Digits is { } value && digits.Confidence is { } score
                            ? new[] { new OcrLine(value, score) } : Array.Empty<OcrLine>())]
                    };
                }
                if (kind == OcrDocumentKind.MechanicalElectricity)
                {
                    var baseline = ReadPage(source, Detect(source, run, token), null, run, token, labObserved: labObserved);
                    var wheel = LabMechanicalWheelReader.Read(source, crop => ReadLine(crop, run, wideLine: true, allowWordSplit: false, digitsOnly: true), token,
                        () => clock.ElapsedMilliseconds < timeoutMilliseconds - 750);
                    // The installed water wheel checkpoint is not validated as
                    // an electrical recognizer. Expose actual output only as
                    // an explicitly experimental diagnostic, never a reading.
                    var experimentalLines = new List<OcrLine>();
                    var experimentalWarnings = new List<string>();
                    if (wheel.Reading is null && options.MeterDetector.WaterDigitsEnabled && waterDigits is not null &&
                        clock.ElapsedMilliseconds < timeoutMilliseconds - 1500)
                    {
                        var digits = waterDigits.Recognize(source, token);
                        if (!digits.Warnings.Contains("digit_model_unavailable"))
                        {
                            experimentalWarnings.Add("lab_electricity_experimental_digit_model");
                            if (digits.Digits is { Length: 6 } value && digits.Confidence is { } score)
                                experimentalLines.Add(new(value, score));
                        }
                    }
                    // Keep the complete observed lines for lab review, but never let
                    // smaller scales/units or a serial become the selected reading.
                    // Incomplete/ambiguous wheel rows require human entry.
                    return new OcrText(wheel.Reading is { } reading ? [reading] : [], Version,
                        [.. prepared.Warnings, .. localizationWarnings, .. baseline.Warnings, .. wheel.Warnings, .. experimentalWarnings])
                    { LabObservedLines = [.. wheel.Observations.Take(5), .. experimentalLines, .. labObserved!, .. wheel.Observations.Skip(5)] };
                }
            }
            else if (kind is not (OcrDocumentKind.IdentityFront or OcrDocumentKind.IdentityBack))
            {
                // An explicit crop is a user hint, never proof of meter identity.
                // Check optional visual contradictions on the original image, since
                // a classifier trained on full meters cannot reliably classify a crop.
                using var full = frame is not null && (options.VisualClassifier.Enabled ||
                    (options.MeterDetector.Enabled && meterDetector?.Supports(kind) == true))
                    ? preprocessor.Prepare(image, kind) : null;
                var check = MeterCategoryValidation.Check(categoryClassifier?.Classify(full?.Image ?? source, token), kind,
                    options.AutomaticClassificationMinConfidence);
                if (!check.CanRecognize) return new([], Version, [.. prepared.Warnings, .. check.Warnings]);
                var sceneSource = full?.Image ?? source;
                var selection = MeterSceneSelection.Select(meterDetector is not null && meterDetector.Supports(kind) ? meterDetector.Detect(sceneSource, token) : null, sceneSource.Size(),
                    kind, options.MeterDetectionMinConfidence);
                localizationWarnings = [.. check.Warnings, .. selection.Warnings];
                if (frame is not null)
                {
                    // A user-selected region may recover an undetected display but
                    // must not bypass a detected contradiction or unclear digit.
                    if (!selection.CanRecognize && selection.Warnings.Any(w => w is "multiple_meters" or "ambiguous_reading" or "meter_type_mismatch" or "unclear_digit" or "meter_region_invalid"))
                        return new OcrText([], Version, [.. prepared.Warnings, .. localizationWarnings]);
                    // A detected display entirely inside the selected frame may be
                    // rectified without expanding the user's region. Never silently
                    // replace the selected frame with a different display.
                    var corroborated = full is not null && selection.CanRecognize &&
                        options.Profiles[kind].ClockwiseQuarterTurns == 0 &&
                        selection.OrientedCrop is { } pose && FrameContains(frame, pose, sceneSource.Size());
                    if (corroborated)
                    {
                        using var aligned = Crop(sceneSource, selection.OrientedCrop!.Value);
                        aligned.CopyTo(localized);
                        source = localized;
                    }
                    localizationWarnings = [.. localizationWarnings, "user_selected_reading_region",
                        corroborated ? "framed_region_detector_agree" : "reading_region_unverified"];
                    if (kind == OcrDocumentKind.MechanicalWater && options.MeterDetector.WaterDigitsEnabled && waterDigits is not null)
                    {
                        var cropped = ReadPage(source, Detect(source, run, token), null, run, token);
                        cropped = cropped with { Warnings = [.. prepared.Warnings, .. localizationWarnings, .. cropped.Warnings] };
                        return MeterRecognitionFusion.Combine(cropped, waterDigits.Recognize(source, token));
                    }
                }
                else if (!selection.CanRecognize)
                    return new OcrText([], Version, [.. prepared.Warnings, .. localizationWarnings]);
                if (frame is null && selection.Crop is { } rect)
                {
                    if (selection.OrientedCrop is { } oriented) { using var crop = Crop(source, oriented); crop.CopyTo(localized); }
                    else { using var roi = new Mat(source, rect); roi.CopyTo(localized); }
                    source = localized;
                    if (kind == OcrDocumentKind.MechanicalWater && options.MeterDetector.WaterDigitsEnabled && waterDigits is not null)
                    {
                        var cropped = ReadPage(source, Detect(source, run, token), null, run, token);
                        cropped = cropped with { Warnings = [.. prepared.Warnings, .. localizationWarnings, .. cropped.Warnings] };
                        var fused = MeterRecognitionFusion.Combine(cropped, waterDigits.Recognize(source, token));
                        return fused;
                    }
                }
            }
            token.ThrowIfCancellationRequested();
            var regions = Detect(source, run, token);
            var axisCorrected = OcrImageGeometry.IsVertical(regions);
            if (axisCorrected)
            {
                Cv2.Rotate(source, upright, RotateFlags.Rotate90Counterclockwise);
                source = upright;
                regions = Detect(source, run, token);
            }
            var orientationCorrected = axisCorrected;
            // Probe the inexpensive expected QR corner before the text orientation
            // probe. Keep normal text recognition and evidence reconciliation.
            IReadOnlyList<IdentityFieldObservation> earlyIdentity = [];
            if (kind == OcrDocumentKind.IdentityFront && clock.ElapsedMilliseconds < timeoutMilliseconds / 3)
            {
                try { earlyIdentity = IdentityQrReader.Read(source, token, cornerOnly: true); }
                catch (OpenCVException) { /* Text recognition remains available. */ }
            }
            var orientationKnown = earlyIdentity.Count > 0;
            Dictionary<RotatedRect, OcrLine>? identityLines = null;
            if (!orientationKnown && kind is OcrDocumentKind.IdentityFront or OcrDocumentKind.IdentityBack &&
                IdentityOrientation.Probe(regions) is { } probe && clock.ElapsedMilliseconds < timeoutMilliseconds / 3)
            {
                // Probe one alphabetic line before spending the page budget on
                // upside-down text. Reuse an upright probe in the normal pass.
                using var probeTimeout = CancellationTokenSource.CreateLinkedTokenSource(token);
                probeTimeout.CancelAfter(Math.Min(2000, timeoutMilliseconds / 4));
                using var probeRun = new RunOptions { LogSeverityLevel = OrtLoggingLevel.ORT_LOGGING_LEVEL_FATAL };
                using var probeRegistration = probeTimeout.Token.Register(() => probeRun.Terminate = true);
                try
                {
                    using var crop = Crop(source, probe);
                    var direct = ReadLine(crop, probeRun, wideLine: true);
                    identityLines = new() { [probe] = direct };
                    orientationKnown = IdentityOrientation.Reliable(direct);
                    if (!orientationKnown)
                    {
                        using var opposite = new Mat();
                        Cv2.Rotate(crop, opposite, RotateFlags.Rotate180);
                        var alternative = ReadLine(opposite, probeRun, wideLine: true);
                        if (IdentityOrientation.PreferReversed(direct, alternative))
                        {
                            Cv2.Rotate(source, reversed, RotateFlags.Rotate180);
                            source = reversed;
                            regions = Detect(source, run, token);
                            // Redetection can change the crop's interpolation.
                            // Reread values in the corrected image to preserve accents.
                            identityLines = null;
                            orientationKnown = orientationCorrected = true;
                        }
                    }
                }
                catch (OnnxRuntimeException) when (probeTimeout.IsCancellationRequested && !token.IsCancellationRequested)
                { /* The normal pass still owns the remaining request budget. */ }
            }
            // The expected chip-card QR is inexpensive to probe before the
            // long OCR pass. Keep it as independent evidence for reconciliation,
            // never as proof that the card was verified.
            if (kind == OcrDocumentKind.IdentityFront && earlyIdentity.Count == 0 && orientationCorrected &&
                clock.ElapsedMilliseconds < timeoutMilliseconds / 3)
            {
                try { earlyIdentity = IdentityQrReader.Read(source, token, cornerOnly: true); }
                catch (OpenCVException) { /* Text recognition remains available. */ }
            }
            var text = ReadPage(source, regions, kind, run, token,
                recognizedLines: identityLines,
                identityClock: kind is OcrDocumentKind.IdentityFront or OcrDocumentKind.IdentityBack ? clock : null,
                // On slower hosts leave a separate recovery window instead of
                // spending the full deadline on decorative or low-value rows.
                identityRecoveryReserve: timeoutMilliseconds > 9000 ? 2500 : 0, labObserved: labObserved);
            if (earlyIdentity.Count > 0)
                text = text with { IdentityObservations = earlyIdentity, Warnings = [.. text.Warnings, "identity_qr_read"] };
            var proposal = OcrFieldParser.Parse(text, kind);
            // Try the opposite direction only when the first result is missing data, leaving
            // budget for the request deadline. Detect again in the upright image: DBNet's
            // shrunken regions are not invariant under a 180-degree flip.
            if (!orientationKnown && earlyIdentity.Count == 0 && !text.Warnings.Contains("conflicting_reading") && !text.Warnings.Contains("ocr_partial") &&
                (kind is OcrDocumentKind.IdentityFront or OcrDocumentKind.IdentityBack ||
                    !proposal.Warnings.Any(warning => warning is "multiple_reading_regions" or "text_region_limit")) &&
                (proposal.IsFallback || proposal.MissingFields.Count > 0) && regions.Count > 0 &&
                clock.ElapsedMilliseconds < timeoutMilliseconds / 2)
            {
                using var retry = CancellationTokenSource.CreateLinkedTokenSource(token);
                // An optional identity rotation must not discard fields already read
                // by consuming the entire request deadline. Meter conflict checks remain strict.
                if (kind is OcrDocumentKind.IdentityFront or OcrDocumentKind.IdentityBack)
                    retry.CancelAfter(Math.Min(3500, timeoutMilliseconds / 4));
                using var retryRun = new RunOptions { LogSeverityLevel = OrtLoggingLevel.ORT_LOGGING_LEVEL_FATAL };
                using var retryRegistration = retry.Token.Register(() => retryRun.Terminate = true);
                try
                {
                    Cv2.Rotate(source, reversed, RotateFlags.Rotate180);
                    var flipped = Detect(reversed, retryRun, retry.Token);
                    var alternative = ReadPage(reversed, flipped, kind, retryRun, retry.Token,
                        identityClock: kind is OcrDocumentKind.IdentityFront or OcrDocumentKind.IdentityBack ? clock : null,
                        labObserved: labObserved);
                    var alternativeProposal = OcrFieldParser.Parse(alternative, kind);
                    var conflicting = proposal.ProposedFields.Any(field => alternativeProposal.ProposedFields.TryGetValue(field.Key, out var value) && value != field.Value);
                    if (!conflicting && alternativeProposal.ProposedFields.Count > proposal.ProposedFields.Count)
                    {
                        text = alternative with { Warnings = [.. alternative.Warnings, "orientation_corrected"] };
                        source = reversed;
                        regions = flipped;
                    }
                    else if (conflicting && !alternativeProposal.IsFallback)
                        text = text with { Warnings = [.. text.Warnings, "orientation_uncertain"] };
                }
                catch (Exception exception) when (exception is OperationCanceledException or OnnxRuntimeException &&
                    retry.IsCancellationRequested && !token.IsCancellationRequested)
                { text = text with { Warnings = [.. text.Warnings, "orientation_uncertain"] }; }
            }
            if (kind is OcrDocumentKind.IdentityFront or OcrDocumentKind.IdentityBack)
                text = RecoverIdentityFields(source, regions, text, kind, clock, token);
            token.ThrowIfCancellationRequested();
            return text with
            {
                LabObservedLines = labObserved,
                Warnings = [.. prepared.Warnings, .. localizationWarnings, .. text.Warnings,
                .. kind is OcrDocumentKind.DigitalElectricity or OcrDocumentKind.DigitalWater
                    ? new[] { "billing_register_unverified" } : Array.Empty<string>(),
                .. orientationCorrected ? new[] { "orientation_corrected" } : Array.Empty<string>()]
            };
        }
        catch (OnnxRuntimeException) when (token.IsCancellationRequested) { throw new OperationCanceledException(token); }
    }

    private OcrText RecoverIdentityFields(Mat source, List<RotatedRect> regions, OcrText text, OcrDocumentKind kind, Stopwatch clock, CancellationToken token)
    {
        var timeoutMilliseconds = options.TimeoutFor(kind);
        var reserve = IdentityReturnReserve(timeoutMilliseconds);
        var observations = text.IdentityObservations.ToList();
        var warnings = text.Warnings.ToList();
        if (kind == OcrDocumentKind.IdentityFront && observations.Count == 0 && clock.ElapsedMilliseconds < timeoutMilliseconds - reserve - 2000)
        {
            try
            {
                observations.AddRange(IdentityQrReader.Read(source, token));
                if (observations.Count > 0) warnings.Add("identity_qr_read");
            }
            catch (OpenCVException) { warnings.Add("identity_qr_unavailable"); }
        }
        text = text with { IdentityObservations = observations };
        var proposal = OcrFieldParser.Parse(text, kind);
        // Gender/nationality share a crop. Run each distinct region at most once;
        // re-evaluate after each result rather than repeatedly scanning a recovered field.
        foreach (var group in IdentityFieldRegions.MissingOrUncertain(proposal, source.Size(), kind).GroupBy(target => target.Region))
        {
            if (!IdentityFieldRegions.CanRecover(proposal)) break;
            token.ThrowIfCancellationRequested();
            var wanted = IdentityFieldRegions.MissingOrUncertain(proposal, source.Size(), kind)
                .Where(target => target.Region == group.Key)
                .Select(target => target.Field).ToArray();
            if (wanted.Length == 0) continue;
            var remaining = timeoutMilliseconds - clock.ElapsedMilliseconds - reserve;
            if (remaining < 500) break;
            var attemptMilliseconds = (int)Math.Min(timeoutMilliseconds > 9000 ? 3000 : 1500, remaining);
            var attemptDeadline = clock.ElapsedMilliseconds + attemptMilliseconds;
            using var retry = CancellationTokenSource.CreateLinkedTokenSource(token);
            retry.CancelAfter(attemptMilliseconds);
            using var run = new RunOptions { LogSeverityLevel = OrtLoggingLevel.ORT_LOGGING_LEVEL_FATAL };
            using var registration = retry.Token.Register(() => run.Terminate = true);
            using var roi = new Mat(source, group.Key);
            using var enhanced = new Mat();
            try
            {
                Cv2.CvtColor(roi, enhanced, ColorConversionCodes.BGR2GRAY);
                using (var clahe = Cv2.CreateCLAHE(1.5, new Size(8, 8))) clahe.Apply(enhanced, enhanced);
                Cv2.CvtColor(enhanced, enhanced, ColorConversionCodes.GRAY2BGR);
                var recovered = ReadPage(enhanced, Detect(enhanced, run, retry.Token), kind, run, retry.Token,
                    identityClock: clock, identityAttemptDeadline: attemptDeadline);
                var candidate = OcrFieldParser.Parse(recovered, kind);
                foreach (var field in wanted)
                    if (candidate.ProposedFields.TryGetValue(field, out var value))
                        observations.Add(new(field, value, candidate.Confidence.GetValueOrDefault(field), "region"));
                proposal = OcrFieldParser.Parse(text with { IdentityObservations = observations }, kind);
                warnings.Add("identity_region_retry");
            }
            catch (Exception exception) when (exception is OperationCanceledException or OnnxRuntimeException && retry.IsCancellationRequested && !token.IsCancellationRequested)
            { warnings.Add("ocr_partial"); }
            finally { if (!enhanced.Empty()) enhanced.SetTo(Scalar.All(0)); }
        }
        var mrzRows = kind == OcrDocumentKind.IdentityBack ? IdentityFieldRegions.MrzRows(regions, text.Lines, source.Size()) : [];
        if (mrzRows.Count >= 2 && text.Lines.Count(line => line.Text.Contains('<')) < 2 &&
            clock.ElapsedMilliseconds < timeoutMilliseconds - reserve - 2000)
        {
            using var retry = CancellationTokenSource.CreateLinkedTokenSource(token);
            retry.CancelAfter((int)Math.Min(timeoutMilliseconds > 9000 ? 3000 : 1800,
                timeoutMilliseconds - clock.ElapsedMilliseconds - reserve));
            using var run = new RunOptions { LogSeverityLevel = OrtLoggingLevel.ORT_LOGGING_LEVEL_FATAL };
            using var registration = retry.Token.Register(() => run.Terminate = true);
            var read = new List<OcrLine>();
            try
            {
                // The first two TD1 rows carry document/date/composite checks.
                // The unaccented name row cannot reconstruct Vietnamese accents.
                foreach (var region in mrzRows)
                {
                    retry.Token.ThrowIfCancellationRequested();
                    using var crop = Crop(source, region);
                    try { read.Add(ReadLine(crop, run, wideLine: true) with { Bounds = OcrImageGeometry.LayoutBounds(region, OcrImageGeometry.PageAngle(regions)) }); }
                    finally { crop.SetTo(Scalar.All(0)); }
                }
            }
            catch (Exception exception) when (exception is OperationCanceledException or OnnxRuntimeException && retry.IsCancellationRequested && !token.IsCancellationRequested)
            { warnings.Add("mrz_unreadable"); }
            if (read.Count > 0) text = text with { Lines = [.. text.Lines, .. read] };
        }
        return text with { IdentityObservations = observations, Warnings = warnings.Distinct().ToArray() };
    }

    private static int IdentityReturnReserve(int timeoutMilliseconds) =>
        Math.Min(timeoutMilliseconds > 9000 ? 2000 : 1000, timeoutMilliseconds / 4);

    private OcrText ReadPage(Mat source, List<RotatedRect> regions, OcrDocumentKind? kind, RunOptions run, CancellationToken token,
        Dictionary<RotatedRect, OcrLine>? recognizedLines = null, Stopwatch? identityClock = null,
        int identityRecoveryReserve = 0, long? identityAttemptDeadline = null, List<OcrLine>? labObserved = null)
    {
        var lines = new List<OcrLine>();
        var warnings = new List<string>();
        var lineRegions = new List<RotatedRect>();
        var pageAngle = OcrImageGeometry.PageAngle(regions);
        var meterRetries = 0;
        var meter = kind is OcrDocumentKind.MechanicalElectricity or OcrDocumentKind.DigitalElectricity or
            OcrDocumentKind.MechanicalWater or OcrDocumentKind.DigitalWater;
        var profile = kind.GetValueOrDefault(); // used only inside a known-meter branch
        // Native inference termination is cooperative. Leave room for it to
        // finish and for parsing before the outer service's hard deadline.
        var timeoutMilliseconds = options.TimeoutFor(kind);
        var identityReturnReserve = identityAttemptDeadline.HasValue ? 250 : IdentityReturnReserve(timeoutMilliseconds) + identityRecoveryReserve;
        var identityDeadline = identityAttemptDeadline ?? timeoutMilliseconds;
        // Region crops are not complete cards: do not apply whole-card geometry
        // or early-completion rules to their local coordinates.
        if (identityClock is not null && !identityAttemptDeadline.HasValue)
            regions = IdentityTextRegionOrder.Prioritize(regions, source.Size(), kind);
        if (regions.Count > options.MaxTextRegions) warnings.Add("text_region_limit");
        foreach (var region in regions.Take(options.MaxTextRegions))
        {
            token.ThrowIfCancellationRequested();
            // Leave time to parse/return completed identity lines. Give the next
            // line its own cancellable run instead of guessing its cost from a
            // slower bilingual label and prematurely discarding names/dates.
            // Meter passes must still inspect all candidate readings for conflicts.
            if (identityClock is not null && identityClock.ElapsedMilliseconds >=
                identityDeadline - identityReturnReserve - Math.Min(100, timeoutMilliseconds / 10))
            { warnings.Add("ocr_partial"); break; }
            using var crop = Crop(source, region);
            var narrow = Math.Ceiling(48d * crop.Width / crop.Height) <= 320;
            // Neutral and meter passes have identical recognizer input for the 320 bucket.
            // Wider neutral text may use 640 or word splitting, so it must be reread.
            // Meter-specific numeric splitting/refinement/conflict checks still run below.
            OcrLine line;
            if (identityClock is not null)
            {
                if (recognizedLines is not null && recognizedLines.TryGetValue(region, out var identityCached))
                    line = identityCached;
                else
                {
                    using var lineTimeout = CancellationTokenSource.CreateLinkedTokenSource(token);
                    lineTimeout.CancelAfter((int)Math.Max(1, identityDeadline - identityClock.ElapsedMilliseconds - identityReturnReserve));
                    using var lineRun = new RunOptions { LogSeverityLevel = OrtLoggingLevel.ORT_LOGGING_LEVEL_FATAL };
                    using var lineRegistration = lineTimeout.Token.Register(() => lineRun.Terminate = true);
                    try { line = ReadLine(crop, lineRun, wideLine: true); }
                    catch (OnnxRuntimeException) when (lineTimeout.IsCancellationRequested && !token.IsCancellationRequested)
                    { warnings.Add("ocr_partial"); break; }
                }
            }
            else
                line = recognizedLines is not null && recognizedLines.TryGetValue(region, out var cached) && narrow
                    ? cached : ReadLine(crop, run, wideLine: !meter, observed: labObserved);
            recognizedLines?.TryAdd(region, line);
            // Read the number and its unit separately when a display's whitespace gives a
            // clear boundary. Identity-tuned CTC can otherwise swallow m³ into the digits.
            if (meter &&
                line.Text.Count(char.IsDigit) >= 4 && meterRetries < 4 &&
                MeterDisplaySplitter.TrySplit(crop, out var split))
            {
                meterRetries++;
                using var numberCrop = new Mat(crop, new Rect(0, 0, split, crop.Height));
                using var unitCrop = new Mat(crop, new Rect(split, 0, crop.Width - split, crop.Height));
                using var preparedNumber = MeterDisplaySplitter.PrepareSegment(numberCrop);
                using var preparedUnit = MeterDisplaySplitter.PrepareSegment(unitCrop);
                var number = ReadLine(preparedNumber, run, observed: labObserved);
                var unit = ReadLine(preparedUnit, run, observed: labObserved);
                var combined = new OcrText([new($"{number.Text} {unit.Text}", Math.Min(number.Confidence, unit.Confidence))], Version, []);
                if (MeterOcrLayout.IsCorrectUnit(unit.Text, profile))
                {
                    var selected = OcrNumericRefinement.SelectSplit(line, combined.Lines[0], profile);
                    line = selected.Line;
                    if (selected.Conflicting) warnings.Add("conflicting_reading");
                }
            }
            if (line.Text.Length > 0)
            {
                lines.Add(line with { Bounds = OcrImageGeometry.LayoutBounds(region, pageAngle) });
                lineRegions.Add(region);
                // A complete front requires eight distinct fields. Avoid repeatedly
                // parsing an obviously incomplete page, including its spatial label searches.
                if (identityClock is not null && !identityAttemptDeadline.HasValue &&
                    lines.Count >= (kind == OcrDocumentKind.IdentityFront ? 8 : 2) &&
                    IdentityFieldRegions.Complete(kind!.Value, source.Size(), regions, lines)) break;
            }
        }
        if (meter)
        {
            var refinements = 0;
            for (var index = 0; index < lines.Count && refinements < 4; index++)
            {
                var line = lines[index];
                if (line.Text.Count(char.IsDigit) < 3 || !OcrNumericRefinement.HasUnit(line, lines, profile)) continue;
                if (kind is OcrDocumentKind.MechanicalElectricity or OcrDocumentKind.MechanicalWater &&
                    OcrNumericRefinement.HasReading(line, profile)) continue;
                token.ThrowIfCancellationRequested();
                refinements++;
                using var crop = Crop(source, lineRegions[index]);
                using var binary = OcrNumericRefinement.Binarize(crop);
                var candidate = ReadLine(binary, run, observed: labObserved);
                var result = OcrNumericRefinement.Select(line, candidate, profile);
                if (result.Conflicting) warnings.Add("conflicting_reading");
                else if (result.Changed) warnings.Add("reading_preprocessed");
                lines[index] = result.Line;
            }
        }
        token.ThrowIfCancellationRequested();
        if (lines.Count == 0) warnings.Add("no_text");
        return new OcrText(lines.OrderBy(line => Math.Round((line.Bounds!.Y + line.Bounds.Height / 2) / 12))
            .ThenBy(line => line.Bounds!.X).ToArray(), Version, warnings);
    }

    private List<RotatedRect> Detect(Mat image, RunOptions run, CancellationToken token, int maximumEdge = 960)
    {
        var ratio = Math.Min(1d, (double)maximumEdge / Math.Max(image.Width, image.Height));
        var width = Math.Max(32, (int)Math.Round(image.Width * ratio / 32) * 32);
        var height = Math.Max(32, (int)Math.Round(image.Height * ratio / 32) * 32);
        using var resized = new Mat();
        Cv2.Resize(image, resized, new Size(width, height));
        var input = Tensor(resized, width, height, detection: true, token);
        using var output = detector.Run([NamedOnnxValue.CreateFromTensor(detector.InputNames[0], input)], detector.OutputNames, run);
        var map = output.First().AsTensor<float>();
        if (map.Rank != 4 || map.Dimensions[0] != 1 || map.Dimensions[1] != 1)
            throw new InvalidDataException("Unsupported detector output.");
        var mh = map.Dimensions[2]; var mw = map.Dimensions[3];
        var probabilities = map.ToDenseTensor().Buffer.Span;
        using var mask = new Mat(mh, mw, MatType.CV_8UC1);
        // One native copy per row instead of a native call for each pixel.
        var maskRow = new byte[mw];
        try
        {
            for (var y = 0; y < mh; y++)
            {
                token.ThrowIfCancellationRequested();
                for (var x = 0; x < mw; x++) maskRow[x] = probabilities[y * mw + x] > .3f ? (byte)255 : (byte)0;
                Marshal.Copy(maskRow, 0, mask.Ptr(y), mw);
            }
        }
        finally { CryptographicOperations.ZeroMemory(maskRow); }
        Cv2.FindContours(mask, out Point[][] contours, out _, RetrievalModes.List, ContourApproximationModes.ApproxSimple);
        var boxes = new List<RotatedRect>();
        foreach (var contour in contours.OrderByDescending(c => Math.Abs(Cv2.ContourArea(c))).Take(256))
        {
            token.ThrowIfCancellationRequested();
            if (contour.Length < 3 || Math.Abs(Cv2.ContourArea(contour)) < 6) continue;
            var rect = Cv2.BoundingRect(contour);
            var sum = 0d; var count = 0;
            for (var y = rect.Top; y < rect.Bottom; y++)
                for (var x = rect.Left; x < rect.Right; x++)
                    if (probabilities[y * mw + x] > .3f) { sum += probabilities[y * mw + x]; count++; }
            if (count == 0 || sum / count < .5) continue;
            var box = Cv2.MinAreaRect(contour.Select(p => new Point2f((float)p.X * image.Width / mw, (float)p.Y * image.Height / mh)));
            boxes.Add(OcrImageGeometry.Expand(box));
        }
        return boxes.OrderBy(b => Math.Round(b.Center.Y / 12)).ThenBy(b => b.Center.X).ToList();
    }

    internal static bool FrameContains(MeterOcrRegion frame, RotatedRect region, Size image) =>
        region.Points().All(point => point.X >= frame.X * image.Width && point.Y >= frame.Y * image.Height &&
            point.X <= (frame.X + frame.Width) * image.Width && point.Y <= (frame.Y + frame.Height) * image.Height);

    internal static Mat Crop(Mat source, RotatedRect region, int? recognitionHeight = null)
    {
        // Order corners TL/TR/BR/BL, correct local text-line perspective/rotation.
        var src = OcrImageGeometry.Corners(region);
        var width = Math.Max(2, (int)Math.Max(src[0].DistanceTo(src[1]), src[2].DistanceTo(src[3])));
        var height = Math.Max(2, (int)Math.Max(src[0].DistanceTo(src[3]), src[1].DistanceTo(src[2])));
        if (recognitionHeight is { } target)
        {
            // Small unit labels otherwise undergo perspective sampling followed
            // by another resize in the CTC adapter, eroding segmented strokes.
            width = Math.Max(2, (int)Math.Ceiling((double)width * target / height)); height = target;
        }
        Point2f[] dst = [new(0, 0), new(width - 1, 0), new(width - 1, height - 1), new(0, height - 1)];
        using var transform = Cv2.GetPerspectiveTransform(src, dst);
        var result = new Mat();
        Cv2.WarpPerspective(source, result, transform, new Size(width, height), InterpolationFlags.Linear,
            BorderTypes.Replicate);
        return result;
    }

    // Offline diagnostics consume only caller-supplied public/synthetic data. No
    // API endpoint, logging or persistence is attached to this method.
    internal OcrText InspectMeterCrop(Mat crop, bool direct, CancellationToken token)
    {
        using var run = new RunOptions { LogSeverityLevel = OrtLoggingLevel.ORT_LOGGING_LEVEL_FATAL };
        using var registration = token.Register(() => run.Terminate = true);
        return direct ? new([ReadLine(crop, run, true)], Version, []) : ReadPage(crop, Detect(crop, run, token), null, run, token);
    }

    internal IReadOnlyList<RotatedRect> InspectTextRegions(Mat image, int maximumEdge, CancellationToken token)
    {
        using var run = new RunOptions { LogSeverityLevel = OrtLoggingLevel.ORT_LOGGING_LEVEL_FATAL };
        using var registration = token.Register(() => run.Terminate = true);
        return Detect(image, run, token, maximumEdge);
    }

    public Task<ExperimentalMeterOcrResult> AnalyzeExperimentalMeterAsync(ReadOnlyMemory<byte> image, CancellationToken token)
        => AnalyzeExperimentalMeter(image, null, token);

    public Task<ExperimentalMeterOcrResult> AnalyzeAssignedMeterAsync(ReadOnlyMemory<byte> image, OcrDocumentKind trustedKind, CancellationToken token)
        => AnalyzeExperimentalMeter(image, trustedKind, token);

    private Task<ExperimentalMeterOcrResult> AnalyzeExperimentalMeter(ReadOnlyMemory<byte> image, OcrDocumentKind? trustedKind, CancellationToken token)
    {
        if (experimentalMeter is null) return Task.FromResult(ExperimentalMeterOcrResult.Unavailable("experimental_model_unavailable"));
        try
        {
            using var prepared = preprocessor.PrepareUnclassified(image);
            return Task.FromResult(experimentalMeter.Recognize(prepared.Image, this, token, trustedKind));
        }
        catch (OnnxRuntimeException) when (token.IsCancellationRequested) { throw new OperationCanceledException(token); }
    }

    private OcrLine ReadLine(Mat crop, RunOptions run, bool wideLine = false, int tileDepth = 0,
        List<OcrLine>? observed = null, bool allowWordSplit = true, bool digitsOnly = false)
    {
        const int height = 48;
        // The pinned recognizer supports its trained 320/640 buckets. Compressing every long
        // bilingual label or MRZ line into 320 destroys characters even in a sharp photograph.
        var naturalWidth = (int)Math.Ceiling(height * crop.Width / (double)crop.Height);
        // Bilingual identity labels + long values can still exceed the model's 640 bucket.
        // Split only at observed whitespace, never inside digits or by a guessed name/date.
        if (wideLine && allowWordSplit && naturalWidth > 640 && tileDepth < 2 && OcrLineSegmentation.TryWordBoundary(crop, out var split))
        {
            using var left = new Mat(crop, new Rect(0, 0, split, crop.Height));
            using var right = new Mat(crop, new Rect(split, 0, crop.Width - split, crop.Height));
            var first = ReadLine(left, run, true, tileDepth + 1, observed);
            var second = ReadLine(right, run, true, tileDepth + 1, observed);
            return new($"{first.Text} {second.Text}".Trim(), Math.Min(first.Confidence, second.Confidence));
        }
        var width = wideLine && naturalWidth > 320 ? 640 : 320;
        var actualWidth = Math.Clamp(naturalWidth, 1, width);
        using var resized = new Mat();
        Cv2.Resize(crop, resized, new Size(actualWidth, height));
        using var padded = new Mat(height, width, MatType.CV_8UC3, Scalar.All(127));
        using (var roi = new Mat(padded, new Rect(0, 0, actualWidth, height))) resized.CopyTo(roi);
        var input = Tensor(padded, width, height, detection: false);
        using var output = recognizer.Run([NamedOnnxValue.CreateFromTensor(recognizer.InputNames[0], input)], recognizer.OutputNames, run);
        var scores = output.First().AsTensor<float>();
        if (scores.Rank != 3 || scores.Dimensions[0] != 1 || scores.Dimensions[2] != dictionary.Length)
            throw new InvalidDataException("Recognizer dictionary contract mismatch.");
        var probabilities = scores.ToDenseTensor().Buffer.Span;
        var text = new StringBuilder(); var confidence = 0f; var count = 0; var last = 0;
        // Restrict the CTC alphabet only for the electrical wheel Lab.
        // Keep the original model probabilities, never renormalize away
        // strong letter/other-class evidence or force a nonblank emission.
        var digitClasses = digitsOnly ? Enumerable.Range(1, dictionary.Length - 1)
            .Where(c => dictionary[c].Length == 1 && char.IsAsciiDigit(dictionary[c][0])).ToArray() : [];
        for (var step = 0; step < scores.Dimensions[1]; step++)
        {
            var best = 0;
            var offset = step * dictionary.Length;
            if (digitsOnly)
            {
                foreach (var c in digitClasses)
                    if (probabilities[offset + c] > probabilities[offset + best]) best = c;
            }
            else
                for (var c = 1; c < dictionary.Length; c++) if (probabilities[offset + c] > probabilities[offset + best]) best = c;
            if (best != 0 && best != last)
            {
                text.Append(dictionary[best]);
                // Minimum per-emission score prevents one weak digit being
                // concealed by five strong ones. Ordinary OCR stays unchanged.
                confidence = digitsOnly ? count == 0 ? probabilities[offset + best] : Math.Min(confidence, probabilities[offset + best])
                    : confidence + probabilities[offset + best];
                count++;
            }
            last = best;
        }
        var line = new OcrLine(text.ToString().Trim(), count == 0 ? 0 : Math.Clamp(digitsOnly ? confidence : confidence / count, 0, 1));
        observed?.Add(line);
        return line;
    }

    internal static DenseTensor<float> Tensor(Mat image, int width, int height, bool detection, CancellationToken token = default)
    {
        var data = new DenseTensor<float>(new[] { 1, 3, height, width });
        var values = data.Buffer.Span;
        var planeSize = width * height;
        float[] means = [.485f, .456f, .406f]; float[] std = [.229f, .224f, .225f];
        // Ptr(y) also handles non-contiguous ROI matrices. Keep the exact
        // normalization and channel order; only eliminate per-pixel interop.
        var row = new byte[checked(width * 3)];
        try
        {
            for (var y = 0; y < height; y++)
            {
                token.ThrowIfCancellationRequested();
                Marshal.Copy(image.Ptr(y), row, 0, row.Length);
                for (var x = 0; x < width; x++)
                {
                    for (var c = 0; c < 3; c++)
                    {
                        // Detector uses RGB/ImageNet; recognizer uses Paddle's BGR [-1,1].
                        var value = row[x * 3 + (detection ? 2 - c : c)] / 255f;
                        values[c * planeSize + y * width + x] = detection ? (value - means[c]) / std[c] : (value - .5f) / .5f;
                    }
                }
            }
        }
        finally { CryptographicOperations.ZeroMemory(row); }
        return data;
    }

    public void Dispose() { detector.Dispose(); recognizer.Dispose(); }
}
