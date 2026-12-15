using System.Diagnostics;
using BHome.Application.Ocr;
using BHome.Domain.IdentityAccess;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace BHome.Api.Controllers.Ocr;

// Development-only identity OCR diagnostics; never persists a proposal.
[ApiController, Route("api/v1/ocr/diagnostics")]
[Authorize(Roles = Roles.Owner + "," + Roles.Staff)]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
public sealed class OcrDiagnosticsController(
    IWebHostEnvironment environment, IConfiguration configuration, IOcrService ocr) : ControllerBase
{
    private bool Enabled => environment.IsDevelopment() && configuration.GetValue<bool>("MobileDevelopment:Enabled");

    [HttpGet]
    public IActionResult Availability() => Enabled ? Ok(new { available = true }) : NotFound();

    [HttpPost("{profile}")]
    [Consumes("image/jpeg", "image/png")]
    [RequestSizeLimit(5 * 1024 * 1024)]
    public async Task<IActionResult> Extract(string profile, [FromQuery] string? decimalPlaces, CancellationToken token)
    {
        if (!Enabled) return NotFound();
        var kind = profile switch
        {
            "identity-front" => OcrDocumentKind.IdentityFront,
            "identity-back" => OcrDocumentKind.IdentityBack,
            _ => (OcrDocumentKind?)null
        };
        if (kind is null) throw new OcrInputException("unsupported_profile");
        if (decimalPlaces is not null) throw new OcrInputException("invalid_meter_precision");
        var elapsed = Stopwatch.StartNew();
        var proposal = await ocr.ExtractAsync(Request.Body, kind.Value, token);
        return Ok(new { proposal, elapsedMilliseconds = elapsed.ElapsedMilliseconds });
    }
}
