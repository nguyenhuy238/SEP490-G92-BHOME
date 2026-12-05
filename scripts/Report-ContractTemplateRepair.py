"""Summarize executed DOCX repair evidence; never infer eligibility from HTTP upload."""
import json
from pathlib import Path

root = Path(__file__).resolve().parents[1]
qa = root / '.tools/template-repair'
read = lambda p: json.loads(p.read_text(encoding='utf-8-sig'))
before = read(qa / 'before/corpus.json')
after = read(qa / 'after/corpus.json')
manifest = read(root / 'docs/contract-template-hardening/phase-1/INPUT_MANIFEST.json')
rows = []
for old, new, source in zip(before, after, manifest):
    assert old['name'] == new['name'] == source['file']
    assert old['hash'] == new['hash'] == source['sha256'].upper()
    directory = root / 'docs/contract-template-hardening/docx-repair/evidence' / source['id']
    execution = read(directory / 'execution.json')
    rows.append({
        'id': source['id'], 'file': new['name'], 'sha256Unchanged': True,
        'beforeEligible': old['IsValid'], 'afterEligible': new['IsValid'],
        'beforeRecognized': len(old['RecognizedFields']), 'afterRecognized': len(new['RecognizedFields']),
        'beforeErrors': len(old['Validation']['Errors']) + sum(x['Blocking'] for x in old['RecognitionIssues']),
        'afterErrors': len(new['Validation']['Errors']) + sum(x['Blocking'] for x in new['RecognitionIssues']),
        'afterWarnings': sum(not x['Blocking'] for x in new['RecognitionIssues']),
        'uploadHttp': execution['UploadStatus'], 'previewHttp': execution['previewStatus'],
        'confirmHttp': execution['confirmStatus'], 'render': execution['processing'],
        'acceptance': 'NEEDS BUSINESS DECISION' if source['businessDecision'] else 'PASS' if new['IsValid'] and execution['confirmStatus'] == 200 else 'FAIL',
        'issues': new['Validation']['Errors'] + new['RecognitionIssues'],
    })
summary = {
    'definition': 'PASS means original template eligible, rendered and confirmed; upload 200 alone is not PASS. Invalid safety fixtures remain ineligible by design.',
    'originalFixtures': len(rows), 'unchangedHashes': sum(x['sha256Unchanged'] for x in rows),
    'beforeEligible': sum(x['beforeEligible'] for x in rows), 'afterEligible': sum(x['afterEligible'] for x in rows),
    'counts': {status: sum(x['acceptance'] == status for x in rows) for status in ['PASS', 'FAIL', 'NEEDS BUSINESS DECISION']},
    'cases': rows,
}
(qa / 'comparison.json').write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding='utf-8')
print(json.dumps({key: value for key, value in summary.items() if key != 'cases'}, ensure_ascii=False))
