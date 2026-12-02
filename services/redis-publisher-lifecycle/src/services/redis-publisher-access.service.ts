import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createHash, randomBytes,randomUUID } from 'crypto';
import { readFile } from 'fs/promises';
import Redis from 'ioredis';
import type { Model } from 'mongoose';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import {
  REDIS_PUBLISHER_ALLOWED_STREAMS,
  REDIS_PUBLISHER_DEFAULT_COMMANDS,
  resolveRedisPublisherGeneration,
  RedisPublisherAccess,
  RedisPublisherAclFragment,
  RedisPublisherAllowedCommand,
  RedisPublisherAllowedStream,
  RedisPublisherCaCertificate,
  RedisPublisherCanaryResult,
  RedisPublisherCreateResponse,
  RedisPublisherHandoff,
  RedisPublisherLifecycleResponse,
  RedisPublisherRuntimeStatus,
  RedisPublisherRuntimeStatusCollection,
  RedisPublisherRotatePasswordResponse,
  RedisPublisherRuntimeRegistry,
} from '@veyviz/shared/dist/domain/redis-publisher';
import { RedisPublisherAccessEntity,readRedisMeasurementAssociation,readRedisAlertAssociation } from '../models/redis-publisher-access.model';
import { PolicyAuditClient } from './policy-audit.client';
import {MeasurementServiceClient as TenantServiceClientRegistry} from './measurement-service-client';
import {RedisAlertHumanAuthorizationClient} from './redis-alert-human-authorization.client';
import {RedisAlertPublisherCreateBodyV1Schema} from '@veyviz/shared/dist/domain/redis-publisher-input';
import {RedisMeasurementAssociationV1Schema,RedisMeasurementSourceV1Schema,RedisMeasurementRouteResultV1Schema} from '@veyviz/contracts/dist/redis-measurement-route-v1';
import {MEASUREMENT_V2_REDIS_STREAM} from '@veyviz/shared/dist/domain/redis-publisher';
import {RedisAlertPublisherAssociationV1Schema,RedisAlertPublisherAttachV1Schema,RedisAlertPublisherMappingRequestV1Schema,RedisAlertPublisherMappingResultV1Schema,RedisPublisherRenewExpiryV1Schema} from '@veyviz/contracts/dist/redis-alert-publisher-mapping-v1';

type RedisPublisherRecord = RedisPublisherAccessEntity & {
  createdAt?: Date;
  updatedAt?: Date;
};

/**
 * WI-1 key schema. Not in `@veyviz/shared` yet — see
 * `docs/platform/multi-tenant-provisioning/delivery/contract-requests/l5-1.md`.
 */
type RedisPublisherKeySchema = 'v1' | 'v2';

type RedisPublisherRuntimeRegistryWithRevision = RedisPublisherRuntimeRegistry & {
  data: RedisPublisherRuntimeRegistry['data'] & {
    revision: string;
    publishers: Array<
      RedisPublisherRuntimeRegistry['data']['publishers'][number] & {
        keySchema: RedisPublisherKeySchema;
      }
    >;
  };
};

type RedisPublisherHandoffWithKeySchema = RedisPublisherHandoff & {
  keySchema: RedisPublisherKeySchema;
};

const ALLOWED_STREAMS = new Set<string>(REDIS_PUBLISHER_ALLOWED_STREAMS);
/** New publishers are bound to the key from day one; only existing rows stay on v1. */
const DEFAULT_KEY_SCHEMA: RedisPublisherKeySchema = 'v2';
const DEFAULT_COMMANDS = [...REDIS_PUBLISHER_DEFAULT_COMMANDS];
const DEFAULT_REDIS_CA_CERT_FILE = '/run/internal-http-pki/internal-http-ca.crt';
const DEFAULT_REDIS_CA_CERT_FILENAME = 'veyviz-redis-ca.crt';
const MAX_CA_CERT_BYTES = 64 * 1024;
const MAX_EXPIRY_RENEWAL_MS = 2 * 60 * 60 * 1000;
/**
 * The bridge parses every ACL line against `/^redis_[a-z0-9_]{1,96}$/` and throws on the first
 * line that fails it, which aborts the whole reconciliation before stale users are disabled.
 * `redis_` (6) + 96 is 102 characters, and a username minted here must never exceed it.
 */
const MAX_REDIS_USERNAME_LENGTH = 102;
/** 64 random bits, minted once per publisher. See `toRedisUsername`. */
const REDIS_USERNAME_DISCRIMINATOR_BYTES = 8;
/**
 * `redis_` + base + `_` + discriminator + `_writer`, so the base gets what the fixed parts
 * leave: 102 - 6 - 1 - 16 - 7 = 72. `publisherId` may be 128 characters (the create DTO's cap),
 * so the base is truncated to fit; the discriminator, not the slug, carries uniqueness.
 */
const MAX_REDIS_USERNAME_BASE_LENGTH =
  MAX_REDIS_USERNAME_LENGTH -
  'redis_'.length -
  1 -
  REDIS_USERNAME_DISCRIMINATOR_BYTES * 2 -
  '_writer'.length;

@Injectable()
export class RedisPublisherAccessService {
  constructor(
    @InjectModel(RedisPublisherAccessEntity.name)
    private readonly model: Model<RedisPublisherAccessEntity>,
    private readonly audit: PolicyAuditClient,
    @Optional() private readonly tenantClients?:TenantServiceClientRegistry,
    @Optional() private readonly humanAuthorization?:RedisAlertHumanAuthorizationClient,
  ) {}

  async list(tenantId: string) {
    const rows = (await this.model
      .find({ tenantId: this.requireTenant(tenantId) })
      .sort({ displayName: 1, publisherId: 1 })
      .lean()
      .exec()) as RedisPublisherRecord[];
    return { data: rows.map((row) => this.toResponse(row)) };
  }

  async get(tenantId: string, publisherId: string): Promise<RedisPublisherLifecycleResponse> {
    const row = await this.requirePublisher(tenantId, publisherId);
    return { data: this.toResponse(row) };
  }

