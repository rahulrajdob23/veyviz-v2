import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { RequestMethod } from '@nestjs/common';
// By path: the capability-pack catalog is deliberately NOT on the `@veyviz/shared` barrel, which
// is bundled into `apps/web` (see the island note in `libs/shared/src/index.ts`).
import { CAPABILITY_PACK_CATALOG } from '@veyviz/shared/dist/domain/capability-pack-catalog';
import { PERMISSIONS_KEY } from '../../auth/permissions.decorator';
import { ROLES_KEY } from '../../auth/roles.decorator';
import { DrawingRevisionsController } from './drawing-revisions.controller';
import {
  DrawingRevisionsService,
  selectAlertType,
} from './drawing-revisions.service';

/**
 * Pack-14 Phase B. The security boundary on eleven new routes, read off the decorators the guards
 * really read rather than off a list restated here.
 *
 * DERIVED, NOT ENUMERATED. Every route on the controller is walked, and each is required to carry
 * a role set and a permission consistent with its HTTP method — so a twelfth route added with no
 * `@RequirePermission`, or a write route that lets a viewer in, goes red here rather than on the
 * cell. An enumerated list would have to be edited in the same commit as the route it is meant to
 * police, which is the one edit that cannot prove anything.
 */

const READ_PERMISSION = 'topology.ai_rule_criteria.read';
const WRITE_PERMISSION = 'topology.ai_rule_criteria.write';

type RouteFacts = {
  name: string;
  path: string;
  method: RequestMethod;
  roles: string[] | undefined;
  permissions: string[] | undefined;
};

function routes(): RouteFacts[] {
  const prototype = DrawingRevisionsController.prototype as unknown as Record<
    string,
    unknown
  >;
  return Object.getOwnPropertyNames(prototype)
    .filter((name) => name !== 'constructor')
    .map((name) => {
      const handler = prototype[name];
      return {
        name,
        path: Reflect.getMetadata(PATH_METADATA, handler as object) as string,
        method: Reflect.getMetadata(
          METHOD_METADATA,
          handler as object,
        ) as RequestMethod,
        roles: Reflect.getMetadata(ROLES_KEY, handler as object) as
          | string[]
          | undefined,
        permissions: Reflect.getMetadata(PERMISSIONS_KEY, handler as object) as
          | string[]
          | undefined,
      };
    })
    .filter((route) => route.method !== undefined);
}

describe('DrawingRevisionsController access', () => {
  it('exposes exactly the Phase B surface, including the deactivate and the delete', () => {
    const surface = routes()
      .map((route) => `${RequestMethod[route.method]} ${route.path}`)
      .sort();

    expect(surface).toEqual(
      [
        'GET :registryId/drawing-geometry',
        'POST :registryId/drawing-geometry',
        'GET :registryId/measurement-bindings',
        'POST :registryId/measurement-bindings',
        'POST :registryId/measurement-bindings/:measurementBindingId/deactivate',
        'GET :registryId/drawing-rules',
        'GET :registryId/drawing-rules/:ruleId/revisions',
        'POST :registryId/drawing-rules',
        'POST :registryId/drawing-rules/:ruleId/deactivate',
        'DELETE :registryId/drawing-rules/:ruleId',
        'GET :registryId/measurement-config-projection',
      ].sort(),
    );
  });

  it('gives a viewer the reads and refuses them every write', () => {
    for (const route of routes()) {
      const isRead = route.method === RequestMethod.GET;
      expect(route.permissions).toEqual([
        isRead ? READ_PERMISSION : WRITE_PERMISSION,
      ]);
      expect(route.roles).toEqual(isRead ? ['admin', 'viewer'] : ['admin']);
    }
  });

  /**
   * Admin ALONE is not enough — the guard chain requires the role and the permission, so this
   * asserts that no write route was given `@Roles('admin')` without a `@RequirePermission`. It is
   * the same rule `ai-rule-criteria.controller.ts` follows, restated as a check rather than a
   * convention.
   */
  it('no route relies on the admin role in place of a permission', () => {
    for (const route of routes()) {
      expect(route.permissions?.length).toBe(1);
    }
  });

  /**
   * D15b: drawing is a BASE TOOL on every plan, and "a fence that withholds a drawing key is a
   * defect, not a tier". These routes deliberately mint no new permission key, so the guarantee is
   * inherited from where the two existing keys sit — pinned here so a lane that moves them can see
   * what it is moving.
   *
   * MEASURED LIMIT, stated rather than glossed: both keys live in the `site-topology` capability
   * pack, which every seeded plan carries (`tools/deploy/tenancy-plan-catalogue.test.mjs`) — so the
   * guarantee holds today by composition rather than by construction. A future plan composed
   * without `site-topology` would withhold them. Moving them to `platform-core` is a pack-13
   * plan-composition change and is not this lane's to take.
   */
  it('the two keys the routes require are carried by a capability pack, not invented here', () => {
    const packsWithKeys = CAPABILITY_PACK_CATALOG.filter((pack) => {
      // Widened deliberately: the catalog types `permissions` as a literal tuple, so `.includes`
      // of a key the pack does not hold narrows to `never` and fails to compile rather than
      // answering false — which would make this check unable to express its own question.
      const held: readonly string[] = pack.permissions;
      return held.includes(READ_PERMISSION) && held.includes(WRITE_PERMISSION);
    }).map((pack) => pack.id);

    expect(packsWithKeys).toEqual(['site-topology']);

    const minted = new Set(
      routes().flatMap((route) => route.permissions ?? []),
    );
    expect([...minted].sort()).toEqual([READ_PERMISSION, WRITE_PERMISSION]);
  });
});

