import {
  TicketingGroupRoutingCameraSelectionsV3Schema,
  TicketingGroupRoutingDraftSaveV3RequestSchema,
  TicketingGroupRoutingPolicyV3Schema,
  TicketingGroupRoutingPublishV3RequestSchema,
  TicketingGroupRoutingPublishV3ResultSchema,
  TicketingGroupRoutingReadinessV3RequestSchema,
  TicketingGroupRoutingRuleV3Schema,
  TicketingGroupRoutingScopedReadinessV3RequestSchema,
  TicketingGroupRoutingScopedPublishV3RequestSchema,
  type TicketingGroupRoutingPolicyV3,
  type TicketingGroupRoutingRuleV3,
} from '@veyviz/contracts/dist/ticketing-group-routing-v3';
import type { ClientSession, Connection } from 'mongoose';
import { z } from 'zod';
import { TicketingPublishedListRequestV3Schema } from '@veyviz/contracts/dist/ticketing-routing-published-list-v3';
import { AlertTypeEntity } from '../models/alert-type.model';
import { AlertTriageGenerationEntity } from '../models/alert-triage.model';
import { assertWorkspaceActive } from '../services/alerts-workspace.store';
import { selectUniqueCatalogType, typeSemanticRevision } from './alert-type-catalog-selection';
import { touchActiveAlertsTenant } from '../notification-decisions/alerts-tenant-fence';
import { policyHash, ref, type PolicyTransaction } from './response-policy.contract';
import { MongoResponsePolicyStore, policyCatalogFenceScope, RESPONSE_POLICY_MODEL, type ResponsePolicyRecord } from './response-policy.store';
import type { GenericCameraScopeProjection } from './response-policy-v2-generic-camera-authority';
import {
  checkTicketingGroupRoutingReadiness,
  type TicketingGroupRoutingRuleFacts,
} from './ticketing-group-routing-readiness';

const HEAD = 'ticketing.v3.head';
const REVISION = 'ticketing.v3.revision';
const COMMAND = 'ticketing.v3.command';
const SELECTOR = 'ticketing.v3.selector';
const SOURCE_SELECTION = 'ticketing.v3.source-selection';
export const TICKETING_SOURCE_BINDING_KIND = 'ticketing.v3.source-binding';
const HEAD_KEY = 'head';
const publishedSelector = TicketingGroupRoutingPolicyV3Schema.innerType().pick({ tenantId: true, siteId: true })
  .merge(TicketingGroupRoutingRuleV3Schema.pick({ areaId: true, alertTypeKey: true })).strict();
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const sourceSelector = publishedSelector.omit({ areaId: true }).extend({ registryId: ref }).strict();
const bindingIdentity = publishedSelector.extend({
  registryId: ref, published: TicketingGroupRoutingReadinessV3RequestSchema.shape.draft,
}).strict();
const binding = bindingIdentity.merge(TicketingGroupRoutingRuleV3Schema.pick({
  ruleId: true, areaRevision: true, alertTypeRevision: true,
})).strict();
const bindingRequest = bindingIdentity.extend({ expectedBindingDigest: digest.nullable() }).strict();
const admittedSource = sourceSelector.merge(TicketingGroupRoutingRuleV3Schema.pick({ alertTypeRevision: true }))
  .extend({ principalId: ref }).strict();
type PublishedSourceBinding = z.infer<typeof binding>;
type SourceRuleScope = Omit<z.infer<typeof bindingIdentity>, 'published'>;

export function ticketingSourceBindingKey(source: z.infer<typeof sourceSelector>) {
  return policyHash([source.siteId, source.registryId, source.alertTypeKey]);
}

type Custody = ReturnType<typeof TicketingGroupRoutingReadinessV3RequestSchema.parse>['draft'];
type CameraSelections = z.infer<typeof TicketingGroupRoutingScopedReadinessV3RequestSchema>['cameraSelections'];
const readinessRequest = z.union([TicketingGroupRoutingReadinessV3RequestSchema, TicketingGroupRoutingScopedReadinessV3RequestSchema]);
const publishRequest = z.union([TicketingGroupRoutingPublishV3RequestSchema, TicketingGroupRoutingScopedPublishV3RequestSchema]);
type Publication = ReturnType<typeof TicketingGroupRoutingPublishV3ResultSchema.parse>;
type Actor = { tenantId: string; siteId: string; actorId: string };
type Head = { siteId: string; revision: number; publishedRevision?: number; cameraSelectionsRequired?: boolean };
type SelectorClaim = { policyId: string | null; revision: number };
type PolicyReader = Pick<PolicyTransaction, 'get'>;
type CurrentCamera = Awaited<ReturnType<GenericCameraScopeProjection['readCurrentScopeInSession']>>;
type Saved = { status: 'saved'; draft: Custody };
type Receipt = { hash: string; result: Saved | Publication };