  async create(
    tenantId: string,
    body: Record<string, unknown>,
    actorId = 'system',
    humanBearer?: string,
    humanBodyHash?: string,
  ): Promise<RedisPublisherCreateResponse> {
    const resolvedTenantId = this.requireTenant(tenantId);
    const publisherId = this.requireNonEmptyString(body.publisherId, 'publisherId');
    const existing = await this.findPublisher(resolvedTenantId, publisherId);
    if (existing) {
      throw new ConflictException('redis publisher already exists');
    }

    const allowedStreams=this.normalizeAllowedStreams(body.allowedStreams),producerGeneration=`gen_${randomBytes(16).toString('hex')}`;
    if(body.measurementAssociation!==undefined)throw new BadRequestException('measurement association is assigned by the owner');
    if(body.alertAssociation!==undefined||body.actorId!==undefined||
      (body.alertServiceClientId!==undefined&&['associationId','producerGeneration','sourceStream','runtimeAvailable'].some(key=>Reflect.get(body,key)!==undefined)))
      throw new BadRequestException('publisher association is assigned by the owner');
    let measurementAssociation:RedisPublisherAccessEntity['measurementAssociation'];
    if(body.measurementServiceClientId!==undefined){
      if(!actorId?.trim()||actorId==='system'||!allowedStreams.includes(MEASUREMENT_V2_REDIS_STREAM))throw new BadRequestException('measurement association requires a named actor and measurement stream');
      const serviceClientId=this.requireNonEmptyString(body.measurementServiceClientId,'measurementServiceClientId');
      if(!this.tenantClients)throw new ServiceUnavailableException('measurement_service_client_unavailable');
      measurementAssociation=RedisMeasurementAssociationV1Schema.parse({version:1,associationId:`redis-measurement:${randomUUID()}`,serviceClientId,producerGeneration});
      await this.tenantClients.requireTenantClient(resolvedTenantId,serviceClientId);
    }
    let alertAssociation:RedisPublisherAccessEntity['alertAssociation'];
    if(body.alertServiceClientId!==undefined){
      const actor=this.requireAlertActor(actorId);
      void actor;
      if(!allowedStreams.includes('analytics:stream'))throw new BadRequestException('alert association requires analytics stream');
      const {serviceClientId}=RedisAlertPublisherAttachV1Schema.parse({serviceClientId:body.alertServiceClientId,expectedGeneration:producerGeneration});
      await this.requireAlertClient(resolvedTenantId,serviceClientId);
      const requireFresh=await this.requireHumanAuthorization('create',resolvedTenantId,publisherId,producerGeneration,serviceClientId,RedisAlertPublisherCreateBodyV1Schema.parse(body),humanBearer,actorId,humanBodyHash);
      await this.requireAlertClient(resolvedTenantId,serviceClientId);
      requireFresh();
      alertAssociation=RedisAlertPublisherAssociationV1Schema.parse({version:1,associationId:`redis-alert:${randomUUID()}`,serviceClientId,
        producerGeneration,sourceStream:'analytics:stream'});
    }

    const oneTimePassword = this.generatePassword();
    const passwordSha256Hex = this.hashRedisPassword(oneTimePassword);
    const now = new Date();
    const record = {
      tenantId: resolvedTenantId,
      publisherId,
      displayName: this.requireNonEmptyString(body.displayName, 'displayName'),
      vendor: this.optionalString(body.vendor),
      owner: this.optionalString(body.owner),
      contactEmail: this.optionalString(body.contactEmail),
      environment: this.optionalString(body.environment),
      status: 'active',
      username: this.toRedisUsername(resolvedTenantId, publisherId),
      producerGeneration,
      ...(measurementAssociation?{measurementAssociation}:{}),
      ...(alertAssociation?{alertAssociation}:{}),
      passwordSha256Hex,
      allowedStreams,
      allowedCommands: DEFAULT_COMMANDS,
      keySchema: DEFAULT_KEY_SCHEMA,
      redisDb: this.normalizeRedisDb(body.redisDb),
      expiresAt: this.optionalDate(body.expiresAt),
      createdBy: actorId,
      updatedBy: actorId,
      createdAt: now,
      updatedAt: now,
    };

    try {
      const created = (await this.model.create(record)) as RedisPublisherRecord;
      await this.auditLifecycle(resolvedTenantId, actorId, 'create', publisherId);
      return {
        data: {
          publisher: this.toResponse(created),
          oneTimePassword,
        },
      };
    } catch (error) {
      if (this.isDuplicateKeyError(error)) {
        throw new ConflictException('redis publisher already exists');
      }
      throw error;
    }
  }

  async resolveMeasurementRoute(raw:unknown){
    const source=RedisMeasurementSourceV1Schema.parse(raw),row=await this.requirePublisher(source.tenantId,source.publisherId);
    const association=RedisMeasurementAssociationV1Schema.safeParse(row.measurementAssociation);
    const expiry=row.expiresAt,invalidExpiry=expiry!==undefined&&expiry!==null&&!Number.isFinite(expiry instanceof Date?expiry.getTime():Date.parse(String(expiry)));
    if(row.status!=='active'||this.isExpired(row.expiresAt)||invalidExpiry||
      this.readKeySchema(row)!=='v2'||row.producerGeneration===undefined||!association.success||
      this.readProducerGeneration(row)!==source.producerGeneration||association.data.producerGeneration!==source.producerGeneration||
      !this.normalizeAllowedStreams(row.allowedStreams).includes(MEASUREMENT_V2_REDIS_STREAM)||
      this.toPublisherStreamKey(row,MEASUREMENT_V2_REDIS_STREAM)!==source.sourceStreamKey)throw new ServiceUnavailableException('issued_broker_mapping_unavailable');
    return RedisMeasurementRouteResultV1Schema.parse({data:{tenantId:row.tenantId,publisherId:association.data.serviceClientId,brokerPublisherId:row.publisherId,
      producerGeneration:source.producerGeneration,sourceStreamKey:source.sourceStreamKey,credentialRef:association.data.associationId}});
  }

  /** Identity observation only: no credential presentation, camera grant, or delivery admission. */
  async resolveAlertMapping(raw:unknown){
    const request=RedisAlertPublisherMappingRequestV1Schema.omit({internalToken:true}).parse(raw);
    const first=await this.findPublisher(request.tenantId,request.brokerPublisherId);
    const association=this.currentAlertAssociation(first,request.producerGeneration);
    if(!first||!Reflect.get(first,'_id')||this.toPublisherStreamKey(first,'analytics:stream')!==request.sourceStreamKey)throw this.alertMappingUnavailable();
    await this.requireAlertClient(request.tenantId,association.serviceClientId);
    const fresh=await this.findPublisher(request.tenantId,request.brokerPublisherId);
    const current=this.currentAlertAssociation(fresh,request.producerGeneration);
    if(!fresh||String(Reflect.get(first,'_id'))!==String(Reflect.get(fresh,'_id'))||first.username!==fresh.username||
      JSON.stringify(current)!==JSON.stringify(association)||this.toPublisherStreamKey(fresh,'analytics:stream')!==request.sourceStreamKey)
      throw this.alertMappingUnavailable();
    const mappingRevision=createHash('sha256').update(JSON.stringify(['redis-alert-publisher-mapping.v1',fresh.tenantId,fresh.publisherId,fresh.username,current])).digest('hex');
    return RedisAlertPublisherMappingResultV1Schema.parse({data:{tenantId:fresh.tenantId,brokerPublisherId:fresh.publisherId,username:fresh.username,
      producerGeneration:current.producerGeneration,sourceStream:current.sourceStream,sourceStreamKey:request.sourceStreamKey,
      serviceClientId:current.serviceClientId,associationId:current.associationId,mappingRevision,publisherStatus:'active',
      ...(fresh.expiresAt?{expiresAt:this.toIsoString(fresh.expiresAt)}:{}),disposition:'mapping_only',runtimeAvailable:false}});
  }

