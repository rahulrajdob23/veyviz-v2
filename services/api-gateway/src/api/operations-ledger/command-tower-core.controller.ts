import {
  BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Header, HttpCode, Inject, Logger, NotFoundException, Optional, Post, Query, Req,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { randomUUID } from 'node:crypto';
import type { Request } from 'express';
import { isDeepStrictEqual } from 'node:util';
import { firstValueFrom, timeout } from 'rxjs';
import { z } from 'zod';
import {
  COMMAND_TOWER_READ_PURPOSE_V3, CommandTowerReadResourceV3Schema,
  type CommandTowerCoreReadRequestV3, type CommandTowerReadAuthorityRequestV3,
} from '@veyviz/contracts/dist/ticket-command-tower-read-authority-v3';
import {
  COMMAND_TOWER_ESCALATION_REASONS_HEADER, IncidentTaskStatusV3ResultSchema, TicketCommandTowerDetailV3Schema,
  TicketCommandTowerFilterChoicesV3Schema, TicketDrilldownQuerySchema, TicketTaskActionV3BodySchema,
  type TicketTaskActionV3Body,
} from '@veyviz/contracts/dist/incident-task-context-v3';
import { ref } from '@veyviz/contracts/dist/response-policy-v1';
import { RequirePermission } from '../../auth/permissions.decorator';
import { Tenant } from '../../auth/tenant.decorator';
import type { RequestUser } from '../../auth/types';
import { withInternalToken } from '../../common/internal-payload';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { ZodValidationPipe } from '../../common/zod.pipe';
import { prepareCommandTowerCoreReadV3, type CommandTowerCorePreflightDependencies } from './command-tower-core-preflight';
import { IamService } from '../iam/iam.service';
import { OperationsLedgerObjectAuth } from './operations-ledger.object-auth';
import { RecordingsService } from '../recordings/recordings.service';
import { MediaService } from '../media/media.service';
import { executeTicketingClaimRelease } from './ticketing-claim-release-executor';
import { readTicketingActionGroupEligibility } from './ticketing-action-group-eligibility-client';
import { readTicketActionFacts } from './ticketing-action-facts-client';
import { prepareTicketingClaimRelease } from './ticketing-claim-release-issuer';
import { executeTicketClosure, readTicketClosureAuthority } from './ticketing-close-executor';
import {
  COMMAND_TOWER_LEDGER_CORE_READ_V3, commandTowerLedgerCoreEnabled, prepareCommandTowerLedgerCoreReadV3,
  type CommandTowerPreflightRefusal,
} from './command-tower-read-preflight';

export const COMMAND_TOWER_CORE_HTTP_AUTHORITY_V3 = Symbol('COMMAND_TOWER_CORE_HTTP_AUTHORITY_V3');
const ticketQuery = CommandTowerReadResourceV3Schema.options[1].shape.selection;
const siteQuery = TicketDrilldownQuerySchema.innerType()
  .pick({ state: true, severity: true, from: true, to: true, cursor: true, limit: true, areaId: true, staffGroupId: true })
  .extend({ siteId: ref, limit: z.coerce.number().int().min(1).max(50).default(50) })
  .strict().refine(query => query.from < query.to);
const siteSummaryQuery = siteQuery.innerType().omit({ cursor: true, areaId: true, staffGroupId: true })
  .extend({ includeFilterChoices: z.literal('1').optional() }).refine(query => query.from < query.to &&
    (query.includeFilterChoices === undefined || (query.state === 'all' && query.severity === undefined)));
const count = z.number().int().min(0).max(500);
const siteSummary = z.object({
  status: z.literal('sites'), tenantId: ref,
  query: siteSummaryQuery.innerType().extend({ level: z.literal('site') }).strict(),
  sites: z.tuple([z.object({
    siteId: ref, label: ref, total: count, unattended: count, sla_breached: count,
    in_progress: count, pending_verify: count, resolved: count,
  }).strict().refine(row =>
    [row.unattended, row.sla_breached, row.in_progress, row.pending_verify, row.resolved].every(value => value <= row.total))]),
  filterChoices: TicketCommandTowerFilterChoicesV3Schema.optional(),
}).strict();
const cursorToken = z.string().regex(/^[A-Za-z0-9_-]{1,1024}$/);
const cursorAnchor = z.object({
  version: z.literal(3), scopeDigest: z.string().regex(/^[a-f0-9]{64}$/),
  occurredAt: z.number().int().nonnegative().safe(), eventId: ref,
}).strict();
const sitePage = z.object({
  status: z.literal('tickets'), tenantId: ref,
  query: siteQuery.innerType().extend({ level: z.literal('tickets') }).strict(),
  tickets: z.array(IncidentTaskStatusV3ResultSchema.options[1]).max(50),
  nextCursor: cursorToken.optional(),
}).strict();

type TicketQuery = z.infer<typeof ticketQuery>;
type SiteQuery = z.infer<typeof siteQuery>;
type GuardedRequest = Pick<Request, 'headers' | 'ip'> & { user?: RequestUser };

function matchesPageCursor(token: string, eventId: string, query: SiteQuery) {
  try {
    const bytes = Buffer.from(token, 'base64url');
    if (bytes.toString('base64url') !== token) return false;
    const cursor = cursorAnchor.parse(JSON.parse(bytes.toString('utf8')));
    return cursor.eventId === eventId && cursor.occurredAt >= query.from && cursor.occurredAt < query.to;
  } catch {
    return false;
  }
}

@ApiTags('operations-ledger')
@Controller('api/ticketing/command-tower/v3')
export class CommandTowerCoreController {
  private readonly logger = new Logger(CommandTowerCoreController.name);
  private ledger?: ReturnType<typeof createInternalTcpClient>;
  private directLedger?: ReturnType<typeof createInternalTcpClient>;

  constructor(
    @Optional() @Inject(COMMAND_TOWER_CORE_HTTP_AUTHORITY_V3)
    private readonly authority?: CommandTowerCorePreflightDependencies,
    @Optional() private readonly objectAuth?: OperationsLedgerObjectAuth,
    @Optional() private readonly iam?: IamService,
    @Optional() private readonly recordings?: RecordingsService,
    @Optional() private readonly media?: MediaService,
  ) {}

  onModuleDestroy() {
    this.ledger?.close();
    this.directLedger?.close();
  }

  @Get('site-tickets')
  @Header('Cache-Control', 'no-store')
  @RequirePermission('operations.ledger.read')
  async listSiteTickets(@Tenant() tenantId: string, @Req() request: GuardedRequest,
    @Query(new ZodValidationPipe(siteQuery)) query: SiteQuery) {
    const resource = { kind: 'drilldown' as const, query: { level: 'tickets' as const, ...query } };
    const { raw, read } = await this.readScoped(tenantId, request, resource);
    const checked = sitePage.safeParse(raw);
    if (!checked.success) throw new ServiceUnavailableException('COMMAND_TOWER_SITE_READ_UNAVAILABLE');
    const { tickets, nextCursor } = checked.data;
    if (checked.data.tenantId !== tenantId || !isDeepStrictEqual(checked.data.query, resource.query) ||
        tickets.some(row => row.tenantId !== tenantId || row.siteId !== query.siteId ||
          !read.siteCameraIds.includes(row.registryId) || (query.severity && row.task.severity !== query.severity) ||
          (query.staffGroupId !== undefined && row.task.assignedGroupId !== query.staffGroupId)) ||
        new Set(tickets.map(row => row.eventId)).size !== tickets.length) throw new NotFoundException();
    const last = tickets[tickets.length - 1];
    if (tickets.length > query.limit || (nextCursor !== undefined && (
      tickets.length !== query.limit || !last || nextCursor === query.cursor ||
      !matchesPageCursor(nextCursor, last.eventId, query)
    ))) throw new ServiceUnavailableException('COMMAND_TOWER_SITE_READ_UNAVAILABLE');
    return { ...checked.data, query: TicketDrilldownQuerySchema.parse(resource.query) };
  }

  @Get('site-summary')
  @Header('Cache-Control', 'no-store')
  @RequirePermission('operations.ledger.read')
  async summarizeSiteTickets(@Tenant() tenantId: string, @Req() request: GuardedRequest,
    @Query(new ZodValidationPipe(siteSummaryQuery)) query: z.infer<typeof siteSummaryQuery>) {
    const resource = { kind: 'drilldown' as const, query: { level: 'site' as const, ...query } };
    const { raw, read } = await this.readScoped(tenantId, request, resource);
    const result = siteSummary.safeParse(raw);
    if (!result.success) throw new ServiceUnavailableException('COMMAND_TOWER_SITE_READ_UNAVAILABLE');
    if (result.data.tenantId !== tenantId || result.data.sites[0].siteId !== query.siteId ||
        (result.data.filterChoices !== undefined && query.includeFilterChoices !== '1') ||
        read.siteCameraIds.length === 0 || !isDeepStrictEqual(result.data.query, resource.query)) {
      throw new NotFoundException();
    }
    return { ...result.data, query: TicketDrilldownQuerySchema.parse(resource.query) };
  }

  private bindTicketDetail(raw: unknown, tenantId: string, selection: TicketQuery) {
    const checked = TicketCommandTowerDetailV3Schema.safeParse(raw);
    if (!checked.success) throw new ServiceUnavailableException('COMMAND_TOWER_TICKET_READ_UNAVAILABLE');
    const { status, timeline } = checked.data;
    const matches = (record: Pick<typeof status, 'tenantId' | 'siteId' | 'registryId' | 'incidentId' | 'eventId'>) =>
      record.tenantId === tenantId && record.siteId === selection.siteId && record.registryId === selection.registryId &&
      record.incidentId === selection.incidentId && record.eventId === selection.eventId;
    if (!matches(status) || status.task.cycleId !== selection.cycleId ||
        timeline?.some(row => !matches(row) || row.cycleId !== selection.cycleId || row.eventVersion > status.task.eventVersion)) {
      throw new NotFoundException();
    }
    return checked.data;
  }

  @Get('ticket')
  @Header('Cache-Control', 'no-store')
  @RequirePermission('operations.ledger.read')
  async readTicket(@Tenant() tenantId: string, @Req() request: GuardedRequest,
    @Query(new ZodValidationPipe(ticketQuery)) query: TicketQuery) {
    const { raw, read } = await this.readScoped(tenantId, request, { kind: 'ticket', selection: query });
    if (read.request.resource.kind !== 'ticket') throw new NotFoundException();
    const selection = read.request.resource.selection;
    const detail = this.bindTicketDetail(raw, tenantId, selection);
    const { status, timeline } = detail;
    const response = request.headers[COMMAND_TOWER_ESCALATION_REASONS_HEADER] === '1' ? detail : { status, timeline };
    if (tenantId !== process.env.TICKETING_STAFF_GROUPS_TENANT_ID || !this.objectAuth || !this.iam) return response;
    const { task } = status;
    const assignee = task.assigneeId === request.user?.sub;
    const action = task.state === 'unclaimed' ? 'claim' :
      (task.state === 'assigned' || task.state === 'accepted') && assignee ? 'release' : undefined;
    const close = assignee && task.state === 'accepted' ? 'attend' : assignee && task.state === 'attended' ? 'resolve' :
      !assignee && task.state === 'resolved' && task.verificationRequired ? 'verify' : undefined;
    const input = { tenantId, siteId: selection.siteId, registryId: selection.registryId,
      incidentId: selection.incidentId, user: request.user, sourceIp: request.ip };
    const target = { eventId: status.eventId, cycleId: task.cycleId, expectedVersion: task.eventVersion };
    const deps = { objectAuth: this.objectAuth, iam: this.iam, recordings: this.recordings, media: this.media };
    const revocations = this.authority?.revocations;
    const [granted, closure] = await Promise.all([
      action && process.env.TICKETING_LEDGER_CLAIM_RELEASE_ENABLED === 'true' ? prepareTicketingClaimRelease({
        ...input, rawBody: { ...target, commandId: randomUUID(), action },
      }, { ...deps, readActionFacts: readTicketActionFacts, readActorGroupEligibility: readTicketingActionGroupEligibility }) : null,
      close && revocations ? readTicketClosureAuthority(input, { ...target, commandId: randomUUID(), action: close },
        { ...deps, isRevoked: (tenant, sid, jti) => revocations.isRevoked(tenant, sid, jti) }) : null,
    ]);
    const actions: typeof status.actions = [];
    if (granted && action) actions.push({ action, evidenceRefs: {} });
    if (closure && close && (!closure.facts.evidenceRequired || Object.keys(closure.facts.evidenceRefs).length > 0)) {
      actions.push({ action: close, evidenceRefs: closure.facts.evidenceRefs });
    }
    return actions.length ? { ...response, status: { ...status, actions } } : response;
  }

  @Post('ticket-actions')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RequirePermission('operations.events.review')
  async actOnTicket(@Tenant() tenantId: string, @Req() request: GuardedRequest,
    @Query(new ZodValidationPipe(ticketQuery)) query: TicketQuery,
    @Body(new ZodValidationPipe(TicketTaskActionV3BodySchema)) command: TicketTaskActionV3Body) {
    const claimRelease = command.action === 'claim' || command.action === 'release';
    const closure = command.action === 'attend' || command.action === 'resolve' || command.action === 'verify';
    if (query.eventId !== command.eventId || query.cycleId !== command.cycleId || (!claimRelease && !closure) ||
        (claimRelease && (command.reasonCode || command.evidenceRefs))) throw new BadRequestException('TICKET_ACTION_NOT_SUPPORTED');
    const enabled = process.env[claimRelease ? 'TICKETING_LEDGER_CLAIM_RELEASE_ENABLED' : 'TICKETING_LEDGER_CLOSE_ENABLED'];
    if (enabled !== 'true' || tenantId !== process.env.TICKETING_STAFF_GROUPS_TENANT_ID) throw new NotFoundException();
    if (!this.objectAuth || !this.iam) throw new ServiceUnavailableException('TICKET_ACTION_AUTHORITY_UNAVAILABLE');
    const resource = { kind: 'ticket' as const, selection: query };
    const first = await this.readScoped(tenantId, request, resource);
    const { status } = this.bindTicketDetail(first.raw, tenantId, query);
    const input = {
      tenantId, siteId: query.siteId, registryId: query.registryId, incidentId: query.incidentId,
      user: request.user, sourceIp: request.ip, rawBody: command,
    };
    const deps = { objectAuth: this.objectAuth, iam: this.iam, recordings: this.recordings, media: this.media };
    const revocations = this.authority?.revocations;
    if (!claimRelease && !revocations) throw new ServiceUnavailableException('TICKET_ACTION_AUTHORITY_UNAVAILABLE');
    const transition = claimRelease ? await executeTicketingClaimRelease(input,
      { ...deps, readActorGroupEligibility: readTicketingActionGroupEligibility }) : await executeTicketClosure(input,
      { ...deps, isRevoked: (tenant, sid, jti) => revocations!.isRevoked(tenant, sid, jti) });
    if (transition) return transition;

    // The exact command may be a replay. Only classify a stale selection after the owner path refuses it.
    const snapshot = status.task.eventVersion > command.expectedVersion
      ? first
      : await this.readScoped(tenantId, request, resource);
    const latest = this.bindTicketDetail(snapshot.raw, tenantId, query);
    if (command.expectedVersion < latest.status.task.eventVersion && request.user) {
      const reviewable = await this.objectAuth.resolveAllowedCameraIds({
        tenantId, permissionId: 'operations.events.review', user: request.user, sourceIp: request.ip,
        requireExplicitCameraIds: true,
      });
      if (reviewable?.includes(query.registryId) && await snapshot.read.recheckBeforeReadout()) {
        const code = 'TICKET_VERSION_CONFLICT';
        throw new ConflictException({ statusCode: 409, code, message: code });
      }
    }
    throw new NotFoundException();
  }

  private async readScoped(tenantId: string, request: GuardedRequest, resource: CommandTowerReadAuthorityRequestV3['resource']) {
    if (request.user?.principalType !== 'user' || request.user.authnMethod !== 'bearer' ||
        request.user.tenantId !== tenantId) throw new ForbiddenException();
    const directRead = commandTowerLedgerCoreEnabled();
    if (!directRead && !request.user.roles.some(role => role === 'admin' || role === 'viewer')) {
      throw new ForbiddenException('insufficient role');
    }
    if (this.authority?.enabled !== true || !this.authority.topology || (!directRead &&
        (!this.authority.authority || !this.authority.sender?.proofSource || !this.authority.sender.privateIssuerOrigin))) {
      throw new ServiceUnavailableException('COMMAND_TOWER_AUTHORITY_UNAVAILABLE');
    }
    let refusal: CommandTowerPreflightRefusal | 'preflight-scope-binding' = 'preflight-scope-binding';
    const read = directRead
      ? await prepareCommandTowerLedgerCoreReadV3({
        tenantId, user: request.user, resource, sourceIp: request.ip, authorization: request.headers.authorization,
      }, this.authority, reason => { refusal = reason; })
      : await prepareCommandTowerCoreReadV3(request, resource, this.authority);
    if (!read || read.request.tenantId !== tenantId || !isDeepStrictEqual(read.request.resource, resource)) {
      return this.refuseRead(directRead, refusal);
    }
    const raw = await this.requestLedger(
      directRead ? COMMAND_TOWER_LEDGER_CORE_READ_V3 : COMMAND_TOWER_READ_PURPOSE_V3, read.request,
    );
    if (raw === null) return this.refuseRead(directRead, 'ledger-null');
    if (!await read.recheckBeforeReadout()) return this.refuseRead(directRead, 'postread-drift');
    return { raw, read };
  }

  private refuseRead(direct: boolean, reason: CommandTowerPreflightRefusal | 'preflight-scope-binding' | 'ledger-null' | 'postread-drift'): never {
    if (direct) this.logger.warn({ event: 'command_tower_core_read_refused', reason });
    throw new NotFoundException();
  }

  private async requestLedger(
    cmd: typeof COMMAND_TOWER_LEDGER_CORE_READ_V3 | typeof COMMAND_TOWER_READ_PURPOSE_V3,
    body: CommandTowerCoreReadRequestV3 | CommandTowerReadAuthorityRequestV3,
  ) {
    try {
      const ledger = cmd === COMMAND_TOWER_LEDGER_CORE_READ_V3
        ? this.directLedger ??= createInternalTcpClient({
          hostEnvKeys: [],
          portEnvKeys: [],
          defaultHost: 'operations-ledger-service',
          defaultPort: 7441,
          tlsServername: 'operations-ledger-service',
          tlsEnabledEnvKeys: ['OPERATIONS_LEDGER_TICKETING_TLS_ENABLED'],
          tlsRequired: true,
          tlsCaFile: '/run/ledger-ticketing-trust/ca.crt',
        })
        : this.ledger ??= createInternalTcpClient({
          hostEnvKeys: ['OPERATIONS_LEDGER_SERVICE_HOST', 'OPERATIONS_LEDGER_HOST'],
          portEnvKeys: ['OPERATIONS_LEDGER_SERVICE_PORT', 'OPERATIONS_LEDGER_PORT'],
          defaultHost: 'operations-ledger-service',
          defaultPort: 7001,
        });
      return await firstValueFrom(ledger.send<unknown>({ cmd },
        withInternalToken({ tenantId: body.tenantId, body })).pipe(timeout(5000)));
    } catch {
      throw new ServiceUnavailableException('COMMAND_TOWER_OWNER_READ_UNAVAILABLE');
    }
  }
}
