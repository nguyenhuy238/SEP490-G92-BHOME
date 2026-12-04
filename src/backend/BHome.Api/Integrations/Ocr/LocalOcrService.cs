using System.Security.Cryptography;
using System.Diagnostics;
using BHome.Application.Common;
using BHome.Application.Ocr;
using Microsoft.Extensions.Logging;

namespace BHome.Infrastructure.Ocr;

// Singleton: bounds the entire read/preprocess/inference pipeline, including queued requests.
public sealed class LocalOcrService : IOcrService, IAutomaticOcrService, IExperimentalMeterOcrService, IDisposable
{
    private readonly OcrOptions options;
    private readonly Lazy<IOcrEngine> engine;
    private readonly ILogger<LocalOcrService> logger;
    private readonly SemaphoreSlim slots;

    public LocalOcrService(OcrOptions options, Lazy<IOcrEngine> engine, ILogger<LocalOcrService> logger)
    {
        this.options = options; this.engine = engine; this.logger = logger;
        slots = new SemaphoreSlim(options.MaxConcurrency, options.MaxConcurrency);
    }

    public Task<OcrProposal> ExtractAsync(Stream temporaryInput, OcrInputKind kind, CancellationToken cancellationToken)
        => ExtractAsync(temporaryInput, kind switch
        {
            OcrInputKind.IdentityCard => OcrDocumentKind.IdentityFront,
            OcrInputKind.MeterReading => OcrDocumentKind.DigitalElectricity,
            _ => throw new OcrInputException("unsupported_profile")
        }, cancellationToken);

    public Task<OcrProposal> ExtractAsync(Stream temporaryInput, OcrDocumentKind kind, CancellationToken cancellationToken)
        => ExtractCoreAsync(temporaryInput, kind, null, cancellationToken);

    public Task<OcrProposal> ExtractFramedMeterAsync(Stream temporaryInput, OcrDocumentKind kind, MeterOcrRegion region, CancellationToken cancellationToken)
    {
        if (kind is not (OcrDocumentKind.MechanicalElectricity or OcrDocumentKind.DigitalElectricity or
            OcrDocumentKind.MechanicalWater or OcrDocumentKind.DigitalWater)) throw new OcrInputException("unsupported_profile");
        return ExtractCoreAsync(temporaryInput, kind, region, cancellationToken);
    }

    public Task<OcrProposal> ExtractMeterLabRegionAsync(Stream temporaryInput, OcrDocumentKind kind, MeterOcrRegion region, CancellationToken cancellationToken)
    {
        if (kind is not (OcrDocumentKind.MechanicalElectricity or OcrDocumentKind.DigitalElectricity or
            OcrDocumentKind.MechanicalWater or OcrDocumentKind.DigitalWater)) throw new OcrInputException("unsupported_profile");
        ArgumentNullException.ThrowIfNull(region);
        return ExtractCoreAsync(temporaryInput, kind, region, cancellationToken, labRegionOnly: true);
    }

    private Task<OcrProposal> ExtractCoreAsync(Stream temporaryInput, OcrDocumentKind kind, MeterOcrRegion? region, CancellationToken cancellationToken, bool labRegionOnly = false)
    {
        if (!Enum.IsDefined(kind)) throw new OcrInputException("unsupported_profile");
        var identity = kind is OcrDocumentKind.IdentityFront or OcrDocumentKind.IdentityBack;
        var clock = Stopwatch.StartNew();
        return ExecuteAsync(temporaryInput, async (readyEngine, bytes, token) =>
        {
            var text = labRegionOnly ? await readyEngine.RecognizeMeterLabRegionAsync(bytes, kind, region!, token) :
                region is null ? await readyEngine.RecognizeAsync(bytes, kind, token) :
                    await readyEngine.RecognizeFramedMeterAsync(bytes, kind, region, token);
            token.ThrowIfCancellationRequested();
            var proposal = OcrFieldParser.Parse(text, kind);
            if (labRegionOnly)
            {
                var observed = text.LabObservedLines ?? text.Lines;
                // Bounded diagnostic response, only from the cropped lab image. No logs/storage.
                var lines = observed.Where(line => !string.IsNullOrWhiteSpace(line.Text)).Take(32)
                    .Select(line => new MeterLabLine(new string(line.Text.Where(c => !char.IsControl(c)).Take(160).ToArray()),
                        float.IsFinite(line.Confidence) ? Math.Clamp(line.Confidence, 0, 1) : 0)).ToArray();
                proposal = proposal with
                {
                    LabDiagnostic = new(lines, proposal.Warnings,
                    proposal.ProposedFields.ContainsKey("reading") ? "reading_extracted" : lines.Length == 0 ? "no_text" : "reading_not_extracted")
                };
            }
            if (identity)
                logger.LogInformation("Identity OCR {Side}: {ElapsedMs} ms, {FieldCount} proposed fields, fallback {Fallback}",
                    kind, clock.ElapsedMilliseconds, proposal.ProposedFields.Count, proposal.IsFallback);
            return identity ? proposal :
                proposal with { SourceImageHash = Convert.ToHexString(SHA256.HashData(bytes.Span)) };
        }, code =>
        {
            if (identity)
                logger.LogInformation("Identity OCR {Side}: {ElapsedMs} ms, fallback {Code}", kind, clock.ElapsedMilliseconds, code);
            var fallback = Fallback(code);
            return labRegionOnly ? fallback with { LabDiagnostic = new([], [code], "unavailable") } : fallback;
        }, cancellationToken, options.TimeoutFor(kind));
    }