type ExternalSourceRuleFacts = Omit<TicketingGroupRoutingRuleFacts, 'alertType'>;
const selectorClaim = z.object({ policyId: ref.nullable(), revision: z.number().int().positive().safe() }).strict();

export interface TicketingGroupRoutingPublicationAuthority {
  allowsConfigure(session: ClientSession, actor: Actor): Promise<boolean | null>;
  /** Resolve current owner facts for the exact persisted rules. External reads cannot share this Mongo transaction. */
  currentRules(session: ClientSession, actor: Actor, draft: TicketingGroupRoutingPolicyV3):
    Promise<ReadonlyMap<string, TicketingGroupRoutingRuleFacts> | null>;
  currentSourceRule?(session: ClientSession, actor: Actor, source: SourceRuleScope, rule: TicketingGroupRoutingRuleV3):
    Promise<ExternalSourceRuleFacts | null>;
  /** Resolve current configure-operator access to every exact camera in the signed read. */
  allowsReadPublishedCameras?(actor: Actor, registryIds: readonly string[]): Promise<boolean>;
}

const blocked = <Code extends string>(code: Code) => ({ status: 'blocked', code } as const);

function custody(policy: TicketingGroupRoutingPolicyV3): Custody {
  const { tenantId, siteId, policyId, revision } = policy;
  return { tenantId, siteId, policyId, revision, digest: policyHash(policy) };
}

function selectorKeys(policy: TicketingGroupRoutingPolicyV3) {
  return policy.rules.map(rule => policyHash([policy.siteId, rule.areaId, rule.alertTypeKey]));
}

function readRevision(tx: PolicyReader, policyId: string, tenantId: string, siteId: string, revision: number) {
  return tx.get<unknown>(REVISION, String(revision)).then(raw => {
    const parsed = TicketingGroupRoutingPolicyV3Schema.safeParse(raw);
    if (!parsed.success) return null;
    const policy = parsed.data;
    return policy.policyId === policyId && policy.tenantId === tenantId && policy.siteId === siteId &&
      policy.revision === revision ? policy : null;
  });
}

export class TicketingGroupRoutingPublicationOwner {
  constructor(
    private readonly connection: Connection,
    private readonly store: MongoResponsePolicyStore,
    private readonly authority?: TicketingGroupRoutingPublicationAuthority,
    private readonly enabled = false,
    private readonly cameraAuthority?: Pick<GenericCameraScopeProjection, 'currentScopeInSession' | 'readCurrentScopeInSession'>,
  ) {}

