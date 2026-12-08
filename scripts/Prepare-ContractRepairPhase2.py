"""Freeze Phase 2 inputs; separate copies only. Never edits Phase 1 or originals."""
import hashlib,json,zipfile
from pathlib import Path
import xml.etree.ElementTree as E
root=Path(__file__).resolve().parents[1]
out=root/'docs/contract-template-hardening/repair-phase-2'
out.mkdir(parents=True,exist_ok=True)
w='{http://schemas.openxmlformats.org/wordprocessingml/2006/main}'
inputs=[]
for p in sorted((root/'docs/contract-template-hardening/repair-phase-1/corrected').glob('*.docx'))+sorted((root/'tests/fixtures/contract-template-phase1/originals').glob('*.docx')):
 data=p.read_bytes(); inputs.append({'path':p.relative_to(root).as_posix(),'sha256':hashlib.sha256(data).hexdigest()})
 if p.name[:2] in ['12','13','14','15','18','22']:
  target=out/'input-structure'/('v2' if 'corrected' in str(p) else 'original')/p.stem
  target.mkdir(parents=True,exist_ok=True)
  with zipfile.ZipFile(p) as z:
   xml=z.read('word/document.xml');(target/'document.xml').write_bytes(xml)
   doc=E.fromstring(xml)
   paragraphs=[{'index':i,'text':''.join(('\t' if x.tag==w+'tab' else '\n' if x.tag==w+'br' else x.text or '') for x in t.iter() if x.tag in [w+'t',w+'tab',w+'br']), 'xml':E.tostring(t,encoding='unicode')} for i,t in enumerate(doc.iter(w+'p'))]
   (target/'paragraphs.json').write_text(json.dumps(paragraphs,ensure_ascii=False,indent=2),encoding='utf-8')
f=out/'INPUT_HASHES.json'
if f.exists():assert json.loads(f.read_text('utf-8'))==inputs,'Frozen inputs changed'
else:f.write_text(json.dumps(inputs,indent=2),encoding='utf-8')
print('Frozen 30 originals and 13 unchanged Phase 1 version-2 copies.')

def write_copy(source,destination,change):
 with zipfile.ZipFile(source) as z:parts={n:z.read(n) for n in z.namelist()}
 document=E.fromstring(parts['word/document.xml']);change(document)
 parts['word/document.xml']=E.tostring(document,encoding='utf-8',xml_declaration=True)
 destination.parent.mkdir(parents=True,exist_ok=True)
 with zipfile.ZipFile(destination,'w',zipfile.ZIP_DEFLATED) as z:
  for n,b in parts.items():z.writestr(n,b)
for id in ['12','18']:
 source=next((root/'tests/fixtures/contract-template-phase1/originals').glob(id+'_*'))
 def required(doc):
  body=doc.find(w+'body');target=next(x for x in body if ''.join(x.itertext()).startswith('Điều 3.'));index=list(body).index(target)
  for line in ['Điều kiện thanh toán: ................................','Tiền điện: ................ đồng/kWh','Tiền nước: ................ đồng/m³']:
   p=E.Element(w+'p');E.SubElement(E.SubElement(p,w+'r'),w+'t').text=line;body.insert(index,p);index+=1
 target=out/'required-corrected'/source.name;write_copy(source,target,required)
 if id=='18':
  def roles(doc):
   for t in doc.iter(w+'t'):
    if t.text=='CHỦ NHÀ':t.text='CHỦ NHÀ (BÊN A)'
    elif t.text=='KHÁCH THUÊ':t.text='KHÁCH THUÊ (BÊN B)'
  write_copy(target,out/'owner-correction'/source.name,roles)
