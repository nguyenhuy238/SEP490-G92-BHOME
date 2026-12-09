using BHome.IntegrationTests.Contracts;

namespace BHome.IntegrationTests.Compact24;

public sealed class Task6ContractPermissionTests(PropertyContractDockerFixture fixture) : IClassFixture<PropertyContractDockerFixture>
{
    [Fact]
    public Task TenantReadsOwnSignedDocumentAndCannotReadOtherTenantsDocument() =>
        new ContractLifecycleApiTests(fixture.Contracts).SignedDocumentDownloadRejectsTamperedBytesAndPreservesSignerScope();

    [Fact]
    public Task StaffContractListRemainsScopedToAssignedLocations() =>
        new ContractLifecycleApiTests(fixture.Contracts).StaffListIncludesHoldingAndMainWithTypeSpecificFieldsAndPreservesLocationScope();
}
