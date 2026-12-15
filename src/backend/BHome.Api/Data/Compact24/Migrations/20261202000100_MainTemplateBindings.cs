using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
namespace BHome.Infrastructure.Persistence.Compact24.Migrations;
[DbContext(typeof(Compact24DbContext)), Migration("20261202000100_MainTemplateBindings")]
public sealed class MainTemplateBindingsMigration : Migration
{
    protected override void Up(MigrationBuilder builder) => builder.Sql(Sql);
    public const string Sql = """
        CREATE TABLE bhome_templates.main_bindings(
          contract_id uuid PRIMARY KEY REFERENCES public.contracts(id),
          owner_id uuid NOT NULL REFERENCES public.users(id),
          binding jsonb NOT NULL,
          render_state text NOT NULL,
          recorded_by uuid NOT NULL REFERENCES public.users(id),
          recorded_at timestamptz NOT NULL DEFAULT now());
        CREATE FUNCTION bhome_templates.guard_main_binding() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          IF TG_OP='DELETE' OR NEW.contract_id<>OLD.contract_id OR NEW.owner_id<>OLD.owner_id OR NEW.binding<>OLD.binding THEN
            RAISE EXCEPTION 'Main template binding is immutable';
          END IF;
          RETURN NEW;
        END $$;
        CREATE TRIGGER guard_main_binding BEFORE UPDATE OR DELETE ON bhome_templates.main_bindings
        FOR EACH ROW EXECUTE FUNCTION bhome_templates.guard_main_binding();
        """;
    protected override void Down(MigrationBuilder builder) => throw new NotSupportedException("Retain historical Main template bindings.");
}