    public Task<AutomaticOcrResult> ExtractAutomaticAsync(Stream temporaryInput, CancellationToken token) =>
        ExecuteAsync(temporaryInput, async (readyEngine, bytes, cancellation) =>
        {
            if (readyEngine is not IOcrAnalysisEngine analyzer) return AutomaticOcrRouter.Unavailable("classification_unavailable");
            var analysis = await analyzer.AnalyzeAsync(bytes, cancellation);
            cancellation.ThrowIfCancellationRequested();
            return AutomaticOcrRouter.Route(analysis, options.AutomaticClassificationMinConfidence);
        }, AutomaticOcrRouter.Unavailable, token);

    public Task<ExperimentalMeterOcrResult> ExtractExperimentalMeterAsync(Stream input, CancellationToken token) =>
        ExecuteAsync(input, (readyEngine, bytes, cancellation) => readyEngine is IExperimentalMeterAnalysisEngine experimental
            ? experimental.AnalyzeExperimentalMeterAsync(bytes, cancellation)
            : Task.FromResult(ExperimentalMeterOcrResult.Unavailable("experimental_model_unavailable")), ExperimentalMeterOcrResult.Unavailable, token);

    public Task<ExperimentalMeterOcrResult> ExtractAssignedMeterAsync(Stream input, OcrDocumentKind trustedKind, CancellationToken token)
    {
        if (trustedKind is not (OcrDocumentKind.MechanicalElectricity or OcrDocumentKind.DigitalElectricity or
            OcrDocumentKind.MechanicalWater or OcrDocumentKind.DigitalWater)) throw new OcrInputException("unsupported_profile");
        return ExecuteAsync(input, (readyEngine, bytes, cancellation) => readyEngine is IExperimentalMeterAnalysisEngine experimental
            ? experimental.AnalyzeAssignedMeterAsync(bytes, trustedKind, cancellation)
            : Task.FromResult(ExperimentalMeterOcrResult.Unavailable("experimental_model_unavailable")), ExperimentalMeterOcrResult.Unavailable, token);
    }

    private async Task<T> ExecuteAsync<T>(Stream temporaryInput,
        Func<IOcrEngine, ReadOnlyMemory<byte>, CancellationToken, Task<T>> extract,
        Func<string, T> fallback, CancellationToken cancellationToken, int? timeoutMilliseconds = null)
    {
        cancellationToken.ThrowIfCancellationRequested();
        if (!options.Enabled) throw new IntegrationUnavailableException("internal OCR");
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(timeoutMilliseconds ?? options.TimeoutMilliseconds);
        var entered = false;
        byte[]? buffer = null;
        try
        {
            // Do not build an unbounded queue of images in managed memory.
            entered = await slots.WaitAsync(0, timeout.Token);
            if (!entered) return fallback("ocr_busy");
            // Session initialization occurs once. Deployment warmup must precede accepting uploads.
            var readyEngine = engine.Value;
            buffer = new byte[options.MaxImageBytes + 1];
            var length = 0;
            while (length < buffer.Length)
            {
                var read = await temporaryInput.ReadAsync(buffer.AsMemory(length), timeout.Token);
                if (read == 0) break;
                length += read;
            }
            ImagePreprocessor.ValidateHeader(buffer.AsSpan(0, length), options.MaxImageBytes, options.MaxPixels);
            var result = await extract(readyEngine, buffer.AsMemory(0, length), timeout.Token);
            timeout.Token.ThrowIfCancellationRequested();
            return result;
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        { return fallback("ocr_timeout"); }
        catch (OcrInputException) { throw; }
        catch (OperationCanceledException) { throw; }
        catch (Exception exception) when (exception is IOException or InvalidDataException or UnauthorizedAccessException or
            Microsoft.ML.OnnxRuntime.OnnxRuntimeException or OpenCvSharp.OpenCVException or
            TypeInitializationException or DllNotFoundException or BadImageFormatException)
        {
            // Do not attach exception messages, model paths, text or images to telemetry.
            logger.LogWarning("Internal OCR unavailable ({ErrorType}); manual entry required", exception.GetType().Name);
            return fallback("ocr_unavailable");
        }
        finally
        {
            if (buffer is not null) CryptographicOperations.ZeroMemory(buffer);
            if (entered) slots.Release();
        }
    }

    private static OcrProposal Fallback(string code) => new(new Dictionary<string, string>(), OnnxOcrEngine.Version)
    { IsFallback = true, Warnings = [code] };

    public void Dispose() => slots.Dispose();
}