  async attachAlertAssociation(tenantId:string,publisherId:string,raw:unknown,actorId?:string,humanBearer?:string,humanBodyHash?:string){
    const actor=this.requireAlertActor(actorId),input=RedisAlertPublisherAttachV1Schema.parse(raw);
    const tenant=this.requireTenant(tenantId),publisher=this.requireNonEmptyString(publisherId,'publisherId');
    const first=await this.findPublisher(tenant,publisher);this.assertAlertPublisherCurrent(first,input.expectedGeneration);
    await this.requireAlertClient(tenant,input.serviceClientId);
    const requireFresh=await this.requireHumanAuthorization('attach',tenant,publisher,input.expectedGeneration,input.serviceClientId,input,humanBearer,actor,humanBodyHash);
    await this.requireAlertClient(tenant,input.serviceClientId);
    requireFresh();
    if(!first)throw this.alertMappingUnavailable();
    const rowId=Reflect.get(first,'_id');if(!rowId)throw this.alertMappingUnavailable();
    if(first.alertAssociation!==undefined){
      const existing=this.currentAlertAssociation(first,input.expectedGeneration);
      if(existing.serviceClientId!==input.serviceClientId)throw new ConflictException('redis_alert_mapping_conflict');
    }else{
      const association=RedisAlertPublisherAssociationV1Schema.parse({version:1,associationId:`redis-alert:${randomUUID()}`,
        serviceClientId:input.serviceClientId,producerGeneration:input.expectedGeneration,sourceStream:'analytics:stream'});
      // Native guarded CAS is required: Mongoose immutable paths strip an absent-field attachment.
      // Existing associations cannot be replaced, and _id fences delete/recreate races.
      await this.model.collection.updateOne({_id:rowId,tenantId:tenant,publisherId:publisher,producerGeneration:input.expectedGeneration,
        keySchema:'v2',status:'active',allowedStreams:'analytics:stream',alertAssociation:{$exists:false},
        $or:[{expiresAt:{$exists:false}},{expiresAt:null},{expiresAt:{$gt:new Date()}}]},
      {$set:{alertAssociation:association,updatedAt:new Date(),updatedBy:actor}},{upsert:false});
    }
    const fresh=await this.findPublisher(tenant,publisher);
    if(!fresh||String(Reflect.get(fresh,'_id'))!==String(rowId))throw this.alertMappingUnavailable();
    const saved=this.currentAlertAssociation(fresh,input.expectedGeneration);
    if(saved.serviceClientId!==input.serviceClientId)throw new ConflictException('redis_alert_mapping_conflict');
    await this.requireAlertClient(tenant,saved.serviceClientId);
    const confirmed=await this.findPublisher(tenant,publisher);
    if(!confirmed||String(Reflect.get(confirmed,'_id'))!==String(rowId)||
      JSON.stringify(this.currentAlertAssociation(confirmed,input.expectedGeneration))!==JSON.stringify(saved))throw this.alertMappingUnavailable();
    await this.auditLifecycle(tenant,actor,'attach-alert-mapping',publisher);
    return {data:this.toResponse(confirmed)};
  }

  private alertMappingUnavailable(){return new ServiceUnavailableException('redis_alert_mapping_unavailable');}
  private requireAlertActor(actorId:unknown){
    if(typeof actorId!=='string'||!actorId.trim()||actorId.length>200||actorId!==actorId.trim()||actorId.toLowerCase()==='system'||/[\u0000-\u001f\u007f]/u.test(actorId))
      throw new BadRequestException('named administrator required');
    return actorId;
  }
  private async requireAlertClient(tenantId:string,clientId:string){
    if(!this.tenantClients)throw this.alertMappingUnavailable();
    try{await this.tenantClients.requireTenantClient(tenantId,clientId);}catch{throw this.alertMappingUnavailable();}
  }
  private async requireHumanAuthorization(operation:'create'|'attach',tenantId:string,publisherId:string,producerGeneration:string,
    serviceClientId:string,body:unknown,bearer:unknown,actorId:string,expectedHash:unknown){
    if(!this.humanAuthorization)throw this.alertMappingUnavailable();
    const bodyHash=createHash('sha256').update(JSON.stringify(body)).digest('hex');
    if(expectedHash!==bodyHash)throw this.alertMappingUnavailable();
    return this.humanAuthorization.authorize({version:1,nonce:randomUUID(),operation,tenantId,publisherId,producerGeneration,
      serviceClientId,bodyHash},bearer,actorId);
  }
  private assertAlertPublisherCurrent(row:RedisPublisherRecord|null,generation:string){
    const expiry=row?.expiresAt,expiryMs=expiry instanceof Date?expiry.getTime():expiry?Date.parse(String(expiry)):undefined;
    if(!row||row.status!=='active'||row.keySchema!=='v2'||typeof row.producerGeneration!=='string'||row.producerGeneration!==generation||
      (expiryMs!==undefined&&(!Number.isFinite(expiryMs)||expiryMs<=Date.now()))||!this.normalizeAllowedStreams(row.allowedStreams).includes('analytics:stream'))
      throw this.alertMappingUnavailable();
  }
  private currentAlertAssociation(row:RedisPublisherRecord|null,generation:string){
    this.assertAlertPublisherCurrent(row,generation);
    const parsed=RedisAlertPublisherAssociationV1Schema.safeParse(row?.alertAssociation);
    if(!parsed.success||parsed.data.producerGeneration!==generation)throw this.alertMappingUnavailable();
    return parsed.data;
  }

