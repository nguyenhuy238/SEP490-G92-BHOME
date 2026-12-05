"""Verify collected baseline sentinels and byte-identical supplied fixtures."""
from pathlib import Path
import hashlib
import json

root = Path(__file__).resolve().parents[1]
output = root / 'docs/contract-template-hardening/phase-1'
source = Path('C:/FPT/BHOME_Phase1_30_mau')
copies = root / 'tests/fixtures/contract-template-phase1/originals'
checks = []
for file in sorted(copies.glob('*.docx')):
    assert hashlib.sha256(file.read_bytes()).digest() == hashlib.sha256((source/file.name).read_bytes()).digest(), file.name
    checks.append({'check': 'original_sha256', 'file': file.name, 'passed': True})
common = ['CHỦ NHÀ GIẢ LẬP AN', 'NGƯỜI THUÊ GIẢ LẬP BÌNH', '000000000001', '000000000002',
          '03/02/2020', '08/07/2021', '0900000000', '0900000001', '3.500.000', '10/12/2026', '09/12/2027',
          'GIẢ LẬP Owner.Address', 'GIẢ LẬP Tenant.Address']
for kind, extra in [('BASE-MAIN', ['02/01/1980', '06/05/2000', '5.000.000', '3.500 đ/kWh', '18.000 đ/m³']),
                    ('BASE-HOLDING', ['1980', '2000', '700.000', '10:00 09/12/2026'])]:
    text = (output/'evidence'/kind/'filled-pdf-text.txt').read_text(encoding='utf-8')
    text = ' '.join(text.split())
    for sentinel in common + extra:
        assert sentinel in text, (kind, sentinel)
        checks.append({'check': 'pdf_sentinel_presence', 'file': kind, 'expected': sentinel, 'passed': True})
    assert '{{' not in text and '}}' not in text, kind
    execution = json.loads((output/'evidence'/kind/'execution.json').read_text())
    for key in ['UploadStatus', 'previewStatus', 'confirmStatus', 'assignmentStatus']:
        assert execution[key] == 200, (kind, key, execution[key])
(output/'BASELINE_VERIFICATION.json').write_text(json.dumps({'checks': checks, 'scope': 'Presence checks plus separate visual review; does not prove all production contract data bindings.'}, ensure_ascii=False, indent=2), encoding='utf-8')
print(f'{len(checks)} evidence checks passed')
