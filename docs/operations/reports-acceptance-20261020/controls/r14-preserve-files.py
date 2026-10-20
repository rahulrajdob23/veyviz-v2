"""Cloud Python prepares/verifies files; the proven SDK performs Storage commands."""
import hashlib,json,pathlib,shlex,sys
from datetime import datetime,timezone
out=pathlib.Path('/workspace/results');stage=sys.argv[1]
try:
    assert json.loads((out/'final-read-status.actual.json').read_text())['complete']
    rows=[json.loads(s) for s in (out/'reports-census.actual.jsonl').read_text().splitlines() if s.startswith('{')]
    r=next(x for x in rows if x.get('kind')=='r14-disposable-owned-artifact' and x.get('complete'))
    a=r['artifact'];assert r['reportRunId']=='RPT-gatedcommu-IDEM-f7107d3bcd77c8855476ab07'
    assert r['fixtureMarker']=='reports-r14-disposable-missing-20261020-01'
    uri='gs://'+a['bucket']+'/'+a['objectKey']+'#'+a['generation']
    backup='gs://veyviz-staging-release-evidence/release-evidence/reports-acceptance-20261020/r14-disposable/'+r['reportRunId']+'/original-'+a['generation']+'.pdf'
    if stage=='prepare':
        commands=['set -eu', 'trap \'echo $? > /workspace/results/operator.status\' EXIT',
          'printf operator-metadata > /workspace/results/operator.stage',
          'gcloud storage objects describe '+shlex.quote(uri)+' --project=veyviz-staging --format=json > /workspace/results/source-generation-metadata.private.json',
          'printf operator-download > /workspace/results/operator.stage',
          'gcloud storage cp '+shlex.quote(uri)+' /workspace/results/original.pdf --project=veyviz-staging',
          'printf private-backup-upload > /workspace/results/operator.stage',
          'gcloud storage cp /workspace/results/original.pdf '+shlex.quote(backup)+' --if-generation-match=0 --project=veyviz-staging',
          'gcloud storage objects describe '+shlex.quote(backup)+' --format=json --project=veyviz-staging > /workspace/results/backup-metadata.private.json',
          'gcloud storage objects describe '+shlex.quote(backup)+' --format="value(generation)" --project=veyviz-staging > /workspace/results/backup-generation.txt',
          'printf private-backup-verification > /workspace/results/operator.stage',
          'backup_generation=$(cat /workspace/results/backup-generation.txt)',
          'gcloud storage cp '+shlex.quote(backup)+'"#$backup_generation" /workspace/results/backup-readback.pdf --project=veyviz-staging']
        (out/'preserve-storage.sh').write_text('\n'.join(commands)+'\n')
        result={'complete':True,'stage':stage,'objectDeleted':False}
    else:
        assert stage=='verify' and (out/'operator.status').read_text().strip()=='0'
        m=json.loads((out/'source-generation-metadata.private.json').read_text())
        assert str(m.get('generation'))==a['generation']
        assert not m.get('temporaryHold',m.get('temporary_hold')) and not m.get('eventBasedHold',m.get('event_based_hold'))
        retention=m.get('retentionExpirationTime',m.get('retention_expiration_time'))
        assert not retention or datetime.fromisoformat(retention.replace('Z','+00:00'))<=datetime.now(timezone.utc)
        for name in ['original.pdf','backup-readback.pdf']:
            b=(out/name).read_bytes()
            assert len(b)==a['sizeBytes'] and hashlib.sha256(b).hexdigest()==a['sha256'] and b.startswith(b'%PDF-')
        bm=json.loads((out/'backup-metadata.private.json').read_text())
        result={**r,'phase':'preserved-before-removal','complete':True,'backup':backup,'backupGeneration':str(bm['generation']),'independentBackupHashVerified':True,'originalHashVerified':True,'stage':stage}
except Exception as e:
    result={'complete':False,'stage':stage,'errorClass':type(e).__name__,'objectDeleted':False}
(out/('preservation.actual.json' if stage=='verify' else 'preservation-prepare.actual.json')).write_text(json.dumps(result));print(json.dumps(result))
if not result['complete']:raise SystemExit(1)
