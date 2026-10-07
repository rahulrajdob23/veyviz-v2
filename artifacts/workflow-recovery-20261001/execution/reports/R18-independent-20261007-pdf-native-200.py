"""Inspect retained PDF bytes at native PDFium 200%; no browser-zoom claim."""
import hashlib, json
from pathlib import Path
import pypdfium2 as pdfium

here = Path(__file__).resolve().parent
receipt = json.loads((here / 'R18-independent-20261007-pdf-accessibility.actual.json').read_text())
rows = []
for entry in receipt['results'][:2]:
    file = here / entry['file']
    assert hashlib.sha256(file.read_bytes()).hexdigest() == entry['sha256']
    pdf = pdfium.PdfDocument(file)
    page = pdf[0]
    bitmap = page.render(scale=2)
    output = here / f"R18-independent-20261007-native-PDF-200-{entry['locale']}-page1.png"
    assert not output.exists()
    bitmap.to_pil().save(output)
    rows.append({'locale': entry['locale'], 'PDFSHA256': entry['sha256'], 'page': 1,
                 'nativePdfiumScale': 2, 'widthPixels': bitmap.width, 'heightPixels': bitmap.height,
                 'image': output.name, 'imageSHA256': hashlib.sha256(output.read_bytes()).hexdigest(),
                 'browserZoom': False, 'screenReaderSpeech': False})
    bitmap.close(); page.close(); pdf.close()
out = {'kind': 'R18-independent-retained-PDF-native-200-render', 'actualExecuted': True,
       'observations': rows, 'regeneratedPDFs': 0, 'nativeOwnersStarted': 0, 'authFlows': 0,
       'wholePriorFourteenPageVisualGateReplayed': False, 'familyAccepted': False,
       'limitations': ['Native PDFium scale is PDF raster magnification, not actual browser 200% zoom.',
                       'Only representative cover pages are added; retain the prior full visual gate.']}
target = here / 'R18-independent-20261007-pdf-native-200.actual.json'
with target.open('x') as stream: stream.write(json.dumps(out, indent=2) + '\n')
print(json.dumps({'path': str(target), 'sha256': hashlib.sha256(target.read_bytes()).hexdigest(), 'observations': rows}))
