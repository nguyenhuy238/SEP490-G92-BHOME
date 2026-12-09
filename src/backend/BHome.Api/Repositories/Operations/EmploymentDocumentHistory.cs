using System.Text.Json;
using BHome.Application.Operations;

namespace BHome.Infrastructure.Modules.Operations;

// Employment document events are append-only records in the existing employment history.
// They are separate from changes to employment terms and never modify reward/penalty policy.
internal static class EmploymentDocumentHistory
{
    internal const string RecordType = "EmploymentDocument";
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    internal sealed record Entry(string RecordType, Guid ActorId, DateTimeOffset OccurredAt,
        EmploymentDocumentView Document, string ObjectKey, string Sha256);

    private static bool IsDocument(JsonElement item) => item.ValueKind == JsonValueKind.Object &&
        item.TryGetProperty("recordType", out var type) && type.ValueKind == JsonValueKind.String &&
        type.GetString() == RecordType;

    internal static IReadOnlyList<EmploymentHistoryEntry> EmploymentChanges(JsonElement history) =>
        history.EnumerateArray().Where(item => !IsDocument(item))
            .Select(item => item.Deserialize<EmploymentHistoryEntry>(Json)!).ToArray();

    internal static IReadOnlyList<Entry> Entries(JsonElement history) => history.EnumerateArray()
        .Where(IsDocument).Select(item => item.Deserialize<Entry>(Json)!)
        .GroupBy(item => item.Document.Id).Select(group => group.Last()).ToArray();

    internal static IReadOnlyList<EmploymentDocumentView> Views(JsonElement history, bool includeArchived = true) =>
        Entries(history).Select(entry => entry.Document)
            .Where(document => document.Status == "Active" || includeArchived && document.Status == "Archived")
            .OrderBy(document => document.SortOrder).ThenBy(document => document.UploadedAt).ThenBy(document => document.Id)
            .ToArray();

    internal static JsonElement Append(JsonElement history, Entry entry) =>
        JsonSerializer.SerializeToElement(history.EnumerateArray().Append(JsonSerializer.SerializeToElement(entry, Json)), Json);

    internal static string Lookup(Guid id) => JsonSerializer.Serialize(new[]
    {
        new { recordType = RecordType, document = new { id } }
    }, Json);
}