  async rotatePassword(
    tenantId: string,
    publisherId: string,
    actorId = 'system',
  ): Promise<RedisPublisherRotatePasswordResponse> {
    const existing = await this.requirePublisher(tenantId, publisherId);
    const oneTimePassword = this.generatePassword();
    const now = new Date();
    const updated = (await this.model
      .findOneAndUpdate(
        { tenantId: existing.tenantId, publisherId: existing.publisherId },
        {
          $set: {
            passwordSha256Hex: this.hashRedisPassword(oneTimePassword),
            lastRotatedAt: now,
            lastRotatedBy: actorId,
            updatedAt: now,
            updatedBy: actorId,
          },
        },
        { new: true },
      )
      .lean()
      .exec()) as RedisPublisherRecord | null;
    if (!updated) {
      throw new NotFoundException('redis publisher not found');
    }
    await this.auditLifecycle(existing.tenantId, actorId, 'rotate-password', existing.publisherId);
    return {
      data: {
        publisher: this.toResponse(updated),
        oneTimePassword,
      },
    };
  }

  async revoke(
    tenantId: string,
    publisherId: string,
    actorId = 'system',
  ): Promise<RedisPublisherLifecycleResponse> {
    const row = await this.updateStatus(tenantId, publisherId, 'revoked', actorId);
    return { data: row };
  }

  async reactivate(
    tenantId: string,
    publisherId: string,
    actorId = 'system',
  ): Promise<RedisPublisherLifecycleResponse> {
    const row = await this.updateStatus(tenantId, publisherId, 'active', actorId);
    return { data: row };
  }

  async renewExpiry(
    tenantId: string,
    publisherId: string,
    body: unknown,
    actorId: unknown,
    humanBearer: unknown,
    humanBodyHash: unknown,
  ) {
    const parsed = RedisPublisherRenewExpiryV1Schema.safeParse(body);
    if (!parsed.success) throw new BadRequestException('Invalid Redis publisher expiry renewal');
    const input = parsed.data;
    const actor = this.requireAlertActor(actorId);
    const expectedExpiry = Date.parse(input.expectedExpiresAt);
    const expiry = Date.parse(input.expiresAt);
    const requestedAt = Date.now();
    if (!Number.isFinite(expectedExpiry) || !Number.isFinite(expiry) || expiry <= expectedExpiry ||
      expiry <= requestedAt || expiry - requestedAt > MAX_EXPIRY_RENEWAL_MS) {
      throw new BadRequestException('New expiry must extend the current expiry and be within the next two hours');
    }
    const bodyHash = createHash('sha256').update(JSON.stringify(input)).digest('hex');
    if (!this.humanAuthorization || humanBodyHash !== bodyHash) {
      throw new ServiceUnavailableException('Human authorization unavailable');
    }
    const requireFresh = await this.humanAuthorization.authorize({
      version: 1, nonce: randomUUID(), operation: 'renew-expiry', tenantId, publisherId,
      producerGeneration: input.expectedGeneration, bodyHash,
    }, humanBearer, actor);
    const row = await this.requirePublisher(tenantId, publisherId);
    const rowId: unknown = Reflect.get(row, '_id');
    if (!rowId || row.status !== 'active' || this.readProducerGeneration(row) !== input.expectedGeneration ||
      this.toIsoString(row.expiresAt) !== input.expectedExpiresAt) {
      throw new ConflictException('Redis publisher status, expiry, or generation changed');
    }

    // Record authorization before the write so an audit outage cannot leave an unaudited renewal.
    requireFresh();
    try {
      await this.auditLifecycle(row.tenantId, actor, 'renew-expiry', row.publisherId, {
        phase: 'authorized', previousExpiresAt: input.expectedExpiresAt, expiresAt: input.expiresAt,
        producerGeneration: input.expectedGeneration,
      });
    } catch {
      throw new ServiceUnavailableException('Redis publisher renewal audit unavailable');
    }
    requireFresh();
    const now = new Date();
    if (expiry <= now.getTime()) throw new BadRequestException('New expiry has already passed');
    const saved = await this.model.updateOne({
      _id: rowId, tenantId: row.tenantId, publisherId: row.publisherId, username: row.username,
      status: 'active', expiresAt: new Date(expectedExpiry),
      producerGeneration: row.producerGeneration ?? { $exists: false },
    }, { $set: { expiresAt: new Date(expiry), updatedAt: now, updatedBy: actor } }).exec();
    if (saved.modifiedCount !== 1) {
      throw new ConflictException('Redis publisher status, expiry, or generation changed');
    }
    return { data: {
      tenantId: row.tenantId, publisherId: row.publisherId, producerGeneration: input.expectedGeneration,
      previousExpiresAt: input.expectedExpiresAt, expiresAt: input.expiresAt,
    } };
  }

  async delete(
    tenantId: string,
    publisherId: string,
    actorId = 'system',
  ): Promise<RedisPublisherLifecycleResponse> {
    const existing = await this.requirePublisher(tenantId, publisherId);
    const result = await this.model
      .deleteOne({ tenantId: existing.tenantId, publisherId: existing.publisherId })
      .exec();
    if (!result?.deletedCount) {
      throw new NotFoundException('redis publisher not found');
    }
    await this.auditLifecycle(existing.tenantId, actorId, 'delete', existing.publisherId);
    return { data: this.toResponse(existing) };
  }

  /**
   * One-at-a-time cutover: the vendor changes its stream key, then the operator flips this
   * and the old shape stops being granted or accepted. No RPC command routes here yet —
   * that needs the generated internal-command catalog, see
   * `docs/platform/multi-tenant-provisioning/delivery/contract-requests/l5-1.md`.
   */
  async setKeySchema(
    tenantId: string,
    publisherId: string,
    keySchema: unknown,
    actorId = 'system',
  ): Promise<RedisPublisherLifecycleResponse> {
    const normalized = this.normalizeKeySchema(keySchema);
    const existing = await this.requirePublisher(tenantId, publisherId);
    const now = new Date();
    const updated = (await this.model
      .findOneAndUpdate(
        { tenantId: existing.tenantId, publisherId: existing.publisherId },
        { $set: { keySchema: normalized, updatedAt: now, updatedBy: actorId } },
        { new: true },
      )
      .lean()
      .exec()) as RedisPublisherRecord | null;
    if (!updated) {
      throw new NotFoundException('redis publisher not found');
    }
    await this.auditLifecycle(
      existing.tenantId,
      actorId,
      `key-schema-${normalized}`,
      existing.publisherId,
    );
    return { data: this.toResponse(updated) };
  }

