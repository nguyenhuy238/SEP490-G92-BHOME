using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text.Encodings.Web;
using BHome.Application.IdentityAccess;
using BHome.Application.Ocr;
using BHome.Domain.IdentityAccess;
using BHome.Infrastructure.Ocr;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using OpenCvSharp;

namespace BHome.IntegrationTests.Ocr;

// Test-only principal/resource/assignment adapters, never shipped or used as production auth evidence.
public sealed class OcrApiTests
{
    private static readonly Guid UserId = Guid.NewGuid();
    [Fact]
    public async Task RemovedMeterEndpointsNeverInvokeOcrEvenWithLegacyFlags()
    {
        using var root = new ApiFactory();
        var engine = new TestEngine();
        using var configured = Configure(root, new TestResources(), new TestAssignments { Assigned = true }, "Development", true, engine);
        using var factory = configured.WithWebHostBuilder(builder => builder.ConfigureAppConfiguration((_, config) =>
            config.AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Ocr:MeterRecognitionEnabled"] = "true",
                ["Ocr:EnableAnonymousMeterLab"] = "true",
                ["Ocr:LabTraining:Enabled"] = "true"
            })));
        using var client = factory.CreateClient();
        using var availability = new HttpRequestMessage(HttpMethod.Get, "/api/v1/ocr/meter-availability");
        availability.Headers.Add("X-Test-Role", Roles.Staff);
        Assert.Equal(HttpStatusCode.NotFound, (await client.SendAsync(availability)).StatusCode);
        using var task = Request($"meter-tasks/{Guid.NewGuid()}", Roles.Staff, Image());
        Assert.Equal(HttpStatusCode.NotFound, (await client.SendAsync(task)).StatusCode);
        // The global fallback authorization runs before routing failures for anonymous callers.
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync("/api/v1/ocr/meter-lab")).StatusCode);
        using var labAvailability = new HttpRequestMessage(HttpMethod.Get, "/api/v1/ocr/meter-lab");
        labAvailability.Headers.Add("X-Test-Role", Roles.Owner);
        Assert.Equal(HttpStatusCode.NotFound, (await client.SendAsync(labAvailability)).StatusCode);
        using var lab = Request("meter-lab/mechanical-water", Roles.Owner, Image());
        Assert.Equal(HttpStatusCode.NotFound, (await client.SendAsync(lab)).StatusCode);
        using var training = new HttpRequestMessage(HttpMethod.Get, "/api/v1/ocr/meter-lab/training");
        training.Headers.Add("X-Test-Role", Roles.Owner);
        Assert.Equal(HttpStatusCode.NotFound, (await client.SendAsync(training)).StatusCode);
        foreach (var profile in new[] { "auto", "electricity-mechanical", "electricity-digital", "water-mechanical", "water-digital" })
        {
            using var diagnostic = Request("diagnostics/" + profile, Roles.Owner, Image());
            Assert.Equal(HttpStatusCode.BadRequest, (await client.SendAsync(diagnostic)).StatusCode);
        }
        Assert.Null(engine.LastKind);
    }

    [Fact]
    public async Task DiagnosticsPreservesUnavailableFallbackInsteadOfPretendingRecognitionWorked()
    {
        using var root = new ApiFactory();
        using var configured = Configure(root, new TestResources(), new TestAssignments(), "Development", true);
        using var factory = configured.WithWebHostBuilder(builder => builder.ConfigureTestServices(services =>
            services.AddSingleton<IOcrService>(_ => new LocalOcrService(new OcrOptions { Enabled = true },
                new Lazy<IOcrEngine>(() => throw new IOException("synthetic private model path")), NullLogger<LocalOcrService>.Instance))));
        using var client = factory.CreateClient();
        using var request = Request("diagnostics/identity-front", Roles.Owner, Image());
        var response = await client.SendAsync(request);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await response.Content.ReadAsStringAsync();
        using var json = System.Text.Json.JsonDocument.Parse(body);
        Assert.True(json.RootElement.GetProperty("proposal").GetProperty("isFallback").GetBoolean());
        Assert.Contains("ocr_unavailable", body);
        Assert.DoesNotContain("private model path", body);
    }

    [Theory]
    [InlineData(null, HttpStatusCode.Unauthorized)]
    [InlineData(Roles.Tenant, HttpStatusCode.Forbidden)]
    [InlineData(Roles.Owner, HttpStatusCode.OK)]
    [InlineData(Roles.Staff, HttpStatusCode.OK)]
    public async Task DiagnosticsRequiresLoginAndOperationalRoleWithoutBusinessSetup(string? role, HttpStatusCode status)
    {
        using var root = new ApiFactory();
        using var factory = Configure(root, new TestResources(), new TestAssignments(), "Development", true);
        using var client = factory.CreateClient();
        using var request = Request("diagnostics/identity-front", role, Image());
        var response = await client.SendAsync(request);
        Assert.Equal(status, response.StatusCode);
        Assert.Contains("no-store", response.Headers.CacheControl!.ToString());
        if (status == HttpStatusCode.OK)
        {
            using var json = System.Text.Json.JsonDocument.Parse(await response.Content.ReadAsStringAsync());
            Assert.Equal("000000000000", json.RootElement.GetProperty("proposal").GetProperty("proposedFields").GetProperty("citizenIdentityNumber").GetString());
            Assert.True(json.RootElement.GetProperty("elapsedMilliseconds").GetInt64() >= 0);
            Assert.DoesNotContain("sourceImageHash", await response.Content.ReadAsStringAsync());
        }
    }

    [Theory]
    [InlineData("Production", true)]
    [InlineData("Staging", true)]
    [InlineData("Testing", true)]
    [InlineData("Development", false)]
    public async Task DiagnosticsCannotBeEnabledOutsideOptedInDevelopment(string environment, bool enabled)
    {
        using var root = new ApiFactory();
        using var factory = Configure(root, new TestResources(), new TestAssignments(), environment, enabled);
        using var client = factory.CreateClient();
        using var request = Request("diagnostics/identity-front", Roles.Owner, []);
        Assert.Equal(HttpStatusCode.NotFound, (await client.SendAsync(request)).StatusCode);
        using var invalidPrecision = Request("diagnostics/electricity-digital?decimalPlaces=invalid", Roles.Owner, []);
        Assert.Equal(HttpStatusCode.NotFound, (await client.SendAsync(invalidPrecision)).StatusCode);
        using var check = new HttpRequestMessage(HttpMethod.Get, "/api/v1/ocr/diagnostics");
        check.Headers.Add("X-Test-Role", Roles.Owner);
        Assert.Equal(HttpStatusCode.NotFound, (await client.SendAsync(check)).StatusCode);
    }

    // Retain the identity-only legacy-query regression and its stable CI identity.
    [Theory]
    [InlineData("diagnostics/identity-back?decimalPlaces=1", HttpStatusCode.BadRequest)]
    public async Task DiagnosticPrecisionIsExplicitValidatedAndMeterOnly(string route, HttpStatusCode expected)
    {
        using var root = new ApiFactory();
        var engine = new TestEngine();
        using var factory = Configure(root, new TestResources(), new TestAssignments(), "Development", true, engine);
        using var client = factory.CreateClient();
        using var request = Request(route, Roles.Staff, Image());
        using var response = await client.SendAsync(request);
        Assert.Equal(expected, response.StatusCode);
        Assert.Contains("no-store", response.Headers.CacheControl!.ToString());
        Assert.Null(engine.LastKind);
    }

    [Theory]
    [InlineData("identity-front", OcrDocumentKind.IdentityFront)]
    [InlineData("identity-back", OcrDocumentKind.IdentityBack)]
    public async Task DiagnosticProfilesRunTheOcrService(string profile, OcrDocumentKind expectedKind)
    {
        using var root = new ApiFactory();
        var engine = new TestEngine();
        using var factory = Configure(root, new TestResources(), new TestAssignments(), "Development", true, engine);
        using var client = factory.CreateClient();
        using var request = Request("diagnostics/" + profile, Roles.Owner, Image());
        Assert.Equal(HttpStatusCode.OK, (await client.SendAsync(request)).StatusCode);
        Assert.Equal(expectedKind, engine.LastKind);
    }

    [Fact]
    public async Task DiagnosticsRejectsInvalidProfileInvalidImageOversizeAndMime()
    {
        using var root = new ApiFactory();
        using var factory = Configure(root, new TestResources(), new TestAssignments(), "Development", true);
        using var client = factory.CreateClient();
        using var unknown = Request("diagnostics/0", Roles.Owner, Image());
        Assert.Equal(HttpStatusCode.BadRequest, (await client.SendAsync(unknown)).StatusCode);
        using var invalid = Request("diagnostics/identity-front", Roles.Owner, "invalid"u8.ToArray());
        Assert.Equal(HttpStatusCode.BadRequest, (await client.SendAsync(invalid)).StatusCode);
        using var oversized = Request("diagnostics/identity-front", Roles.Owner, new byte[5 * 1024 * 1024 + 1]);
        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, (await client.SendAsync(oversized)).StatusCode);
        using var mime = Request("diagnostics/identity-front", Roles.Owner, Image());
        mime.Content!.Headers.ContentType = new("application/pdf");
        Assert.Equal(HttpStatusCode.UnsupportedMediaType, (await client.SendAsync(mime)).StatusCode);
    }

    [Theory]
    [InlineData(null, HttpStatusCode.Unauthorized)]
    [InlineData(Roles.Tenant, HttpStatusCode.Forbidden)]
    [InlineData(Roles.Staff, HttpStatusCode.OK)]
    [InlineData(Roles.Owner, HttpStatusCode.OK)]
    public Task IdentityApiRestrictsRolesAndReturnsOnlyProposal(string? role, HttpStatusCode status) =>
        IdentityApiRoleScenario("Testing", role, status);

    [Theory]
    [InlineData("Staging", Roles.Staff, HttpStatusCode.OK)]
    [InlineData("Production", Roles.Staff, HttpStatusCode.OK)]
    public Task IdentityApiReturnsOnlyProposalInDeployedEnvironments(string environment, string? role, HttpStatusCode status) =>
        IdentityApiRoleScenario(environment, role, status);

    private async Task IdentityApiRoleScenario(string environment, string? role, HttpStatusCode status)
    {
        var resources = new TestResources(); var assignments = new TestAssignments { Assigned = true };
        using var root = new ApiFactory();
        using var factory = Configure(root, resources, assignments, environment);
        using var client = factory.CreateClient();
        using var request = Request($"identity/{resources.ResidentId}/front", role, Image());
        var response = await client.SendAsync(request);
        Assert.Equal(status, response.StatusCode);
        Assert.Contains("no-store", response.Headers.CacheControl!.ToString());
        if (status == HttpStatusCode.OK)
        {
            var result = await response.Content.ReadFromJsonAsync<OcrProposal>();
            Assert.True(result!.RequiresConfirmation); Assert.True(result.ManualEntryAvailable);
            Assert.Equal("000000000000", result.ProposedFields["citizenIdentityNumber"]);
        }
    }

    [Fact]
    public async Task CrossLocationMissingResourceAndClosedResidentAreRejected()
    {
        var resources = new TestResources(); var assignments = new TestAssignments();
        using var root = new ApiFactory(); using var factory = Configure(root, resources, assignments);
        using var client = factory.CreateClient();
        using var crossLocation = Request($"identity/{resources.ResidentId}/front", Roles.Staff, []);
        Assert.Equal(HttpStatusCode.NotFound, (await client.SendAsync(crossLocation)).StatusCode);
        assignments.Assigned = true;
        using var missing = Request($"identity/{Guid.NewGuid()}/front", Roles.Staff, []);
        Assert.Equal(HttpStatusCode.NotFound, (await client.SendAsync(missing)).StatusCode);
        resources.Open = false;
        using var closed = Request($"identity/{resources.ResidentId}/front", Roles.Staff, []);
        Assert.Equal(HttpStatusCode.Conflict, (await client.SendAsync(closed)).StatusCode);
    }

    [Fact]
    public async Task InvalidOversizedAndWrongMimeBodiesAreRejected()
    {
        var resources = new TestResources();
        using var root = new ApiFactory(); using var factory = Configure(root, resources, new TestAssignments { Assigned = true });
        using var client = factory.CreateClient();
        using var invalid = Request($"identity/{resources.ResidentId}/front", Roles.Staff, "not-image"u8.ToArray());
        Assert.Equal(HttpStatusCode.BadRequest, (await client.SendAsync(invalid)).StatusCode);
        using var oversized = Request($"identity/{resources.ResidentId}/front", Roles.Staff, new byte[5 * 1024 * 1024 + 1]);
        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, (await client.SendAsync(oversized)).StatusCode);
        using var mime = Request($"identity/{resources.ResidentId}/front", Roles.Staff, Image());
        mime.Content!.Headers.ContentType = new("application/pdf");
        Assert.Equal(HttpStatusCode.UnsupportedMediaType, (await client.SendAsync(mime)).StatusCode);
    }

    [Theory]
    [InlineData("identity/{0}/front")]
    public async Task ProductionResourceAdapterFailsClosedWhenDatabaseIsUnavailable(string route)
    {
        using var root = new ApiFactory
        {
            ConnectionString = "Host=127.0.0.1;Port=1;Database=bhome_tests;Username=unconfigured;Timeout=1;Pooling=false"
        };
        using var factory = root.WithWebHostBuilder(builder => builder
            .ConfigureTestServices(AddTestAuthentication));
        using var client = factory.CreateClient();
        using var request = Request(string.Format(route, Guid.NewGuid()), Roles.Staff, []);
        var response = await client.SendAsync(request);
        Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);
        Assert.Contains("no-store", response.Headers.CacheControl!.ToString());
        Assert.DoesNotContain("resource lookup", await response.Content.ReadAsStringAsync());
        Assert.DoesNotContain("bhome_tests", await response.Content.ReadAsStringAsync());
    }

    private static Microsoft.AspNetCore.Mvc.Testing.WebApplicationFactory<Program> Configure(ApiFactory root, TestResources resources, TestAssignments assignments,
        string environment = "Testing", bool diagnosticEnabled = false, IOcrEngine? engine = null,
        bool ocrEnabled = true)
        => root.WithWebHostBuilder(builder => builder.UseTestEnvironment(environment)
        .ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["MobileDevelopment:Enabled"] = diagnosticEnabled.ToString(),
            ["Ocr:Enabled"] = ocrEnabled.ToString()
        }))
        .ConfigureTestServices(services =>
        {
            // In-memory HTTP/inference tests must not run database/storage jobs.
            services.RemoveAll<IHostedService>();
            AddTestAuthentication(services);
            services.AddSingleton<IOcrWorkflowResources>(resources);
            services.AddSingleton<IStaffLocationAccess>(assignments);
            // OcrWarmup resolves the engine registered by production. Keep these API tests
            // independent from the separately provisioned, git-ignored ONNX model files.
            services.RemoveAll<IOcrEngine>();
            services.AddSingleton<IOcrEngine>(_ => engine ?? new TestEngine());
            services.RemoveAll<Lazy<IOcrEngine>>();
            services.AddSingleton(provider => new Lazy<IOcrEngine>(provider.GetRequiredService<IOcrEngine>));
            services.AddSingleton<LocalOcrService>(_ => new LocalOcrService(new OcrOptions { Enabled = true },
                new Lazy<IOcrEngine>(() => engine ?? new TestEngine()), NullLogger<LocalOcrService>.Instance));
            services.AddSingleton<IOcrService>(provider => provider.GetRequiredService<LocalOcrService>());
        }));

    internal static void AddTestAuthentication(IServiceCollection services)
    {
        services.AddAuthentication("OcrTest").AddScheme<AuthenticationSchemeOptions, TestAuthentication>("OcrTest", _ => { });
        services.AddSingleton<ISecurityAudit, TestAudit>();
    }

    private static HttpRequestMessage Request(string route, string? role, byte[] bytes)
    {
        var request = new HttpRequestMessage(HttpMethod.Post, "/api/v1/ocr/" + route) { Content = new ByteArrayContent(bytes) };
        request.Content.Headers.ContentType = new MediaTypeHeaderValue("image/png");
        if (role is not null) request.Headers.Add("X-Test-Role", role);
        return request;
    }

    private static byte[] Image()
    { using var image = new Mat(100, 100, MatType.CV_8UC3, Scalar.White); return image.ImEncode(".png"); }

    private sealed class TestResources : IOcrWorkflowResources
    {
        public Guid ResidentId { get; } = Guid.NewGuid();
        public bool Open { get; set; } = true;
        private readonly Guid locationId = Guid.NewGuid();
        public Task<OcrWorkflowResource?> FindIdentityAsync(Guid id, CancellationToken token)
        { return Task.FromResult(id == ResidentId ? new OcrWorkflowResource(new(locationId, null), Open) : null); }
    }

    private sealed class TestAssignments : IStaffLocationAccess
    {
        public bool Assigned { get; set; }
        public Task<bool> IsAssignedAsync(Guid staff, Guid location, CancellationToken token) => Task.FromResult(Assigned);
    }
    private sealed class TestEngine : IOcrEngine
    {
        public OcrDocumentKind? LastKind { get; private set; }
        public Task<OcrText> RecognizeAsync(ReadOnlyMemory<byte> image, OcrDocumentKind kind, CancellationToken token)
        {
            LastKind = kind;
            return Task.FromResult(new OcrText([new("000000000000", .9f)], "synthetic-test", []));
        }
    }
    private sealed class TestAudit : ISecurityAudit
    {
        public Task ForbiddenAsync(Guid? user, Guid? session, CancellationToken token) => Task.CompletedTask;
        public Task LoginFailedAsync(CancellationToken token) => Task.CompletedTask;
    }
    private sealed class TestAuthentication(IOptionsMonitor<AuthenticationSchemeOptions> settings,
        ILoggerFactory logger, UrlEncoder encoder) : AuthenticationHandler<AuthenticationSchemeOptions>(settings, logger, encoder)
    {
        protected override Task<AuthenticateResult> HandleAuthenticateAsync()
        {
            if (!Request.Headers.TryGetValue("X-Test-Role", out var role)) return Task.FromResult(AuthenticateResult.NoResult());
            var identity = new ClaimsIdentity([new Claim("sub", UserId.ToString()), new Claim("role", role.ToString())], "OcrTest", "sub", "role");
            return Task.FromResult(AuthenticateResult.Success(new AuthenticationTicket(new ClaimsPrincipal(identity), "OcrTest")));
        }
    }
}
