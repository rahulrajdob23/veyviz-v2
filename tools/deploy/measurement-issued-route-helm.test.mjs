// Approved Cloud source checks only; renders both supported profiles against the sole staging values.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {spawnSync} from 'node:child_process';
import test from 'node:test';
import yaml from 'js-yaml';

const chart='deploy/helm/veyviz-hub',staging=`${chart}/veyviz-staging-premium-shared-cost.yaml`;
const render=profile=>{const result=spawnSync('helm',['template','d1-issued-route',chart,'--namespace','veyviz-staging','-f',`${chart}/values.yaml`,'-f',staging,
  '--set',`runtimeBundle.profile=${profile}`],{encoding:'utf8',maxBuffer:64*1024*1024});assert.equal(result.status,0,result.stderr);return yaml.loadAll(result.stdout).filter(Boolean);};
const resource=(docs,kind,name)=>{const value=docs.find(doc=>doc.kind===kind&&doc.metadata.name===name);assert(value,`${kind}/${name} missing`);return value;};
const selected=(selector,labels)=>Object.entries(selector?.matchLabels??{}).every(([key,value])=>labels[key]===value)&&
  (selector?.matchExpressions??[]).every(item=>item.operator==='In'?item.values.includes(labels[item.key]):item.operator==='NotIn'?!item.values.includes(labels[item.key]):
    item.operator==='Exists'?Object.hasOwn(labels,item.key):item.operator==='DoesNotExist'?!Object.hasOwn(labels,item.key):false);
