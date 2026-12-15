"""Test-only copying of instructions actually presented by Owner Web. No human UAT claim."""
import hashlib
import json
import re
import sys
import zipfile
from pathlib import Path
from xml.sax.saxutils import escape

source, guidance, destination = map(Path, sys.argv[1:4])
assert source.resolve() != destination.resolve()
checklist = json.loads(guidance.read_text(encoding='utf-8'))
missing = [f for f in checklist['fields'] if f['required'] and not f['templateValidated']]
assert missing
assert all(f['guidance']['type'] in ['MissingRequired', 'RoleOrSignature'] and f['guidance']['example'] for f in missing)
assert all(i['state'] == 'Ambiguous' and i.get('originalText', '').startswith('ĐẠI DIỆN BÊN A') for i in checklist['documentIssues'])
original = source.read_bytes()
with zipfile.ZipFile(source) as archive:
    entries = [(item, archive.read(item.filename)) for item in archive.infolist()]
xml = next(data.decode('utf-8') for item, data in entries if item.filename == 'word/document.xml')
paragraphs = list(re.finditer(r'<w:p(?:\s[^>]*)?>[\s\S]*?</w:p>', xml))
text = lambda p: re.sub(r'<[^>]+>', '', p.group())
paragraph = lambda value: '<w:p><w:r><w:t xml:space="preserve">' + escape(value) + '</w:t></w:r></w:p>'
financial = [f for f in missing if f['group'] == 'Tài chính']
assert len(financial) == 3
target = next(p for p in paragraphs if text(p).startswith('Điều 3.'))
modified = xml[:target.start()] + ''.join(paragraph(f['guidance']['example']) for f in financial) + xml[target.start():]
changes = []
# Visible signature guidance explicitly asks for these role declarations.
if any(f['guidance']['type'] == 'RoleOrSignature' for f in missing):
    instruction = ' '.join(f['guidance']['instruction'] for f in missing)
    assert 'BÊN CHO THUÊ (BÊN A)' in instruction and 'BÊN THUÊ (BÊN B)' in instruction
    if source.name.startswith('18_'):
        assert '>CHỦ NHÀ<' in modified and '>KHÁCH THUÊ<' in modified
        modified = modified.replace('>CHỦ NHÀ<', '>BÊN CHO THUÊ (BÊN A)<', 1).replace('>KHÁCH THUÊ<', '>BÊN THUÊ (BÊN B)<', 1)
        changes = ['CHỦ NHÀ → BÊN CHO THUÊ (BÊN A)', 'KHÁCH THUÊ → BÊN THUÊ (BÊN B)']
    elif source.name.startswith('21_'):
        tenant = [f for f in missing if f['group'] == 'Bên thuê']
        assert len(tenant) == 5
        point = next(p for p in re.finditer(r'<w:p(?:\s[^>]*)?>[\s\S]*?</w:p>', modified) if text(p).startswith('Điều 1.'))
        insertion = paragraph('BÊN THUÊ (BÊN B)') + ''.join(paragraph(f['guidance']['example']) for f in tenant)
        modified = modified[:point.start()] + insertion + modified[point.start():]
        changes = ['Add the missing Tenant block using five visible UI examples under BÊN THUÊ (BÊN B)']
    else:
        raise AssertionError('No reviewed role-only edit for this visible document.')
assert '{{' not in modified, 'Do not insert technical tokens.'
destination.parent.mkdir(parents=True, exist_ok=True)
with zipfile.ZipFile(destination, 'w') as archive:
    for item, data in entries:
        archive.writestr(item, modified.encode('utf-8') if item.filename == 'word/document.xml' else data)
assert source.read_bytes() == original
destination.with_suffix('.edit.json').write_text(json.dumps(dict(
    method='Automated copy/paste of visible examples and role guidance; independent human/native Word NOT RUN',
    sourceSha256=hashlib.sha256(original).hexdigest(), copySha256=hashlib.sha256(destination.read_bytes()).hexdigest(),
    addedLines=[f['guidance']['example'] for f in missing if f['guidance']['type'] == 'MissingRequired'],
    roleEdits=changes, originalUnchanged=True, agreementsAndAmountsChanged=False,
    untouchedParagraphsPreserved=all(p.group() in modified for p in paragraphs if text(p) not in ['CHỦ NHÀ','KHÁCH THUÊ']),
), ensure_ascii=False, indent=2), encoding='utf-8')
