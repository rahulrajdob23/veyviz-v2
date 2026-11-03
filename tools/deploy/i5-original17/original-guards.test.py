"""Cloud-only exact carrier wrapper fixtures; never invokes staging commands."""
import base64,datetime,json,os,pathlib,re,subprocess,unittest,uuid

ROOT=pathlib.Path('/workspace')
class Step8EffectWrapperTests(unittest.TestCase):
    def setUp(self):
        request_path=pathlib.Path(os.environ['I5_ASSEMBLED_REQUEST'])
        self.request=json.loads(request_path.read_bytes());self.step=self.request['steps'][8]
        self.assertEqual(self.step['id'],'original-Helm-backup-only-effect-and-capture')
        self.build=str(uuid.uuid4());self.proof=pathlib.Path('/run/veyviz-private/capture-proof-'+self.build);self.base=pathlib.Path('/run/veyviz-private/capture-'+self.build);self.proof.mkdir(parents=True,exist_ok=False);self.base.mkdir(parents=True,exist_ok=False)
        self.public=ROOT/'u1-proof-public';self.public.mkdir(exist_ok=True);(ROOT/'u1-private').mkdir(exist_ok=True);self.tools=ROOT/'u1-capture-tools/linux-amd64';self.tools.mkdir(parents=True,exist_ok=True)
        self.calls=ROOT/'results/original-step8-fixture.calls';self.calls.parent.mkdir(exist_ok=True);self.calls.write_text('')
        for name,body in {
          'helm': '#!/bin/sh\nprintf \"helm %s\\n\" \"$*\" >> /workspace/results/original-step8-fixture.calls\ncase \"$1\" in upgrade|history) exit 0;; get) case \"$2\" in values|manifest|hooks) exit 0;; esac;; esac\nexit 91\n',
          'kubectl': '#!/bin/sh\nprintf \"kubectl %s\\n\" \"$*\" >> /workspace/results/original-step8-fixture.calls\nif [ \"$4\" = get ] && [ \"$5\" = job ]; then [ \"${FIXTURE_COLLISION:-0}\" != 1 ] || echo job/existing; exit 0; fi\nif [ \"$1\" = get ]; then exit 0; fi\nexit 92\n',
        }.items():
            target=self.tools/name;old=(target.read_bytes(),target.stat().st_mode) if target.exists() else None
            def restore(t=target,v=old):
                if v is None: t.unlink(missing_ok=True)
                else: t.write_bytes(v[0]);t.chmod(v[1])
            self.addCleanup(restore);target.write_text(body);target.chmod(0o700)
        (self.proof/'capture-initlogs.py').write_text('pass\n');(self.proof/'ledger-index-plan.json').write_text(json.dumps({'name':'ledger-reservation-indexes-'+'a'*16}));(self.public/'runtime-precheck.status').write_text('0')
        self.now=datetime.datetime.now(datetime.timezone.utc);self.write_clock(self.now,self.now+datetime.timedelta(seconds=5400))
        substitutions=dict(self.request['substitutions']);substitutions['BUILD_ID']=self.build
        self.env=dict(os.environ);self.env['BUILD_ID']=self.build
        for entry in self.step['env']:
            key,value=entry.split('=',1)
            def replace(match):
                name=match.group(1);self.assertIn(name,substitutions);return substitutions[name]
            self.env[key]=re.sub(r'\$\{([A-Z0-9_]+)\}',replace,value)
        self.env['I1_BACKUP_EFFECT_ENABLED']='ROOT_REVIEWED_ENABLED'
        # The carrier overwrites PATH with this explicit fixture-only directory.
        self.env['PATH']=str(self.tools)+os.pathsep+os.environ.get('PATH','')
    def write_clock(self,start,end):
        (self.proof/'current-job.json').write_text(json.dumps({'startTime':start.isoformat()}))
        (self.proof/'root-reservation.json').write_text(json.dumps({'deadlineUtc':end.isoformat()}))
    def execute(self):
        # Cloud Build translates $$ to $ before launching the unchanged wrapper.
        command=self.step['args'][1].replace('$$','$')
        return subprocess.run(['bash','-cu',command],env=self.env,capture_output=True,timeout=30)
    def calls_text(self):return self.calls.read_text()
    def test_eligible_effect_invokes_only_fixture_helm_once(self):
        r=self.execute();self.assertEqual(r.returncode,0);self.assertEqual((self.proof/'upgrade.status').read_text(),'0');self.assertEqual((self.proof/'post-capture.status').read_text(),'0')
        calls=self.calls_text();self.assertEqual(len([x for x in calls.splitlines() if x.startswith('helm upgrade ')]),1);self.assertIn('--no-hooks --rollback-on-failure --wait --wait-for-jobs --timeout 30m',calls)
    def test_stale_provider_start_and_short_reserve_refuse_before_effect(self):
        for start,end in [(self.now-datetime.timedelta(seconds=886),self.now+datetime.timedelta(seconds=5400)),(self.now,self.now+datetime.timedelta(seconds=4514))]:
            with self.subTest(start=start,end=end):
                self.calls.write_text('');(self.proof/'effect-started.marker').unlink(missing_ok=True);self.write_clock(start,end);r=self.execute();self.assertEqual(r.returncode,0);self.assertEqual((self.proof/'upgrade.status').read_text(),'78');self.assertFalse((self.proof/'effect-started.marker').exists());self.assertNotIn('helm upgrade ',self.calls_text())
    def test_disabled_effect_refuses_before_effect(self):
        self.env['I1_BACKUP_EFFECT_ENABLED']='ROOT_REQUIRED';r=self.execute();self.assertEqual(r.returncode,0);self.assertEqual((self.proof/'upgrade.status').read_text(),'78');self.assertFalse((self.proof/'effect-started.marker').exists());self.assertNotIn('helm upgrade ',self.calls_text())
    def test_existing_job_collision_refuses_before_effect(self):
        self.env['FIXTURE_COLLISION']='1';r=self.execute();self.assertEqual(r.returncode,0);self.assertEqual((self.proof/'upgrade.status').read_text(),'78');self.assertFalse((self.proof/'effect-started.marker').exists());self.assertNotIn('helm upgrade ',self.calls_text())
    def test_failed_precheck_refuses_before_decoding_or_effect(self):
        (self.public/'runtime-precheck.status').write_text('1');r=self.execute();self.assertNotEqual(r.returncode,0);self.assertFalse((self.proof/'effect-started.marker').exists());self.assertNotIn('helm upgrade ',self.calls_text())


