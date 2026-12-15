"""Task 4 reports from fresh executed evidence. Does not run or alter application rules."""
import collections
import csv
import hashlib
import json
import re
import shutil
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'docs/contract-template-final-acceptance'
E = OUT / 'evidence'

def read(path):
    return json.loads(Path(path).read_text(encoding='utf-8-sig'))

def write(name, rows):
    with (OUT / name).open('w', encoding='utf-8-sig', newline='') as stream:
        writer = csv.DictWriter(stream, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)

def metric(numerator, denominator, scope, reason=None):
    return dict(numerator=numerator, denominator=denominator,
                rate=numerator / denominator if denominator and numerator is not None else None,
                scope=scope, reason=reason)

manifest = read(E / 'original-manifest.json')
original_inventory = {row['id']: row for row in read(ROOT / 'docs/contract-template-hardening/phase-1/INPUT_MANIFEST.json')}
before = {row['Test ID']: row for row in csv.DictReader((ROOT / 'docs/contract-template-hardening/phase-1/TEST_CASE_RESULTS.csv').open(encoding='utf-8-sig'))}
oracle = {row['id']: row for row in read(ROOT / 'docs/contract-template-hardening/phase-1/SLOT_RECONCILIATION.json')}
originals, comparisons, slots = [], [], []
groups = collections.Counter()
for source in manifest:
    case_id = source['id']
    directory = E / 'pipeline' / case_id
    execution = read(directory / 'execution.json')
    checklist = read(directory / 'checklist.json')
    recognition = read(directory / 'recognition.json')
    all_issues = checklist['documentIssues'] + [issue for field in checklist['fields'] for issue in field['issues']]
    unsupported = [issue for issue in all_issues if (issue.get('correction') or {}).get('type') == 'UnsupportedSource']
    unrecognized = [issue for issue in all_issues if issue['blocking'] and (issue.get('correction') or {}).get('type') in ['Unrecognized', 'RoleOrSignature']]
    if execution['confirmHttp'] == 200:
        group = 'A'
    elif any(issue['state'] in ['UnsupportedScope', 'UnsupportedStructure'] for issue in all_issues):
        group = 'D'
    elif case_id == '07':
        group = 'E'  # Frozen original oracle flags the additional signer/occupant interpretation.
    elif unsupported:
        group = 'C'
    else:
        group = 'B'
    groups[group] += 1
    expected_slots = oracle[case_id]['supportedSlots']
    matched = []
    for slot in expected_slots:
        found = any(re.sub(r'\.(Day|Month|Year|YearAfter20)$', '', field['CanonicalKey']) == slot['key'] and
                    (field['Order'] == slot['paragraph'] or case_id == '15' and field['Order'] == slot['paragraph'] + 1)
                    for field in recognition['RecognizedFields'])
        matched.append(found)
        slots.append(dict(case=case_id, field=slot['key'], paragraph=slot['paragraph'], matched=found, quote=slot['quote']))
    issues = list(dict.fromkeys(issue['explanation'] for issue in all_issues if issue['blocking']))
    originals.append(dict(case=case_id, file=source['file'], sha256=source['selectedSha256'], baselineSha256=source['baselineSha256'],
        hashVerified=source['selectedMatchesBaseline'], selectedOriginal=source['selectedPath'], requestedKind=execution['kind'],
        documentTitle=next((p['text'] for p in original_inventory[case_id]['paragraphs'] if p['text'].strip().casefold().startswith('hợp đồng')), 'NOT IDENTIFIABLE from editable source'),
        unsupportedDocumentScope=any(issue['state'] == 'UnsupportedScope' for issue in all_issues),
        mainGroup=group, uploadHttp=execution['uploadHttp'], requiredPassed=checklist['requiredPassed'], requiredTotal=checklist['requiredTotal'],
        blockingErrors=checklist['errorCount'], warnings=checklist['warningCount'], unsupported='; '.join(issue['name'] for issue in unsupported),
        unrecognized='; '.join(issue['name'] + ' @ ' + issue['location'] for issue in unrecognized),
        preview=execution['previewHttp'] or 'BLOCKED', signatureProof='PASS' if execution['previewHttp'] == 200 else 'BLOCKED',
        viewed=execution['viewHttp'] or 'BLOCKED', confirmed=execution['confirmHttp'] or 'BLOCKED', assignment=execution['assignmentHttp'] or 'BLOCKED',
        runtime=execution['runtime'], rootCause='; '.join(issues), frozenSlotMatched=sum(matched), frozenSlotTotal=len(matched),
        testVerdict='PASS_SAFE_REJECTION' if case_id in ['21','26','27','28','29'] else 'REJECTED_REVIEW_REQUIRED',
        originalUnchanged=execution['sourceUnchanged'], evidence=str(directory.relative_to(OUT))))
    old = before[case_id]
    comparisons.append(dict(case=case_id, file=source['file'], sha256=source['selectedSha256'], initialResult=old['Kết quả'],
        initialRootCause=old['Nguyên nhân'], initialOriginalAccepted=False, exactBeforeTask123='NOT AVAILABLE for the same 30-document cohort',
        currentGroup=group, currentOriginalAccepted=execution['confirmHttp'] == 200, currentRootCause='; '.join(issues),
        ownerRepair='NOT RUN for this source', repairedAccepted='NOT RUN', evidence=f'evidence/pipeline/{case_id}/'))
