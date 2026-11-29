using System.Security.Cryptography;
using System.Buffers;
using BHome.Application.Contracts;

namespace BHome.Application.Storage;

// Shared mechanics only. Calling services remain responsible for resource-level
// authorization, object keys, idempotency, retention and financial transitions.
public sealed record PrivateImageContent(byte[] Bytes, string ContentType, string Sha256)
{
    public int Length => Bytes.Length;
}

public sealed class PrivateImageTooLargeException : Exception { }
public sealed class PrivateImageIntegrityException : Exception { }

public static class PrivateImageEvidence
{
    public const int MaximumBytes = 5 * 1024 * 1024;

    public static async Task<PrivateImageContent> ReadValidatedAsync(Stream input, IContractImageValidator images,
        CancellationToken token)
    {
        var bytes = await ReadBoundedAsync(input, token);
        try
        {
            // The validator uses decoded bytes, not a user-supplied MIME header.
            var type = images.Validate(bytes);
            return new(bytes, type, Convert.ToHexString(SHA256.HashData(bytes)));
        }
        catch
        {
            CryptographicOperations.ZeroMemory(bytes);
            throw;
        }
    }

    private static async Task<byte[]> ReadBoundedAsync(Stream input, CancellationToken token)
    {
        // ASP.NET form-file streams expose their exact remaining length. Read
        // directly into the validator's byte array; non-seekable streams retain
        // a bounded fallback rather than trusting request Content-Length.
        if (input.CanSeek)
        {
            var remaining = input.Length - input.Position;
            if (remaining > MaximumBytes) throw new PrivateImageTooLargeException();
            if (remaining >= 0)
            {
                var bytes = new byte[(int)remaining];
                try
                {
                    await input.ReadExactlyAsync(bytes, token);
                    var extra = new byte[1];
                    if (await input.ReadAsync(extra, token) != 0)
                        throw new PrivateImageTooLargeException();
                    return bytes;
                }
                catch
                {
                    CryptographicOperations.ZeroMemory(bytes);
                    throw;
                }
            }
        }
        using var buffer = new MemoryStream();
        var block = ArrayPool<byte>.Shared.Rent(81920);
        try
        {
            while (true)
            {
                var count = await input.ReadAsync(block.AsMemory(0, 81920), token);
                if (count == 0) break;
                if (buffer.Length + count > MaximumBytes) throw new PrivateImageTooLargeException();
                await buffer.WriteAsync(block.AsMemory(0, count), token);
            }
            return buffer.ToArray();
        }
        finally
        {
            ArrayPool<byte>.Shared.Return(block, clearArray: true);
            CryptographicOperations.ZeroMemory(buffer.GetBuffer().AsSpan(0, checked((int)buffer.Length)));
        }
    }

    public static async Task PutVerifiedAsync(IObjectStorage storage, string objectKey, PrivateImageContent image,
        CancellationToken token)
    {
        using var source = new MemoryStream(image.Bytes, writable: false);
        await storage.PutAsync(objectKey, source, image.Length, image.ContentType, token);
        await CopyVerifiedAsync(storage, objectKey, image.Length, image.Sha256, Stream.Null, token);
    }

    public static async Task CopyVerifiedAsync(IObjectStorage storage, string objectKey, long length, string sha256,
        Stream output, CancellationToken token, StringComparison comparison = StringComparison.OrdinalIgnoreCase)
    {
        if (length < 0) throw new PrivateImageIntegrityException();
        // Verification-only writes need no image-sized buffer. Downloads to a
        // caller still buffer until integrity is verified, so corrupt bytes
        // cannot escape to the HTTP response.
        using var buffer = ReferenceEquals(output, Stream.Null) ? null : new MemoryStream();
        using var sink = new EvidenceHashSink(length, buffer);
        try
        {
            await storage.CopyToAsync(objectKey, sink, token);
            if (sink.Length != length ||
                !string.Equals(sink.FinishHash(), sha256, comparison))
                throw new PrivateImageIntegrityException();
            if (buffer is not null)
            {
                buffer.Position = 0;
                await buffer.CopyToAsync(output, token);
            }
        }
        finally
        {
            if (buffer is not null)
                CryptographicOperations.ZeroMemory(buffer.GetBuffer().AsSpan(0, checked((int)buffer.Length)));
        }
    }

    private sealed class EvidenceHashSink(long expectedLength, MemoryStream? buffer) : Stream
    {
        private readonly IncrementalHash hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        private long length;
        public string FinishHash() => Convert.ToHexString(hash.GetHashAndReset());
        public override bool CanRead => false;
        public override bool CanSeek => false;
        public override bool CanWrite => true;
        public override long Length => length;
        public override long Position { get => length; set => throw new NotSupportedException(); }
        public override void Flush() { }
        public override int Read(byte[] bytes, int offset, int count) => throw new NotSupportedException();
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();
        public override void Write(byte[] bytes, int offset, int count) => Write(bytes.AsSpan(offset, count));
        public override void Write(ReadOnlySpan<byte> bytes)
        {
            // A provider callback must finish normally so a length mismatch
            // is reported as integrity failure, not as an SDK transport error.
            if (bytes.Length <= expectedLength - length)
            {
                hash.AppendData(bytes);
                buffer?.Write(bytes);
            }
            length = checked(length + bytes.Length);
        }
        public override ValueTask WriteAsync(ReadOnlyMemory<byte> bytes, CancellationToken token = default)
        {
            token.ThrowIfCancellationRequested();
            Write(bytes.Span);
            return ValueTask.CompletedTask;
        }
        public override Task WriteAsync(byte[] bytes, int offset, int count, CancellationToken token)
            => WriteAsync(bytes.AsMemory(offset, count), token).AsTask();
        protected override void Dispose(bool disposing)
        {
            if (disposing) hash.Dispose();
            base.Dispose(disposing);
        }
    }
}