/**
 * pack-14 §2.1 — the half of the Alert Type check that is the gateway's, because the gateway is
 * the only process that talks to that owner. The other half (enabled, scope, camera) is Topology's
 * and is tested where the camera is.
 */
describe('the alert type a mapped rule is activated against', () => {
  const rows = [
    { id: 'type-1', key: 'crowd_threshold', enabled: true },
    { id: 'type-2', key: 'switched_off', enabled: false },
    { id: 'type-3', key: 'legacy_without_the_field' },
    {
      id: 'type-4',
      key: 'scoped',
      enabled: true,
      scope: { siteIds: ['site-1'] },
    },
  ];

  it('answers null for a key the tenant does not have, never a guess', () => {
    expect(selectAlertType(rows, 'no_such_alert_type_anywhere')).toBeNull();
    expect(selectAlertType([], 'crowd_threshold')).toBeNull();
  });

  it('carries the enabled flag and the scope through untouched', () => {
    expect(selectAlertType(rows, 'crowd_threshold')).toEqual({
      key: 'crowd_threshold',
      enabled: true,
    });
    expect(selectAlertType(rows, 'switched_off')).toEqual({
      key: 'switched_off',
      enabled: false,
    });
    expect(selectAlertType(rows, 'scoped')).toEqual({
      key: 'scoped',
      enabled: true,
      scope: { siteIds: ['site-1'] },
    });
  });

  /**
   * A row written before the field existed is not a row somebody switched off, and the domain
   * default for `enabled` is true. Refusing it would break existing alert types for no gain — the
   * thing being guarded is a DISABLED type, and this is not one.
   */
  it('treats a row with no enabled field as enabled, which is the domain default', () => {
    expect(selectAlertType(rows, 'legacy_without_the_field')?.enabled).toBe(
      true,
    );
  });

  it('asks the Alert Type owner only when the rule actually names one', async () => {
    const originalToken = process.env.INTERNAL_SERVICE_TOKEN;
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
    const list = jest.fn().mockResolvedValue(rows);
    const service = new DrawingRevisionsService({
      list,
    } as never);
    const sent: Array<Record<string, unknown>> = [];
    (service as unknown as { topologyClient: unknown }).topologyClient = {
      send: (_pattern: unknown, payload: Record<string, unknown>) => {
        sent.push(payload);
        return {
          subscribe: (observer: {
            next: (value: unknown) => void;
            complete: () => void;
          }) => {
            observer.next({ ok: true });
            observer.complete();
          },
        };
      },
    };

    await service.activateRule('tenant-a', 'agent-1-cam-01', { name: 'plain' });
    expect(list).not.toHaveBeenCalled();
    expect(sent[0].alertType).toBeUndefined();

    await service.activateRule('tenant-a', 'agent-1-cam-01', {
      name: 'mapped',
      alertTypeKey: 'crowd_threshold',
    });
    expect(list).toHaveBeenCalledWith('tenant-a');
    expect(sent[1].alertType).toEqual({
      key: 'crowd_threshold',
      enabled: true,
    });

    await service.activateRule('tenant-a', 'agent-1-cam-01', {
      name: 'mapped to nothing',
      alertTypeKey: 'no_such_alert_type_anywhere',
    });
    // `null`, not absent: Topology has to tell "I asked and there is none" from "nobody asked".
    expect(sent[2].alertType).toBeNull();

    if (originalToken === undefined) {
      delete process.env.INTERNAL_SERVICE_TOKEN;
    } else {
      process.env.INTERNAL_SERVICE_TOKEN = originalToken;
    }
  });
});
