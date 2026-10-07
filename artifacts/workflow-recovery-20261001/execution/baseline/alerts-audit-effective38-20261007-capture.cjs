const fs=require('node:fs'),cp=require('node:child_process'),assert=require('node:assert/strict'),path=require('node:path');
const base=__dirname,prefix='alerts-audit-effective38-20261007-',context='gke_veyviz-staging_asia-south1-b_veyviz-staging-gke-asia-south1',namespace='veyviz-staging';
const run=(bin,args)=>{const r=cp.spawnSync(bin,args,{encoding:'utf8',windowsHide:true,timeout:60000,maxBuffer:8*1024*1024});assert.equal(r.status,0,`${bin} read-only inventory failed (${r.status})`);return JSON.parse(r.stdout);};
const values=run('helm',['get','values',namespace,'--namespace',namespace,'--kube-context',context,'--output','json']);
const status=run('helm',['status',namespace,'--namespace',namespace,'--kube-context',context,'--output','json']);
assert.equal(status.info.status,'deployed');assert.equal(Object.keys(values.images).length,38);
const workloads=run('kubectl',['--context',context,'get','deployments,statefulsets,daemonsets','--namespace',namespace,'-o','json']).items.map(x=>({kind:x.kind,name:x.metadata.name,containers:[...(x.spec.template.spec.initContainers??[]),...(x.spec.template.spec.containers??[])].map(c=>({name:c.name,image:c.image}))}));
for(const w of workloads)for(const c of w.containers){const key=c.image.split('@')[0].split('/').at(-1),v=values.images[key];assert(v&&c.image===`${v.repository}@${v.digest}`,`workload ${w.name}/${c.name} differs from Helm inventory`);}
const write=(name,x)=>fs.writeFileSync(path.join(base,prefix+name),JSON.stringify(x,null,2)+'\n',{flag:'wx'});
write('live-inventory.json',{images:values.images,revision:status.version});write('live-snapshot.json',{capturedUtc:new Date().toISOString(),namespace,context,helm:{status:status.info.status,revision:status.version},workloads});
console.log(JSON.stringify({revision:status.version,images:Object.keys(values.images).length,workloads:workloads.length,readOnly:true,secretValuesPrinted:false}));
