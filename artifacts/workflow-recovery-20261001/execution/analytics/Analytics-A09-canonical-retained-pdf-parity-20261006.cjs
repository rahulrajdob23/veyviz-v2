'use strict';
const fs=require('node:fs'),assert=require('node:assert/strict'),crypto=require('node:crypto'),{execFileSync}=require('node:child_process');
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const human=value=>value.replace(/([a-z])([A-Z])/g,'$1 $2').replace(/[_-]+/g,' ').replace(/\b\w/g,c=>c.toUpperCase());
const compact=value=>value.replace(/([A-Za-z])-\s*\r?\n\s*([A-Za-z])/g,'$1-$2').replace(/\s+/g,' ').trim();
const escape=value=>value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');

function compareText(text,facts,expected,coverage){
  const flat=compact(text),checks=[];
  assert(flat.includes('Site-wide source facts'),'native_pdf_site_facts_section_missing');
  assert(flat.includes(facts.scope.siteId),'native_pdf_site_missing');
  for(const value of [facts.scope.from,facts.scope.to])assert(flat.includes(new Date(value).toISOString()),'native_pdf_period_missing');
  const sourceNames=Object.keys(facts.sources);
  for(const [name,metrics]of Object.entries(expected)){
    const source=facts.sources[name];assert(source?.metrics,'native_frozen_source_metrics_required:'+name);
    assert(['available','partial'].includes(source.status),'numeric_native_source_unavailable:'+name);if(coverage)assert.equal(source.status,coverage[name],'native_source_coverage_mismatch:'+name);
    const heading=human(name)+' — '+human(source.status),start=flat.indexOf(heading);assert(start>=0,'native_pdf_source_heading_missing:'+name);
    const next=sourceNames.slice(sourceNames.indexOf(name)+1).map(key=>flat.indexOf(human(key)+' — ',start+heading.length)).filter(i=>i>=0);
    const section=flat.slice(start,next.length?Math.min(...next):undefined);
    for(const [key,value]of Object.entries(metrics)){
      assert.equal(source.metrics[key],value,'independent_raw_frozen_fact_mismatch:'+name+':'+key);
      assert(Number.isFinite(value),'independent_numeric_oracle_required');
      const label=key.endsWith('Ms')?human(key.slice(0,-2))+' (camera-seconds)':human(key);
      const rendered=new Intl.NumberFormat('en-US',{maximumFractionDigits:key.endsWith('Ms')?3:0}).format(key.endsWith('Ms')?value/1000:value);
      assert(new RegExp(escape(label)+'\\s+'+escape(rendered)+'(?=\\s|$)').test(section),'native_pdf_rendered_metric_mismatch:'+name+':'+key);
      checks.push({source:name,metric:key,independentExpected:value,frozenValue:source.metrics[key],pdfLabel:label,pdfValue:rendered});
    }
  }
  for(const[name,source]of Object.entries(facts.sources)){const heading=human(name)+' — '+human(source.status),start=flat.indexOf(heading);assert(start>=0,'native_pdf_source_status_missing:'+name);if(coverage)assert.equal(source.status,coverage[name],'native_source_coverage_mismatch:'+name);const next=sourceNames.slice(sourceNames.indexOf(name)+1).map(key=>flat.indexOf(human(key)+' — ',start+heading.length)).filter(i=>i>=0),section=flat.slice(start,next.length?Math.min(...next):undefined);assert(source.reason&&source.timeBasis,'native_source_caveat_required:'+name);assert(section.includes(compact(source.reason)),'native_pdf_source_reason_missing:'+name);assert(section.includes(compact(source.timeBasis)),'native_pdf_source_time_basis_missing:'+name);if(source.status==='unavailable')assert(!source.metrics,'unavailable_source_metrics_not_invented:'+name);checks.push({source:name,status:source.status,reason:source.reason,timeBasis:source.timeBasis,sourceCaveatsRendered:true});}assert(checks.length>0,'independent_pdf_oracles_required');return checks;
}