  async getHandoffMetadata(tenantId: string, publisherId: string) {
    const row = await this.requirePublisher(tenantId, publisherId);
    const runtimeStatus = this.toRuntimeStatus(row);
    const redisHost = this.readRedisHost();
    const redisPort = this.readRedisPort();
    const data: RedisPublisherHandoffWithKeySchema = {
      tenantId: row.tenantId,
      publisherId: row.publisherId,
      username: row.username,
      producerGeneration: this.readProducerGeneration(row),
      redisHost,
      redisPort,
      redisDb: row.redisDb ?? 0,
      // The vendor composes stream keys from this; get it wrong and their ACL denies them.
      keySchema: this.readKeySchema(row),
      allowedStreams: this.normalizeAllowedStreams(row.allowedStreams),
      tlsRequired: true,
      caCertificateRecommended: true,
      redisUrlExample: `rediss://${encodeURIComponent(row.username)}:<shown-once-password>@${redisHost}:${redisPort}/${row.redisDb ?? 0}`,
      runtimeStatus,
    };
    return { data };
  }

  async getRuntimeStatus(
    tenantId: string,
    publisherId?: string,
  ): Promise<RedisPublisherRuntimeStatusCollection | { data: RedisPublisherRuntimeStatus }> {
    const resolvedTenantId = this.requireTenant(tenantId);
    if (publisherId?.trim()) {
      const row = await this.requirePublisher(resolvedTenantId, publisherId);
      return { data: this.toRuntimeStatus(row) };
    }
    const rows = (await this.model
      .find({ tenantId: resolvedTenantId })
      .sort({ displayName: 1, publisherId: 1 })
      .lean()
      .exec()) as RedisPublisherRecord[];
    return { data: rows.map((row) => this.toRuntimeStatus(row)) };
  }

  async runCanary(
    tenantId: string,
    publisherId: string,
    body: Record<string, unknown> = {},
  ): Promise<RedisPublisherCanaryResult> {
    const row = await this.requirePublisher(tenantId, publisherId);
    const runtimeStatus = this.toRuntimeStatus(row);
    const checkedAt = new Date().toISOString();
    if (runtimeStatus.state !== 'ready') {
      return {
        data: {
          tenantId: row.tenantId,
          publisherId: row.publisherId,
          status: 'blocked',
          reasonCode: runtimeStatus.reasonCode,
          customerVisibleWrite: false,
          checkedAt,
        },
      };
    }
    const redisUrl = this.optionalString(body.redisUrl);
    if (!redisUrl) {
      return {
        data: {
          tenantId: row.tenantId,
          publisherId: row.publisherId,
          status: 'blocked',
          reasonCode: 'redis_publisher_canary_writer_not_configured',
          customerVisibleWrite: false,
          checkedAt,
        },
      };
    }

    const internalRedisUrl = this.toInternalGatewayRedisUrl(row, runtimeStatus, redisUrl);
    const ca = await this.readCaCertificatePem();
    const client = new Redis(internalRedisUrl, {
      lazyConnect: true,
      connectTimeout: 5000,
      commandTimeout: 5000,
      tls: {
        ca,
        servername: this.readInternalGatewayTlsServername(),
      },
    });
    try {
      await client.connect();
      const pong = await client.ping();
      return {
        data: {
          tenantId: row.tenantId,
          publisherId: row.publisherId,
          status: pong === 'PONG' ? 'passed' : 'failed',
          reasonCode:
            pong === 'PONG'
              ? 'redis_publisher_canary_ping_passed'
              : 'redis_publisher_canary_ping_failed',
          customerVisibleWrite: false,
          checkedAt,
        },
      };
    } catch {
      return {
        data: {
          tenantId: row.tenantId,
          publisherId: row.publisherId,
          status: 'failed',
          reasonCode: 'redis_publisher_canary_ping_failed',
          customerVisibleWrite: false,
          checkedAt,
        },
      };
    } finally {
      client.disconnect();
    }
  }

  async buildAclUsers(tenantId: string) {
    const rows = (await this.model
      .find({ tenantId: this.requireTenant(tenantId) })
      .sort({ username: 1 })
      .lean()
      .exec()) as RedisPublisherRecord[];

    const now = new Date();
    const activeRows = rows.filter(
      (row) => row.status === 'active' && !this.isExpired(row.expiresAt, now),
    );
    const users = activeRows.map((row) => ({
      publisherId: row.publisherId,
      username: row.username,
      allowedStreams: this.normalizeAllowedStreams(row.allowedStreams),
      allowedCommands: this.normalizeAllowedCommands(row.allowedCommands),
    }));
    const aclFragment = activeRows.map((row) => this.toAclLine(row)).join('\n');
    const data: RedisPublisherAclFragment = {
      aclFragment: aclFragment ? `${aclFragment}\n` : '',
      users,
    };
    return { data };
  }

  async buildRuntimeRegistry(): Promise<RedisPublisherRuntimeRegistryWithRevision> {
    const rows = (await this.model
      .find({})
      .sort({ tenantId: 1, username: 1 })
      .lean()
      .exec()) as RedisPublisherRecord[];
    const activeRows = this.filterActiveRows(rows);
    const aclFragment = this.buildAclFragment(activeRows);
    return {
      data: {
        aclFragment,
        revision: createHash('sha256').update(aclFragment, 'utf8').digest('hex'),
        publishers: activeRows.map((row) => ({
          tenantId: row.tenantId,
          publisherId: row.publisherId,
          username: row.username,
          producerGeneration: this.readProducerGeneration(row),
          status: row.status,
          allowedStreams: this.normalizeAllowedStreams(row.allowedStreams),
          keySchema: this.readKeySchema(row),
        })),
      },
    };
  }

  private isExpired(value: Date | string | undefined, now = new Date()) {
    if (!value) {
      return false;
    }
    const expiresAt = value instanceof Date ? value : new Date(value);
    return Number.isFinite(expiresAt.getTime()) && expiresAt <= now;
  }

  private filterActiveRows(rows: RedisPublisherRecord[], now = new Date()) {
    return rows.filter((row) => row.status === 'active' && !this.isExpired(row.expiresAt, now));
  }

  private buildAclFragment(rows: RedisPublisherRecord[]) {
    const aclFragment = rows.map((row) => this.toAclLine(row)).join('\n');
    return aclFragment ? `${aclFragment}\n` : '';
  }

  async getCaCertificate(tenantId: string) {
    this.requireTenant(tenantId);
    const pem = await this.readCaCertificatePem();
    const data: RedisPublisherCaCertificate = {
      filename: this.readCaCertificateFilename(),
      pem,
      sha256Hex: createHash('sha256').update(pem, 'utf8').digest('hex'),
    };
    return { data };
  }

