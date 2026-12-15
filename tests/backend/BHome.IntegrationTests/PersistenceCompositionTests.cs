using BHome.Application.Jobs;
using BHome.Application.Operations;
using BHome.Application.PropertyManagement;
using BHome.Infrastructure.Persistence;
using BHome.Infrastructure.Persistence.Compact24;
using BHome.Application.IdentityAccess;
using BHome.Infrastructure.IdentityAccess;
using BHome.Infrastructure.Modules.Notifications;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.DependencyInjection;

namespace BHome.IntegrationTests;

public sealed class PersistenceCompositionTests
{
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task EachSchemaHasAValidServiceGraphAndOnlyItsSupportedJobs(bool compact)
    {
        await using var factory = new ApiFactory
        {
            UseCompact24 = compact,
            ConfigureTestHost = builder => builder.UseDefaultServiceProvider(options =>
            {
                options.ValidateOnBuild = true;
                options.ValidateScopes = true;
            })
        };
        await using var scope = factory.Services.CreateAsyncScope();
        var services = scope.ServiceProvider;
        var db = services.GetRequiredService<BHomePersistenceContext>();
        Assert.Equal(compact ? typeof(Compact24DbContext) : typeof(BHomeDbContext), db.GetType());
        var names = services.GetServices<IBackgroundJobHandler>().Select(h => h.Name).Order().ToArray();
        var shared = new[] { "billing-draft", "billing-final", "billing-meter", "contract-expiry",
            "incident.notification", "notification-publish", "notification-delivery" };
        var expected = compact ? shared.Concat(["activate-paid-main-contract", "asset-template-sync",
            "equipment-inspections", "finance-capital-assets", "finance-recurring-expenses", "notification-channels",
            "recurring-operational-tasks", "post-activation-account-invitation", "sepay-poll-test",
            "sepay-reconcile-test", "sepay-poll-live", "sepay-reconcile-live", "sms-recovery-delivery", "staff-assignment-reconciliation"]) : shared;
        Assert.Equal(expected.Order(), names);
        Assert.Equal(compact ? 12 : 3, services.GetServices<IJobScheduleContributor>().Count());
        var compactOnlyServices = new[] { typeof(ISharedConfigurationStore), typeof(ISharedDataValidator),
            typeof(SharedConfigurationService), typeof(SharedConfigurationApplicationService), typeof(LocationConfigurationCopyService),
            typeof(IResidentAdministrationRepository), typeof(ResidentAdministrationService),
            typeof(AuthenticationEmailDelivery), typeof(IEmailVerification), typeof(NotificationEmailContent),
            typeof(LocationLegalRecordService), typeof(AssetLifecycleService), typeof(EquipmentInspectionScheduler), typeof(EquipmentInspectionService),
            typeof(BHome.Application.Finance.TaxTrackingService), typeof(PersonalDataRequestService), typeof(LifecycleAttentionService),
            typeof(IOperationalWorkRepository), typeof(OperationalWorkService),
            typeof(BHome.Infrastructure.Modules.Operations.EmploymentDocumentService),
            typeof(BHome.Infrastructure.Contracts.LocationContractTemplateResolver),
            typeof(BHome.Infrastructure.Contracts.ContractTemplateManagementService),
            typeof(BHome.Infrastructure.Contracts.DynamicMainTemplateBinding),
            typeof(BHome.Application.Contracts.IDynamicContractTemplateBinding) };
        foreach (var service in compactOnlyServices)
        {
            if (compact) Assert.NotNull(services.GetRequiredService(service));
            else Assert.Null(services.GetService(service));
        }
        Assert.NotNull(services.GetRequiredService<ITenantContractAccess>());
        if (!compact) Assert.Null(services.GetService<Compact24DbContext>());
        Assert.IsType(compact ? typeof(AuthenticationEmailDelivery) : typeof(UnconfiguredPasswordResetDelivery),
            services.GetRequiredService<IPasswordResetDelivery>());
    }
}
