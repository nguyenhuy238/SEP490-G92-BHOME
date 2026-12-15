using BHome.Application.Billing;
using BHome.Application.Finance;
using BHome.Application.IdentityAccess;
using BHome.Application.Jobs;
using BHome.Application.Locations;
using BHome.Application.Notifications;
using BHome.Application.Ocr;
using BHome.Application.Operations;
using BHome.Application.PropertyManagement;
using BHome.Infrastructure.IdentityAccess;
using BHome.Infrastructure.Finance;
using BHome.Infrastructure.Jobs;
using BHome.Infrastructure.Locations;
using BHome.Infrastructure.Modules.Operations;
using BHome.Infrastructure.Modules.Notifications;
using BHome.Infrastructure.Persistence;
using BHome.Infrastructure.Persistence.Compact24;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Options;
using Microsoft.Extensions.Hosting;

namespace BHome.IntegrationTests.Fixtures;

// Explicit source-schema regression composition, confined to the test assembly.
// Production has no setting, detection or fallback that can select this path.
internal static class LegacyPersistenceRegistration
{
    internal static IServiceCollection UseLegacyPersistenceForTesting(this IServiceCollection services)
    {
        services.PostConfigure<Microsoft.AspNetCore.Mvc.JsonOptions>(options =>
        {
            for (var i = options.JsonSerializerOptions.Converters.Count - 1; i >= 0; i--)
                if (options.JsonSerializerOptions.Converters[i] is BHome.Api.Configuration.RetiredRoomTypeJsonConverterFactory)
                    options.JsonSerializerOptions.Converters.RemoveAt(i);
        });
        services.RemoveAll<Compact24DbContext>(); services.RemoveAll<DbContextOptions<Compact24DbContext>>();
        services.Replace(ServiceDescriptor.Scoped<BHome.Application.Contracts.IMainDraftData, LegacyMainDraftData>());
        // ITenantContractAccess remains registered in both schema compositions and
        // resolves through BHomePersistenceContext, which is replaced below for this host.
        // The archived source-schema regression host intentionally has no Compact24
        // context: its per-assignment asset handover/signature service is Compact24-only.
        services.RemoveAll<BHome.Infrastructure.StaffOperations.LocationAssetHandoverService>();
        // Dynamic template management stores native Compact24 template tables.
        // Keep these adapters out of the explicit archived-schema test host.
        services.RemoveAll<BHome.Infrastructure.Contracts.LocationContractTemplateResolver>();
        services.RemoveAll<BHome.Infrastructure.Contracts.ContractTemplateManagementService>();
        services.RemoveAll<BHome.Infrastructure.Contracts.DynamicMainTemplateBinding>();
        services.RemoveAll<BHome.Application.Contracts.IDynamicContractTemplateBinding>();
        // Financial clause source resolution reads native Compact24 ledgers. The
        // archived-schema host has neither those tables nor that payment adapter.
        services.RemoveAll<BHome.Application.Contracts.IMainContractFinancialClauses>();
        services.RemoveAll<IHouseholdProfiles>();
        services.RemoveAll<CompactJobPersistence>(); services.RemoveAll<CompactLocationAssignments>();
        services.RemoveAll<AssignmentReconciliationJob>();
        // Compose the source-schema handlers explicitly. Registration order is not a schema boundary:
        // new Compact24 handlers can be inserted before the recurring handler at any time.
        services.RemoveAll<IBackgroundJobHandler>();
        services.RemoveAll<IJobScheduleContributor>();
        // Owner setup P0-P2 persists versioned workspaces in Compact24 native JSON containers.
        // The explicit legacy regression host must not resolve those adapters through ordinary
        // controllers such as InvoiceService; their constructor ports are optional there.
        services.RemoveAll<ISetupWorkspaceStore>();
        services.RemoveAll<ISharedConfigurationStore>();
        services.RemoveAll<ISharedDataValidator>();
        services.RemoveAll<SharedConfigurationService>();
        services.RemoveAll<SharedConfigurationApplicationService>();
        services.RemoveAll<LocationConfigurationCopyService>();
        services.RemoveAll<LocationSetupService>();
        services.RemoveAll<AssetInventoryService>();
        services.RemoveAll<LocationLegalRecordService>();
        services.RemoveAll<AssetLifecycleService>();
        services.RemoveAll<EquipmentInspectionScheduler>();
        services.RemoveAll<EquipmentInspectionService>();
        services.RemoveAll<BHome.Infrastructure.Modules.PropertyManagement.EquipmentInspectionJob>();
        services.RemoveAll<BHome.Application.Finance.TaxTrackingService>();
        services.RemoveAll<IPersonalDataRequestRepository>();
        services.RemoveAll<PersonalDataRequestService>();
        services.RemoveAll<ILifecycleAttentionRepository>();
        services.RemoveAll<LifecycleAttentionService>();
        services.RemoveAll<RoomInventoryReviewService>();
        services.RemoveAll<CommonAssetInventoryReviewService>();
        services.RemoveAll<BHome.Application.Contracts.IHandoverInventory>();
        // Archived source-schema tests have no Owner inventory workspace. This
        // explicit test-only adapter preserves their historical contract setup.
        services.RemoveAll<BHome.Application.Contracts.IContractRoomInventoryGate>();
        services.AddScoped<BHome.Application.Contracts.IContractRoomInventoryGate, LegacyContractInventoryGate>();
        // The archived source host has neither Compact24 workspaces nor its notification writer.
        services.AddScoped<BHome.Application.Contracts.IContractHandoverRepository>(p =>
            new BHome.Infrastructure.Contracts.ContractHandoverRepository(p.GetRequiredService<BHomePersistenceContext>(),
                p.GetRequiredService<BHome.Application.StaffOperations.IOperationalTaskRepository>(), null));
        services.RemoveAll<AssetCountObservationService>();
        services.RemoveAll<SetupEvidenceService>();
        services.RemoveAll<BHome.Infrastructure.Modules.PropertyManagement.AssetTemplateSyncJob>();
        services.RemoveAll<UtilityWorkspaceService>();
        services.RemoveAll<IUtilityBilling>();
        services.RemoveAll<OperatingPolicyService>();
        services.RemoveAll<IOperatingPolicyWorkflow>();
        services.RemoveAll<IPropertyLifecycleChecks>();
        // The source-schema regression host has no Compact24 asset workspaces.
        // These financial projections depend on those workspaces and are not part
        // of the legacy persistence contract exercised by this test host.
        services.RemoveAll<ICapitalAssetRepository>();
        services.RemoveAll<CapitalAssetService>();
        services.RemoveAll<RecurringExpenseService>();
        services.RemoveAll<AssetCapitalSyncJob>();
        services.RemoveAll<IFinancialReportRepository>();
        services.RemoveAll<FinancialReportService>();
        services.RemoveAll<FinancialScenarioService>();
        foreach (var worker in services.Where(s => s.ServiceType == typeof(IHostedService) &&
            s.ImplementationType == typeof(BHome.Infrastructure.Modules.PropertyManagement.AssetTemplateAutomationWorker)).ToArray()) services.Remove(worker);
        services.AddScoped<IBackgroundJobHandler, BHome.Infrastructure.Modules.IncidentMaintenance.IncidentNotificationDelivery>();
        services.AddScoped<IBackgroundJobHandler>(p => new BHome.Application.Billing.BillingAutomationJobHandler("billing-meter", "Meter", p.GetRequiredService<BHome.Application.Billing.IBillingAutomationEngine>(), p.GetRequiredService<BillingAutomationRuntime>().WorkerEnabled));
        services.AddScoped<IBackgroundJobHandler>(p => new BHome.Application.Billing.BillingAutomationJobHandler("billing-draft", "Draft", p.GetRequiredService<BHome.Application.Billing.IBillingAutomationEngine>(), p.GetRequiredService<BillingAutomationRuntime>().WorkerEnabled));
        services.AddScoped<IBackgroundJobHandler>(p => new BHome.Application.Billing.BillingAutomationJobHandler("billing-final", "Final", p.GetRequiredService<BHome.Application.Billing.IBillingAutomationEngine>(), p.GetRequiredService<BillingAutomationRuntime>().WorkerEnabled));
        services.AddScoped<IBackgroundJobHandler>(p => p.GetRequiredService<NotificationEventPublisher>());
        services.AddScoped<IBackgroundJobHandler>(p => p.GetRequiredService<NotificationDeliveryService>());
        services.AddScoped<IBackgroundJobHandler>(p => p.GetRequiredService<BHome.Infrastructure.Contracts.ContractExpiryProcessor>());
        services.AddScoped<IJobScheduleContributor, BHome.Infrastructure.Modules.Billing.BillingAutomationScheduling>();
        services.AddScoped<IJobScheduleContributor>(p => p.GetRequiredService<NotificationEventPublisher>());
        services.AddScoped<IJobScheduleContributor>(p => p.GetRequiredService<NotificationDeliveryService>());
        services.RemoveAll<IAccountInvitations>();
        services.RemoveAll<AccountInvitations>();
        services.RemoveAll<AuthenticationEmailDelivery>();
        services.RemoveAll<IEmailVerification>();
        services.RemoveAll<NotificationEmailContent>();
        services.Replace(ServiceDescriptor.Scoped<IPasswordResetDelivery, UnconfiguredPasswordResetDelivery>());
        services.RemoveAll<IIdentityRetentionRepository>();
        services.RemoveAll<IdentityRetentionService>();
        services.RemoveAll<CompactNotificationWriter>();
        // SMS recovery/inbox are Compact24 features. The source-schema regression host
        // explicitly fails them closed instead of retaining adapters to a removed context.
        services.RemoveAll<SmsPasswordRecovery>();
        services.RemoveAll<MockSmsSender>();
        services.RemoveAll<SmsNotificationContent>();
        services.Replace(ServiceDescriptor.Singleton<ISmsSender>(new LegacyUnavailableSms()));
        services.Replace(ServiceDescriptor.Singleton<ISmsPasswordRecovery>(new LegacyUnavailableSmsRecovery()));
        services.Replace(ServiceDescriptor.Singleton<IDemoSmsInbox>(new LegacyUnavailableSmsInbox()));
        services.RemoveAll<INotificationWorkspace>();
        services.RemoveAll<NotificationWorkspaceService>();
        services.RemoveAll<CompactNotificationEvents>();
        services.RemoveAll<NotificationChannelWorker>();
        foreach (var worker in services.Where(s => s.ServiceType == typeof(IHostedService) &&
            s.ImplementationType == typeof(NotificationAutomationWorker)).ToArray()) services.Remove(worker);
        services.RemoveAll<IOperationsRepository>(); services.RemoveAll<OperationsService>();
        // Employment document history is stored in the Compact24 staff_employments JSONB projection.
        // The archived source-schema host deliberately has no Compact24DbContext.
        services.RemoveAll<EmploymentDocumentService>();
        services.RemoveAll<IResidentAdministrationRepository>(); services.RemoveAll<ResidentAdministrationService>();
        services.RemoveAll<RecurringOperationsJob>();
        // Operational work aggregates incidents, maintenance orders and tasks from
        // Compact24 tables. It is not part of the archived source-schema host.
        services.RemoveAll<IOperationalWorkRepository>();
        services.RemoveAll<OperationalWorkService>();
        services.AddDbContext<BHomeDbContext>((p, o) => o.UseNpgsql(p.GetRequiredService<IOptions<DatabaseOptions>>().Value.Database));
        services.Replace(ServiceDescriptor.Scoped<BHomePersistenceContext>(p => p.GetRequiredService<BHomeDbContext>()));
        services.RemoveAll<IUserStore<User>>(); services.RemoveAll<IRoleStore<IdentityRole<Guid>>>();
        services.AddIdentityCore<User>().AddRoles<IdentityRole<Guid>>().AddEntityFrameworkStores<BHomeDbContext>();
        services.RemoveAll<IUserClaimsPrincipalFactory<User>>();
        services.AddScoped<IUserClaimsPrincipalFactory<User>, UserClaimsPrincipalFactory<User, IdentityRole<Guid>>>();
        services.Replace(ServiceDescriptor.Scoped<IIdentityPersistence, LegacyIdentityPersistence>());
        services.Replace(ServiceDescriptor.Scoped<IBackgroundJobQueue, PostgresJobQueue>());
        services.Replace(ServiceDescriptor.Scoped<IJobPersistence, LegacyJobPersistence>());
        services.AddScoped<PostgresLocationAssignments>();
        services.Replace(ServiceDescriptor.Scoped<ILocationAssignments>(p => p.GetRequiredService<PostgresLocationAssignments>()));
        services.Replace(ServiceDescriptor.Scoped<IStaffLocationAccess>(p => p.GetRequiredService<PostgresLocationAssignments>()));
        services.Replace(ServiceDescriptor.Scoped<INotificationRepository, BHome.Infrastructure.Modules.Notifications.NotificationRepository>());
        services.Replace(ServiceDescriptor.Scoped<INotificationDeliveryStore, BHome.Infrastructure.Modules.Notifications.NotificationDeliveryStore>());
        return services;
    }

