namespace BHome.Application.Storage;

// Keys and access decisions belong to the application, never accept arbitrary caller-selected keys.
public interface IObjectStorage
{
    Task PutAsync(string key, Stream content, long length, string contentType, CancellationToken cancellationToken);
    Task CopyToAsync(string key, Stream destination, CancellationToken cancellationToken);
    // Throw if the object is missing/unavailable. Default keeps legacy storage adapters compatible.
    Task EnsureExistsAsync(string key, CancellationToken cancellationToken) =>
        CopyToAsync(key, Stream.Null, cancellationToken);
    Task DeleteAsync(string key, CancellationToken cancellationToken);
}
