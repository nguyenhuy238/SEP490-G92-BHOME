using System.Diagnostics;
using System.Security.Cryptography;
using BHome.Application.Ocr;
using BHome.Application.Storage;
using BHome.Infrastructure.Ocr;
using Microsoft.Extensions.Caching.Memory;
using OpenCvSharp;

namespace BHome.Infrastructure.Storage;

// Only derived images are cached. Every caller must resolve the source through
// its existing resource authorization before using this service.
public sealed class ImageVariantDelivery(IObjectStorage storage, ILogger<ImageVariantDelivery> logger) : IDisposable
{
    public const int ThumbnailEdge = 480;
    public const int PreviewEdge = 1280;
    private const int MaxBytes = BoundedImageBuffer.MaximumBytes;
    private readonly MemoryCache cache = new(new MemoryCacheOptions { SizeLimit = 64 * 1024 * 1024 });
    private readonly SemaphoreSlim processors = new(2);
    private readonly SemaphoreSlim readSlots = new(4);
    // Fixed stripes bound synchronization overhead; independent images can run concurrently.
    private readonly SemaphoreSlim[] stripes = Enumerable.Range(0, 64).Select(_ => new SemaphoreSlim(1)).ToArray();

    public static bool IsVariant(string? variant) => variant is "thumbnail" or "preview";

    internal async Task WarmAsync(string objectKey, byte[] bytes, CancellationToken token)
    {
        using var source = new MemoryStream(bytes, 0, bytes.Length, false, true);
        var gate = Gate("object:" + objectKey);
        await gate.WaitAsync(token);
        try
        {
            var thumbnailKey = "object:" + objectKey + ":thumbnail";
            var previewKey = "object:" + objectKey + ":preview";
            if (cache.TryGetValue<byte[]>(thumbnailKey, out _) && cache.TryGetValue<byte[]>(previewKey, out _)) return;
            await processors.WaitAsync(token);
            try
            {
                var result = await Task.Run(() =>
                {
                    using var image = Decode(source, token);
                    return (Thumbnail: Encode(image, ThumbnailEdge, 78, token), Preview: Encode(image, PreviewEdge, 88, token));
                }, token);
                Remember(thumbnailKey, result.Thumbnail);
                Remember(previewKey, result.Preview);
                // Verified routes still authorize and hash the original before
                // using this content-keyed derivative. No cached authorization.
                if (objectKey.Contains("/move-in/", StringComparison.Ordinal) ||
                    objectKey.Contains("/move-out/", StringComparison.Ordinal) ||
                    objectKey.Contains("/meters/", StringComparison.Ordinal))
                {
                    var hash = Convert.ToHexString(SHA256.HashData(bytes));
                    Remember("content:" + hash + ":thumbnail", result.Thumbnail);
                    Remember("content:" + hash + ":preview", result.Preview);
                }
            }
            finally { processors.Release(); }
        }
        finally { gate.Release(); }
    }

    private SemaphoreSlim Gate(string key) => stripes[(int)((uint)StringComparer.Ordinal.GetHashCode(key) % (uint)stripes.Length)];

    public async Task<byte[]> ReadAsync(AuthorizedImageSource sourceImage, string variant, CancellationToken token)
    {
        var objectKey = sourceImage.Key;
        ArgumentException.ThrowIfNullOrEmpty(objectKey);
        using var deadline = CancellationTokenSource.CreateLinkedTokenSource(token);
        deadline.CancelAfter(TimeSpan.FromSeconds(30));
        token = deadline.Token;
        var key = "object:" + objectKey + ":" + variant;
        var gate = Gate("object:" + objectKey);
        await gate.WaitAsync(token);
        try
        {
            var immutable = objectKey.StartsWith("images/", StringComparison.Ordinal);
            if (immutable && cache.TryGetValue<byte[]>(key, out var cached) && cached is not null)
            {
                // Never serve a cached derivative of an object that has been deleted.
                await storage.EnsureExistsAsync(objectKey, token);
                return cached;
            }
            await readSlots.WaitAsync(token);
            try
            {
                using var source = new BoundedImageBuffer();
                await sourceImage.CopyAsync(source, token);
                var rendered = await RenderAsync(source, variant, token);
                if (immutable) Remember(key, rendered);
                return rendered;
            }
            finally { readSlots.Release(); }
        }
        finally { gate.Release(); }
    }