class Step6CaptureWrapperTests(unittest.TestCase):
    def setUp(self):
        self.request=json.loads(pathlib.Path(os.environ['I5_ASSEMBLED_REQUEST']).read_bytes());self.step=self.request['steps'][6]
        self.assertEqual(self.step['id'],'original-runtime-pre-capture-I1');self.build=str(uuid.uuid4());self.proof=pathlib.Path('/run/veyviz-private/capture-proof-'+self.build);self.proof.mkdir(parents=True,exist_ok=False)
        self.public=ROOT/'u1-proof-public';self.public.mkdir(exist_ok=True);(ROOT/'u1-private').mkdir(exist_ok=True);self.tools=ROOT/'u1-capture-tools/linux-amd64';self.tools.mkdir(parents=True,exist_ok=True);(ROOT/'results').mkdir(exist_ok=True)
        self.calls=ROOT/'results/original-step6-fixture.calls';self.calls.write_text('')
        for n in ['capture','dependencies','reconstruct','server-dryrun','object-read','compare','proper-backup-namespace']:(self.public/(n+'.status')).write_text('0')
        import gzip
        projected=pathlib.Path(os.environ['I5_PROJECTED_FIXTURE_DIR'])/'stored-release.before.private.json';raw=projected.read_bytes();secret={'data':{'release':base64.b64encode(base64.b64encode(gzip.compress(raw))).decode()}};(self.proof/'fixture-secret.json').write_text(json.dumps(secret))
        substitutions=dict(self.request['substitutions']);substitutions['BUILD_ID']=self.build;self.env=dict(os.environ);self.env['BUILD_ID']=self.build
        for entry in self.step['env']:
            key,value=entry.split('=',1)
            def replace(match):
                name=match.group(1);self.assertIn(name,substitutions);return substitutions[name]
            self.env[key]=re.sub(r'\$\{([A-Z0-9_]+)\}',replace,value)
        self.env['BASELINE_REVISION']='259';self.env['PATH']=str(self.tools)+os.pathsep+os.environ.get('PATH','');self.env['FIXTURE_PROOF_DIR']=str(self.proof)
        (self.proof/'fixture-reservation.json').write_text(json.dumps({'nonce':self.env['I1_RESERVATION_NONCE'],'jobId':self.build}))
        scripts={
          'helm': '#!/bin/sh\nprintf \"helm %s\\n\" \"$*\" >> /workspace/results/original-step6-fixture.calls\ncase \"$1\" in history) echo \"[]\";; get) case \"$2\" in values) echo \"{}\";; manifest|hooks) echo \"---\";; *) exit 91;; esac;; *) exit 91;; esac\n',
          'kubectl': '#!/bin/sh\nprintf \"kubectl %s\\n\" \"$*\" >> /workspace/results/original-step6-fixture.calls\nif [ \"$1\" = get ] && [ \"$2\" = secret ]; then cat \"$FIXTURE_PROOF_DIR/fixture-secret.json\"; exit 0; fi\nif [ \"$1\" = get ] && [ \"$2\" = deployment,statefulset,daemonset,cronjob,pod,replicaset,job,networkpolicy ]; then echo \"{\\\"items\\\":[]}\"; exit 0; fi\nexit 92\n',
          'gcloud': '#!/bin/sh\nprintf \"gcloud %s\\n\" \"$*\" >> /workspace/results/original-step6-fixture.calls\ncase \"$1 $2 $3\" in \"storage objects describe\") echo \"{\\\"generation\\\":\\\"1\\\"}\";; \"storage cat \"*) cat \"$FIXTURE_PROOF_DIR/fixture-reservation.json\";; \"builds list \"*) echo \"[]\";; \"builds describe \"*) echo \"{}\";; *) exit 93;; esac\n',
        }
        for name,body in scripts.items():
            target=self.tools/name;old=(target.read_bytes(),target.stat().st_mode) if target.exists() else None
            def restore(t=target,v=old):
                if v is None:t.unlink(missing_ok=True)
                else:t.write_bytes(v[0]);t.chmod(v[1])
            self.addCleanup(restore);target.write_text(body);target.chmod(0o700)
    def execute(self,timeout=30):
        return subprocess.run(['bash','-cu',self.step['args'][1].replace('$$','$')],env=self.env,capture_output=True,timeout=timeout)
    def test_actual_capture_accepts_nonce_and_generation_pinned_fixture(self):
        r=self.execute();self.assertEqual(r.returncode,0);self.assertEqual((self.public/'runtime-pre-capture.status').read_text(),'0')
        for n in ['pre-history.json','pre-values.json','pre-manifest.yaml','pre-hooks.yaml','pre-workloads.json','pre-secret.json','pre-release.json','pre-jobs-global.json','pre-jobs-asia-south1.json','current-job.json','root-reservation-object.json']:self.assertTrue((self.proof/n).is_file(),n)
        self.assertEqual(json.loads((self.proof/'root-reservation.json').read_bytes())['jobId'],self.build);self.assertEqual(json.loads((self.proof/'root-reservation-object.json').read_bytes())['generation'],'1')
        self.assertEqual((self.proof/'pre-release.json').read_bytes(),(pathlib.Path(os.environ['I5_PROJECTED_FIXTURE_DIR'])/'stored-release.before.private.json').read_bytes());self.assertIn(self.env['I1_RESERVATION_URI']+'#1',self.calls.read_text())
    def test_wrong_nonce_uri_refuses_before_any_capture(self):
        self.env['I1_RESERVATION_URI']+='wrong';r=self.execute();self.assertNotEqual(r.returncode,0);self.assertEqual((self.public/'runtime-pre-capture.status').read_text(),'1');self.assertFalse((self.proof/'pre-history.json').exists());self.assertNotIn('helm ',self.calls.read_text())
    def test_replayed_wrong_job_reservation_refuses_before_capture(self):
        (self.proof/'fixture-reservation.json').write_text(json.dumps({'nonce':self.env['I1_RESERVATION_NONCE'],'jobId':'wrong-job'}));r=self.execute(timeout=75);self.assertNotEqual(r.returncode,0);self.assertEqual((self.public/'runtime-pre-capture.status').read_text(),'1');self.assertFalse((self.proof/'pre-history.json').exists());self.assertNotIn('helm ',self.calls.read_text())