  private async updateStatus(
    tenantId: string,
    publisherId: string,
    status: 'active' | 'revoked',
    actorId: string,
  ) {
    const existing = await this.requirePublisher(tenantId, publisherId);
    const now = new Date();
    const patch =
      status === 'revoked'
        ? {
            $set: {
              status,
              revokedAt: now,
              revokedBy: actorId,
              updatedAt: now,
              updatedBy: actorId,
            },
          }
        : {
            $set: {
              status,
              updatedAt: now,
              updatedBy: actorId,
            },
            $unset: {
              revokedAt: '',
              revokedBy: '',
            },
          };
    const updated = (await this.model
      .findOneAndUpdate({ tenantId: existing.tenantId, publisherId: existing.publisherId }, patch, {
        new: true,
      })
      .lean()
      .exec()) as RedisPublisherRecord | null;
    if (!updated) {
      throw new NotFoundException('redis publisher not found');
    }
    await this.auditLifecycle(existing.tenantId, actorId, status, existing.publisherId);
    return this.toResponse(updated);
  }

  private async requirePublisher(tenantId: string, publisherId: string) {
    const row = await this.findPublisher(
      this.requireTenant(tenantId),
      this.requireNonEmptyString(publisherId, 'publisherId'),
    );
    if (!row) {
      throw new NotFoundException('redis publisher not found');
    }
    // Validate before lifecycle mutations, especially rotation of a shown-once password.
    this.readProducerGeneration(row);
    return row;
  }

  private async findPublisher(tenantId: string, publisherId: string) {
    return (await this.model
      .findOne({ tenantId, publisherId })
      .lean()
      .exec()) as RedisPublisherRecord | null;
  }

  private readProducerGeneration(row: RedisPublisherRecord): string {
    return resolveRedisPublisherGeneration(row, (value) =>
      createHash('sha256').update(value, 'utf8').digest('hex'),
    );
  }

  private toResponse(row: RedisPublisherRecord): RedisPublisherAccess {
    return {
      tenantId: row.tenantId,
      publisherId: row.publisherId,
      displayName: row.displayName,
      ...(row.measurementAssociation?{measurementServiceClientId:readRedisMeasurementAssociation(row.measurementAssociation).serviceClientId}:{}),
      ...(row.alertAssociation?{alertServiceClientId:readRedisAlertAssociation(row.alertAssociation).serviceClientId}:{}),
      ...(row.alertAssociation?{alertAssociationId:readRedisAlertAssociation(row.alertAssociation).associationId}:{}),
      vendor: row.vendor,
      owner: row.owner,
      contactEmail: row.contactEmail,
      environment: row.environment,
      status: row.status,
      username: row.username,
      producerGeneration: this.readProducerGeneration(row),
      allowedStreams: this.normalizeAllowedStreams(row.allowedStreams),
      allowedCommands: this.normalizeAllowedCommands(row.allowedCommands),
      redisDb: row.redisDb ?? 0,
      expiresAt: this.toIsoString(row.expiresAt),
      createdAt: this.toIsoString(row.createdAt),
      createdBy: row.createdBy,
      updatedAt: this.toIsoString(row.updatedAt),
      updatedBy: row.updatedBy,
      revokedAt: this.toIsoString(row.revokedAt),
      revokedBy: row.revokedBy,
      lastRotatedAt: this.toIsoString(row.lastRotatedAt),
      lastRotatedBy: row.lastRotatedBy,
    };
  }

  private toRuntimeStatus(row: RedisPublisherRecord): RedisPublisherRuntimeStatus {
    const dataPlaneEnabled = this.readBooleanEnv('REDIS_PUBLISHER_DATA_PLANE_ACTIVE');
    const gatewayReachable = this.readBooleanEnv('REDIS_PUBLISHER_GATEWAY_REACHABLE');
    const aclStatus = this.readAclStatus();
    const expired = this.isExpired(row.expiresAt);
    const state = this.resolveRuntimeState(
      row,
      expired,
      dataPlaneEnabled,
      gatewayReachable,
      aclStatus,
    );
    const reasonCode = this.resolveRuntimeReason(
      row,
      expired,
      dataPlaneEnabled,
      gatewayReachable,
      aclStatus,
    );
    const status: RedisPublisherRuntimeStatus = {
      tenantId: row.tenantId,
      publisherId: row.publisherId,
      username: row.username,
      state,
      reasonCode,
      dataPlaneEnabled,
      gatewayReachable,
      aclStatus,
      allowedStreams: this.normalizeAllowedStreams(row.allowedStreams),
    };
    const gatewayHost = this.optionalString(
      process.env.REDIS_EXTERNAL_HOST ?? process.env.REDIS_PUBLISHER_GATEWAY_HOST,
    );
    if (gatewayHost) {
      status.gatewayHost = gatewayHost;
      status.gatewayPort = this.readRedisPort();
    }
    const lastAclRevision = this.optionalString(process.env.REDIS_PUBLISHER_LAST_ACL_REVISION);
    if (lastAclRevision) {
      status.lastAclRevision = lastAclRevision;
    }
    const deadLetterCount = Number(process.env.REDIS_PUBLISHER_DEAD_LETTER_COUNT ?? '');
    if (Number.isInteger(deadLetterCount) && deadLetterCount >= 0) {
      status.deadLetterCount = deadLetterCount;
    }
    return status;
  }

  private resolveRuntimeState(
    row: RedisPublisherRecord,
    expired: boolean,
    dataPlaneEnabled: boolean,
    gatewayReachable: boolean,
    aclStatus: RedisPublisherRuntimeStatus['aclStatus'],
  ): RedisPublisherRuntimeStatus['state'] {
    if (row.status === 'revoked') return 'revoked';
    if (expired) return 'expired';
    if (!dataPlaneEnabled) return 'registered_inactive';
    if (aclStatus === 'failed') return 'failed';
    if (aclStatus !== 'applied') return 'pending';
    if (!gatewayReachable) return 'pending';
    return 'ready';
  }

  private resolveRuntimeReason(
    row: RedisPublisherRecord,
    expired: boolean,
    dataPlaneEnabled: boolean,
    gatewayReachable: boolean,
    aclStatus: RedisPublisherRuntimeStatus['aclStatus'],
  ) {
    if (row.status === 'revoked') return 'publisher_revoked';
    if (expired) return 'publisher_expired';
    if (!dataPlaneEnabled) return 'redis_publisher_data_plane_inactive';
    if (aclStatus === 'failed') return 'redis_acl_apply_failed';
    if (aclStatus !== 'applied') return 'redis_acl_not_applied';
    if (!gatewayReachable) return 'redis_gateway_not_reachable';
    return 'redis_publisher_ready';
  }