    private sealed class LegacyContractInventoryGate : BHome.Application.Contracts.IContractRoomInventoryGate
    {
        public Task<bool> IsConfirmedAsync(Guid roomId, CancellationToken token) => Task.FromResult(true);
        public Task<IReadOnlySet<Guid>> ConfirmedRoomIdsAsync(Guid locationId, IReadOnlyCollection<Guid> roomIds, CancellationToken token) =>
            Task.FromResult<IReadOnlySet<Guid>>(roomIds.ToHashSet());
    }

    private sealed class LegacyUnavailableSms : ISmsSender
    {
        public bool IsConfigured => false;
        public Task<SmsReceipt> SendAsync(SmsMessage message, CancellationToken token) => throw new ChannelDeliveryException("sms_unconfigured");
    }
    private sealed class LegacyUnavailableSmsRecovery : ISmsPasswordRecovery
    {
        public Task<SmsRecoveryRequested> RequestAsync(string identifier, string requesterIp, CancellationToken t) => throw Unavailable();
        public Task<SmsRecoveryVerified?> VerifyAsync(string identifier, Guid challengeId, string otp, CancellationToken t) => throw Unavailable();
        public Task<bool> ResetAsync(string identifier, Guid challengeId, string authorization, string newPassword, CancellationToken t) => throw Unavailable();
        private static BHome.Application.Common.IntegrationUnavailableException Unavailable() => new("SMS recovery requires Compact24 persistence.");
    }
    private sealed class LegacyUnavailableSmsInbox : IDemoSmsInbox
    {
        public Task<IReadOnlyList<DemoSmsView>> ListAsync(Guid? recipient, string? template, CancellationToken token) => throw new NotificationException(404, "sms_demo_unavailable");
    }

}
