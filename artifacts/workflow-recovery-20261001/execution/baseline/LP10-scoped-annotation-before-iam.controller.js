"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var __param = (this && this.__param) || function (paramIndex, decorator) {
    return function (target, key) { decorator(target, key, paramIndex); }
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.IamController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const roles_decorator_1 = require("../../auth/roles.decorator");
const permissions_decorator_1 = require("../../auth/permissions.decorator");
const dashboard_stats_trial_scope_1 = require("../../ws/dashboard-stats-trial-scope");
const permission_aliases_1 = require("../../auth/permission-aliases");
const permissions_resolver_service_1 = require("../../auth/permissions-resolver.service");
const tenant_decorator_1 = require("../../auth/tenant.decorator");
const request_audit_1 = require("../../common/request-audit");
const zod_pipe_1 = require("../../common/zod.pipe");
const iam_dto_1 = require("../../dto/iam.dto");
const iam_service_1 = require("./iam.service");
const UI_SCOPED_PERMISSION_KEYS = [
    'alerts.alerts.read',
    'analytics.perimeters.read',
    'analytics.history.read',
    'analytics.lnpr.read',
    'analytics.kpis.read',
    'analytics.global_kpis.read',
    'analytics.tree_grid.read',
    'analytics.trends.read',
    'analytics.floor_traffic.read',
    'analytics.infrastructure.read',
    'analytics.leaderboards.read',
    'analytics.hot_cold_zones.read',
    'analytics.conversion.read',
    'analytics.directory.read',
    'camera.registry.read',
    'topology.agents.read',
    'camera.streams.read',
    'camera.ptz.control',
    'dashboard.snapshots.read',
    'dashboard.history.read',
    'dashboard.events.read',
    'recording.files.read',
    'recording.signed_urls.export',
    'recording.files.delete',
    'forensics.searches.read',
    'forensics.searches.execute',
    'operations.ledger.read',
    'operations.rules.read',
    'operations.context.read',
    'operations.camera_capability.read',
    'operations.reports.run',
];
let IamController = class IamController {
    constructor(iamService, permissionsResolver) {
        this.iamService = iamService;
        this.permissionsResolver = permissionsResolver;
    }
    async currentAccess(tenantId, req) {
        const user = req.user;
        if (!user) {
            throw new common_1.UnauthorizedException('authenticated principal required');
        }
        const principalType = user.principalType ?? 'user';
        const requestId = (0, request_audit_1.getRequestAuditMetadata)(req).requestId;
        const principalIds = Array.from(new Set([user.sub, ...(user.principalIds ?? [])]
            .map((value) => value?.trim())
            .filter((value) => Boolean(value))));
        const resolvedAccessSets = await Promise.all(principalIds.map(async (principalId) => {
            const [resolvedPermissions, scopedPermissions] = await Promise.all([
                this.permissionsResolver.resolvePermissions(tenantId, principalType, principalId, undefined, requestId),
                this.permissionsResolver.resolveScopedPermissionsInAnyScope(tenantId, principalType, principalId, [...UI_SCOPED_PERMISSION_KEYS], undefined, requestId),
            ]);
            return {
                resolvedPermissions,
                scopedPermissions,
            };
        }));
        const permissions = Array.from((0, permission_aliases_1.expandPermissionAliases)([
            ...(user.permissions ?? []),
            ...resolvedAccessSets.flatMap((entry) => entry.resolvedPermissions),
        ])).sort((left, right) => left.localeCompare(right));
        const scopedPermissions = Array.from(new Set(resolvedAccessSets.flatMap((entry) => entry.scopedPermissions)))
            .filter((permission) => !permissions.includes(permission))
            .sort((left, right) => left.localeCompare(right));
        return {
            principalType,
            principalIds,
            roles: user.roles ?? [],
            permissions,
            scopedPermissions,
            runtimeCapabilities: {
                dashboardStatsSiteId: (0, dashboard_stats_trial_scope_1.resolveDashboardStatsTrialSite)(tenantId),
            },
        };
    }
    async listRoles(tenantId) {
        return this.iamService.listRoles(tenantId);
    }
    async createRole(body, tenantId, req) {
        return this.iamService.upsertRole(tenantId, body, req.user?.sub, undefined);
    }
    async updateRole(roleId, body, tenantId, req) {
        return this.iamService.upsertRole(tenantId, body, req.user?.sub, roleId);
    }
    async seedBuiltInRoles(tenantId, req) {
        const requestId = (0, request_audit_1.getRequestAuditMetadata)(req).requestId;
        return this.iamService.seedBuiltInRoles(tenantId, req.user?.sub ?? '', requestId);
    }
    async deleteRole(roleId, tenantId, req) {
        return this.iamService.deleteRole(tenantId, roleId, req.user?.sub);
    }
    async migrateLegacyRolePermissions(tenantId, req) {
        return this.iamService.migrateLegacyRolePermissions(tenantId, req.user?.sub);
    }
    async listPermissions(tenantId) {
        return this.iamService.listPermissions(tenantId);
    }
    async createPermission(body, tenantId, req) {
        const actorId = req.user?.sub ?? '';
        return this.iamService.upsertPermission(tenantId, actorId, body);
    }
    async deletePermission(permissionId, tenantId, req) {
        const actorId = req.user?.sub ?? '';
        return this.iamService.deletePermission(tenantId, actorId, permissionId);
    }
    async listBindings(tenantId) {
        return this.iamService.listBindings(tenantId);
    }
    async listUserPrincipals(tenantId, query, limit) {
        const parsedLimit = typeof limit === 'string' && limit.trim() ? Number(limit) : undefined;
        return this.iamService.listUserPrincipals(tenantId, query, parsedLimit);
    }
    async listUserSessions(tenantId, userId) {
        return this.iamService.listUserSessions(tenantId, userId);
    }
    async listUserSessionHistory(tenantId, userId, limit) {
        const parsedLimit = typeof limit === 'string' && limit.trim() ? Number(limit) : undefined;
        return this.iamService.listSessionHistory(tenantId, userId, parsedLimit);
    }
    async listOwnSessions(tenantId, req) {
        const userId = req.user?.sub?.trim();
        if (!userId) {
            return {
                data: [],
                degraded: true,
                reason: 'authenticated_user_required',
            };
        }
        return this.iamService.listUserSessions(tenantId, userId);
    }
    async listOwnSessionHistory(tenantId, req, limit) {
        const userId = req.user?.sub?.trim();
        if (!userId) {
            return {
                data: [],
                degraded: true,
                reason: 'authenticated_user_required',
            };
        }
        const parsedLimit = typeof limit === 'string' && limit.trim() ? Number(limit) : undefined;
        return this.iamService.listSessionHistory(tenantId, userId, parsedLimit);
    }
    async logoutOwnSessions(tenantId, req, body) {
        const userId = req.user?.sub?.trim();
        if (!userId) {
            return {
                success: false,
                degraded: true,
                reason: 'authenticated_user_required',
            };
        }
        const result = await this.iamService.logoutOwnSessions(tenantId, userId, body.mode, body.sessionId);
        const sid = req.user?.sid?.trim();
        const jti = req.user?.jti?.trim();
        if (body.mode === 'all' && (sid || jti)) {
            const revocation = await this.iamService.createRevocation(tenantId, {
                sid,
                jti,
                reason: 'account_session_logout',
            }, userId);
            return {
                ...result,
                revocation,
            };
        }
        return result;
    }
    async logoutUserSessions(tenantId, userId) {
        return this.iamService.logoutUserSessions(tenantId, userId);
    }
    async disableUser(tenantId, userId) {
        return this.iamService.disableUser(tenantId, userId);
    }
    async deleteUser(tenantId, userId) {
        return this.iamService.deleteUser(tenantId, userId);
    }
    async logoutAllSessions(tenantId) {
        return this.iamService.logoutAllSessions(tenantId);
    }
    async createBinding(body, tenantId, req) {
        return this.iamService.upsertBinding(tenantId, body, req.user?.sub);
    }
    async deleteBinding(bindingId, tenantId, req) {
        return this.iamService.deleteBinding(tenantId, bindingId, req.user?.sub);
    }
    async listRevocations(tenantId) {
        return this.iamService.listRevocations(tenantId);
    }
    async createRevocation(body, tenantId, req) {
        return this.iamService.createRevocation(tenantId, body, req.user?.sub);
    }
    async listAudit(tenantId, limit) {
        const parsedLimit = typeof limit === 'string' && limit.trim() ? Number(limit) : undefined;
        return this.iamService.listAudit(tenantId, parsedLimit);
    }
};
exports.IamController = IamController;
__decorate([
    (0, common_1.Get)('me'),
    __param(0, (0, tenant_decorator_1.Tenant)()),
    __param(1, (0, common_1.Req)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", Promise)
], IamController.prototype, "currentAccess", null);
__decorate([
    (0, common_1.Get)('roles'),
    (0, roles_decorator_1.Roles)('admin'),
    (0, permissions_decorator_1.RequirePermission)('iam.roles.read'),
    __param(0, (0, tenant_decorator_1.Tenant)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", Promise)
], IamController.prototype, "listRoles", null);
__decorate([
    (0, common_1.Post)('roles'),
    (0, roles_decorator_1.Roles)('admin'),
    (0, permissions_decorator_1.RequirePermission)('iam.roles.write'),
    __param(0, (0, common_1.Body)(new zod_pipe_1.ZodValidationPipe(iam_dto_1.RoleUpsertSchema))),
    __param(1, (0, tenant_decorator_1.Tenant)()),
    __param(2, (0, common_1.Req)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, Object]),
    __metadata("design:returntype", Promise)
], IamController.prototype, "createRole", null);
__decorate([
    (0, common_1.Put)('roles/:roleId'),
    (0, roles_decorator_1.Roles)('admin'),
    (0, permissions_decorator_1.RequirePermission)('iam.roles.write'),
    __param(0, (0, common_1.Param)('roleId')),
    __param(1, (0, common_1.Body)(new zod_pipe_1.ZodValidationPipe(iam_dto_1.RoleUpsertSchema))),
    __param(2, (0, tenant_decorator_1.Tenant)()),
    __param(3, (0, common_1.Req)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object, String, Object]),
    __metadata("design:returntype", Promise)
], IamController.prototype, "updateRole", null);
__decorate([
    (0, common_1.Post)('roles/seed-built-in'),
    (0, roles_decorator_1.Roles)('admin'),
    (0, permissions_decorator_1.RequirePermission)('iam.roles.write'),
    __param(0, (0, tenant_decorator_1.Tenant)()),
    __param(1, (0, common_1.Req)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", Promise)
], IamController.prototype, "seedBuiltInRoles", null);
__decorate([
    (0, common_1.Delete)('roles/:roleId'),
    (0, roles_decorator_1.Roles)('admin'),
    (0, permissions_decorator_1.RequirePermission)('iam.roles.delete'),
    __param(0, (0, common_1.Param)('roleId')),
    __param(1, (0, tenant_decorator_1.Tenant)()),
    __param(2, (0, common_1.Req)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, String, Object]),
    __metadata("design:returntype", Promise)
], IamController.prototype, "deleteRole", null);
__decorate([
    (0, common_1.Post)('roles/migrate-legacy-permissions'),
    (0, roles_decorator_1.Roles)('admin'),
    (0, permissions_decorator_1.RequirePermission)('iam.roles.write'),
    __param(0, (0, tenant_decorator_1.Tenant)()),
    __param(1, (0, common_1.Req)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", Promise)
], IamController.prototype, "migrateLegacyRolePermissions", null);
__decorate([
    (0, common_1.Get)('permissions'),
    (0, roles_decorator_1.Roles)('admin'),
    (0, permissions_decorator_1.RequirePermission)('iam.permissions.read'),
    __param(0, (0, tenant_decorator_1.Tenant)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", Promise)
], IamController.prototype, "listPermissions", null);
__decorate([
    (0, common_1.Post)('permissions'),
    (0, roles_decorator_1.Roles)('admin'),
    (0, permissions_decorator_1.RequirePermission)('iam.permissions.write'),
    __param(0, (0, common_1.Body)(new zod_pipe_1.ZodValidationPipe(iam_dto_1.PermissionUpsertSchema))),
    __param(1, (0, tenant_decorator_1.Tenant)()),
    __param(2, (0, common_1.Req)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, Object]),
    __metadata("design:returntype", Promise)
], IamController.prototype, "createPermission", null);
__decorate([
    (0, common_1.Delete)('permissions/:permissionId'),
    (0, roles_decorator_1.Roles)('admin'),
    (0, permissions_decorator_1.RequirePermission)('iam.permissions.delete'),
    __param(0, (0, common_1.Param)('permissionId')),
    __param(1, (0, tenant_decorator_1.Tenant)()),
    __param(2, (0, common_1.Req)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, String, Object]),
    __metadata("design:returntype", Promise)
], IamController.prototype, "deletePermission", null);
__decorate([
    (0, common_1.Get)('bindings'),
    (0, roles_decorator_1.Roles)('admin'),
    (0, permissions_decorator_1.RequirePermission)('iam.bindings.read'),
    __param(0, (0, tenant_decorator_1.Tenant)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", Promise)
], IamController.prototype, "listBindings", null);
__decorate([
    (0, common_1.Get)('principals/users'),
    (0, roles_decorator_1.Roles)('admin'),
    (0, permissions_decorator_1.RequirePermission)('iam.bindings.read'),
    __param(0, (0, tenant_decorator_1.Tenant)()),
    __param(1, (0, common_1.Query)('query')),
    __param(2, (0, common_1.Query)('limit')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, String, String]),
    __metadata("design:returntype", Promise)
], IamController.prototype, "listUserPrincipals", null);
__decorate([
    (0, common_1.Get)('principals/users/:userId/sessions'),
    (0, roles_decorator_1.Roles)('admin'),
    (0, permissions_decorator_1.RequirePermission)('iam.bindings.read'),
    __param(0, (0, tenant_decorator_1.Tenant)()),
    __param(1, (0, common_1.Param)('userId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, String]),
    __metadata("design:returntype", Promise)
], IamController.prototype, "listUserSessions", null);
__decorate([
    (0, common_1.Get)('principals/users/:userId/session-history'),
    (0, roles_decorator_1.Roles)('admin'),
    (0, permissions_decorator_1.RequirePermission)('iam.audit.read'),
    __param(0, (0, tenant_decorator_1.Tenant)()),
    __param(1, (0, common_1.Param)('userId')),
    __param(2, (0, common_1.Query)('limit')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, String, String]),
    __metadata("design:returntype", Promise)
], IamController.prototype, "listUserSessionHistory", null);
__decorate([
    (0, common_1.Get)('account/sessions'),
    __param(0, (0, tenant_decorator_1.Tenant)()),
    __param(1, (0, common_1.Req)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", Promise)
], IamController.prototype, "listOwnSessions", null);
__decorate([
    (0, common_1.Get)('account/session-history'),
    __param(0, (0, tenant_decorator_1.Tenant)()),
    __param(1, (0, common_1.Req)()),
    __param(2, (0, common_1.Query)('limit')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object, String]),
    __metadata("design:returntype", Promise)
], IamController.prototype, "listOwnSessionHistory", null);
__decorate([
    (0, common_1.Post)('account/sessions/logout'),
    __param(0, (0, tenant_decorator_1.Tenant)()),
    __param(1, (0, common_1.Req)()),
    __param(2, (0, common_1.Body)(new zod_pipe_1.ZodValidationPipe(iam_dto_1.SelfSessionLogoutSchema))),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object, Object]),
    __metadata("design:returntype", Promise)
], IamController.prototype, "logoutOwnSessions", null);
__decorate([
    (0, common_1.Post)('principals/users/:userId/sessions/logout'),
    (0, roles_decorator_1.Roles)('admin'),
    (0, permissions_decorator_1.RequirePermission)('iam.revocations.revoke'),
    __param(0, (0, tenant_decorator_1.Tenant)()),
    __param(1, (0, common_1.Param)('userId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, String]),
    __metadata("design:returntype", Promise)
], IamController.prototype, "logoutUserSessions", null);
__decorate([
    (0, common_1.Post)('principals/users/:userId/disable'),
    (0, roles_decorator_1.Roles)('admin'),
    (0, permissions_decorator_1.RequirePermission)('iam.bindings.revoke'),
    __param(0, (0, tenant_decorator_1.Tenant)()),
    __param(1, (0, common_1.Param)('userId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, String]),
    __metadata("design:returntype", Promise)
], IamController.prototype, "disableUser", null);
__decorate([
    (0, common_1.Delete)('principals/users/:userId'),
    (0, roles_decorator_1.Roles)('admin'),
    (0, permissions_decorator_1.RequirePermission)('iam.bindings.revoke'),
    __param(0, (0, tenant_decorator_1.Tenant)()),
    __param(1, (0, common_1.Param)('userId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, String]),
    __metadata("design:returntype", Promise)
], IamController.prototype, "deleteUser", null);
__decorate([
    (0, common_1.Post)('sessions/logout-all'),
    (0, roles_decorator_1.Roles)('admin'),
    (0, permissions_decorator_1.RequirePermission)('iam.revocations.revoke'),
    __param(0, (0, tenant_decorator_1.Tenant)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", Promise)
], IamController.prototype, "logoutAllSessions", null);
__decorate([
    (0, common_1.Post)('bindings'),
    (0, roles_decorator_1.Roles)('admin'),
    (0, permissions_decorator_1.RequirePermission)('iam.bindings.grant'),
    __param(0, (0, common_1.Body)(new zod_pipe_1.ZodValidationPipe(iam_dto_1.BindingUpsertSchema))),
    __param(1, (0, tenant_decorator_1.Tenant)()),
    __param(2, (0, common_1.Req)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, Object]),
    __metadata("design:returntype", Promise)
], IamController.prototype, "createBinding", null);
__decorate([
    (0, common_1.Delete)('bindings/:bindingId'),
    (0, roles_decorator_1.Roles)('admin'),
    (0, permissions_decorator_1.RequirePermission)('iam.bindings.revoke'),
    __param(0, (0, common_1.Param)('bindingId')),
    __param(1, (0, tenant_decorator_1.Tenant)()),
    __param(2, (0, common_1.Req)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, String, Object]),
    __metadata("design:returntype", Promise)
], IamController.prototype, "deleteBinding", null);
__decorate([
    (0, common_1.Get)('revocations'),
    (0, roles_decorator_1.Roles)('admin'),
    (0, permissions_decorator_1.RequirePermission)('iam.revocations.read'),
    __param(0, (0, tenant_decorator_1.Tenant)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", Promise)
], IamController.prototype, "listRevocations", null);
__decorate([
    (0, common_1.Post)('revocations'),
    (0, roles_decorator_1.Roles)('admin'),
    (0, permissions_decorator_1.RequirePermission)('iam.revocations.revoke'),
    __param(0, (0, common_1.Body)(new zod_pipe_1.ZodValidationPipe(iam_dto_1.RevocationCreateSchema))),
    __param(1, (0, tenant_decorator_1.Tenant)()),
    __param(2, (0, common_1.Req)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, Object]),
    __metadata("design:returntype", Promise)
], IamController.prototype, "createRevocation", null);
__decorate([
    (0, common_1.Get)('audit'),
    (0, roles_decorator_1.Roles)('admin'),
    (0, permissions_decorator_1.RequirePermission)('iam.audit.read'),
    __param(0, (0, tenant_decorator_1.Tenant)()),
    __param(1, (0, common_1.Query)('limit')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, String]),
    __metadata("design:returntype", Promise)
], IamController.prototype, "listAudit", null);
exports.IamController = IamController = __decorate([
    (0, swagger_1.ApiTags)('iam'),
    (0, common_1.Controller)('api/iam'),
    __metadata("design:paramtypes", [iam_service_1.IamService,
        permissions_resolver_service_1.PermissionsResolverService])
], IamController);