  async listPublishedRules(actor: Actor, raw: unknown) {
    const unavailable = { status: 'unavailable' as const };
    const parsed = TicketingPublishedListRequestV3Schema.safeParse(raw);
    const readAuthority = this.authority?.allowsReadPublishedCameras?.bind(this.authority);
    const cameras = this.cameraAuthority;
    if (!this.enabled || !parsed.success || !readAuthority || !cameras || !this.store.usesConnection(this.connection)) return unavailable;
    const { tenantId, siteId, registryIds, cursor, limit, includeBindingDigest } = parsed.data;
    if (actor.tenantId !== tenantId || actor.siteId !== siteId || !ref.safeParse(actor.actorId).success) return unavailable;
    const scopeDigest = policyHash([tenantId, siteId, actor.actorId, [...registryIds].sort(),
      ...(includeBindingDigest ? [true] : [])]);
    if (cursor && cursor.scopeDigest !== scopeDigest) return unavailable;
    try {
      if (!await readAuthority(actor, registryIds)) return unavailable;
      const result = await this.connection.transaction(async session => {
        const workspace = await this.connection.model<AlertTriageGenerationEntity>(AlertTriageGenerationEntity.name)
          .findOne({ tenantId }).maxTimeMS(3000).session(session).lean().exec();
        if (!workspace) return unavailable;
        assertWorkspaceActive(workspace);

        const model = this.connection.model<ResponsePolicyRecord<unknown>>(RESPONSE_POLICY_MODEL);
        const catalogId = policyCatalogFenceScope(tenantId).policyId;
        const reader = (policyId: string): PolicyReader => ({
          get: async <T>(kind: string, key: string) => {
            const found = await model.findOne({ tenantId, policyId, kind, key }).select({ data: 1, _id: 0 })
              .maxTimeMS(3000).session(session).lean().exec();
            return found ? found.data as T : null;
          },
        });
        const catalog = reader(catalogId);
        const rows = await model.find({ tenantId, policyId: catalogId, kind: TICKETING_SOURCE_BINDING_KIND,
          'data.siteId': siteId, 'data.registryId': { $in: registryIds }, ...(cursor ? { key: { $gt: cursor.afterKey } } : {}),
        }).sort({ key: 1 }).limit(limit + 1).select({ key: 1, data: 1, _id: 0 }).maxTimeMS(3000).session(session).lean().exec();
        const requestedCameras = new Set(registryIds);
        const cameraScopes = new Map<string, CurrentCamera>();
        const items: { registryId: string; published: Custody; rule: TicketingGroupRoutingRuleV3; bindingDigest?: string }[] = [];
        for (const row of rows.slice(0, limit)) {
          const selected = binding.safeParse(row.data);
          if (!selected.success) return unavailable;
          const source = selected.data;
          const { published } = source;
          if (!requestedCameras.has(source.registryId) || source.tenantId !== tenantId || source.siteId !== siteId || published.tenantId !== tenantId ||
              published.siteId !== siteId || row.key !== ticketingSourceBindingKey(source)) return unavailable;
          const claim = selectorClaim.safeParse(await catalog.get(SELECTOR, policyHash([siteId, source.areaId, source.alertTypeKey])));
          if (!claim.success) return unavailable;
          if (claim.data.policyId !== published.policyId || claim.data.revision !== published.revision) continue;
          const current = await this.currentBindingRule(reader(published.policyId), source, published);
          if (!current || current.rule.ruleId !== source.ruleId || current.rule.areaRevision !== source.areaRevision ||
              current.rule.alertTypeRevision !== source.alertTypeRevision) return unavailable;
          let camera = cameraScopes.get(source.registryId);
          if (!camera) {
            camera = await cameras.readCurrentScopeInSession(session, tenantId, source.registryId);
            if (camera.tenantId !== tenantId || camera.siteId !== siteId || camera.registryId !== source.registryId) return unavailable;
            cameraScopes.set(source.registryId, camera);
          }
          const facts = await this.readSourceRuleFacts(session, actor, source, current.rule, camera);
          if (!this.matchesRuleFacts(source, current.rule, facts)) return unavailable;
          items.push({ registryId: source.registryId, published, rule: current.rule,
            ...(includeBindingDigest ? { bindingDigest: policyHash(source) } : {}) });
        }
        const nextCursor = rows.length > limit ? { afterKey: rows[limit - 1].key, scopeDigest } : undefined;
        if (nextCursor && !digest.safeParse(nextCursor.afterKey).success) return unavailable;
        return { status: 'available' as const, items, ...(nextCursor ? { nextCursor } : {}) };
      }, { readConcern: { level: 'snapshot' }, maxCommitTimeMS: 3000 });
      return result.status === 'available' && await readAuthority(actor, registryIds) ? result : unavailable;
    } catch { return unavailable; }
  }

  async saveDraft(actor: Actor, raw: unknown) {
    if (this.enabled !== true) return blocked('feature_disabled');
    const request = TicketingGroupRoutingDraftSaveV3RequestSchema.parse(raw);
    const { policy, commandId, expectedRevision } = request;
    if (policy.state !== 'draft') return blocked('draft_conflict');
    return this.withPolicy(actor, custody(policy), async ({ tx }) => {
      const head = await tx.get<Head>(HEAD, HEAD_KEY);
      if (head && head.siteId !== actor.siteId) return blocked('scope_denied');
      const hash = policyHash(['save', actor.actorId, request]);
      const receipt = await tx.get<Receipt>(COMMAND, commandId);
      if (receipt) return receipt.hash === hash && receipt.result?.status === 'saved' ? receipt.result : blocked('command_conflict');
      if ((head?.revision ?? 0) !== expectedRevision) return blocked('draft_conflict');
      if (head && !await readRevision(tx, policy.policyId, policy.tenantId, policy.siteId, head.revision)) {
        return blocked('draft_conflict');
      }
      const result: Saved = { status: 'saved', draft: custody(policy) };
      await tx.append(REVISION, String(policy.revision), policy);
      await tx.put(HEAD, HEAD_KEY, { ...head, siteId: policy.siteId, revision: policy.revision });
      await tx.append(COMMAND, commandId, { hash, result });
      return result;
    });
  }

