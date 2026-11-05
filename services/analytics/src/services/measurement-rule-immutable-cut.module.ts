import {Controller,Module,UseFilters} from '@nestjs/common';
import {MessagePattern,Payload} from '@nestjs/microservices';
import {RuleImmutableOccurrenceReadV1Schema} from '@veyviz/contracts/dist/measurement-rule-immutable-cut-v1';
import {requireInternalServiceToken} from '../domains/internal-auth';
import {HttpRpcExceptionFilter} from '../http-rpc-exception.filter';
import {MeasurementRuleImmutableCutReader} from './measurement-rule-immutable-cut';

@Controller()
export class MeasurementRuleImmutableCutController{
  constructor(private readonly reader:MeasurementRuleImmutableCutReader){}
  @MessagePattern({cmd:'analytics.measurements.rule-immutable-occurrence.read.v1'})
  @UseFilters(HttpRpcExceptionFilter)
  read(@Payload() raw:unknown){
    const request=RuleImmutableOccurrenceReadV1Schema.parse(raw);requireInternalServiceToken(request,'analytics immutable occurrence');
    const {internalToken:_token,...scope}=request;return this.reader.read(scope);
  }
}

/** Root registers this module only with the matching qualified historical-pin consumer. */
@Module({controllers:[MeasurementRuleImmutableCutController],providers:[MeasurementRuleImmutableCutReader],exports:[MeasurementRuleImmutableCutReader]})
export class MeasurementRuleImmutableCutModule{}