const portMatches=(ports,port)=>!ports?.length||ports.some(value=>value.port===port&&(value.protocol??'TCP')==='TCP');
function networkAllows(docs,source,target,port){
  const labels=name=>resource(docs,'Deployment',name).spec.template.metadata.labels;
  const sourceLabels=labels(source),targetLabels=labels(target),policies=docs.filter(doc=>doc.kind==='NetworkPolicy');
  const side=(name,direction,local,remote)=>{const matching=policies.filter(policy=>selected(policy.spec.podSelector,local)&&
    (policy.spec.policyTypes??['Ingress',...(policy.spec.egress?['Egress']:[])]).includes(name));
    return !matching.length||matching.some(policy=>(policy.spec[direction]??[]).some(rule=>portMatches(rule.ports,port)&&
      (!(rule[direction==='ingress'?'from':'to'])||rule[direction==='ingress'?'from':'to'].some(peer=>!peer.ipBlock&&!peer.namespaceSelector&&selected(peer.podSelector,remote)))));};
  return side('Egress','egress',sourceLabels,targetLabels)&&side('Ingress','ingress',targetLabels,sourceLabels);
}
function validate(docs){
  const analytics=resource(docs,'Deployment','analytics-service'),lifecycle=resource(docs,'Deployment','redis-publisher-lifecycle-service');
  // Coverage reads add Gateway ingress; preserve Analytics' installed egress contract.
  assert.equal(docs.filter(doc=>doc.kind==='NetworkPolicy'&&selected(doc.spec.podSelector,analytics.spec.template.metadata.labels)&&
    (doc.spec.policyTypes??['Ingress',...(doc.spec.egress?['Egress']:[])]).includes('Egress')).length,0,'Coverage observation must not isolate Analytics egress');
  const mounts=(deployment,keys)=>{const env=deployment.spec.template.spec.containers[0].env??[];
    for(const key of keys){const entries=env.filter(value=>value.name===`${key}_FILE`);assert.equal(entries.length,1,`${key} dedicated file mount missing or duplicated`);
      assert.equal(entries[0].value,`/run/secrets/veyviz/${key}`);}
    assert(deployment.spec.template.spec.containers[0].volumeMounts.some(value=>value.mountPath==='/run/secrets/veyviz'&&value.readOnly===true));};
  mounts(analytics,['DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN','REDIS_PUBLISHER_LIFECYCLE_INTERNAL_SERVICE_TOKEN']);mounts(lifecycle,['DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN']);
  mounts(resource(docs,'Deployment','alerts-service'),['DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN']);
  const secrets=(name,keys)=>{const rows=yaml.load(resource(docs,'SecretProviderClass',name).spec.parameters.secrets);
    for(const key of keys){const values=rows.filter(value=>value.path===key);assert.equal(values.length,1,`${key} provider entry missing or duplicated`);
      assert.match(values[0].resourceName,new RegExp(`/secrets/veyviz-staging-premium-cell-${key.toLowerCase().replaceAll('_','-')}/versions/[^/]+$`));}
    assert(!rows.some(value=>value.path==='MEASUREMENT_PLAN_CONTROL_TOKEN'));};
  secrets('analytics-service-secret-manager-placeholder',['DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN','REDIS_PUBLISHER_LIFECYCLE_INTERNAL_SERVICE_TOKEN']);
  secrets('redis-publisher-lifecycle-service-secret-manager',['DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN']);
  secrets('alerts-service-secret-manager-placeholder',['DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN']);
  for(const [source,target,port] of [['api-gateway-core','redis-publisher-lifecycle-service',7013],['analytics-service','redis-publisher-lifecycle-service',7013],
    ['analytics-service','device-identity-service',7012],['redis-publisher-lifecycle-service','device-identity-service',7012],['device-identity-service','topology-service',7001]])
    assert(networkAllows(docs,source,target,port),`${source} -> ${target}:${port} denied`);
  const policy=resource(docs,'NetworkPolicy','measurement-issued-route-did-ingress');
  assert.deepEqual(policy.spec.ingress[0].ports,[{port:7012,protocol:'TCP'}]);
  assert.deepEqual(policy.spec.ingress[0].from.map(peer=>peer.podSelector.matchLabels['app.kubernetes.io/name']),['analytics-service','redis-publisher-lifecycle-service']);
  assert(policy.spec.ingress[0].from.every(peer=>!peer.ipBlock&&!peer.namespaceSelector));
}
for(const profile of ['default','cost-cell'])test(`D1 complete dedicated token and owner graph renders for staging ${profile}`,()=>{
  const docs=render(profile);validate(docs);
  assert(networkAllows(docs,'device-identity-service','alerts-service',7001));
  assert(!networkAllows(docs,'web','alerts-service',7001));
  assert(!networkAllows(docs,'device-identity-service','alerts-service',7012));
  const withoutDevice=structuredClone(docs),alertsIngress=resource(withoutDevice,'NetworkPolicy','alerts-ingress-boundary');
  for(const rule of alertsIngress.spec.ingress??[])if(rule.from)rule.from=rule.from.filter(peer=>peer.podSelector?.matchLabels?.['app.kubernetes.io/name']!=='device-identity-service');
  assert(!networkAllows(withoutDevice,'device-identity-service','alerts-service',7001));
  const noMount=structuredClone(docs),analytics=resource(noMount,'Deployment','analytics-service');
  analytics.spec.template.spec.containers[0].env=analytics.spec.template.spec.containers[0].env.filter(value=>value.name!=='DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE');
  assert.throws(()=>validate(noMount),/dedicated file mount/);
  const noSecret=structuredClone(docs),spc=resource(noSecret,'SecretProviderClass','redis-publisher-lifecycle-service-secret-manager');
  spc.spec.parameters.secrets=yaml.dump(yaml.load(spc.spec.parameters.secrets).filter(value=>value.path!=='DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN'));
  assert.throws(()=>validate(noSecret),/provider entry/);
  const noAlertsMount=structuredClone(docs),alerts=resource(noAlertsMount,'Deployment','alerts-service');
  alerts.spec.template.spec.containers[0].env=alerts.spec.template.spec.containers[0].env.filter(value=>value.name!=='DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE');
  assert.throws(()=>validate(noAlertsMount),/dedicated file mount/);
  const noAlertsSecret=structuredClone(docs),alertsSpc=resource(noAlertsSecret,'SecretProviderClass','alerts-service-secret-manager-placeholder');
  alertsSpc.spec.parameters.secrets=yaml.dump(yaml.load(alertsSpc.spec.parameters.secrets).filter(value=>value.path!=='DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN'));
  assert.throws(()=>validate(noAlertsSecret),/provider entry/);
  const noEgress=structuredClone(docs),boundary=resource(noEgress,'NetworkPolicy','redis-publisher-lifecycle-service-boundary');
  boundary.spec.egress=boundary.spec.egress.filter(rule=>!rule.ports?.some(value=>value.port===7012));
  assert(!networkAllows(noEgress,'redis-publisher-lifecycle-service','device-identity-service',7012));
});
test('staging grants only the two needed additional existing secret readers and registers the concrete runtime adapter',()=>{
  const config=JSON.parse(fs.readFileSync('deploy/config/tenants/veyviz-staging.premium-shared-cost.tfvars.json','utf8'));
  assert(config.secret_access_bindings['veyviz-staging-premium-cell-device-identity-internal-service-token'].includes('redis-publisher-lifecycle-service'));
  assert(config.secret_access_bindings['veyviz-staging-premium-cell-device-identity-internal-service-token'].includes('alerts-service'));
  assert(config.secret_access_bindings['veyviz-staging-premium-cell-redis-publisher-lifecycle-internal-service-token'].includes('analytics-service'));
  const runtime=fs.readFileSync('services/analytics/src/modules/analytics-runtime.module.ts','utf8');
  assert.match(runtime,/provide:MEASUREMENT_STREAM_AUTHORITY_PORTS,useExisting:MeasurementStreamAuthorityRuntimeClient/);
});
