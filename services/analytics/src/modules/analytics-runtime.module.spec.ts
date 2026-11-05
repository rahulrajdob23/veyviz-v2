import {MODULE_METADATA} from '@nestjs/common/constants';
import {AnalyticsRuntimeModule} from './analytics-runtime.module';
import {PolicyCoverageDelivery} from '../services/policy-coverage-delivery';
import {PolicyCoverageImmutableController} from '../services/policy-coverage-immutable.controller';
it('registers immutable evidence reads and journal-backed delivery in the real Analytics module',()=>{
 expect(Reflect.getMetadata(MODULE_METADATA.CONTROLLERS,AnalyticsRuntimeModule)).toContain(PolicyCoverageImmutableController);
 expect(Reflect.getMetadata(MODULE_METADATA.PROVIDERS,AnalyticsRuntimeModule)).toContain(PolicyCoverageDelivery);
});
