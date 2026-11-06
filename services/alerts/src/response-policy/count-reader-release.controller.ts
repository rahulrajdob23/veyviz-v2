import {Controller,Inject} from '@nestjs/common';
import {MessagePattern,Payload} from '@nestjs/microservices';
import {z} from 'zod';
import {CountReaderCompatibilityOwner} from './count-reader-compatibility.owner';
import {ConfiguredCountReaderReleaseAuthority,CountReaderReleaseRequestSchema} from './count-reader-release.authority';

export const D4_COUNT_READER_OWNER='D4_COUNT_READER_OWNER';
const envelope=CountReaderReleaseRequestSchema.innerType().extend({internalToken:z.string().min(1)}).strict();
/** Private release control only; the ordinary user API cannot supply a reader admission. */
@Controller()
export class CountReaderReleaseController{
  constructor(private readonly authority:ConfiguredCountReaderReleaseAuthority,@Inject(D4_COUNT_READER_OWNER) private readonly owner:CountReaderCompatibilityOwner){}
  @MessagePattern({cmd:'alerts.measurement-count.reader-release.v1'})
  async execute(@Payload() raw:unknown){
    const {internalToken,...request}=envelope.parse(raw),selected=this.authority.selected({request,internalToken});
    return {data:request.action==='admit'?await this.owner.admit(selected.input,selected.context):await this.owner.revoke(selected.input,selected.context)};
  }
}
