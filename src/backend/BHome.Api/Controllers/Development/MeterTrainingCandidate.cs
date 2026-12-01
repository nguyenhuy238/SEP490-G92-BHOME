using System.Security.Cryptography;
using System.Text;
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

    internal static async Task<string> Predict(string model, string expectedHash, ReadOnlyMemory<byte> image, MeterOcrRegion roi, CancellationToken token)
    {
        if (!await Slot.WaitAsync(0, token)) throw new OcrInputException("training_candidate_busy");
        try
        {
            using var deadline = CancellationTokenSource.CreateLinkedTokenSource(token);
            deadline.CancelAfter(TimeSpan.FromSeconds(15));
            return await Task.Run(() => Recognize(model, expectedHash, image, roi, deadline.Token), deadline.Token);
        }
        catch (OperationCanceledException) when (!token.IsCancellationRequested) { throw new OcrInputException("training_candidate_timeout"); }
        catch (OnnxRuntimeException) { throw new OcrInputException("training_candidate_invalid_model"); }
        finally { Slot.Release(); }
    }

    private static string Recognize(string path, string hash, ReadOnlyMemory<byte> bytes, MeterOcrRegion roi, CancellationToken token)
    {
        token.ThrowIfCancellationRequested();
        var model = File.ReadAllBytes(path);
        if (model.Length > 64 * 1024 * 1024 || !Convert.ToHexString(SHA256.HashData(model)).Equals(hash, StringComparison.OrdinalIgnoreCase))
            throw new OcrInputException("training_candidate_checksum_mismatch");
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
