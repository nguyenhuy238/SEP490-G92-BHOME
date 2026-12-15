"""Inventory and verified external backup; never deletes, unstages or untracks files."""
import argparse
import collections
import csv
import hashlib
import io
import json
import os
import subprocess
import zipfile
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'docs/repository-cleanup'
OUT.mkdir(parents=True, exist_ok=True)


def git(*args):
    return subprocess.check_output(['git', *args], cwd=ROOT)


def digest(path):
    result = hashlib.sha256()
    with path.open('rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            result.update(block)
    return result.hexdigest()


def export_csv(name, rows):
    with (OUT / name).open('w', encoding='utf-8-sig', newline='') as stream:
        writer = csv.DictWriter(stream, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)


parser = argparse.ArgumentParser()
parser.add_argument('--archive-root', required=True)
parser.add_argument('--resume-archive-directory')
args = parser.parse_args()
archive_root = Path(args.archive_root).resolve()
assert not archive_root.is_relative_to(ROOT.resolve()), 'Backup must be outside the repository.'
stamp = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')
archive_directory = Path(args.resume_archive_directory).resolve() if args.resume_archive_directory else archive_root / ('repository-cleanup-' + stamp)
assert archive_directory.is_relative_to(archive_root) and not archive_directory.is_relative_to(ROOT.resolve())
archive_directory.mkdir(parents=True, exist_ok=bool(args.resume_archive_directory))

initial = json.loads((Path(os.environ['TEMP']) / 'bhome-cleanup-before.json').read_text(encoding='utf-8'))
tracked = {p.decode('utf-8') for p in git('ls-files', '-z').split(b'\0') if p}
contract_roots = [p for p in (ROOT / 'docs').glob('contract-template-*') if p.is_dir()]
keep = {}


def retain(path, reason):
    path = Path(path)
    if not path.is_absolute():
        path = ROOT / path
    if path.is_file():
        keep[path.relative_to(ROOT).as_posix()] = reason


# Frozen regression datasets: dynamic JSON imports and runtime-PDF readers depend on
# these packages. Retain the small whole datasets rather than guessing individual IDs.
for folder in ['docs/contract-template-field-audit/evidence', 'docs/contract-template-task2/evidence']:
    for path in (ROOT / folder).rglob('*'):
        retain(path, 'Frozen field/checklist/runtime regression dataset; used by .NET and Owner Web tests')
for path in (ROOT / 'docs/contract-template-task3/evidence/before').glob('*'):
    retain(path, 'Historical UI baseline source required by Test-ContractTemplateTask3.mjs')
for base in contract_roots:
    for path in base.iterdir():
        if path.suffix in ['.md', '.csv', '.json']:
            retain(path, 'Business/acceptance report, semantic matrix, catalog or aggregate result')
    for path in (base / 'evidence').glob('*.json'):
        retain(path, 'Root manifest, source-integrity evidence or aggregate test result')
    for path in (base / 'screenshots').glob('*.json'):
        retain(path, 'Aggregate browser checks referenced by reports')

# Phase 1/2 baseline metadata and repaired DOCX inputs predate Tasks 1-6 and were
# hidden by an existing broad ignore. Expose inputs/reports, keep raw output ignored.
hardening = ROOT / 'docs/contract-template-hardening'
for path in hardening.rglob('*'):
    relative = path.relative_to(hardening)
    if path.is_file() and (len(relative.parts) <= 2 and path.suffix in ['.md', '.csv', '.json'] or path.suffix == '.py'):
        retain(path, 'Pre-Task1 baseline/report or audit/regression input')
for folder in ['repair-phase-1/corrected', 'repair-phase-2/required-corrected', 'repair-phase-2/owner-correction']:
    for path in (hardening / folder).glob('*.docx'):
        retain(path, 'Repaired DOCX fixture referenced by existing integration suites')

four = ROOT / 'docs/contract-template-final-acceptance/evidence'
retain(four / 'negative-semantic-source.docx', 'Exact semantic-negative fixture used by unit/integration tests')
for case in ['01', '03', '10']:
    for pattern in [f'{case}-guided-copy.docx', f'{case}-guided-copy.edit.json', f'{case}-guided-copy.docx.guidance.json']:
        retain(four / 'followup-retry' / pattern, 'Owner-repaired test input and provenance')
for path in (four / 'pipeline').glob('*/*.json'):
    if path.name in ['execution.json', 'checklist.json', 'recognition.json']:
        retain(path, 'Frozen 30-template baseline consumed by final acceptance/report tools')
for relative in ['followup-retry/browser-task4.json', 'pipeline/browser-task4.json',
                 'followup-retry/NEGATIVE-HOLDING-SEMANTIC/execution.json',
                 'followup-retry/NEGATIVE-HOLDING-SEMANTIC/runtime-pdf-text.txt',
                 'followup-retry/NEGATIVE-HOLDING-SEMANTIC/runtime.pdf']:
    retain(four / relative, 'Final before-fix semantic/repair evidence needed by report generator')
for path in (four / 'financial-checks').glob('*/execution.json'):
    retain(path, 'Static financial control summary')

five = ROOT / 'docs/contract-template-task5/evidence'
for relative in ['before/source-hashes.json', 'final-probes/catalog-raw.json', 'final-probes/label-probes.json',
                 'final-probes/probe-results.json', 'before-http/followup-retry/NEGATIVE-HOLDING-SEMANTIC/execution.json',
                 'final-http/followup-retry/NEGATIVE-HOLDING-SEMANTIC/execution.json',
                 'final-http/followup-retry/NEGATIVE-HOLDING-SEMANTIC/legacy-boundaries.json',
                 'final-runtime-pdf/pinned-legacy-semantic.json',
                 'ui-runtime-verified/missing-calendar-ui/api-evidence.json',
                 'ui-runtime-capture-confirmation/missing-calendar-ui/api-evidence.json',
                 'audit-tool-self-check/manifest.json', 'audit-tool-self-check/result.json']:
    retain(five / relative, 'Semantic/legacy/runtime summary or report regeneration input')
for path in (five / 'final-http/pipeline').glob('*/execution.json'):
    retain(path, 'Final original-corpus comparison input')

six = ROOT / 'docs/contract-template-task6/evidence'
for run in ['run1', 'run2', 'run3']:
    retain(six / run / 'pipeline/browser-task4.json', 'Expanded repair cohort results consumed by report generator')
for run, cases in [('run2', ['04', '09', '11', '12', '13', '14', '15', '16', '17', '22', '25']), ('run3', ['18', '21'])]:
    for case in cases:
        for name in [f'{case}-guided-copy.docx', f'{case}-guided-copy.edit.json', f'{case}-guided-copy.docx.guidance.json', f'{case}-preview.pdf']:
            retain(six / run / 'pipeline' / name, 'Final accepted repaired fixture, provenance and compact PDF proof')
for path in (six / 'run3/pipeline').glob('*/execution.json'):
    retain(path, 'Fresh original-corpus report input')
retain(six / 'run3/pipeline/private-access-checks.json', 'Owner/Staff/Tenant/private-MinIO permission summary')


def category(path):
    p = Path(path)
    if path in keep:
        return ('B' if 'fixture' in keep[path].lower() or 'dataset' in keep[path].lower() or 'baseline source' in keep[path].lower() else 'C', keep[path])
    if path.startswith('src/mobile/.vitest/'):
        return 'D', 'Generated local Vitest result cache'
    if path.startswith(('src/', 'packages/')):
        return ('B', 'Test source') if '.test.' in p.name else ('A', 'Production source; preserve current bytes')
    if path.startswith(('tests/', 'scripts/')) and p.suffix in ['.cs', '.ts', '.tsx', '.mjs', '.py', '.ps1', '.sql', '.docx', '.json']:
        return 'B', 'Test, fixture, regression or audit script'
    if path.startswith('docs/contract-template-'):
        if '/before/' in path and p.suffix in ['.cs', '.ts', '.tsx']:
            return 'F', 'Historical source copy, not production source; archived without deletion'
        if p.suffix in ['.md', '.csv']:
            return 'C', 'Documentation or aggregate acceptance result'
        if p.suffix == '.docx':
            return 'D', 'Generated source/normalized/runtime DOCX output; required input exceptions retained'
        if p.suffix in ['.json', '.pdf', '.png', '.txt', '.log', '.trx', '.xml']:
            return 'E', 'Generated verification/evidence output; archive and retain on disk'
    return 'G', 'Purpose/change origin not established; do not ignore, delete or discard'


inventory = []
for row in initial:
    group, reason = category(row['path'])
    inventory.append(dict(**row, category=group, reason=reason, tracked=row['path'] in tracked))
export_csv('WORKTREE_BEFORE.csv', inventory)
for row in inventory:
    if row['category'] == 'G':
        retain(row['path'], 'Unresolved purpose; explicitly retained, decision required')
export_csv('TRACKED_CHANGES_REQUIRING_REVIEW.csv', [r for r in inventory if r['tracked']])
export_csv('UNCLASSIFIED_RETAINED.csv', [r for r in inventory if r['category'] == 'G'])
export_csv('RETAINED_DEPENDENCIES.csv', [dict(path=p, reason=r) for p, r in sorted(keep.items())])

group_stats = {}
for group in 'ABCDEFG':
    selected = [r for r in inventory if r['category'] == group]
    group_stats[group] = dict(files=len(selected), bytes=sum(r['size'] for r in selected))
directory_stats = collections.defaultdict(lambda: dict(files=0, bytes=0))
for row in inventory:
    key = '/'.join(row['path'].split('/')[:2])
    directory_stats[key]['files'] += 1
    directory_stats[key]['bytes'] += row['size']

# All changed files, all contract evidence (including already ignored historical
# artifacts), prior TRX/log outputs and tracked fixtures are included. No .tools
# directory or credential configuration is collected.
backup = {ROOT / r['path'] for r in inventory if (ROOT / r['path']).is_file()}
backup.add(ROOT / '.gitignore')
for folder in contract_roots + [ROOT / 'artifacts', ROOT / 'tests/fixtures/contract-template-phase1']:
    backup.update(p for p in folder.rglob('*') if p.is_file())
for path in keep:
    backup.add(ROOT / path)
for path in [ROOT / p for p in [
    'src/owner-web/src/features/contract-templates/templateApi.test.tsx',
    'src/owner-web/src/features/contract-templates/ContractTemplatesPage.test.tsx',
    'tests/backend/BHome.IntegrationTests/Compact24/ContractTemplatePhase1Tests.cs',
    'tests/backend/BHome.Infrastructure.UnitTests/ContractSigning/DocxRecognitionHardeningTests.cs',
    'scripts/Test-ContractTemplatePhase1Browser.mjs']]:
    if path.is_file():
        backup.add(path)
manifest = []
for path in sorted(backup):
    assert path.resolve().is_relative_to(ROOT.resolve()) and '.git' not in path.relative_to(ROOT).parts
    manifest.append(dict(path=path.relative_to(ROOT).as_posix(), size=path.stat().st_size, sha256=digest(path)))
manifest_bytes = json.dumps(manifest, ensure_ascii=False, indent=2).encode('utf-8')
(archive_directory / 'manifest.json').write_bytes(manifest_bytes)
(OUT / 'ARCHIVE_MANIFEST.json').write_bytes(manifest_bytes)
archive = archive_directory / 'bhome-evidence-and-working-changes.zip'
with zipfile.ZipFile(archive, 'a' if args.resume_archive_directory else 'w', zipfile.ZIP_DEFLATED, compresslevel=6, allowZip64=True) as package:
    existing = set(package.namelist())
    for row in manifest:
        if row['path'] not in existing:
            package.write(ROOT / row['path'], row['path'])
    if '_backup_metadata/manifest.json' not in existing:
        package.writestr('_backup_metadata/manifest.json', manifest_bytes)
    if '_backup_metadata/working-tree-before.json' not in existing:
        package.writestr('_backup_metadata/working-tree-before.json', json.dumps(inventory, ensure_ascii=False, indent=2))
    if '_backup_metadata/tracked-unstaged.patch' not in existing:
        package.writestr('_backup_metadata/tracked-unstaged.patch', git('diff', '--binary', '--no-textconv', '--no-ext-diff'))
    if '_backup_metadata/staged.patch' not in existing:
        package.writestr('_backup_metadata/staged.patch', git('diff', '--cached', '--binary', '--no-textconv', '--no-ext-diff'))
with zipfile.ZipFile(archive) as package:
    assert package.testzip() is None
    assert len(package.infolist()) == len(manifest) + 4
    for row in manifest:
        data = package.read(row['path'])
        assert len(data) == row['size'] and hashlib.sha256(data).hexdigest() == row['sha256']
        assert digest(ROOT / row['path']) == row['sha256'], 'Input changed while backing up.'
summary = dict(beforeFiles=len(initial), statuses=dict(collections.Counter(r['status'] for r in initial)),
    stagedFiles=len(git('diff', '--cached', '--name-only', '-z').split(b'\0')) - 1,
    deletedFiles=sum('D' in r['status'] for r in initial), categories=group_stats, directories=dict(directory_stats),
    archive=str(archive), archiveBytes=archive.stat().st_size, archiveSha256=digest(archive),
    archivedFiles=len(manifest), archivedOriginalBytes=sum(r['size'] for r in manifest),
    verifiedEveryEntryBySha256=True, verifiedReadable=True,
    indexSha256=digest(ROOT / '.git/index'), branch=git('branch', '--show-current').decode().strip())
(OUT / 'BEFORE_AND_ARCHIVE.json').write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding='utf-8')
(archive_directory / 'verification.json').write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding='utf-8')

