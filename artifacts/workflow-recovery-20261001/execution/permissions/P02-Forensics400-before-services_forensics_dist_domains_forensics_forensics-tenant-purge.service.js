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
var ForensicsTenantPurgeService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.ForensicsTenantPurgeService = void 0;
const common_1 = require("@nestjs/common");
const ai_inbox_store_1 = require("../../services/ai-inbox.store");
const forensics_db_service_1 = require("../../persistence/forensics-db.service");
const TENANT_ID_REQUIRED = 'forensics_purge_tenant_id_required';
const STORE_UNAVAILABLE = 'forensics_purge_store_unavailable';
let ForensicsTenantPurgeService = ForensicsTenantPurgeService_1 = class ForensicsTenantPurgeService {
    constructor(db) {
        this.db = db;
        this.logger = new common_1.Logger(ForensicsTenantPurgeService_1.name);
    }
    async purgeTenant(tenantId) {
        const tenant = tenantId?.trim();
        if (!tenant) {
            return { ok: false, reason: TENANT_ID_REQUIRED };
        }
        try {
            return await this.db.transaction(async (client) => {
                const tenantHash = await (0, ai_inbox_store_1.lockAiInboxTenant)(client, tenant);
                await client.query('INSERT INTO forensics_ai_tenant_fences (tenant_hash) VALUES ($1) ON CONFLICT DO NOTHING', [tenantHash]);
                const notices = await client.query('DELETE FROM forensics_ai_notices WHERE tenant_id = $1', [tenant]);
                const jobs = await client.query('DELETE FROM forensics_ai_jobs WHERE tenant_id = $1', [
                    tenant,
                ]);
                const configurations = await client.query('DELETE FROM forensics_ai_execution_configurations WHERE tenant_id = $1', [tenant]);
                const outbox = await client.query('DELETE FROM forensics_dispatch_outbox WHERE tenant_id = $1', [tenant]);
                const searches = await client.query('DELETE FROM forensics_searches WHERE tenant_id = $1', [
                    tenant,
                ]);
                const deleted = {
                    forensicsAiNotices: notices.rowCount ?? 0,
                    forensicsAiJobs: jobs.rowCount ?? 0,
                    forensicsAiExecutionConfigs: configurations.rowCount ?? 0,
                    forensicsOutbox: outbox.rowCount ?? 0,
                    forensicsSearches: searches.rowCount ?? 0,
                };
                return { ok: true, deleted };
            });
        }
        catch (error) {
            this.logger.error(`forensics.tenant.purge could not clear tenant ${tenant}: ${error instanceof Error ? error.message : 'unknown error'}`);
            return { ok: false, reason: STORE_UNAVAILABLE };
        }
    }
};
exports.ForensicsTenantPurgeService = ForensicsTenantPurgeService;
exports.ForensicsTenantPurgeService = ForensicsTenantPurgeService = ForensicsTenantPurgeService_1 = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [forensics_db_service_1.ForensicsDbService])
], ForensicsTenantPurgeService);
