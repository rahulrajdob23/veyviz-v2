"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ForensicsDependencyClient = void 0;
const common_1 = require("@nestjs/common");
const rxjs_1 = require("rxjs");
const internal_tcp_client_1 = require("../common/internal-tcp-client");
const dependency_auth_1 = require("./dependency-auth");
let ForensicsDependencyClient = class ForensicsDependencyClient {
    constructor() {
        this.client = (0, internal_tcp_client_1.createInternalTcpClient)({
            hostEnvKeys: ['FORENSICS_DEPENDENCY_FACADE_HOST'],
            portEnvKeys: ['FORENSICS_DEPENDENCY_FACADE_PORT'],
            defaultHost: 'forensics-dependency-facade',
            defaultPort: 7011,
            tlsEnabledEnvKeys: ['FORENSICS_DEPENDENCY_FACADE_TLS_ENABLED'],
            tlsDefault: false,
        });
    }
    async onModuleDestroy() {
        await this.client.close();
    }
    async send(command, payload) {
        const tenantId = typeof payload.tenantId === 'string' ? payload.tenantId.trim() : '';
        if (!tenantId)
            throw new Error('tenantId is required for forensics dependency calls');
        const internalToken = await (0, dependency_auth_1.issueForensicsDependencyJwt)(command, tenantId);
        return (0, rxjs_1.firstValueFrom)(this.client.send({ cmd: 'forensics.dependencies.execute' }, { tenantId, command, payload, internalToken }));
    }
};
exports.ForensicsDependencyClient = ForensicsDependencyClient;
exports.ForensicsDependencyClient = ForensicsDependencyClient = __decorate([
    (0, common_1.Injectable)()
], ForensicsDependencyClient);
