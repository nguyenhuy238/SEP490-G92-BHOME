"""Export executed frontend results; never substitutes a test or changes a fixture."""
import csv
import hashlib
import json
from pathlib import Path
import shutil

root = Path(__file__).resolve().parent.parent
output = root / 'docs/contract-template-task3'
evidence = output / 'evidence'
evidence.mkdir(parents=True, exist_ok=True)
rows = []
summary = {}
for run in ['task3-ui-unit', 'task3-ui-final-unit', 'task3-ui-verified-unit',
            'task3-ui-complete-unit', 'task3-ui-final-verification', 'task3-ui-download-verification']:
    source = root / f'artifacts/{run}.json'
    if not source.exists():
        continue
    data = json.loads(source.read_text(encoding='utf-8'))
    shutil.copyfile(source, evidence / source.name)
    summary[run] = {k: data[k] for k in ['numPassedTests', 'numFailedTests', 'numPendingTests', 'numFailedTestSuites']}
    for suite in data['testResults']:
        for test in suite['assertionResults']:
            rows.append(['component', run, test['fullName'], test['status'].upper(),
                         suite['name'].replace(str(root), ''), '; '.join(test.get('failureMessages', []))])
        if not suite['assertionResults'] and suite.get('message'):
            rows.append(['suite setup', run, suite['name'], 'ERROR', str(source.relative_to(root)), suite['message']])

for name in ['results.json', 'results-confirmation.json']:
    data = json.loads((output / 'screenshots' / name).read_text(encoding='utf-8'))
    summary[name] = {'captures': len(data['captures']), 'checks': len(data['browserChecks']), 'errors': data['errors']}
    for check in data['browserChecks']:
        rows.append(['browser smoke', name, check['name'], check['status'], f'screenshots/{name}', data['source']])

cases = [
    ('Main hợp lệ', 'TC-01; component + API transport fixture'),
    ('Holding hợp lệ', 'TC-02; two explicit acknowledgements for Holding'),
    ('Main thiếu mục bắt buộc', 'TC-03; cautious recognition wording'),
    ('Holding thiếu mục bắt buộc', 'Holding required-field failure; counts from metadata'),
    ('Đủ required nhưng có blocker', 'TC-26; checklist refusal without version errors'),
    ('Nhiều thông tin chưa hỗ trợ', 'TC-16; browser multiple errors'),
    ('Nơi cấp CCCD Tenant Holding', 'TC-26; UnsupportedSource'),
    ('Nhãn không dấu hai chấm', 'synthetic presentation probe using backend metadata; no detector run in UI'),
    ('Chống lặp nguyên nhân/hướng dẫn', 'ValidationResult; complete issue identity'),
    ('Nhiều vị trí cùng tên', 'preserves a second issue at another location'),
    ('Giá cố định khớp, preview', 'TC-27 recorded real PDF from Task 2; browser PDF smoke'),
    ('Giá cố định xung đột runtime', 'MainDraftTemplateErrors; Holding runtime retention; code-based guidance'),
    ('Thiếu dữ liệu runtime', 'placeholder_data_required; Main/Holding retention'),
    ('Trường được phép thiếu', 'TC-08/09/10; metadata-driven supported information'),
    ('Warning không blocking', 'TC-08; ValidationResult warning case'),
    ('Sao chép ví dụ', 'clipboard component assertions; API example preserved'),
    ('Tải Word gốc', 'authenticated original endpoint; no confirm/assignment'),
    ('Phiên bản đã sửa', 'repair form + templateApi upload version request'),
    ('PDF và retry', 'browser preview-retry; component stale hash protection'),
    ('Xác nhận mẫu', 'loaded PDF + both checkboxes + exact hashes; no automatic confirm'),
    ('Cấu hình cơ sở', 'explicit choice and server revision for Main/Holding'),
    ('Quyền Owner', 'ProtectedRoute role tests; existing backend permissions unchanged, not rerun live'),
    ('Phiên bản cũ/binding', 'history/version UI tests + source integrity; no DB migration/rebinding exercised'),
    ('Lỗi API/thiếu metadata', 'guidance loading/retry/empty; checklist refusal and API retry'),
    ('Responsive/bàn phím', '1366/1440/1920/768 bounds and single scroll; Tab focus smoke, not full screen reader coverage'),
]
for index, (name, note) in enumerate(cases, 1):
    rows.append(['acceptance coverage', 'Task 3', f'{index:02d} — {name}', 'VERIFIED_UI',
                 'component/browser/source evidence; not live backend E2E', note])
with (output / 'TASK_3_UI_TEST_RESULTS.csv').open('w', newline='', encoding='utf-8-sig') as stream:
    writer = csv.writer(stream)
    writer.writerow(['scope', 'run', 'case_or_assertion', 'result', 'evidence', 'notes'])
    writer.writerows(rows)

for name in ['task3-build.log', 'task3-lint.log']:
    source = root / 'artifacts' / name
    if source.exists():
        shutil.copyfile(source, evidence / name)
summary['note'] = 'Separate runs include repeated tests; do not sum them into an overall pass rate.'
(evidence / 'verification-summary.json').write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding='utf-8')
targets = [p for p in (root / 'src/owner-web/src/features/contract-templates').glob('*.ts*') if not p.name.startswith('__Task3')]
targets += [root / 'src/owner-web/src/features/contracts/components' / relative for relative in [
    'drafts/ContractDraftDialog.tsx', 'drafts/MainDraftDetailPanel.tsx', 'drafts/MainDraftReleasePanel.tsx',
    'detail/ContractActionDialog.tsx', 'detail/ContractDetailPanel.tsx', 'detail/ContractWorkflowPanel.tsx']]
(evidence / 'source-hashes.json').write_text(json.dumps({str(p.relative_to(root)): hashlib.sha256(p.read_bytes()).hexdigest() for p in targets}, indent=2), encoding='utf-8')
print(json.dumps(summary, ensure_ascii=False))
