using Microsoft.Extensions.DependencyInjection;
using Microsoft.OpenApi.Models;
using Swashbuckle.AspNetCore.Swagger;

namespace BHome.IntegrationTests.StaffOperations;

public sealed class EmploymentDocumentOpenApiTests
{
    [Fact]
    public void UploadIsDocumentedAsMultipartWithBinaryFileAndMetadata()
    {
        using var factory = new ApiFactory();
        using var scope = factory.Services.CreateScope();
        var document = scope.ServiceProvider.GetRequiredService<ISwaggerProvider>().GetSwagger("v1");
        const string route = "/api/v1/staff/{staffId}/employments/{employmentId}/documents";
        var upload = document.Paths[route].Operations[OperationType.Post];
        Assert.True(upload.RequestBody.Content.TryGetValue("multipart/form-data", out var content));
        var schema = content.Schema.Reference is { } reference
            ? document.Components.Schemas[reference.Id]
            : content.Schema;

        Assert.Equal("binary", schema.Properties["file"].Format);
        Assert.Contains("documentId", schema.Properties.Keys);
        Assert.Contains("sortOrder", schema.Properties.Keys);
    }
}
