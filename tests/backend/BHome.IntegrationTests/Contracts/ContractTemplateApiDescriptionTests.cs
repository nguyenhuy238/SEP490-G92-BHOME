using System.Text.Json;
using Microsoft.AspNetCore.Hosting;

namespace BHome.IntegrationTests.Contracts;

public sealed class ContractTemplateApiDescriptionTests
{
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task SwaggerDescribesTemplateUploadsAsMultipartBinaryFiles(bool compact)
    {
        await using var factory = new ApiFactory
        {
            UseCompact24 = compact,
            ConfigureTestHost = builder => builder.UseEnvironment("Development")
        };
        using var client = factory.CreateClient();
        using var swagger = JsonDocument.Parse(await client.GetStringAsync("/swagger/v1/swagger.json"));
        var document = swagger.RootElement;
        foreach (var path in new[] { "/api/v1/contract-templates/{type}", "/api/v1/contract-templates/{templateId}/versions" })
        {
            var schema = document.GetProperty("paths").GetProperty(path).GetProperty("post")
                .GetProperty("requestBody").GetProperty("content").GetProperty("multipart/form-data").GetProperty("schema");
            if (schema.TryGetProperty("$ref", out var reference))
                schema = document.GetProperty("components").GetProperty("schemas").GetProperty(reference.GetString()!.Split('/')[^1]);
            var file = schema.GetProperty("properties").GetProperty("file");
            Assert.Equal("string", file.GetProperty("type").GetString());
            Assert.Equal("binary", file.GetProperty("format").GetString());
        }
    }
}
