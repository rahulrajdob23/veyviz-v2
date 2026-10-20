"""Cloud guard for one explicitly disposable report generation; no product-row writes."""
import json,pathlib
from datetime import datetime,timezone
p=pathlib.Path('/workspace/results')
rows=[json.loads(s) for s in (p/'reports-census.actual.jsonl').read_text().splitlines() if s.startswith('{')]
r=next(x for x in rows if x.get('kind')=='r14-disposable-owned-artifact' and x.get('complete'))
b=json.loads((p/'prior-preservation.actual.json').read_text())
m=json.loads((p/'before-delete-metadata.private.json').read_text())
assert b['complete'] and b['originalHashVerified'] and b['independentBackupHashVerified']
assert r['artifact']==b['artifact'] and r['runHash']==b['runHash']=='d1fe7b40ca7d84a3892e4f7302853d731334803731acc43c15009fcfdbf73d3a'
assert r['deliveryReferences']==0 and r['fixtureMarker']=='reports-r14-disposable-missing-20261020-01'
assert r['reportRunId']=='RPT-gatedcommu-IDEM-f7107d3bcd77c8855476ab07'
assert r['artifact']['generation']=='1792488886670396' and str(m['generation'])=='1792488886670396'
assert r['artifact']['sha256']=='a6d31669fcc16ceb7f71943fa210c0c889daa9f2d718c74ebd4d6eb4ff9a5b8e'
assert not m.get('temporaryHold',m.get('temporary_hold')) and not m.get('eventBasedHold',m.get('event_based_hold'))
retention=m.get('retentionExpirationTime',m.get('retention_expiration_time'))
assert not retention or datetime.fromisoformat(retention.replace('Z','+00:00'))<=datetime.now(timezone.utc)
(p/'allow-exact-fixture-removal').write_text(r['artifact']['generation'])
(p/'deletion-guard.actual.json').write_text(json.dumps({'complete':True,'runHash':r['runHash'],'artifact':r['artifact'],'deliveryReferences':0,'existingReportsExcluded':True,'objectDeleted':False}))
print('Exact new disposable generation and verified backup admitted; zero delivery references')
