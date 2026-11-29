using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace BHome.Infrastructure.Persistence.Compact24.Migrations;

[DbContext(typeof(Compact24DbContext)), Migration("20261129000100_DirectWorkOrderExecution")]
public sealed class DirectWorkOrderExecutionMigration : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        using var stream = typeof(DirectWorkOrderExecutionMigration).Assembly.GetManifestResourceStream("BHome.Compact24.DirectWorkOrderExecution.sql")!;
        using var reader = new StreamReader(stream);
        migrationBuilder.Sql(reader.ReadToEnd());
    }

    protected override void Down(MigrationBuilder migrationBuilder) =>
        throw new NotSupportedException("Direct execution history and verified costs must be retained.");
}