  async readiness(actor: Actor, raw: unknown) {
    if (this.enabled !== true) return blocked('feature_disabled');
    const request = readinessRequest.parse(raw);
    const { draft } = request;
    return this.withPolicy(actor, draft, async ({ tx, session }) => {
      const head = await tx.get<Head>(HEAD, HEAD_KEY);
      const persistedDraft = await this.currentDraft(tx, head, draft);
      if (!persistedDraft) return blocked('draft_conflict');
      return this.readDraftReadiness(session, actor, persistedDraft, request);
    });
  }

  async publish(actor: Actor, raw: unknown): Promise<Publication> {
    if (this.enabled !== true) return blocked('feature_disabled');
    const request = publishRequest.parse(raw);
    const { draft, commandId } = request;
    return this.withPolicy(actor, draft, async ({ tx, catalog, session }) => {
      const head = await tx.get<Head>(HEAD, HEAD_KEY);
      if (head?.siteId !== draft.siteId) return blocked('draft_conflict');
      const hash = policyHash(['publish', actor.actorId, request]);
      const receipt = await tx.get<Receipt>(COMMAND, commandId);
      if (receipt) {
        return receipt.hash === hash && receipt.result?.status === 'published'
          ? TicketingGroupRoutingPublishV3ResultSchema.parse(receipt.result) : blocked('command_conflict');
      }
      const persistedDraft = await this.currentDraft(tx, head, draft);
      if (!persistedDraft || !Number.isSafeInteger(draft.revision + 1)) return blocked('draft_conflict');
      const readiness = await this.readDraftReadiness(session, actor, persistedDraft, request);
      if (readiness.status !== 'ready') return readiness;
      if (readiness.readinessDigest !== request.readinessDigest) return blocked('readiness_conflict');

      const oldKeys = await this.previousSelectors(tx, catalog, draft, head.publishedRevision);
      if (!oldKeys) return blocked('authority_unavailable');
      const newKeys = new Set(selectorKeys(persistedDraft));
      for (const key of newKeys) {
        const claim = await catalog.get<SelectorClaim>(SELECTOR, key);
        if (claim && (claim.policyId !== null && (claim.policyId !== draft.policyId || !oldKeys.includes(key)))) {
          return blocked('readiness_conflict');
        }
      }

      const published = TicketingGroupRoutingPolicyV3Schema.parse({
        ...persistedDraft, revision: draft.revision + 1, state: 'published',
      });
      const result = TicketingGroupRoutingPublishV3ResultSchema.parse({
        status: 'published', draft, published: custody(published), commandId,
      });
      for (const key of oldKeys) {
        if (!newKeys.has(key)) await catalog.put(SELECTOR, key, { policyId: null, revision: published.revision });
      }
      for (const key of newKeys) {
        await catalog.put(SELECTOR, key, { policyId: draft.policyId, revision: published.revision });
      }
      const cameraSelections = 'cameraSelections' in request ? request.cameraSelections : undefined;
      if (cameraSelections) await tx.append(SOURCE_SELECTION, String(published.revision), cameraSelections);
      await tx.append(REVISION, String(published.revision), published);
      await tx.put(HEAD, HEAD_KEY, { siteId: draft.siteId, revision: published.revision, publishedRevision: published.revision,
        ...(cameraSelections ? { cameraSelectionsRequired: true } : {}) });
      await tx.append(COMMAND, commandId, { hash, result });
      return result;
    });
  }

  /** The incident owner must supply the selector from its authoritative camera, area and catalog data. */
  async resolvePublishedRuleInSession(session: ClientSession, source: z.infer<typeof publishedSelector>) {
    if (this.enabled !== true) return blocked('feature_disabled');
    const parsed = publishedSelector.safeParse(source);
    if (!parsed.success) return blocked('selector_invalid');
    if (!this.store.usesConnection(this.connection) || !session.inTransaction() ||
        Reflect.get(session, 'client') !== this.connection.getClient()) return blocked('authority_unavailable');
    const { tenantId, siteId, areaId, alertTypeKey } = parsed.data;
    const catalogId = policyCatalogFenceScope(tenantId).policyId;
    return this.store.inSession(tenantId, catalogId, session, async catalog => {
      await touchActiveAlertsTenant(this.connection, session, tenantId);
      const claim = await catalog.get<SelectorClaim>(SELECTOR, policyHash([siteId, areaId, alertTypeKey]));
      if (!claim || claim.policyId === null) return blocked('selector_unavailable');
      const { policyId, revision } = claim;
      if (!ref.safeParse(policyId).success || !Number.isSafeInteger(revision) || revision < 1)
        return blocked('selector_conflict');
      return this.store.inSession(tenantId, policyId, session, async tx => {
        const selected = await this.currentPublishedRule(tx, parsed.data, policyId, revision);
        return selected ? { status: 'resolved' as const, published: custody(selected.policy), rule: selected.rule }
          : blocked('selector_conflict');
      });
    });
  }

