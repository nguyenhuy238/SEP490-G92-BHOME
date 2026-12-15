using BHome.IntegrationTests.Contracts;

namespace BHome.IntegrationTests.Compact24;

// Exercise the deployed JSON document projections, not just the legacy EF tables.
[Trait("Category", "Docker")]
public sealed class MainDraftDocumentRegressionTests(PropertyContractDockerFixture fixture) : IClassFixture<PropertyContractDockerFixture>
{
    [Theory]
    [InlineData("Staging", false)]
    [InlineData("Staging", true)]
    [InlineData("Production", true)]
    public Task DemoTemplateIsAvailableWithRealPersistence(string environment, bool live) =>
        new MainDraftApiTests(fixture.Contracts).DemoTemplateCanBeReviewedReleasedAndReadInEveryEnvironment(environment, live);

    [Fact]
    public Task CurrentPdfSurvivesPersistenceAndOldPdfIsRejectedAfterDraftUpdate() =>
        new MainDraftApiTests(fixture.Contracts).ActualLibreOfficeConversionPersistsPrivatePdfWithVietnameseAndIssueDate();

    [Fact]
    public Task ConfigurationChangeRequiresExplicitSave() =>
        new MainDraftApiTests(fixture.Contracts).ConfigurationChangeBlocksGenerationUntilExplicitDraftSave();

    [Fact]
    public Task IndependentAppendixIsIncludedInReviewedAndReleasedPdf() =>
        new MainDraftApiTests(fixture.Contracts).AppendixMutationInvalidatesReviewAndReleasedPdfIncludesExactReviewedPages();

    [Fact]
    public Task LocationSettingsCompatibilityAndRentPreparation() =>
        new MainDraftApiTests(fixture.Contracts).LegacyLocationSettingsValidateLocationAndPreparationUsesEffectiveRent();

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public Task MissingOrCorruptObjectsRecoverWithoutChangingTheDraft(bool corrupt) =>
        new MainDraftApiTests(fixture.Contracts).ExplicitGenerationReplacesMissingOrCorruptDraftFilesWithoutChangingTerms(corrupt);
}
