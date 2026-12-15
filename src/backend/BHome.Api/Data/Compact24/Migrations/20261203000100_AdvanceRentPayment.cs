using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace BHome.Infrastructure.Persistence.Compact24.Migrations;

[DbContext(typeof(Compact24DbContext)), Migration("20261203000100_AdvanceRentPayment")]
public sealed class AdvanceRentPaymentMigration : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        using var stream = typeof(AdvanceRentPaymentMigration).Assembly.GetManifestResourceStream("BHome.Compact24.AdvanceRentPayment.sql")!;
        using var reader = new StreamReader(stream);
        migrationBuilder.Sql(reader.ReadToEnd());
    }
    protected override void Down(MigrationBuilder migrationBuilder) =>
        throw new NotSupportedException("PA1 bank, rent usage and refund evidence must be retained.");
}
