"""Keep first retest custody; fix the observed wrapped-sentence ordering."""
from pathlib import Path
import hashlib,json,difflib
here=Path(__file__).resolve().parent
base=here.parent/'offline-current-3f'
name='services/reports/src/services/report-enterprise-html.renderer.ts'
target=here/'native'/name
previous=target.read_bytes()
(here/'first-retest-enterprise-renderer.ts').write_bytes(previous)
(here/'first-retest-source-pins.json').write_bytes((here/'source-pins.json').read_bytes())
(here/'first-retest-renderer-bidi.patch').write_bytes((here/'renderer-bidi.patch').read_bytes())
text=previous.decode('utf-8')
old='<p><bdi dir="auto">${escapeHtml(source.reason)}</bdi>'
assert text.count(old)==1
target.write_text(text.replace(old,'<p dir="auto"><bdi dir="auto">${escapeHtml(source.reason)}</bdi>'),encoding='utf-8',newline='\n')
pins=json.loads((here/'source-pins.json').read_text())
digest=hashlib.sha256(target.read_bytes()).hexdigest()
pins['sources'][name]=digest
for change in pins['repair']['changes']:
    if change['path']==name:change['patchedSHA256']=digest
(here/'source-pins.json').write_text(json.dumps(pins,indent=2)+'\n')
with (here/'renderer-bidi.patch').open('w',encoding='utf-8',newline='\n') as output:
    for change in pins['repair']['changes']:
        name=change['path']
        output.writelines(difflib.unified_diff((base/'native'/name).read_text(encoding='utf-8').splitlines(True),(here/'native'/name).read_text(encoding='utf-8').splitlines(True),fromfile='a/'+name,tofile='b/'+name))
check=(here/'check-bidi.cjs').read_text()
check=check.replace("assert(after.includes('<td dir=\"auto\">')", "assert(after.includes('<p dir=\"auto\"><bdi dir=\"auto\">'),'Wrapped owner sentences need one natural paragraph direction');\n  assert(after.includes('<td dir=\"auto\">')")
check=check.replace('check-bidi-receipt-final.json','check-bidi-receipt-paragraph-refined.json')
(here/'check-bidi.cjs').write_text(check,encoding='utf-8',newline='\n')
print(json.dumps({'status':'wrapped_sentence_paragraph_direction_refined','enterpriseSHA256':digest,'patchSHA256':hashlib.sha256((here/'renderer-bidi.patch').read_bytes()).hexdigest()}))
