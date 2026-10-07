const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const clientId = 'n100-local-ai-gated-community';
const root = 'E:/Quadbridge/Veyviz/AI_MOCKS/testing_v2';
const manifestPath = path.join(root,'run-manifest.json');
const manifestBytes = fs.readFileSync(manifestPath);
const manifest = JSON.parse(manifestBytes);
assert(manifest && typeof manifest === 'object');
const retained = JSON.parse(fs.readFileSync(path.resolve(__dirname,'../signin-continuation/observation.json')));
assert.equal(retained.lprClientId,clientId);
assert.equal(retained.certificateState,'Certificate active');
const receipt = {
  at:new Date().toISOString(),clientId,kind:'bounded-offline-custody-pointer-read',
  selectedManifestPath:manifestPath,selectedManifestSHA256:crypto.createHash('sha256').update(manifestBytes).digest('hex'),
  selectedManifestHasExactClientId:manifestBytes.includes(Buffer.from(clientId)),
  selectedManifestTopLevelKeys:Object.keys(manifest),
  certificatePath:null,privateKeyPath:null,certificateRead:false,privateKeyRead:false,
  certificateFingerprint:null,certificateSerial:null,certificateClientIdVerified:false,
  privateKeyExists:null,inMemoryPairMatch:null,retainedActiveCertificateIdentifierAvailable:false,
  currentCameraScopeQualified:false,browserStarted:false,serverStarted:false,
  secretDirectoryContentsScanned:false,privateKeyBytesPrinted:false,remoteWrites:0,
  requiredInput:'Exact existing N100 execution profile or certificate/key path pointers, plus active registry serial/fingerprint.'
};
const secureReceipt='C:/secure/recordings-independent-20261007-n100-privatecustody-offline.json';
fs.writeFileSync(secureReceipt,JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
const publicResult={...receipt};
delete publicResult.selectedManifestPath;
publicResult.secureReceiptReference=path.basename(secureReceipt);
publicResult.privateCustodyQualified=false;
fs.writeFileSync(path.join(__dirname,'observation.json'),JSON.stringify(publicResult,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({ok:true,selectedManifestHasExactClientId:receipt.selectedManifestHasExactClientId,privateCustodyQualified:false,certificateRead:false,privateKeyRead:false,retainedActiveCertificateIdentifierAvailable:false,currentCameraScopeQualified:false,remoteWrites:0}));
