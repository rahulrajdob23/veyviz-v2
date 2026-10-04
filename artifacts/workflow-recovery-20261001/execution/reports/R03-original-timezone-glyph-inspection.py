import sys,json,pathlib,hashlib
import pdfplumber
p=pathlib.Path(sys.argv[1]);assert hashlib.sha256(p.read_bytes()).hexdigest()=='e5257753493274d22e600b4914903d1592d4b3c484ecfb6b92da08c1adc9eac8'
with pdfplumber.open(str(p)) as d:
 page=d.pages[0];text=page.extract_text(x_tolerance=3) or '';line=next(x for x in text.splitlines() if 'Reporting Window' in x);chars=[c for c in page.chars if 168<c['top']<230];print(json.dumps({'extractor':'pdfplumber','reportingLine':line,'containsExactTimezone':'America/New_York' in line,'chars':[{k:c[k] for k in ['text','x0','x1','top']} for c in chars]},ensure_ascii=False))
