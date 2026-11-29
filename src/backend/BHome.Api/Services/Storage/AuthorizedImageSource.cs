namespace BHome.Application.Storage;

// Construct only after existing resource-level authorization; never bind from
// an HTTP request. The callback preserves the subsystem's storage read timeout.
public sealed record AuthorizedImageSource(string Key, string ContentType,
    Func<Stream, CancellationToken, Task> CopyAsync);
