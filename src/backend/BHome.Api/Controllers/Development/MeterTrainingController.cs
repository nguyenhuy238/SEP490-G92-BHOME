using System.Diagnostics;
using System.Net;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.RegularExpressions;
using BHome.Api.Controllers.Ocr;
using BHome.Application.Ocr;
using BHome.Infrastructure.Ocr;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using OpenCvSharp;

namespace BHome.Api.Controllers.Development;

// Separate, explicitly enabled local research workspace. Never touches business records
// or the pinned runtime OCR model directory. No caller-controlled file/command paths.
[ApiController, Route("api/v1/ocr/meter-lab/training")]
[AllowAnonymous, ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
public sealed class MeterTrainingController(IWebHostEnvironment environment, IConfiguration configuration) : ControllerBase
{
    private static readonly SemaphoreSlim Gate = new(1, 1);
    // The Python status can become completed just before the process exits.
    // Track actual child lifetime under Gate as well as persisted status.
    private static readonly HashSet<string> LiveProcesses = new(StringComparer.Ordinal);
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private static readonly string[] Profiles = ["mechanical-water", "digital-water", "mechanical-electricity", "digital-electricity"];
    private const int MaxBytes = 5 * 1024 * 1024;
    private const int MaxSamples = 2000;
    private const long MaxDatasetBytes = 2L * 1024 * 1024 * 1024;
    private const int LearningBatch = 12;
    private const int MinimumGroups = 6;
    private const int InitialEpochs = 20;
    private const int FollowUpEpochs = 10;
    private const string PpOcrArchitecture = "ppocr-meter-rec-v1";

    private bool Enabled => EnabledFor(environment, configuration, HttpContext);

    private static bool EnabledFor(IWebHostEnvironment environment, IConfiguration configuration, HttpContext context) =>
        environment.IsDevelopment() && configuration.GetValue<bool>("MobileDevelopment:Enabled") &&
        configuration.GetValue<bool>("Ocr:Enabled") && configuration.GetValue<bool>("Ocr:EnableAnonymousMeterLab") &&
        configuration.GetValue<bool>("Ocr:LabTraining:Enabled") && LocalAddress(context.Connection.RemoteIpAddress) &&
        !context.Request.Headers.ContainsKey("X-Forwarded-For") && !context.Request.Headers.ContainsKey("Forwarded");

    internal static bool LocalAddress(IPAddress? address)
    {
        if (address is null) return false;
        if (address.IsIPv4MappedToIPv6) address = address.MapToIPv4();
        if (IPAddress.IsLoopback(address)) return true;
        var bytes = address.GetAddressBytes();
        return bytes.Length == 4 && (bytes[0] == 10 || bytes[0] == 192 && bytes[1] == 168 ||
            bytes[0] == 172 && bytes[1] is >= 16 and <= 31);
    }

    private string Root(bool create = true) => RootFor(configuration, create);

    private static string RootFor(IConfiguration configuration, bool create)
    {
        var configured = configuration["Ocr:LabTraining:Root"];
        if (string.IsNullOrWhiteSpace(configured) || !Path.IsPathFullyQualified(configured))
            throw new OcrInputException("training_root_not_configured");
        var root = Path.GetFullPath(configured);
        if (!string.Equals(Path.GetFileName(root), "ocr-training", StringComparison.OrdinalIgnoreCase) ||
            !string.Equals(Path.GetFileName(Path.GetDirectoryName(root)), ".tools", StringComparison.OrdinalIgnoreCase))
            throw new OcrInputException("training_root_not_configured");
        EnsureDirectory(root, create);
        EnsureDirectory(Path.Combine(root, "dataset"), create);
        EnsureDirectory(Path.Combine(root, "runs"), create);
        return root;
    }

    private static void EnsureDirectory(string path, bool create = true)
    {
        for (DirectoryInfo? current = new(path); current is not null; current = current.Parent)
        {
            try
            {
                if (System.IO.File.GetAttributes(current.FullName).HasFlag(FileAttributes.ReparsePoint))
                    throw new OcrInputException("training_unsafe_path");
            }
            catch (FileNotFoundException) { }
            catch (DirectoryNotFoundException) { }
        }
        if (create) Directory.CreateDirectory(path);
    }

    private static bool HexId(string value, int length) => value.Length == length && value.All(c => c is >= '0' and <= '9' or >= 'a' and <= 'f');
    private static bool SafeFile(string path) => System.IO.File.Exists(path) &&
        !System.IO.File.GetAttributes(path).HasFlag(FileAttributes.ReparsePoint);

    private static IEnumerable<string> Directories(string parent, int idLength) => !Directory.Exists(parent) ? [] : Directory.EnumerateDirectories(parent)
        .Where(path => HexId(Path.GetFileName(path), idLength) && !System.IO.File.GetAttributes(path).HasFlag(FileAttributes.ReparsePoint));

    private static T? Read<T>(string path) where T : class
    {
        if (!SafeFile(path)) return null;
        // The trainer atomically replaces status.json while the phone polls it (Windows requires delete sharing).
        using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        if (stream.Length > 2 * 1024 * 1024) throw new OcrInputException("training_metadata_too_large");
        return JsonSerializer.Deserialize<T>(stream, Json);
    }
    private static void Write<T>(string path, T value)
    {
        var temporary = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            System.IO.File.WriteAllText(temporary, JsonSerializer.Serialize(value, Json));
            System.IO.File.Move(temporary, path, true);
        }
        finally { if (System.IO.File.Exists(temporary)) System.IO.File.Delete(temporary); }
    }

    public sealed record Sample(string Id, string Profile, string Reading, int DecimalPlaces, MeterOcrRegion Roi,
        string Group, string? RawReading, string? SafeReading, string EngineVersion, DateTimeOffset CreatedAtUtc);
    public sealed record RunRequest(string Profile, int Epochs = 20, string? ParentRunId = null);
    public sealed record RunStatus(string Id, string State, string Message, int? Epoch = null, int? Epochs = null, JsonElement? Report = null, string? ManifestSha256 = null);
    private sealed record RunAttempt(string Profile, int SampleCount, bool Automatic, string? Architecture = null);
    public sealed record LearningStatus(int SampleCount, int GroupCount, int NewSamples, string LearningState, string Message);

    private static Sample[] Samples(string root) => Directories(Path.Combine(root, "dataset"), 64)
        .Select(path => Read<Sample>(Path.Combine(path, "sample.json"))).OfType<Sample>().ToArray();

    private static RunStatus[] Runs(string root) => Directories(Path.Combine(root, "runs"), 32)
        .OrderByDescending(Directory.GetCreationTimeUtc).Select(path => Read<RunStatus>(Path.Combine(path, "status.json")) is { } status
            ? status with { Id = Path.GetFileName(path) } : null)
        .OfType<RunStatus>().ToArray();

    private static RunAttempt? Attempt(string root, RunStatus run) => Read<RunAttempt>(Path.Combine(root, "runs", run.Id, "request.json"));

    private static bool IsCandidate(RunStatus run, string profile) => run.State == "completed" &&
        run.Report is { ValueKind: JsonValueKind.Object } report &&
        report.TryGetProperty("profile", out var candidateProfile) && candidateProfile.GetString() == profile &&
        report.TryGetProperty("runId", out var runId) && runId.GetString() == run.Id &&
        report.TryGetProperty("parityPassed", out var parity) && parity.ValueKind == JsonValueKind.True &&
        report.TryGetProperty("modelSha256", out var hash) && hash.GetString() is { } value && HexId(value, 64);

    private static string? Architecture(RunStatus run) => run.Report is { ValueKind: JsonValueKind.Object } report &&
        report.TryGetProperty("architecture", out var value) && value.ValueKind == JsonValueKind.String ? value.GetString() : null;

    private static string TrainingArchitecture(string profile) => profile == "mechanical-electricity" ? PpOcrArchitecture : "lab-meter-ctc-v1";

    private static bool IsTrainingParent(RunStatus run, string profile) => IsCandidate(run, profile) &&
        Architecture(run) == TrainingArchitecture(profile) &&
        (profile != "mechanical-electricity" || run.ManifestSha256 is { } hash && HexId(hash, 64));

    // Explicit local-only opt-in: the newest completed PP checkpoint is the
    // primary Lab reader and the next training parent. Never promote to tasks.
    internal static async Task<OcrProposal?> RecognizeLatestPp(IWebHostEnvironment environment,
        IConfiguration configuration, HttpContext context, MeterOcrRegion roi, CancellationToken token)
    {
        if (!configuration.GetValue<bool>("Ocr:LabTraining:UseLatestPpCandidate") ||
            !EnabledFor(environment, configuration, context)) return null;
        var root = RootFor(configuration, create: false);
        RunStatus? candidate;
        await Gate.WaitAsync(token);
        try { candidate = Runs(root).FirstOrDefault(r => IsTrainingParent(r, "mechanical-electricity")); }
        finally { Gate.Release(); }
        if (candidate?.Report is not { } report)
            throw new OcrInputException("training_candidate_unavailable");
        var path = Path.Combine(root, "runs", candidate.Id, "recognition.onnx");
        var buffer = new byte[MaxBytes + 1];
        try
        {
            var length = 0;
            while (length < buffer.Length)
            {
                var read = await context.Request.Body.ReadAsync(buffer.AsMemory(length), token);
                if (read == 0) break;
                length += read;
            }
            ImagePreprocessor.ValidateHeader(buffer.AsSpan(0, length), MaxBytes, 12_000_000);
            var raw = await MeterTrainingCandidate.PredictLocated(path, report.GetProperty("modelSha256").GetString()!,
                buffer.AsMemory(0, length), roi, token, report, candidate.ManifestSha256!);
            var reading = MeterLabElectricityFormat.Normalize(raw);
            string[] warnings = reading is null ? ["lab_electricity_six_digits_required"] : ["lab_trained_candidate_review"];
            // No calibrated confidence or automatic safe proposal: the person
            // must confirm the actual display before saving a training sample.
            return new OcrProposal(reading is null ? new Dictionary<string, string>() :
                new Dictionary<string, string> { ["reading"] = reading }, "lab-ppocr-" + candidate.Id)
            {
                Warnings = warnings,
                MissingFields = reading is null ? ["reading"] : [],
                IsFallback = reading is null,
                LabDiagnostic = new(raw.Length == 0 ? [] : [new MeterLabLine(raw, 0)], warnings,
                    reading is null ? "reading_not_extracted" : "needs_confirmation")
            };
        }
        finally { CryptographicOperations.ZeroMemory(buffer); }
    }

    private static int TrainedCount(RunStatus? run)
    {
        if (run?.Report is not { ValueKind: JsonValueKind.Object } report ||
            !report.TryGetProperty("splitCounts", out var counts) || counts.ValueKind != JsonValueKind.Object) return 0;
        return counts.EnumerateObject().Where(p => p.Name is "train" or "validation" or "test" or "val")
            .Sum(p => p.Value.TryGetInt32(out var count) && count is >= 0 and <= MaxSamples ? count : 0);
    }

    private static bool Active(RunStatus run) => run.State is "queued" or "running";
    private static bool HasActive(string root, RunStatus[] runs) => runs.Any(Active) ||
        runs.Any(run => LiveProcesses.Contains(Path.Combine(root, "runs", run.Id)));

    private static bool RuntimeAvailable(string? python, string? script) =>
        !string.IsNullOrWhiteSpace(python) && Path.IsPathFullyQualified(python) && SafeFile(python) &&
        !string.IsNullOrWhiteSpace(script) && Path.IsPathFullyQualified(script) && SafeFile(script) &&
        Path.GetFileName(script) == "train_lab_meter.py";

    private sealed record TrainingRuntime(string? Python, string? Script, string? PpOcrPython, string? PpOcrBundle)
    {
        public string? Interpreter(string profile) => profile == "mechanical-electricity" ? PpOcrPython : Python;
        public bool Ready(string profile) => RuntimeAvailable(Interpreter(profile), Script) &&
            (profile != "mechanical-electricity" || PpOcrBundle is { } bundle && Path.IsPathFullyQualified(bundle) &&
                Path.GetFileName(bundle) == "bundle.json" && SafeFile(bundle) && new FileInfo(bundle).Length <= 1024 * 1024);
    }

    private TrainingRuntime Runtime() => new(configuration["Ocr:LabTraining:PythonExecutable"], configuration["Ocr:LabTraining:ScriptPath"],
        configuration["Ocr:LabTraining:PpOcrPythonExecutable"], configuration["Ocr:LabTraining:PpOcrBundle"]);

    private static LearningStatus LearningFor(string root, string profile, Sample[] samples, RunStatus[] runs, bool runtimeReady)
    {
        var selected = samples.Where(s => s.Profile == profile).ToArray();
        var count = selected.Length;
        var groups = selected.Select(s => s.Group).Distinct().Count();
        var parent = runs.FirstOrDefault(r => IsTrainingParent(r, profile));
        var fresh = Math.Max(0, count - TrainedCount(parent));
        var current = runs.FirstOrDefault(r => Active(r) && Attempt(root, r)?.Profile == profile);
        LearningStatus Result(string state, string message) => new(count, groups, fresh, state, message);
        if (current is not null) return Result(current.State, "AI đang học từ các mẫu đã xác nhận.");
        if (count < LearningBatch)
            return Result("collecting", $"Đang tích lũy mẫu: {count}/{LearningBatch} ảnh khác nhau.");
        // Old datasets retain their historical split assignments. New photos
        // have independent photo IDs, never a caller-entered physical meter ID.
        if (groups < MinimumGroups)
            return Result("collecting", "Đã đủ số ảnh nhưng cần thêm ảnh mới để chia tập huấn luyện.");
        if (fresh < LearningBatch) return Result("up_to_date", $"Đã học xong. Đã có {fresh}/{LearningBatch} mẫu mới cho lần học tiếp theo.");
        var lastAttempt = runs.FirstOrDefault(r => Attempt(root, r) is { } attempt && attempt.Profile == profile &&
            (profile != "mechanical-electricity" || attempt.Architecture == PpOcrArchitecture));
        if (lastAttempt?.State == "failed" && Attempt(root, lastAttempt) is { } failed && count <= failed.SampleCount)
            return Result("unavailable", "Lần học trước chưa thành công. Mẫu vẫn được lưu; AI sẽ thử lại khi có mẫu mới.");
        if (!runtimeReady) return Result("unavailable", profile == "mechanical-electricity"
            ? "Đã lưu mẫu. Chưa cấu hình checkpoint và môi trường fine-tune PP-OCR local."
            : "Đã lưu mẫu nhưng chưa cấu hình môi trường huấn luyện local.");
        return Result("queued", HasActive(root, runs) ? "Đã đủ mẫu. AI sẽ học khi lượt huấn luyện hiện tại kết thúc."
            : "Đã đủ mẫu. AI sẽ bắt đầu học khi lưu mẫu mới.");
    }

    // Called only while Gate is held. A saved sample is durable before learning starts.
    private static LearningStatus TryAutoLearn(string root, string profile, TrainingRuntime runtime, bool start)
    {
        var samples = Samples(root);
        var runs = Runs(root);
        var ready = runtime.Ready(profile);
        var learning = LearningFor(root, profile, samples, runs, ready);
        if (!start || learning.LearningState != "queued" || HasActive(root, runs)) return learning;
        var parent = runs.FirstOrDefault(r => IsTrainingParent(r, profile));
        var run = Launch(root, new RunRequest(profile, parent is null ? InitialEpochs : FollowUpEpochs, parent?.Id),
            learning.SampleCount, runtime, automatic: true);
        return run is null ? learning with { LearningState = "unavailable", Message = "Đã lưu mẫu nhưng chưa khởi động được huấn luyện." }
            : learning with { LearningState = "queued", Message = "Đã lưu mẫu. AI đang chuẩn bị học." };
    }

    private LearningStatus AfterSave(string root, string profile, bool duplicate)
    {
        try
        {
            return TryAutoLearn(root, profile, Runtime(), !duplicate);
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or JsonException or OcrInputException or InvalidOperationException)
        {
            // Do not report a successfully persisted sample as a failed upload.
            return new(0, 0, 0, "unavailable", "Mẫu đã lưu. Chưa kiểm tra được trạng thái học; hãy tải lại thống kê.");
        }
    }

    [HttpGet("status")]
    public async Task<IActionResult> Status(CancellationToken token)
    {
        if (!Enabled) return NotFound();
        await Gate.WaitAsync(token);
        try
        {
            var root = Root(create: false);
            var samples = Samples(root);
            var runs = Runs(root);
            var runtime = Runtime();
            // Even after many runs for one profile, retain the latest completed
            // candidate for every other profile so the lab can test what it learned.
            var visibleRuns = runs.Take(20).Concat(Profiles.Select(p => runs.FirstOrDefault(r => IsCandidate(r, p))).OfType<RunStatus>())
                .Concat(Profiles.Select(p => runs.FirstOrDefault(r => IsTrainingParent(r, p))).OfType<RunStatus>())
                .DistinctBy(r => r.Id).ToArray();
            return Ok(new
            {
                enabled = true,
                counts = Profiles.ToDictionary(p => p, p => samples.Count(s => s.Profile == p)),
                total = samples.Length,
                perProfile = Profiles.ToDictionary(p => p, p => LearningFor(root, p, samples, runs, runtime.Ready(p))),
                run = runs.FirstOrDefault(Active) ?? runs.FirstOrDefault(),
                runs = visibleRuns
            });
        }
        finally { Gate.Release(); }
    }

    private string? Header(string name) => Request.Headers.TryGetValue(name, out var value) && value.Count == 1 ? value[0] : null;
    internal static bool ValidReading(string? reading, int precision) => precision is >= 0 and <= 4 && reading is { Length: >= 1 and <= 17 } &&
        Regex.IsMatch(reading, precision == 0 ? @"\A[0-9]{1,12}\z" : $@"\A[0-9]{{1,12}}\.[0-9]{{{precision}}}\z", RegexOptions.CultureInvariant);
    private static string? OptionalReading(string? reading) => reading is { Length: >= 1 and <= 17 } &&
        Regex.IsMatch(reading, @"\A[0-9]{1,12}(\.[0-9]{1,4})?\z", RegexOptions.CultureInvariant) ? reading : null;

    [HttpPost("samples/{profile}"), EnableRateLimiting("MeterOcrLab")]
    [Consumes("image/jpeg", "image/png"), RequestSizeLimit(MaxBytes)]
    public async Task<IActionResult> Save(string profile, CancellationToken token)
    {
        if (!Enabled) return NotFound();
        if (!Profiles.Contains(profile)) throw new OcrInputException("unsupported_profile");
        var precision = MeterLabElectricityFormat.Precision(profile, Request.Query) ?? throw new OcrInputException("training_precision_required");
        var roi = MeterOcrQuery.ReadRegion(Request.Query) ?? throw new OcrInputException("training_roi_required");
        var reading = Header("X-Ocr-Reading");
        if (!ValidReading(reading, precision)) throw new OcrInputException("training_invalid_reading");
        if (profile == "mechanical-electricity" && MeterLabElectricityFormat.Normalize(reading) != reading)
            throw new OcrInputException("training_invalid_reading");
        var version = Header("X-Ocr-Engine-Version");
        if (version is null || !Regex.IsMatch(version, @"\A[a-zA-Z0-9_.-]{1,160}\z", RegexOptions.CultureInvariant)) version = "unknown";
        var buffer = new byte[MaxBytes + 1];
        try
        {
            var length = 0;
            while (length < buffer.Length)
            {
                var count = await Request.Body.ReadAsync(buffer.AsMemory(length), token);
                if (count == 0) break;
                length += count;
            }
            ImagePreprocessor.ValidateHeader(buffer.AsSpan(0, length), MaxBytes, 12_000_000);
            var png = buffer[0] == 137;
            if (png != string.Equals(Request.ContentType, "image/png", StringComparison.OrdinalIgnoreCase))
                throw new OcrInputException("training_image_type_mismatch");
            using (var image = Cv2.ImDecode(buffer.AsSpan(0, length), ImreadModes.Color))
            {
                if (image.Empty() || (long)image.Width * image.Height > 12_000_000) throw new OcrInputException("corrupted_image");
                _ = ImagePreprocessor.RegionRect(image.Size(), roi);
            }
            var id = Convert.ToHexString(SHA256.HashData(buffer.AsSpan(0, length))).ToLowerInvariant();
            // Use the exact content digest as a photo-level split key. Ignore
            // obsolete client group headers; never require user-entered IDs.
            var sample = new Sample(id, profile, reading!, precision, roi, "photo-" + id,
                OptionalReading(Header("X-Ocr-Raw-Reading")), OptionalReading(Header("X-Ocr-Safe-Reading")), version, DateTimeOffset.UtcNow);
            await Gate.WaitAsync(token);
            try
            {
                var root = Root();
                var dataset = Path.Combine(root, "dataset");
                var destination = Path.Combine(dataset, id);
                if (Directory.Exists(destination))
                {
                    EnsureDirectory(destination);
                    var old = Read<Sample>(Path.Combine(destination, "sample.json"));
                    if (old is null || old.Id != id || old.Profile != profile || old.Reading != reading || old.DecimalPlaces != precision || old.Roi != roi)
                        return Conflict(new { code = "training_sample_conflict" });
                    var existingLearning = AfterSave(root, profile, duplicate: true);
                    return Ok(new { id, duplicate = true, learning = new { state = existingLearning.LearningState, existingLearning.Message } });
                }
                var existing = Directories(dataset, 64).ToArray();
                if (existing.Length >= MaxSamples || existing.Sum(path => new[] { "image.jpg", "image.png" }.Select(name => Path.Combine(path, name))
                    .Where(SafeFile).Sum(file => new FileInfo(file).Length)) + length > MaxDatasetBytes)
                    return Conflict(new { code = "training_dataset_full" });
                var temporary = Path.Combine(dataset, ".pending-" + Guid.NewGuid().ToString("N"));
                Directory.CreateDirectory(temporary);
                try
                {
                    await using (var stream = new FileStream(Path.Combine(temporary, png ? "image.png" : "image.jpg"), FileMode.CreateNew, FileAccess.Write))
                        await stream.WriteAsync(buffer.AsMemory(0, length), token);
                    Write(Path.Combine(temporary, "sample.json"), sample);
                    Directory.Move(temporary, destination);
                    var learning = AfterSave(root, profile, duplicate: false);
                    return Ok(new { id, duplicate = false, learning = new { state = learning.LearningState, learning.Message } });
                }
                finally { if (Directory.Exists(temporary)) Directory.Delete(temporary, true); }
            }
            finally { Gate.Release(); }
        }
        finally { CryptographicOperations.ZeroMemory(buffer); }
    }

    [HttpPost("runs"), EnableRateLimiting("MeterOcrLab"), RequestSizeLimit(4096)]
    public async Task<IActionResult> Start([FromBody] RunRequest request, CancellationToken token)
    {
        if (!Enabled) return NotFound();
        if (!Profiles.Contains(request.Profile) || request.Epochs is < 1 or > 50) throw new OcrInputException("training_invalid_run");
        await Gate.WaitAsync(token);
        try
        {
            var root = Root();
            var runs = Runs(root);
            if (HasActive(root, runs)) return Conflict(new { code = "training_already_running" });
            if (request.ParentRunId is { } parent && (!HexId(parent, 32) || !runs.Any(run => run.Id == parent && IsTrainingParent(run, request.Profile))))
                return BadRequest(new { code = "training_invalid_parent" });
            if (request.Profile == "mechanical-electricity" && request.ParentRunId is null &&
                configuration.GetValue<bool>("Ocr:LabTraining:UseLatestPpCandidate"))
            {
                var latest = runs.FirstOrDefault(r => IsTrainingParent(r, request.Profile));
                if (latest is null) return BadRequest(new { code = "training_candidate_unavailable" });
                request = request with { ParentRunId = latest.Id };
            }
            var samples = Samples(root).Where(s => s.Profile == request.Profile).ToArray();
            if (samples.Length < LearningBatch || samples.Select(s => s.Group).Distinct().Count() < MinimumGroups)
                return BadRequest(new { code = "training_insufficient_samples" });
            var runtime = Runtime();
            if (!runtime.Ready(request.Profile))
                return BadRequest(new { code = "training_runtime_not_configured" });
            var started = Launch(root, request, samples.Length, runtime, automatic: false);
            return started is null ? BadRequest(new { code = "training_runtime_unavailable" }) : Accepted(started);
        }
        finally { Gate.Release(); }
    }

    private static RunStatus? Launch(string root, RunRequest request, int sampleCount, TrainingRuntime runtime, bool automatic)
    {
        var python = runtime.Interpreter(request.Profile)!;
        var script = runtime.Script!;
        var id = Guid.NewGuid().ToString("N");
        var directory = Path.Combine(root, "runs", id);
        Directory.CreateDirectory(directory);
        var statusPath = Path.Combine(directory, "status.json");
        var queued = new RunStatus(id, "queued", "Đang chuẩn bị training local.", Epochs: request.Epochs);
        Write(Path.Combine(directory, "request.json"), new RunAttempt(request.Profile, sampleCount, automatic, TrainingArchitecture(request.Profile)));
        Write(statusPath, queued);
        var start = new ProcessStartInfo(python)
        {
            UseShellExecute = false,
            CreateNoWindow = true,
            WorkingDirectory = Path.GetDirectoryName(script)!,
            RedirectStandardOutput = true,
            RedirectStandardError = true
        };
        foreach (var argument in new[] { script, "--root", root, "--run-id", id, "--profile", request.Profile,
                "--epochs", request.Epochs.ToString(System.Globalization.CultureInfo.InvariantCulture) }) start.ArgumentList.Add(argument);
        if (request.ParentRunId is { } parentRunId)
        {
            start.ArgumentList.Add("--parent-run-id");
            start.ArgumentList.Add(parentRunId);
        }
        if (request.Profile == "mechanical-electricity")
        {
            start.ArgumentList.Add("--ppocr-bundle");
            start.ArgumentList.Add(runtime.PpOcrBundle!);
        }
        // Do not forward API connection strings/provider keys to the trainer.
        string[] runtimeVariables = ["PATH", "SystemRoot", "WINDIR", "TEMP", "TMP", "USERPROFILE", "LOCALAPPDATA", "APPDATA",
                "HOMEDRIVE", "HOMEPATH", "HOME", "LD_LIBRARY_PATH", "CUDA_PATH", "CUDA_VISIBLE_DEVICES"];
        foreach (var key in start.Environment.Keys.ToArray())
            if (!runtimeVariables.Contains(key, StringComparer.OrdinalIgnoreCase)) start.Environment.Remove(key);
        start.Environment["PYTHONDONTWRITEBYTECODE"] = "1";
        start.Environment["PYTHONNOUSERSITE"] = "1";
        try
        {
            var process = Process.Start(start) ?? throw new InvalidOperationException();
            process.OutputDataReceived += (_, _) => { };
            process.ErrorDataReceived += (_, _) => { };
            process.BeginOutputReadLine();
            process.BeginErrorReadLine();
            LiveProcesses.Add(directory);
            _ = ObserveExit(process, statusPath, id, root, runtime);
            return queued;
        }
        catch (Exception exception) when (exception is InvalidOperationException or System.ComponentModel.Win32Exception)
        {
            Write(statusPath, queued with { State = "failed", Message = "Không khởi động được Python training." });
            return null;
        }
    }

    // Explicit research comparison only; the normal OCR and every business task retain the pinned models.
    [HttpPost("runs/{id}/predict/{profile}"), EnableRateLimiting("MeterOcrLab")]
    [Consumes("image/jpeg", "image/png"), RequestSizeLimit(MaxBytes)]
    public async Task<IActionResult> Predict(string id, string profile, CancellationToken token)
    {
        if (!Enabled) return NotFound();
        if (!HexId(id, 32) || !Profiles.Contains(profile)) return NotFound();
        var precision = MeterLabElectricityFormat.Precision(profile, Request.Query);
        var roi = MeterOcrQuery.ReadRegion(Request.Query) ?? throw new OcrInputException("training_roi_required");
        var root = Root();
        var directory = Path.Combine(root, "runs", id);
        if (!Directory.Exists(directory) || System.IO.File.GetAttributes(directory).HasFlag(FileAttributes.ReparsePoint)) return NotFound();
        var status = Read<RunStatus>(Path.Combine(directory, "status.json"));
        if (status?.State != "completed" || status.Report is not { ValueKind: JsonValueKind.Object } report ||
            !report.TryGetProperty("profile", out var selected) || selected.GetString() != profile ||
            !report.TryGetProperty("runId", out var runId) || runId.GetString() != id ||
            !report.TryGetProperty("parityPassed", out var parity) || parity.ValueKind != JsonValueKind.True ||
            !report.TryGetProperty("modelSha256", out var hash) || hash.GetString() is not { } expected || !HexId(expected, 64))
            return NotFound();
        var model = Path.Combine(directory, "recognition.onnx");
        if (!SafeFile(model) || new FileInfo(model).Length > 64 * 1024 * 1024) return NotFound();
        var buffer = new byte[MaxBytes + 1];
        try
        {
            var length = 0;
            while (length < buffer.Length)
            {
                var count = await Request.Body.ReadAsync(buffer.AsMemory(length), token);
                if (count == 0) break;
                length += count;
            }
            ImagePreprocessor.ValidateHeader(buffer.AsSpan(0, length), MaxBytes, 12_000_000);
            var watch = Stopwatch.StartNew();
            var raw = Architecture(status) == PpOcrArchitecture
                ? await MeterTrainingCandidate.Predict(model, expected, buffer.AsMemory(0, length), roi, token, report, status.ManifestSha256 ?? "")
                : await MeterTrainingCandidate.Predict(model, expected, buffer.AsMemory(0, length), roi, token);
            var reading = profile == "mechanical-electricity" ? MeterLabElectricityFormat.Normalize(raw) :
                precision is null ? OptionalReading(raw) : ValidReading(raw, precision.Value) ? raw : null;
            return Ok(new { runId = id, rawReading = raw, reading, elapsedMilliseconds = watch.ElapsedMilliseconds });
        }
        finally { CryptographicOperations.ZeroMemory(buffer); }
    }

    private static async Task ObserveExit(Process process, string statusPath, string id, string root, TrainingRuntime runtime)
    {
        using (process)
        {
            await process.WaitForExitAsync();
            await Gate.WaitAsync();
            try
            {
                LiveProcesses.Remove(Path.Combine(root, "runs", id));
                var last = Read<RunStatus>(statusPath);
                if (last?.State is "queued" or "running")
                    Write(statusPath, new RunStatus(id, "failed", "Tiến trình training dừng trước khi hoàn tất."));
                // Finish other eligible batches saved while the previous run was busy.
                // A failed run is not retried endlessly without additional confirmed samples.
                if (Directory.Exists(root))
                    foreach (var profile in Profiles)
                    {
                        TryAutoLearn(root, profile, runtime, start: true);
                        if (HasActive(root, Runs(root))) break;
                    }
            }
            catch (Exception error) when (error is IOException or UnauthorizedAccessException or JsonException or OcrInputException or InvalidOperationException) { }
            finally { Gate.Release(); }
        }
    }
}