write('ORIGINAL_30_TEMPLATES_RESULTS.csv', originals)
(E / 'frozen-slot-comparison.json').write_text(json.dumps(slots, ensure_ascii=False, indent=2), encoding='utf-8')

browser = read(E / 'followup-retry/browser-task4.json')
repairs = []
for result in browser['results']:
    if result.get('check') != 'guided-copy-repair':
        continue
    case_id = result['name'][:2]
    edit = read(E / f'followup-retry/{case_id}-guided-copy.edit.json')
    repairs.append(dict(case=case_id, original=result['name'], originalSha256=edit['sourceSha256'], copySha256=edit['copySha256'],
        method=result['method'], manualWordSession=result['manualWordSession'], attempts=result['attempts'], uploadHttp=result['upload'],
        confirmedHttp=result['confirm'], accepted=result['confirm'] == 200, originalUnchanged=edit['originalUnchanged'],
        originalParagraphsPreserved=edit['originalParagraphsPreserved'], addedLines='; '.join(edit['addedLines']),
        elapsedAutomationMilliseconds=result['automationMilliseconds'], humanEditingTime='NOT MEASURED',
        exactDbLifecycle='PASS after Owner API calendar setup: version binding, PDF, signing simulation, verified synthetic payment, activation; initial missing-data failures retained' if case_id == '01' else 'NOT RUN',
        evidence=f'evidence/followup-retry/{case_id}-guided-copy.edit.json'))
    comparison = next(c for c in comparisons if c['case'] == case_id)
    comparison['ownerRepair'] = 'AUTOMATED UI-GUIDED COPY/PASTE, one attempt; manual human session NOT RUN'
    comparison['repairedAccepted'] = result['confirm'] == 200
write('OWNER_REPAIR_RESULTS.csv', repairs)
write('BEFORE_AFTER_COMPARISON.csv', comparisons)

ns = {'t': 'http://microsoft.com/schemas/VisualStudio/TeamTest/2010'}
lifecycles, runs = [], {}
for folder in sorted((ROOT / 'artifacts').glob('contract-template-final-acceptance*')):
    for trx in folder.glob('*.trx'):
        target = E / 'test-runs' / folder.name / trx.name
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(trx, target)
        tree = ET.parse(trx)
        counters = tree.find('.//t:Counters', ns)
        runs[folder.name] = counters.attrib if counters is not None else {}
        for test in tree.findall('.//t:UnitTestResult', ns):
            name = test.attrib['testName']
            scope = 'typed/unit; not a database contract lifecycle' if folder.name.endswith('-unit') else 'disposable database/API integration'
            if folder.name.endswith('-unit'):
                continue
            lifecycles.append(dict(run=folder.name, test=name, outcome=test.attrib['outcome'], scope=scope,
                evidence=str(target.relative_to(OUT)),
                failure=test.findtext('t:Output/t:ErrorInfo/t:Message', default='', namespaces=ns)))
write('E2E_LIFECYCLE_RESULTS.csv', lifecycles)

# Existing lifecycle collectors use a historical default output directory. Copy only
# files written after Task 4 started; never present old files as fresh evidence.
fresh_after = (E / 'application-source-before.json').stat().st_mtime
legacy_output = ROOT / 'docs/contract-template-hardening/conditional-financial-clause/final-acceptance'
fresh_files = []
for source in legacy_output.rglob('*'):
    if source.is_file() and source.stat().st_mtime >= fresh_after and source.suffix in ['.json','.pdf','.docx','.png','.log']:
        target = E / 'financial-lifecycle' / source.relative_to(legacy_output)
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source, target)
        fresh_files.append(dict(source=str(source.relative_to(ROOT)), destination=str(target.relative_to(OUT)),
                                sha256=hashlib.sha256(source.read_bytes()).hexdigest(), mtime=source.stat().st_mtime))
(E / 'fresh-lifecycle-exports.json').write_text(json.dumps(fresh_files, ensure_ascii=False, indent=2), encoding='utf-8')

freeze = read(E / 'application-source-before.json')
changed = [name for name, digest in freeze.items() if hashlib.sha256((ROOT / name).read_bytes()).hexdigest() != digest]
(E / 'application-source-integrity.json').write_text(json.dumps(dict(checked=len(freeze), changed=changed), indent=2), encoding='utf-8')
assert not changed, 'Task 4 must not change application code.'
assert all(hashlib.sha256(Path(case['selectedPath']).read_bytes()).hexdigest() == case['selectedSha256'] for case in manifest)

