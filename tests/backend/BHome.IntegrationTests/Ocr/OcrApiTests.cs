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
    private const string FramedQuery = "roiX=0.25&roiY=0.125&roiWidth=0.5&roiHeight=0.5";

    [Fact]
    public async Task FramedTaskUsesServerProfileAndPrecisionAndRecordsOriginalHash()
    {
        using var root = new ApiFactory();
        var resources = new TestResources { DecimalPlaces = 2 };
        var engine = new TestEngine();
        using var factory = Configure(root, resources, new TestAssignments { Assigned = true }, engine: engine);
        using var client = factory.CreateClient();
        var bytes = Image();
        using var request = Request($"meter-tasks/{resources.TaskId}?{FramedQuery}&kind=MechanicalElectricity&decimalPlaces=0", Roles.Staff, bytes);
        using var response = await client.SendAsync(request);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal(OcrDocumentKind.DigitalWater, engine.LastKind);
        Assert.Equal(new MeterOcrRegion(.25, .125, .5, .5), engine.LastRegion);
        Assert.Equal(1, engine.FramedCalls);
        Assert.Equal(0, engine.FullCalls);
        var recorded = Assert.Single(resources.Recorded);
        Assert.Equal(resources.TaskId, recorded.TaskId);
        Assert.Equal(Convert.ToHexString(SHA256.HashData(bytes)), recorded.Proposal.SourceImageHash);
        Assert.Equal("0000000000.00", recorded.Proposal.ProposedFields["reading"]);
        Assert.True(recorded.Proposal.RequiresConfirmation);
        Assert.All(engine.Captured.ToArray(), value => Assert.Equal(0, value));
        var body = await response.Content.ReadAsStringAsync();
        Assert.DoesNotContain("sourceImageHash", body);
        Assert.DoesNotContain(recorded.Proposal.SourceImageHash!, body);
        Assert.DoesNotContain("diagnostic", body, StringComparison.OrdinalIgnoreCase);
        Assert.Null(recorded.Proposal.LabDiagnostic);
    }

    [Theory]
    [InlineData(null, true, true, HttpStatusCode.Unauthorized)]
    [InlineData(Roles.Owner, true, true, HttpStatusCode.Forbidden)]
    [InlineData(Roles.Tenant, true, true, HttpStatusCode.Forbidden)]
    [InlineData(Roles.Staff, false, true, HttpStatusCode.NotFound)]
    [InlineData(Roles.Staff, true, false, HttpStatusCode.Conflict)]
    public async Task FramedTaskAuthorizationPrecedesInferenceAndPersistence(string? role, bool assigned, bool open, HttpStatusCode status)
    {
        using var root = new ApiFactory();
        var resources = new TestResources { DecimalPlaces = 2, Open = open };
        var engine = new TestEngine();
        using var factory = Configure(root, resources, new TestAssignments { Assigned = assigned }, engine: engine);
        using var client = factory.CreateClient();
        using var request = Request($"meter-tasks/{resources.TaskId}?{FramedQuery}", role, []);
        using var response = await client.SendAsync(request);
        Assert.Equal(status, response.StatusCode);
        Assert.Equal(0, engine.FramedCalls);
        Assert.Equal(0, engine.FullCalls);
        Assert.Empty(resources.Recorded);
    }

    [Theory]
    [InlineData("roiX=0.25")]
    [InlineData("roiX=0.25&roiX=0.25&roiY=0.125&roiWidth=0.5&roiHeight=0.5")]
    [InlineData("roiX=NaN&roiY=0&roiWidth=0.5&roiHeight=0.5")]
    [InlineData("roiX=0&roiY=0&roiWidth=Infinity&roiHeight=0.5")]
    [InlineData("roiX=-0.1&roiY=0&roiWidth=0.5&roiHeight=0.5")]
    [InlineData("roiX=0.8&roiY=0&roiWidth=0.5&roiHeight=0.5")]
    [InlineData("roiX=0&roiY=0&roiWidth=0.01&roiHeight=0.5")]
    [InlineData("roiX=0,25&roiY=0&roiWidth=0.5&roiHeight=0.5")]
    public async Task MalformedFramedQueryRejectedOnTaskAndLab(string query)
    {
        using var root = new ApiFactory();
        var resources = new TestResources { DecimalPlaces = 2 };
        var engine = new TestEngine();
        using var factory = Configure(root, resources, new TestAssignments { Assigned = true }, "Development", true, engine, labEnabled: true);
        using var client = factory.CreateClient();
        foreach (var (route, role) in new[] { ($"meter-tasks/{resources.TaskId}?{query}", Roles.Staff), ($"meter-lab/digital-water?{query}", (string?)null) })
        {
            using var request = Request(route, role, Image());
            using var response = await client.SendAsync(request);
            Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
            Assert.Contains("invalid_meter_roi", await response.Content.ReadAsStringAsync());
        }
        Assert.Equal(0, resources.Lookups);
        Assert.Empty(resources.Recorded);
        Assert.Equal(0, engine.FramedCalls);
        Assert.Equal(0, engine.FullCalls);
    }

    [Theory]
    [InlineData("Production", true, true, true, false)]
    [InlineData("Staging", true, true, true, false)]
    [InlineData("Testing", true, true, true, false)]
    [InlineData("Development", false, true, true, false)]
    [InlineData("Development", true, false, true, false)]
    [InlineData("Development", true, true, false, false)]
    [InlineData("Development", true, true, true, true)]
    public async Task AnonymousMeterLabRequiresAllFourSwitches(string environment, bool mobileEnabled, bool ocrEnabled, bool labEnabled, bool available)
    {
        using var root = new ApiFactory();
        var resources = new TestResources();
        var engine = new TestEngine();
        using var factory = Configure(root, resources, new TestAssignments(), environment, mobileEnabled, engine,
            meterRecognitionEnabled: false, labEnabled: labEnabled, ocrEnabled: ocrEnabled);
        using var client = factory.CreateClient();
        using var get = await client.GetAsync("/api/v1/ocr/meter-lab");
        Assert.Equal(available ? HttpStatusCode.OK : HttpStatusCode.NotFound, get.StatusCode);
        Assert.Contains("no-store", get.Headers.CacheControl!.ToString());
        if (available) Assert.True((await get.Content.ReadFromJsonAsync<System.Text.Json.JsonElement>()).GetProperty("available").GetBoolean());
        using var post = Request($"meter-lab/digital-water?decimalPlaces=0&{FramedQuery}", null, Image());
        using var response = await client.SendAsync(post);
        Assert.Equal(available ? HttpStatusCode.OK : HttpStatusCode.NotFound, response.StatusCode);
        Assert.Contains("no-store", response.Headers.CacheControl!.ToString());
        Assert.Equal(available ? 1 : 0, engine.LabRegionCalls);
        Assert.Equal(0, engine.FullCalls);
        Assert.Equal(0, engine.FramedCalls);
        Assert.Equal(0, resources.Lookups);
        Assert.Empty(resources.Recorded);
    }

    [Theory]
    [InlineData("digital-electricity", OcrDocumentKind.DigitalElectricity)]
    [InlineData("mechanical-water", OcrDocumentKind.MechanicalWater)]
    [InlineData("digital-water", OcrDocumentKind.DigitalWater)]
    public async Task MeterLabUsesExplicitProfilePrecisionAndFrameWithoutTaskPersistence(string profile, OcrDocumentKind kind)
    {
        using var root = new ApiFactory();
        var resources = new TestResources();
        var engine = new TestEngine();
        using var factory = Configure(root, resources, new TestAssignments(), "Development", true, engine, labEnabled: true);
        using var client = factory.CreateClient();
        using var request = Request($"meter-lab/{profile}?decimalPlaces=2&{FramedQuery}", null, Image());
        using var response = await client.SendAsync(request);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var json = await response.Content.ReadFromJsonAsync<System.Text.Json.JsonElement>();
        var raw = json.GetProperty("rawProposal");
        var safe = json.GetProperty("proposal");
        Assert.Equal("000000000000", raw.GetProperty("proposedFields").GetProperty("reading").GetString());
        Assert.Equal("0000000000.00", safe.GetProperty("proposedFields").GetProperty("reading").GetString());
        Assert.True(safe.GetProperty("requiresConfirmation").GetBoolean());
        Assert.True(raw.GetProperty("requiresConfirmation").GetBoolean());
        Assert.True(json.GetProperty("elapsedMilliseconds").GetInt64() >= 0);
        Assert.Equal(kind, engine.LastKind);
        Assert.Equal(new MeterOcrRegion(.25, .125, .5, .5), engine.LastRegion);
        Assert.Equal(1, engine.LabRegionCalls);
        Assert.Equal(0, engine.FramedCalls);
        Assert.Equal(0, engine.FullCalls);
        Assert.Equal(0, resources.Lookups);
        Assert.Empty(resources.Recorded);
        Assert.DoesNotContain("sourceImageHash", json.GetRawText());
        var diagnostic = json.GetProperty("diagnostic");
        Assert.Equal("reading_extracted", diagnostic.GetProperty("stage").GetString());
        var line = Assert.Single(diagnostic.GetProperty("lines").EnumerateArray());
        Assert.StartsWith("000000000000", line.GetProperty("text").GetString());
        Assert.Equal(.9f, line.GetProperty("confidence").GetSingle());
        Assert.False(line.TryGetProperty("bounds", out _));
        Assert.False(raw.TryGetProperty("labDiagnostic", out _));
    }

    [Theory]
    [InlineData("012345", "01234.5")]
    [InlineData("000001", "00000.1")]
    [InlineData("01234.5", "01234.5")]
    [InlineData("01234", null)]
    [InlineData("0123456", null)]
    [InlineData("0123.45", null)]
    public async Task MechanicalElectricityLabRequiresExactlySixWheels(string observed, string? expected)
    {
        using var root = new ApiFactory();
        var resources = new TestResources();
        var engine = new TestEngine { LabSelected = observed + " kWh" };
        using var factory = Configure(root, resources, new TestAssignments(), "Development", true, engine, labEnabled: true);
        using var client = factory.CreateClient();
        using var request = Request($"meter-lab/mechanical-electricity?{FramedQuery}", null, Image());
        using var response = await client.SendAsync(request);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var json = await response.Content.ReadFromJsonAsync<System.Text.Json.JsonElement>();
        var raw = json.GetProperty("rawProposal").GetProperty("proposedFields");
        var safe = json.GetProperty("proposal").GetProperty("proposedFields");
        Assert.Equal(expected, raw.TryGetProperty("reading", out var extracted) ? extracted.GetString() : null);
        Assert.Equal(expected, safe.TryGetProperty("reading", out var proposed) ? proposed.GetString() : null);
        var diagnostic = json.GetProperty("diagnostic");
        Assert.Equal(observed + " kWh", Assert.Single(diagnostic.GetProperty("lines").EnumerateArray()).GetProperty("text").GetString());
        Assert.Equal(expected is null ? "reading_not_extracted" : "reading_extracted", diagnostic.GetProperty("stage").GetString());
        if (expected is null) Assert.Contains("lab_electricity_six_digits_required", diagnostic.GetProperty("warnings").EnumerateArray().Select(w => w.GetString()));
        Assert.Equal(0, resources.Lookups);
        Assert.Empty(resources.Recorded);
    }

    [Fact]
    public async Task MeterLabReportsRawCandidateButSuppressesUnsafeSuggestion()
    {
        using var root = new ApiFactory();
        var resources = new TestResources();
        var engine = new TestEngine { Warnings = ["recognizer_conflict"] };
        using var factory = Configure(root, resources, new TestAssignments(), "Development", true, engine, labEnabled: true);
        using var client = factory.CreateClient();
        using var request = Request($"meter-lab/digital-electricity?decimalPlaces=0&{FramedQuery}", null, Image());
        using var response = await client.SendAsync(request);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var json = await response.Content.ReadFromJsonAsync<System.Text.Json.JsonElement>();
        Assert.Equal("000000000000", json.GetProperty("rawProposal").GetProperty("proposedFields").GetProperty("reading").GetString());
        var safe = json.GetProperty("proposal");
        Assert.False(safe.GetProperty("proposedFields").TryGetProperty("reading", out _));
        Assert.True(safe.GetProperty("isFallback").GetBoolean());
        Assert.True(safe.GetProperty("requiresConfirmation").GetBoolean());
        Assert.Contains("meter_proposal_requires_manual_entry", safe.GetProperty("warnings").EnumerateArray().Select(w => w.GetString()));
        Assert.Equal("needs_confirmation", json.GetProperty("diagnostic").GetProperty("stage").GetString());
        Assert.Contains("recognizer_conflict", json.GetProperty("diagnostic").GetProperty("warnings").EnumerateArray().Select(w => w.GetString()));
        Assert.Empty(resources.Recorded);
        Assert.Equal(0, resources.Lookups);
    }

    [Theory]
    [InlineData(false, "reading_not_extracted")]
    [InlineData(true, "no_text")]
    public async Task MeterLabExposesActualObservationsWhenParserCannotExtractReading(bool empty, string stage)
    {
        using var root = new ApiFactory();
        var resources = new TestResources();
        var engine = new TestEngine { LabLines = empty ? [] : [new("00000?", .62f), new("1/10", .85f)] };
        using var factory = Configure(root, resources, new TestAssignments(), "Development", true, engine, labEnabled: true);
        using var client = factory.CreateClient();
        using var request = Request($"meter-lab/mechanical-electricity?{FramedQuery}", null, Image());
        using var response = await client.SendAsync(request);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var json = await response.Content.ReadFromJsonAsync<System.Text.Json.JsonElement>();
        Assert.False(json.GetProperty("rawProposal").GetProperty("proposedFields").TryGetProperty("reading", out _));
        var diagnostic = json.GetProperty("diagnostic");
        Assert.Equal(stage, diagnostic.GetProperty("stage").GetString());
        Assert.Equal(empty ? [] : new[] { "00000?", "1/10" }, diagnostic.GetProperty("lines").EnumerateArray().Select(l => l.GetProperty("text").GetString()).ToArray());
        Assert.Empty(resources.Recorded);
        Assert.Equal(0, resources.Lookups);
    }

    [Theory]
    [InlineData("identity-front", "unsupported_profile")]
    [InlineData("unknown", "unsupported_profile")]
    [InlineData("digital-water?decimalPlaces=5", "invalid_meter_precision")]
    [InlineData("mechanical-electricity?decimalPlaces=2", "invalid_meter_precision")]
    [InlineData("digital-water?decimalPlaces=-1", "invalid_meter_precision")]
    [InlineData("digital-water?decimalPlaces=1&decimalPlaces=1", "invalid_meter_precision")]
    [InlineData("digital-water?decimalPlaces=01", "invalid_meter_precision")]
    [InlineData("digital-water?decimalPlaces=2", "meter_roi_required")]
    public async Task MeterLabRejectsInvalidProfileAndPrecisionBeforeInference(string route, string code)
    {
        using var root = new ApiFactory();
        var resources = new TestResources();
        var engine = new TestEngine();
        using var factory = Configure(root, resources, new TestAssignments(), "Development", true, engine, labEnabled: true);
        using var client = factory.CreateClient();
        using var request = Request("meter-lab/" + route, null, Image());
        using var response = await client.SendAsync(request);
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Contains(code, await response.Content.ReadAsStringAsync());
        Assert.Equal(0, engine.FullCalls);
        Assert.Equal(0, engine.FramedCalls);
        Assert.Equal(0, engine.LabRegionCalls);
        Assert.Equal(0, resources.Lookups);
        Assert.Empty(resources.Recorded);
    }

    [Fact]
    public async Task MeterLabLimitsPostsPerIpWithoutConsumingAvailabilityRequests()
    {
        using var root = new ApiFactory();
        var resources = new TestResources();
        var engine = new TestEngine();
        using var factory = Configure(root, resources, new TestAssignments(), "Development", true, engine, labEnabled: true);
        var bytes = Image();
        async Task<HttpContext> Send(string ip, string method) => await factory.Server.SendAsync(context =>
        {
            context.Connection.RemoteIpAddress = IPAddress.Parse(ip);
            context.Request.Host = new HostString("localhost");
            context.Request.Method = method;
            context.Request.Path = method == "POST" ? "/api/v1/ocr/meter-lab/digital-water" : "/api/v1/ocr/meter-lab";
            if (method == "POST")
            {
                context.Request.QueryString = new QueryString($"?decimalPlaces=0&{FramedQuery}");
                context.Request.ContentType = "image/png";
                context.Request.ContentLength = bytes.Length;
                context.Request.Body = new MemoryStream(bytes);
            }
        });
        for (var i = 0; i < 12; i++)
        {
            Assert.Equal(200, (await Send("192.0.2.1", "GET")).Response.StatusCode);
            Assert.Equal(200, (await Send("192.0.2.1", "POST")).Response.StatusCode);
        }
        var limited = await Send("192.0.2.1", "POST");
        Assert.Equal(429, limited.Response.StatusCode);
        Assert.True(limited.Response.Headers.ContainsKey("Retry-After"));
        Assert.Equal(200, (await Send("192.0.2.1", "GET")).Response.StatusCode);
        Assert.Equal(200, (await Send("192.0.2.2", "POST")).Response.StatusCode);
        Assert.Equal(13, engine.LabRegionCalls);
        Assert.Equal(0, engine.FullCalls);
        Assert.Equal(0, engine.FramedCalls);
        Assert.Equal(0, resources.Lookups);
        Assert.Empty(resources.Recorded);
    }

    [Theory]
    [InlineData(false, false, false)]
    [InlineData(false, true, false)]
    [InlineData(true, false, false)]
    [InlineData(true, true, true)]
    public async Task MeterAvailabilityRequiresBothSwitchesAndStaffAuthorization(bool enabled, bool meterEnabled, bool expected)
    {
        using var root = new ApiFactory();
        using var configured = Configure(root, new TestResources(), new TestAssignments());
        using var factory = configured.WithWebHostBuilder(builder => builder.ConfigureAppConfiguration((_, config) =>
            config.AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Ocr:Enabled"] = enabled.ToString(),
                ["Ocr:MeterRecognitionEnabled"] = meterEnabled.ToString()
            })));
        using var client = factory.CreateClient();
        foreach (var role in new string?[] { null, Roles.Tenant, Roles.Owner, Roles.Staff })
        {
            using var request = new HttpRequestMessage(HttpMethod.Get, "/api/v1/ocr/meter-availability");
            if (role is not null) request.Headers.Add("X-Test-Role", role);
            using var response = await client.SendAsync(request);
            Assert.Equal(role is null ? HttpStatusCode.Unauthorized : role == Roles.Staff ? HttpStatusCode.OK : HttpStatusCode.Forbidden, response.StatusCode);
            if (role == Roles.Staff)
            {
                using var json = System.Text.Json.JsonDocument.Parse(await response.Content.ReadAsStringAsync());
                Assert.Equal(expected, json.RootElement.GetProperty("available").GetBoolean());
                Assert.Contains("no-store", response.Headers.CacheControl!.ToString());
            }
        }
    }

    [LocalMeterModelsFact]
    public async Task RealModelsReadWaterThroughDiagnosticHttpAndResolveElectricLabelWithoutPersistence()
    {
        var directory = Environment.GetEnvironmentVariable("BHOME_OCR_LOCAL_EVALUATION_ROOT")!;
        var options = new OcrOptions
        {
            Enabled = true,
            ModelDirectory = Path.Combine(directory, ".tools/ocr-models"),
            MeterDetectionMinConfidence = .7f,
            MeterDetector = new()
            {
                Enabled = true,
                WaterDigitsEnabled = true,
                ModelDirectory = Path.Combine(directory, ".tools/meter-detection-models")
            }
        };
        using var detector = new YoloMeterSceneDetector(options);
        using var digits = new YoloWaterDigitRecognizer(options);
        using var engine = new OnnxOcrEngine(options, new ImagePreprocessor(options), detector, waterDigits: digits);
        using var root = new ApiFactory(); var resources = new TestResources();
        using var factory = Configure(root, resources, new TestAssignments(), "Development", true, engine);
        using var client = factory.CreateClient();
        using var frame = Cv2.ImRead(Path.Combine(directory, ".tools/meter-detection-all-test/wm_clean_000058.jpg"));
        using var resized = new Mat(); var ratio = Math.Min(1, 1600d / Math.Max(frame.Width, frame.Height));
        Cv2.Resize(frame, resized, new((int)(frame.Width * ratio), (int)(frame.Height * ratio)), 0, 0, InterpolationFlags.Area);
        using var request = Request("diagnostics/water-mechanical", Roles.Staff, resized.ImEncode(".jpg", new ImageEncodingParam(ImwriteFlags.JpegQuality, 85)));
        request.Content!.Headers.ContentType = new("image/jpeg");
        var response = await client.SendAsync(request); Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        using var body = System.Text.Json.JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal("00431469", body.RootElement.GetProperty("proposal").GetProperty("proposedFields").GetProperty("reading").GetString());
        Assert.True(body.RootElement.GetProperty("proposal").GetProperty("requiresConfirmation").GetBoolean());
        using var electricRequest = Request("diagnostics/auto", Roles.Owner, await File.ReadAllBytesAsync(Path.Combine(directory, ".tools/ocr-real/meter.png")));
        var electric = await client.SendAsync(electricRequest); Assert.Equal(HttpStatusCode.OK, electric.StatusCode);
        using var electricBody = System.Text.Json.JsonDocument.Parse(await electric.Content.ReadAsStringAsync());
        var analysis = electricBody.RootElement.GetProperty("analysis");
        Assert.Equal("electricity_digital", analysis.GetProperty("detectedCategory").GetString());
        Assert.Equal(System.Text.Json.JsonValueKind.Null, analysis.GetProperty("classificationConfidence").ValueKind);
        Assert.Equal(0, resources.Lookups); Assert.Contains("no-store", electric.Headers.CacheControl!.ToString());
        using var electricFrame = Cv2.ImRead(Path.Combine(directory, ".tools/ocr-real/meter.png"));
        using var upsideDown = new Mat(); Cv2.Rotate(electricFrame, upsideDown, RotateFlags.Rotate180);
        using var rotatedRequest = Request("diagnostics/auto", Roles.Owner, upsideDown.ImEncode(".png"));
        var rotated = await client.SendAsync(rotatedRequest); Assert.Equal(HttpStatusCode.OK, rotated.StatusCode);
        using var rotatedBody = System.Text.Json.JsonDocument.Parse(await rotated.Content.ReadAsStringAsync());
        var rotatedAnalysis = rotatedBody.RootElement.GetProperty("analysis");
        Assert.True(rotatedAnalysis.GetProperty("detectedCategory").GetString() == "electricity_digital",
            $"Rotated public meter: status={rotatedAnalysis.GetProperty("classificationStatus").GetString()}; " +
            $"warnings={string.Join(',', rotatedAnalysis.GetProperty("warnings").EnumerateArray().Select(w => w.GetString()))}");
        Assert.Equal(System.Text.Json.JsonValueKind.Null, rotatedAnalysis.GetProperty("classificationConfidence").ValueKind);
        Assert.True(rotatedAnalysis.GetProperty("requiresReview").GetBoolean());
        Assert.True(rotatedAnalysis.GetProperty("meterProposal").GetProperty("requiresConfirmation").GetBoolean());
        Assert.Equal(0, resources.Lookups);
    }
    [Theory]
    [InlineData(null, HttpStatusCode.Unauthorized)]
    [InlineData(Roles.Tenant, HttpStatusCode.Forbidden)]
    [InlineData(Roles.Owner, HttpStatusCode.OK)]
    [InlineData(Roles.Staff, HttpStatusCode.OK)]
    public async Task AutomaticDiagnosticsRequiresAuthorizedRoleAndNoSelectedProfile(string? role, HttpStatusCode status)
    {
        using var root = new ApiFactory();
        var engine = new TestEngine(); var resources = new TestResources();
        using var factory = Configure(root, resources, new TestAssignments(), "Development", true, engine);
        using var client = factory.CreateClient();
        using var request = Request("diagnostics/auto", role, Image());
        var response = await client.SendAsync(request);
        Assert.Equal(status, response.StatusCode);
        Assert.Contains("no-store", response.Headers.CacheControl!.ToString());
        Assert.Null(engine.LastKind);
        if (status == HttpStatusCode.OK)
        {
            var json = await response.Content.ReadFromJsonAsync<System.Text.Json.JsonElement>();
            var analysis = json.GetProperty("analysis");
            Assert.Equal("cccd_front", analysis.GetProperty("detectedCategory").GetString());
            Assert.Equal("classified", analysis.GetProperty("classificationStatus").GetString());
            Assert.Equal(System.Text.Json.JsonValueKind.Null, analysis.GetProperty("classificationConfidence").ValueKind);
            Assert.Equal(System.Text.Json.JsonValueKind.Null, analysis.GetProperty("meterProposal").ValueKind);
            Assert.True(analysis.GetProperty("identityProposal").GetProperty("requiresConfirmation").GetBoolean());
            Assert.Equal(1, engine.AnalysisCalls);
            Assert.All(engine.Captured.ToArray(), value => Assert.Equal(0, value));
            Assert.Equal(0, resources.Lookups);
            Assert.DoesNotContain("sourceImageHash", await response.Content.ReadAsStringAsync());
        }
        else Assert.Equal(0, engine.AnalysisCalls);
    }

    [Theory]
    [InlineData("Production", true)]
    [InlineData("Staging", true)]
    [InlineData("Development", false)]
    public async Task AutomaticDiagnosticsRemainsDevelopmentOptIn(string environment, bool enabled)
    {
        using var root = new ApiFactory(); var engine = new TestEngine();
        using var factory = Configure(root, new TestResources(), new TestAssignments(), environment, enabled, engine);
        using var client = factory.CreateClient(); using var request = Request("diagnostics/auto", Roles.Owner, []);
        Assert.Equal(HttpStatusCode.NotFound, (await client.SendAsync(request)).StatusCode);
        Assert.Equal(0, engine.AnalysisCalls);
    }

    [Fact]
    public async Task AutomaticDiagnosticsRejectsInvalidImageAndMimeBeforeAnalysis()
    {
        using var root = new ApiFactory(); var engine = new TestEngine();
        using var factory = Configure(root, new TestResources(), new TestAssignments(), "Development", true, engine);
        using var client = factory.CreateClient();
        using var invalid = Request("diagnostics/auto", Roles.Staff, "invalid"u8.ToArray());
        Assert.Equal(HttpStatusCode.BadRequest, (await client.SendAsync(invalid)).StatusCode);
        using var oversized = Request("diagnostics/auto", Roles.Staff, new byte[5 * 1024 * 1024 + 1]);
        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, (await client.SendAsync(oversized)).StatusCode);
        using var mime = Request("diagnostics/auto", Roles.Staff, Image()); mime.Content!.Headers.ContentType = new("application/pdf");
        Assert.Equal(HttpStatusCode.UnsupportedMediaType, (await client.SendAsync(mime)).StatusCode);
        Assert.Equal(0, engine.AnalysisCalls);
    }

    private static readonly Guid UserId = Guid.NewGuid();

    [Theory]
    [InlineData("diagnostics/electricity-digital?decimalPlaces=1", HttpStatusCode.OK)]
    [InlineData("diagnostics/electricity-digital?decimalPlaces=5", HttpStatusCode.BadRequest)]
    [InlineData("diagnostics/electricity-digital?decimalPlaces=-1", HttpStatusCode.BadRequest)]
    [InlineData("diagnostics/identity-back?decimalPlaces=1", HttpStatusCode.BadRequest)]
    public async Task DiagnosticPrecisionIsExplicitValidatedAndMeterOnly(string route, HttpStatusCode expected)
    {
        using var root = new ApiFactory();
        var engine = new TestEngine();
        using var factory = Configure(root, new TestResources(), new TestAssignments(), "Development", true, engine);
        using var client = factory.CreateClient();
        using var request = Request(route, Roles.Staff, Image());
        var response = await client.SendAsync(request);
        Assert.Equal(expected, response.StatusCode);
        Assert.Contains("no-store", response.Headers.CacheControl!.ToString());
        if (expected == HttpStatusCode.OK)
        {
            using var json = System.Text.Json.JsonDocument.Parse(await response.Content.ReadAsStringAsync());
            var proposal = json.RootElement.GetProperty("proposal");
            Assert.Equal("00000000000.0", proposal.GetProperty("proposedFields").GetProperty("reading").GetString());
            Assert.True(proposal.GetProperty("requiresConfirmation").GetBoolean());
        }
        else Assert.Null(engine.LastKind);
    }

    [Fact]
    public async Task BusinessOcrIgnoresCallerPrecisionAndUsesTheServerMeter()
    {
        using var root = new ApiFactory();
        var resources = new TestResources { DecimalPlaces = 2 };
        using var factory = Configure(root, resources, new TestAssignments { Assigned = true });
        using var client = factory.CreateClient();
        using var request = Request($"meter-tasks/{resources.TaskId}?decimalPlaces=0", Roles.Staff, Image());
        var response = await client.SendAsync(request);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        using var json = System.Text.Json.JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal("0000000000.00", json.RootElement.GetProperty("proposedFields").GetProperty("reading").GetString());

        // In normal runtime, no meter inference or resource lookup takes place.
        var disabledResources = new TestResources();
        var disabledEngine = new TestEngine();
        using var disabled = Configure(root, disabledResources, new TestAssignments { Assigned = true },
            "Development", true, disabledEngine, meterRecognitionEnabled: false);
        using var manualClient = disabled.CreateClient();
        using var disabledMeter = Request($"meter-tasks/{disabledResources.TaskId}", Roles.Staff, Image());
        Assert.Equal(HttpStatusCode.NotFound, (await manualClient.SendAsync(disabledMeter)).StatusCode);
        using var disabledAuto = Request("diagnostics/auto", Roles.Staff, Image());
        Assert.Equal(HttpStatusCode.NotFound, (await manualClient.SendAsync(disabledAuto)).StatusCode);
        using var disabledProfile = Request("diagnostics/water-digital", Roles.Staff, Image());
        Assert.Equal(HttpStatusCode.NotFound, (await manualClient.SendAsync(disabledProfile)).StatusCode);
        Assert.Equal(0, disabledResources.Lookups);
        Assert.Null(disabledEngine.LastKind);
        Assert.Equal(0, disabledEngine.AnalysisCalls);
        using var identity = Request($"identity/{disabledResources.ResidentId}/front", Roles.Staff, Image());
        Assert.Equal(HttpStatusCode.OK, (await manualClient.SendAsync(identity)).StatusCode);
        Assert.Equal(OcrDocumentKind.IdentityFront, disabledEngine.LastKind);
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

    [Theory]
    [InlineData("identity-front", OcrDocumentKind.IdentityFront)]
    [InlineData("identity-back", OcrDocumentKind.IdentityBack)]
    [InlineData("electricity-mechanical", OcrDocumentKind.MechanicalElectricity)]
    [InlineData("electricity-digital", OcrDocumentKind.DigitalElectricity)]
    [InlineData("water-mechanical", OcrDocumentKind.MechanicalWater)]
    [InlineData("water-digital", OcrDocumentKind.DigitalWater)]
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
    public async Task CrossLocationMissingResourceAndClosedTaskAreRejected()
    {
        var resources = new TestResources(); var assignments = new TestAssignments();
        using var root = new ApiFactory(); using var factory = Configure(root, resources, assignments);
        using var client = factory.CreateClient();
        // Invalid bytes would return 400 if accidentally passed to the image pipeline.
        using var crossLocation = Request($"meter-tasks/{resources.TaskId}", Roles.Staff, []);
        Assert.Equal(HttpStatusCode.NotFound, (await client.SendAsync(crossLocation)).StatusCode);
        assignments.Assigned = true;
        using var missing = Request($"meter-tasks/{Guid.NewGuid()}", Roles.Staff, []);
        Assert.Equal(HttpStatusCode.NotFound, (await client.SendAsync(missing)).StatusCode);
        resources.Open = false;
        using var closed = Request($"meter-tasks/{resources.TaskId}", Roles.Staff, []);
        Assert.Equal(HttpStatusCode.Conflict, (await client.SendAsync(closed)).StatusCode);
    }

    [Fact]
    public async Task InvalidOversizedAndWrongMimeBodiesAreRejected()
    {
        var resources = new TestResources();
        using var root = new ApiFactory(); using var factory = Configure(root, resources, new TestAssignments { Assigned = true });
        using var client = factory.CreateClient();
        using var invalid = Request($"meter-tasks/{resources.TaskId}", Roles.Staff, "not-image"u8.ToArray());
        Assert.Equal(HttpStatusCode.BadRequest, (await client.SendAsync(invalid)).StatusCode);
        using var oversized = Request($"meter-tasks/{resources.TaskId}", Roles.Staff, new byte[5 * 1024 * 1024 + 1]);
        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, (await client.SendAsync(oversized)).StatusCode);
        using var mime = Request($"meter-tasks/{resources.TaskId}", Roles.Staff, Image());
        mime.Content!.Headers.ContentType = new("application/pdf");
        Assert.Equal(HttpStatusCode.UnsupportedMediaType, (await client.SendAsync(mime)).StatusCode);
    }

    [Theory]
    [InlineData("identity/{0}/front")]
    [InlineData("meter-tasks/{0}")]
    public async Task ProductionResourceAdapterFailsClosedWhenDatabaseIsUnavailable(string route)
    {
        using var root = new ApiFactory
        {
            ConnectionString = "Host=127.0.0.1;Port=1;Database=bhome_tests;Username=unconfigured;Timeout=1;Pooling=false"
        };
        using var factory = root.WithWebHostBuilder(builder => builder
            .ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(
                new Dictionary<string, string?> { ["Ocr:MeterRecognitionEnabled"] = "true" }))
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
        bool meterRecognitionEnabled = true, bool labEnabled = false, bool ocrEnabled = true)
        => root.WithWebHostBuilder(builder => builder.UseTestEnvironment(environment)
        .ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["MobileDevelopment:Enabled"] = diagnosticEnabled.ToString(),
            ["Ocr:MeterRecognitionEnabled"] = meterRecognitionEnabled.ToString(),
            ["Ocr:EnableAnonymousMeterLab"] = labEnabled.ToString(),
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
            services.AddSingleton<IAutomaticOcrService>(provider => provider.GetRequiredService<LocalOcrService>());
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
        public Guid ResidentId { get; } = Guid.NewGuid(); public Guid TaskId { get; } = Guid.NewGuid();
        public bool Open { get; set; } = true;
        public int? DecimalPlaces { get; set; }
        public int Lookups { get; private set; }
        public List<(Guid TaskId, OcrProposal Proposal)> Recorded { get; } = [];
        private readonly Guid locationId = Guid.NewGuid();
        public Task<OcrWorkflowResource?> FindIdentityAsync(Guid id, CancellationToken token)
        { Lookups++; return Task.FromResult(id == ResidentId ? new OcrWorkflowResource(new(locationId, null), Open, OcrDocumentKind.IdentityFront) : null); }
        public Task<OcrWorkflowResource?> FindMeterTaskAsync(Guid id, CancellationToken token)
        { Lookups++; return Task.FromResult(id == TaskId ? new OcrWorkflowResource(new(locationId, null), Open, OcrDocumentKind.DigitalWater, DecimalPlaces) : null); }
        public Task RecordMeterProposalAsync(Guid taskId, OcrProposal proposal, CancellationToken token)
        { Recorded.Add((taskId, proposal)); return Task.CompletedTask; }
    }

    private sealed class TestAssignments : IStaffLocationAccess
    {
        public bool Assigned { get; set; }
        public Task<bool> IsAssignedAsync(Guid staff, Guid location, CancellationToken token) => Task.FromResult(Assigned);
    }
    private sealed class TestEngine : IOcrEngine, IOcrAnalysisEngine
    {
        public int AnalysisCalls { get; private set; }
        public ReadOnlyMemory<byte> Captured { get; private set; }
        public Task<OcrImageAnalysis> AnalyzeAsync(ReadOnlyMemory<byte> image, CancellationToken token)
        {
            AnalysisCalls++; Captured = image;
            return Task.FromResult(new OcrImageAnalysis(new OcrText([
                new("CĂN CƯỚC CÔNG DÂN", .99f), new("Số: 000000000000", .99f),
                new("Họ và tên: NGƯỜI KIỂM THỬ", .99f), new("Ngày sinh: 01/02/2000", .99f)], "synthetic-test", [])));
        }
        public OcrDocumentKind? LastKind { get; private set; }
        public MeterOcrRegion? LastRegion { get; private set; }
        public int FullCalls { get; private set; }
        public int FramedCalls { get; private set; }
        public int LabRegionCalls { get; private set; }
        public IReadOnlyList<string> Warnings { get; init; } = [];
        public IReadOnlyList<OcrLine>? LabLines { get; init; }
        public string? LabSelected { get; init; }
        public Task<OcrText> RecognizeAsync(ReadOnlyMemory<byte> image, OcrDocumentKind kind, CancellationToken token)
        { FullCalls++; return Recognize(image, kind); }
        public Task<OcrText> RecognizeFramedMeterAsync(ReadOnlyMemory<byte> image, OcrDocumentKind kind, MeterOcrRegion region, CancellationToken token)
        { FramedCalls++; LastRegion = region; return Recognize(image, kind); }
        public Task<OcrText> RecognizeMeterLabRegionAsync(ReadOnlyMemory<byte> image, OcrDocumentKind kind, MeterOcrRegion region, CancellationToken token)
        {
            LabRegionCalls++; LastRegion = region;
            if (LabSelected is not null)
            {
                LastKind = kind; Captured = image;
                return Task.FromResult(new OcrText([new(LabSelected, .9f)], "synthetic-test", Warnings));
            }
            if (LabLines is null) return Recognize(image, kind);
            LastKind = kind; Captured = image;
            return Task.FromResult(new OcrText([], "synthetic-test", Warnings) { LabObservedLines = LabLines });
        }
        private Task<OcrText> Recognize(ReadOnlyMemory<byte> image, OcrDocumentKind kind)
        {
            LastKind = kind;
            Captured = image;
            var text = kind switch
            {
                OcrDocumentKind.MechanicalElectricity or OcrDocumentKind.DigitalElectricity => "000000000000 kWh",
                OcrDocumentKind.MechanicalWater or OcrDocumentKind.DigitalWater => "000000000000 m3",
                _ => "000000000000"
            };
            return Task.FromResult(new OcrText([new(text, .9f)], "synthetic-test", Warnings));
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
