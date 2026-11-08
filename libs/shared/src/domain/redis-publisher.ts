export const MEASUREMENT_V2_REDIS_STREAM = 'analytics:measurements:v2' as const;
export const MEASUREMENT_V2_REDIS_GROUP = 'analytics-measurements-v2-d2' as const;

export const REDIS_PUBLISHER_ALLOWED_STREAMS = [
  MEASUREMENT_V2_REDIS_STREAM,
  'img:stream',
  'analytics:perimeter',
  'analytics:footfall',
  'analytics:lnpr',
  'analytics:stream',
] as const;

export type RedisPublisherAllowedStream = (typeof REDIS_PUBLISHER_ALLOWED_STREAMS)[number];

export const REDIS_PUBLISHER_DEFAULT_COMMANDS = ['+xadd', '+ping', '+hello'] as const;

export type RedisPublisherAllowedCommand = (typeof REDIS_PUBLISHER_DEFAULT_COMMANDS)[number];

export type RedisPublisherStatus = 'active' | 'revoked';

// The final assertion requires absolute end-of-input (unlike $, which permits a trailing newline).
export const REDIS_PUBLISHER_GENERATION_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}(?![\s\S])/;

/**
 * Incarnation belongs to the operator registry, never to a vendor payload or password.
 * Server callers supply SHA-256 to keep this shared browser entry free of Node imports.
 * Only an absent field selects the legacy derivation; malformed explicit values fail closed.
 */
export function resolveRedisPublisherGeneration(
  publisher: {
    tenantId: string;
    publisherId: string;
    username: string;
    producerGeneration?: unknown;
  },
  sha256: (value: string) => string,
): string {
  if (publisher.producerGeneration !== undefined) {
    if (
      typeof publisher.producerGeneration !== 'string' ||
      !REDIS_PUBLISHER_GENERATION_PATTERN.test(publisher.producerGeneration)
    ) {
      throw new Error('publisher producerGeneration must be 1-128 identifier characters');
    }
    return publisher.producerGeneration;
  }
  const identity = [publisher.tenantId, publisher.publisherId, publisher.username].map((value) => {
    if (typeof value !== 'string' || !value.trim()) {
      throw new Error('legacy publisher generation requires tenantId, publisherId and username');
    }
    return value.trim();
  });
  return `legacy_${sha256(JSON.stringify(['veyviz.redis-publisher.generation.v1', ...identity]))}`;
}

export type RedisPublisherAccess = {
  tenantId: string;
  publisherId: string;
  displayName: string;
  vendor?: string;
  owner?: string;
  contactEmail?: string;
  environment?: string;
  status: RedisPublisherStatus;
  username: string;
  /** Optional on old registry responses; current lifecycle responses always resolve it. */
  producerGeneration?: string;
  measurementServiceClientId?:string;
  alertServiceClientId?:string;
  alertAssociationId?:string;
  allowedStreams: RedisPublisherAllowedStream[];
  allowedCommands: RedisPublisherAllowedCommand[];
  redisDb: number;
  expiresAt?: string;
  createdAt?: string;
  createdBy?: string;
  updatedAt?: string;
  updatedBy?: string;
  revokedAt?: string;
  revokedBy?: string;
  lastRotatedAt?: string;
  lastRotatedBy?: string;
};

export type RedisPublisherCreateInput = {
  publisherId: string;
  displayName: string;
  vendor?: string;
  owner?: string;
  contactEmail?: string;
  environment?: string;
  allowedStreams: RedisPublisherAllowedStream[];
  redisDb?: number;
  expiresAt?: string;
  measurementServiceClientId?:string;
  alertServiceClientId?:string;
};

export type RedisPublisherCreateResponse = {
  data: {
    publisher: RedisPublisherAccess;
    oneTimePassword: string;
  };
};

export type RedisPublisherLifecycleResponse = {
  data: RedisPublisherAccess;
};

export type RedisPublisherRotatePasswordResponse = {
  data: {
    publisher: RedisPublisherAccess;
    oneTimePassword: string;
  };
};

export type RedisPublisherHandoff = {
  tenantId: string;
  publisherId: string;
  username: string;
  producerGeneration?: string;
  redisHost: string;
  redisPort: number;
  redisDb: number;
  allowedStreams: RedisPublisherAllowedStream[];
  tlsRequired: true;
  caCertificateRecommended: true;
  redisUrlExample: string;
  runtimeStatus?: RedisPublisherRuntimeStatus;
};

export type RedisPublisherRuntimeState =
  | 'ready'
  | 'registered_inactive'
  | 'pending'
  | 'revoked'
  | 'expired'
  | 'failed';

export type RedisPublisherAclStatus = 'applied' | 'pending' | 'failed' | 'not_applicable';

export type RedisPublisherRuntimeStatus = {
  tenantId: string;
  publisherId: string;
  username: string;
  state: RedisPublisherRuntimeState;
  reasonCode: string;
  dataPlaneEnabled: boolean;
  gatewayReachable: boolean;
  aclStatus: RedisPublisherAclStatus;
  allowedStreams: RedisPublisherAllowedStream[];
  gatewayHost?: string;
  gatewayPort?: number;
  lastAclRevision?: string;
  lastAcceptedEventAt?: string;
  lastRejectedEventAt?: string;
  deadLetterCount?: number;
};

export type RedisPublisherRuntimeStatusCollection = {
  data: RedisPublisherRuntimeStatus[];
};

export type RedisPublisherCanaryInput = {
  redisUrl?: string;
};

export type RedisPublisherCanaryResult = {
  data: {
    tenantId: string;
    publisherId: string;
    status: 'passed' | 'blocked' | 'failed';
    reasonCode: string;
    customerVisibleWrite: false;
    checkedAt: string;
  };
};

export type RedisPublisherAclFragment = {
  aclFragment: string;
  users: Array<{
    publisherId: string;
    username: string;
    allowedStreams: RedisPublisherAllowedStream[];
    allowedCommands: RedisPublisherAllowedCommand[];
  }>;
};

export type RedisPublisherRuntimeRegistry = {
  data: {
    aclFragment: string;
    publishers: Array<{
      tenantId: string;
      publisherId: string;
      username: string;
      producerGeneration?: string;
      status: RedisPublisherStatus;
      allowedStreams: RedisPublisherAllowedStream[];
    }>;
  };
};

export type RedisPublisherCaCertificate = {
  filename: string;
  pem: string;
  sha256Hex: string;
};

export const MEASUREMENT_V2_REDIS_READER_CONTRACT_KEY = 'analytics:measurements:v2:reader-contract' as const;
/** Redis stream IDs have two canonical unsigned 64-bit decimal components. */
export function isMeasurementV2StreamId(value: string): boolean {
  if (!/^(0|[1-9][0-9]*)-(0|[1-9][0-9]*)$/.test(value) || value.length > 41) return false;
  return value.split('-').every(part => part.length < 20 || (part.length === 20 && part <= '18446744073709551615'));
}
