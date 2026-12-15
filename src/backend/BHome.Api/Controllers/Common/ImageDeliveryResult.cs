using BHome.Application.Storage;
using BHome.Infrastructure.Storage;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Net.Http.Headers;

namespace BHome.Api.Controllers;

internal static class ImageDeliveryResult
{
    public static string? Variant(ControllerBase controller) => controller.Request.Query["variant"].ToString() switch
    {
        "thumbnail" => "thumbnail",
        "preview" => "preview",
        _ => null
    };

    // Keep all existing download/verification logic for legacy originals and
    // verified evidence. Variants are opt-in and never replace signed evidence.
    public static async Task<IActionResult> BufferedAsync(ControllerBase controller,
        Func<MemoryStream, CancellationToken, Task<string>> load, Func<string, string?>? name, CancellationToken token)
    {
        var source = new BoundedImageBuffer();
        try
        {
            var type = await load(source, token);
            var variant = Variant(controller);
            if (variant is not null)
            {
                var delivery = controller.HttpContext.RequestServices.GetRequiredService<ImageVariantDelivery>();
                var bytes = await delivery.RenderVerifiedAsync(source, variant, token);
                await source.DisposeAsync();
                return Derived(controller, bytes, variant);
            }
            source.Position = 0;
            return new FileStreamResult(source, type) { FileDownloadName = name?.Invoke(type) ?? "" };
        }
        catch { await source.DisposeAsync(); throw; }
    }

    // The object key must come from a fresh, resource-scoped authorization
    // lookup, not from a query parameter or a public object URL.
    public static async Task<IActionResult> AuthorizedAsync(ControllerBase controller, AuthorizedImageSource source,
        string? name, CancellationToken token, string? requestedVariant = null)
    {
        var variant = requestedVariant is "thumbnail" or "preview" ? requestedVariant : Variant(controller);
        if (variant is not null)
        {
            var delivery = controller.HttpContext.RequestServices.GetRequiredService<ImageVariantDelivery>();
            return Derived(controller, await delivery.ReadAsync(source, variant, token), variant);
        }
        return new StreamingImageResult(source, name);
    }

    private static IActionResult Derived(ControllerBase controller, byte[] bytes, string variant)
    {
        controller.Response.Headers.CacheControl = "private, no-store";
        controller.Response.Headers.XContentTypeOptions = "nosniff";
        controller.Response.Headers["X-BHome-Image-Variant"] = variant;
        return new FileContentResult(bytes, "image/jpeg");
    }

    private sealed class StreamingImageResult(AuthorizedImageSource source, string? name) : IActionResult
    {
        public async Task ExecuteResultAsync(ActionContext context)
        {
            var response = context.HttpContext.Response;
            response.ContentType = source.ContentType;
            response.Headers.XContentTypeOptions = "nosniff";
            response.Headers.CacheControl = "private, no-store";
            if (!string.IsNullOrEmpty(name))
            {
                var disposition = new ContentDispositionHeaderValue("attachment");
                disposition.SetHttpFileName(name);
                response.Headers.ContentDisposition = disposition.ToString();
            }
            // Authorization is already complete. No whole-image memory buffer
            // for simple evidence reads; a storage failure still fails the request.
            await source.CopyAsync(response.Body, context.HttpContext.RequestAborted);
        }
    }
}