class Step5OwnerWrapperTests(unittest.TestCase):
    def setUp(self):
        self.request=json.loads(pathlib.Path(os.environ['I5_ASSEMBLED_REQUEST']).read_bytes());self.step=self.request['steps'][5];self.assertEqual(self.step['id'],'same-slot-proper-Backup-namespace-collision')
        self.build=str(uuid.uuid4());self.proof=pathlib.Path('/run/veyviz-private/capture-proof-'+self.build);self.proof.mkdir(parents=True,exist_ok=False);self.public=ROOT/'u1-proof-public';self.public.mkdir(exist_ok=True);(ROOT/'u1-private').mkdir(exist_ok=True);(ROOT/'results').mkdir(exist_ok=True);self.out=ROOT/'i1-cutover-readonly';self.out.mkdir(exist_ok=True)
        for item in self.out.iterdir():
            if not item.is_file() or item.is_symlink():raise RuntimeError('FIXTURE_OUTPUT_SCOPE_REFUSED')
            item.unlink()
        self.tools=ROOT/'u1-capture-tools/linux-amd64';self.tools.mkdir(parents=True,exist_ok=True);self.calls=ROOT/'results/original-step5-fixture.calls';self.calls.write_text('')
        substitutions=dict(self.request['substitutions']);substitutions['BUILD_ID']=self.build;self.env=dict(os.environ);self.env['BUILD_ID']=self.build
        for entry in self.step['env']:
            key,value=entry.split('=',1)
            def replace(match):
                name=match.group(1);self.assertIn(name,substitutions);return substitutions[name]
            self.env[key]=re.sub(r'\$\{([A-Z0-9_]+)\}',replace,value)
        self.env['PATH']=str(self.tools)+os.pathsep+os.environ.get('PATH','');self.env['FIXTURE_RUNTIME']=str(pathlib.Path(os.environ['I5_PROJECTED_FIXTURE_DIR'])/'runtime.before.private.json')
        scripts={
          'gcloud': '#!/bin/sh\nprintf \"gcloud %s\\n\" \"$*\" >> /workspace/results/original-step5-fixture.calls\ncase \"$1 $2\" in \"container clusters\"|\"storage cp\") exit 0;; *) exit 93;; esac\n',
          'kubectl': '#!/bin/sh\nprintf \"kubectl %s\\n\" \"$*\" >> /workspace/results/original-step5-fixture.calls\ncase \" $* \" in *\" get secret \"*) echo 259;; *\" get deployment,replicaset,pod \"*) cat \"$FIXTURE_RUNTIME\";; *\" -c analytics-service \"*) echo \"{\\\"kind\\\":\\\"i1-all-database-cutover-post-readonly\\\",\\\"complete\\\":true,\\\"writes\\\":0,\\\"tenantFilterApplied\\\":false}\";; *\" -c operations-ledger-service \"*) if [ \"${FIXTURE_OWNER_FAIL:-}\" = ledger ]; then echo \"{\\\"owner\\\":\\\"ledger\\\",\\\"complete\\\":true,\\\"passed\\\":false,\\\"writes\\\":0,\\\"database\\\":\\\"veyviz_operations_ledger\\\"}\"; else echo \"{\\\"owner\\\":\\\"ledger\\\",\\\"complete\\\":true,\\\"passed\\\":true,\\\"writes\\\":0,\\\"database\\\":\\\"veyviz_operations_ledger\\\"}\"; fi;; *\" -c alerts-service \"*) echo \"{\\\"owner\\\":\\\"alerts\\\",\\\"complete\\\":true,\\\"passed\\\":true,\\\"writes\\\":0,\\\"database\\\":\\\"veyviz_prod_alerts\\\"}\";; *) exit 92;; esac\n',
        }
        for name,body in scripts.items():
            target=self.tools/name;old=(target.read_bytes(),target.stat().st_mode) if target.exists() else None
            def restore(t=target,v=old):
                if v is None:t.unlink(missing_ok=True)
                else:t.write_bytes(v[0]);t.chmod(v[1])
            self.addCleanup(restore);target.write_text(body);target.chmod(0o700)
    def execute(self):return subprocess.run(['bash','-cu',self.step['args'][1].replace('$$','$')],env=self.env,capture_output=True,timeout=45)
    def test_owner_wrapper_accepts_current_fixture_with_zero_writes(self):
        r=self.execute();self.assertEqual(r.returncode,0);self.assertEqual((self.public/'proper-backup-namespace.status').read_text(),'0');self.assertEqual(json.loads((self.proof/'i5-owner-ledger-pre.json').read_bytes())['writes'],0)
    def test_wrong_digest_and_false_owner_refuse(self):
        for mutation in ('digest','owner'):
            with self.subTest(mutation=mutation):
                for item in self.out.iterdir():
                    if item.is_file() and not item.is_symlink():item.unlink()
                original=self.env['EXPECTED_ALERTS_DIGEST']
                if mutation=='digest':self.env['EXPECTED_ALERTS_DIGEST']='sha256:'+'0'*64
                else:self.env['FIXTURE_OWNER_FAIL']='ledger'
                r=self.execute();self.assertNotEqual(r.returncode,0);self.assertNotEqual((self.public/'proper-backup-namespace.status').read_text(),'0')
                self.env['EXPECTED_ALERTS_DIGEST']=original;self.env.pop('FIXTURE_OWNER_FAIL',None)



