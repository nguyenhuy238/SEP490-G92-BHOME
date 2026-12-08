"""Run inside converter container with Phase 2 artifacts mounted at /work.
Render all evidence PDF pages, including separate clean conversions for blocked before cases.
"""
import subprocess,zipfile,json,re
from pathlib import Path
from PIL import Image,ImageOps,ImageDraw
root=Path('/work')
for source in sorted((root/'before').glob('*/marker.docx')):
 target=source.parent/'clean-diagnostic.docx'
 with zipfile.ZipFile(source) as z,zipfile.ZipFile(target,'w',zipfile.ZIP_DEFLATED) as out:
  for name in z.namelist():
   b=z.read(name)
   if name.startswith('word/') and name.endswith('.xml'):b=b.replace(b'BHOMEANCHOROWNER',b' ').replace(b'BHOMEANCHORTENANT',b' ')
   out.writestr(name,b)
 subprocess.run(['soffice','-env:UserInstallation=file:///tmp/repair2-'+source.parent.name,'--headless','--convert-to','pdf','--outdir',str(target.parent),str(target)],check=True,capture_output=True)
for stage in ['before','after']:
 images=[]
 for pdf in sorted((root/stage).glob('*/*.pdf')):
  info=subprocess.check_output(['pdfinfo',str(pdf)],text=True)
  (pdf.parent/(pdf.stem+'-pages.txt')).write_text(info)
  folder=pdf.parent/(pdf.stem+'-render');folder.mkdir(exist_ok=True)
  subprocess.run(['pdftoppm','-png','-scale-to','1100',str(pdf),str(folder/'page')],check=True,capture_output=True)
  for page in sorted(folder.glob('page-*.png')):
   im=Image.open(page).convert('RGB');im.thumbnail((550,780))
   panel=Image.new('RGB',(570,815),'#dddddd');panel.paste(im,((570-im.width)//2,25));ImageDraw.Draw(panel).text((8,5),str(page.relative_to(root)),fill='black');images.append(panel)
 # Split review sheets to keep text legible; full page PNGs remain alongside PDFs.
 for i in range(0,len(images),4):
  selected=images[i:i+4];sheet=Image.new('RGB',(1140,815*((len(selected)+1)//2)),'white')
  for j,im in enumerate(selected):sheet.paste(im,((j%2)*570,(j//2)*815))
  sheet.save(root/(stage+'-review-'+str(i//4+1)+'.png'))
print('Rendered every before/after PDF page; diagnostic clean PDFs are observations, not accepted proofs.')
