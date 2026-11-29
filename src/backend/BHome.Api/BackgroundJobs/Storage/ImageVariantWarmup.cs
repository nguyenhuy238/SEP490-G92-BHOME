using System.Security.Cryptography;
using System.Threading.Channels;

namespace BHome.Infrastructure.Storage;

// Best-effort pre-generation. The queue owns its bounded temporary copy and
// never extends upload latency with a second MinIO download.
public sealed class ImageVariantWarmupQueue
{
    internal sealed record Work(string Key, byte[] Bytes);
    private readonly Channel<Work> pending = Channel.CreateBounded<Work>(new BoundedChannelOptions(4)
    {
        FullMode = BoundedChannelFullMode.Wait,
        SingleReader = true,
        SingleWriter = false
    });
    private readonly SemaphoreSlim slots = new(4, 4);

    public void TryEnqueue(string key, Stream content, long length, string type)
    {
        // Explicitly exclude identity/CCCD, residence documents, signing and
        // financial proof. Do not pre-generate any arbitrary image-like upload.
        if (type is not ("image/jpeg" or "image/png") || length is < 65536 or > 5 * 1024 * 1024 ||
            content is not MemoryStream memory || !Eligible(key) || !slots.Wait(0)) return;
        byte[]? bytes = null;
        var accepted = false;
        try
        {
            if (memory.Length != length) return;
            bytes = memory.ToArray();
            accepted = pending.Writer.TryWrite(new(key, bytes));
        }
        catch (ObjectDisposedException) { /* Optional warmup must never fail a completed upload. */ }
        finally
        {
            if (!accepted)
            {
                if (bytes is not null) CryptographicOperations.ZeroMemory(bytes);
                slots.Release();
            }
        }
    }

    private static bool Eligible(string key)
    {
        var parts = key.Split('/');
        if (parts.Length < 5 || parts[0] != "images" || parts[1] != "locations") return false;
        // images/locations/{location}/[rooms/{room}/]{category}/{resource}/{file}
        var categoryIndex = parts[3] == "rooms" ? 5 : 3;
        return parts.Length > categoryIndex && parts[categoryIndex] is
            "tasks" or "incidents" or "meters" or "move-in" or "move-out" or "public-photos" or "setup";
    }

    internal IAsyncEnumerable<Work> ReadAsync(CancellationToken token) => pending.Reader.ReadAllAsync(token);
    internal void Release(Work work)
    {
        CryptographicOperations.ZeroMemory(work.Bytes);
        slots.Release();
    }
    internal void Complete()
    {
        pending.Writer.TryComplete();
        while (pending.Reader.TryRead(out var work)) Release(work);
    }
}

internal sealed class ImageVariantWarmup(ImageVariantWarmupQueue queue, ImageVariantDelivery delivery,
    ILogger<ImageVariantWarmup> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        try
        {
            await foreach (var work in queue.ReadAsync(stoppingToken))
            {
                try { await delivery.WarmAsync(work.Key, work.Bytes, stoppingToken); }
                catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { }
                catch (Exception exception) { logger.LogDebug("Image variant warmup failed ({ErrorType})", exception.GetType().Name); }
                finally { queue.Release(work); }
            }
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { }
        finally { queue.Complete(); }
    }
}
