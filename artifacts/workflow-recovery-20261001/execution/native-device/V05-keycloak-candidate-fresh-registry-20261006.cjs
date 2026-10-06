const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const base = __dirname;
const digest = 'sha256:6529db34610ce6328824218dce3bbe55c4ba4757bc5c8a09b5a4c746e28b6e9d';
const url = `https://quay.io/api/v1/repository/keycloak/keycloak/manifest/${digest}/security?vulnerabilities=true`;
(async () => {
  const r = await fetch(url, { signal: AbortSignal.timeout(20000) });
  const raw = await r.text();
  if (!r.ok) throw new Error(`Public inventory HTTP ${r.status}`);
  const data = JSON.parse(raw.replace(/^\uFEFF/, ''));
  const rawName = 'V05-keycloak-candidate-fresh-registry-20261006.raw.json';
  fs.writeFileSync(path.join(base, rawName), raw);
  const layers = data.data?.Layer?.Features || data.Layer?.Features || [];
  const selected = layers.filter(p => /netty-handler|bcprov|^pcre2(?:-syntax)?$/.test(p.Name || p.name || ''));
  const receipt = {
    capturedAt: new Date().toISOString(), source: url, publicHttpStatus: r.status,
    digest, scannerStatus: data.status, rawRef: rawName,
    rawSha256: crypto.createHash('sha256').update(raw).digest('hex'),
    layerKeys: Object.keys(data.data?.Layer || data.Layer || {}),
    packageInventory: selected.map(p => ({ name: p.Name, version: p.Version,
      vulnerabilities: (p.Vulnerabilities || []).map(v => ({id: v.Name, severity: v.Severity, fixedIn: v.FixedBy})) })),
    qualification: 'Fresh GET of vendor registry scanner inventory. No local scanner, derived-image SBOM, current Grype DB scan, signing, or actual 26.7.5 authentication runtime proof.'
  };
  fs.writeFileSync(path.join(base, 'V05-keycloak-candidate-fresh-registry-20261006.json'), JSON.stringify(receipt, null, 2) + '\n');
  console.log(JSON.stringify(receipt));
})().catch(e => { console.error(e.message); process.exitCode = 1; });
