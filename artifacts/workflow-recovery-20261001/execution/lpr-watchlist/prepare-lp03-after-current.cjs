'use strict';
const fs=require('node:fs');
const build=fs.readFileSync('apps/web/.next/BUILD_ID','utf8').trim();
if(build!=='48f2KkSWM-nEEIJr7ygqm')throw Error('Only reviewed shared Web build permitted');
for(const mode of ['fresh-confirmation','uncertainty']) {
 const source='lp03-'+mode+'-';
 const target='lp03-'+mode+'-after-';
 const original=fs.readFileSync(__dirname+'/'+source+'connected.cjs','utf8');
 if(!original.includes('"-ppe_jK42AXphvtb64TT5"'))throw Error('Known reviewed old build pin absent');
 const driver=original.replaceAll(source,target).replace('"-ppe_jK42AXphvtb64TT5"',JSON.stringify(build));
 fs.writeFileSync(__dirname+'/'+target+'connected.cjs',driver);
 fs.copyFileSync(__dirname+'/'+source+'browser.cjs',__dirname+'/'+target+'browser.cjs');
}
console.log('NEW LP03 after drivers: reviewed Web build only; original scripts/receipts and exact oracles retained.');
