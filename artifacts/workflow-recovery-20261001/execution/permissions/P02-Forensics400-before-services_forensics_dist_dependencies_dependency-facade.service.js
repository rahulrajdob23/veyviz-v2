"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ForensicsDependencyFacadeService = void 0;
const common_1 = require("@nestjs/common");
const microservices_1 = require("@nestjs/microservices");
const zod_1 = require("zod");
const ioredis_1 = __importDefault(require("ioredis"));
const node_fs_1 = require("node:fs");
const rxjs_1 = require("rxjs");
const contracts_1 = require("@veyviz/contracts");
const internal_tcp_client_1 = require("../common/internal-tcp-client");
const dependency_auth_1 = require("./dependency-auth");
const ai_wake_bridge_publisher_1 = require("./ai-wake-bridge-publisher");
const ALLOWED_COMMANDS = new Set([
    'iam.allowed_cameras.resolve',
    'iam.audit.record',
    'integration.subscription.active',
    'watchlist.get',
    'recordings.get',
    'recordings.signed_url',
    'cameras.registry',
    'sites.list',
    'forensics.realtime.publish',
    'device_identity.ai-worker.resolve',
    'device_identity.ai-request.resolve',
    'device_identity.ai-request.authorize',
    'device_identity.ai-notice.authorize',
    'mqtt.ai-notices.publish',
]);
let ForensicsDependencyFacadeService = class ForensicsDependencyFacadeService {
    constructor() {
        this.iam = (0, internal_tcp_client_1.createInternalTcpClient)({
            hostEnvKeys: ['IAM_SERVICE_HOST'],
            portEnvKeys: ['IAM_SERVICE_PORT'],
            defaultHost: 'iam-service',
            defaultPort: 7013,
        });
        this.topology = (0, internal_tcp_client_1.createInternalTcpClient)({
            hostEnvKeys: ['TOPOLOGY_SERVICE_HOST'],
            portEnvKeys: ['TOPOLOGY_SERVICE_PORT'],
            defaultHost: 'topology-service',
        });
        this.watchlist = (0, internal_tcp_client_1.createInternalTcpClient)({
            hostEnvKeys: ['WATCHLIST_SERVICE_HOST'],
            portEnvKeys: ['WATCHLIST_SERVICE_PORT'],
            defaultHost: 'watchlist-service',
        });
        this.recordings = (0, internal_tcp_client_1.createInternalTcpClient)({
            hostEnvKeys: ['RECORDINGS_SERVICE_HOST'],
            portEnvKeys: ['RECORDINGS_SERVICE_PORT'],
            defaultHost: 'recordings-service',
        });
        this.policyAudit = (0, internal_tcp_client_1.createInternalTcpClient)({
            hostEnvKeys: ['POLICY_AUDIT_SERVICE_HOST'],
            portEnvKeys: ['POLICY_AUDIT_SERVICE_PORT'],
            defaultHost: 'policy-audit-service',
        });
        this.deviceIdentity = (0, internal_tcp_client_1.createInternalTcpClient)({
            hostEnvKeys: ['DEVICE_IDENTITY_SERVICE_HOST'],
            portEnvKeys: ['DEVICE_IDENTITY_SERVICE_PORT'],
            defaultHost: 'device-identity-service',
            defaultPort: 7012,
        });
    }
    async onModuleDestroy() {
        await Promise.all([
            this.iam.close(),
            this.topology.close(),
            this.watchlist.close(),
            this.recordings.close(),
            this.policyAudit.close(),
            this.deviceIdentity.close(),
            this.redis?.quit() ?? Promise.resolve(),
        ]);
    }
    async execute(request) {
        const tenantId = request.tenantId?.trim() || '';
        const command = request.command?.trim() || '';
        if (!ALLOWED_COMMANDS.has(command))
            throw new common_1.ForbiddenException('dependency command denied');
        await (0, dependency_auth_1.verifyForensicsDependencyJwt)({
            token: request.internalToken?.trim() || '',
            command,
            tenantId,
        }).catch(() => {
            throw new common_1.ForbiddenException('invalid forensics dependency token');
        });
        const payload = request.payload && typeof request.payload === 'object' ? request.payload : {};
        if (command === 'forensics.realtime.publish') {
            return this.publishRealtime(tenantId, payload);
        }
        if (command === 'mqtt.ai-notices.publish' || command.startsWith('device_identity.ai-')) {
            try {
                return await this.executeAi(command, tenantId, payload);
            }
            catch (error) {
                const remote = error &&
                    typeof error === 'object' &&
                    'statusCode' in error &&
                    typeof error.statusCode === 'number'
                    ? error.statusCode
                    : 503;
                const status = error instanceof zod_1.ZodError
                    ? 400
                    : error instanceof common_1.HttpException
                        ? error.getStatus()
                        : remote;
                const messages = {
                    400: 'Invalid AI dependency request',
                    403: 'AI dependency access denied',
                    409: 'AI dependency state conflict',
                    429: 'AI dependency capacity unavailable',
                    503: 'AI dependency unavailable',
                };
                throw new microservices_1.RpcException({
                    statusCode: messages[status] ? status : 503,
                    message: messages[status] ?? messages[503],
                });
            }
        }
        const sanitized = {
            ...payload,
            tenantId,
            internalToken: command === 'iam.allowed_cameras.resolve'
                ? readSecretValue('IAM_INTERNAL_SERVICE_TOKEN', 'IAM_INTERNAL_SERVICE_TOKEN_FILE')
                : command === 'integration.subscription.active'
                    ? readDeviceIdentityToken()
                    : readPlatformToken(),
        };
        return (0, rxjs_1.firstValueFrom)(this.clientFor(command).send({ cmd: command }, sanitized));
    }
    async executeAi(command, tenantId, payload) {
        if (command === 'mqtt.ai-notices.publish') {
            const bound = contracts_1.AiNoticeAuthorizeRequestSchema.parse({ tenantId, notice: payload.notice });
            const current = await (0, rxjs_1.firstValueFrom)(this.deviceIdentity
                .send({ cmd: 'device_identity.ai-notice.authorize' }, { ...bound, internalToken: readDeviceIdentityToken() })
                .pipe((0, rxjs_1.timeout)(5000)));
            if (current?.data?.authorized !== true)
                throw new common_1.ForbiddenException('AI wake association denied');
            return (0, ai_wake_bridge_publisher_1.publishAiWakeToBridge)(tenantId, payload);
        }
        if (command.startsWith('device_identity.ai-')) {
            const schema = command === 'device_identity.ai-worker.resolve'
                ? contracts_1.AiWorkerResolveRequestSchema
                : command === 'device_identity.ai-request.resolve'
                    ? contracts_1.AiRequestAssignmentResolveSchema
                    : command === 'device_identity.ai-request.authorize'
                        ? contracts_1.AiSourceRequestAuthorizeSchema
                        : contracts_1.AiNoticeAuthorizeRequestSchema;
            const validated = schema.parse(payload);
            if (validated.tenantId !== tenantId)
                throw new common_1.ForbiddenException('AI authority tenant mismatch');
            return (0, rxjs_1.firstValueFrom)(this.deviceIdentity
                .send({ cmd: command }, { ...validated, internalToken: readDeviceIdentityToken() })
                .pipe((0, rxjs_1.timeout)(5000)));
        }
    }
    async publishRealtime(tenantId, payload) {
        if (payload.tenantId !== tenantId) {
            throw new common_1.ForbiddenException('realtime event tenant mismatch');
        }
        const serialized = JSON.stringify(payload);
        if (Buffer.byteLength(serialized, 'utf8') > 1_000_000) {
            throw new common_1.ForbiddenException('realtime event exceeds size limit');
        }
        this.redis ??= new ioredis_1.default(readSecretValue('REDIS_URL', 'REDIS_URL_FILE'), {
            lazyConnect: true,
        });
        if (this.redis.status === 'wait')
            await this.redis.connect();
        const receivers = await this.redis.publish(process.env.FORENSICS_EVENT_CHANNEL?.trim() || 'forensics:realtime', serialized);
        return { data: { accepted: true, receivers } };
    }
    clientFor(command) {
        if (command === 'iam.allowed_cameras.resolve')
            return this.iam;
        if (command === 'iam.audit.record')
            return this.policyAudit;
        if (command === 'integration.subscription.active')
            return this.deviceIdentity;
        if (command === 'watchlist.get')
            return this.watchlist;
        if (command.startsWith('recordings.'))
            return this.recordings;
        return this.topology;
    }
};
exports.ForensicsDependencyFacadeService = ForensicsDependencyFacadeService;
exports.ForensicsDependencyFacadeService = ForensicsDependencyFacadeService = __decorate([
    (0, common_1.Injectable)()
], ForensicsDependencyFacadeService);
function readPlatformToken() {
    const value = readSecretValue('INTERNAL_SERVICE_TOKEN', 'INTERNAL_SERVICE_TOKEN_FILE');
    if (!value)
        throw new Error('INTERNAL_SERVICE_TOKEN is required for dependency facade');
    return value;
}
function readDeviceIdentityToken() {
    return readSecretValue('DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN', 'DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE');
}
function readSecretValue(valueKey, fileKey) {
    const direct = process.env[valueKey]?.trim();
    const path = process.env[fileKey]?.trim();
    const value = direct || (path && (0, node_fs_1.existsSync)(path) ? (0, node_fs_1.readFileSync)(path, 'utf8').trim() : '');
    if (!value)
        throw new Error(`${valueKey} is required for dependency facade`);
    return value;
}
