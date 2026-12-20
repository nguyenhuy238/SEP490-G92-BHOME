using BHome.Domain.PropertyManagement;
using BHome.Infrastructure.Persistence;
using BHome.Infrastructure.Persistence.Compact24;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace BHome.IntegrationTests.Compact24;

// Source fixtures used to validate the approved single-Owner Compact24 import shape.
internal sealed class SingleOwnerMigrationFixture;

internal static class WorkflowTestUsers
{
    // Compact24 has one Owner. Cross-module fixtures must authenticate that same synthetic
    // account with one password instead of depending on whichever test created it first.
    internal const string Password = "Synthetic-Workflow!2026";

    // Assignment scenarios need a real Active employment covering the entire period.
    // Opt in explicitly so tests for unassigned or ineligible Staff keep their meaning.
    internal static async Task AddAssignmentEmploymentAsync(IServiceProvider services, Guid staffId, DateOnly start)
    {
        if (services.GetRequiredService<BHomePersistenceContext>() is Compact24DbContext compact)
            await compact.Database.ExecuteSqlInterpolatedAsync($"""
                INSERT INTO staff_employments(id,staff_user_id,start_date,status)
                VALUES ({Guid.NewGuid()},{staffId},{start},'Active')
                """);
    }
    internal static async Task<User> CreateAsync(IServiceProvider services, User user, string role, string password, bool reuseOwner = false)
    {
        var db = services.GetRequiredService<BHomePersistenceContext>();
        // Legacy fixtures exercising deployment-wide identity rules explicitly share one Owner too.
        if (role == "Owner" && (reuseOwner || services.GetService<SingleOwnerMigrationFixture>() is not null))
        {
            var owners = await services.GetRequiredService<UserManager<User>>().GetUsersInRoleAsync(role);
            if (owners.Count == 1) return owners[0];
        }
        if (db is Compact24DbContext compact)
        {
            if (role == "Owner" && await compact.Users.Where(u => EF.Property<string[]>(u, "roles").Contains("Owner")).SingleOrDefaultAsync() is { } existing)
                return existing;
            compact.PrepareUserRole(user, role);
        }
        var manager = services.GetRequiredService<UserManager<User>>();
        var created = await manager.CreateAsync(user, password);
        Assert.True(created.Succeeded, string.Join(',', created.Errors.Select(e => e.Code)));
        if (!await manager.IsInRoleAsync(user, role)) Assert.True((await manager.AddToRoleAsync(user, role)).Succeeded);
        return user;
    }
}
