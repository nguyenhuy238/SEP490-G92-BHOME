using System.Diagnostics;
using BHome.Application.Storage;
using BHome.Infrastructure.Storage;
using Microsoft.Extensions.Logging.Abstractions;
using OpenCvSharp;
using Xunit.Abstractions;

namespace BHome.Infrastructure.UnitTests.Storage;

public sealed class ImageVariantDeliveryTests(ITestOutputHelper output)
{
    private const string Key = "images/locations/synthetic/tasks/task/file";

    private sealed class Storage(byte[] content) : IObjectStorage
    {
        public int Gets;
        public int Stats;
        public bool Missing;
        public Task PutAsync(string key, Stream source, long length, string contentType, CancellationToken token) => throw new NotSupportedException();
        public async Task CopyToAsync(string key, Stream destination, CancellationToken token)
        {
            Interlocked.Increment(ref Gets);
            if (Missing) throw new PrivateObjectNotFoundException();
            await destination.WriteAsync(content, token);
        }
        public Task EnsureExistsAsync(string key, CancellationToken token)
        {
            Interlocked.Increment(ref Stats);
            if (Missing) throw new PrivateObjectNotFoundException();
            return Task.CompletedTask;
        }
        public Task DeleteAsync(string key, CancellationToken token) { Missing = true; return Task.CompletedTask; }
        public AuthorizedImageSource Source(string key = Key) => new(key, "image/jpeg", (destination, token) => CopyToAsync(key, destination, token));
    }

    private static byte[] Synthetic()
    {
        using var image = new Mat(1800, 2400, MatType.CV_8UC3);
        Cv2.Randu(image, Scalar.All(0), Scalar.All(255));
        Cv2.ImEncode(".jpg", image, out var original, new ImageEncodingParam(ImwriteFlags.JpegQuality, 95));
        return original;
    }

    [Fact]
    public async Task ThumbnailAndPreviewBoundDimensionsAndReduceTrafficWithoutChangingOriginal()
    {
        var original = Synthetic();
        var originalHash = System.Security.Cryptography.SHA256.HashData(original);
        var storage = new Storage(original);
        using var delivery = new ImageVariantDelivery(storage, NullLogger<ImageVariantDelivery>.Instance);
        var clock = Stopwatch.StartNew();
        var thumbnail = await delivery.ReadAsync(storage.Source(), "thumbnail", default);
        var coldMs = clock.Elapsed.TotalMilliseconds;
        clock.Restart();
        var cached = await delivery.ReadAsync(storage.Source(), "thumbnail", default);
        var warmMs = clock.Elapsed.TotalMilliseconds;
        var preview = await delivery.ReadAsync(storage.Source(), "preview", default);
        using var small = Cv2.ImDecode(thumbnail, ImreadModes.Color);
        using var large = Cv2.ImDecode(preview, ImreadModes.Color);
        Assert.Equal((480, 360), (small.Width, small.Height));
        Assert.Equal((1280, 960), (large.Width, large.Height));
        Assert.True(thumbnail.Length < preview.Length && preview.Length < original.Length);
        Assert.Equal(thumbnail, cached);
        Assert.Equal(2, storage.Gets);
        Assert.Equal(1, storage.Stats);
        Assert.Equal(originalHash, System.Security.Cryptography.SHA256.HashData(original));
        output.WriteLine($"Synthetic 2400x1800: original={original.Length} bytes, thumbnail={thumbnail.Length} bytes, preview={preview.Length} bytes; cold={coldMs:F2} ms, cached={warmMs:F2} ms (in-memory storage, not network latency).");
    }

    [Fact]
    public async Task WarmupUsesSameCacheAndDeletedSourceCannotServeCachedDerivative()
    {
        var original = Synthetic();
        var storage = new Storage(original);
        using var delivery = new ImageVariantDelivery(storage, NullLogger<ImageVariantDelivery>.Instance);
        await delivery.WarmAsync(Key, original, default);
        var results = await Task.WhenAll(Enumerable.Range(0, 5).Select(_ => delivery.ReadAsync(storage.Source(), "thumbnail", default)));
        Assert.All(results, bytes => Assert.Equal(results[0], bytes));
        Assert.Equal(0, storage.Gets);
        Assert.Equal(5, storage.Stats);
        await storage.DeleteAsync(Key, default);
        await Assert.ThrowsAsync<PrivateObjectNotFoundException>(() => delivery.ReadAsync(storage.Source(), "thumbnail", default));
    }

    [Fact]
    public async Task OlderKeysStayReadableButDoNotReuseObjectCache()
    {
        var storage = new Storage(Synthetic());
        using var delivery = new ImageVariantDelivery(storage, NullLogger<ImageVariantDelivery>.Instance);
        var source = storage.Source("legacy/evidence/file");
        var first = await delivery.ReadAsync(source, "thumbnail", default);
        var second = await delivery.ReadAsync(source, "thumbnail", default);
        Assert.Equal(first, second);
        Assert.Equal(2, storage.Gets);
        Assert.Equal(0, storage.Stats);
    }

    [Fact]
    public async Task BufferedVariantsUseExactContentAndNeverUseAnOldObjectIdAfterCorrection()
    {
        var original = Synthetic();
        var storage = new Storage(original);
        using var delivery = new ImageVariantDelivery(storage, NullLogger<ImageVariantDelivery>.Instance);
        using var source = new MemoryStream();
        await source.WriteAsync(original);
        var first = await delivery.RenderVerifiedAsync(source, "thumbnail", default);
        using var corrected = new Mat(1200, 1600, MatType.CV_8UC3, Scalar.All(40));
        Cv2.ImEncode(".jpg", corrected, out var newImage);
        using var replacement = new MemoryStream();
        await replacement.WriteAsync(newImage);
        var second = await delivery.RenderVerifiedAsync(replacement, "thumbnail", default);
        Assert.NotEqual(first, second);
        Assert.Equal(0, storage.Gets);
        Assert.Equal(0, storage.Stats);
    }

    [Fact]
    public void ImageBufferIsBoundedAndClearsPrivateBytesOnDisposal()
    {
        using var buffer = new BoundedImageBuffer();
        buffer.Write([1, 2, 3]);
        var underlying = buffer.GetBuffer();
        Assert.Throws<BHome.Application.Ocr.OcrInputException>(() => buffer.SetLength(BoundedImageBuffer.MaximumBytes + 1));
        buffer.Dispose();
        Assert.All(underlying.Take(3), value => Assert.Equal(0, value));
    }
}
