import sys,json,hashlib,pathlib
from pypdf import PdfReader
r=PdfReader(sys.argv[1]);assert not r.is_encrypted
texts=[p.extract_text() or '' for p in r.pages]
combined='\n\n'.join(texts)
pathlib.Path(sys.argv[2]).write_text(combined,encoding='utf-8')
result={'pages':len(r.pages),'characters':len(combined),'textSha256':hashlib.sha256(combined.encode()).hexdigest(),'extractor':'pypdf','version':__import__('pypdf').__version__,'pdfSha256':hashlib.sha256(pathlib.Path(sys.argv[1]).read_bytes()).hexdigest()}
assert result['pdfSha256']=='18056ba0f44d36fe618f5f14209a8895e51e31b31389e86520c17eeaf98b4c36'
pathlib.Path(sys.argv[3]).write_text(json.dumps(result,indent=2),encoding='utf-8')
print(json.dumps(result))