# Produce precise ignore blocks without applying them. A later step verifies the
# archive and reviews this plan before editing .gitignore.
ignore_bases = [
    'docs/contract-template-task3/screenshots', 'docs/contract-template-task3/evidence',
    'docs/contract-template-ux/screenshots', 'docs/contract-template-validation-ui/screenshots',
    'docs/contract-template-ux/e2e-screenshots',
    'docs/contract-template-final-acceptance/evidence', 'docs/contract-template-task5/evidence',
    'docs/contract-template-task6/evidence', 'docs/contract-template-hardening']
rules = ['# Contract-template generated output; verified backup and dependency allowlist: docs/repository-cleanup/README.md']
for base in ignore_bases:
    if not (ROOT / base).is_dir():
        continue
    rules.append('/' + base + '/*')
    retained = [Path(p) for p in keep if p.startswith(base + '/')]
    parents = {p.parent for p in retained}
    for parent in list(parents):
        while parent.as_posix() != base:
            parents.add(parent)
            parent = parent.parent
    for parent in sorted(parents, key=lambda p: (len(p.parts), p.as_posix())):
        if parent.as_posix() != base:
            rules += ['!/' + parent.as_posix() + '/', '/' + parent.as_posix() + '/*']
        rules += ['!/' + p.as_posix() for p in sorted(retained) if p.parent == parent]
rules.append('/src/mobile/.vitest/')
(OUT / 'PROPOSED_IGNORE_RULES.txt').write_text('\n'.join(rules) + '\n', encoding='utf-8')
print(json.dumps(dict(beforeFiles=len(initial), categories=group_stats, archivedFiles=len(manifest),
    archive=str(archive), archiveBytes=archive.stat().st_size, retainedDependencyFiles=len(keep), ruleLines=len(rules), verified=True), ensure_ascii=False))
