"""Reuse the retained inspector; raster only affected/adjacent pages."""
from pathlib import Path
here=Path(__file__).resolve().parent
text=(here.parent/'offline-current-3f/inspect-current-pdf.py').read_text(encoding='utf-8')
text=text.replace('inspection-synthetic-ar-long-current09','inspection-bidi-fixed')
text=text.replace('candidate-synthetic-ar-long-current-09.pdf','candidate-synthetic-ar-long-bidi-fixed.pdf')
text=text.replace('render-receipt-synthetic-ar-long-current-09.json','render-receipt-synthetic-ar-long-bidi-fixed.json')
start=text.index('        visual_page = document[index]')
end=text.index('        pages.append(',start)
text=text[:start]+'''        image_path = folder / f'{prefix}-page-{number}.png'
        if number in (1, 3, 4, 5, 9):
            visual_page = document[index]
            bitmap = visual_page.render(scale=2.0)
            bitmap.to_pil().save(image_path)
            bitmap.close()
            visual_page.close()
'''+text[end:]
text=text.replace("'image': image_path.name, 'imageSHA256': hashlib.sha256(image_path.read_bytes()).hexdigest()", "'image': image_path.name if image_path.exists() else None, 'imageSHA256': hashlib.sha256(image_path.read_bytes()).hexdigest() if image_path.exists() else None")
text=text.replace("'familiesAccepted': []}", "'familiesAccepted': [], 'rasterPages': [1,3,4,5,9]}")
text=text.replace("'Pending actual page-image inspection'", "'Pending affected pages 1,3,4,5,9 actual raster review'")
(here/'inspect-bidi.py').write_text(text,encoding='utf-8',newline='\n')
print('Prepared focused existing native PDF inspection.')
