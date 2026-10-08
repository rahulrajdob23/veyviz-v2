'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto'),ts=require('typescript'),prettier=require('prettier');
const stem=path.join(__dirname,'reports-pdf-integration-review-20261008'),dir=stem+'.candidate',repo=path.resolve(__dirname,'../../../..');
const paths=['services/reports/src/services/report-enterprise-html.renderer.ts','services/reports/src/services/report-forecast-renderer.ts'];
const sha=s=>crypto.createHash('sha256').update(s).digest('hex');
function syntax(code,file) {
  const source=ts.createSourceFile(file,code,ts.ScriptTarget.ES2021,true);
  assert.equal(source.parseDiagnostics.length,0,'syntax diagnostic: '+file);
  function visit(node) {
    if(ts.isParenthesizedExpression(node))return visit(node.expression);
    const children=[];ts.forEachChild(node,c=>{children.push(visit(c));});
    return {kind:node.kind,optionalChain:!!(node.flags&ts.NodeFlags.OptionalChain),...(!ts.isSourceFile(node)&&typeof node.text==='string'?{text:node.text}:{}),...(node.escapedText!==undefined?{identifier:String(node.escapedText)}:{}),children};
  }
  return JSON.stringify(visit(source));
}
async function main() {
  const files=[];
  for(const file of paths) {
    const old=fs.readFileSync(path.join(dir,'pdf-verified',file),'utf8'),fixed=fs.readFileSync(path.join(dir,'patched',file),'utf8'),base=fs.readFileSync(path.join(dir,'original',file));
    const options={...(await prettier.resolveConfig(path.join(repo,file))),filepath:path.join(repo,file)};
    assert(await prettier.check(fixed,options),'format not stable: '+file);
    const compilerOptions={module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2021};
    const oldJs=ts.transpileModule(old,{compilerOptions,fileName:file}).outputText,fixedJs=ts.transpileModule(fixed,{compilerOptions,fileName:file}).outputText;
    if(syntax(fixedJs,file+'.js')!==syntax(oldJs,file+'.js'))throw Error('runtime AST differs from verified PDF source: '+file);
    if(file.includes('enterprise'))assert(fixed.includes('function ltr(value: unknown)'),'minimal shared helper contract');
    files.push({path:file,baseSha256:sha(base),pdfVerifiedSourceSha256:sha(old),finalSha256:sha(fixed),prettierStable:true,emittedRuntimeAstIdentical:true});
  }
  const typeProof=JSON.parse(fs.readFileSync(stem+'.type-check.actual.json'));
  assert(typeProof.passed&&typeProof.originalDiagnostics[0].code===2345&&typeProof.minimumContractControlDiagnostics.length===0);
  const receipt={kind:'Reports-minimum-type-and-format-qualification',passed:true,files,typescriptVersion:ts.version,prettierVersion:require('prettier/package.json').version,prettierConfigSha256:sha(fs.readFileSync(path.join(repo,'prettier.config.mjs'))),typeProofSha256:sha(fs.readFileSync(stem+'.type-check.actual.json')),runtimeBehavior:'Emitted runtime AST identical after transparent parentheses normalization; all literal values, operators, calls and optional-chain flags retained. Sources match verified actual PDF behavior; only helper type and formatting differ.',browserLaunches:0,databaseQueries:0,runtimeEffects:0,pdfRenders:0,rssMiB:Math.ceil(process.memoryUsage().rss/1048576)};
  fs.writeFileSync(stem+'.qualification.actual.json',JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify({passed:true,emittedRuntimeAstIdentical:true,files:files.map(f=>({path:f.path,sha256:f.finalSha256})),rssMiB:receipt.rssMiB}));
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
