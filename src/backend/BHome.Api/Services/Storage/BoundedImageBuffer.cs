using System.Security.Cryptography;
using BHome.Application.Ocr;

namespace BHome.Application.Storage;

// Existing photo endpoints accept at most 20 MiB. Bound downloaded content as
// well, even if an object was accidentally replaced with a larger one.
internal sealed class BoundedImageBuffer : MemoryStream
{
    public const int MaximumBytes = 20 * 1024 * 1024;

    private void RequireCapacity(int count)
    {
        if (Position > MaximumBytes - (long)count) throw new OcrInputException("image_too_large");
    }
    public override void Write(byte[] buffer, int offset, int count)
    { RequireCapacity(count); base.Write(buffer, offset, count); }
    public override void Write(ReadOnlySpan<byte> buffer)
    { RequireCapacity(buffer.Length); base.Write(buffer); }
    public override void WriteByte(byte value)
    { RequireCapacity(1); base.WriteByte(value); }
    public override void SetLength(long value)
    {
        if (value > MaximumBytes) throw new OcrInputException("image_too_large");
        base.SetLength(value);
    }
    public override Task WriteAsync(byte[] buffer, int offset, int count, CancellationToken token)
    {
        token.ThrowIfCancellationRequested();
        Write(buffer, offset, count);
        return Task.CompletedTask;
    }
    public override ValueTask WriteAsync(ReadOnlyMemory<byte> buffer, CancellationToken token = default)
    {
        token.ThrowIfCancellationRequested();
        Write(buffer.Span);
        return ValueTask.CompletedTask;
    }
    protected override void Dispose(bool disposing)
    {
        if (disposing && TryGetBuffer(out var bytes))
            CryptographicOperations.ZeroMemory(bytes.AsSpan());
        base.Dispose(disposing);
    }
}