  /** Advance only a single-rule, single-binding policy under the tenant catalog fence. */
  async advanceBoundStaffGroup(actor: Actor, raw: unknown) {
    if (!this.enabled) return blocked('feature_disabled');
    const request = bindingIdentity.extend({ expectedBindingDigest: digest, staffGroupRevision: z.number().int().positive().safe(), commandId: ref }).strict().safeParse(raw);
    if (!request.success) return blocked('selector_invalid');
    const { expectedBindingDigest, staffGroupRevision, commandId, published, ...source } = request.data;
    if (published.tenantId !== source.tenantId || published.siteId !== source.siteId) return blocked('scope_denied');
    return this.withPolicy(actor, published, async ({ tx, catalog, session }) => {
      const hash = policyHash(['advance-bound-staff-group', actor.actorId, request.data]);
      const receipt = await tx.get<{ hash: string; result: { status: 'advanced'; published: Custody; bindingDigest: string; commandId: string } }>(COMMAND, commandId);
      if (receipt) return receipt.hash === hash && receipt.result?.status === 'advanced' &&
        receipt.result.commandId === commandId ? receipt.result : blocked('command_conflict');
      const head = await tx.get<Head>(HEAD, HEAD_KEY);
      if (!head || head.revision !== published.revision || head.publishedRevision !== published.revision || !head.cameraSelectionsRequired)
        return blocked('draft_conflict');
      const current = await this.currentBindingRule(tx, source, published);
      if (!current || current.policy.rules.length !== 1 || staffGroupRevision <= current.rule.staffGroupRevision ||
          !Number.isSafeInteger(published.revision + 1)) return blocked('selector_conflict');
      const selections = TicketingGroupRoutingCameraSelectionsV3Schema.safeParse(await tx.get(SOURCE_SELECTION, String(published.revision)));
      if (!selections.success || selections.data.length !== 1 || selections.data[0].ruleId !== current.rule.ruleId ||
          selections.data[0].registryId !== source.registryId) return blocked('selector_conflict');
      const key = ticketingSourceBindingKey(source);
      const existing = binding.safeParse(await catalog.get(TICKETING_SOURCE_BINDING_KIND, key));
      if (!existing.success || policyHash(existing.data) !== expectedBindingDigest ||
          policyHash(existing.data.published) !== policyHash(published) || !this.matchesSource(existing.data, source) ||
          existing.data.areaId !== source.areaId || existing.data.ruleId !== current.rule.ruleId ||
          existing.data.areaRevision !== current.rule.areaRevision || existing.data.alertTypeRevision !== current.rule.alertTypeRevision)
        return blocked('source_binding_conflict');
      const rows = await this.connection.model<ResponsePolicyRecord<unknown>>(RESPONSE_POLICY_MODEL).find({
        tenantId: source.tenantId, policyId: policyCatalogFenceScope(source.tenantId).policyId,
        kind: TICKETING_SOURCE_BINDING_KIND, 'data.published.policyId': published.policyId,
      }).limit(2).select({ key: 1, _id: 0 }).maxTimeMS(3000).session(session).lean().exec();
      if (rows.length !== 1 || rows[0].key !== key) return blocked('selector_conflict');
      const selector = policyHash([source.siteId, source.areaId, source.alertTypeKey]);
      const claim = selectorClaim.safeParse(await catalog.get(SELECTOR, selector));
      if (!claim.success || claim.data.policyId !== published.policyId || claim.data.revision !== published.revision)
        return blocked('selector_conflict');
      const rule = { ...current.rule, staffGroupRevision };
      const facts = await this.readSourceRuleFacts(session, actor, source, rule);
      if (!this.matchesRuleFacts(source, rule, facts)) return blocked('authority_unavailable');
      const next = TicketingGroupRoutingPolicyV3Schema.parse({ ...current.policy, revision: published.revision + 1, rules: [rule] });
      const nextCustody = custody(next);
      const nextBinding = binding.parse({ ...existing.data, published: nextCustody });
      await tx.append(REVISION, String(next.revision), next);
      await tx.append(SOURCE_SELECTION, String(next.revision), selections.data);
      await tx.put(HEAD, HEAD_KEY, { ...head, revision: next.revision, publishedRevision: next.revision });
      await catalog.put(SELECTOR, selector, { policyId: published.policyId, revision: next.revision });
      await catalog.put(TICKETING_SOURCE_BINDING_KIND, key, nextBinding);
      const result = { status: 'advanced' as const, published: nextCustody, bindingDigest: policyHash(nextBinding), commandId };
      await tx.append(COMMAND, commandId, { hash, result });
      return result;
    });
  }

