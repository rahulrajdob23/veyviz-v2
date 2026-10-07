"""Compare actual before/after native Chromium PDFs without rewriting either."""
import hashlib, json, re
from pathlib import Path
from pypdf import PdfReader
import pdfplumber
import pypdfium2 as pdfium

here = Path(__file__).resolve().parent
sha = lambda b: hashlib.sha256(b).hexdigest()
before = json.loads((here/'R18-independent-20261007-native-before.actual.json').read_text())
after = json.loads((here/'R18-independent-20261007-native-after.actual.json').read_text())
assert before['completed'] and after['completed'] and before['frozenRowsUnchanged'] and after['frozenRowsUnchanged']
results = []
for old, new in zip(before['outputs'], after['outputs']):
    assert old['locale'] == new['locale']
    for key in ['metricSHA256', 'summarySHA256', 'originalRowSHA256']: assert old[key] == new[key]
    old_file, new_file = here/old['file'], here/new['file']
    assert sha(old_file.read_bytes()) == old['sha256'] and sha(new_file.read_bytes()) == new['sha256']
    old_reader, new_reader = PdfReader(old_file), PdfReader(new_file)
    assert len(old_reader.pages) == len(new_reader.pages) == 7
    assert '/StructTreeRoot' not in old_reader.trailer['/Root']
    catalog = new_reader.trailer['/Root']
    assert catalog.get('/MarkInfo', {}).get('/Marked') and '/StructTreeRoot' in catalog
    assert str(catalog['/Lang']).startswith(new['locale'])
    roles, visited = [], set()
    def visit(node):
        if hasattr(node, 'get_object'): node = node.get_object()
        if isinstance(node, list):
            for child in node: visit(child)
        elif hasattr(node, 'get') and id(node) not in visited:
            visited.add(id(node))
            if '/S' in node: roles.append(str(node['/S']))
            if '/K' in node: visit(node['/K'])
    visit(catalog['/StructTreeRoot'])
    assert roles.count('/H1') == 1 and roles.count('/H2') > 0 and roles.count('/Table') > 0
    assert len(new_reader.outline) > 0 and not old_reader.outline
    pixel_hashes, font_count, outside, replacement = [], 0, 0, 0
    old_pdf, new_pdf = pdfium.PdfDocument(old_file), pdfium.PdfDocument(new_file)
    with pdfplumber.open(new_file) as measured:
        for index, page in enumerate(new_reader.pages):
            old_text, new_text = old_reader.pages[index].extract_text() or '', page.extract_text() or ''
            assert old_text == new_text and new_text.strip()
            replacement += new_text.count('\ufffd')
            width, height = float(page.mediabox.width), float(page.mediabox.height)
            assert 590 <= width <= 600 and 835 <= height <= 850
            outside += sum(c.get('x0',0)<-2 or c.get('x1',0)>width+2 or c.get('top',0)<-2 or c.get('bottom',0)>height+2 for c in measured.pages[index].chars)
            for font in page['/Resources'].get('/Font', {}).get_object().values():
                font=font.get_object(); descriptor=font.get('/FontDescriptor')
                if descriptor is None and font.get('/DescendantFonts'): descriptor=font['/DescendantFonts'][0].get_object().get('/FontDescriptor')
                descriptor=descriptor.get_object() if descriptor else {}
                assert font.get('/ToUnicode') is not None
                assert any(k in descriptor for k in ['/FontFile','/FontFile2','/FontFile3'])
                font_count += 1
            old_page, new_page = old_pdf[index], new_pdf[index]
            old_bitmap, new_bitmap = old_page.render(scale=1.25), new_page.render(scale=1.25)
            old_image, new_image = old_bitmap.to_pil(), new_bitmap.to_pil()
            assert old_image.size == new_image.size
            first, second = sha(old_image.tobytes()), sha(new_image.tobytes())
            assert first == second
            pixel_hashes.append(first)
            old_image.close(); new_image.close(); old_bitmap.close(); new_bitmap.close(); old_page.close(); new_page.close()
    old_pdf.close(); new_pdf.close()
    assert outside == 0 and replacement == 0
    results.append({'locale':new['locale'],'pages':7,'beforePDFSHA256':old['sha256'],'afterPDFSHA256':new['sha256'],
                    'tagged':True,'documentLanguage':str(catalog['/Lang']),'headingH1':roles.count('/H1'),'headingH2':roles.count('/H2'),
                    'tableTags':roles.count('/Table'),'outlineTopLevelEntries':len(new_reader.outline),
                    'allPageTextExactBeforeAfter':True,'allPagePixelsExactBeforeAfter':True,'pagePixelSHA256':pixel_hashes,
                    'allPageBreaksUnchanged':True,'fontResourcesEmbeddedWithUnicodeMap':font_count,'outsidePageGlyphs':outside,
                    'replacementCharacters':replacement,'frozenOwnerDataSummaryArtifactAndHistoryUnchanged':True})
out={'kind':'R18-native-Chromium-tagged-PDF-before-after-proof','completed':True,'results':results,
     'beforeReceiptSHA256':sha((here/'R18-independent-20261007-native-before.actual.json').read_bytes()),
     'afterReceiptSHA256':sha((here/'R18-independent-20261007-native-after.actual.json').read_bytes()),
     'sourceDelta':'Native page.pdf tagged:true and outline:true; existing localized HTML language preserved.',
     'dataWrites':0,'authFlows':0,'externalSends':0,'fallbackChanged':False,'frozenOriginalPDFsRewritten':False,'familyAccepted':False,
     'limitations':['Actual screen-reader speech/task and phone/browser 200% zoom remain separate required evidence.',
                    'PDFKit remains explicitly reduced fidelity; this fixes the canonical Chromium renderer only.',
                    'Source runtime proof; no Reports image build, rollout or new committed artifact was performed.']}
target=here/'R18-independent-20261007-tagged-native-proof.actual.json'
with target.open('x') as stream: stream.write(json.dumps(out,indent=2)+'\n')
print(json.dumps({'path':str(target),'sha256':sha(target.read_bytes()),'completed':True,'results':results}))
