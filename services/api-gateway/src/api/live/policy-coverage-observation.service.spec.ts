import {of} from 'rxjs';
import {LiveControlClient} from './live-control.client';
import {PolicyCoverageObservationService} from './policy-coverage-observation.service';
import * as policies from '../../common/runtime-config-stream-policy';
/** Current owner transports are explicit fixtures; this suite does not prove MediaMTX health. */
describe('narrow owner-resolved stream observation',()=>{
 let owner:PolicyCoverageObservationService,live:LiveControlClient,rows:Record<string,unknown>[],camera:Record<string,unknown>;
 const input={version:1,tenantId:'tenant-a',registryId:'registry-a',expectedStreamPolicyVersion:7},path='tenants/tenant-a/agents/connector-a/short-a/sd';
 const priorToken=process.env.INTERNAL_SERVICE_TOKEN,priorFile=process.env.INTERNAL_SERVICE_TOKEN_FILE;
 beforeEach(()=>{process.env.INTERNAL_SERVICE_TOKEN='fixture-token';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
   live=new LiveControlClient();jest.spyOn(live,'readiness').mockResolvedValue({readyPaths:[],detailsByPath:{},controlUnavailable:false});
   owner=new PolicyCoverageObservationService(live);camera={id:'registry-a',tenantId:'tenant-a',cameraId:'short-a',agentId:'connector-a',siteId:'site-a',permitted:true};
   Reflect.set(owner,'topology',{send:()=>of({tenantId:'tenant-a',items:[camera]}),close:()=>undefined});
   rows=[{tenantId:'tenant-a',cameraRecordId:'registry-a',cameraId:'short-a',agentId:'connector-a',sdEnabled:true,sdCloudEnabled:true,sdMode:'always',version:7,publication:{status:'published'}}];
   jest.spyOn(policies,'listAuthoritativeStreamPolicies').mockImplementation(async()=>rows);
 });
 afterEach(()=>{owner.onModuleDestroy();jest.restoreAllMocks();if(priorToken===undefined)delete process.env.INTERNAL_SERVICE_TOKEN;else process.env.INTERNAL_SERVICE_TOKEN=priorToken;if(priorFile===undefined)delete process.env.INTERNAL_SERVICE_TOKEN_FILE;else process.env.INTERNAL_SERVICE_TOKEN_FILE=priorFile;});
 it('observes only a canonical continuously-published SD path, never caller path or HD demand',async()=>{
   expect(await owner.observe(input)).toMatchObject({state:'not_ready',scope:{registryId:'registry-a',streamPolicyVersion:7,expectedPublishing:'continuous'}});expect(live.readiness).toHaveBeenCalledWith([path]);
   jest.mocked(live.readiness).mockResolvedValue({readyPaths:[path],detailsByPath:{},controlUnavailable:false});expect((await owner.observe(input)).state).toBe('ready');
   await expect(owner.observe({...input,path:'tenants/foreign/agents/connector-a/short-a/sd'})).rejects.toThrow();
 });
 it.each(['foreign_tenant','foreign_camera','disabled','on_demand','cloud_off','pending','old_version','nested_mirror'] as const)('holds %s before consulting stream absence',async kind=>{
   if(kind==='foreign_tenant')camera.tenantId='foreign';if(kind==='foreign_camera')rows[0].cameraId='other';if(kind==='disabled')camera.permitted=false;
   if(kind==='on_demand')rows[0].sdMode='on_demand';if(kind==='cloud_off')rows[0].sdCloudEnabled=false;if(kind==='pending')rows[0].publication={status:'pending'};if(kind==='old_version')rows[0].version=6;
   if(kind==='nested_mirror')rows=[{id:'registry-a',streamPolicy:{sdEnabled:true,sdMode:'always',version:7}}];
   expect((await owner.observe(input)).state).toBe('unknown');expect(live.readiness).not.toHaveBeenCalled();
 });
 it('holds control failure and configuration revision races rather than converting either to loss',async()=>{
   jest.mocked(live.readiness).mockResolvedValue({readyPaths:[],detailsByPath:{},controlUnavailable:true});expect((await owner.observe(input)).state).toBe('unknown');
   jest.mocked(live.readiness).mockImplementation(async()=>{rows=[{...rows[0],version:8}];return {readyPaths:[],detailsByPath:{},controlUnavailable:false};});
   expect((await owner.observe(input)).state).toBe('unknown');
 });
});