  async publishSourceBinding(actor: Actor, raw: unknown) {
    if (this.enabled !== true) return blocked('feature_disabled');
    const parsed = bindingRequest.safeParse(raw);
    if (!parsed.success) return blocked('selector_invalid');
    const { expectedBindingDigest, published, ...source } = parsed.data;
    if (published.tenantId !== source.tenantId || published.siteId !== source.siteId) return blocked('scope_denied');
    return this.withPolicy(actor, published, async ({ tx, catalog, session }) => {
      const current = await this.verifiedBindingRule(session, actor, source, published, tx, catalog);
      if (!current) return blocked('authority_unavailable');
      const { ruleId, areaRevision, alertTypeRevision } = current.rule;
      const row = binding.parse({ ...source, published, ruleId, areaRevision, alertTypeRevision });
      const key = ticketingSourceBindingKey(source);
      const prior = await catalog.get<unknown>(TICKETING_SOURCE_BINDING_KIND, key);
      const existing = binding.safeParse(prior);
      const bindingDigest = policyHash(row);
      if (prior !== null && (!existing.success || !this.matchesSource(existing.data, source))) return blocked('source_binding_conflict');
      const existingDigest = existing.success ? policyHash(existing.data) : null;
      if (existingDigest === bindingDigest) return { status: 'published' as const, binding: row, bindingDigest };
      if (existingDigest !== expectedBindingDigest) return blocked('source_binding_conflict');
      await catalog.put(TICKETING_SOURCE_BINDING_KIND, key, row);
      return { status: 'published' as const, binding: row, bindingDigest };
    });
  }

  /** The caller supplies the committed source principal, registry and catalog revision, never an area. */
  async resolvePublishedSourceInSession(session: ClientSession, input: z.infer<typeof admittedSource>) {
    return this.resolveSourceBindingInSession(session, input, true);
  }

  /** Checks the local publication and catalog in the ingest transaction. Live owner facts are rechecked before opening. */
  async resolveNativeSourceInSession(session: ClientSession, input: z.infer<typeof admittedSource>) {
    return this.resolveSourceBindingInSession(session, input, false);
  }

  private async resolveSourceBindingInSession(session: ClientSession, input: z.infer<typeof admittedSource>, verifyLive: boolean) {
    if (this.enabled !== true) return blocked('feature_disabled');
    const parsed = admittedSource.safeParse(input);
    if (!parsed.success) return blocked('selector_invalid');
    if (!this.store.usesConnection(this.connection) || !session.inTransaction() ||
        Reflect.get(session, 'client') !== this.connection.getClient()) return blocked('authority_unavailable');
    const { tenantId, siteId, principalId, alertTypeRevision } = parsed.data;
    const catalogId = policyCatalogFenceScope(tenantId).policyId;
    return this.store.inSession(tenantId, catalogId, session, async catalog => {
      await touchActiveAlertsTenant(this.connection, session, tenantId);
      const raw = await catalog.get<unknown>(TICKETING_SOURCE_BINDING_KIND, ticketingSourceBindingKey(parsed.data));
      if (raw === null) return blocked('source_binding_unavailable');
      const found = binding.safeParse(raw);
      if (!found.success || !this.matchesSource(found.data, parsed.data) || found.data.alertTypeRevision !== alertTypeRevision ||
          found.data.published.tenantId !== tenantId || found.data.published.siteId !== siteId)
        return blocked('source_binding_conflict');
      const row = found.data;
      return this.store.inSession(tenantId, row.published.policyId, session, async tx => {
        const current = await this.verifiedBindingRule(session, { tenantId, siteId, actorId: principalId },
          row, row.published, tx, catalog, verifyLive);
        if (!current || current.rule.ruleId !== row.ruleId || current.rule.areaRevision !== row.areaRevision ||
            current.rule.alertTypeRevision !== row.alertTypeRevision) return blocked('source_binding_conflict');
        return { status: 'resolved' as const, binding: row, bindingDigest: policyHash(row), rule: current.rule };
      });
    });
  }

  private matchesSource(row: PublishedSourceBinding, source: z.infer<typeof sourceSelector>) {
    return row.tenantId === source.tenantId && row.siteId === source.siteId && row.registryId === source.registryId &&
      row.alertTypeKey === source.alertTypeKey;
  }

