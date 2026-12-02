using System.Text.Json;

namespace BHome.Application.PropertyManagement;

/// <summary>Pure identity rules for retiring physical assets when a room's configured groups change.</summary>
public static class AssetInventoryRules
{
    public static Guid[] PendingReinspectionItemIds(JsonElement snapshot)
    {
        if (!TryProperty(snapshot, "reinspectionItemIds", out var selectedValue) ||
            selectedValue.ValueKind is JsonValueKind.Null or JsonValueKind.Undefined) return [];
        if (!TryGuidArray(selectedValue, out var selected))
            throw new InvalidOperationException("Move-in inventory reinspection item IDs are invalid.");
        if (selected.Length == 0) return [];

        // Legacy completed snapshots omitted RecheckedItemIds; MoveInInventoryService
        // explicitly treats those selected items as already rechecked.
        if (!TryProperty(snapshot, "recheckedItemIds", out var recheckedValue) ||
            recheckedValue.ValueKind is JsonValueKind.Null or JsonValueKind.Undefined) return [];
        if (!TryGuidArray(recheckedValue, out var rechecked))
            throw new InvalidOperationException("Move-in inventory completed recheck IDs are invalid.");
        return selected.Except(rechecked).Order().ToArray();
    }

    public static Guid[] AssetsRemovedFromConfiguration(Guid roomId, DesiredAssets? previous,
        IReadOnlyCollection<AssetTemplateItem> nextItems, IEnumerable<SetupDocument> verifications)
    {
        if (previous is null || previous.RoomId != roomId || nextItems.Count == 0 && previous.Items.Length == 0)
            return [];

        var nextItemIds = nextItems.Select(item => item.Id).ToHashSet();
        var removedItemIds = previous.Items.Where(item => !nextItemIds.Contains(item.Id))
            .Select(item => item.Id).ToHashSet();
        if (removedItemIds.Count == 0) return [];

        var candidates = new HashSet<Guid>();
        var retained = new HashSet<Guid>();
        foreach (var document in verifications)
        {
            if (document.Status != "Verified" || !TryGuid(document.Data, "roomId", out var mappedRoom) || mappedRoom != roomId ||
                !TryGuid(document.Data, "itemId", out var itemId) || !TryGuid(document.Data, "assetId", out var assetId))
                continue;

            if (removedItemIds.Contains(itemId) && TryGuid(document.Data, "templateId", out var templateId) &&
                templateId == previous.TemplateId)
                candidates.Add(assetId);

            // A physical asset mapped to any still-configured group must remain in service.
            if (nextItemIds.Contains(itemId)) retained.Add(assetId);
        }

        candidates.ExceptWith(retained);
        return candidates.Order().ToArray();
    }

    private static bool TryGuid(JsonElement value, string name, out Guid id)
    {
        id = Guid.Empty;
        return TryProperty(value, name, out var property) &&
            property.TryGetGuid(out id) && id != Guid.Empty;
    }

    private static bool TryGuidArray(JsonElement property, out Guid[] ids)
    {
        ids = [];
        if (property.ValueKind != JsonValueKind.Array) return false;
        var values = new List<Guid>();
        foreach (var item in property.EnumerateArray())
        {
            if (!item.TryGetGuid(out var id) || id == Guid.Empty) return false;
            values.Add(id);
        }
        ids = values.Distinct().ToArray();
        return true;
    }

    private static bool TryProperty(JsonElement value, string name, out JsonElement property)
    {
        property = default;
        if (value.ValueKind != JsonValueKind.Object) return false;
        foreach (var candidate in value.EnumerateObject())
            if (string.Equals(candidate.Name, name, StringComparison.OrdinalIgnoreCase))
            {
                property = candidate.Value;
                return true;
            }
        return false;
    }
}
