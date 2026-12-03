using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using BHome.Application.Ocr;
using BHome.Infrastructure.Ocr;
using Microsoft.ML.OnnxRuntime;
using Microsoft.ML.OnnxRuntime.Tensors;
using OpenCvSharp;

namespace BHome.Api.Controllers.Development;

// Separate candidate model contract; never registered in the normal OCR engine.
internal static class MeterTrainingCandidate
{
    private static readonly SemaphoreSlim Slot = new(1, 1);
    private const string Alphabet = "0123456789.";
    internal const string PpArchitecture = "ppocr-meter-rec-v1";
    internal const string PpPretrainedModel = "en_PP-OCRv5_mobile_rec";
    internal const string PpPretrainedSha256 = "e25c9536f39791dfbd2f005f7e0fbbc2652d35b79bae999740059d93fec8e950";
    internal const string PpSourceRevision = "95dc316a8490a350c1d1fcf3bc80bf83d4e52450";
    internal const string PpConfigSha256 = "cb2aab0f2d29307df0f50cbdb3ec80a235b58ef91b5853c139677d25c77ec04b";
    internal const string PpDictionarySha256 = "8459e5659185f87d62195cb495f2677493bade134182bfb8c54bf21757b28cdf";
    internal const string PpInputNormalization = "BGR CHW float32; height=48 width=min(320,ceil(48*w/h)); INTER_LINEAR; (pixel/255-0.5)/0.5; left aligned; zero right padding";
    private const string PpCheckpointFormat = "safetensors-numpy-v1";
    private const int MaxModelBytes = 64 * 1024 * 1024;
    private const int MaxMetadataBytes = 2 * 1024 * 1024;
    private const int MaxCheckpointBytes = 128 * 1024 * 1024;

    internal static Task<string> Predict(string model, string expectedHash, ReadOnlyMemory<byte> image,
        MeterOcrRegion roi, CancellationToken token, JsonElement report, string manifestSha256) =>
        PredictCore(model, expectedHash, image, roi, token, report, manifestSha256);

    internal static Task<string> PredictLocated(string model, string expectedHash, ReadOnlyMemory<byte> image,
        MeterOcrRegion roi, CancellationToken token, JsonElement report, string manifestSha256) =>
        PredictCore(model, expectedHash, image, roi, token, report, manifestSha256, locate: true);

    internal static Task<string> Predict(string model, string expectedHash, ReadOnlyMemory<byte> image, MeterOcrRegion roi, CancellationToken token) =>
        PredictCore(model, expectedHash, image, roi, token, null, null);

