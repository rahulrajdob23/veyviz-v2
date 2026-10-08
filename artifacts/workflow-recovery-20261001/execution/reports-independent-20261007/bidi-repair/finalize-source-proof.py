"""Keep auto direction's leading source text outside bdi, which auto skips."""
from pathlib import Path
import hashlib,json,difflib
here=Path(__file__).resolve().parent
base=here.parent/'offline-current-3f'
name='services/reports/src/services/report-enterprise-html.renderer.ts'
target=here/'native'/name
(here/'not-admitted-source-pins.json').write_bytes((here/'source-pins.json').read_bytes())
(here/'not-admitted-enterprise-renderer.ts').write_bytes(target.read_bytes())
text=target.read_text(encoding='utf-8')
old='<p dir="auto"><bdi dir="auto">${escapeHtml(source.reason)}</bdi>'
assert text.count(old)==1
text=text.replace(old,'<p dir="auto">${escapeHtml(source.reason)}')
for field in ['evaluatedFrom','evaluatedThrough','dataThrough']:
    text=text.replace(f'source.{field} ? ltr(source.{field})',f'source.{field} != null ? ltr(source.{field})')
target.write_text(text,encoding='utf-8',newline='\n')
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
check=check.replace("assert(after.includes('<p dir=\"auto\"><bdi dir=\"auto\">'),'Wrapped owner sentences need one natural paragraph direction');", "for(const source of Object.values(data.siteFacts.sources)){\n    assert(after.includes(`<p dir=\"auto\">${escapeHtmlForCheck(source.reason)} `),'Leading owner text must remain outside bdi for natural paragraph direction');\n  }")
check=check.replace("const stripDirections=", "const escapeHtmlForCheck=require(path.join(here,'native/services/reports/src/utils/html.ts')).escapeHtml;\nconst stripDirections=")
check=check.replace('check-bidi-receipt-paragraph-refined.json','check-bidi-receipt-final-source.json')
(here/'check-bidi.cjs').write_text(check,encoding='utf-8',newline='\n')
print(json.dumps({'status':'final_source_prepared_no_browser_retry','enterpriseSHA256':digest,'patchSHA256':hashlib.sha256((here/'renderer-bidi.patch').read_bytes()).hexdigest()}))
