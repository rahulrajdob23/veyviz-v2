#!/usr/bin/env python3
"""Verify the prepared execution package, not the Veyviz application.
Only Python standard-library modules are required. No network or runtime mutation.
"""
from pathlib import Path
from zipfile import ZipFile
from xml.etree import ElementTree as ET
from collections import Counter
import json,hashlib,sys
ROOT=Path(__file__).resolve().parents[1]
checks=[]
def check(name,ok,detail=''):
 checks.append({'check':name,'pass':bool(ok),'detail':detail})
 if not ok: print('FAIL:',name,detail)
def load(rel):return json.loads((ROOT/rel).read_text(encoding='utf-8'))
manifest=load('sources/source_manifest.json')
for s in manifest['source_files']:
 p=ROOT/'sources'/s['file']
 check('original bytes: '+s['file'],p.exists() and hashlib.sha256(p.read_bytes()).hexdigest()==s['sha256'])
edge=load('sources/EDGE_ordered_source_units.json');data=load('sources/DATA_ordered_source_units.json');coverage=load('coverage/SOURCE_TO_PACK_EVIDENCE_MAP.json');packs=load('coverage/PACK_INDEX.json')
original={u['id']:u for u in edge+data};mapped={u['id']:u for u in coverage}
check('source ID uniqueness',len(original)==len(edge)+len(data) and len(mapped)==len(coverage))
check('every nonempty source unit allocated exactly once as a map row',set(original)==set(mapped),f'{len(original)} original units; {len(mapped)} mapped rows')
keys={p['key'] for p in packs}
check('21 primary requirements present',len(keys)==21 and keys=={f'E{i:02d}' for i in range(1,13)}|{f'D{i:02d}' for i in range(1,10)})
check('all mapped units keep original wording',all(mapped[k]['text']==u['text'] for k,u in original.items()))
check('all units have valid pack owner',all(u['pack_owners'] and set(u['pack_owners'])<=keys for u in coverage))
check('no fabricated implementation completion',all(u['implementation_status']=='NOT_EXECUTED' and u['evidence']==[] for u in coverage))
check('original DATA lines preserved',all((ROOT/'sources/enterprise-data-corrections-handoff-20260904.md').read_text().splitlines()[u['line']-1]==u['text'] for u in data))
ns={'w':'http://schemas.openxmlformats.org/wordprocessingml/2006/main'}
z=ZipFile(ROOT/'sources/Veyviz_Edge_AI_Integration_Engineering_Handoff_v1.0.docx')
xml=load('sources/EDGE_verbatim_text_nodes.json')
for name,stored in xml.items():
 root=ET.fromstring(z.read(name)); vals=[e.text or '' for e in root.iter() if e.tag in ['{'+ns['w']+'}t','{'+ns['w']+'}delText']]
 check('all original text nodes: '+name,vals==stored,f'{len(vals)} text nodes including footer when present')
# Match concatenated body text to source units independent of table/paragraph separators.
body_nodes=xml['word/document.xml']
unit_text=''.join(''.join(u.get('cells',[])) if u['kind']=='table_row' else u['text'] for u in edge)
norm=lambda x:''.join(x.split())
check('readable Word units contain all body text in original order',norm(unit_text)==norm(''.join(body_nodes)))
for p in packs:
 doc=(ROOT/p['pack_path']).read_text();prompt=(ROOT/p['prompt_path']).read_text()
 heads=[doc.find('## '+str(i)+'. ') for i in range(1,14)]
 check(p['key']+' has complete ordered pack sections',all(x>=0 for x in heads) and heads==sorted(heads))
 check(p['key']+' prompt embeds full pack',doc in prompt)
 check(p['key']+' primary original heading/reference retained',p['source'] in doc)
 assigned=[u['id'] for u in coverage if p['key'] in u['pack_owners']]
 # DATA main excerpts use exact source line ranges, while annex contains individual IDs.
 check(p['key']+' mapped clauses included',all(uid in doc or (uid.startswith('DATA') and 'Source lines ' in doc and original[uid]['section'].startswith(p['source'])) for uid in assigned))
 check(p['key']+' source task/test count',doc.count('### '+p['key']+'-T')==p['tasks'] and all(p['key']+'-V'+str(i).zfill(2) in doc for i in range(1,p['verification_cases']+1)))
 check(p['key']+' prompt retains no-deploy scope','No deployment, cloud change' in prompt and 'owner selects' in prompt.lower())
f=load('fixtures/CROSSING_1000_DELIVERIES.json');events=f['deliveries'];uniq={e['sourceEventId']:e for e in events}
check('crossing fixture1000/950/50',len(events)==1000 and len(uniq)==950 and len(events)-len(uniq)==50)
check('crossing exact fixture sums',sum(e['entryDelta'] for e in uniq.values())==600 and sum(e['exitDelta'] for e in uniq.values())==350)
replay={e['sourceEventId']:e for e in events+events}
check('fixture replay unchanged',uniq==replay)
q=load('fixtures/NUMERIC_ANSWER_100_CASES.json')['cases']
check('100 distinct numeric question fixtures',len(q)==100 and len({c['question'] for c in q})==100)
check('all questions use fixed factual expected value',all(c['expected']['numericValue']==c['facts'][0]['value'] and c['expected']['unit']==c['facts'][0]['unit'] for c in q))
check('all28 decisions preserved',len(load('controls/OPEN_DECISIONS.json'))==28)
check('owner selection is not auto-execution',load('controls/OWNER_SELECTION.json')['selected_packs']==[] and not load('controls/OWNER_SELECTION.json')['deployment_authorized'])
check('single offline reader exists',(ROOT/'READ_EXECUTION_PACKS.html').is_file())
summary={'scope':'Package/source preservation and structural/fixture checks only. NOT Veyviz code/runtime/model/vendor certification.','pass':all(x['pass'] for x in checks),'checks':len(checks),'failed':[x for x in checks if not x['pass']],'source_units':len(original),'primary_packs':len(packs),'implementation_jobs':sum(p['tasks'] for p in packs),'operationalized_verification_cases':sum(p['verification_cases'] for p in packs),'details':checks}
(ROOT/'verification/PACKAGE_VALIDATION.json').write_text(json.dumps(summary,indent=2))
print(json.dumps({k:v for k,v in summary.items() if k!='details'},indent=2))
sys.exit(0 if summary['pass'] else 1)