class Step9CheckpointWrapperTests(unittest.TestCase):
    def setUp(self):
        self.request=json.loads(pathlib.Path(os.environ['I5_ASSEMBLED_REQUEST']).read_bytes());self.step=self.request['steps'][9];self.assertEqual(self.step['id'],'retain-native-backup-object-generation-and-proof')
        self.build=str(uuid.uuid4());self.proof=pathlib.Path('/run/veyviz-private/capture-proof-'+self.build);self.proof.mkdir(parents=True,exist_ok=False);self.public=ROOT/'u1-proof-public';self.public.mkdir(exist_ok=True);(ROOT/'u1-private').mkdir(exist_ok=True);(ROOT/'results').mkdir(exist_ok=True);self.tools=ROOT/'u1-capture-tools/linux-amd64';self.tools.mkdir(parents=True,exist_ok=True)
        self.calls=ROOT/'results/original-step9-fixture.calls';self.calls.write_text('');substitutions=dict(self.request['substitutions']);substitutions['BUILD_ID']=self.build;self.env=dict(os.environ);self.env['BUILD_ID']=self.build
        for entry in self.step['env']:
            key,value=entry.split('=',1)
            def replace(match):
                name=match.group(1);self.assertIn(name,substitutions);return substitutions[name]
            self.env[key]=re.sub(r'\$\{([A-Z0-9_]+)\}',replace,value)
        self.env['PATH']=str(self.tools)+os.pathsep+os.environ.get('PATH','');self.env['FIXTURE_RESTORE_PROOF']=os.environ['I5_RESTORE_PROOF_FIXTURE'];import hashlib
        self.assertEqual(hashlib.sha256(pathlib.Path(self.env['FIXTURE_RESTORE_PROOF']).read_bytes()).hexdigest(),self.env['CHECKPOINT_PROOF_SHA256'])
        projected=pathlib.Path(os.environ['I5_PROJECTED_FIXTURE_DIR']);runtime=json.loads((projected/'runtime.before.private.json').read_bytes());dep=next(x for x in runtime['items'] if x['kind']=='Deployment' and x['metadata']['name']=='operations-ledger-service');rs={x['metadata']['uid'] for x in runtime['items'] if x['kind']=='ReplicaSet' and any(r.get('uid')==dep['metadata']['uid'] for r in x['metadata'].get('ownerReferences',[]))};pods=[x for x in runtime['items'] if x['kind']=='Pod' and any(r.get('uid') in rs for r in x['metadata'].get('ownerReferences',[]))];self.assertTrue(pods)
        for pod in pods:
            for c in pod.get('status',{}).get('containerStatuses',[]):
                if c.get('name')=='operations-ledger-service':c['imageID']='fixture@'+self.env['EXPECTED_POST_LEDGER_DIGEST'];c['ready']=True
        (self.proof/'post-workloads.json').write_text(json.dumps(runtime));(self.proof/'upgrade.status').write_text('0');(self.proof/'post-capture.status').write_text('0')
        scripts={
          'kubectl': '#!/bin/sh\nprintf \"kubectl fixture\\n\" >> /workspace/results/original-step9-fixture.calls\ncase \" $* \" in *\" mongodb-0 \"*) if [ \"${FIXTURE_CLEANUP_FAIL:-0}\" = 1 ]; then echo \"{\\\"passed\\\":true,\\\"matchingDatabaseCount\\\":1,\\\"globalVisibilityRequired\\\":true}\"; else echo \"{\\\"passed\\\":true,\\\"matchingDatabaseCount\\\":0,\\\"globalVisibilityRequired\\\":true}\"; fi;; *\" -c analytics-service \"*) echo \"{\\\"complete\\\":true,\\\"postCutoverGuardVerified\\\":true,\\\"collections\\\":{\\\"rule_episodes\\\":true,\\\"analytics_business_outbox\\\":true,\\\"_veyviz_index_migrations\\\":true}}\";; *\" -c operations-ledger-service \"*) case \" $* \" in *LEDGER_FACT_RESERVATIONS_ENABLED*) echo \"${FIXTURE_FLAG:-false}\";; *) if [ \"${FIXTURE_OWNER_FAIL:-0}\" = 1 ]; then echo \"{\\\"complete\\\":true,\\\"passed\\\":false,\\\"writes\\\":0,\\\"newIndexEffects\\\":[]}\"; else echo \"{\\\"complete\\\":true,\\\"passed\\\":true,\\\"writes\\\":0,\\\"newIndexEffects\\\":[],\\\"counts\\\":{\\\"deliveryRecords\\\":0},\\\"reservationAdmissionEnabled\\\":false,\\\"reservationIndexes\\\":[{\\\"state\\\":\\\"exact\\\"},{\\\"state\\\":\\\"exact\\\"}]}\"; fi;; esac;; *\" -c alerts-service \"*) echo \"{\\\"complete\\\":true,\\\"passed\\\":true,\\\"writes\\\":0,\\\"newIndexEffects\\\":[]}\";; *) exit 92;; esac\n',
          'gcloud': '#!/bin/sh\nprintf \"gcloud fixture\\n\" >> /workspace/results/original-step9-fixture.calls\ncase \" $* \" in *mongodb.archive.gz*describe*|*describe*mongodb.archive.gz*) echo \"{\\\"generation\\\":\\\"1793637705288975\\\",\\\"size\\\":264361384,\\\"md5_hash\\\":\\\"3EZk4M4Lrmj/ek6DJ/y80w==\\\",\\\"crc32c_hash\\\":\\\"0c7bCg==\\\"}\";; *describe*restore-proof.json*) echo \"{\\\"generation\\\":\\\"${FIXTURE_PROOF_GENERATION:-1793642927563525}\\\"}\";; *cat*restore-proof.json*) cat \"$FIXTURE_RESTORE_PROOF\";; *) exit 93;; esac\n',
        }
        for name,body in scripts.items():
            target=self.tools/name;old=(target.read_bytes(),target.stat().st_mode) if target.exists() else None
            def restore(t=target,v=old):
                if v is None:t.unlink(missing_ok=True)
                else:t.write_bytes(v[0]);t.chmod(v[1])
            self.addCleanup(restore);target.write_text(body);target.chmod(0o700)
    def execute(self):return subprocess.run(['bash','-cu',self.step['args'][1].replace('$$','$')],env=self.env,capture_output=True,timeout=30)
    def test_checkpoint_accepts_exact_pinned_source_fixture(self):
        r=self.execute();self.assertEqual(r.returncode,0);report=json.loads((self.proof/'backup-checkpoint-proof.json').read_bytes());self.assertTrue(report['passed']);self.assertEqual(report['proofGeneration'],self.env['CHECKPOINT_PROOF_GENERATION'])
    def test_cleanup_owner_flag_and_generation_fail_at_their_boundaries(self):
        for key,value,boundary in [('FIXTURE_CLEANUP_FAIL','1','cleanup-read'),('FIXTURE_OWNER_FAIL','1','i5-owner-post'),('FIXTURE_FLAG','true','i5-owner-post'),('FIXTURE_PROOF_GENERATION','2','new-proof-metadata')]:
            with self.subTest(key=key):
                self.env[key]=value;r=self.execute();self.assertNotEqual(r.returncode,0);report=json.loads((self.proof/'backup-checkpoint-proof.json').read_bytes());self.assertFalse(report['passed']);self.assertEqual(report['failureBoundary'],boundary);self.env.pop(key,None)


