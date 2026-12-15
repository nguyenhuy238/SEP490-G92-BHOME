using System.Text.Json;
using BHome.Application.PropertyManagement;

namespace BHome.Application.UnitTests.PropertyManagement;

public sealed class AssetInventoryRulesTests
{
    [Fact]
    public void AssetsRemovedFromConfiguration_RetiresOnlyAssetsLinkedExclusivelyToRemovedGroups()
    {
        var roomId = Guid.NewGuid();
        var templateId = Guid.NewGuid();
        var removedItem = new AssetTemplateItem(Guid.NewGuid(), "Giường", "Nội thất", "Serialized", 1);
        var retainedItem = new AssetTemplateItem(Guid.NewGuid(), "Bàn", "Nội thất", "Serialized", 1);
        var removedAsset = Guid.NewGuid();
        var retainedAsset = Guid.NewGuid();
        var sharedAsset = Guid.NewGuid();
        var previous = new DesiredAssets(templateId, 1, roomId, [removedItem, retainedItem], "Verified");
        var verifications = new[]
        {
            Mapping(roomId, templateId, removedItem.Id, removedAsset),
            Mapping(roomId, templateId, retainedItem.Id, retainedAsset),
            Mapping(roomId, templateId, removedItem.Id, sharedAsset),
            Mapping(roomId, templateId, retainedItem.Id, sharedAsset)
        };

        var result = AssetInventoryRules.AssetsRemovedFromConfiguration(roomId, previous, [retainedItem], verifications);

        Assert.Equal([removedAsset], result);
    }

    [Fact]
    public void AssetsRemovedFromConfiguration_DoesNotRetireWhenThereIsNoPreviousConfigurationOrNoRemovedGroup()
    {
        var roomId = Guid.NewGuid();
        var item = new AssetTemplateItem(Guid.NewGuid(), "Giường", "Nội thất", "Serialized", 1);
        var assetId = Guid.NewGuid();
        var previous = new DesiredAssets(Guid.NewGuid(), 1, roomId, [item], "Verified");
        var verifications = new[] { Mapping(roomId, previous.TemplateId, item.Id, assetId) };

        Assert.Empty(AssetInventoryRules.AssetsRemovedFromConfiguration(roomId, null, [], verifications));
        Assert.Empty(AssetInventoryRules.AssetsRemovedFromConfiguration(roomId, previous, [item], verifications));
        Assert.Empty(AssetInventoryRules.AssetsRemovedFromConfiguration(Guid.NewGuid(), previous, [], verifications));
    }

    [Fact]
    public void PendingReinspectionItemIds_OnlyReturnsSelectedItemsWithoutANewCompletedRecheck()
    {
        var first = Guid.NewGuid();
        var second = Guid.NewGuid();
        using var partial = JsonDocument.Parse(JsonSerializer.Serialize(new
        {
            ReinspectionItemIds = new[] { first, second },
            RecheckedItemIds = new[] { first }
        }));
        using var complete = JsonDocument.Parse(JsonSerializer.Serialize(new
        {
            ReinspectionItemIds = new[] { first, second },
            RecheckedItemIds = new[] { first, second }
        }));
        using var legacyCompleted = JsonDocument.Parse(JsonSerializer.Serialize(new
        {
            ReinspectionItemIds = new[] { first, second }
        }));

        Assert.Equal([second], AssetInventoryRules.PendingReinspectionItemIds(partial.RootElement));
        Assert.Empty(AssetInventoryRules.PendingReinspectionItemIds(complete.RootElement));
        Assert.Empty(AssetInventoryRules.PendingReinspectionItemIds(legacyCompleted.RootElement));
    }

    private static SetupDocument Mapping(Guid roomId, Guid templateId, Guid itemId, Guid assetId) =>
        new(Guid.NewGuid(), Guid.NewGuid(), "AssetVerification", "Verified", 1,
            JsonSerializer.SerializeToElement(new { roomId, templateId, itemId, assetId }));
}
