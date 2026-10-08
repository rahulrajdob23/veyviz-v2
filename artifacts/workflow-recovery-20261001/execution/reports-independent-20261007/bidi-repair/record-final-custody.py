from pathlib import Path
import hashlib,json
here=Path(__file__).resolve().parent
receipt=json.loads((here/'bidi-repair-custody-handoff.json').read_text())
receipt['supersedesTaskDocumentHashesIn']='bidi-repair-custody-handoff.json'
receipt['files']={str(p.relative_to(here)):{'bytes':p.stat().st_size,'sha256':hashlib.sha256(p.read_bytes()).hexdigest()} for p in here.rglob('*') if p.is_file()}
target=here/'bidi-repair-custody-final.json'
with target.open('x',encoding='utf-8') as out:json.dump(receipt,out,indent=2)
print(json.dumps({'status':receipt['status'],'files':len(receipt['files']),'manifestSHA256':hashlib.sha256(target.read_bytes()).hexdigest(),'lease':receipt['cleanup']['localHeavyLease']}))