  private async currentPublishedRule(tx: PolicyReader, source: z.infer<typeof publishedSelector>, policyId: string, revision: number) {
    const { tenantId, siteId, areaId, alertTypeKey } = source;
    const head = await tx.get<Head>(HEAD, HEAD_KEY);
    if (!head || head.siteId !== siteId || head.publishedRevision !== revision ||
        !Number.isSafeInteger(head.revision) || head.revision < revision) return null;
    const policy = await readRevision(tx, policyId, tenantId, siteId, revision);
    if (policy?.state !== 'published') return null;
    const matches = policy.rules.filter(rule => rule.areaId === areaId && rule.alertTypeKey === alertTypeKey);
    return matches.length === 1 ? { policy, rule: matches[0], cameraSelectionsRequired: head.cameraSelectionsRequired } : null;
  }

  private async verifiedBindingRule(session: ClientSession, actor: Actor, source: SourceRuleScope,
    published: Custody, tx: PolicyTransaction, catalog: PolicyTransaction, verifyLive = true) {
    const { siteId, areaId, alertTypeKey } = source;
    const claim = await catalog.get<SelectorClaim>(SELECTOR, policyHash([siteId, areaId, alertTypeKey]));
    if (!claim || claim.policyId !== published.policyId || claim.revision !== published.revision) return null;
    const current = await this.currentBindingRule(tx, source, published);
    if (!current) return null;
    const { rule } = current;
    if (!verifyLive) return (await this.currentSourceTypeRevision(session, source)) === rule.alertTypeRevision ? current : null;
    const facts = await this.readSourceRuleFacts(session, actor, source, rule);
    return this.matchesRuleFacts(source, rule, facts) ? current : null;
  }

  private async currentBindingRule(tx: PolicyReader, source: SourceRuleScope, published: Custody) {
    const current = await this.currentPublishedRule(tx, source, published.policyId, published.revision);
    if (!current || custody(current.policy).digest !== published.digest) return null;
    const { rule } = current;
    if (current.cameraSelectionsRequired) {
      const retained = TicketingGroupRoutingCameraSelectionsV3Schema.safeParse(await tx.get(SOURCE_SELECTION, String(published.revision)));
      if (!retained.success || !retained.data.some(item => item.ruleId === rule.ruleId && item.registryId === source.registryId)) return null;
    }
    return current;
  }

  private matchesRuleFacts(source: SourceRuleScope, rule: TicketingGroupRoutingRuleV3, facts?: TicketingGroupRoutingRuleFacts | null) {
    const { tenantId, siteId } = source;
    const required = [
      [facts?.area, rule.areaId, rule.areaRevision], [facts?.alertType, rule.alertTypeKey, rule.alertTypeRevision],
      [facts?.staffGroup, rule.staffGroupId, rule.staffGroupRevision], [facts?.workflow, rule.workflowId, rule.workflowRevision],
    ] as const;
    return required.every(([fact, id, revision]) => fact?.active === true && fact.tenantId === tenantId &&
      fact.siteId === siteId && fact.id === id && fact.revision === revision);
  }

  private async currentSourceTypeRevision(session: ClientSession, source: SourceRuleScope, currentCamera?: CurrentCamera) {
    if (!this.cameraAuthority) return null;
    const { tenantId, siteId, registryId, alertTypeKey } = source;
    let camera;
    try { camera = currentCamera ?? await this.cameraAuthority.currentScopeInSession(session, tenantId, registryId); }
    catch (error) {
      if (error instanceof Error && error.message === 'generic_camera_scope_unavailable') return null;
      throw error;
    }
    if (camera.tenantId !== tenantId || camera.siteId !== siteId || camera.registryId !== registryId) return null;
    const types = await this.connection.model<AlertTypeEntity>(AlertTypeEntity.name).find({ tenantId, key: alertTypeKey })
      .limit(1001).maxTimeMS(3000).session(session).lean().exec();
    const type = selectUniqueCatalogType(types, tenantId, alertTypeKey, {
      cameraId: registryId, siteId,
      ...(camera.agentId ? { agentId: camera.agentId } : {}),
      ...(camera.floorId ? { floorId: camera.floorId } : {}),
      ...(camera.zoneId ? { zoneId: camera.zoneId } : {}),
    });
    return type ? typeSemanticRevision(type) : null;
  }

  private async readSourceRuleFacts(session: ClientSession, actor: Actor, source: SourceRuleScope, rule: TicketingGroupRoutingRuleV3,
    camera?: CurrentCamera) {
    const { tenantId, siteId, registryId, alertTypeKey } = source;
    const revision = await this.currentSourceTypeRevision(session, source, camera);
    if (revision !== rule.alertTypeRevision) return null;
    try {
      const external = await this.authority?.currentSourceRule?.(session, actor,
        { tenantId, siteId, registryId, alertTypeKey, areaId: source.areaId }, rule);
      return external ? { ...external, alertType: { active: true, tenantId, siteId, id: alertTypeKey, revision } } : null;
    } catch { return null; }
  }

