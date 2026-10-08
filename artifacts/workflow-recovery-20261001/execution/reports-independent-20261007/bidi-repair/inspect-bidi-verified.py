"""Inspect the one actual Chromium PDF; no owner or browser actions."""
import ctypes
import hashlib
import json
import sys
from collections import Counter
from pathlib import Path

class Memory(ctypes.Structure):
    _fields_ = [('length', ctypes.c_ulong), ('load', ctypes.c_ulong),
                ('totalPhysical', ctypes.c_ulonglong), ('availablePhysical', ctypes.c_ulonglong),
                ('totalPagefile', ctypes.c_ulonglong), ('availablePagefile', ctypes.c_ulonglong),
                ('totalVirtual', ctypes.c_ulonglong), ('availableVirtual', ctypes.c_ulonglong),
                ('extendedVirtual', ctypes.c_ulonglong)]

minimum_free = float('inf')
def gate():
    global minimum_free
    memory = Memory()
    memory.length = ctypes.sizeof(memory)
    assert ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(memory))
    free = memory.availablePhysical // 1048576
    minimum_free = min(minimum_free, free)
    assert free >= 3072, f'Offline inspection memory admission refused: {free}MiB'

gate()
import pdfplumber
import pypdfium2
from pypdf import PdfReader
from pypdf.generic import ContentStream

folder = Path(__file__).resolve().parent
assert not sys.argv[1:] or sys.argv[1:] == ['--synthetic-ar-long'], 'Only authorized PDF variation is supported'
synthetic_ar_long = bool(sys.argv[1:])
prefix = 'inspection-bidi-verified' if synthetic_ar_long else 'inspection-current09'
pdf = folder / ('candidate-synthetic-ar-long-bidi-verified.pdf' if synthetic_ar_long else 'candidate-current-09.pdf')
render = json.loads((folder / ('render-receipt-synthetic-ar-long-bidi-verified.json' if synthetic_ar_long else 'render-receipt-current-09.json')).read_text())
assert render['status'] == 'rendered' and render['nativeBrowserFinallyClosed']
assert pdf.stat().st_size <= 2 * 1048576, 'Inspection payload cap exceeded'
assert hashlib.sha256(pdf.read_bytes()).hexdigest() == render['pdf']['sha256']
reader = PdfReader(pdf)
root = reader.trailer['/Root']
page_ids = {page.indirect_reference.idnum: i + 1 for i, page in enumerate(reader.pages)}
roles, leaves, headings = Counter(), [], []
seen = set()
def page_number(reference):
    return page_ids.get(reference.idnum) if hasattr(reference, 'idnum') else None

def walk(node, inherited_page=None, heading=None):
    if isinstance(node, int):
        leaves.append({'page': inherited_page, 'mcid': int(node), 'heading': heading})
        return
    if isinstance(node, list):
        for child in node:
            walk(child, inherited_page, heading)
        return
    if hasattr(node, 'idnum'):
        identity = (node.idnum, node.generation)
        if identity in seen:
            return
        seen.add(identity)
    node = node.get_object() if hasattr(node, 'get_object') else node
    if not isinstance(node, dict):
        return
    page = page_number(node.get('/Pg')) or inherited_page
    role = str(node.get('/S', ''))
    if role:
        roles[role] += 1
    if role in ['/H1', '/H2', '/H3', '/H4', '/H5', '/H6']:
        heading = len(headings)
        headings.append({'role': role, 'page': page})
    if '/MCID' in node:
        leaves.append({'page': page, 'mcid': int(node['/MCID']), 'heading': heading})
    if '/K' in node:
        walk(node['/K'], page, heading)

