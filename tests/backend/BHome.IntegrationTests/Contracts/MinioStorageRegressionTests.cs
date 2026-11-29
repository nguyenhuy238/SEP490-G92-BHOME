using BHome.Application.Common;
using BHome.Application.Storage;
using BHome.Infrastructure.Storage;
using DotNet.Testcontainers.Builders;
using DotNet.Testcontainers.Containers;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Minio;
using Minio.DataModel.Args;

namespace BHome.IntegrationTests.Contracts;

[Trait("Category", "Docker")]
public sealed class MinioStorageRegressionTests : IAsyncLifetime
{
    private readonly string password = Convert.ToBase64String(System.Security.Cryptography.RandomNumberGenerator.GetBytes(32));
    private IContainer container = null!;
    private MinioObjectStorage storage = null!;
    private readonly StorageLog logger = new();
    public async Task InitializeAsync()
    {
        container = new ContainerBuilder("bhome/minio-local:2025-10-15")
            .WithEnvironment("MINIO_ROOT_USER", "synthetic-test").WithEnvironment("MINIO_ROOT_PASSWORD", password)
            .WithCommand("server", "/data").WithPortBinding(9000, true)
            .WithWaitStrategy(Wait.ForUnixContainer().UntilHttpRequestIsSucceeded(r => r.ForPort(9000).ForPath("/minio/health/live"))).Build();
        await container.StartAsync();
        var endpoint = $"{container.Hostname}:{container.GetMappedPublicPort(9000)}";
        using var client = new MinioClient().WithEndpoint(endpoint).WithCredentials("synthetic-test", password).Build();
        await client.MakeBucketAsync(new MakeBucketArgs().WithBucket("storage-regression"));
        storage = new(Options.Create(new ObjectStorageOptions
        { Endpoint = endpoint, AccessKey = "synthetic-test", SecretKey = password, Bucket = "storage-regression", UseSsl = false }), logger);
    }
    public async Task DisposeAsync()
    {
        storage?.Dispose();
        await container.DisposeAsync();
    }

    [Fact]
    public async Task PrivateBytesRoundTripAndMissingObjectIsExplicit()
    {
        var bytes = "%PDF-synthetic-private-storage"u8.ToArray();
        using var input = new MemoryStream(bytes);
        await storage.PutAsync("synthetic.pdf", input, bytes.Length, "application/pdf", default);
        await storage.EnsureExistsAsync("synthetic.pdf", default);
        using var output = new MemoryStream();
        await storage.CopyToAsync("synthetic.pdf", output, default);
        Assert.Equal(bytes, output.ToArray());
        var missing = await Assert.ThrowsAsync<PrivateObjectNotFoundException>(() => storage.CopyToAsync("missing.pdf", output, default));
        // Existing draft generation deliberately catches FileNotFoundException to regenerate a missing draft.
        Assert.IsAssignableFrom<FileNotFoundException>(missing);
        await Assert.ThrowsAsync<PrivateObjectNotFoundException>(() => storage.EnsureExistsAsync("missing.pdf", default));
    }

    [Fact]
    public async Task SharedClientSupportsConcurrentPrivateReads()
    {
        var bytes = System.Security.Cryptography.RandomNumberGenerator.GetBytes(128 * 1024);
        using var input = new MemoryStream(bytes);
        await storage.PutAsync("concurrent-private.jpg", input, bytes.Length, "image/jpeg", default);

        var downloads = await Task.WhenAll(Enumerable.Range(0, 8).Select(async _ =>
        {
            using var output = new MemoryStream();
            await storage.CopyToAsync("concurrent-private.jpg", output, default);
            return output.ToArray();
        }));

        Assert.All(downloads, downloaded => Assert.Equal(bytes, downloaded));
    }

    [Fact]
    public async Task OfflineStorageCannotReportSuccessfulUploadOrEmptyDownload()
    {
        await container.StopAsync();
        using var input = new MemoryStream("synthetic"u8.ToArray());
        using var output = new MemoryStream();
        await Assert.ThrowsAsync<IntegrationUnavailableException>(() => storage.PutAsync("offline.pdf", input, input.Length, "application/pdf", default));
        await Assert.ThrowsAsync<IntegrationUnavailableException>(() => storage.CopyToAsync("offline.pdf", output, default));
        await Assert.ThrowsAsync<IntegrationUnavailableException>(() => storage.EnsureExistsAsync("offline.pdf", default));
        Assert.Equal(0, output.Length);
        Assert.Contains(logger.Messages, message => message.StartsWith("Object storage upload", StringComparison.Ordinal));
        Assert.All(logger.Messages, message =>
        {
            Assert.DoesNotContain(password, message);
            Assert.DoesNotContain("offline.pdf", message);
            Assert.DoesNotContain("synthetic-test", message);
        });
    }

    private sealed class StorageLog : ILogger<MinioObjectStorage>
    {
        public System.Collections.Concurrent.ConcurrentQueue<string> Messages { get; } = new();
        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
        public bool IsEnabled(LogLevel logLevel) => true;
        public void Log<TState>(LogLevel level, EventId id, TState state, Exception? exception, Func<TState, Exception?, string> formatter)
        {
            Assert.Null(exception);
            Messages.Enqueue(formatter(state, exception));
        }
    }
}
