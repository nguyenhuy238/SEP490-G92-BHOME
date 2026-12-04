using System.Net;
using System.Security.Cryptography;
using System.Text.Json;
using BHome.Api.Controllers.Development;
using BHome.Application.Ocr;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.FileProviders;
using Microsoft.ML.OnnxRuntime.Tensors;
using OpenCvSharp;

namespace BHome.IntegrationTests.Ocr;

public sealed class MeterTrainingTests : IDisposable
{
    private readonly string workspace = Path.Combine(Path.GetTempPath(), "bhome-training-test-" + Guid.NewGuid().ToString("N"));
    private string? inertPython;
    private string? inertScript;
    private string Root => Path.Combine(workspace, ".tools", "ocr-training");
    private static readonly JsonSerializerOptions WebJson = new(JsonSerializerDefaults.Web);
    private static byte[] Image(string text = "001.23")
    {
        using var image = new Mat(80, 160, MatType.CV_8UC3, new Scalar(255, 255, 255));
        Cv2.PutText(image, text, new Point(8, 48), HersheyFonts.HersheySimplex, .9, new Scalar(0, 0, 0));
        return image.ImEncode(".jpg");
    }

    private MeterTrainingController Controller(byte[]? bytes = null, string environment = "Development", bool enabled = true,
        string ip = "192.168.1.15", string reading = "001.23", string query = "?decimalPlaces=2&roiX=0&roiY=0&roiWidth=1&roiHeight=1",
        string? group = null, bool actualPython = false, bool ppocr = false)
    {
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["MobileDevelopment:Enabled"] = "true",
            ["Ocr:Enabled"] = "true",
            ["Ocr:EnableAnonymousMeterLab"] = "true",
            ["Ocr:LabTraining:Enabled"] = enabled.ToString(),
            ["Ocr:LabTraining:Root"] = Root,
            ["Ocr:LabTraining:PythonExecutable"] = actualPython ? inertPython ?? Environment.GetEnvironmentVariable("BHOME_OCR_TRAINING_TEST_PYTHON") : null,
            ["Ocr:LabTraining:ScriptPath"] = actualPython || ppocr ? inertScript ?? Environment.GetEnvironmentVariable("BHOME_OCR_TRAINING_TEST_SCRIPT") : null,
            ["Ocr:LabTraining:PpOcrPythonExecutable"] = ppocr ? Environment.GetEnvironmentVariable("BHOME_OCR_PPOCR_TEST_PYTHON") : null,
            ["Ocr:LabTraining:PpOcrBundle"] = ppocr ? Environment.GetEnvironmentVariable("BHOME_OCR_PPOCR_TEST_BUNDLE") : null
        }).Build();
        var context = new DefaultHttpContext();
        context.Connection.RemoteIpAddress = IPAddress.Parse(ip);
        context.Request.Headers["X-Ocr-Reading"] = reading;
        if (group is not null) context.Request.Headers["X-Ocr-Group"] = group;
        context.Request.Headers["X-Ocr-Raw-Reading"] = "001.22";
        context.Request.Headers["X-Ocr-Safe-Reading"] = "001.22";
        context.Request.Headers["X-Ocr-Engine-Version"] = "synthetic-engine-1";
        context.Request.QueryString = new QueryString(query);
        context.Request.ContentType = "image/jpeg";
        context.Request.Body = new MemoryStream(bytes ?? []);
        return new MeterTrainingController(new TestEnvironment { EnvironmentName = environment }, config)
        { ControllerContext = new ControllerContext { HttpContext = context } };
    }

    [Theory]
    [InlineData("Staging", true, "192.168.1.15")]
    [InlineData("Production", true, "127.0.0.1")]
    [InlineData("Development", false, "192.168.1.15")]
    [InlineData("Development", true, "8.8.8.8")]
    public async Task DisabledOrPublicRequestDoesNotCreateFiles(string environment, bool enabled, string ip)
    {
        var controller = Controller(environment: environment, enabled: enabled, ip: ip);
        Assert.IsType<NotFoundResult>(await controller.Status(default));
        Assert.IsType<NotFoundResult>(await controller.Save("digital-water", default));
        Assert.IsType<NotFoundResult>(await controller.Start(new("digital-water", 1), default));
        Assert.IsType<NotFoundResult>(await controller.Predict(new string('a', 32), "digital-water", default));
        Assert.False(Directory.Exists(Root));
    }

    [Fact]
    public async Task ForwardedRequestsAreRejectedBeforePersistence()
    {
        var forwarded = Controller();
        forwarded.Request.Headers["X-Forwarded-For"] = "8.8.8.8";
        Assert.IsType<NotFoundResult>(await forwarded.Status(default));
        Assert.IsType<NotFoundResult>(await forwarded.Save("digital-water", default));
        Assert.IsType<NotFoundResult>(await forwarded.Start(new("digital-water", 1), default));
        Assert.IsType<NotFoundResult>(await forwarded.Predict(new string('a', 32), "digital-water", default));
        Assert.False(Directory.Exists(Root));
    }

    [Fact]
    public async Task SavePreservesExactImageLabelAndFrameWithIdempotencyAndConflict()
    {
        var bytes = Image();
        var id = Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();
        var first = Assert.IsType<OkObjectResult>(await Controller(bytes).Save("digital-water", default));
        var options = new JsonSerializerOptions(JsonSerializerDefaults.Web);
        var response = JsonSerializer.SerializeToElement(first.Value, options);
        Assert.Equal(id, response.GetProperty("id").GetString());
        Assert.False(response.GetProperty("duplicate").GetBoolean());
        var directory = Path.Combine(Root, "dataset", id);
        Assert.Equal(bytes, await File.ReadAllBytesAsync(Path.Combine(directory, "image.jpg")));
        var metadata = JsonSerializer.Deserialize<MeterTrainingController.Sample>(await File.ReadAllTextAsync(Path.Combine(directory, "sample.json")), options)!;
        Assert.Equal("001.23", metadata.Reading);
        Assert.Equal(2, metadata.DecimalPlaces);
        Assert.Equal(new MeterOcrRegion(0, 0, 1, 1), metadata.Roi);
        Assert.Equal("photo-" + id, metadata.Group);
        Assert.Equal("001.22", metadata.RawReading);
        Assert.Equal("synthetic-engine-1", metadata.EngineVersion);
        var retry = Assert.IsType<OkObjectResult>(await Controller(bytes).Save("digital-water", default));
        Assert.True(JsonSerializer.SerializeToElement(retry.Value, options).GetProperty("duplicate").GetBoolean());
        Assert.IsType<ConflictObjectResult>(await Controller(bytes, reading: "001.24").Save("digital-water", default));
        Assert.Single(Directory.GetDirectories(Path.Combine(Root, "dataset")));
        var status = Assert.IsType<OkObjectResult>(await Controller().Status(default));
        Assert.Equal(1, JsonSerializer.SerializeToElement(status.Value, options).GetProperty("counts").GetProperty("digital-water").GetInt32());
    }

    [Fact]
    public async Task OldGroupHeadersAreIgnoredAndLegacySampleReplayDoesNotRewriteMetadata()
    {
        var bytes = Image();
        var id = Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();
        Assert.IsType<OkObjectResult>(await Controller(bytes, group: "obsolete-client-group").Save("digital-water", default));
        var path = Path.Combine(Root, "dataset", id, "sample.json");
        var saved = JsonSerializer.Deserialize<MeterTrainingController.Sample>(await File.ReadAllTextAsync(path), WebJson)!;
        Assert.Equal("photo-" + id, saved.Group);
        // Simulate an existing old-format sample only inside the disposable test root.
        await File.WriteAllTextAsync(path, JsonSerializer.Serialize(saved with { Group = "legacy-meter" }, WebJson));
        var original = await File.ReadAllBytesAsync(path);
        Assert.True(Body(await Controller(bytes).Save("digital-water", default)).GetProperty("duplicate").GetBoolean());
        Assert.True(Body(await Controller(bytes, group: "different obsolete group").Save("digital-water", default)).GetProperty("duplicate").GetBoolean());
        Assert.Equal(original, await File.ReadAllBytesAsync(path));
        Assert.IsType<ConflictObjectResult>(await Controller(bytes, reading: "001.24").Save("digital-water", default));
    }

    [Theory]
    [InlineData("1.2", "?decimalPlaces=2&roiX=0&roiY=0&roiWidth=1&roiHeight=1", "training_invalid_reading")]
    [InlineData("001.23", "?roiX=0&roiY=0&roiWidth=1&roiHeight=1", "training_precision_required")]
    [InlineData("001.23", "?decimalPlaces=2", "training_roi_required")]
    [InlineData("001.23", "?decimalPlaces=2&roiX=0&roiY=0&roiWidth=0.05&roiHeight=0.05", "meter_roi_too_small")]
    public async Task InvalidLabelOrFrameDoesNotPersist(string reading, string query, string code)
    {
        var error = await Assert.ThrowsAsync<OcrInputException>(() => Controller(Image(), reading: reading, query: query).Save("digital-water", default));
        Assert.Equal(code, error.Code);
        Assert.False(Directory.Exists(Root));
    }

    [Fact]
    public async Task ElectricityTrainingUsesFixedPrecisionAndExactLabelWithoutSelection()
    {
        var bytes = Image("00000.1");
        var id = Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();
        const string frame = "?roiX=0&roiY=0&roiWidth=1&roiHeight=1";
        Assert.IsType<OkObjectResult>(await Controller(bytes, reading: "00000.1", query: frame).Save("mechanical-electricity", default));
        var saved = JsonSerializer.Deserialize<MeterTrainingController.Sample>(await File.ReadAllTextAsync(Path.Combine(Root, "dataset", id, "sample.json")), WebJson)!;
        Assert.Equal("00000.1", saved.Reading);
        Assert.Equal(1, saved.DecimalPlaces);
        Assert.IsType<OkObjectResult>(await Controller(bytes, reading: "00000.1", query: frame + "&decimalPlaces=1").Save("mechanical-electricity", default));
    }

    [Theory]
    [InlineData("0000.1", "", "training_invalid_reading")]
    [InlineData("000000.1", "", "training_invalid_reading")]
    [InlineData("000001", "", "training_invalid_reading")]
    [InlineData("00000.1", "&decimalPlaces=0", "invalid_meter_precision")]
    public async Task InvalidElectricityLabelDoesNotPersist(string reading, string extra, string code)
    {
        var error = await Assert.ThrowsAsync<OcrInputException>(() => Controller(Image(), reading: reading,
            query: "?roiX=0&roiY=0&roiWidth=1&roiHeight=1" + extra).Save("mechanical-electricity", default));
        Assert.Equal(code, error.Code);
        Assert.False(Directory.Exists(Root));
    }

    [Fact]
    public async Task RejectsTrainingWithInsufficientPhotos()
    {
        await Controller(Image()).Save("digital-water", default);
        Assert.IsType<BadRequestObjectResult>(await Controller().Start(new("digital-water", 1), default));
        Assert.IsType<OcrInputException>(await Record.ExceptionAsync(() => Controller().Start(new("digital-water", 51), default)));
        Assert.Empty(Directory.GetDirectories(Path.Combine(Root, "runs")));
    }

    private static JsonElement Body(IActionResult result) =>
        JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(result).Value, WebJson);

    private async Task<JsonElement> SaveSynthetic(int index, string profile = "digital-water",
        string? group = null, bool actualPython = false)
    {
        var reading = $"00{index:D2}.23";
        return Body(await Controller(Image(reading), reading: reading, group: group,
            actualPython: actualPython).Save(profile, default));
    }

    private async Task<MeterTrainingController.LearningStatus> Learning(string profile, bool actualPython = false) =>
        Body(await Controller(actualPython: actualPython).Status(default)).GetProperty("perProfile").GetProperty(profile)
            .Deserialize<MeterTrainingController.LearningStatus>(WebJson)!;

    private string[] RunDirectories() => Directory.GetDirectories(Path.Combine(Root, "runs"));

    private void ConfigureInertRuntime()
    {
        // These tests exercise readiness and must never launch a process. The
        // markers satisfy the file checks without any external Python runtime.
        Directory.CreateDirectory(workspace);
        inertPython = Path.Combine(workspace, "not-an-executable");
        inertScript = Path.Combine(workspace, "train_lab_meter.py");
        File.WriteAllText(inertPython, "inert test marker");
        File.WriteAllText(inertScript, "# inert test marker");
    }

    [Fact]
    public async Task VirginStatusDoesNotCreateTrainingWorkspace()
    {
        var status = Body(await Controller().Status(default));
        Assert.True(status.GetProperty("enabled").GetBoolean());
        Assert.Equal(0, status.GetProperty("total").GetInt32());
        Assert.Empty(status.GetProperty("runs").EnumerateArray());
        Assert.Equal(JsonValueKind.Null, status.GetProperty("run").ValueKind);
        Assert.All(status.GetProperty("perProfile").EnumerateObject(), profile =>
        {
            Assert.Equal(0, profile.Value.GetProperty("sampleCount").GetInt32());
            Assert.Equal("collecting", profile.Value.GetProperty("learningState").GetString());
        });
        Assert.False(Directory.Exists(workspace));
    }

    [Fact]
    public async Task PrimaryPpModelRequiresExplicitLocalDevelopmentOptInAndDoesNotInventReading()
    {
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["MobileDevelopment:Enabled"] = "true",
            ["Ocr:Enabled"] = "true",
            ["Ocr:EnableAnonymousMeterLab"] = "true",
            ["Ocr:LabTraining:Enabled"] = "true",
            ["Ocr:LabTraining:Root"] = Root
        }).Build();
        var context = new DefaultHttpContext();
        context.Connection.RemoteIpAddress = IPAddress.Loopback;
        var environment = new TestEnvironment();
        var roi = new MeterOcrRegion(0, 0, 1, 1);
        Assert.Null(await MeterTrainingController.RecognizeLatestPp(environment, config, context, roi, default));
        config["Ocr:LabTraining:UseLatestPpCandidate"] = "true";
        Assert.Equal("training_candidate_unavailable", (await Assert.ThrowsAsync<OcrInputException>(() =>
            MeterTrainingController.RecognizeLatestPp(environment, config, context, roi, default))).Code);
        Assert.False(Directory.Exists(workspace));
        context.Connection.RemoteIpAddress = IPAddress.Parse("8.8.8.8");
        Assert.Null(await MeterTrainingController.RecognizeLatestPp(environment, config, context, roi, default));
        context.Connection.RemoteIpAddress = IPAddress.Loopback;
        context.Request.Headers["Forwarded"] = "for=8.8.8.8";
        Assert.Null(await MeterTrainingController.RecognizeLatestPp(environment, config, context, roi, default));
        context.Request.Headers.Clear();
        environment.EnvironmentName = "Production";
        Assert.Null(await MeterTrainingController.RecognizeLatestPp(environment, config, context, roi, default));
    }

    [ImportedPpFact]
    public async Task ImportedPpModelIsPrimaryForLocalLabAndRetainsNewPhotoCount()
    {
        // Explicit opt-in for the local seed smoke; read only, never train or persist.
        var importedRoot = Environment.GetEnvironmentVariable("BHOME_OCR_IMPORTED_LAB_TEST_ROOT")!;
        var runId = Environment.GetEnvironmentVariable("BHOME_OCR_IMPORTED_LAB_TEST_RUN")!;
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["MobileDevelopment:Enabled"] = "true",
            ["Ocr:Enabled"] = "true",
            ["Ocr:EnableAnonymousMeterLab"] = "true",
            ["Ocr:LabTraining:Enabled"] = "true",
            ["Ocr:LabTraining:Root"] = importedRoot,
            ["Ocr:LabTraining:UseLatestPpCandidate"] = "true"
        }).Build();
        var environment = new TestEnvironment();
        var context = new DefaultHttpContext();
        context.Connection.RemoteIpAddress = IPAddress.Loopback;
        var controller = new MeterTrainingController(environment, config)
        { ControllerContext = new ControllerContext { HttpContext = context } };
        var status = Body(await controller.Status(default));
        Assert.Equal(runId, status.GetProperty("run").GetProperty("id").GetString());
        using var manifest = JsonDocument.Parse(await File.ReadAllTextAsync(Path.Combine(importedRoot, "runs", runId, "manifest.json")));
        var seedIds = manifest.RootElement.GetProperty("splits").EnumerateObject()
            .SelectMany(split => split.Value.EnumerateArray().Select(row => row.GetProperty("id").GetString()!)).ToHashSet();
        var samples = Directory.EnumerateDirectories(Path.Combine(importedRoot, "dataset"))
            .Where(path => Path.GetFileName(path).Length == 64 && !seedIds.Contains(Path.GetFileName(path)))
            .Select(path => (Path: path, Metadata: JsonSerializer.Deserialize<MeterTrainingController.Sample>(File.ReadAllText(Path.Combine(path, "sample.json")), WebJson)!))
            .Where(row => row.Metadata.Profile == "mechanical-electricity").ToArray();
        Assert.NotEmpty(samples);
        var learning = status.GetProperty("perProfile").GetProperty("mechanical-electricity");
        Assert.Equal(samples.Length, learning.GetProperty("newSamples").GetInt32());
        var exact = 0; var wrong = 0; var rejected = 0;
        foreach (var sample in samples)
        {
            var bytes = await File.ReadAllBytesAsync(Directory.EnumerateFiles(sample.Path, "image.*").Single());
            using var stream = new MemoryStream(bytes);
            context.Request.Body = stream;
            var roi = sample.Metadata.Roi;
            context.Request.QueryString = new QueryString(FormattableString.Invariant($"?decimalPlaces=1&roiX={roi.X}&roiY={roi.Y}&roiWidth={roi.Width}&roiHeight={roi.Height}"));
            var lab = new MeterOcrLabController(environment, config, new RejectingOcr())
            { ControllerContext = new ControllerContext { HttpContext = context } };
            var response = Body(await lab.Extract("mechanical-electricity", default));
            var raw = response.GetProperty("rawProposal");
            Assert.Equal("lab-ppocr-" + runId, raw.GetProperty("engineVersion").GetString());
            Assert.False(response.GetProperty("proposal").GetProperty("proposedFields").TryGetProperty("reading", out _));
            if (!raw.GetProperty("proposedFields").TryGetProperty("reading", out var reading)) rejected++;
            else if (reading.GetString() == sample.Metadata.Reading) exact++;
            else wrong++;
        }
        Assert.True(wrong == 0 && exact >= 1, $"Seed probe: exact={exact}, wrong={wrong}, rejected={rejected}");
        Console.WriteLine($"Imported primary PP model: exact={exact}, wrong={wrong}, rejected={rejected}; seed={seedIds.Count}; new={samples.Length}.");
    }

    private sealed class RejectingOcr : IOcrService
    {
        public Task<OcrProposal> ExtractAsync(Stream input, OcrInputKind kind, CancellationToken token) => throw new InvalidOperationException("Legacy OCR must not run.");
        public Task<OcrProposal> ExtractAsync(Stream input, OcrDocumentKind kind, CancellationToken token) => throw new InvalidOperationException("Legacy OCR must not run.");
    }

    private sealed class ImportedPpFactAttribute : FactAttribute
    {
        public ImportedPpFactAttribute()
        {
            if (string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("BHOME_OCR_IMPORTED_LAB_TEST_ROOT")) ||
                string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("BHOME_OCR_IMPORTED_LAB_TEST_RUN")))
                Skip = "Requires explicit local seed workspace; read-only integration smoke.";
        }
    }

    [Fact]
    public async Task AutomaticLearningDoesNotLaunchBeforeTwelveUniquePhotosForEachProfile()
    {
        ConfigureInertRuntime();
        // Eleven distinct photos and duplicate retries cannot launch training.
        for (var index = 0; index < 11; index++)
        {
            var result = await SaveSynthetic(index, actualPython: true);
            Assert.Equal("collecting", result.GetProperty("learning").GetProperty("state").GetString());
        }
        Assert.True((await SaveSynthetic(10, actualPython: true)).GetProperty("duplicate").GetBoolean());
        Assert.Empty(RunDirectories());
        Assert.Equal(11, (await Learning("digital-water", true)).GroupCount);
        // Another profile's photos do not contribute to the threshold.
        for (var index = 20; index < 31; index++)
        {
            var result = await SaveSynthetic(index, "mechanical-water", "same-old-client-group", true);
            Assert.Equal("collecting", result.GetProperty("learning").GetProperty("state").GetString());
        }
        var water = await Learning("mechanical-water", true);
        Assert.Equal(11, water.SampleCount);
        Assert.Equal(11, water.GroupCount);
        Assert.Equal("collecting", water.LearningState);
        Assert.Empty(RunDirectories());
    }

    [Fact]
    public async Task MissingTrainingRuntimeDoesNotPreventSavingOrDoubleCountDuplicate()
    {
        for (var index = 0; index < 12; index++)
        {
            var result = await SaveSynthetic(index);
            Assert.False(result.GetProperty("duplicate").GetBoolean());
            Assert.Equal(index < 11 ? "collecting" : "unavailable", result.GetProperty("learning").GetProperty("state").GetString());
        }
        var retry = await SaveSynthetic(11);
        Assert.True(retry.GetProperty("duplicate").GetBoolean());
        Assert.Equal("unavailable", retry.GetProperty("learning").GetProperty("state").GetString());
        var status = await Learning("digital-water");
        Assert.Equal(12, status.SampleCount);
        Assert.Equal(12, status.GroupCount);
        Assert.Equal(12, status.NewSamples);
        Assert.Equal("unavailable", status.LearningState);
        Assert.Equal(12, Directory.GetDirectories(Path.Combine(Root, "dataset")).Length);
        Assert.Empty(RunDirectories());
        Assert.Equal(0, (await Learning("mechanical-water")).SampleCount);
    }

    [Fact]
    public async Task PollingAndDuplicateSaveNeverLaunchEligibleBatchWhenRuntimeBecomesAvailable()
    {
        // Save while runtime is unavailable, then configure it. GET and idempotent
        // retries must not initiate a new process or rewrite the existing samples.
        for (var index = 0; index < 12; index++) await SaveSynthetic(index);
        ConfigureInertRuntime();
        var before = Directory.GetFiles(Root, "*", SearchOption.AllDirectories)
            .ToDictionary(path => path, path => (File.GetLastWriteTimeUtc(path), Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(path)))));
        for (var poll = 0; poll < 3; poll++)
        {
            var status = await Learning("digital-water", true);
            Assert.Equal("queued", status.LearningState);
            Assert.Equal(12, status.NewSamples);
        }
        var retry = await SaveSynthetic(11, actualPython: true);
        Assert.True(retry.GetProperty("duplicate").GetBoolean());
        Assert.Empty(RunDirectories());
        var after = Directory.GetFiles(Root, "*", SearchOption.AllDirectories)
            .ToDictionary(path => path, path => (File.GetLastWriteTimeUtc(path), Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(path)))));
        Assert.Equal(before.OrderBy(pair => pair.Key), after.OrderBy(pair => pair.Key));
    }

    private async Task<MeterTrainingController.RunStatus> WaitForCompletedRun(string profile, int sampleCount, CancellationToken token)
    {
        while (true)
        {
            var status = Body(await Controller(actualPython: true).Status(token));
            var runs = status.GetProperty("runs").Deserialize<MeterTrainingController.RunStatus[]>(WebJson)!;
            foreach (var run in runs)
            {
                var path = Path.Combine(Root, "runs", run.Id, "request.json");
                if (!File.Exists(path)) continue;
                var request = JsonSerializer.Deserialize<JsonElement>(await File.ReadAllTextAsync(path, token));
                if (request.GetProperty("profile").GetString() != profile ||
                    request.GetProperty("sampleCount").GetInt32() != sampleCount) continue;
                Assert.True(request.GetProperty("automatic").GetBoolean());
                Assert.False(run.State == "failed", run.Message);
                if (run.State != "completed" || File.Exists(Path.Combine(Root, "runs", run.Id, ".training.lock"))) continue;
                Assert.True(run.Report!.Value.GetProperty("parityPassed").GetBoolean());
                Assert.False(run.Report.Value.GetProperty("runtimeEnabled").GetBoolean());
                return run;
            }
            await Task.Delay(250, token);
        }
    }

    [LocalTrainingPythonFact]
    public async Task ConfirmedSamplesAutomaticallyTrainPredictAndFineTuneOnlyTheSameProfile()
    {
        using var deadline = new CancellationTokenSource(TimeSpan.FromMinutes(5));
        for (var index = 0; index < 11; index++)
        {
            var saved = await SaveSynthetic(index, actualPython: true);
            Assert.Equal("collecting", saved.GetProperty("learning").GetProperty("state").GetString());
        }
        Assert.Empty(RunDirectories());
        // Another meter type does not contribute toward the threshold for digital water.
        for (var index = 40; index < 51; index++) await SaveSynthetic(index, "mechanical-water", actualPython: true);
        Assert.Empty(RunDirectories());
        var twelfth = await SaveSynthetic(11, actualPython: true);
        Assert.Equal("queued", twelfth.GetProperty("learning").GetProperty("state").GetString());
        Assert.Single(RunDirectories());
        Assert.True((await SaveSynthetic(11, actualPython: true)).GetProperty("duplicate").GetBoolean());
        Assert.Single(RunDirectories());
        // A second profile reaches its threshold during the first training process.
        // It must queue, not start a concurrent Python process.
        var queued = await SaveSynthetic(51, "mechanical-water", actualPython: true);
        Assert.Equal("queued", queued.GetProperty("learning").GetProperty("state").GetString());
        Assert.Single(RunDirectories());
        Assert.Equal("queued", (await Learning("mechanical-water", true)).LearningState);
        var first = await WaitForCompletedRun("digital-water", 12, deadline.Token);
        var report = first.Report!.Value;
        Assert.Equal("initial", report.GetProperty("trainingMode").GetString());
        Assert.Equal(12, report.GetProperty("splitCounts").EnumerateObject().Sum(part => part.Value.GetInt32()));
        var learning = await Learning("digital-water", true);
        Assert.Equal("up_to_date", learning.LearningState);
        Assert.Equal(0, learning.NewSamples);
        Assert.Equal(12, (await Learning("mechanical-water", true)).SampleCount);
        var test = report.GetProperty("rows")[0];
        var bytes = await File.ReadAllBytesAsync(Path.Combine(Root, "dataset", test.GetProperty("id").GetString()!, "image.jpg"), deadline.Token);
        var prediction = Body(await Controller(bytes).Predict(first.Id, "digital-water", deadline.Token));
        Assert.Equal(test.GetProperty("candidate").GetString(), prediction.GetProperty("rawReading").GetString());
        var inferredPrecision = Body(await Controller(bytes, query: "?roiX=0&roiY=0&roiWidth=1&roiHeight=1")
            .Predict(first.Id, "digital-water", deadline.Token));
        Assert.Equal(prediction.GetProperty("rawReading").GetString(), inferredPrecision.GetProperty("rawReading").GetString());
        Assert.IsType<NotFoundResult>(await Controller(bytes).Predict(first.Id, "mechanical-water", deadline.Token));
        // No further save or manual start is required for the waiting profile.
        var other = await WaitForCompletedRun("mechanical-water", 12, deadline.Token);
        Assert.Equal("initial", other.Report!.Value.GetProperty("trainingMode").GetString());
        Assert.Equal(JsonValueKind.Null, other.Report.Value.GetProperty("parentRunId").ValueKind);
        Assert.Equal("up_to_date", (await Learning("mechanical-water", true)).LearningState);

        for (var index = 12; index < 23; index++)
        {
            var saved = await SaveSynthetic(index, actualPython: true);
            Assert.Equal("up_to_date", saved.GetProperty("learning").GetProperty("state").GetString());
            Assert.Equal(2, RunDirectories().Length);
        }
        Assert.Equal(11, (await Learning("digital-water", true)).NewSamples);
        var next = await SaveSynthetic(23, actualPython: true);
        Assert.Equal("queued", next.GetProperty("learning").GetProperty("state").GetString());
        var second = await WaitForCompletedRun("digital-water", 24, deadline.Token);
        Assert.NotEqual(first.Id, second.Id);
        Assert.Equal("fine-tune", second.Report!.Value.GetProperty("trainingMode").GetString());
        Assert.Equal(first.Id, second.Report.Value.GetProperty("parentRunId").GetString());
        Assert.Equal(24, second.Report.Value.GetProperty("splitCounts").EnumerateObject().Sum(part => part.Value.GetInt32()));
        Assert.Equal(3, RunDirectories().Length);
        Assert.Equal("up_to_date", (await Learning("digital-water", true)).LearningState);
        Assert.Equal(0, (await Learning("digital-water", true)).NewSamples);
        Assert.Equal("up_to_date", (await Learning("mechanical-water", true)).LearningState);
    }

    [Fact]
    public async Task CandidateRequiresCompletedSameProfileVerifiedRunAndValidParent()
    {
        var id = new string('a', 32);
        var controller = Controller(Image());
        Assert.IsType<NotFoundResult>(await controller.Predict("../escape", "digital-water", default));
        Assert.IsType<NotFoundResult>(await controller.Predict(id, "digital-water", default));
        Assert.IsType<BadRequestObjectResult>(await controller.Start(new("digital-water", 1, id), default));
        var directory = Path.Combine(Root, "runs", id);
        Directory.CreateDirectory(directory);
        await File.WriteAllTextAsync(Path.Combine(directory, "status.json"), JsonSerializer.Serialize(new
        {
            id,
            state = "completed",
            message = "synthetic",
            report = new { profile = "digital-water", runId = id, parityPassed = true, modelSha256 = new string('0', 64) }
        }));
        await File.WriteAllBytesAsync(Path.Combine(directory, "recognition.onnx"), new byte[] { 1, 2, 3 });
        Assert.IsType<NotFoundResult>(await controller.Predict(id, "mechanical-water", default));
        var error = await Assert.ThrowsAsync<OcrInputException>(() => controller.Predict(id, "digital-water", default));
        Assert.Equal("training_candidate_checksum_mismatch", error.Code);
    }

    [Fact]
    public void CandidateCtcDecodingPreservesLeadingZerosAndDecimalPoint()
    {
        var tensor = new DenseTensor<float>(new[] { 1, 80, 12 });
        int[] sequence = [1, 1, 0, 1, 2, 11, 3, 3, 4];
        for (var i = 0; i < sequence.Length; i++) tensor[0, i, sequence[i]] = 1;
        Assert.Equal("001.23", MeterTrainingCandidate.Decode(tensor));
    }

    [Fact]
    public async Task ElectricityDoesNotFallBackToScratchWhenPpOcrBundleIsMissing()
    {
        const string profile = "mechanical-electricity";
        const string frame = "?roiX=0&roiY=0&roiWidth=1&roiHeight=1";
        for (var index = 0; index < 12; index++)
        {
            var reading = $"{index:D5}.3";
            var saved = Body(await Controller(Image(reading.Replace(".", "")), reading: reading, query: frame, actualPython: true).Save(profile, default));
            Assert.Equal(index < 11 ? "collecting" : "unavailable", saved.GetProperty("learning").GetProperty("state").GetString());
        }
        Assert.Empty(RunDirectories());
        var learning = await Learning(profile, true);
        Assert.Equal(12, learning.SampleCount);
        Assert.Contains("PP-OCR", learning.Message);
        Assert.IsType<BadRequestObjectResult>(await Controller(actualPython: true).Start(new(profile, 1), default));
        Assert.Empty(RunDirectories());
    }

    [LocalPpOcrFact]
    public async Task RealPpOcrElectricityTrainingAndDotNetCandidateComparisonOnSyntheticSixWheelImages()
    {
        const string profile = "mechanical-electricity";
        const string frame = "?roiX=0&roiY=0&roiWidth=1&roiHeight=1";
        for (var index = 0; index < 12; index++)
        {
            var reading = $"{index:D5}.3";
            Assert.IsType<OkObjectResult>(await Controller(Image(reading.Replace(".", "")), reading: reading,
                query: frame).Save(profile, default));
        }
        var controller = Controller(ppocr: true);
        var started = Assert.IsType<AcceptedResult>(await controller.Start(new(profile, 1), default));
        var run = Assert.IsType<MeterTrainingController.RunStatus>(started.Value);
        using var deadline = new CancellationTokenSource(TimeSpan.FromMinutes(5));
        MeterTrainingController.RunStatus? completed = null;
        var options = new JsonSerializerOptions(JsonSerializerDefaults.Web);
        while (!deadline.IsCancellationRequested)
        {
            var status = Assert.IsType<OkObjectResult>(await controller.Status(deadline.Token));
            completed = JsonSerializer.SerializeToElement(status.Value, options).GetProperty("run").Deserialize<MeterTrainingController.RunStatus>(options);
            if (completed?.State is "completed" or "failed") break;
            await Task.Delay(250, deadline.Token);
        }
        Assert.NotNull(completed);
        Assert.True(completed.State == "completed", completed.Message);
        var report = completed.Report!.Value;
        Assert.True(report.GetProperty("parityPassed").GetBoolean());
        Assert.Equal("ppocr-meter-rec-v1", report.GetProperty("architecture").GetString());
        Assert.Equal("pretrained-fine-tune", report.GetProperty("trainingMode").GetString());
        Assert.Matches("^[0-9a-f]{64}$", report.GetProperty("pretrainedSha256").GetString()!);
        Assert.Equal("six-visible-digits-v1", report.GetProperty("labelFormat").GetString());
        Assert.Equal(2, report.GetProperty("testCount").GetInt32());
        var test = report.GetProperty("rows")[0];
        var sampleId = test.GetProperty("id").GetString()!;
        var expectedRaw = test.GetProperty("candidate").GetString();
        var bytes = await File.ReadAllBytesAsync(Path.Combine(Root, "dataset", sampleId, "image.jpg"));
        var prediction = Assert.IsType<OkObjectResult>(await Controller(bytes, query: frame).Predict(run.Id, profile, default));
        var result = JsonSerializer.SerializeToElement(prediction.Value, options);
        Assert.Equal(expectedRaw, result.GetProperty("rawReading").GetString());
        Assert.Equal(test.GetProperty("candidateReading").GetString(), result.GetProperty("reading").GetString());
        var lockPath = Path.Combine(Root, "runs", run.Id, ".training.lock");
        while (File.Exists(lockPath)) await Task.Delay(50, deadline.Token);
    }

    public void Dispose()
    {
        if (Directory.Exists(workspace)) Directory.Delete(workspace, true);
    }

    private sealed class TestEnvironment : IWebHostEnvironment
    {
        public string EnvironmentName { get; set; } = "Development";
        public string ApplicationName { get; set; } = "BHome";
        public string ContentRootPath { get; set; } = "";
        public IFileProvider ContentRootFileProvider { get; set; } = new NullFileProvider();
        public string WebRootPath { get; set; } = "";
        public IFileProvider WebRootFileProvider { get; set; } = new NullFileProvider();
    }

    private sealed class LocalTrainingPythonFactAttribute : FactAttribute
    {
        public LocalTrainingPythonFactAttribute()
        {
            if (!File.Exists(Environment.GetEnvironmentVariable("BHOME_OCR_TRAINING_TEST_PYTHON")) ||
                !File.Exists(Environment.GetEnvironmentVariable("BHOME_OCR_TRAINING_TEST_SCRIPT")))
                Skip = "Requires an explicitly configured local Python training runtime; never downloads dependencies.";
        }
    }

    private sealed class LocalPpOcrFactAttribute : FactAttribute
    {
        public LocalPpOcrFactAttribute()
        {
            if (!File.Exists(Environment.GetEnvironmentVariable("BHOME_OCR_PPOCR_TEST_PYTHON")) ||
                !File.Exists(Environment.GetEnvironmentVariable("BHOME_OCR_PPOCR_TEST_BUNDLE")) ||
                !File.Exists(Environment.GetEnvironmentVariable("BHOME_OCR_TRAINING_TEST_SCRIPT")))
                Skip = "Requires verified local PP-OCR bundle and Python runtime; never downloads dependencies.";
        }
    }
}
