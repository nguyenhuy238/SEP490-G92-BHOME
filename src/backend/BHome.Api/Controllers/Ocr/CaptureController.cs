using BHome.Application.Ocr;
using BHome.Domain.IdentityAccess;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using BHome.Api.Controllers;

namespace BHome.Api.Controllers.Ocr;

[ApiController, Route("api/v1/capture"), Authorize(Roles = Roles.Owner + "," + Roles.Staff)]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
public sealed class CaptureController(CaptureService service) : ControllerBase
{
    [HttpGet("locations")] public Task<IReadOnlyList<NamedResource>> Locations(CancellationToken t) => service.LocationsAsync(t);
    [HttpGet("locations/{id:guid}/rooms")] public Task<IReadOnlyList<NamedResource>> Rooms(Guid id, CancellationToken t) => service.RoomsAsync(id, t);
    [HttpGet("staff")] public Task<IReadOnlyList<NamedResource>> Staff(CancellationToken t) => service.StaffAsync(t);
    [HttpPost("staff"), Authorize(Roles = Roles.Owner), RequestSizeLimit(16384)] public Task<IdResult> Staff(StaffInput x, CancellationToken t) => service.CreateStaffAsync(x, t);
    [HttpPost("locations"), Authorize(Roles = Roles.Owner)] public Task<IdResult> Location(LocationInput x, CancellationToken t) => service.CreateLocationAsync(x, t);
    [HttpGet("locations/{id:guid}/residents")] public Task<IReadOnlyList<ResidentSummary>> Residents(Guid id, CancellationToken t) => service.ResidentsAsync(id, t);
    [HttpPost("residents")] public Task<IdResult> Resident(ResidentInput x, CancellationToken t) => service.CreateResidentAsync(x, t);
    [HttpGet("residents/{id:guid}/confirmed-identity"), Authorize(Roles = Roles.Staff)]
    public Task<ConfirmedIdentityView> ConfirmedIdentity(Guid id, CancellationToken t) => service.ConfirmedIdentityAsync(id, t);
    [HttpPost("residents/{id:guid}/confirm"), Authorize(Roles = Roles.Staff), RequestSizeLimit(16384)]
    public Task<IdentityConfirmationResult> Identity(Guid id, IdentityConfirmation x, CancellationToken t, [FromQuery] DateTimeOffset? expectedConfirmedAt = null)
        => service.ConfirmIdentityAsync(id, x, t, expectedConfirmedAt);
    [HttpGet("locations/{id:guid}/meters")] public Task<IReadOnlyList<NamedResource>> Meters(Guid id, CancellationToken t) => service.MetersAsync(id, t);
    [HttpPost("meters"), Authorize(Roles = Roles.Owner)] public Task<IdResult> Meter(MeterInput x, CancellationToken t) => service.CreateMeterAsync(x, t);
    [HttpGet("meter-tasks")] public Task<IReadOnlyList<MeterTaskSummary>> Tasks([FromQuery] MeterTaskQuery q, CancellationToken t) => service.TasksAsync(t, q);
    [HttpGet("meter-tasks/{id:guid}")] public Task<MeterTaskSummary> TaskDetail(Guid id, CancellationToken t) => service.TaskAsync(id, t);
    [HttpGet("readings/{id:guid}")] public Task<ConfirmedReading> Reading(Guid id, CancellationToken t) => service.ReadingAsync(id, t);
    [HttpPost("meter-tasks"), Authorize(Roles = Roles.Owner)] public Task<IdResult> Task(MeterTaskInput x, CancellationToken t) => service.CreateTaskAsync(x, t);
    [HttpPut("meter-tasks/{id:guid}/evidence"), Authorize(Roles = Roles.Staff), Consumes("image/png", "image/jpeg"), RequestSizeLimit(5 * 1024 * 1024)]
    public Task<IdResult> Evidence(Guid id, CancellationToken t) => service.UploadEvidenceAsync(id, Request.Body, t);
    [HttpPost("meter-tasks/{id:guid}/confirm"), Authorize(Roles = Roles.Staff), RequestSizeLimit(16384)] public Task<ConfirmedReading> ConfirmMeter(Guid id, MeterConfirmation x, CancellationToken t) => service.ConfirmMeterAsync(id, x, t);
    [HttpGet("readings/{id:guid}/evidence")]
    public async Task<IActionResult> EvidenceFile(Guid id, CancellationToken t)
    {
        if (ImageDeliveryResult.Variant(this) is not null)
            return await ImageDeliveryResult.BufferedAsync(this, async (file, token) =>
            { await service.CopyEvidenceAsync(id, file, token); return "application/octet-stream"; }, _ => "meter-evidence", t);
        Response.ContentType = "application/octet-stream";
        Response.Headers.ContentDisposition = "attachment; filename=meter-evidence";
        await service.CopyEvidenceAsync(id, Response.Body, t);
        return new EmptyResult();
    }
}
