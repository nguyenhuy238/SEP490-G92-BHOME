const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const ci = fs.readFileSync(path.join(root, '.github/workflows/ci.yml'), 'utf8');
const slnf = JSON.parse(fs.readFileSync(path.join(root, 'src/backend/BHome.CI.slnf'), 'utf8'));
const runner = fs.readFileSync(path.join(root, 'scripts/Run-BackendCiTests.py'), 'utf8');

test('backend CI uses a solution filter without externally targeted plan integration tests', () => {
  const selected = slnf.solution.projects.map((project) => project.replaceAll('\\', '/'));
  assert.equal(slnf.solution.path, 'BHome.sln');
  assert.equal(new Set(selected).size, selected.length);
  assert.ok(fs.existsSync(path.join(root, 'src/backend/BHome.Api/BHome.Api.csproj')));
  assert.ok(
    !selected.some((project) =>
      /(?:^|\/)BHome\.(?:Domain|Application|Infrastructure)\.csproj$/.test(project),
    ),
  );
  for (const project of selected) {
    assert.ok(fs.existsSync(path.resolve(root, 'src/backend', project)), `Missing ${project}`);
  }
  for (const suite of [
    'BHome.Application.UnitTests',
    'BHome.Domain.UnitTests',
    'BHome.Infrastructure.UnitTests',
    'BHome.IntegrationTests',
    'BHome.DigitalSigning.UnitTests',
  ]) {
    assert.ok(
      selected.some((project) => project.endsWith(`/${suite}/${suite}.csproj`)),
      suite,
    );
  }
  assert.ok(!selected.some((project) => project.includes('BHome.PlanIntegrationTests')));
  assert.equal(selected.length, 5);
  // The sharded workflow executes the same solution-filter projects individually.
  assert.match(ci, /python3 scripts\/Run-BackendCiTests\.py unit /);
  assert.match(ci, /python3 scripts\/Run-BackendCiTests\.py integration /);
  assert.match(runner, /SOLUTION = ROOT \/ 'src\/backend\/BHome\.CI\.slnf'/);
  assert.match(
    runner,
    /json\.loads\(SOLUTION\.read_text\(encoding='utf-8'\)\)\['solution'\]\['projects'\]/,
  );
  assert.match(runner, /\[dotnet, 'test', str\(project\)/);
  assert.doesNotMatch(runner, /BHome\.PlanIntegrationTests/);
  assert.doesNotMatch(ci, /dotnet test src\/backend\/BHome\.sln /);
});