structure = root['/StructTreeRoot'].get_object()
walk(structure.get('/K'))
defined_mcids = {}
pages, combined = [], []
document = pypdfium2.PdfDocument(pdf)
with pdfplumber.open(pdf) as layout:
    for index, (page, geometry) in enumerate(zip(reader.pages, layout.pages)):
        gate()
        number = index + 1
        text = page.extract_text()
        combined.append(text)
        (folder / f'{prefix}-page-{number}.txt').write_text(text, encoding='utf-8')
        mcids = set()
        for operands, operator in ContentStream(page.get_contents(), reader).operations:
            if operator == b'BDC' and len(operands) > 1:
                properties = operands[1].get_object() if hasattr(operands[1], 'get_object') else operands[1]
                if isinstance(properties, dict) and '/MCID' in properties:
                    mcids.add(int(properties['/MCID']))
        defined_mcids[number] = mcids
        outside = [{'text': c['text'], 'box': [c['x0'], c['top'], c['x1'], c['bottom']]}
                   for c in geometry.chars if c['x0'] < -0.5 or c['x1'] > geometry.width + 0.5
                   or c['top'] < -0.5 or c['bottom'] > geometry.height + 0.5]
        fonts = []
        for name, reference in page['/Resources'].get('/Font', {}).items():
            font = reference.get_object()
            descendants = font.get('/DescendantFonts', [])
            physical = descendants[0].get_object() if descendants else font
            descriptor = physical.get('/FontDescriptor')
            descriptor = descriptor.get_object() if descriptor else {}
            fonts.append({'resource': name, 'baseFont': str(font.get('/BaseFont')),
                          'toUnicode': '/ToUnicode' in font,
                          'embedded': any(k in descriptor for k in ['/FontFile', '/FontFile2', '/FontFile3'])})
        image_path = folder / f'{prefix}-page-{number}.png'
        if number in (1, 3, 4, 5, 9):
            visual_page = document[index]
            bitmap = visual_page.render(scale=2.0)
            bitmap.to_pil().save(image_path)
            bitmap.close()
            visual_page.close()
        pages.append({'number': number, 'widthPt': geometry.width, 'heightPt': geometry.height,
                      'outsidePageCharacters': outside, 'replacementCharacters': text.count('\ufffd'),
                      'fonts': fonts, 'firstLines': text.splitlines()[:3], 'lastLines': text.splitlines()[-3:],
                      'image': image_path.name if image_path.exists() else None, 'imageSHA256': hashlib.sha256(image_path.read_bytes()).hexdigest() if image_path.exists() else None})
        gate()
document.close()

def count_outlines(entries):
    return sum(count_outlines(entry) if isinstance(entry, list) else 1 for entry in entries)

invalid_leaves = [leaf for leaf in leaves if leaf['mcid'] not in defined_mcids.get(leaf['page'], set())]
for i, heading in enumerate(headings):
    heading['contentPages'] = sorted({leaf['page'] for leaf in leaves if leaf['heading'] == i and leaf['page']})
text = '\n'.join(combined)
receipt = {'status': 'extracted_and_rendered_for_visual_review', 'inputPDF': render['pdf'], 'pageCount': len(pages),
           'mode': 'offline_actual_Chromium_bytes', 'databaseQueries': 0, 'chromiumLaunches': 0,
           'syntheticArLong': synthetic_ar_long, 'rasterScale': 2.0 if synthetic_ar_long else 1.5,
           'scaleQualification': '200% fixed-PDF raster magnification; not browser zoom/reflow' if synthetic_ar_long else '150% PDF raster',
           'minimumFreeMiB': minimum_free,
           'metadata': {k: str(v) for k, v in reader.metadata.items()},
           'catalog': {'lang': root.get('/Lang'), 'markInfo': str(root.get('/MarkInfo')),
                       'structureTree': '/StructTreeRoot' in root, 'outlineEntries': count_outlines(reader.outline)},
           'structure': {'roleCounts': dict(roles), 'contentLeaves': len(leaves), 'invalidContentReferences': invalid_leaves,
                         'headings': headings, 'firstContentLeaves': leaves[:20], 'lastContentLeaves': leaves[-20:]},
           'pages': pages, 'printedFacts': {'confirmedMatchAlerts': 'Confirmed Match Alerts 1' in text,
                                          'profileInventory': 'Profile Inventory 1' in text,
                                          'watchlistIncident': 'Watchlist Match 1' in text,
                                          'fullWindowEnd': '2026-10-02T00:00:16.470Z' in text,
                                          'missingWatermark': 'data through not established' in text,
                                          'evidenceWarning': 'C-003 has no usable evidence source.' in text},
           'visualReview': 'Pending affected pages 1,3,4,5,9 actual raster review', 'familiesAccepted': [], 'rasterPages': [1,3,4,5,9]}
with (folder / f'{prefix}-receipt.json').open('x', encoding='utf-8') as output:
    json.dump(receipt, output, indent=2)
print(json.dumps({k: receipt[k] for k in ['status', 'pageCount', 'minimumFreeMiB', 'catalog', 'structure', 'printedFacts']}, ensure_ascii=True))
