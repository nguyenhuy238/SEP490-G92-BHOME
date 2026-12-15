"""Independent diagnostic coordinates for BOTH roles, even when proof stopped at the first.
These observations never grant acceptance; only production proof/HTTP gates do that.
"""
import json,unicodedata,xml.etree.ElementTree as E,zipfile
from pathlib import Path
root=Path(__file__).resolve().parents[1]/'docs/contract-template-hardening/repair-phase-2'
def visible(s):return ''.join(c for c in unicodedata.normalize('NFD',s).lower().replace('đ','d') if not c.isspace() and not unicodedata.combining(c))
for stage in ['before','after']:
 for directory in sorted((root/stage).iterdir()):
  if not (directory/'glyphs.json').exists():continue
  glyphs=json.loads((directory/'glyphs.json').read_text('utf-8'))
  with zipfile.ZipFile(directory/'normalized.docx') as z:document=E.fromstring(z.read('word/document.xml'))
  hints={}
  for element in document.iter():
   for name,value in element.attrib.items():
    if name.endswith('}ownerHeading'):hints['Owner']=value
    elif name.endswith('}tenantHeading'):hints['Tenant']=value
  text=''.join(g['Text'] for g in glyphs);roles={}
  for role,marker in [('Owner','BHOMEANCHOROWNER'),('Tenant','BHOMEANCHORTENANT')]:
   start=text.index(marker);offset=0;anchor=[]
   for g in glyphs:
    end=offset+len(g['Text'])
    if offset<start+len(marker) and end>start:anchor.append(g)
    offset=end
   first=anchor[0];candidates=sorted([g for g in glyphs if g['Page']==first['Page'] and 2<g['Y']-first['Y']<=110],key=lambda g:-g['Y'])
   lines=[]
   while candidates:
    top=candidates[0]['Y'];line=[g for g in candidates if top-g['Y']<=2];candidates=candidates[len(line):];lines.append(sorted(line,key=lambda g:g['X']))
   heading=None
   for line in reversed(lines):
    folded=''.join(visible(g['Text']) for g in line);needle=visible(hints[role]);at=folded.rfind(needle)
    if at<0:continue
    used=[];offset=0
    for g in line:
     end=offset+len(visible(g['Text']))
     if offset<at+len(needle) and end>at:used.append(g)
     offset=end
    heading={'Text':hints[role],'Page':first['Page'],'X':min(g['X'] for g in used),'DescentY':min(g['Y'] for g in used),'YRange':max(g['Y'] for g in used)-min(g['Y'] for g in used)};break
   box=None
   if heading:
    y=first['PageHeight']-heading['DescentY']+5;box={'Page':first['Page'],'X':heading['X'],'YFromTop':y,'Width':first['PageWidth']*.28,'Height':110,'OutsidePage':y+110>first['PageHeight'] or heading['X']+first['PageWidth']*.28>first['PageWidth']}
   roles[role]={'Anchor':{'Page':first['Page'],'X':min(g['X'] for g in anchor),'DescentY':min(g['Y'] for g in anchor)},'Heading':heading,'CandidateBox':box,'PageWidth':first['PageWidth'],'PageHeight':first['PageHeight']}
  (directory/'diagnostic-geometry.json').write_text(json.dumps({'DiagnosticOnly':True,'DoesNotOverrideProof':True,'Roles':roles},ensure_ascii=False,indent=2),encoding='utf-8')
print('Recorded independent coordinates of both roles in all eight diagnostic cases.')