  private readAclStatus(): RedisPublisherRuntimeStatus['aclStatus'] {
    const raw = process.env.REDIS_PUBLISHER_ACL_STATUS?.trim().toLowerCase();
    if (raw === 'applied' || raw === 'pending' || raw === 'failed') {
      return raw;
    }
    return this.readBooleanEnv('REDIS_PUBLISHER_DATA_PLANE_ACTIVE') ? 'pending' : 'not_applicable';
  }

  private readBooleanEnv(name: string) {
    const value = process.env[name]?.trim().toLowerCase();
    return value === 'true' || value === '1' || value === 'yes';
  }

  private toAclLine(row: RedisPublisherRecord) {
    const streams = this.normalizeAllowedStreams(row.allowedStreams)
      .map((stream) => `~${this.toPublisherStreamKey(row, stream)}`)
      .join(' ');
    const commands = this.normalizeAllowedCommands(row.allowedCommands).join(' ');
    const username = this.normalizeStoredUsername(row.username);
    const passwordHash = this.normalizeStoredPasswordHash(row.passwordSha256Hex);
    return `user ${username} on #${passwordHash} ${streams} ${commands}`;
  }

  /**
   * The v2 grant names the ACL user inside the key, so Redis refuses a write under any
   * other publisher's prefix. v1 keeps the tenant-scoped grant it always had.
   */
  private toPublisherStreamKey(row: RedisPublisherRecord, stream: string) {
    const tenantId = this.requireTenant(row.tenantId);
    if (this.readKeySchema(row) === 'v2') {
      const username = this.normalizeStoredUsername(row.username);
      return `tenant:${tenantId}:publisher:${username}:${stream}`;
    }
    return `tenant:${tenantId}:${stream}`;
  }

  /**
   * Absent means v1 — that is the only downgrade allowed, because rows created before WI-1
   * have no field. Any other stored value aborts here rather than silently reading as v1:
   * this is the single choke point for the ACL fragment, the runtime registry and the vendor
   * handoff, so a typo like `v22` written by the direct-database cutover fails all three
   * closed instead of quietly re-enabling payload-claimed attribution. The bridge already
   * refuses unknown values; this keeps the producers agreeing with it.
   */
  private readKeySchema(row: RedisPublisherRecord): RedisPublisherKeySchema {
    // `unknown`, not the declared union: the Mongoose enum only guards writes made through
    // Mongoose, and the documented cutover path is a direct database edit.
    const value: unknown = row.keySchema;
    // Only ABSENT means v1 (rows predating the field). A stored empty string is a present,
    // malformed value: a direct-database cutover that wrote '' must fail closed like 'v22',
    // not silently restore payload-claimed v1 attribution (Codex round 3).
    if (value === undefined || value === null) {
      return 'v1';
    }
    if (value === 'v1' || value === 'v2') {
      return value;
    }
    throw new BadRequestException(
      `stored Redis publisher keySchema is invalid: ${String(value)} (expected v1 or v2)`,
    );
  }

  private normalizeKeySchema(value: unknown): RedisPublisherKeySchema {
    if (value === 'v1' || value === 'v2') {
      return value;
    }
    throw new BadRequestException('keySchema must be v1 or v2');
  }

  private normalizeAllowedStreams(value: unknown): RedisPublisherAllowedStream[] {
    const values = Array.isArray(value) ? value : [];
    const normalized = Array.from(
      new Set(values.map((item) => (typeof item === 'string' ? item.trim() : '')).filter(Boolean)),
    );
    if (!normalized.length) {
      throw new BadRequestException('allowedStreams is required');
    }
    const unsupported = normalized.filter((stream) => !ALLOWED_STREAMS.has(stream));
    if (unsupported.length) {
      throw new BadRequestException(
        `allowedStreams contains unsupported stream(s): ${unsupported.join(', ')}`,
      );
    }
    return normalized as RedisPublisherAllowedStream[];
  }

  private normalizeAllowedCommands(value: unknown): RedisPublisherAllowedCommand[] {
    const values = Array.isArray(value) && value.length ? value : DEFAULT_COMMANDS;
    const normalized = Array.from(
      new Set(values.map((item) => (typeof item === 'string' ? item.trim() : '')).filter(Boolean)),
    );
    const allowed = new Set<string>(DEFAULT_COMMANDS);
    const unsupported = normalized.filter((command) => !allowed.has(command));
    if (unsupported.length) {
      throw new BadRequestException(
        `allowedCommands contains unsupported command(s): ${unsupported.join(', ')}`,
      );
    }
    return normalized as RedisPublisherAllowedCommand[];
  }

  /**
   * The slug is lossy and the publisher row is physically deleted, so a name derived only
   * from tenant and publisher id is recyclable: delete publisher `Vision AI`, recreate
   * `vision-ai`, and both slug to one username — same ACL user, same v2 key prefix, and the
   * bridge (which drops its cursor on the next registry refresh and restarts at `0-0`)
   * replays the deleted publisher's retained messages stamped with the new publisher id.
   * The random discriminator is minted once here and stored on the record; nothing derives a
   * username again, so a recreated publisher is always a distinct identity.
   *
   * Non-reuse is probabilistic, not durable. Durable non-reuse would need a tombstone or
   * retired-username registry that outlives the physically deleted row; that is not built. At
   * 64 bits the residual chance of a re-minted username matching a deleted one is 2^-64, which
   * is accepted. Do not narrow the discriminator without replacing it with the registry.
   */
  private toRedisUsername(tenantId: string, publisherId: string) {
    const slug = `${tenantId}_${publisherId}`
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .replace(/_+/g, '_');
    const base = (
      slug || createHash('sha256').update(`${tenantId}:${publisherId}`).digest('hex').slice(0, 12)
    )
      .slice(0, MAX_REDIS_USERNAME_BASE_LENGTH)
      .replace(/_+$/, '');
    return `redis_${base}_${randomBytes(REDIS_USERNAME_DISCRIMINATOR_BYTES).toString('hex')}_writer`;
  }

  private generatePassword() {
    return randomBytes(32).toString('base64url');
  }

  private hashRedisPassword(password: string) {
    return createHash('sha256').update(password, 'utf8').digest('hex');
  }

