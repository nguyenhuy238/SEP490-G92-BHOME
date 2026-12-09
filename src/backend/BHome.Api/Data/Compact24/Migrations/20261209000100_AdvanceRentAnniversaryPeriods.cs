using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace BHome.Infrastructure.Persistence.Compact24.Migrations;

[DbContext(typeof(Compact24DbContext)), Migration("20261209000100_AdvanceRentAnniversaryPeriods")]
public sealed class AdvanceRentAnniversaryPeriodsMigration : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        using var stream = typeof(AdvanceRentAnniversaryPeriodsMigration).Assembly
            .GetManifestResourceStream("BHome.Compact24.AdvanceRentAnniversaryPeriods.sql")!;
        using var reader = new StreamReader(stream);
        migrationBuilder.Sql(reader.ReadToEnd());
    }

    protected override void Down(MigrationBuilder migrationBuilder) =>
        throw new NotSupportedException("Signed V1/V2 rent cycle, payment and refund evidence must be retained.");
}