    // Used for contracts and financial evidence AFTER the existing full source
    // authorization and integrity verification. Never cache a verification result.
    public async Task<byte[]> RenderVerifiedAsync(MemoryStream source, string variant, CancellationToken token)
    {
        ValidateLength(source);
        var hash = Convert.ToHexString(SHA256.HashData(source.GetBuffer().AsSpan(0, (int)source.Length)));
        var key = "content:" + hash + ":" + variant;
        var gate = Gate(key);
        await gate.WaitAsync(token);
        try
        {
            if (cache.TryGetValue<byte[]>(key, out var cached) && cached is not null) return cached;
            var rendered = await RenderAsync(source, variant, token);
            Remember(key, rendered);
            return rendered;
        }
        finally { gate.Release(); }
    }

    private void Remember(string key, byte[] bytes) => cache.Set(key, bytes,
        new MemoryCacheEntryOptions { Size = bytes.LongLength, AbsoluteExpirationRelativeToNow = TimeSpan.FromMinutes(5) });

    private static void ValidateLength(MemoryStream source)
    {
        if (source.Length is < 1 or > MaxBytes) throw new OcrInputException("image_too_large");
    }

    private async Task<byte[]> RenderAsync(MemoryStream source, string variant, CancellationToken token)
    {
        ValidateLength(source);
        var edge = variant switch
        {
            "thumbnail" => ThumbnailEdge,
            "preview" => PreviewEdge,
            _ => throw new ArgumentOutOfRangeException(nameof(variant))
        };
        await processors.WaitAsync(token);
        var started = Stopwatch.GetTimestamp();
        try
        {
            // Run native CPU work outside the asynchronous I/O continuation.
            return await Task.Run(() => Render(source, edge, variant == "thumbnail" ? 78 : 88, token), token);
        }
        finally
        {
            processors.Release();
            logger.LogDebug("Image variant {Variant} processed in {ElapsedMs} ms", variant, Stopwatch.GetElapsedTime(started).TotalMilliseconds);
        }
    }

    private static byte[] Render(MemoryStream source, int edge, int quality, CancellationToken token)
    {
        using var image = Decode(source, token);
        return Encode(image, edge, quality, token);
    }

    private static Mat Decode(MemoryStream source, CancellationToken token)
    {
        ValidateLength(source);
        token.ThrowIfCancellationRequested();
        var content = source.GetBuffer().AsSpan(0, (int)source.Length);
        // Reuse the existing bounded JPEG/PNG header validator. This does not
        // change the OCR pipeline, the source pixels or the recorded evidence.
        ImagePreprocessor.ValidateHeader(content, MaxBytes, 12_000_000);
        var image = Cv2.ImDecode(content, ImreadModes.Color);
        if (image.Empty()) { image.Dispose(); throw new OcrInputException("corrupted_image"); }
        return image;
    }

    private static byte[] Encode(Mat image, int edge, int quality, CancellationToken token)
    {
        using var resized = new Mat();
        var scale = Math.Min(1d, (double)edge / Math.Max(image.Width, image.Height));
        var result = image;
        if (scale < 1)
        {
            Cv2.Resize(image, resized, new Size(Math.Max(1, (int)Math.Round(image.Width * scale)),
                Math.Max(1, (int)Math.Round(image.Height * scale))), 0, 0, InterpolationFlags.Area);
            result = resized;
        }
        token.ThrowIfCancellationRequested();
        Cv2.ImEncode(".jpg", result, out var bytes, new ImageEncodingParam(ImwriteFlags.JpegQuality, quality));
        if (bytes.Length == 0) throw new OcrInputException("corrupted_image");
        return bytes;
    }

    public void Dispose()
    {
        cache.Dispose();
        processors.Dispose();
        readSlots.Dispose();
        foreach (var stripe in stripes) stripe.Dispose();
    }
}
