using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace BHome.Infrastructure.Persistence.Compact24.Migrations;

[DbContext(typeof(Compact24DbContext)), Migration("20261204000100_DynamicHoldingDates")]
public sealed class DynamicHoldingDatesMigration : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        using var stream = typeof(DynamicHoldingDatesMigration).Assembly.GetManifestResourceStream("BHome.Compact24.DynamicHoldingDateConstraint.sql")!;
        using var reader = new StreamReader(stream);
        migrationBuilder.Sql(reader.ReadToEnd());
    }

    protected override void Down(MigrationBuilder migrationBuilder) =>
        throw new NotSupportedException("Dynamic Holding payment and lifecycle evidence must be retained.");
}
