"""Task 6: retain measured cohorts, prior evidence and explicit UAT/audit limits."""
import csv
import hashlib
import json
import shutil
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'docs/contract-template-task6'
E = OUT / 'evidence'
read = lambda p: json.loads(Path(p).read_text(encoding='utf-8-sig'))
plan = read(E / 'repair-plan.json')
assert len(plan) == 13
observed, uploads = {}, {}
for run in ['run1', 'run2', 'run3']:
    path = E / run / 'pipeline/browser-task4.json'
    if not path.exists():
        continue
    for row in read(path)['results']:
        case = row.get('name', '')[:2]
        if row.get('check') == 'guided-copy-repair':
            observed[case] = (run, row)
        elif 'upload' in row:
            uploads[(run, case)] = row

rows = []
for case in plan:
    run, r = observed[case['case']]
    directory = E / run / 'pipeline'
    edit_path = directory / (case['case'] + '-guided-copy.edit.json')
    edit = read(edit_path) if edit_path.exists() else {}
    pdf = directory / (case['case'] + '-preview.pdf')
    rows.append(dict(case=case['case'], original=case['file'], kind=case['requestedKind'],
        originalSha256=case['sha256'], originalUnchanged=hashlib.sha256(Path(case['selectedOriginal']).read_bytes()).hexdigest() == case['sha256'],
        originalUploadHttp=uploads.get((run,case['case']),{}).get('upload',''),
        originalUiEvidence=f'evidence/{run}/pipeline/ui-{case["file"]}.png',
        guidanceEvidence=f'evidence/{run}/pipeline/{case["case"]}-guided-copy.docx.guidance.json',
        method=r.get('method',''), independentHumanUat='NOT RUN', humanEditingTime='NOT MEASURED',
        contentRepairAttempts=r.get('attempts',0), harnessRun=run, repairedCopySha256=edit.get('copySha256',''),
        addedVisibleExamples='; '.join(edit.get('addedLines',[])), roleChanges='; '.join(edit.get('roleEdits',[])),
        agreementsAndAmountsChanged=edit.get('agreementsAndAmountsChanged','NOT VERIFIED'),
        repairedUploadHttp=r.get('upload',''), version=r.get('version',''),
        previewHttp=r.get('previewHttp',''), pdfCaptured=pdf.exists(),
        signatureProof='PASS by existing backend proof before preview HTTP 200' if r.get('previewHttp')==200 else 'BLOCKED/NOT RUN',
        confirmedHttp=r.get('confirm',''), accepted=r.get('confirm')==200,
        reason=r.get('reason') or r.get('previewError') or 'Displayed guidance sufficient for this automated copy; independent usability NOT RUN',
        originalVisibleText=uploads.get((run,case['case']),{}).get('visibleText',''),
        repairedVisibleText=r.get('visibleText',''),
        exactContractDatabaseLifecycle='NOT RUN for these 13 copies; template acceptance only',
        pdfEvidence=str(pdf.relative_to(OUT)) if pdf.exists() else 'NOT RUN'))

with (OUT/'OWNER_REPAIR_EXPANDED_RESULTS.csv').open('w',encoding='utf-8-sig',newline='') as stream:
    writer=csv.DictWriter(stream,fieldnames=list(rows[0]));writer.writeheader();writer.writerows(rows)
freeze=read(E/'production-source-before.json')
changed=[p for p,h in freeze.items() if hashlib.sha256((ROOT/p).read_bytes()).hexdigest()!=h]
assert not changed
(E/'production-source-integrity.json').write_text(json.dumps(dict(checked=len(freeze),changed=changed),indent=2))
manifest=read(ROOT/'docs/contract-template-final-acceptance/evidence/original-manifest.json')
hashes=[]
original_stages=[]
for case in manifest:
    actual=hashlib.sha256(Path(case['selectedPath']).read_bytes()).hexdigest()
    assert actual.lower()==case['baselineSha256'].lower()
    hashes.append(dict(case=case['id'],actual=actual,expected=case['baselineSha256'],unchanged=True))
    stage=read(E/'run3/pipeline'/case['id']/'execution.json')
    assert stage['uploadHttp']==200 and not stage['checklistData']['CanPreview'] and stage['confirmHttp'] is None
    original_stages.append(dict(case=case['id'],uploadHttp=stage['uploadHttp'],canPreview=stage['checklistData']['CanPreview'],
                               confirmedHttp=stage['confirmHttp'],requiredPassed=stage['checklistData']['RequiredPassed'],
                               requiredTotal=stage['checklistData']['RequiredTotal'],errorCount=stage['checklistData']['ErrorCount']))
(E/'original-hash-verification.json').write_text(json.dumps(hashes,indent=2))
(E/'original-acceptance-checks.json').write_text(json.dumps(original_stages,indent=2))

runs={}
for folder in sorted((ROOT/'artifacts').glob('contract-template-task6*')):
    for source in folder.glob('*.trx'):
        target=E/'test-runs'/folder.name/source.name;target.parent.mkdir(parents=True,exist_ok=True);shutil.copyfile(source,target)
        counters=ET.parse(source).find('.//{http://microsoft.com/schemas/VisualStudio/TeamTest/2010}Counters')
        runs[folder.name]=counters.attrib
accepted=sum(r['accepted'] for r in rows)
first=sum(r['accepted'] and r['contentRepairAttempts']==1 for r in rows)
metrics=dict(originals=dict(accepted=0,total=30,rate=0,source='Fresh Task6 corpus API checks; repaired copies excluded'),
    engineImplementationComplete=True,capstoneDemoReady=True,capstoneDemoScope='Testing, curated synthetic scenarios; no persistent deployed demo instance',productionReleaseReady=False,
    expandedRepairs=dict(accepted=accepted,total=13,rate=accepted/13),
    firstContentRepairAttempt=dict(accepted=first,total=13,rate=first/13,scope='First distinct content revision per case; excludes harness retries, not human timing/usability'),
    priorRepairs=dict(accepted=3,total=3,source='Task4/5 recorded evidence, not new Task6 tests'),
    combinedRepairs=dict(accepted=accepted+3,total=16,rate=(accepted+3)/16,scope='Distinct Group B originals across Task4-6; not 16 new Task6 cases'),
    uatIndependent='NOT RUN',legacyAudit='BLOCKED',crossOwner='NOT APPLICABLE — OUT OF SCOPE; user confirmed Single-Owner',
    productionSourceFilesChecked=len(freeze),productionSourceFilesChanged=changed,testRuns=runs,
    remainingBusinessEditFailures=[r['case'] for r in rows if not r['accepted']],
    note='Do not add harness pass counts, PDF pages, template stages or repeated runs into a combined test pass rate')
(OUT/'TASK_6_METRICS.json').write_text(json.dumps(metrics,ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps(dict(expanded=metrics['expandedRepairs'],combined=metrics['combinedRepairs'],originalHashes=len(hashes),sourceUnchanged=len(freeze),runs=runs),ensure_ascii=False))
