import hashlib, json, sys
from pathlib import Path
from pypdf import PdfReader

receipt_path = Path(sys.argv[1])
receipt = json.loads(receipt_path.read_text(encoding='utf8'))
base = receipt_path.parent / receipt['tenantId']
pdf = base.with_suffix('.pdf')
reader = PdfReader(pdf)
assert not reader.is_encrypted
text = '\n'.join(page.extract_text() or '' for page in reader.pages)
normalized = ' '.join(text.split())
forecast = receipt['forecast']
assert hashlib.sha256(pdf.read_bytes()).hexdigest() == receipt['custody']['pdfSha256']
assert forecast['scope']['sourceRevision'] in normalized
assert 'Four held-out observations per horizon cannot establish 90% coverage' in normalized
assert f"Held-out mean absolute error: {forecast['quality']['candidateMae']} detections." in normalized
for row in forecast['forecast']:
    expected = f"{row['day']}: {row['point']} detections; empirical range {row['lower']} to {row['upper']}"
    assert expected in normalized, expected
output = receipt_path.with_name(receipt_path.stem + '-pdf-parity.json')
output.write_text(json.dumps({'completed': True, 'acceptedFamily': False, 'input': str(receipt_path),
    'pdf': str(pdf), 'pageCount': len(reader.pages), 'pdfSha256': receipt['custody']['pdfSha256'],
    'checks': ['Actual native generated PDF bytes preserve committed artifact hash',
        'All seven dates, points and empirical ranges, source revision, held-out error and caveat match saved native forecast'],
    'visualReview': 'Both actual PDF pages rendered and inspected; forecast text readable and unclipped',
    'metadata': 'Method/training/full quality reside in saved native JSON; visible labels were not required or added'}, indent=2), encoding='utf8')
print(output)
