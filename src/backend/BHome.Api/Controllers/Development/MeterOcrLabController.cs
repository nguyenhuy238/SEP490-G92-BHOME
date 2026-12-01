using System.Diagnostics;
using BHome.Application.Ocr;
using BHome.Api.Controllers.Ocr;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;

namespace BHome.Api.Controllers.Development;

// Opt-in Development-only meter inference. No resident/task lookup or persistence.
[ApiController, Route("api/v1/ocr/meter-lab")]
[AllowAnonymous]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
public sealed class MeterOcrLabController(IWebHostEnvironment environment, IConfiguration configuration, IOcrService ocr) : ControllerBase
{
    private bool Enabled => environment.IsDevelopment() && configuration.GetValue<bool>("MobileDevelopment:Enabled") &&
        configuration.GetValue<bool>("Ocr:Enabled") && configuration.GetValue<bool>("Ocr:EnableAnonymousMeterLab");

    [HttpGet]
    public IActionResult Availability() => Enabled ? Ok(new { available = true }) : NotFound();

    [HttpPost("{profile}")]
    [EnableRateLimiting("MeterOcrLab")]
    [Consumes("image/jpeg", "image/png")]
    [RequestSizeLimit(5 * 1024 * 1024)]
    public async Task<IActionResult> Extract(string profile, CancellationToken token)
    {
        if (!Enabled) return NotFound();
        var kind = profile switch
        {
            "mechanical-water" => OcrDocumentKind.MechanicalWater,
            "digital-water" => OcrDocumentKind.DigitalWater,
            "mechanical-electricity" => OcrDocumentKind.MechanicalElectricity,
            "digital-electricity" => OcrDocumentKind.DigitalElectricity,
            _ => throw new OcrInputException("unsupported_profile")
        };
        var precision = MeterOcrQuery.ReadPrecision(Request.Query);
        var region = MeterOcrQuery.ReadRegion(Request.Query);
        var elapsed = Stopwatch.StartNew();
        var raw = region is null ? await ocr.ExtractAsync(Request.Body, kind, token) :
            await ocr.ExtractFramedMeterAsync(Request.Body, kind, region, token);
        var proposal = MeterProposalSafety.Apply(MeterReadingPrecision.Apply(raw, precision), precision);
        return Ok(new { proposal, rawProposal = raw, elapsedMilliseconds = elapsed.ElapsedMilliseconds });
    }
}
