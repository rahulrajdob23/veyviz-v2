import {
  ALERT_NOTIFICATION_ROUTING_ACCESS,
  ANALYTICS_NAV_ACCESS,
  DEVICES_NAV_ACCESS,
  IAM_NAV_ACCESS,
  FORENSICS_NAV_ACCESS,
  FORENSICS_SEARCH_ACCESS,
  INVENTORY_NAV_ACCESS,
  LNPR_SETTINGS_ACCESS,
  OPERATIONS_EVENT_REVIEW_ACCESS,
  OPERATIONS_LEDGER_NAV_ACCESS,
  REPORT_EXECUTE_ACCESS,
  REPORT_SUMMARY_ACCESS,
  REPORT_TEMPLATE_ACCESS,
  REPORTS_NAV_ACCESS,
  REDIS_PUBLISHER_MANAGE_ACCESS,
  ADMIN_DRAWING_TOOL_ACCESS,
  SERVICE_CLIENT_MANAGE_ACCESS,
  SETTINGS_NAV_ACCESS,
  canAccessAdminDrawingTools,
  canReadDashboardStatsForSite,
  canFetchProtectedFrontendData,
  canManageRedisPublishers,
  canRevokeIamBindings,
  hasAccess,
} from '@/lib/access-control';

describe('access-control matchers', () => {
  it('keeps Devices closed for a Viewer certificate reader and opens it for an Admin reader', () => {
    const access = { roles: ['viewer'], permissions: ['topology.device_certificates.read'], scopedPermissions: [] };
    expect(hasAccess(access, DEVICES_NAV_ACCESS)).toBe(false);
    expect(hasAccess({ ...access, roles: ['admin'] }, DEVICES_NAV_ACCESS)).toBe(true);
    expect(hasAccess({ ...access, roles: ['admin'], permissions: [] }, DEVICES_NAV_ACCESS)).toBe(false);
  });
  it('opens dashboard statistics only for the enabled site and a history permission', () => {
    const access = {
      principalType: 'user' as const,
      principalIds: ['fixture-user'],
      roles: [],
      permissions: ['analytics.history.read'],
      scopedPermissions: [],
      runtimeCapabilities: { dashboardStatsSiteId: 'site-a' },
    };

    expect(canReadDashboardStatsForSite(access, 'site-a')).toBe(true);
    expect(canReadDashboardStatsForSite(access, 'site-b')).toBe(false);
    expect(canReadDashboardStatsForSite(access, null)).toBe(false);
    expect(
      canReadDashboardStatsForSite(
        { principalType: 'user', principalIds: ['fixture-user'], roles: [],
          permissions: ['analytics.history.read'], scopedPermissions: [] },
        'site-a',
      ),
    ).toBe(false);
    expect(
      canReadDashboardStatsForSite(
        { ...access, runtimeCapabilities: { dashboardStatsSiteId: null } },
        'site-a',
      ),
    ).toBe(false);
    expect(
      canReadDashboardStatsForSite(
        { ...access, permissions: [], runtimeCapabilities: { dashboardStatsSiteId: 'site-a' } },
        'site-a',
      ),
    ).toBe(false);
  });

  it('opens non-trial dashboard statistics only with the additive capability and history permission', () => {
    const access = {
      principalType: 'user' as const,
      principalIds: ['fixture-user'], roles: [],
      permissions: ['analytics.history.read'], scopedPermissions: [],
      runtimeCapabilities: { dashboardStatsAllAuthorizedSites: true },
    };
    expect(canReadDashboardStatsForSite(access, 'site-a')).toBe(true);
    expect(canReadDashboardStatsForSite(access, 'site-b')).toBe(true);
    expect(canReadDashboardStatsForSite(access, null)).toBe(false);
    expect(canReadDashboardStatsForSite({ ...access, permissions: [] }, 'site-a')).toBe(false);
    expect(canReadDashboardStatsForSite({ ...access, runtimeCapabilities: {} }, 'site-a')).toBe(false);
    expect(canReadDashboardStatsForSite({ ...access,
      runtimeCapabilities: { dashboardStatsAllAuthorizedSites: false } }, 'site-a')).toBe(false);
  });

  it('lets LPR settings users reach the settings workspace', () => {
    expect(
      hasAccess(
        {
          permissions: ['lpr.settings.configure'],
          scopedPermissions: [],
        },
        SETTINGS_NAV_ACCESS,
      ),
    ).toBe(true);
    expect(
      hasAccess(
        {
          permissions: ['lpr.purposes.write'],
          scopedPermissions: [],
        },
        SETTINGS_NAV_ACCESS,
      ),
    ).toBe(true);
  });

  it('keeps alert notification routing closed for report and LPR read-only settings users', () => {
    const access = {
      permissions: ['report.recipients.read', 'lpr.purposes.read'],
      scopedPermissions: [],
    };

    expect(hasAccess(access, SETTINGS_NAV_ACCESS)).toBe(true);
    expect(hasAccess(access, ALERT_NOTIFICATION_ROUTING_ACCESS)).toBe(false);
    expect(
      hasAccess(
        {
          permissions: ['alerts.types.configure'],
          scopedPermissions: [],
        },
        ALERT_NOTIFICATION_ROUTING_ACCESS,
      ),
    ).toBe(true);
  });

  it('does not expose generic settings nav for service identity managers alone', () => {
    expect(
      hasAccess(
        {
          permissions: ['topology.service_identity.configure'],
          scopedPermissions: [],
        },
        SETTINGS_NAV_ACCESS,
      ),
    ).toBe(false);
  });

  it('keeps IAM/settings shells closed for mutation-only IAM permissions', () => {
    const access = {
      permissions: ['iam.roles.write', 'iam.revocations.revoke'],
      scopedPermissions: [],
    };

    expect(hasAccess(access, IAM_NAV_ACCESS)).toBe(false);
    expect(hasAccess(access, SETTINGS_NAV_ACCESS)).toBe(false);
  });

  it('allows IAM read shells only for admins with explicit IAM read permissions', () => {
    expect(
      hasAccess(
        {
          permissions: ['iam.audit.read'],
          scopedPermissions: [],
          roles: ['admin'],
        },
        IAM_NAV_ACCESS,
      ),
    ).toBe(true);
  });

  it('keeps management reads closed without admin and admin closed without reads', () => {
    expect(hasAccess({ roles: ['viewer'], permissions: ['iam.audit.read'] }, IAM_NAV_ACCESS)).toBe(false);
    expect(hasAccess({ roles: ['admin'], permissions: [] }, IAM_NAV_ACCESS)).toBe(false);
  });

  it('keeps settings IAM entry points closed for non-IAM settings permissions', () => {
    expect(
      hasAccess(
        {
          permissions: ['alerts.types.configure'],
          scopedPermissions: [],
        },
        IAM_NAV_ACCESS,
      ),
    ).toBe(false);
  });

  it('requires both admin role and binding revoke permission for revoke controls', () => {
    expect(
      canRevokeIamBindings({
        roles: ['admin'],
        permissions: ['iam.bindings.revoke'],
        scopedPermissions: [],
      }),
    ).toBe(true);
    expect(
      canRevokeIamBindings({
        roles: ['admin'],
        permissions: ['iam.bindings.read'],
        scopedPermissions: [],
      }),
    ).toBe(false);
    expect(
      canRevokeIamBindings({
        roles: ['operator'],
        permissions: ['iam.bindings.revoke'],
        scopedPermissions: [],
      }),
    ).toBe(false);
  });

  it('limits analytics navigation to readable analytics permissions', () => {
    expect(
      hasAccess(
        {
          permissions: ['analytics.camera_resets.execute'],
          scopedPermissions: [],
        },
        ANALYTICS_NAV_ACCESS,
      ),
    ).toBe(false);
    expect(
      hasAccess(
        {
          permissions: ['analytics.kpis.read'],
          scopedPermissions: [],
        },
        ANALYTICS_NAV_ACCESS,
      ),
    ).toBe(true);
  });

  it('allows inventory read-only users into the inventory workspace', () => {
    expect(
      hasAccess(
        {
          permissions: ['topology.sites.read'],
          scopedPermissions: [],
        },
        INVENTORY_NAV_ACCESS,
      ),
    ).toBe(true);
    expect(
      hasAccess(
        {
          permissions: ['camera.registry.read'],
          scopedPermissions: [],
        },
        INVENTORY_NAV_ACCESS,
      ),
    ).toBe(true);
  });

  it('exposes reports only to report permissions', () => {
    expect(
      hasAccess(
        {
          permissions: ['report.template_data.read'],
          scopedPermissions: [],
        },
        REPORTS_NAV_ACCESS,
      ),
    ).toBe(true);
    expect(
      hasAccess(
        {
          permissions: ['analytics.kpis.read'],
          scopedPermissions: [],
        },
        REPORTS_NAV_ACCESS,
      ),
    ).toBe(false);
  });

  it('exposes Operations Ledger when the read permission is global or scoped', () => {
    expect(
      hasAccess(
        {
          permissions: ['operations.ledger.read'],
          scopedPermissions: [],
        },
        OPERATIONS_LEDGER_NAV_ACCESS,
      ),
    ).toBe(true);
    expect(
      hasAccess(
        {
          permissions: [],
          scopedPermissions: ['operations.ledger.read'],
        },
        OPERATIONS_LEDGER_NAV_ACCESS,
      ),
    ).toBe(true);
  });

  it('exposes Operations Ledger decision controls only to reviewers', () => {
    expect(
      hasAccess(
        {
          permissions: ['operations.events.review'],
          scopedPermissions: [],
        },
        OPERATIONS_EVENT_REVIEW_ACCESS,
      ),
    ).toBe(true);
    expect(
      hasAccess(
        {
          permissions: ['operations.ledger.read'],
          scopedPermissions: [],
        },
        OPERATIONS_EVENT_REVIEW_ACCESS,
      ),
    ).toBe(false);
  });

  // FORENSICS IS OPENED BY THE FORENSICS MODULE AND BY NOTHING ELSE.
  //
  // This test used to pin the OPPOSITE: four separate assertions that a `watchlist.*` key alone
  // returns true. That was the defect, written down as the specification -- a customer with
  // Watchlist ON and Forensics OFF in the console got a Forensics entry in their sidebar, which the
  // owner reported from the live cell. Because a tenant's permissions are DERIVED from its enabled
  // modules, a menu matcher that accepts another module's keys can only ever disagree with what was
  // sold. The assertions are inverted deliberately rather than deleted, so the leak stays pinned in
  // the direction that is now correct.
  //
  // Saved job readers can open the workspace without permission to execute jobs.
  it('is opened by the forensics module alone, never by watchlist keys', () => {
    for (const permission of [
      'watchlist.people.read',
      'watchlist.people.write',
      'watchlist.people.delete',
      'watchlist.matches.read',
    ]) {
      expect(
        hasAccess({ permissions: [permission], scopedPermissions: [] }, FORENSICS_NAV_ACCESS),
      ).toBe(false);
      expect(
        hasAccess({ permissions: [], scopedPermissions: [permission] }, FORENSICS_NAV_ACCESS),
      ).toBe(false);
    }
    expect(
      hasAccess(
        { permissions: ['forensics.searches.execute'], scopedPermissions: [] },
        FORENSICS_NAV_ACCESS,
      ),
    ).toBe(true);
  });

  it('allows saved job readers through navigation without authorizing search mutations', () => {
    for (const access of [
      { permissions: ['forensics.searches.read'], scopedPermissions: [] },
      { permissions: [], scopedPermissions: ['forensics.searches.read'] },
    ]) {
      expect(hasAccess(access, FORENSICS_NAV_ACCESS)).toBe(true);
      expect(hasAccess(access, FORENSICS_SEARCH_ACCESS)).toBe(false);
    }
  });

  it('does not allow narrow IAM readers to manage service-client onboarding', () => {
    expect(
      hasAccess(
        {
          permissions: ['iam.audit.read'],
          scopedPermissions: [],
        },
        SERVICE_CLIENT_MANAGE_ACCESS,
      ),
    ).toBe(false);
    expect(
      hasAccess(
        {
          permissions: ['topology.service_identity.configure'],
          scopedPermissions: [],
        },
        SERVICE_CLIENT_MANAGE_ACCESS,
      ),
    ).toBe(true);
  });

  it('blocks protected frontend fetches until authenticated access is approved', () => {
    const reportAccess = {
      permissions: ['report.jobs.execute', 'report.summary.read', 'report.template_data.read'],
      scopedPermissions: [],
    };

    expect(
      canFetchProtectedFrontendData({
        status: 'loading',
        accessLoading: false,
        access: reportAccess,
        matcher: REPORT_EXECUTE_ACCESS,
      }),
    ).toBe(false);
    expect(
      canFetchProtectedFrontendData({
        status: 'authenticated',
        accessLoading: true,
        access: reportAccess,
        matcher: REPORT_SUMMARY_ACCESS,
      }),
    ).toBe(false);
    expect(
      canFetchProtectedFrontendData({
        status: 'authenticated',
        accessLoading: false,
        access: null,
        matcher: REPORT_TEMPLATE_ACCESS,
      }),
    ).toBe(false);
    expect(
      canFetchProtectedFrontendData({
        status: 'authenticated',
        accessLoading: false,
        access: { permissions: ['analytics.kpis.read'], scopedPermissions: [] },
        matcher: REPORT_TEMPLATE_ACCESS,
      }),
    ).toBe(false);
    expect(
      canFetchProtectedFrontendData({
        status: 'authenticated',
        accessLoading: false,
        access: reportAccess,
        matcher: REPORT_TEMPLATE_ACCESS,
      }),
    ).toBe(true);
  });

  it('blocks service-client protected fetches until manage access is approved', () => {
    expect(
      canFetchProtectedFrontendData({
        status: 'authenticated',
        accessLoading: false,
        access: { permissions: ['iam.audit.read'], scopedPermissions: [] },
        matcher: SERVICE_CLIENT_MANAGE_ACCESS,
      }),
    ).toBe(false);
    expect(
      canFetchProtectedFrontendData({
        status: 'authenticated',
        accessLoading: false,
        access: {
          permissions: ['topology.service_identity.configure'],
          scopedPermissions: [],
        },
        matcher: SERVICE_CLIENT_MANAGE_ACCESS,
      }),
    ).toBe(true);
  });

  it('requires admin role and direct permission for Redis publisher management', () => {
    expect(
      canManageRedisPublishers({
        roles: ['admin'],
        permissions: ['topology.service_identity.configure'],
        scopedPermissions: [],
      }),
    ).toBe(true);

    expect(
      canManageRedisPublishers({
        roles: ['admin'],
        permissions: [],
        scopedPermissions: [],
      }),
    ).toBe(false);

    expect(
      canManageRedisPublishers({
        roles: ['operator'],
        permissions: ['topology.service_identity.configure'],
        scopedPermissions: [],
      }),
    ).toBe(false);

    expect(
      canManageRedisPublishers({
        roles: ['admin'],
        permissions: [],
        scopedPermissions: ['topology.service_identity.configure'],
      }),
    ).toBe(false);
  });

  it('treats LPR purpose readers as eligible for the LPR settings section', () => {
    expect(
      hasAccess(
        {
          permissions: ['lpr.purposes.read'],
          scopedPermissions: [],
        },
        LNPR_SETTINGS_ACCESS,
      ),
    ).toBe(true);
  });

  it('does not allow admin session roles alone to manage Redis publishers', () => {
    const access = {
      roles: ['operator'],
      permissions: ['topology.service_identity.configure'],
      scopedPermissions: [],
    };

    expect(hasAccess(access, REDIS_PUBLISHER_MANAGE_ACCESS)).toBe(true);
    expect(canManageRedisPublishers(access, [])).toBe(false);
    expect(canManageRedisPublishers(access, ['admin'])).toBe(true);
    expect(
      canManageRedisPublishers(
        {
          roles: ['admin'],
          permissions: [],
          scopedPermissions: ['topology.service_identity.configure'],
        },
        [],
      ),
    ).toBe(false);
  });

  it('requires admin role and direct topology write permission for drawing tools', () => {
    const directDrawingAccess = {
      roles: ['admin'],
      permissions: ['topology.polygons.write'],
      scopedPermissions: [],
    };
    const scopedDrawingAccess = {
      roles: ['admin'],
      permissions: [],
      scopedPermissions: ['topology.polygons.write'],
    };

    expect(hasAccess(directDrawingAccess, ADMIN_DRAWING_TOOL_ACCESS)).toBe(true);
    expect(canAccessAdminDrawingTools(directDrawingAccess, [])).toBe(true);
    expect(canAccessAdminDrawingTools(scopedDrawingAccess, [])).toBe(false);
    expect(
      canAccessAdminDrawingTools(
        {
          roles: ['viewer'],
          permissions: ['topology.polygons.write'],
          scopedPermissions: [],
        },
        [],
      ),
    ).toBe(false);
  });
});
