import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import {RedisMeasurementAssociationV1Schema,type RedisMeasurementAssociationV1} from '@veyviz/contracts/dist/redis-measurement-route-v1';
import {RedisAlertPublisherAssociationV1Schema,type RedisAlertPublisherAssociationV1} from '@veyviz/contracts/dist/redis-alert-publisher-mapping-v1';
import {Schema as MongoSchema} from 'mongoose';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import {
  REDIS_PUBLISHER_ALLOWED_STREAMS,
  REDIS_PUBLISHER_DEFAULT_COMMANDS,
  REDIS_PUBLISHER_GENERATION_PATTERN,
  RedisPublisherAllowedCommand,
  RedisPublisherAllowedStream,
  RedisPublisherStatus,
} from '@veyviz/shared/dist/domain/redis-publisher';

const MeasurementAssociationSchema=new MongoSchema({version:{type:Number,enum:[1],required:true,immutable:true},
  associationId:{type:String,required:true,immutable:true},serviceClientId:{type:String,required:true,immutable:true},
  producerGeneration:{type:String,required:true,immutable:true}},{_id:false,versionKey:false,strict:'throw'});
export function readRedisMeasurementAssociation(value:unknown){
  const plain=value&&typeof value==='object'&&'toObject' in value&&typeof value.toObject==='function'?value.toObject():value;
  return RedisMeasurementAssociationV1Schema.parse(plain);
}
const AlertAssociationSchema=new MongoSchema({version:{type:Number,enum:[1],required:true,immutable:true},
  associationId:{type:String,required:true,immutable:true},serviceClientId:{type:String,required:true,immutable:true},
  producerGeneration:{type:String,required:true,immutable:true},sourceStream:{type:String,enum:['analytics:stream'],required:true,immutable:true}},
  {_id:false,versionKey:false,strict:'throw'});
export function readRedisAlertAssociation(value:unknown){
  const plain=value&&typeof value==='object'&&'toObject' in value&&typeof value.toObject==='function'?value.toObject():value;
  return RedisAlertPublisherAssociationV1Schema.parse(plain);
}

@Schema({
  collection: 'redis_publisher_access',
  versionKey: false,
  timestamps: true,
})
export class RedisPublisherAccessEntity {
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true, immutable: true })
  publisherId!: string;

  @Prop({ required: true })
  displayName!: string;

  @Prop()
  vendor?: string;

  @Prop()
  owner?: string;

  @Prop()
  contactEmail?: string;

  @Prop()
  environment?: string;

  @Prop({ required: true, enum: ['active', 'revoked'], default: 'active' })
  status!: RedisPublisherStatus;

  @Prop({ required: true })
  username!: string;

  /** Missing legacy values are derived at read time; never mint a new value on hydration. */
  @Prop({ immutable: true, maxlength: 128, match: REDIS_PUBLISHER_GENERATION_PATTERN })
  producerGeneration?: string;

  @Prop({type:MeasurementAssociationSchema,immutable:true,default:undefined,validate:(value:unknown)=>{
    if(value===undefined)return true;try{readRedisMeasurementAssociation(value);return true;}catch{return false;}
  }})
  measurementAssociation?: RedisMeasurementAssociationV1;

  @Prop({type:AlertAssociationSchema,immutable:true,default:undefined,validate:(value:unknown)=>{
    if(value===undefined)return true;try{readRedisAlertAssociation(value);return true;}catch{return false;}
  }})
  alertAssociation?:RedisAlertPublisherAssociationV1;

  @Prop({ required: true })
  passwordSha256Hex!: string;

  @Prop({
    type: [String],
    required: true,
    enum: REDIS_PUBLISHER_ALLOWED_STREAMS,
  })
  allowedStreams!: RedisPublisherAllowedStream[];

  @Prop({
    type: [String],
    required: true,
    default: REDIS_PUBLISHER_DEFAULT_COMMANDS,
    enum: REDIS_PUBLISHER_DEFAULT_COMMANDS,
  })
  allowedCommands!: RedisPublisherAllowedCommand[];

  @Prop({ required: true, default: 0 })
  redisDb!: number;

  /**
   * Which stream-key shape this publisher writes to.
   * `v2` is `tenant:<tenantId>:publisher:<username>:<stream>`, which binds attribution to
   * the ACL user that owns the prefix. `v1` is the old `tenant:<tenantId>:<stream>`.
   * Rows written before WI-1 carry no value at all and are read as v1, so an existing
   * vendor keeps working until an operator cuts it over.
   */
  @Prop({ enum: ['v1', 'v2'], default: 'v2' })
  keySchema?: 'v1' | 'v2';

  @Prop()
  expiresAt?: Date;

  @Prop()
  createdBy?: string;

  @Prop()
  updatedBy?: string;

  @Prop()
  revokedAt?: Date;

  @Prop()
  revokedBy?: string;

  @Prop()
  lastRotatedAt?: Date;

  @Prop()
  lastRotatedBy?: string;
}

export const RedisPublisherAccessSchema = SchemaFactory.createForClass(RedisPublisherAccessEntity);

RedisPublisherAccessSchema.index({ tenantId: 1, publisherId: 1 }, { unique: true });
RedisPublisherAccessSchema.index({ username: 1 }, { unique: true });
RedisPublisherAccessSchema.index({ tenantId: 1, status: 1, updatedAt: -1 });
