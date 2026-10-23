"""Cloud control only. Retain all bounded outcomes before the final Cloud gate."""
import base64,hashlib,json,pathlib,subprocess,time
out=pathlib.Path('/workspace/results');out.mkdir(exist_ok=True)
seq=0
def run(args,source=None,binary=False,timeout=180):
    global seq
    seq+=1
    (out/f'{seq}.command.private.json').write_text(json.dumps(args))
    try:result=subprocess.run(args,input=source,capture_output=True,text=not binary,timeout=timeout)
    except subprocess.TimeoutExpired as error:
        for suffix,value in [('stdout',error.stdout),('stderr',error.stderr)]:
            (out/f'{seq}.{suffix}.private.bin').write_bytes(value if isinstance(value,bytes) else (value or '').encode())
        raise
    (out/f'{seq}.stdout.private.bin').write_bytes(result.stdout if binary else result.stdout.encode())
    (out/f'{seq}.stderr.private.bin').write_bytes(result.stderr if binary else result.stderr.encode())
    return result
def select(service,pins,admission=False):
    projection=r'{range .items[*]}{.metadata.name}{"|"}{.metadata.uid}{"|"}{.metadata.deletionTimestamp}{"|"}{.status.phase}{"|"}{range .metadata.ownerReferences[*]}{.kind}{","}{.name}{","}{.uid}{","}{.controller}{";"}{end}{"|"}{range .status.containerStatuses[*]}{.name}{","}{.ready}{","}{.image}{","}{.imageID}{";"}{end}{"\n"}{end}'
    # Existing successful scope capsule selects exact container names from all pods.
    # Metadata-only projection avoids relying on a Helm label alias or capturing env/secrets.
    result=run(['kubectl','-n','veyviz-staging','get','pods','-o=jsonpath='+projection]);assert result.returncode==0,'POD_READ_FAILED'
    candidates=[]
    for line in result.stdout.splitlines():
        fields=line.split('|')
        if len(fields)!=6 or fields[2] or fields[3]!='Running':continue
        for item in fields[5].split(';'):
            bits=item.split(',')
            if len(bits)==4 and bits[0]==service and bits[1]=='true':
                owners=[o.split(',') for o in fields[4].split(';') if o and o.split(',')[-1]=='true']
                assert len(owners)==1 and len(owners[0])==4 and owners[0][0]=='ReplicaSet','EXACT_CONTAINER_WRONG_CONTROLLER_KIND'
                owner=owners[0];assert owner[1].startswith(service+'-') and fields[0].startswith(owner[1]+'-'),'EXACT_CONTAINER_WRONG_WORKLOAD_PREFIX'
                candidates.append({'pod':fields[0],'uid':fields[1],'container':bits[0],'image':bits[2],'imageID':bits[3],'replicaSet':owner[1],'replicaSetUid':owner[2]})
    assert candidates,'NO_READY_OWNED_CONTAINER'
    assert len({(c['replicaSet'],c['replicaSetUid']) for c in candidates})==1,'MIXED_READY_REPLICASET_OWNERSHIP'
    assert len({(c['image'],c['imageID']) for c in candidates})==1,'MIXED_READY_IMAGES'
    assert service in pins,'INDEPENDENT_QUALIFIED_RUNTIME_PIN_REQUIRED'
    assert all(c['imageID']==pins[service] for c in candidates),'CURRENT_RUNTIME_IMAGE_PIN_CHANGED'
    selected=sorted(candidates,key=lambda c:(c['pod'],c['uid']))[0]
    ownership_projection=r'{.metadata.name}{"|"}{.metadata.uid}{"|"}{.metadata.deletionTimestamp}{"|"}{range .metadata.ownerReferences[*]}{.kind}{","}{.name}{","}{.uid}{","}{.controller}{";"}{end}'
    rs=run(['kubectl','-n','veyviz-staging','get','replicaset',selected['replicaSet'],'-o=jsonpath='+ownership_projection]);assert rs.returncode==0,'REPLICASET_OWNER_READ_FAILED'
    parts=rs.stdout.split('|');assert len(parts)==4 and parts[0]==selected['replicaSet'] and parts[1]==selected['replicaSetUid'] and not parts[2],'REPLICASET_METADATA_CHANGED'
    owners=[o.split(',') for o in parts[3].split(';') if o and o.split(',')[-1]=='true'];assert len(owners)==1 and len(owners[0])==4 and owners[0][:2]==['Deployment',service],'REPLICASET_WRONG_DEPLOYMENT_OWNER'
    deployment=run(['kubectl','-n','veyviz-staging','get','deployment',service,'-o=jsonpath='+ownership_projection]);assert deployment.returncode==0,'DEPLOYMENT_OWNER_READ_FAILED'
    parent=deployment.stdout.split('|');assert len(parent)==4 and parent[0]==service and parent[1]==owners[0][2] and not parent[2],'DEPLOYMENT_UID_OR_LIVENESS_CHANGED'
    receipt={**selected,'candidateCount':len(candidates),'candidates':sorted(candidates,key=lambda c:(c['pod'],c['uid'])),'selection':'lexical_pod_then_uid_same_replicaset_same_pinned_image','deployment':service,'deploymentUid':parent[1]}
    (out/(service+'.runtime.actual.json')).write_text(json.dumps(receipt));return selected
