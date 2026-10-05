'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const digest='sha256:f98632fcdbea7bedf10390b827932923376b37640c2db09cf567365620619a45';
const read=name=>JSON.parse(fs.readFileSync(path.join(__dirname,name),'utf8').replace(/^\uFEFF/,''));
const scanFile='customer-native-keycloak-prior-vulnerabilities-20260930.raw.json',sbomFile='customer-native-keycloak-prior-sbom-20260930.raw.json';
const scan=read(scanFile),sbom=read(sbomFile),all=[...scan.matches,...scan.ignoredMatches];
assert.equal(scan.source.target.manifestDigest,digest);
const packages=[['pcre2','10.40-6.el9'],['pcre2-syntax','10.40-6.el9'],['netty-handler','4.1.136.Final']];
for(const [name,version] of packages){assert(all.some(row=>row.artifact.name===name&&row.artifact.version===version));assert(sbom.components.some(row=>row.name===name&&row.version===version));}
const ids=['CVE-2026-89161','CVE-2026-86145','GHSA-c4c3-7fpv-j4q5'];
const findings=all.filter(row=>ids.includes(row.vulnerability.id)).map(row=>({id:row.vulnerability.id,package:row.artifact.name,version:row.artifact.version,severity:row.vulnerability.severity,fix:row.vulnerability.fix,ignored:scan.ignoredMatches.includes(row),appliedIgnoreRules:row.appliedIgnoreRules??[]}));
assert.equal(findings.length,5);assert(findings.some(row=>row.package==='netty-handler'&&row.severity==='Critical'&&row.fix.versions.includes('4.1.137.Final')));
const hashes=Object.fromEntries([scanFile,sbomFile].map(name=>[name,crypto.createHash('sha256').update(fs.readFileSync(path.join(__dirname,name))).digest('hex')]));
const proof={completed:true,kind:'independent_retained_scan_read_only_verification',digest,sourceUri:'gs://veyviz-staging-release-evidence/release-evidence/release-continuation-20260930/keycloak/',scanDatabaseBuilt:scan.descriptor.db.status.built,hashes,packages:packages.map(([name,version])=>({name,version})),findings,qualification:'Exact current image digest and packages verified against retained completed September 30 scan and SBOM. This is not an October 5 rescan or proof that the image is remediated. No scan/build/exception/signing/deployment was launched.'};
fs.writeFileSync(path.join(__dirname,'customer-native-keycloak-retained-scan-proof-20261005.json'),JSON.stringify(proof,null,2)+'\n');
console.log(JSON.stringify({completed:proof.completed,digest,packages:proof.packages,findings:findings.length,scanDatabaseBuilt:proof.scanDatabaseBuilt}));
