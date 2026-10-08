import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const namespace = 'veyviz-staging';
const canonicalContext = 'gke_veyviz-staging_asia-south1-b_veyviz-staging-gke-asia-south1';
const container = 'reports-service';
const credentialRoots = [
  '/run/secrets/veyviz',
  '/run/internal-http-pki',
  '/var/run/secrets/kubernetes.io/serviceaccount',
];
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');

// Project metadata before it crosses kubectl's stdout: environment values are never requested.
const podTemplate = `{"name":{{printf "%q" .metadata.name}},"uid":{{printf "%q" .metadata.uid}},"namespace":{{printf "%q" .metadata.namespace}},"phase":{{printf "%q" .status.phase}},"serviceAccount":{{printf "%q" .spec.serviceAccountName}},"labels":{ {{range $k,$v:=.metadata.labels}}{{printf "%q" $k}}:{{printf "%q" $v}},{{end}}"_sentinel":""},"securityContext":{"runAsUser":{{if ne .spec.securityContext.runAsUser nil}}{{.spec.securityContext.runAsUser}}{{else}}null{{end}},"runAsGroup":{{if ne .spec.securityContext.runAsGroup nil}}{{.spec.securityContext.runAsGroup}}{{else}}null{{end}},"seccompType":{{if .spec.securityContext.seccompProfile}}{{printf "%q" .spec.securityContext.seccompProfile.type}}{{else}}null{{end}}},"container":{ {{range .spec.containers}}{{if eq .name "reports-service"}}"image":{{printf "%q" .image}},"securityContext":{"allowPrivilegeEscalation":{{if ne .securityContext.allowPrivilegeEscalation nil}}{{.securityContext.allowPrivilegeEscalation}}{{else}}null{{end}},"readOnlyRootFilesystem":{{if ne .securityContext.readOnlyRootFilesystem nil}}{{.securityContext.readOnlyRootFilesystem}}{{else}}null{{end}},"capabilitiesDrop":[null{{range .securityContext.capabilities.drop}},{{printf "%q" .}}{{end}}]},"environmentKeys":["_sentinel"{{range .env}},{{printf "%q" .name}}{{end}}],"mounts":[null{{range .volumeMounts}},{"name":{{printf "%q" .name}},"path":{{printf "%q" .mountPath}},"readOnly":{{if .readOnly}}true{{else}}false{{end}}}{{end}}]{{end}}{{end}}},"imageId":{{range .status.containerStatuses}}{{if eq .name "reports-service"}}{{printf "%q" .imageID}}{{end}}{{end}}}`;
export const podInventoryTemplate = `[null{{range .items}},${podTemplate}{{end}}]`;

// Runs under the actual pod principal. stat/access collect permission metadata, never file bytes.
export const runtimeCollector = `
const fs=require('node:fs'),crypto=require('node:crypto');
const roots=${JSON.stringify(credentialRoots)};
const metadata=path=>{try{const st=fs.statSync(path);let readable=false;try{fs.accessSync(path,fs.constants.R_OK);readable=true;}catch{}return{path,present:true,uid:st.uid,gid:st.gid,mode:st.mode&511,readable};}catch(e){return{path,present:false,errorCode:e.code};}};
const proc=pid=>{try{const base='/proc/'+pid,status=fs.readFileSync(base+'/status','utf8');const field=name=>status.split('\\n').find(line=>line.startsWith(name+':'))?.split(':').slice(1).join(':').trim();const ns=name=>{try{return fs.readlinkSync(base+'/ns/'+name);}catch{return null;}};return{pid,uid:Number(field('Uid')?.split(/\\s+/)[0]),gid:Number(field('Gid')?.split(/\\s+/)[0]),seccomp:Number(field('Seccomp')),seccompFilters:Number(field('Seccomp_filters')),noNewPrivs:Number(field('NoNewPrivs')),capEff:field('CapEff'),userNamespace:ns('user'),pidNamespace:ns('pid'),mountNamespace:ns('mnt'),networkNamespace:ns('net')};}catch(e){return{pid,errorCode:e.code};}};
const processes=[];for(const id of fs.readdirSync('/proc').filter(x=>/^\\d+$/.test(x))){try{const name=fs.readFileSync('/proc/'+id+'/comm','utf8').trim();if(/chrome|chromium|reports/i.test(name))processes.push({...proc(Number(id)),name});}catch{}}
const mountInfo=fs.readFileSync('/proc/self/mountinfo','utf8').split('\\n').map(line=>line.split(' '));
const credentialPaths=['/run/secrets/veyviz/INTERNAL_SERVICE_TOKEN','/run/secrets/veyviz/SMTP_USER','/run/secrets/veyviz/SMTP_PASS','/run/secrets/veyviz/REPORT_SUMMARY_LLM_API_KEY','/run/internal-http-pki/reports-service.key'];
let rendererSHA256=null;try{rendererSHA256=crypto.createHash('sha256').update(fs.readFileSync('/app/dist/services/reports/src/services/report-pdf.renderer.js')).digest('hex');}catch{}
console.log(JSON.stringify({uid:process.getuid(),gid:process.getgid(),environmentKeys:Object.keys(process.env).sort(),process:proc(process.pid),nativeProcesses:processes,credentialRoots:roots.map(metadata),credentialFiles:credentialPaths.map(metadata),mounts:mountInfo.filter(fields=>roots.includes(fields[4])).map(fields=>({path:fields[4],options:fields[5],filesystem:fields[fields.indexOf('-')+1]})),rendererSHA256,secretBytesRead:0,browserStarts:0,networkAttempts:0}));
`;

