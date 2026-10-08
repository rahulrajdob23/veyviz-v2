"""Exact custody and actual reviewed-PDF cleanup handoff; no render actions."""
from pathlib import Path
import hashlib,json,unicodedata
here=Path(__file__).resolve().parent
base=here.parent/'offline-current-3f'
sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
assert sha(base/'candidate-synthetic-ar-long-current-09.pdf')=='e01590f758ffc3dce978ed9f1f16171707db8cbb552e3ad6b990e80a5afad0bd'
assert sha(here.parent/'pdf-readonly/frozen-snapshot.json')=='a05e734b10c0a76d74c99f3512217a03dd15c7ff410587bb81bc4f4bd6f5eedf'
assert sha(here.parent/'summary-readonly/retained-row-summary.txt')=='14342f91fe5168b64698ef0103acfb753048e88e9afb7a9485c2d6073672c55f'
assert sha(here/'candidate-synthetic-ar-long-bidi-fixed.pdf')=='846322ee396f79d8e8ed251430565839101134015bc3f9f5bc499b29346611a7'
assert sha(here/'candidate-synthetic-ar-long-bidi-verified.pdf')=='1f3b5617fe2bfbe4239e272ca355721eb34bead6c7fdebc3e32c086b874f01b9'
inspection=json.loads((here/'inspection-bidi-verified-receipt.json').read_text())
assert inspection['pageCount']==10 and inspection['catalog']['outlineEntries']==40
assert not inspection['structure']['invalidContentReferences']
assert all(not p['outsidePageCharacters'] and p['replacementCharacters']==0 for p in inspection['pages'])
assert all(font['embedded'] and font['toUnicode'] for p in inspection['pages'] for font in p['fonts'])
pages={n:unicodedata.normalize('NFKC',(here/f'inspection-bidi-verified-page-{n}.txt').read_text(encoding='utf-8')) for n in (3,4,5)}
assert 'عدد الملفات الحالي١' in pages[3] and 'مطابقات مؤكدة١' in pages[4]
for n in (3,4):
    assert '2026-10-05T03:41:26.185Z' in pages[n]
    assert '05T03:41:26.185Z-10-2026' not in pages[n]
assert '[2026-10-02T00:00:00.000Z, 2026-10-02T00:00:16.470Z)' in pages[3]
assert 'Owner read failed or returned invalid scope or facts. Forensics searches' in pages[3]
assert 'mutation history. Upserts combine creates and updates. Retained tenant-wide' in pages[4]
assert 'Object metadata checks do not prove decoded playback. Playback requires' in pages[4]
assert 'retained snapshot does not establish historical uptime or current connectivity. Retained camera status snapshot captured' in pages[5]
failed=json.loads((here/'render-receipt-synthetic-ar-long-bidi-final.json').read_text())
assert failed['status']=='not_admitted' and not failed['chromiumLaunched'] and failed['freeMiB']==2538
assert not (here/'candidate-synthetic-ar-long-bidi-final.pdf').exists()
render=json.loads((here/'render-receipt-synthetic-ar-long-bidi-verified.json').read_text())
assert render['status']=='rendered' and render['nativeBrowserFinallyClosed']
assert render['repair']==json.loads((here/'source-pins.json').read_text())['repair']
assert render['minimumFreeMiB']>=3072
files={str(p.relative_to(here)): {'bytes':p.stat().st_size,'sha256':sha(p)} for p in here.rglob('*') if p.is_file()}
receipt={'status':'final_patch_check_and_actual_pdf_verified','repair':render['repair'],'reviewPatchSHA256':sha(here/'renderer-bidi.patch'),
  'verifiedPdf':render['pdf'],'sourceDatesAndWindowCorrect':True,'wrappedSourceParagraphOrderCorrect':True,
  'actualViewedRasterPages':[1,3,4,5,9],'rasterScale':2.0,'zoomQualification':'Fixed PDF magnification, not browser reflow',
  'counts':{'profileInventory':1,'confirmedMatchAlerts':1},'countsAndFactsUnchanged':True,
  'pageCount':10,'bookmarks':40,'validContentReferences':inspection['structure']['contentLeaves'],
  'renderMemory':{'admissionFreeMiB':3688,'minimumFreeMiB':3398,'finalFreeMiB':3759,'maxNodeRssMiB':124,'maxNodeHeapMiB':53},
  'inspectionMemory':{'initialRefusalFreeMiB':3009,'freshReadAdmissionFreeMiB':3834,'completedMinimumFreeMiB':3691,'requiredFreeMiB':3072},
  'refusedRender':{'freeMiB':2538,'requiredFreeMiB':3072,'chromiumLaunched':False,'automaticRetry':False},
  'authorization':'ROOT then direct human authorization of one additional Arabic PDF; prior refused attempt launched no browser',
  'cleanup':{'exactPinnedChromiumInventoriesBeforeAndAfter':[],'completedNativeBrowserFinallyClosed':True,'processesKilled':[],
  'rootRuntimeAndObserverUntouched':True,'localHeavyLease':'released_on_handoff'},'originalEvidencePreserved':True,
  'residualQualifications':['Unchanged English coverage-banner punctuation still inherits RTL; not part of the repaired source paragraph/date path.',
  'Evidence columns remain cramped in the existing print layout.','No screen-reader, phone/reflow, release-font or new saved Arabic owner acceptance.'],
  'familiesAccepted':[],'sourceWritesOutsideReportsLane':0,'databaseQueries':0,'deployments':0,'files':files}
with (here/'bidi-repair-custody-handoff.json').open('x',encoding='utf-8') as out:json.dump(receipt,out,indent=2)
print(json.dumps({k:v for k,v in receipt.items() if k!='files'}))
