import { z } from 'zod';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import { RedisPublisherCreateFieldsSchema } from '@veyviz/shared/dist/domain/redis-publisher-input';
import { RedisAlertPublisherAttachV1Schema } from '@veyviz/contracts';
export const RedisPublisherCreateSchema=RedisPublisherCreateFieldsSchema.passthrough().superRefine((value,ctx)=>{
  for(const key of ['actorId','alertAssociation','associationId','producerGeneration','sourceStream','runtimeAvailable'])
    if((key==='actorId'||key==='alertAssociation'||value.alertServiceClientId!==undefined)&&Object.prototype.hasOwnProperty.call(value,key))
      ctx.addIssue({code:z.ZodIssueCode.custom,path:[key],message:'Owner metadata is not accepted'});
}).transform(value=>RedisPublisherCreateFieldsSchema.parse(value));

export const RedisPublisherAlertAttachSchema=RedisAlertPublisherAttachV1Schema;
export type RedisPublisherAlertAttachInput=z.infer<typeof RedisPublisherAlertAttachSchema>;

export type RedisPublisherCreateInput = z.infer<
  typeof RedisPublisherCreateSchema
>;