function verify({buffer,snapshot,expected,coverage,outputBase,receipt}){
  assert(Buffer.isBuffer(buffer)&&buffer.subarray(0,5).toString()==='%PDF-','actual_native_pdf_bytes_required');
  const facts=snapshot.template?.siteFacts;assert(facts?.sources&&facts.scope,'actual_frozen_site_facts_required');
  assert.equal(snapshot.locale??'en','en','this_extractor_checks_english_not_R18_glyph_coverage');
  const pdf=outputBase+'.pdf',textFile=outputBase+'-text.txt';fs.writeFileSync(pdf,buffer,{flag:'wx'});
  const script="import sys,json,hashlib,pathlib\nfrom pypdf import PdfReader\nr=PdfReader(sys.argv[1]);assert not r.is_encrypted\ns='\\n\\n'.join(p.extract_text() or '' for p in r.pages)\npathlib.Path(sys.argv[2]).write_text(s,encoding='utf-8')\nprint(json.dumps({'pages':len(r.pages),'characters':len(s),'textSha256':hashlib.sha256(s.encode()).hexdigest(),'extractor':'pypdf','version':__import__('pypdf').__version__}))";
  const extracted=JSON.parse(execFileSync('C:/Users/rahul/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/python.exe',['-c',script,pdf,textFile],{windowsHide:true,timeout:20000,encoding:'utf8',env:{...process.env,PYTHONUTF8:'1',PYTHONDONTWRITEBYTECODE:'1'}}));
  const checks=compareText(fs.readFileSync(textFile,'utf8'),facts,expected,coverage);
  const proof={pdfSha256:sha(buffer),pdfBytes:buffer.length,pdf,textFile,...extracted,scope:facts.scope,checks,completed:true,source:'actual stored native report bytes and independent raw source metric oracle',familyQualified:false};
  fs.writeFileSync(outputBase+'-parity.json',JSON.stringify(proof,null,2)+'\n',{flag:'wx'});if(receipt)receipt.a09PdfParity=proof;return proof;
}

if(require.main===module){
  assert(process.argv.includes('--self-check'),'runtime_requires_actual_buffer_snapshot_and_independent_oracle');
  const facts={scope:{siteId:'unit-parser-only',from:0,to:1000},sources:{lpr:{status:'partial',reason:'Retained records only.',timeBasis:'Half-open period.',metrics:{totalVisits:2}}}},text='Site-wide source facts unit-parser-only 1970-01-01T00:00:00.000Z 1970-01-01T00:00:01.000Z Lpr — Partial Retained records only. Half-open period. Total Visits 2';
  assert.equal(compareText(text,facts,{lpr:{totalVisits:2}}).length,2);
  assert.throws(()=>compareText(text.replace('Visits 2','Visits 3'),facts,{lpr:{totalVisits:2}}),/rendered_metric_mismatch/);
  assert.throws(()=>compareText(text,facts,{lpr:{totalVisits:3}}),/raw_frozen_fact_mismatch/);
  assert.throws(()=>compareText(text.replace('Retained records only.',''),facts,{lpr:{totalVisits:2}}),/source_reason_missing/);assert.throws(()=>compareText(text,facts,{lpr:{totalVisits:2}},{lpr:'available'}),/coverage_mismatch/);assert.equal(compareText(text.replace('Retained records only.','Retained records\nonly.'),facts,{lpr:{totalVisits:2}}).length,2);assert.equal(compareText(text.replace('Half-open','Half-\r\nopen'),facts,{lpr:{totalVisits:2}}).length,2);assert.throws(()=>compareText(text.replace('Half-open period.',''),facts,{lpr:{totalVisits:2}}),/source_time_basis_missing/);console.log(JSON.stringify({parserChecks:8,runtimeEffects:0,actualReportRead:false,acceptance:false}));
}
module.exports={verify,compareText};