  private normalizeStoredUsername(value: unknown) {
    const username = this.requireNonEmptyString(value, 'username');
    if (!/^redis_[a-z0-9_]+_writer$/.test(username)) {
      throw new BadRequestException('stored Redis publisher username is invalid');
    }
    return username;
  }

  private normalizeStoredPasswordHash(value: unknown) {
    const hash = this.requireNonEmptyString(value, 'passwordSha256Hex').toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(hash)) {
      throw new BadRequestException('stored Redis publisher password hash is invalid');
    }
    return hash;
  }

  private requireTenant(tenantId: string) {
    const normalized = tenantId?.trim();
    if (!normalized) {
      throw new BadRequestException('tenantId is required');
    }
    return normalized;
  }

  private requireNonEmptyString(value: unknown, fieldName: string) {
    const normalized = this.optionalString(value);
    if (!normalized) {
      throw new BadRequestException(`${fieldName} is required`);
    }
    return normalized;
  }

  private optionalString(value: unknown) {
    return typeof value === 'string' && value.trim() ? value.trim() : undefined;
  }

  private optionalDate(value: unknown) {
    const raw = this.optionalString(value);
    if (!raw) return undefined;
    const parsed = new Date(raw);
    if (Number.isNaN(parsed.getTime())) {
      throw new BadRequestException('expiresAt must be an ISO date');
    }
    return parsed;
  }

  private normalizeRedisDb(value: unknown) {
    if (value === undefined || value === null || value === '') {
      return 0;
    }
    const parsed = typeof value === 'number' ? value : Number(value);
    if (!Number.isInteger(parsed) || parsed < 0) {
      throw new BadRequestException('redisDb must be a non-negative integer');
    }
    return parsed;
  }

  private toIsoString(value: Date | string | undefined | null) {
    if (!value) return undefined;
    if (typeof value === 'string') return value;
    return value.toISOString();
  }

  private readRedisHost() {
    return (
      process.env.REDIS_EXTERNAL_HOST?.trim() ||
      process.env.REDIS_HOST?.trim() ||
      'redis.example.test'
    );
  }

  private readRedisPort() {
    const parsed = Number(
      process.env.REDIS_EXTERNAL_PORT?.trim() || process.env.REDIS_TLS_PORT?.trim() || '16379',
    );
    return Number.isInteger(parsed) && parsed > 0 ? parsed : 16379;
  }

  private readInternalGatewayTlsServername() {
    return process.env.REDIS_PUBLISHER_GATEWAY_TLS_SERVERNAME?.trim() || 'redis-publisher-gateway';
  }

  private readInternalGatewayHost() {
    return process.env.REDIS_PUBLISHER_GATEWAY_SERVICE_HOST?.trim() || 'redis-publisher-gateway';
  }

  private readInternalGatewayPort() {
    const parsed = Number(
      process.env.REDIS_PUBLISHER_GATEWAY_SERVICE_PORT_REDIS?.trim() ||
        process.env.REDIS_PUBLISHER_GATEWAY_SERVICE_PORT?.trim() ||
        '6379',
    );
    return Number.isInteger(parsed) && parsed > 0 ? String(parsed) : '6379';
  }

  private toInternalGatewayRedisUrl(
    row: RedisPublisherRecord,
    runtimeStatus: RedisPublisherRuntimeStatus,
    rawRedisUrl: string,
  ) {
    let parsed: URL;
    try {
      parsed = new URL(rawRedisUrl);
    } catch {
      throw new BadRequestException('redisUrl must be a valid rediss URL');
    }
    if (parsed.protocol !== 'rediss:') {
      throw new BadRequestException('redisUrl must use rediss://');
    }
    const username = decodeURIComponent(parsed.username || '').trim();
    if (username !== row.username) {
      throw new BadRequestException('redisUrl username must match the selected publisher');
    }
    if (!parsed.password) {
      throw new BadRequestException('redisUrl must include the one-time publisher password');
    }
    const expectedHost = runtimeStatus.gatewayHost?.trim().toLowerCase();
    if (expectedHost && parsed.hostname.toLowerCase() !== expectedHost) {
      throw new BadRequestException('redisUrl host must match the publisher handoff host');
    }
    const expectedPort = runtimeStatus.gatewayPort ?? 16379;
    const actualPort = Number(parsed.port || '6379');
    if (actualPort !== expectedPort) {
      throw new BadRequestException('redisUrl port must match the publisher handoff port');
    }
    const redisDb = Number(parsed.pathname.replace(/^\//u, '') || '0');
    if (!Number.isInteger(redisDb) || redisDb !== (row.redisDb ?? 0)) {
      throw new BadRequestException('redisUrl database must match the selected publisher');
    }
    parsed.hostname = this.readInternalGatewayHost();
    parsed.port = this.readInternalGatewayPort();
    return parsed.toString();
  }

  private readCaCertificatePath() {
    return (
      process.env.REDIS_EXTERNAL_CA_CERT_FILE?.trim() ||
      process.env.INTERNAL_SERVICE_CA_CERT_FILE?.trim() ||
      DEFAULT_REDIS_CA_CERT_FILE
    );
  }

  private readCaCertificateFilename() {
    const filename =
      process.env.REDIS_EXTERNAL_CA_CERT_FILENAME?.trim() || DEFAULT_REDIS_CA_CERT_FILENAME;
    return /^[a-zA-Z0-9._-]+$/.test(filename) ? filename : DEFAULT_REDIS_CA_CERT_FILENAME;
  }

  private async readCaCertificatePem() {
    const caPath = this.readCaCertificatePath();
    let content: string;
    try {
      content = await readFile(caPath, 'utf8');
    } catch {
      throw new NotFoundException('redis CA certificate is not available');
    }
    if (Buffer.byteLength(content, 'utf8') > MAX_CA_CERT_BYTES) {
      throw new BadRequestException('redis CA certificate is unexpectedly large');
    }
    const pem = content.trim();
    if (!pem.includes('-----BEGIN CERTIFICATE-----')) {
      throw new BadRequestException('redis CA certificate is not a PEM certificate');
    }
    if (/PRIVATE KEY/i.test(pem)) {
      throw new BadRequestException('redis CA certificate file contains private key material');
    }
    return `${pem}\n`;
  }

  private async auditLifecycle(
    tenantId: string,
    actorId: string,
    action: string,
    publisherId: string,
    context?: Record<string, unknown>,
  ) {
    await this.audit.record({
      tenantId,
      actorId,
      action: `redis-publisher.${action}`,
      decision: 'allow',
      context: { ...context, publisherId },
    });
  }

  private isDuplicateKeyError(error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return /duplicate key/i.test(message);
  }
}