def node(selected,file,inputs):
    source='const INPUT='+json.dumps(inputs,separators=(',',':'))+';\n'+pathlib.Path(file).read_text()
    result=run(['kubectl','-n','veyviz-staging','exec','-i',selected['pod'],'-c',selected['container'],'--','node','-'],source)
    (out/(file+'.actual.jsonl')).write_text(result.stdout)
    assert result.returncode==0,'OWNER_PHASE_FAILED_STOP_NO_RETRY'
def media(config,which,recordings):
    spec=config[which];assert spec['gsUri'].startswith('gs://veyviz-staging-'),'APPROVED_STAGING_MEDIA_LOCATOR_REQUIRED'
    assert len(spec['sha256'])==64 and isinstance(spec['bytes'],int) and 0<spec['bytes']<20*1024*1024,'FINITE_MEDIA_PIN_REQUIRED'
    path=pathlib.Path('/workspace/'+which+'.mp4')
    result=run(['gcloud','storage','cp',spec['gsUri'],str(path),'--project=veyviz-staging']);assert result.returncode==0,'APPROVED_MEDIA_DOWNLOAD_FAILED'
    raw=path.read_bytes();assert len(raw)==spec['bytes'] and hashlib.sha256(raw).hexdigest()==spec['sha256'],'APPROVED_MEDIA_PIN_CHANGED'
    result=run(['kubectl','-n','veyviz-staging','exec','-i',recordings['pod'],'-c',recordings['container'],'--','ffprobe','-v','error','-count_frames','-show_entries','stream=codec_type,width,height,duration,nb_read_frames:format=duration','-of','json','-i','pipe:0'],raw,True)
    assert result.returncode==0,'ACTUAL_MEDIA_DECODE_PROBE_FAILED'
    probe=json.loads(result.stdout);video=[s for s in probe['streams'] if s['codec_type']=='video'];expected=40 if which=='media40' else 20
    assert len(video)==1 and video[0]['width']>0 and video[0]['height']>0 and int(video[0]['nb_read_frames'])>0,'ACTUAL_DECODED_VIDEO_REQUIRED'
    duration=float(probe.get('format',{}).get('duration') or video[0].get('duration',0));assert abs(duration-expected)<0.15,'MEDIA_DURATION_DOES_NOT_MATCH_O2_INTERVAL'
    (out/(which+'.decode.actual.json')).write_text(json.dumps({'sha256':spec['sha256'],'bytes':len(raw),'decodedVideo':video,'duration':duration,'expectedSeconds':expected}))
    config[which+'Base64']=base64.b64encode(raw).decode()
try:
    config=json.loads(pathlib.Path('source-remaining.REQUIRED.json').read_text());assert config['phase'] in ['admit','initial','aged','gapfill','readback'],'FINITE_PHASE_REQUIRED'
    if config.get('deriveAdmissionCutFromCloudClock'):
        assert config['phase']=='admit','CLOCK_DERIVATION_ADMISSION_ONLY'
        now=int(time.time()*1000);config['base']=now-600000;config['window']={'from':now-604800000,'to':now};config['expiresAt']=time.strftime('%Y-%m-%dT%H:%M:%SZ',time.gmtime(time.time()+1800))
    (out/'actual-fixed-input.private.json').write_text(json.dumps(config))
    assert run(['gcloud','container','clusters','get-credentials','veyviz-staging-gke-asia-south1','--zone=asia-south1-b','--project=veyviz-staging']).returncode==0,'EXISTING_CLUSTER_CONTROL_FAILED'
    admissionOnly=config['phase']=='admit'
    gateway=select('api-gateway-core',config['expectedImages'],admissionOnly);alerts=select('alerts-service',config['expectedImages'],admissionOnly)
    if admissionOnly:
        select('reports-service',config['expectedImages'],True)
        analytics=select('analytics-service',config['expectedImages'],True)
        result=run(['kubectl','-n','veyviz-staging','exec',analytics['pod'],'-c',analytics['container'],'--','node','-e',"console.log(JSON.stringify(Object.fromEntries(['CAMERA_ONLINE_THRESHOLD_MS','CAMERA_STALE_MS','CAMERA_STALE_TIMEOUT_MS'].map(k=>[k,process.env[k]??null]))))"])
        assert result.returncode==0,'ACTUAL_HEALTH_THRESHOLD_READ_FAILED'
        (out/'actual-health-threshold-env.actual.json').write_text(result.stdout)
    # Independent R08 evidence precedes every business writer.
    node(alerts,'alerts-zero.cjs',config)
    admission={**config,'phase':'admit'};node(gateway,'gateway.cjs',admission)
    if config['phase']!='admit':
        if config['phase'] in ['initial','gapfill']:
            assert config.get('acknowledgeOrdinaryFixtureWrites') is True,'ROOT_WRITE_ACK_REQUIRED'
            recordings=select('recordings-service',config['expectedImages'])
            for which in ['media40','media20']:media(config,which,recordings)
        node(gateway,'gateway.cjs',config)
    status={'complete':True,'phase':config['phase'],'submittedReports':0,'directDbWrites':0}
except Exception as error:
    status={'complete':False,'exceptionClass':type(error).__name__,'failureCode':str(error) if str(error).replace('_','').isalnum() else 'CONTROL_OR_OWNER_FAILED','retryAllowed':False}
(out/'final-status.actual.json').write_text(json.dumps(status));print(json.dumps(status))
# Always succeed here so retention precedes the explicit final gate.
