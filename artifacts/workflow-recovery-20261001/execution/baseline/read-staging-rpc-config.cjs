const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const prefix = ['--context=gke_veyviz-staging_asia-south1-b_veyviz-staging-gke-asia-south1', '-n', 'veyviz-staging'];
function read(kind, name) {
  const r = spawnSync('kubectl', [...prefix, 'get', kind, name, '-o', 'json'], { encoding:'utf8', timeout:45000, maxBuffer:4*1024*1024 });
  if(r.status !== 0) throw new Error(`Cannot read ${kind}/${name}: exit ${r.status}`);
  return JSON.parse(r.stdout);
}
const keys = ['ANALYTICS_SERVICE_HOST','ANALYTICS_SERVICE_PORT','ANALYTICS_SERVICE_TLS_ENABLED','INTERNAL_SERVICE_TLS_ENABLED','ANALYTICS_HOST','ANALYTICS_PORT','PORT','REPORTS_SERVICE_TLS_ENABLED','ALERTS_SERVICE_HOST','ALERTS_SERVICE_PORT','ALERTS_SERVICE_TLS_ENABLED','ALERTS_HOST','ALERTS_PORT','TENANCY_SERVICE_HOST','TENANCY_SERVICE_PORT','TENANCY_SERVICE_TLS_ENABLED','GCS_REPORTS_BUCKET','GCS_PROJECT_ID'];
const result = ['reports-service','analytics-service','alerts-service'].map(name => {
  const dep = read('deployment',name);
  const ksa=dep.spec.template.spec.serviceAccountName;
  const gsa=ksa?read('serviceaccount',ksa).metadata.annotations?.['iam.gke.io/gcp-service-account']:undefined;
  return {name,serviceAccount:ksa,googleServiceAccount:gsa,containers:dep.spec.template.spec.containers.map(c => {
    const env={};
    for(const ref of c.envFrom||[]) if(ref.configMapRef) {
      const cm=read('configmap',ref.configMapRef.name);
      for(const key of keys) if(Object.hasOwn(cm.data||{},key)) env[key]=cm.data[key];
    }
    for(const item of c.env||[]) if(keys.includes(item.name)) env[item.name]=item.value ?? '[reference]';
    return {name:c.name,image:c.image,ports:c.ports,env};
  })};
});
fs.writeFileSync('artifacts/workflow-recovery-20261001/execution/baseline/staging-rpc-config.json', JSON.stringify(result,null,2));
console.log(JSON.stringify(result,null,2));
