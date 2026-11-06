import {bindVisitRuntime,isVisitRuntimeCapability} from './visit-runtime-capability';
import {VisitRuntimeInstaller} from './visit-runtime-installer';

describe('visitor runtime composition',()=>{
  const previous=process.env.I3_VISIT_PATH_QUALIFIED;
  afterEach(()=>{if(previous===undefined)delete process.env.I3_VISIT_PATH_QUALIFIED;else process.env.I3_VISIT_PATH_QUALIFIED=previous;});
  it('exposes only the installed native and operation owner while qualified',()=>{
    delete process.env.I3_VISIT_PATH_QUALIFIED;
    const authority={},native={visitAuthorityInstalled:(value:unknown)=>value===authority,bindVisitOperation:()=>{},visitInputsFor:()=>{},refreshForVisitInSession:()=>{},assertVisitInSession:()=>{},predicateInputsFor:()=>{},predicateProofHashFor:()=>{},predicateProofsInSession:()=>{}},operations={nativeVisitOwner:native,nativeVisitOwnerIs(value:unknown){return this.nativeVisitOwner===value;},enrollVisit:()=>{},acquire:()=>{},consumeVisitInSession:()=>{},advanceVisitSlot:()=>{},clearUnenrolledVisitSlot:()=>{}};
    const capability=bindVisitRuntime(native as never,operations as never,authority as never);
    expect(isVisitRuntimeCapability(capability)).toBe(true);
    expect(capability.supportsVisitSource()).toBe(false);
    process.env.I3_VISIT_PATH_QUALIFIED='true';expect(capability.supportsVisitSource()).toBe(true);
    operations.nativeVisitOwner={...native,visitAuthorityInstalled:()=>false};expect(capability.supportsVisitSource()).toBe(false);
    expect(isVisitRuntimeCapability({supportsVisitSource:()=>true})).toBe(false);
    expect(()=>bindVisitRuntime(native as never,operations as never,authority as never)).toThrow('visit_runtime_composition_unavailable');
  });
  it('stays unavailable until the runtime installs a genuine capability',()=>{
    const authority={},operations={},native={visitAuthorityInstalled:(value:unknown)=>value===authority,bindVisitOperation:()=>{},visitInputsFor:()=>{},refreshForVisitInSession:()=>{},assertVisitInSession:()=>{},predicateInputsFor:()=>{},predicateProofHashFor:()=>{},predicateProofsInSession:()=>{}},registered={nativeVisitOwner:native,nativeVisitOwnerIs(value:unknown){return this.nativeVisitOwner===value;},enrollVisit:()=>{},acquire:()=>{},consumeVisitInSession:()=>{},advanceVisitSlot:()=>{},clearUnenrolledVisitSlot:()=>{}};
    const capability=bindVisitRuntime(native as never,registered as never,authority as never);
    const runtime={installVisitSourceOwner:jest.fn().mockReturnValue(capability)};
    const sources={bindVisitRuntime:jest.fn()};
    const installer=new VisitRuntimeInstaller(runtime as never,operations as never,authority as never,sources as never);
    expect(installer.current()).toBeUndefined();installer.onModuleInit();
    expect(sources.bindVisitRuntime).toHaveBeenCalledWith(runtime);expect(runtime.installVisitSourceOwner).toHaveBeenCalledWith(authority,operations);expect(installer.current()).toBe(capability);
    const forged=new VisitRuntimeInstaller({installVisitSourceOwner:()=>({supportsVisitSource:()=>true})} as never,operations as never,authority as never,sources as never);
    forged.onModuleInit();expect(forged.current()).toBeUndefined();
  });
});
