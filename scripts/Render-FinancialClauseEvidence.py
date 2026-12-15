"""QA contact sheets for test-generated PDFs; run in the converter container."""
from pathlib import Path
from PIL import Image,ImageDraw
root=Path('/work')
for case in (root/'evidence').iterdir():
 if not case.is_dir():continue
 pages=sorted(case.glob('page-*.png'))
 sheet=Image.new('RGB',(1200,900*((len(pages)+1)//2)),'#dddddd')
 for i,p in enumerate(pages):
  im=Image.open(p).convert('RGB');im.thumbnail((580,860))
  x=(i%2)*600;y=(i//2)*900
  sheet.paste(im,(x+(600-im.width)//2,y+28));ImageDraw.Draw(sheet).text((x+8,y+6),case.name+'/'+p.name,fill='black')
 sheet.save(case/'review.png')
print('Created review sheets from every generated PDF page.')
