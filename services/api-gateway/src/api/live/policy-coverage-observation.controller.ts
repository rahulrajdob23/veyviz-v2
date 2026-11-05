import {Body,Controller,Post,UseGuards,Injectable,ForbiddenException,type ExecutionContext} from '@nestjs/common';
import {InternalServiceGuard} from '../../auth/internal-service.guard';
import {PolicyCoverageObservationService} from './policy-coverage-observation.service';
@Injectable()
export class PolicyCoverageObservationGuard extends InternalServiceGuard{
  canActivate(context:ExecutionContext){const req=context.switchToHttp().getRequest<{method:string;path:string;query:Record<string,unknown>}>();
    if(req.method!=='POST'||req.path!=='/internal/policy-coverage/observe'||Object.keys(req.query??{}).length)throw new ForbiddenException('coverage_observation_scope_denied');
    return super.canActivate(context);}
}
@Controller('internal/policy-coverage')
@UseGuards(PolicyCoverageObservationGuard)
export class PolicyCoverageObservationController{
  constructor(private readonly owner:PolicyCoverageObservationService){}
  @Post('observe') observe(@Body() body:unknown){return this.owner.observe(body);}
}