export function selectorMatches(selector, labels) {
  if (Object.entries(selector?.matchLabels ?? {}).some(([key, value]) => labels[key] !== value))
    return false;
  return (selector?.matchExpressions ?? []).every(({ key, operator, values = [] }) => {
    if (operator === 'In') return values.includes(labels[key]);
    if (operator === 'NotIn') return !values.includes(labels[key]);
    if (operator === 'Exists') return Object.hasOwn(labels, key);
    if (operator === 'DoesNotExist') return !Object.hasOwn(labels, key);
    throw new Error('Unsupported network policy selector operator');
  });
}

export function assessBoundary({
  pod,
  runtime,
  policies,
  expectedImage,
  serviceAccountBinding,
  expectedServiceAccountBinding,
}) {
  const failures = [];
  const gaps = [];
  if (
    pod.namespace !== namespace ||
    pod.serviceAccount !== container ||
    pod.labels['app.kubernetes.io/name'] !== container
  )
    failures.push('Reports principal does not match the canonical deployed workload');
  const digest = expectedImage.split('@')[1];
  if (pod.container.image !== expectedImage || !pod.imageId.endsWith(digest))
    failures.push('Pod/runtime image does not match the exact admitted digest');
  if (runtime.uid !== 10001) failures.push('Actual Reports UID is not 10001');
  if (runtime.secretBytesRead !== 0 || runtime.browserStarts !== 0 || runtime.networkAttempts !== 0)
    failures.push('Read-only metadata collection exceeded its effect boundary');
  if (
    runtime.process.noNewPrivs !== 1 ||
    runtime.process.seccomp !== 2 ||
    runtime.process.capEff !== '0000000000000000'
  )
    failures.push('Effective container process security is weaker than the declared profile');
  if (!serviceAccountBinding) gaps.push('Workload identity principal binding is unavailable');
  if (!expectedServiceAccountBinding)
    gaps.push('Workload identity binding is observed only; the expected GSA is not pinned');
  else if (serviceAccountBinding !== expectedServiceAccountBinding)
    failures.push('Observed workload identity binding differs from the admitted GSA');
  if (!runtime.rendererSHA256) gaps.push('Exact compiled renderer hash is unavailable');
  for (const root of credentialRoots.slice(0, 2)) {
    if (
      !pod.container.mounts.some((mount) => mount.path === root && mount.readOnly) ||
      !runtime.mounts.some((mount) => mount.path === root)
    )
      gaps.push(`Actual source-bound credential mount is unproved: ${root}`);
  }
  const selectedEgressPolicies = policies.filter(
    (policy) =>
      selectorMatches(policy.spec.podSelector, pod.labels) &&
      (policy.spec.policyTypes ?? ['Ingress']).includes('Egress'),
  );
  gaps.push('Native renderer/browser environment key isolation has not been observed');
  gaps.push(
    'Native credential access denial has not been proved; application stat/access metadata is not a browser access test',
  );
  gaps.push(
    'Native sandbox process/launch controls require a separately admitted browser observation',
  );
  gaps.push(
    'Effective native egress denial is unproved; selected pod policies are declarations, not per-process enforcement evidence',
  );
  return {
    status: failures.length ? 'failed' : 'blocked',
    failures,
    gaps,
    principal: {
      namespace: pod.namespace,
      serviceAccount: pod.serviceAccount,
      serviceAccountBinding,
      podUid: pod.uid,
      image: expectedImage,
      uid: runtime.uid,
      gid: runtime.gid,
    },
    principalBindingVerified: Boolean(
      expectedServiceAccountBinding && serviceAccountBinding === expectedServiceAccountBinding,
    ),
    rendererSHA256: runtime.rendererSHA256,
    selectedEgressPolicies: selectedEgressPolicies.map((policy) => ({
      name: policy.metadata.name,
      egress: policy.spec.egress ?? [],
    })),
    nativeCredentialIsolationVerified: false,
    effectiveNativeEgressVerified: false,
    nativeSandboxVerified: false,
    stagingEquivalenceVerified: false,
    nativeContainmentAccepted: false,
    effects: {
      secretBytesRead: runtime.secretBytesRead,
      browserStarts: runtime.browserStarts,
      networkAttempts: runtime.networkAttempts,
    },
  };
}