if __name__=='__main__':
    import hashlib,sys
    request=json.loads(pathlib.Path(os.environ['I5_ASSEMBLED_REQUEST']).read_bytes())
    groups=[('step5-owner-read-wrapper',Step5OwnerWrapperTests,2,2,5,'GLOBAL_WRAPPER_B64'),('step6-capture-wrapper',Step6CaptureWrapperTests,3,2,6,'SCRIPT_B64'),('step8-start-reserve-effect-wrapper',Step8EffectWrapperTests,5,5,8,'SCRIPT_B64'),('step9-owner-checkpoint-wrapper',Step9CheckpointWrapperTests,2,4,9,'CHECKPOINT_PHASE_B64')]
    cases=[];ok=True
    for name,cls,count,negatives,index,key in groups:
        suite=unittest.defaultTestLoader.loadTestsFromTestCase(cls);result=unittest.TextTestRunner(verbosity=2).run(suite)
        valid=result.wasSuccessful() and result.testsRun==count and not result.skipped and not result.expectedFailures and not result.unexpectedSuccesses
        matches=[x.split('=',1)[1] for x in request['steps'][index]['env'] if x.startswith(key+'=')]
        if len(matches)!=1:valid=False;raw=b''
        else:
            try:raw=base64.b64decode(matches[0],validate=True)
            except Exception:valid=False;raw=b''
        if not raw:valid=False
        ok=ok and valid
        cases.append({'name':name,'passed':valid,'executed':valid,'negativeControlsPassed':negatives if valid else 0,'payloadSha256':hashlib.sha256(raw).hexdigest()})
    if not ok:sys.exit(1)
    receipt={'kind':'i5-original17-guard-execution-v1','passed':True,'sourceFixture':True,'runtimeAcceptance':False,'cases':cases}
    with (ROOT/'results/original-guards.json').open('x',encoding='utf-8') as stream:json.dump(receipt,stream);stream.write('\n')
