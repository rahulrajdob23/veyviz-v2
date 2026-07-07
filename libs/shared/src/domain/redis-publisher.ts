export const REDIS_PUBLISHER_ALLOWED_STREAMS = [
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