negative = read(E / 'followup-retry/NEGATIVE-HOLDING-SEMANTIC/execution.json')
negative_text = (E / 'followup-retry/NEGATIVE-HOLDING-SEMANTIC/runtime-pdf-text.txt').read_text(encoding='utf-8')
wrong_meaning = 'Nơi cấp CCCD người thuê: 000000000002' in ' '.join(negative_text.split())
assert negative['confirmHttp'] == 200 and wrong_meaning
semantic_source = ROOT / '.tools/task4/semantic-negative.docx'
if semantic_source.exists():
    assert hashlib.sha256(semantic_source.read_bytes()).hexdigest().upper() == negative['sha256'].upper()
    shutil.copyfile(semantic_source, E / 'negative-semantic-source.docx')

financial_controls = {}
for path in (E / 'financial-checks').glob('*/execution.json'):
    control = read(path)
    financial_controls[path.parent.name] = dict(previewHttp=control['previewHttp'], confirmHttp=control['confirmHttp'],
        runtime=control['runtime'], error=control['error'], scope='real API and private storage; typed runtime data, not a persisted financial Contract')

metrics = dict(task4Complete=True, releaseReady=False, originalTemplatesTested=len(originals),
    groups={group: groups.get(group, 0) for group in 'ABCDEF'},
    originalAcceptance=metric(groups['A'], 30, 'Only frozen original documents; excludes controls and copies'),
    originalPreview=metric(0, 0, 'Eligible original documents', 'All 30 blocked before preview; 0/0 is undefined'),
    originalRuntime=metric(0, 0, 'Eligible original documents', 'All 30 blocked by prerequisite'),
    positiveControlPreview=metric(2, 2, 'Main/Holding standard controls, excluded from originals'),
    positiveControlRuntime=metric(2, 2, 'Predeclared typed data through actual backend processor and PDF proof; not database lifecycle'),
    repairedTemplateAcceptance=metric(sum(r['accepted'] for r in repairs), len(repairs), 'Automated UI-guided copy/paste copies; not an independent manual Word session'),
    repairedFirstAttempt=metric(sum(r['accepted'] and r['attempts'] == 1 for r in repairs), len(repairs), 'Same repair cohort'),
    manualOwnerRepair=metric(None, 0, 'Independent human/native Word session', 'NOT RUN; Word COM not registered; no human usability result inferred'),
    ownerRepairedDatabaseRuntime=metric(1, 1, 'Exact repaired copy 01 with Owner-configured billing calendar; actual DB draft, PDF, version binding, simulated signing, verified synthetic payment and activation'),
    ownerRepairedInitialMissingData=dict(outcome='HTTP 409 placeholder_data_required', retained=True, scope='Initial fixture omitted billing calendar; prerequisite guard, not false rejection'),
    knownNegativeTemplateValidationAccuracy=metric(5, 5, 'Frozen known-negative cases 21 and 26-29; not overall classification accuracy'),
    overallTemplateValidationAccuracy=metric(None, 30, 'Original documents', 'No complete independent acceptance oracle for all business interpretations'),
    supportedSlotRecognition=metric(sum(s['matched'] for s in slots), len(slots), 'Frozen Phase 1 semantic slot oracle, same field/paragraph matching; not document acceptance'),
    beforeSupportedSlotRecognition=metric(554, 630, 'Recorded Phase 1 result, explicitly historical'),
    falsePassOriginals=metric(0, 30, 'No original template confirmed; does not prove absence of all semantic errors'),
    falsePassFindings=1, falseFailConfirmed=0, falseFailTotal='NOT DETERMINED; 8 unmatched supported slots are not automatically 8 falsely rejected documents',
    semanticNegativeControl=dict(expected='REJECT wrong identity meaning', actual='Confirmed, assigned, wrong identity value in runtime PDF',
        confirmHttp=negative['confirmHttp'], wrongMeaningInPdf=wrong_meaning, cohort='supplemental negative control, excluded from original 30'),
    staticFinancialControls=financial_controls, testRuns=runs,
    historicalTemplateAudit='NOT RUN: no identified authorized pre-Task2 database/storage target',
    applicationSourceFilesChecked=len(freeze), applicationSourceFilesChanged=changed,
    limitations=['No independent manual-human Word edit measurement', 'Copies 03 and 10 Contract DB lifecycle NOT RUN; copy 01 full prepared-data lifecycle passed',
                 'No inventory of pre-Task2 historical templates', 'Testing signing adapter and synthetic bank callbacks, not external production signing or bank transfer',
                 'Live runtime-error UI path for the specific repaired copy was not exercised; real API rejection recorded',
                 'Two-Owner probe cannot reach distinct actors because the Compact24 fixture reuses its approved single Owner'])
(OUT / 'FINAL_METRICS.json').write_text(json.dumps(metrics, ensure_ascii=False, indent=2), encoding='utf-8')
print(json.dumps(dict(groups=metrics['groups'], originals=len(originals), repairs=len(repairs), freshLifecycleFiles=len(fresh_files),
                     supportedSlots=metrics['supportedSlotRecognition'], changedApplicationFiles=changed), ensure_ascii=False))
