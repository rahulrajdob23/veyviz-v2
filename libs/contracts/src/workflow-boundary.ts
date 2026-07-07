export type WorkflowDomain =
  | 'alerts'
  | 'lpr'
  | 'legal'
  | 'device-identity'
  | 'runtime-config'
  | 'policy-audit'
  | 'dashboard';

export type WorkflowExecutionDecision = {
  domain: WorkflowDomain;
  crossServiceWrites: boolean;
  requiresOutbox: boolean;
  crossServiceReads: boolean;
  requiresReadModel: boolean;
  requiresDurableReplay: boolean;
  jetstreamRequiredNow: boolean;
  currentOwnerService: string;
  executionStatus: 'implemented' | 'source-adopted' | 'source-scaffold' | 'blocked' | 'deferred';
  blocker?: string;
};

export const WORKFLOW_EXECUTION_DECISIONS: readonly WorkflowExecutionDecision[] = [
  {
    domain: 'alerts',
    crossServiceWrites: true,
    requiresOutbox: true,
    crossServiceReads: false,
    requiresReadModel: false,
    requiresDurableReplay: false,
    jetstreamRequiredNow: false,
    currentOwnerService: 'alerts-service',
    executionStatus: 'source-adopted',
    blocker:
      'alerts DB-backed outbox provider, write-path source adoption, and state-machine source adoption exist, but live dispatcher rollout and operational replay proof remain pending before production readiness',
  },
  {
    domain: 'lpr',
    crossServiceWrites: true,
    requiresOutbox: true,
    crossServiceReads: true,
    requiresReadModel: true,
    requiresDurableReplay: false,
    jetstreamRequiredNow: false,
    currentOwnerService: 'lpr-service',
    executionStatus: 'source-adopted',
    blocker:
      'LPR DB-backed outbox write-path source adoption and visit-summary read-model projection source adoption exist; live rollout and downstream outbox dispatch proof remain pending before production readiness',
  },
  {
    domain: 'legal',
    crossServiceWrites: false,
    requiresOutbox: false,
    crossServiceReads: false,
    requiresReadModel: false,
    requiresDurableReplay: false,
    jetstreamRequiredNow: false,
    currentOwnerService: 'legal-service',
    executionStatus: 'deferred',
  },
  {
    domain: 'device-identity',
    crossServiceWrites: true,
    requiresOutbox: true,
    crossServiceReads: true,
    requiresReadModel: true,
    requiresDurableReplay: false,
    jetstreamRequiredNow: false,
    currentOwnerService: 'device-identity-service',
    executionStatus: 'blocked',
    blocker:
      'device-identity service package and Secret Manager CSI rollout exist, but real private DB ownership and mTLS validation remain pending',
  },
  {
    domain: 'runtime-config',
    crossServiceWrites: true,
    requiresOutbox: true,
    crossServiceReads: false,
    requiresReadModel: false,
    requiresDurableReplay: false,
    jetstreamRequiredNow: false,
    currentOwnerService: 'runtime-config-controller',
    executionStatus: 'source-scaffold',
    blocker:
      'runtime-config target-workload mutation outbox remains pending until active consumers exist',
  },
  {
    domain: 'policy-audit',
    crossServiceWrites: false,
    requiresOutbox: false,
    crossServiceReads: true,
    requiresReadModel: false,
    requiresDurableReplay: false,
    jetstreamRequiredNow: false,
    currentOwnerService: 'policy-audit-service',
    executionStatus: 'implemented',
  },
  {
    domain: 'dashboard',
    crossServiceWrites: false,
    requiresOutbox: false,
    crossServiceReads: true,
    requiresReadModel: true,
    requiresDurableReplay: false,
    jetstreamRequiredNow: false,
    currentOwnerService: 'analytics-core',
    executionStatus: 'source-adopted',
    blocker:
      'dashboard read-model commands route through analytics-core and preserve auth context before topology compatibility forwarding; durable dashboard projection store exists, but deployed rebuild/replay proof remains pending',
  },
];

export const WORKFLOW_BOUNDARY_VERSION = '12K-source-runtime-slice-v2' as const;
