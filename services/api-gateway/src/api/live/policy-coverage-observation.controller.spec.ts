import type {ExecutionContext} from '@nestjs/common';
import {PolicyCoverageObservationGuard} from './policy-coverage-observation.controller';
describe('private exact coverage observation scope',()=>{
 const original=process.env.INTERNAL_SERVICE_TOKEN;
 beforeEach(()=>{process.env.INTERNAL_SERVICE_TOKEN='fixture-private-token';});
 afterAll(()=>{if(original===undefined)delete process.env.INTERNAL_SERVICE_TOKEN;else process.env.INTERNAL_SERVICE_TOKEN=original;});
 const context=(changes:Record<string,unknown>={})=>({switchToHttp:()=>({getRequest:()=>({method:'POST',path:'/internal/policy-coverage/observe',query:{},headers:{'x-internal-token':'fixture-private-token'},...changes})})}) as unknown as ExecutionContext;
 it('accepts only the authenticated exact read-only endpoint',()=>expect(new PolicyCoverageObservationGuard().canActivate(context())).toBe(true));
 it.each([{method:'GET'},{path:'/internal/policy-coverage/observe/other'},{query:{registryId:'caller-override'}}])('rejects altered transport scope %j',change=>expect(()=>new PolicyCoverageObservationGuard().canActivate(context(change))).toThrow('coverage_observation_scope_denied'));
 it('rejects a wrong internal token inside the allowed endpoint',()=>expect(()=>new PolicyCoverageObservationGuard().canActivate(context({headers:{'x-internal-token':'wrong'}}))).toThrow('internal service token required'));
});