  private async readDraftReadiness(session: ClientSession, actor: Actor, draftPolicy: TicketingGroupRoutingPolicyV3,
    request: { draft: Custody; cameraSelections?: CameraSelections },
  ) {
    const { draft, cameraSelections } = request;
    const result = checkTicketingGroupRoutingReadiness({ draft }, {
      enabled: true, authorizedScope: actor, persistedDraft: draftPolicy,
      currentRules: cameraSelections ? await this.readSelectedRules(session, actor, draftPolicy, cameraSelections)
        : await this.readRules(session, actor, draftPolicy),
    });
    if (result.status !== 'ready' || !cameraSelections) return result;
    const selected = cameraSelections.map(({ ruleId, registryId }) => JSON.stringify([ruleId, registryId])).sort();
    return { ...result, readinessDigest: policyHash(['ticketing-group-routing-camera-readiness-v3', result.readinessDigest, selected]) };
  }

  private async readSelectedRules(session: ClientSession, actor: Actor, draft: TicketingGroupRoutingPolicyV3, selections: CameraSelections) {
    if (selections.length !== draft.rules.length) return null;
    const byRule = new Map(selections.map(({ ruleId, registryId }) => [ruleId, registryId]));
    const uniqueSources = new Set<string>();
    const facts = new Map<string, TicketingGroupRoutingRuleFacts>();
    const { tenantId, siteId } = draft;
    for (const rule of draft.rules) {
      const registryId = byRule.get(rule.ruleId);
      if (!registryId) return null;
      const source = { tenantId, siteId, registryId, areaId: rule.areaId, alertTypeKey: rule.alertTypeKey };
      const key = ticketingSourceBindingKey(source);
      if (uniqueSources.has(key)) return null;
      uniqueSources.add(key);
      const current = await this.readSourceRuleFacts(session, actor, source, rule);
      if (!current) return null;
      facts.set(rule.ruleId, current);
    }
    return facts;
  }

  private async currentDraft(tx: PolicyTransaction, head: Head | null, draft: Custody) {
    if (!head || head.siteId !== draft.siteId || head.revision !== draft.revision) return null;
    const policy = await readRevision(tx, draft.policyId, draft.tenantId, draft.siteId, draft.revision);
    return policy?.state === 'draft' && policyHash(policy) === draft.digest ? policy : null;
  }

  private async previousSelectors(tx: PolicyTransaction, catalog: PolicyTransaction, draft: Custody, revision?: number) {
    if (revision === undefined) return [];
    if (!Number.isSafeInteger(revision) || revision >= draft.revision) return null;
    const previous = await readRevision(tx, draft.policyId, draft.tenantId, draft.siteId, revision);
    if (previous?.state !== 'published') return null;
    const keys = selectorKeys(previous);
    for (const key of keys) {
      const claim = await catalog.get<SelectorClaim>(SELECTOR, key);
      if (claim?.policyId !== draft.policyId || claim.revision !== revision) return null;
    }
    return keys;
  }

  private async readRules(session: ClientSession, actor: Actor, draft: TicketingGroupRoutingPolicyV3) {
    try { return await this.authority?.currentRules(session, actor, draft) ?? null; }
    catch { return null; }
  }

  private async withPolicy<T>(
    actor: Actor,
    scope: Custody,
    work: (input: { tx: PolicyTransaction; catalog: PolicyTransaction; session: ClientSession }) => Promise<T>,
  ) {
    if (actor.tenantId !== scope.tenantId || actor.siteId !== scope.siteId || !ref.safeParse(actor.actorId).success) {
      return blocked('scope_denied');
    }
    if (!this.authority || !this.store.usesConnection(this.connection)) return blocked('authority_unavailable');
    const catalogId = policyCatalogFenceScope(scope.tenantId).policyId;
    return this.store.transaction(scope.tenantId, catalogId, async catalog => {
      const session = catalog.session;
      if (!session?.inTransaction()) return blocked('authority_unavailable');
      await touchActiveAlertsTenant(this.connection, session, scope.tenantId);
      let permitted: boolean | null;
      try { permitted = await this.authority!.allowsConfigure(session, actor); }
      catch { return blocked('authority_unavailable'); }
      if (permitted !== true) return permitted === false ? blocked('scope_denied') : blocked('authority_unavailable');
      return this.store.inSession(scope.tenantId, scope.policyId, session, tx => work({ tx, catalog, session }));
    });
  }
}
