import {Module} from '@nestjs/common';
import {AnalyticsRuntimeModule} from './analytics-runtime.module';
import {MeasurementRuleReadbackController} from '../services/measurement-rule-readback.controller';
/** Internal reads only; no publisher write, policy authorization or provider effects. */
@Module({imports:[AnalyticsRuntimeModule],controllers:[MeasurementRuleReadbackController]})
export class MeasurementRuleReadbackModule{}