export function validateAdmission(admission, expected) {
  if (admission.rootAdmitted !== true || admission.purpose !== 'reports-native-principal-metadata')
    throw new Error('Fresh root metadata admission is required');
  for (const key of ['context', 'pod', 'image', 'collectorSHA256'])
    if (admission[key] !== expected[key]) throw new Error(`Admission mismatch: ${key}`);
  if (
    admission.context !== canonicalContext ||
    admission.namespace !== namespace ||
    admission.container !== container ||
    admission.secretBytesRead !== 0 ||
    admission.browserLimit !== 0 ||
    admission.networkAttemptLimit !== 0 ||
    admission.automaticRetry !== false ||
    Date.parse(admission.expiresAt) <= Date.now() ||
    !Number.isFinite(Date.parse(admission.expiresAt))
  )
    throw new Error('Metadata admission is expired or exceeds its read-only scope');
}

export function collectBoundary(
  { context, podName, image, output, admissionPath },
  invoke = spawnSync,
) {
  if (
    context !== canonicalContext ||
    !/^[a-z0-9][a-z0-9.-]+$/.test(podName ?? '') ||
    !/^asia-south1-docker\.pkg\.dev\/veyviz-staging\/veyviz\/reports-service@sha256:[a-f0-9]{64}$/.test(
      image ?? '',
    )
  )
    throw new Error('Canonical staging context, Reports pod and exact digest are required');
  const collectorSHA256 = sha(readFileSync(new URL(import.meta.url)));
  const admission = JSON.parse(readFileSync(admissionPath, 'utf8'));
  validateAdmission(admission, { context, pod: podName, image, collectorSHA256 });
  const run = (args) => {
    if (Date.parse(admission.expiresAt) <= Date.now())
      throw new Error('Metadata admission expired during collection');
    const result = invoke('kubectl', ['--context', context, '--namespace', namespace, ...args], {
      encoding: 'utf8',
      timeout: 15000,
      maxBuffer: 2 * 1024 * 1024,
      windowsHide: true,
      shell: false,
    });
    if (result.error || result.status !== 0) throw new Error('kubectl read-only collection failed');
    return result.stdout.trim();
  };
  const pod = JSON.parse(run(['get', 'pod', podName, '-o', `go-template=${podTemplate}`]));
  if (pod.uid !== admission.podUid) throw new Error('Admitted pod was replaced');
  delete pod.labels._sentinel;
  pod.container.environmentKeys = pod.container.environmentKeys.filter(
    (key) => key !== '_sentinel',
  );
  pod.container.mounts = pod.container.mounts.filter(Boolean);
  if (pod.serviceAccount !== container || pod.container.image !== image)
    throw new Error('Actual workload differs from the admitted Reports principal/image');
  const serviceAccountBinding = run([
    'get',
    'serviceaccount',
    container,
    '-o',
    'jsonpath={.metadata.annotations.iam\\.gke\\.io/gcp-service-account}',
  ]);
  const policies = JSON.parse(run(['get', 'networkpolicy', '-o', 'json'])).items.map((policy) => ({
    metadata: { name: policy.metadata.name },
    spec: policy.spec,
  }));
  const runtime = JSON.parse(
    run(['exec', podName, '-c', container, '--', 'node', '-e', runtimeCollector]),
  );
  if (run(['get', 'pod', podName, '-o', 'jsonpath={.metadata.uid}']) !== pod.uid)
    throw new Error('Reports pod was replaced during collection');
  const assessment = assessBoundary({
    pod,
    runtime,
    policies,
    expectedImage: image,
    serviceAccountBinding,
    expectedServiceAccountBinding: admission.expectedServiceAccountBinding,
  });
  const receipt = {
    version: 1,
    observedAt: new Date().toISOString(),
    collectorSHA256,
    admissionSHA256: sha(readFileSync(admissionPath)),
    assessment,
    pod,
    runtime,
  };
  writeFileSync(output, JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
  return assessment;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const { values } = parseArgs({
      options: {
        context: { type: 'string' },
        pod: { type: 'string' },
        image: { type: 'string' },
        output: { type: 'string' },
        admission: { type: 'string' },
      },
    });
    const assessment = collectBoundary({
      context: values.context,
      podName: values.pod,
      image: values.image,
      output: values.output,
      admissionPath: values.admission,
    });
    console.log(JSON.stringify(assessment));
    process.exitCode = assessment.status === 'failed' ? 1 : 2;
  } catch (error) {
    console.error(
      JSON.stringify({ status: 'blocked', errorCode: error.code ?? 'boundary_collection_refused' }),
    );
    process.exitCode = 2;
  }
}
