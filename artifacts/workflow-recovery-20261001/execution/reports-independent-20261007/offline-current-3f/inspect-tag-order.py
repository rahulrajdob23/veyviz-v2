"""Supplement actual PDF inspection with tagged content and bookmark ordering."""
import ctypes
import hashlib
import json
import time
from pathlib import Path

class Memory(ctypes.Structure):
    _fields_ = [('length', ctypes.c_ulong), ('load', ctypes.c_ulong)] + [
        (name, ctypes.c_ulonglong) for name in ['total', 'free', 'pagefile', 'freePagefile', 'virtual', 'freeVirtual', 'extended']]

folder = Path(__file__).resolve().parent
started = time.monotonic()
receipt = {'status': 'not_started', 'limits': {'freeFloorMiB': 3072, 'rssMiB': 128, 'payloadMiB': 2,
            'nodes': 20000, 'depth': 128, 'operators': 200000, 'seconds': 30}, 'familiesAccepted': []}
class ProcessMemory(ctypes.Structure):
    _fields_ = [('cb', ctypes.c_ulong), ('faults', ctypes.c_ulong)] + [(name, ctypes.c_size_t) for name in
        ['peakWorking', 'working', 'peakPaged', 'paged', 'peakNonPaged', 'nonPaged', 'pagefile', 'peakPagefile']]

ctypes.windll.kernel32.GetCurrentProcess.restype = ctypes.c_void_p
ctypes.windll.psapi.GetProcessMemoryInfo.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_ulong]
def gate():
    memory = Memory()
    memory.length = ctypes.sizeof(memory)
    api_ok = bool(ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(memory)))
    if not api_ok:
        raise RuntimeError('GlobalMemoryStatusEx failed')
    process = ProcessMemory()
    process.cb = ctypes.sizeof(process)
    if not ctypes.windll.psapi.GetProcessMemoryInfo(ctypes.windll.kernel32.GetCurrentProcess(), ctypes.byref(process), process.cb):
        raise RuntimeError('GetProcessMemoryInfo failed')
    free, rss = memory.free // 1048576, process.working / 1048576
    receipt['minimumFreeMiB'] = min(receipt.get('minimumFreeMiB', free), free)
    receipt['maxRssMiB'] = max(receipt.get('maxRssMiB', rss), rss)
    if free < 3072 or rss > 128:
        raise RuntimeError(f'memory_gate: free={free}MiB rss={rss:.2f}MiB')
    if time.monotonic() - started > 30:
        raise RuntimeError('parser_time_cap')

try:
    gate()
    pdf = folder / 'candidate-current-09.pdf'
    if pdf.stat().st_size > 2 * 1048576:
        raise RuntimeError('parser_payload_cap')
    assert hashlib.sha256(pdf.read_bytes()).hexdigest() == '929d455e2adc5c3e21ea15c390112f376ca6559c44d30bbd68cfa608858adba1'
    from pypdf import PdfReader
    from pypdf.generic import ContentStream
    gate()
    reader = PdfReader(pdf)
    page_ids = {page.indirect_reference.idnum: i + 1 for i, page in enumerate(reader.pages)}
    leaves, seen = [], set()
    receipt['nodesVisited'] = 0
    def walk(node, page=None, depth=0):
        receipt['nodesVisited'] += 1
        if depth > 128 or receipt['nodesVisited'] > 20000:
            raise RuntimeError('parser_structure_cap')
        if receipt['nodesVisited'] % 256 == 0:
            gate()
        if isinstance(node, int):
            leaves.append((page, int(node)))
            return
        if isinstance(node, list):
            for child in node:
                walk(child, page, depth + 1)
            return
        if hasattr(node, 'idnum'):
            identity = (node.idnum, node.generation)
            if identity in seen:
                return
            seen.add(identity)
        node = node.get_object() if hasattr(node, 'get_object') else node
        if isinstance(node, dict):
            reference = node.get('/Pg')
            page = page_ids.get(reference.idnum, page) if hasattr(reference, 'idnum') else page
            if '/MCID' in node:
                leaves.append((page, int(node['/MCID'])))
            if '/K' in node:
                walk(node['/K'], page, depth + 1)

    walk(reader.trailer['/Root']['/StructTreeRoot'].get_object()['/K'])
    text_content = {}
    receipt['operatorsVisited'] = 0
    for number, page in enumerate(reader.pages, 1):
        gate()
        stack = []
        for position, (operands, operator) in enumerate(ContentStream(page.get_contents(), reader).operations):
            receipt['operatorsVisited'] += 1
            if receipt['operatorsVisited'] > 200000:
                raise RuntimeError('parser_operator_cap')
            if receipt['operatorsVisited'] % 1024 == 0:
                gate()
            if operator in [b'BDC', b'BMC']:
                properties = operands[1].get_object() if operator == b'BDC' and len(operands) > 1 else None
                stack.append(int(properties['/MCID']) if isinstance(properties, dict) and '/MCID' in properties else None)
            elif operator == b'EMC':
                if stack:
                    stack.pop()
            elif operator in [b'Tj', b'TJ', b"'", b'"']:
                values = operands[0] if operands and isinstance(operands[0], list) else operands
                mcid = next((value for value in reversed(stack) if value is not None), None)
                if mcid is not None and any(isinstance(value, (str, bytes)) and value for value in values):
                    text_content.setdefault((number, mcid), position)
    logical = [(page, mcid, text_content[(page, mcid)]) for page, mcid in leaves if (page, mcid) in text_content]
    backtracks = [{'before': before, 'after': after} for before, after in zip(logical, logical[1:])
                  if after[0] < before[0] or (after[0] == before[0] and after[2] < before[2])]
    outlines = []
    def bookmarks(entries, depth=0):
        if depth > 128 or len(outlines) > 20000:
            raise RuntimeError('parser_outline_cap')
        for entry in entries:
            if isinstance(entry, list):
                bookmarks(entry, depth + 1)
            else:
                outlines.append({'title': entry.title, 'page': reader.get_destination_page_number(entry) + 1})

    bookmarks(reader.outline)
    inspection = json.loads((folder / 'inspection-current09-receipt.json').read_text())
    heading_pages = [heading['contentPages'] for heading in inspection['structure']['headings']]
    assert len(heading_pages) == len(outlines)
    gate()
    receipt.update({'status': 'actual_tag_order_inspected', 'textContentLeaves': len(logical),
        'nonTextContentLeaves': len(leaves) - len(logical), 'tagOrderPaintOrderBacktracks': backtracks,
        'bookmarks': outlines, 'bookmarkPagesMatchOrderedHeadingContent': all(bookmark['page'] in pages for bookmark, pages in zip(outlines, heading_pages)),
        'qualification': 'Actual text-bearing logical references/bookmarks inspected; paint-order differences are diagnostic, not screen-reader task completion'})
except Exception as error:
    receipt['status'] = 'stopped'
    receipt['failure'] = str(error)
    receipt['automaticRetry'] = False
    import sys
    sys.exitcode = 1
    failure = True
with (folder / 'inspection-current09-tag-order.json').open('x', encoding='utf-8') as output:
    json.dump(receipt, output, indent=2)
print(json.dumps(receipt, ensure_ascii=True))
if receipt['status'] == 'stopped':
    raise SystemExit(1)
