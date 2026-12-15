"""Export Task 5 evidence without modifying prior task artifacts or application data."""
import csv
import hashlib
import json
import shutil
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'docs/contract-template-task5'
E = OUT / 'evidence'
NS = {'t': 'http://microsoft.com/schemas/VisualStudio/TeamTest/2010'}


def read(path):
    return json.loads(Path(path).read_text(encoding='utf-8-sig'))


def write(name, rows):
    with (OUT / name).open('w', encoding='utf-8-sig', newline='') as stream:
        writer = csv.DictWriter(stream, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)


runs, tests, semantic = {}, [], []
for folder in sorted((ROOT / 'artifacts').glob('contract-template-task5*')):
    for trx in folder.glob('*.trx'):
        target = E / 'test-runs' / folder.name / trx.name
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(trx, target)
        tree = ET.parse(trx)
        counts = tree.find('.//t:Counters', NS)
        runs[folder.name] = counts.attrib if counts is not None else {}
        for result in tree.findall('.//t:UnitTestResult', NS):
            name = result.attrib['testName']
            scope = 'xUnit deterministic document/unit' if 'unit' in folder.name or folder.name.endswith('-before') or folder.name.endswith('-audit-tool') else 'disposable PostgreSQL/API; storage/provider scope per report'
            row = dict(run=folder.name, input=name, environment=scope,
                       expected='Named test assertions; before-fix negative tests intentionally fail, collector pass is not template acceptance',
                       actual=result.attrib['outcome'], evidence=str(target.relative_to(OUT)),
                       detail=result.findtext('t:Output/t:ErrorInfo/t:Message', default='', namespaces=NS))
            tests.append(row)
            if 'TemplateSemanticCompatibilityTests' in name:
                expected = 'VALID: compatible canonical/ordinary labels, aliases, date components or unproven context'
                if 'ClearLabelsRejectWrongFields' in name or 'LiteralYearPrefix' in name:
                    expected = 'BLOCK: placeholder_semantic_mismatch; paragraph/split-runs/adjacent table cells where applicable'
                elif 'ExactTask4NegativeControl' in name:
                    expected = 'BLOCK: recognition_data_unavailable for Tenant.IdentityIssuePlace in Holding; runtime also blocked'
                elif 'KindAndPartySemantics' in name:
                    expected = 'BLOCK with the exact code in test parameters; existing catalog/kind/party context'
                semantic.append(dict(run=folder.name, case=name, expected=expected,
                                     actual=result.attrib['outcome'], evidence=str(target.relative_to(OUT)), detail=row['detail']))

ui_path = E / 'ui-tests-final.json'
if ui_path.exists():
    ui = read(ui_path)
    for suite in ui['testResults']:
        for test in suite['assertionResults']:
            tests.append(dict(run='ui-component-final', input=test['fullName'], environment='Vitest/jsdom; not live backend',
                              expected='Existing UI assertions and semantic guidance', actual=test['status'], evidence='evidence/ui-tests-final.json',
                              detail='\n'.join(test.get('failureMessages', []))))
write('FINAL_REGRESSION_RESULTS.csv', tests)
write('SEMANTIC_VALIDATION_MATRIX.csv', semantic)
write('LEGACY_TEMPLATE_INVENTORY.csv', [dict(environment='UNSPECIFIED', versionId='', kind='', status='',
    classification='NOT AUDITED', execution='BLOCKED', originalHash='', normalizedHash='', assignmentCount='', bindingCount='',
    reason='No identified authorized historical DB/private storage target; synthetic fixtures are not historical inventory',
    evidence='LEGACY_AUDIT_RUNBOOK.md')])

manifest = read(ROOT / 'docs/contract-template-final-acceptance/evidence/original-manifest.json')
originals = []
for case in manifest:
    digest = hashlib.sha256(Path(case['selectedPath']).read_bytes()).hexdigest()
    assert digest.lower() == case['selectedSha256'].lower()
    current = E / 'final-http/pipeline' / case['id'] / 'execution.json'
    if not current.exists():
        current = E / 'after-http/pipeline' / case['id'] / 'execution.json'
    x = read(current)
    baseline = read(ROOT / 'docs/contract-template-final-acceptance/evidence/pipeline' / case['id'] / 'execution.json')
    a, b = x['checklistData'], baseline['checklistData']
    originals.append(dict(case=case['id'], hashUnchanged=True, uploadHttp=x['uploadHttp'],
        canPreview=a['CanPreview'], requiredPassed=a['RequiredPassed'], requiredTotal=a['RequiredTotal'],
        errors=a['ErrorCount'], sameAcceptanceAsTask4=a['CanPreview'] == b['CanPreview'] and a['ErrorCount'] == b['ErrorCount']))
assert len(originals) == 30 and all(c['sameAcceptanceAsTask4'] for c in originals)
(E / 'original-30-comparison.json').write_text(json.dumps(originals, indent=2), encoding='utf-8')

before = read(E / 'before-http/followup-retry/NEGATIVE-HOLDING-SEMANTIC/execution.json')
negative_dir = E / 'final-http/followup-retry/NEGATIVE-HOLDING-SEMANTIC'
if not (negative_dir / 'execution.json').exists():
    negative_dir = E / 'boundaries/followup-retry/NEGATIVE-HOLDING-SEMANTIC'
after = read(negative_dir / 'execution.json')
assert before['sha256'] == after['sha256']
assert before['confirmHttp'] == 200 and after['confirmHttp'] is None
assert not (negative_dir / 'runtime.pdf').exists()
probes = read(E / 'final-probes/label-probes.json')
audit = read(E / 'final-probes/probe-results.json')
assert len(probes) == 65 and all(p['recognized'] for p in probes)
assert len(audit) == 27 and all(p['assertion'] == 'PASS' for p in audit)
freeze = read(E / 'before/source-hashes.json')
changed = [p for p, h in freeze.items() if hashlib.sha256((ROOT / p).read_bytes()).hexdigest() != h]
policy = ['ContractPlaceholderCatalog.cs', 'DocumentRecognitionPolicy.cs', 'ContractPlaceholderAliases.cs', 'ContractTemplatePdfProof.cs']
assert not any(Path(p).name in policy for p in changed)
metrics = dict(releaseReady=False, historicalInventory='BLOCKED / NOT AUDITED',
    originalCount=30, originalReady=0, groups=dict(A=0,B=16,C=7,D=6,E=1,F=0),
    originalsSameAcceptanceAsTask4=True, repairedCopiesAccepted=3, repairedCopiesFullDatabaseLifecycle=3,
    semanticNegativeSourceSha256=before['sha256'], beforeConfirm=200, afterConfirm='BLOCKED', newBadRuntimePdf=False,
    labelProbes=dict(passed=65,total=65), auditCases=dict(passed=27,total=27),
    testRuns=runs, uiTests={k: ui[k] for k in ['numPassedTests','numFailedTests','numPendingTests']},
    changedSinceTask5Snapshot=changed, immutablePolicyFilesUnchanged=policy,
    independentOwnerWordSession='NOT RUN', crossOwner='Single-Owner deployment documented; no two-Owner PASS asserted',
    warning='Do not sum overlapping runs, fixtures, probes and xUnit cases into one pass rate')
(OUT / 'TASK_5_METRICS.json').write_text(json.dumps(metrics, ensure_ascii=False, indent=2), encoding='utf-8')
print(json.dumps(dict(runs=runs, originals=30, probes=len(probes), audit=len(audit), changed=changed), ensure_ascii=False))
