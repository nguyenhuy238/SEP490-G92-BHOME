from pathlib import Path
import subprocess
from PIL import Image, ImageDraw

root = Path('/work/docs/contract-template-hardening/conditional-financial-clause/final-acceptance')
for case in ('ordinary', 'household', 'shared', 'partial', 'holding', 'renewal', 'legacy'):
    folder = root / case
    pdf = folder / ('renewal.pdf' if case == 'renewal' else 'reviewed.pdf')
    if not pdf.exists():
        continue
    subprocess.run(['pdftoppm', '-scale-to', '1400', '-png', str(pdf), str(folder / 'acceptance-page')], check=True)
    pages = sorted(folder.glob('acceptance-page-*.png'))
    sheet = Image.new('RGB', (1600, 1150 * ((len(pages) + 1) // 2)), '#ddd')
    for i, page in enumerate(pages):
        im = Image.open(page).convert('RGB')
        im.thumbnail((780, 1100))
        x, y = (i % 2) * 800, (i // 2) * 1150
        sheet.paste(im, (x + (800 - im.width) // 2, y + 30))
        ImageDraw.Draw(sheet).text((x + 10, y + 6), case + '/' + page.name, fill='black')
    sheet.save(folder / 'acceptance-review.png')
    print(case, len(pages))
