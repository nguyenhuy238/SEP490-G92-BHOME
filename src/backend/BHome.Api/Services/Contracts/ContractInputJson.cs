using System.Text.Json;
using System.Text.Json.Serialization.Metadata;

namespace BHome.Application.Contracts;

// Default PA1 inputs must keep the bytes used by pre-PA1 draft hashes and
// idempotency fingerprints. Only an explicitly multi-period plan adds a field.
internal static class ContractInputJson
{
    internal static JsonSerializerOptions HashOptions { get; } = Create();
    private static JsonSerializerOptions Create()
    {
        var resolver = new DefaultJsonTypeInfoResolver();
        resolver.Modifiers.Add(type =>
        {
            foreach (var property in type.Properties.Where(property => property.Name == "RentPaymentPeriods"))
                property.ShouldSerialize = (_, value) => value is not 1;
            if (type.Type == typeof(HoldingConversionInput))
                foreach (var property in type.Properties)
                {
                    if (property.Name is "StartDate" or "EndDate")
                        property.ShouldSerialize = (_, value) => value is not null;
                    if (property.Name == "Notes")
                        property.ShouldSerialize = (_, value) => value is not "";
                }
            if (type.Type == typeof(HoldingConversionInput))
                foreach (var property in type.Properties)
                {
                    if (property.Name is "StartDate" or "EndDate")
                        property.ShouldSerialize = (_, value) => value is not null;
                    if (property.Name == "Notes")
                        property.ShouldSerialize = (_, value) => value is not "";
                }
        });
        return new JsonSerializerOptions { TypeInfoResolver = resolver };
    }
}
