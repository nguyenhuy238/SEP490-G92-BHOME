"""Test-only copy/paste equivalent. Not evidence of an independent human editing Word.
Uses only examples returned in the visible Owner checklist; never edits originals.
"""
import hashlib
import json
import re
import sys
import zipfile
from pathlib import Path
from xml.sax.saxutils import escape

source, checklist_path, destination = map(Path, sys.argv[1:4])
assert source.resolve() != destination.resolve()
checklist = json.loads(checklist_path.read_text(encoding='utf-8'))
fields = [f for f in checklist['fields'] if f['required'] and not f['templateValidated']]
assert fields and not checklist['documentIssues'], 'Only straightforward missing-field repairs are eligible.'
assert all(f['group'] == 'Tài chính' and f['guidance']['type'] == 'MissingRequired' and f['guidance']['example'] for f in fields)
before = source.read_bytes()
with zipfile.ZipFile(source) as archive:
    parts = {item.filename: (item, archive.read(item.filename)) for item in archive.infolist()}
xml = parts['word/document.xml'][1].decode('utf-8')
paragraphs = list(re.finditer(r'<w:p(?:\s[^>]*)?>[\s\S]*?</w:p>', xml))
target = next((p for p in paragraphs if 'Tiền đặt cọc' in re.sub(r'<[^>]+>', '', p.group())), None)
assert target is not None, 'No visible deposit paragraph; do not guess another placement.'
insert = ''.join('<w:p><w:r><w:t xml:space="preserve">' + escape(f['guidance']['example']) + '</w:t></w:r></w:p>' for f in fields)
modified = xml[:target.end()] + insert + xml[target.end():]
destination.parent.mkdir(parents=True, exist_ok=True)
with zipfile.ZipFile(destination, 'w') as archive:
    for name, (item, data) in parts.items():
        archive.writestr(item, modified.encode('utf-8') if name == 'word/document.xml' else data)
assert source.read_bytes() == before
destination.with_suffix('.edit.json').write_text(json.dumps({
    'method': 'Automated equivalent of pasting the displayed examples after the visible deposit paragraph; native Word/manual human session NOT RUN',
    'sourceSha256': hashlib.sha256(before).hexdigest(),
    'copySha256': hashlib.sha256(destination.read_bytes()).hexdigest(),
    'addedLines': [f['guidance']['example'] for f in fields],
    'originalParagraphsPreserved': all(p.group() in modified for p in paragraphs),
    'originalUnchanged': True,
}, ensure_ascii=False, indent=2), encoding='utf-8')
