import {CameraRegistryCursor,type CameraRegistryCursorScope} from './camera-registry-cursor';

const scope:CameraRegistryCursorScope={tenantId:'tenant-a',siteId:'site-a',principalType:'user',principalIds:['viewer','group-a'],
  permissionId:'camera.streams.read',sourceIp:'198.51.100.1'};
const deniedRawId='denied-camera-raw-private-id-1000';
describe('opaque camera registry continuation',()=>{
  const initial=Date.UTC(2026,10,4,10);
  let now:number;
  const first=()=>new CameraRegistryCursor(()=>'fixture-existing-internal-token',()=>now);
  beforeEach(()=>{now=initial;});
  it('hides a denied raw position and continues across independently initialized instances',()=>{
    const token=first().seal(scope,deniedRawId),bytes=Buffer.from(token,'base64url');
    expect(bytes.includes(Buffer.from(deniedRawId))).toBe(false);
    expect(()=>JSON.parse(bytes.toString('utf8'))).toThrow();
    expect(first().open({...scope,principalIds:['group-a','viewer','viewer']},token)).toBe(deniedRawId);
    expect(first().seal(scope,deniedRawId)).not.toBe(token);
  });
  it.each([
    {tenantId:'tenant-b'},{siteId:'site-b'},{principalIds:['other-viewer']},{principalType:'client' as const},
    {permissionId:'camera.registry.read'},{sourceIp:'198.51.100.2'},
  ])('rejects a different authenticated context: %j',changed=>{
    const token=first().seal(scope,deniedRawId);
    expect(()=>first().open({...scope,...changed},token)).toThrow('camera page cursor is invalid');
  });
  it('rejects altered ciphertext, IV, tag, key, noncanonical encoding and plaintext legacy tokens',()=>{
    const owner=first(),token=owner.seal(scope,deniedRawId),bytes=Buffer.from(token,'base64url');
    for(const offset of [0,1,13,29,bytes.length-1]){
      const altered=Buffer.from(bytes);altered[offset]^=1;
      expect(()=>owner.open(scope,altered.toString('base64url'))).toThrow('camera page cursor is invalid');
    }
    expect(()=>new CameraRegistryCursor(()=>'different-fixture-token',()=>now).open(scope,token)).toThrow('camera page cursor is invalid');
    for(const invalid of [token+'=',token.slice(0,-1),Buffer.from(JSON.stringify([scope.tenantId,scope.siteId,deniedRawId])).toString('base64url'),'a'.repeat(4097)])
      expect(()=>owner.open(scope,invalid)).toThrow('camera page cursor is invalid');
  });
  it('expires at its bounded lifetime and rejects a far-future issuer clock',()=>{
    const owner=first(),token=owner.seal(scope,deniedRawId);
    now=initial+15*60_000-1;expect(owner.open(scope,token)).toBe(deniedRawId);
    now++;expect(()=>owner.open(scope,token)).toThrow('camera page cursor is invalid');
    now=initial;const future=new CameraRegistryCursor(()=>'fixture-existing-internal-token',()=>initial+5001).seal(scope,deniedRawId);
    expect(()=>owner.open(scope,future)).toThrow('camera page cursor is invalid');
  });
});
