"""Bounded ADB evidence capture using the existing connected-phone workflow."""
import pathlib,subprocess,json,sys,xml.etree.ElementTree as ET,datetime,re,shlex
p=pathlib.Path(__file__).resolve().parent
serial='RZ8RB02EZ6B'
def adb(*args):return subprocess.check_output(['rtk','proxy','adb','-s',serial,*args],text=True,encoding='utf-8')
mode=sys.argv[1]
if mode=='inventory':
 state={'observedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'serial':serial}
 for key,args in {'model':['shell','getprop','ro.product.model'],'android':['shell','getprop','ro.build.version.release'],'stayAwake':['shell','settings','get','global','stay_on_while_plugged_in'],'brightness':['shell','settings','get','system','screen_brightness'],'brightnessMode':['shell','settings','get','system','screen_brightness_mode'],'packagePath':['shell','pm','path','ai.veyviz.mobile.v1']}.items():state[key]=adb(*args).strip()
 package=adb('shell','dumpsys','package','ai.veyviz.mobile.v1')
 state['packageLines']=[s.strip() for s in package.splitlines() if any(x in s for x in ['versionCode=','versionName=','POST_NOTIFICATIONS: granted=','pkgFlags='])]
 (p/(sys.argv[2]+'.inventory.json')).write_text(json.dumps(state,indent=2)+'\n')
 print(json.dumps(state))
elif mode=='installed':
 receipt=json.loads((p/'native-build-receipt.summary.json').read_text())
 packagePath=adb('shell','pm','path','ai.veyviz.mobile.v1').strip().removeprefix('package:')
 assert packagePath.startswith('/data/app/') and packagePath.endswith('/base.apk') and '\n' not in packagePath
 installedHash=adb('shell','sha256sum',packagePath).split()[0]
 assert installedHash==receipt['files'][0]['sha256']
 package=adb('shell','dumpsys','package','ai.veyviz.mobile.v1')
 assert 'versionCode=31 ' in package
 result={'observedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'serial':serial,'package':receipt['package'],'versionCode':31,'cloudBuildId':receipt['cloudBuildId'],'sourceRevision':receipt['sourceRevision'],'installedBaseAPKSHA256':installedHash,'localAPKSHA256':receipt['files'][0]['sha256'],'sameSigningCertificateProvedByExactArtifactHash':receipt['certificateSHA256'],'adbInstallResult':'Success','uninstallOrDowngradeOrStorageWipe':False}
 (p/'installed.exact-file.json').write_text(json.dumps(result,indent=2)+'\n');print(json.dumps(result))
elif mode=='dump':
 name=sys.argv[2];remote='/sdcard/veyviz-native31-'+name+'.xml'
 adb('shell','uiautomator','dump',remote)
 root=ET.fromstring(adb('exec-out','cat',remote))
 # Credential comparison happens only in memory. Persist only redacted UI evidence.
 records=re.split(r'\r?\n\s*\r?\n',pathlib.Path('C:/secure/staging-creds.txt').read_text().strip())
 credentials=[]
 for record in records:
  credentials.append({m.group(1).lower():m.group(2).strip() for m in re.finditer(r'(?im)^(username|password)\s*:\s*(.+)$',record)})
 fourth=credentials[3].get('username','')
 match=any(n.get('text','').strip().casefold()==fourth.casefold() for n in root.iter('node')) if fourth else False
 (p/(name+'.actor-match.json')).write_text(json.dumps({'fourthCredentialUsernameVisibleExactMatch':match,'fourthCredentialPasswordPresent':bool(credentials[3].get('password'))},indent=2)+'\n')
 secrets=[v for c in credentials for v in c.values() if v]
 for node in root.iter('node'):
  if node.get('password')=='true':node.set('text','[redacted password field]')
  for key in ['text','content-desc']:
   value=node.get(key,'')
   for secret in secrets:
    if secret.casefold() in value.casefold():value=re.sub(re.escape(secret),'[redacted credential]',value,flags=re.IGNORECASE)
   value=re.sub(r'[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}','[redacted account identifier]',value)
   if key in node.attrib:node.set(key,value)
 (p/(name+'.xml')).write_text(ET.tostring(root,encoding='unicode'),encoding='utf-8')
 adb('shell','rm',remote)
 summary=[{k:n.get(k) for k in ['text','content-desc','bounds','class','clickable','password']} for n in root.iter('node') if n.get('text') or n.get('content-desc') or n.get('class')=='android.widget.EditText']
 # Do not expose any entered password even if a device implementation reports it.
 for node in summary:
  if node.get('password')=='true':node['text']='[redacted password field]'
 (p/(name+'.summary.json')).write_text(json.dumps(summary,indent=2,ensure_ascii=False)+'\n',encoding='utf-8')
 print(json.dumps(summary))
elif mode=='mark':
 name=sys.argv[2]
 mark={'observedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'deviceLogStart':adb('shell','date','+%m-%d_%H:%M:%S.000').strip().replace('_',' '),'pid':adb('shell','pidof','ai.veyviz.mobile.v1').strip(),'serial':serial}
 assert re.fullmatch(r'\d+',mark['pid'])
 (p/(name+'.mark.json')).write_text(json.dumps(mark,indent=2)+'\n');print(json.dumps(mark))
elif mode=='credential':
 index=int(sys.argv[2]);field=sys.argv[3]
 assert index in [3,4] and field in ['username','password']
 records=re.split(r'\r?\n\s*\r?\n',pathlib.Path('C:/secure/staging-creds.txt').read_text().strip())
 values={m.group(1).lower():m.group(2).strip() for m in re.finditer(r'(?im)^(username|password)\s*:\s*(.+)$',records[index-1])}
 value=values[field];assert value and value.isascii() and '\n' not in value and '\r' not in value and '%s' not in value
 # Input is passed through non-echoing stdin, never command arguments/history/logs.
 clear='input keyevent KEYCODE_MOVE_END\ninput keyevent '+' '.join(['KEYCODE_DEL']*96)+'\n' if len(sys.argv)>4 and sys.argv[4]=='clear' else ''
 result=subprocess.run(['rtk','proxy','adb','-s',serial,'shell','-T','sh','-s'],input=clear+'input text '+shlex.quote(value.replace(' ','%s'))+'\n',text=True,capture_output=True)
 if result.returncode:raise RuntimeError('Private credential input failed; details withheld')
 print(json.dumps({'credentialRecord':index,'field':field,'typedViaStdin':True,'secretLogged':False}))
elif mode in ['frames','frames-file']:
 name=sys.argv[2];mark=json.loads((p/(sys.argv[3]+'.mark.json')).read_text())
 if mode=='frames':
  assert adb('shell','pidof','ai.veyviz.mobile.v1').strip()==mark['pid'],'App process changed during frame window'
  raw=adb('logcat','-d','--pid='+mark['pid'],'-v','threadtime','-T',mark['deviceLogStart'],'-s','org.webrtc.Logging:I','*:S')
  lines=[line for line in raw.splitlines() if 'EglRenderer: Duration:' in line and 'Frames received:' in line]
  (p/(name+'.frames.txt')).write_text('\n'.join(lines)+'\n')
 else:lines=(p/(name+'.frames.txt')).read_text().splitlines()
 threads={}
 for line in lines:
  found=re.search(r'Duration: (\d+) ms\. Frames received: (\d+)\. Dropped: (\d+)\. Rendered: (\d+)\. Render fps: ([0-9.]+)',line)
  if found:
   item=dict(zip(['durationMs','received','dropped','rendered','fps'],[float(x.rstrip('.')) for x in found.groups()]));threads.setdefault(line.split()[3],[]).append(item)
 summary={'from':mark,'endedAt':datetime.datetime.fromtimestamp((p/(name+'.frames.txt')).stat().st_mtime,datetime.timezone.utc).isoformat(),'threads':{key:{'intervals':len(rows),'positiveIntervals':sum(r['rendered']>0 for r in rows),'rendered':sum(r['rendered'] for r in rows),'minFPS':min(r['fps'] for r in rows),'maxFPS':max(r['fps'] for r in rows)} for key,rows in threads.items()},'rawRendererLines':len(lines),'rawCredentialsRetained':False}
 (p/(name+'.frames.json')).write_text(json.dumps(summary,indent=2)+'\n');print(json.dumps(summary))
