using System.Net;

namespace BHome.IntegrationTests.Compact24;

public sealed class LoopbackBrowserApiBridgeTests
{
    [Theory]
    [InlineData(32)]
    [InlineData(64)]
    [InlineData(995)]
    [InlineData(1229)]
    public async Task CancelledResponseReadDoesNotFailBridgeDisposal(int disconnectCode)
    {
        var port = LoopbackBrowserApiBridge.AvailablePort();
        using var upstream = new HttpClient(new ResponseHandler(() => new(HttpStatusCode.OK)
        {
            Content = new DisconnectedContent(disconnectCode)
        }))
        { BaseAddress = new Uri("http://localhost") };
        await using var bridge = new LoopbackBrowserApiBridge(upstream, port);
        using var client = new HttpClient();
        using var response = await client.GetAsync($"http://127.0.0.1:{port}/api/v1/preview");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
    }

    [Fact]
    public async Task UpstreamApiFailureIsStillForwardedToBrowser()
    {
        var port = LoopbackBrowserApiBridge.AvailablePort();
        using var upstream = new HttpClient(new ResponseHandler(() => new(HttpStatusCode.InternalServerError)
        {
            Content = new StringContent("synthetic-api-failure")
        }))
        { BaseAddress = new Uri("http://localhost") };
        await using var bridge = new LoopbackBrowserApiBridge(upstream, port);
        using var client = new HttpClient();
        using var response = await client.GetAsync($"http://127.0.0.1:{port}/api/v1/preview");
        Assert.Equal(HttpStatusCode.InternalServerError, response.StatusCode);
        Assert.Equal("synthetic-api-failure", await response.Content.ReadAsStringAsync());
    }

    private sealed class ResponseHandler(Func<HttpResponseMessage> response) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token) =>
            Task.FromResult(response());
    }

    private sealed class DisconnectedContent(int code) : HttpContent
    {
        protected override Task SerializeToStreamAsync(Stream stream, TransportContext? context) =>
            Task.FromException(new HttpListenerException(code));
        protected override bool TryComputeLength(out long length) { length = 0; return false; }
    }
}