    private static async Task<string> PredictCore(string model, string expectedHash, ReadOnlyMemory<byte> image,
        MeterOcrRegion roi, CancellationToken token, JsonElement? report, string? manifestSha256, bool locate = false)
    {
        if (!await Slot.WaitAsync(0, token)) throw new OcrInputException("training_candidate_busy");
        try
        {
            using var deadline = CancellationTokenSource.CreateLinkedTokenSource(token);
            deadline.CancelAfter(TimeSpan.FromSeconds(15));
            return await Task.Run(() => Recognize(model, expectedHash, image, roi, deadline.Token, report, manifestSha256, locate), deadline.Token);
        }
        catch (OperationCanceledException) when (!token.IsCancellationRequested) { throw new OcrInputException("training_candidate_timeout"); }
        catch (OnnxRuntimeException) when (!token.IsCancellationRequested) { throw new OcrInputException("training_candidate_invalid_model"); }
        catch (OnnxRuntimeException) when (token.IsCancellationRequested) { throw new OperationCanceledException(token); }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or JsonException or InvalidOperationException or ArgumentException or KeyNotFoundException)
        { throw new OcrInputException("training_candidate_invalid_model"); }
        finally { Slot.Release(); }
    }

    private static string Recognize(string path, string hash, ReadOnlyMemory<byte> bytes, MeterOcrRegion roi,
        CancellationToken token, JsonElement? report, string? manifestSha256, bool locate)
    {
        token.ThrowIfCancellationRequested();
        var model = VerifiedBytes(path, hash, MaxModelBytes, token);
        if (report is { } completedReport)
            return RecognizePp(path, model, hash, bytes, roi, completedReport, manifestSha256, token, locate);
        using var image = Cv2.ImDecode(bytes.Span, ImreadModes.Color);
        if (image.Empty() || (long)image.Width * image.Height > 12_000_000) throw new OcrInputException("corrupted_image");
        using var crop = new Mat(image, ImagePreprocessor.RegionRect(image.Size(), roi));
        using var gray = new Mat();
        Cv2.CvtColor(crop, gray, ColorConversionCodes.BGR2GRAY);
        var scale = Math.Min(320d / gray.Width, 48d / gray.Height);
        var width = Math.Max(1, (int)Math.Round(gray.Width * scale));
        var height = Math.Max(1, (int)Math.Round(gray.Height * scale));
        using var resized = new Mat();
        Cv2.Resize(gray, resized, new Size(width, height), 0, 0, scale < 1 ? InterpolationFlags.Area : InterpolationFlags.Linear);
        var input = new DenseTensor<float>(new[] { 1, 1, 48, 320 });
        try
        {
            var yOffset = (48 - height) / 2;
            for (var y = 0; y < height; y++)
                for (var x = 0; x < width; x++) input[0, 0, y + yOffset, x] = resized.At<byte>(y, x) / 127.5f - 1f;
            using var options = new Microsoft.ML.OnnxRuntime.SessionOptions { IntraOpNumThreads = 2, InterOpNumThreads = 1 };
            using var session = new InferenceSession(model, options);
            if (session.InputMetadata.Count != 1 || !session.InputMetadata.TryGetValue("image", out var metadata) ||
                !metadata.Dimensions.SequenceEqual(new[] { 1, 1, 48, 320 }) || session.OutputMetadata.Count != 1 ||
                !session.OutputMetadata.TryGetValue("logits", out var outputMetadata) || !outputMetadata.Dimensions.SequenceEqual(new[] { 1, 80, 12 }))
                throw new OcrInputException("training_candidate_invalid_model");
            using var run = new RunOptions();
            using var registration = token.Register(() => run.Terminate = true);
            token.ThrowIfCancellationRequested();
            using var results = session.Run([NamedOnnxValue.CreateFromTensor("image", input)], ["logits"], run);
            token.ThrowIfCancellationRequested();
            return Decode(results.Single().AsTensor<float>());
        }
        finally { input.Buffer.Span.Clear(); resized.SetTo(Scalar.All(0)); gray.SetTo(Scalar.All(0)); image.SetTo(Scalar.All(0)); }
    }

    private static bool Digest(string? value) => value is { Length: 64 } &&
        value.All(c => c is >= '0' and <= '9' or >= 'a' and <= 'f');

    private static FileStream OpenBounded(string path, int maxBytes)
    {
        if (!File.Exists(path) || File.GetAttributes(path).HasFlag(FileAttributes.ReparsePoint))
            throw new OcrInputException("training_candidate_invalid_model");
        var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read);
        if (stream.Length <= 0 || stream.Length > maxBytes)
        {
            stream.Dispose();
            throw new OcrInputException("training_candidate_invalid_model");
        }
        return stream;
    }

    private static byte[] VerifiedBytes(string path, string? expected, int maxBytes, CancellationToken token)
    {
        token.ThrowIfCancellationRequested();
        if (!Digest(expected)) throw new OcrInputException("training_candidate_checksum_mismatch");
        using var stream = OpenBounded(path, maxBytes);
        var data = new byte[checked((int)stream.Length)];
        stream.ReadExactly(data);
        token.ThrowIfCancellationRequested();
        if (!Convert.ToHexString(SHA256.HashData(data)).Equals(expected, StringComparison.OrdinalIgnoreCase))
            throw new OcrInputException("training_candidate_checksum_mismatch");
        return data;
    }

    private static void VerifyCheckpoint(string path, string? expected, CancellationToken token)
    {
        token.ThrowIfCancellationRequested();
        if (!Digest(expected)) throw new OcrInputException("training_candidate_checksum_mismatch");
        using var stream = OpenBounded(path, MaxCheckpointBytes);
        var actual = Convert.ToHexString(SHA256.HashData(stream));
        token.ThrowIfCancellationRequested();
        if (!actual.Equals(expected, StringComparison.OrdinalIgnoreCase))
            throw new OcrInputException("training_candidate_checksum_mismatch");
    }

    private static void Require(bool condition)
    {
        if (!condition) throw new OcrInputException("training_candidate_invalid_model");
    }

    private static string RecognizePp(string path, byte[] model, string hash, ReadOnlyMemory<byte> bytes,
        MeterOcrRegion roi, JsonElement report, string? manifestSha256, CancellationToken token, bool locate)
    {
        var directory = Path.GetDirectoryName(path)!;
        Require(Path.GetFileName(path) == "recognition.onnx" &&
            Path.GetFileName(directory) is { Length: 32 } id && id.All(c => c is >= '0' and <= '9' or >= 'a' and <= 'f') &&
            !File.GetAttributes(directory).HasFlag(FileAttributes.ReparsePoint));
        var manifestBytes = VerifiedBytes(Path.Combine(directory, "manifest.json"), manifestSha256, MaxMetadataBytes, token);
        using var document = JsonDocument.Parse(manifestBytes);
        var manifest = document.RootElement;
        var files = manifest.GetProperty("files");
        Require(files.ValueKind == JsonValueKind.Object &&
            files.GetProperty("recognition.onnx").GetString() == hash);
        var reportBytes = VerifiedBytes(Path.Combine(directory, "report.json"), files.GetProperty("report.json").GetString(), MaxMetadataBytes, token);
        Require(JsonNode.DeepEquals(JsonNode.Parse(reportBytes), JsonNode.Parse(report.GetRawText())));
        VerifyCheckpoint(Path.Combine(directory, "best.pdparams"), files.GetProperty("best.pdparams").GetString(), token);

        // The status hash anchors the exact manifest, which in turn binds
        // the model, report and native checkpoint. Never load a candidate
        // merely because a locally editable report claims parity.
        foreach (var item in new[] { manifest, report })
        {
            Require(item.GetProperty("architecture").GetString() == PpArchitecture &&
                item.GetProperty("profile").GetString() == "mechanical-electricity" &&
                item.GetProperty("runId").GetString() == Path.GetFileName(directory) &&
                item.GetProperty("labelFormat").GetString() == "six-visible-digits-v1" &&
                item.GetProperty("runtimeEnabled").ValueKind == JsonValueKind.False &&
                item.GetProperty("pretrainedModel").GetString() == PpPretrainedModel &&
                item.GetProperty("pretrainedSha256").GetString() == PpPretrainedSha256 &&
                item.GetProperty("sourceRevision").GetString() == PpSourceRevision &&
                item.GetProperty("configSha256").GetString() == PpConfigSha256 &&
                item.GetProperty("dictionarySha256").GetString() == PpDictionarySha256 &&
                item.GetProperty("checkpointFormat").GetString() == PpCheckpointFormat);
        }
        Require(report.GetProperty("parityPassed").ValueKind == JsonValueKind.True &&
            report.GetProperty("modelSha256").GetString() == hash &&
            manifest.GetProperty("inputNormalization").GetString() == PpInputNormalization &&
            manifest.GetProperty("blankIndex").GetInt32() == 0 &&
            manifest.GetProperty("inputType").GetString() == "float32" &&
            manifest.GetProperty("outputType").GetString() == "probabilities" &&
            manifest.GetProperty("inputName").GetString() == "image" &&
            manifest.GetProperty("outputName").GetString() == "probabilities");
        var characters = manifest.GetProperty("characters").EnumerateArray().Select(c => c.GetString()!).ToArray();
        Require(characters.Length == 437 && characters[^1] == " " &&
            manifest.GetProperty("alphabet").GetString() == string.Concat(characters) &&
            characters.All(c => c is { Length: > 0 and <= 4 } && !c.Any(char.IsControl)) &&
            characters.Distinct(StringComparer.Ordinal).Count() == characters.Length &&
            "0123456789".All(d => characters.Contains(d.ToString(), StringComparer.Ordinal)));
        // The official pinned dictionary is UTF-8, 436 CRLF-terminated entries;
        // Paddle's CTC decoder appends the optional space as its final class.
        // Verify actual ordering and contents, not just the declared hash.
        var dictionaryBytes = Encoding.UTF8.GetBytes(string.Join("\r\n", characters.Take(436)) + "\r\n");
        Require(Convert.ToHexString(SHA256.HashData(dictionaryBytes)).Equals(PpDictionarySha256, StringComparison.OrdinalIgnoreCase));
        var inputShape = manifest.GetProperty("inputShape").EnumerateArray().Select(n => n.GetInt32()).ToArray();
        var outputShape = manifest.GetProperty("outputShape").EnumerateArray().Select(n => n.GetInt32()).ToArray();
        Require(inputShape.SequenceEqual(new[] { 1, 3, 48, 320 }) &&
            outputShape.SequenceEqual(new[] { 1, 40, 438 }));
        using var image = Cv2.ImDecode(bytes.Span, ImreadModes.Color);
        if (image.Empty() || (long)image.Width * image.Height > 12_000_000) throw new OcrInputException("corrupted_image");
        using var crop = new Mat(image, ImagePreprocessor.RegionRect(image.Size(), roi));
        using var located = locate ? LocatePpRegister(crop, token) : null;
        if (locate && located is null) { image.SetTo(Scalar.All(0)); return ""; }
        var input = PreparePpInput(located ?? crop);
        try
        {
            using var options = new Microsoft.ML.OnnxRuntime.SessionOptions { IntraOpNumThreads = 2, InterOpNumThreads = 1 };
            using var session = new InferenceSession(model, options);
            Require(session.InputMetadata.Count == 1 && session.InputMetadata.TryGetValue("image", out var metadata) &&
                metadata.ElementType == typeof(float) && metadata.Dimensions.SequenceEqual(inputShape) &&
                session.OutputMetadata.Count == 1 && session.OutputMetadata.TryGetValue("probabilities", out var outputMetadata) &&
                outputMetadata.ElementType == typeof(float) && outputMetadata.Dimensions.SequenceEqual(outputShape));
            using var run = new RunOptions();
            using var registration = token.Register(() => run.Terminate = true);
            token.ThrowIfCancellationRequested();
            using var results = session.Run([NamedOnnxValue.CreateFromTensor("image", input)], ["probabilities"], run);
            token.ThrowIfCancellationRequested();
            var logits = results.Single().AsTensor<float>();
            Require(logits.Dimensions.ToArray().SequenceEqual(outputShape));
            return DecodePp(logits, characters);
        }
        finally { input.Buffer.Span.Clear(); image.SetTo(Scalar.All(0)); }
    }

    // Same bounded geometric crop as the offline diagnostic. No full-ROI
    // fallback: a serial number or incomplete wheel row is not a reading.
    internal static Mat? LocatePpRegister(Mat crop, CancellationToken token)
    {
        using var gray = new Mat();
        Cv2.CvtColor(crop, gray, ColorConversionCodes.BGR2GRAY);
        var row = LabMechanicalWheelReader.Locate(gray, out var ambiguous, crop);
        if (row is null && !ambiguous)
        {
            var candidates = new List<LabMechanicalWheelReader.Row>();
            using var clahe = Cv2.CreateCLAHE(3, new Size(8, 4));
            using var enhanced = new Mat();
            clahe.Apply(gray, enhanced);
            Add(enhanced);
            foreach (var gamma in new[] { .65, 1.6 })
            {
                token.ThrowIfCancellationRequested();
                using var lut = Mat.FromArray(Enumerable.Range(0, 256)
                    .Select(v => (byte)Math.Clamp((int)Math.Round(255 * Math.Pow(v / 255d, gamma)), 0, 255)).ToArray());
                using var adjusted = new Mat();
                Cv2.LUT(gray, lut, adjusted);
                Add(adjusted);
            }
            if (candidates.Count >= 2 && candidates.All(c => IoU(c.Bounds, candidates[0].Bounds) >= .8))
                row = candidates[0];
            void Add(Mat variant)
            {
                token.ThrowIfCancellationRequested();
                var found = LabMechanicalWheelReader.Locate(variant, out var uncertain, crop);
                if (found is not null && !uncertain) candidates.Add(found);
            }
        }
        token.ThrowIfCancellationRequested();
        if (row is null) return null;
        var b = row.Bounds;
        var margin = Math.Max(2, b.Height / 8);
        var left = Math.Max(0, b.Left - margin);
        var top = Math.Max(0, b.Top - margin);
        var right = Math.Min(crop.Width, b.Right + margin);
        var bottom = Math.Min(crop.Height, b.Bottom + margin);
        return new Mat(crop, new Rect(left, top, right - left, bottom - top));

        static double IoU(Rect a, Rect b)
        {
            var overlap = a.Intersect(b);
            var area = (double)overlap.Width * overlap.Height;
            return area / (a.Width * (double)a.Height + b.Width * (double)b.Height - area);
        }
    }

    // Official PP recognition resize: fixed height, ceil proportional
    // width capped at 320, BGR CHW, zero padding after normalization.
    internal static DenseTensor<float> PreparePpInput(Mat crop)
    {
        Require(!crop.Empty() && crop.Type() == MatType.CV_8UC3);
        var width = Math.Clamp((int)Math.Ceiling(48d * crop.Width / crop.Height), 1, 320);
        using var resized = new Mat();
        Cv2.Resize(crop, resized, new Size(width, 48), 0, 0, InterpolationFlags.Linear);
        var tensor = new DenseTensor<float>(new[] { 1, 3, 48, 320 });
        try
        {
            for (var y = 0; y < 48; y++)
                for (var x = 0; x < width; x++)
                {
                    var pixel = resized.At<Vec3b>(y, x);
                    tensor[0, 0, y, x] = (pixel.Item0 / 255f - .5f) / .5f;
                    tensor[0, 1, y, x] = (pixel.Item1 / 255f - .5f) / .5f;
                    tensor[0, 2, y, x] = (pixel.Item2 / 255f - .5f) / .5f;
                }
            return tensor;
        }
        finally { resized.SetTo(Scalar.All(0)); }
    }

    // Preserve the full official dictionary and every actual argmax symbol.
    // The controller validates the six-digit profile; it must not obtain a
    // plausible reading by silently deleting non-numeric model output.
    internal static string DecodePp(Tensor<float> logits, IReadOnlyList<string> characters)
    {
        var shape = logits.Dimensions.ToArray();
        Require(shape.Length == 3 && shape[0] == 1 && shape[1] is >= 1 and <= 320 && shape[2] == characters.Count + 1);
        var text = new StringBuilder();
        var previous = 0;
        for (var t = 0; t < shape[1]; t++)
        {
            var best = 0;
            for (var c = 0; c < shape[2]; c++)
            {
                Require(float.IsFinite(logits[0, t, c]));
                if (logits[0, t, c] > logits[0, t, best]) best = c;
            }
            if (best != 0 && best != previous) text.Append(characters[best - 1]);
            previous = best;
        }
        return text.ToString();
    }

    internal static string Decode(Tensor<float> logits)
    {
        if (!logits.Dimensions.ToArray().SequenceEqual(new[] { 1, 80, 12 })) throw new OcrInputException("training_candidate_invalid_model");
        var text = new StringBuilder();
        var previous = 0;
        for (var t = 0; t < 80; t++)
        {
            var best = 0;
            for (var c = 0; c < 12; c++)
            {
                if (!float.IsFinite(logits[0, t, c])) throw new OcrInputException("training_candidate_invalid_model");
                if (logits[0, t, c] > logits[0, t, best]) best = c;
            }
            if (best != 0 && best != previous) text.Append(Alphabet[best - 1]);
            previous = best;
        }
        return text.ToString();
    }
}
