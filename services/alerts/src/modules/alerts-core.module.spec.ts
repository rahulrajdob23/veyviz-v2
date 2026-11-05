import {MODULE_METADATA} from '@nestjs/common/constants';
import {AlertsCoreModule} from './alerts-core.module';
import {HealthCoverageCreateController} from '../notification-decisions/health-coverage-create.controller';
import {HealthCoverageEvidenceController} from '../notification-decisions/health-coverage-evidence.controller';
import {HealthCoverageLifecycleController} from '../notification-decisions/health-coverage-lifecycle.controller';
import {HealthCoverageEvaluationDispatcher} from '../notification-decisions/health-coverage-evaluation-dispatcher';
import {ResponsePolicyStaffOutboxDispatcher} from '../response-policy/response-policy-staff-outbox-dispatcher';
describe('connected Alerts owner registration',()=>{
 it('mounts private source owners and the actual durable dispatchers',()=>{
  const controllers=Reflect.getMetadata(MODULE_METADATA.CONTROLLERS,AlertsCoreModule);
  for(const controller of [HealthCoverageCreateController,HealthCoverageEvidenceController,HealthCoverageLifecycleController])expect(controllers).toContain(controller);
  const providers=Reflect.getMetadata(MODULE_METADATA.PROVIDERS,AlertsCoreModule);
  expect(providers).toContain(ResponsePolicyStaffOutboxDispatcher);
  expect(providers.some((value:unknown)=>!!value&&typeof value==='object'&&Reflect.get(value,'provide')===HealthCoverageEvaluationDispatcher)).toBe(true);
 });
});
