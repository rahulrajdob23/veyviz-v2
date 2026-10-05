"use strict";
require("reflect-metadata");
const mr01Secure = require("dotenv").parse(
  require("fs").readFileSync(
    "E:/Quadbridge/Veyviz/Veyviz_mobile_app/veyviz-mobile-app-v1/.env.local.vm",
  ),
);
for (const name of ["INTERNAL_SERVICE_TOKEN", "WS_TICKET_SECRET"]) {
  require("assert/strict")(
    mr01Secure[name] && mr01Secure[name].length >= 32,
    "existing_secret_required:" + name,
  );
  process.env[name] = mr01Secure[name];
}
delete mr01Secure.WS_TICKET_SECRET;
const fs = require("fs"),
  path = require("path"),
  assert = require("assert/strict"),
  crypto = require("crypto"),
  mongoose = require("mongoose"),
  { Module } = require("@nestjs/common"),
  { NestFactory, APP_GUARD } = require("@nestjs/core"),
  { ConfigService } = require("@nestjs/config"),
  { I18nModule, I18nJsonLoader, I18nService } = require("nestjs-i18n"),
  r = require("../ai-sync/runtime.cjs"),
  { credentials } = require("../ai-sync/applying-mock/issued-credentials.cjs"),
  root = path.resolve(__dirname, "../../../.."),
  sha = (b) => crypto.createHash("sha256").update(b).digest("hex"),
  raw = (x) =>
    mongoose.mongo.BSON.EJSON.stringify(x, null, 2, { relaxed: false }),
  p = (o, f) => require(path.join(root, "services", o, "dist", f + ".js")),
  oldPath = path.join(
    __dirname,
    "../drawing/two-rule-frame-alerts-2026-10-02T12-38-54.746Z-bc5d1eaa-72fe-463f-8bc0-8f3a27db70c9.json",
  ),
  old = JSON.parse(fs.readFileSync(oldPath)),
  original = old.cases.find((x) => x.name === "neither");
const classes = {
    MeasurementV2Service: ["analytics", "services/measurement-v2.service"],
    MeasurementV2OutboxService: [
      "analytics",
      "services/measurement-v2-outbox.service",
    ],
    MeasurementConfigProjectionService: [
      "analytics",
      "services/measurement-config-projection.service",
    ],
    AnalyticsCoreController: [
      "analytics",
      "domains/analytics-core/analytics-core.controller",
    ],
    AnalyticsDomainService: [
      "analytics",
      "domains/analytics/analytics.service",
    ],
    AiRuleMeasurementsController: [
      "api-gateway",
      "api/topology/ai-rule-measurements.controller",
    ],
    AiRuleMeasurementsService: [
      "api-gateway",
      "api/topology/ai-rule-measurements.service",
    ],
    InternalOrServiceClientMediaIngestGuard: [
      "api-gateway",
      "auth/internal-or-service-client-media-ingest.guard",
    ],
    PermissionsResolverService: [
      "api-gateway",
      "auth/permissions-resolver.service",
    ],
    OidcGuard: ["api-gateway", "auth/oidc.guard"],
    MtlsCertificateStatusService: [
      "api-gateway",
      "auth/mtls-certificate-status.service",
    ],
    ProblemDetailsFilter: ["api-gateway", "common/problem.filter"],
    AppI18nService: ["api-gateway", "i18n/app-i18n.service"],
    AppService: ["alerts", "app.service"],
    AlertsDomainService: ["alerts", "domains/alerts/alerts.service"],
    AlertsDomainController: ["alerts", "domains/alerts/alerts.controller"],
    AlertTypesService: ["alerts", "services/alert-types.service"],
    AlertsIncidentJournalService: [
      "alerts",
      "services/alerts-incident-journal.service",
    ],
    AlertsIncidentChangesService: [
      "alerts",
      "services/alerts-incident-changes.service",
    ],
    AlertsOutboxStore: ["alerts", "workflow/alerts-outbox.store"],
    StorageService: ["alerts", "services/storage.service"],
    NotificationService: ["alerts", "notification.service"],
    TopologyDomainService: ["topology", "domains/topology/topology.service"],
    TopologyDomainController: [
      "topology",
      "domains/topology/topology.controller",
    ],
    CamerasService: ["topology", "services/cameras.service"],
    SitesService: ["topology", "services/sites.service"],
    IamService: ["iam", "domain/iam.service"],
    IamController: ["iam", "iam.controller"],
    TopologyCameraReferencesClient: [
      "iam",
      "clients/topology-camera-references.client",
    ],
    AuthorizationSnapshotSigner: [
      "iam",
      "domain/authorization-snapshot-signer",
    ],
    PolicyAuditClient: ["iam", "clients/policy-audit.client"],
    SessionRevocationsService: ["iam", "domain/session-revocations.service"],
    PolicyAuditRuntimeService: ["policy-audit", "policy-audit-runtime.service"],
    PolicyAuditController: ["policy-audit", "policy-audit.controller"],
    LiveReaderSecurityOutboxService: [
      "iam",
      "domain/live-reader-security-outbox.service",
    ],
  },
  c = Object.fromEntries(
    Object.entries(classes).map(([k, [o, f]]) => [k, p(o, f)[k]]),
  ),
  schemaDefinitions = {
    alerts: ["alerts", "models/alert.model", "AlertSchema"],
    incidents: ["alerts", "models/alert-incident.model", "AlertIncidentSchema"],
    types: ["alerts", "models/alert-type.model", "AlertTypeSchema"],
    journal: [
      "alerts",
      "models/alerts-incident-journal.model",
      "AlertsIncidentJournalSchema",
    ],
    journalCursors: [
      "alerts",
      "models/alerts-incident-journal.model",
      "AlertsIncidentJournalCursorSchema",
    ],
    changes: [
      "alerts",
      "models/alerts-incident-change.model",
      "AlertsIncidentChangeSchema",
    ],
    changeCursors: [
      "alerts",
      "models/alerts-incident-change.model",
      "AlertsIncidentChangeCursorSchema",
    ],
    workflows: [
      "alerts",
      "workflow/alerts-outbox.store",
      "AlertsWorkflowOutboxSchema",
    ],
    permission: ["iam", "models/iam-permission.model", "IamPermissionSchema"],
    role: ["iam", "models/iam-role.model", "IamRoleSchema"],
    rolePermission: [
      "iam",
      "models/iam-role-permission.model",
      "IamRolePermissionSchema",
    ],
    binding: [
      "iam",
      "models/iam-principal-binding.model",
      "IamPrincipalBindingSchema",
    ],
    destroyed: [
      "iam",
      "models/iam-destroyed-principal.model",
      "IamDestroyedPrincipalSchema",
    ],
    revocations: [
      "iam",
      "models/session-revocation.model",
      "SessionRevocationSchema",
    ],
    securityOutbox: [
      "iam",
      "models/live-reader-security-outbox.model",
      "LiveReaderSecurityOutboxSchema",
    ],
  },
  schema = Object.fromEntries(
    Object.entries(schemaDefinitions).map(([k, [o, f, e]]) => [k, p(o, f)[e]]),
  ),
  ms = p("analytics", "models/measurement-v2.model"),
  frameSchema = require(
    path.join(root, "libs/shared/dist/domain/measurement-v2.js"),
  ).CanonicalCameraMeasurementFrameV2Schema;
for (const f of [
  "persistence/device-identity-postgres.service",
  "persistence/device-identity.store",
  "domain/certificate-authority.service",
  "persistence/integration-subscription.store",
  "domain/integration-subscriptions.service",
  "domain/device-identity-authority.service",
  "domain/service-client-lifecycle-owner.service",
  "domain/device-identity-tenant-purge.service",
  "domain/device-identity.controller",
])
  p("device-identity", f);
for (const o of ["alerts", "iam", "policy-audit"])
  p(o, "http-rpc-exception.filter");
const NativeDrawingHashBuilder = p("topology", "services/drawing-revisions.service").DrawingRevisionsService;
const resumePath = process.argv[3];
const resumed = resumePath
  ? JSON.parse(fs.readFileSync(resumePath))
  : undefined;
const mode = process.argv[2] || "main";
assert(["main", "cold"].includes(mode));
const retained = JSON.parse(
  fs.readFileSync(
    path.join(
      __dirname,
      "../ai-sync/applying-mock/native-consumer-2026-10-03T16-58-46.535Z-a69ed1d9-e765-4d4c-a9ed-09187636f9ed.json",
    ),
  ),
);
const prefix = path.join(
    __dirname,
      "MR01-native-revision-addon-" +
      mode +
      "-" +
      new Date().toISOString().replaceAll(":", "-") +
      "-" +
      crypto.randomUUID(),
  ),
  receipt = {
    completed: false,
    stage: "admission",
    checks: [],
    cases: [],
    authObservations: [],
    originalDB: original.dbName,
    mode,
    tenantId: retained.tenantId,
    cloneDB:
      resumed?.cloneDB ||
      "workflow_mr01_authority_clone_" +
        crypto.randomUUID().replaceAll("-", ""),
    originalReceiptSHA: sha(fs.readFileSync(oldPath)),
    helperSHA: sha(fs.readFileSync(__filename)),
    pins: [],
    limits: [
      "Retained native registered worker certificate unchanged; temporary purpose and native camera role/binding restored; no machine identity or machine certificate issuance. Local ephemeral server TLS is controlled edge plumbing.",
      "One owned business clone of retained O1 neither fixture rekeyed to the native retained worker tenant. Native projection advances sequence for supported certificate-publisher handover; original graph stays read-only. Four readings test per-event rule detections, not new episode counts.",
      "Loopback HTTPS is a controlled trusted-edge reconstruction, not deployed ingress. It strips incoming identity/proof headers and derives forwarded identity exclusively from an authorized TLS peer; no req.user assignment or user token.",
      "Actual native Alerts workflow outbox is persisted; its dispatcher is not started. Native notifications/storage disabled explicitly; no physical AI inference, MQTT or provider delivery claim.",
    ],
  },
  save = () =>
    fs.writeFileSync(prefix + ".json", JSON.stringify(receipt, null, 2)),
  step = (s) => {
    receipt.stage = s;
    save();
  },
  check = (name, details) => {
    receipt.checks.push({ name, pass: true, details });
    save();
  };
function pin() {
  for (const file of Object.keys(require.cache)) {
    const rel = path.relative(root, file).replaceAll("\\", "/"),
      source = rel.replace("/dist/", "/src/").replace(/\.js$/, ".ts");
    if (
      /^(services|libs)\/.*\/dist\/.*\.js$/.test(rel) &&
      fs.existsSync(path.join(root, source)) &&
      !receipt.pins.some((x) => x.source === source)
    ) {
      const prior = old.sources.find?.((x) => x.source === source);
      receipt.pins.push({
        source,
        dist: rel,
        sourceSHA: sha(fs.readFileSync(path.join(root, source))),
        distSHA: sha(fs.readFileSync(file)),
        historicalSourceSame: prior
          ? prior.sourceSha256 === sha(fs.readFileSync(path.join(root, source)))
          : null,
        historicalDistSame: prior
          ? prior.distSha256 === sha(fs.readFileSync(file))
          : null,
      });
    }
  }
}
const stable = () => {
  for (const x of receipt.pins) {
    assert.equal(sha(fs.readFileSync(path.join(root, x.source))), x.sourceSHA);
    assert.equal(sha(fs.readFileSync(path.join(root, x.dist))), x.distSHA);
  }
  assert.equal(sha(fs.readFileSync(__filename)), receipt.helperSHA);
};
async function snapshot(conn) {
  const g = {};
  for (const n of (await conn.db.listCollections().toArray())
    .map((x) => x.name)
    .sort())
    g[n] = await conn.db
      .collection(n)
      .find({}, { promoteValues: false, promoteLongs: false })
      .sort({ _id: 1 })
      .toArray();
  return g;
}
async function protectedIdentity(db) {
  const result = {};
  const tables = (
    await db.query(
      "select tablename from pg_tables where schemaname='public' and tablename like 'device_identity_%' order by tablename",
    )
  ).rows;
  for (const { tablename } of tables) {
    if (
      [
        "device_identity_service_clients",
        "device_identity_runtime_projection_outbox",
      ].includes(tablename)
    )
      continue;
    assert(/^device_identity_[a-z_]+$/.test(tablename));
    const rows = (await db.query("select * from " + tablename)).rows;
    result[tablename] = {
      count: rows.length,
      sha: sha(JSON.stringify(rows.map((x) => JSON.stringify(x)).sort())),
    };
  }
  return result;
}
const closeClients = (x) => {
  for (const v of Object.values(x || {}))
    if (v && typeof v.close === "function" && typeof v.send === "function")
      v.close();
};
(async () => {
  const cleanup = [],
    conns = [];
  let runtime,
    sender,
    gateway,
    resolver,
    status,
    alertOwner,
    identityDb,
    authority,
    store,
    registryBefore,
    certificateBefore,
    credentialHash,
    iam,
    m,
    role,
    binding,
    conn;
  let purposeApplied = false,
    bindingRemoved = false,
    roleRemoved = false;
  try {
    assert(
      old.status === "passed" &&
        original.completed &&
        original.expectedOpenings === 0,
    );
    assert(
      /^workflow_mr01_authority_clone_[a-f0-9]{32}$/.test(receipt.cloneDB),
    );
    assert(
      JSON.parse(
        fs.readFileSync(
          path.join(__dirname, "MR01-retained-authority-main-20261005.json"),
        ),
      ).completed,
    );
    assert(
      JSON.parse(
        fs.readFileSync(
          path.join(
            __dirname,
            "../baseline/standing-isolated-authorization-20261006.json",
          ),
        ),
      ).kind === "direct-human-standing-task-authorization",
    );
    for (const k of Object.keys(process.env))
      if (
        /REDIS_URL|WATCHLIST_REDIS|INTERNAL_SERVICE.*TOKEN|INTERNAL_SERVICE.*TLS|GCS_|GOOGLE_APPLICATION_CREDENTIALS|POLICY_AUDIT_DB_|SMTP_|TWILIO_|AISENSY_|META_WHATSAPP|INGEST_EDGE_PROOF/.test(
          k,
        )
      )
        delete process.env[k];
    const secure = require("dotenv").parse(
      fs.readFileSync(
        "E:/Quadbridge/Veyviz/Veyviz_mobile_app/veyviz-mobile-app-v1/.env.local.vm",
      ),
    );
    const token = secure.INTERNAL_SERVICE_TOKEN;
    assert(token && token.length >= 32, "inherited_internal_token_required");
    Object.assign(process.env, {
      NODE_ENV: "test",
      INTERNAL_SERVICE_TOKEN: token,
      IAM_INTERNAL_SERVICE_TOKEN: token,
      INTERNAL_SERVICE_TLS_ENABLED: "false",
      ALERTS_SERVICE_TLS_ENABLED: "false",
      IAM_SERVICE_TLS_ENABLED: "false",
      TOPOLOGY_SERVICE_TLS_ENABLED: "false",
      DEVICE_IDENTITY_SERVICE_TLS_ENABLED: "false",
      MEASUREMENT_V2_INGEST_ENABLED: "true",
      MEASUREMENT_V2_RULE_ENGINE_MODE: "active",
      MEASUREMENT_V2_TENANT_ALLOWLIST: receipt.tenantId,
      MTLS_CERT_STATUS_CACHE_TTL_MS: "0",
      ALERTS_EMAIL_ENABLED: "false",
      ALERTS_TWILIO_ENABLED: "false",
      WHATSAPP_PROVIDER: "disabled",
    });
    pin();
    const timestampCustody = JSON.parse(
      fs.readFileSync(
        path.join(__dirname, "MR01-stale-timestamp-custody.json"),
      ),
    );
    for (const x of receipt.pins) {
      if (
        fs.statSync(path.join(root, x.dist)).mtimeMs >=
        fs.statSync(path.join(root, x.source)).mtimeMs
      )
        continue;
      assert(
        timestampCustody.pairs.some(
          (y) =>
            y.source === x.source &&
            y.dist === x.dist &&
            y.sourceSHA === x.sourceSHA &&
            y.distSHA === x.distSHA,
        ),
        "unverified_stale_compiled:" + x.source,
      );
    }
    receipt.timestampCustodySHA = sha(
      fs.readFileSync(
        path.join(__dirname, "MR01-stale-timestamp-custody.json"),
      ),
    );
    stable();
    const uri = "mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal";
    const source = await mongoose
      .createConnection(uri, {
        dbName: receipt.originalDB,
        autoIndex: false,
        autoCreate: false,
        maxPoolSize: 2,
        serverSelectionTimeoutMS: 3000,
      })
      .asPromise();
    conns.push(source);
    const before = await snapshot(source);
    assert(
      Object.values(before)
        .flat()
        .every((x) => x.tenantId === original.tenantId),
      "original_fixture_all_rows_owned",
    );
    const sourceConfig = await new c.MeasurementConfigProjectionService(
      source.model(
        "MR01OriginalProjectionRead",
        ms.MeasurementConfigProjectionSchema,
      ),
    ).read(original.tenantId, "camera-neither");
    assert(sourceConfig);
    assert.deepEqual(sourceConfig.rules.map((x) => x.ruleId).sort(), [
      "crowd-rule",
      "queue-rule",
    ]);
    assert.equal(
      sourceConfig.rules.find((x) => x.ruleId === "queue-rule").condition
        .predicates[0].value,
      10,
    );
    assert.equal(
      sourceConfig.rules.find((x) => x.ruleId === "crowd-rule").condition
        .predicates[0].value,
      15,
    );
    assert(
      sourceConfig.rules.every((x) =>
        x.condition.predicates.every((y) => y.comparison === "gte"),
      ),
    );
    assert.equal(before.cameras.length, 1);
    assert.equal(before.cameras[0].id, sourceConfig.registryId);
    assert.equal(before.cameras[0].siteId, sourceConfig.siteId);
    receipt.nativeOriginalAdmission = {
      registryId: sourceConfig.registryId,
      siteId: sourceConfig.siteId,
      ruleIds: sourceConfig.rules.map((x) => x.ruleId),
      thresholds: [10, 15],
      allRowsTenantOwned: true,
    };
    receipt.originalBeforeRaw = path.basename(
      prefix + "-original-before.ejson",
    );
    receipt.originalBeforeSHA = sha(raw(before));
    fs.writeFileSync(prefix + "-original-before.ejson", raw(before));
    conn = await mongoose
      .createConnection(uri, {
        dbName: receipt.cloneDB,
        autoIndex: false,
        autoCreate: false,
        maxPoolSize: 3,
        serverSelectionTimeoutMS: 3000,
      })
      .asPromise();
    conns.push(conn);
    if (resumed) {
      assert.equal(resumed.completed, false);
      assert(resumed.error.message.includes("3 !== 2"));
      assert.equal(resumed.cases.length, 4);
      assert(
        resumed.resourcesClosed &&
          resumed.restoration.registrySemanticsExact &&
          resumed.restoration.certificatesExact,
      );
      assert.equal(resumed.originalBeforeSHA, receipt.originalBeforeSHA);
      const resumeCustodyPath = process.argv[4];
      const resumeCustody = resumeCustodyPath
        ? JSON.parse(fs.readFileSync(resumeCustodyPath))
        : undefined;
      if (resumeCustody) {
        assert.equal(
          resumeCustody.receiptSHA,
          sha(fs.readFileSync(resumePath)),
        );
        assert.equal(resumeCustody.cloneDB, receipt.cloneDB);
      }
      assert.equal(
        sha(raw(await snapshot(conn))),
        resumeCustody?.cloneSHA ||
          resumed.cloneAtExitSHA ||
          resumed.cloneSeedSHA,
      );
      receipt.resumeCustodySHA = resumeCustodyPath
        ? sha(fs.readFileSync(resumeCustodyPath))
        : undefined;
      receipt.resumedFrom = {
        path: resumePath,
        sha: sha(fs.readFileSync(resumePath)),
        reuseSeedOnly: true,
      };
      receipt.indexes = resumed.indexes;
    } else {
      assert.equal((await conn.db.listCollections().toArray()).length, 0);
      receipt.indexes = {};
      for (const name of Object.keys(before)) {
        const info = await source.db.listCollections({ name }).next(),
          indexes = (await source.db.collection(name).indexes()).map(
            ({ v, ns, ...x }) => x,
          );
        await conn.db.createCollection(name, info.options || {});
        if (before[name].length) {
          const rekey = mongoose.mongo.BSON.EJSON.parse(
            raw(before[name]).replaceAll(original.tenantId, receipt.tenantId),
            { relaxed: false },
          );
          await conn.db.collection(name).insertMany(rekey);
        }
        const extra = indexes.filter((x) => x.name !== "_id_");
        if (extra.length) await conn.db.collection(name).createIndexes(extra);
        receipt.indexes[name] = indexes;
      }
    }
    const copied = await snapshot(conn);
    assert(
      Object.keys(before)
        .flatMap((name) => copied[name])
        .every((x) => x.tenantId === receipt.tenantId),
    );
    receipt.cloneSeedSHA = sha(raw(copied));
    check("new-owned-business-rekey-original-readonly", {
      collections: Object.keys(before).length,
      rows: Object.values(before).flat().length,
    });
    step("retained-native-client-purpose");
    for (const key of Object.keys(process.env))
      if (/^DEVICE_IDENTITY_DB_/.test(key)) delete process.env[key];
    Object.assign(process.env, {
      DEVICE_IDENTITY_DB_HOST: "127.0.0.1",
      DEVICE_IDENTITY_DB_PORT: "51470",
      DEVICE_IDENTITY_DB_USER: "workflow_forensics",
      DEVICE_IDENTITY_DB_NAME: retained.identityDatabase,
      DEVICE_IDENTITY_DB_SSLMODE: "disable",
      DEVICE_IDENTITY_DB_POOL_MAX: "1",
    });
    const DeviceIdentityPostgresService = p(
        "device-identity",
        "persistence/device-identity-postgres.service",
      ).DeviceIdentityPostgresService,
      DeviceIdentityStore = p(
        "device-identity",
        "persistence/device-identity.store",
      ).DeviceIdentityStore,
      IntegrationSubscriptionStore = p(
        "device-identity",
        "persistence/integration-subscription.store",
      ).IntegrationSubscriptionStore,
      IntegrationSubscriptionsService = p(
        "device-identity",
        "domain/integration-subscriptions.service",
      ).IntegrationSubscriptionsService,
      DeviceIdentityAuthorityService = p(
        "device-identity",
        "domain/device-identity-authority.service",
      ).DeviceIdentityAuthorityService;
    identityDb = new DeviceIdentityPostgresService();
    store = new DeviceIdentityStore(identityDb);
    authority = new DeviceIdentityAuthorityService(
      store,
      undefined,
      undefined,
      new IntegrationSubscriptionsService(
        new IntegrationSubscriptionStore(identityDb),
      ),
      undefined,
    );
    receipt.protectedIdentityBefore = await protectedIdentity(identityDb);
    receipt.runtimeProjectionBefore = (
      await identityDb.query(
        "select tenant_id,event_id,action,status from device_identity_runtime_projection_outbox where tenant_id=$1",
        [receipt.tenantId],
      )
    ).rows;
    registryBefore = await store.listServiceClients(receipt.tenantId);
    certificateBefore = await store.listCertificates(
      receipt.tenantId,
      "service_client",
      retained.issued.clientId,
      true,
    );
    assert.equal(registryBefore.length, 1);
    assert.deepEqual(registryBefore[0].requestedPurposes, [
      "topology_sync",
      "calibration_readiness",
    ]);
    const state = path.join(root, retained.stateDirectory),
      credentialPath = path.join(state, "issued-identity.dpapi"),
      stored = credentials(state);
    credentialHash = sha(fs.readFileSync(credentialPath));
    const cert = new crypto.X509Certificate(stored.workerCertificate);
    assert.equal(
      cert.fingerprint256.replaceAll(":", "").toLowerCase(),
      retained.issued.fingerprint,
    );
    assert(cert.checkPrivateKey(crypto.createPrivateKey(stored.workerKey)));
    assert(new Date(cert.validTo).getTime() > Date.now());
    assert(
      certificateBefore.some(
        (x) => x.fingerprint === retained.issued.fingerprint && !x.revokedAt,
      ),
    );
    const issuer = (
      await identityDb.query(
        "select cert_pem from device_identity_certificate_authorities where tenant_id=$1 and subject_kind=$2",
        [receipt.tenantId, "service_client"],
      )
    ).rows[0];
    assert(issuer);
    assert(cert.verify(new crypto.X509Certificate(issuer.cert_pem).publicKey));
    const worker = {
      clientId: retained.issued.clientId,
      fingerprint: retained.issued.fingerprint,
      cert: stored.workerCertificate,
      key: stored.workerKey,
      chain: issuer.cert_pem,
    };
    receipt.issuerCertificateSHA = sha(issuer.cert_pem);
    receipt.identityDatabase = retained.identityDatabase;
    receipt.worker = {
      clientId: worker.clientId,
      fingerprint: worker.fingerprint,
      credentialHash,
      purpose: "ai_rule_measurements_ingest",
    };
    receipt.registryBeforeSHA = sha(JSON.stringify(registryBefore));
    receipt.certificatesBeforeSHA = sha(JSON.stringify(certificateBefore));
    receipt.runtimeFlows = 0;
    receipt.newMachineCertificates = 0;
    receipt.newMachineIdentities = 0;
    const identityPort = await r.freePort(),
      DeviceIdentityController = p(
        "device-identity",
        "domain/device-identity.controller",
      ).DeviceIdentityController,
      ServiceClientLifecycleOwnerService = p(
        "device-identity",
        "domain/service-client-lifecycle-owner.service",
      ).ServiceClientLifecycleOwnerService,
      DeviceIdentityTenantPurgeService = p(
        "device-identity",
        "domain/device-identity-tenant-purge.service",
      ).DeviceIdentityTenantPurgeService;
    Object.assign(process.env, {
      DEVICE_IDENTITY_SERVICE_HOST: "127.0.0.1",
      DEVICE_IDENTITY_SERVICE_PORT: String(identityPort),
      DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN: token,
    });
    const identityApp = await r.tcpOwner(
      [DeviceIdentityController],
      [
        { provide: DeviceIdentityAuthorityService, useValue: authority },
        {
          provide: ServiceClientLifecycleOwnerService,
          useValue: new ServiceClientLifecycleOwnerService(
            authority,
            new IntegrationSubscriptionsService(
              new IntegrationSubscriptionStore(identityDb),
            ),
          ),
        },
        { provide: DeviceIdentityTenantPurgeService, useValue: {} },
      ],
      identityPort,
    );
    cleanup.push(() => identityApp.close());
    const identity = { database: retained.identityDatabase };
    check("retained-machine-certificate-custody-and-native-identity-owner", {
      ...receipt.worker,
      identityPort,
    });
    step("native-topology-analytics-alerts-owners");
    m = Object.fromEntries(
      Object.entries(schema).map(([k, v]) => [k, conn.model("MR01" + k, v)]),
    );
    const generic = (n) =>
        conn.model(
          "MR01" + n,
          new mongoose.Schema(
            { id: String },
            { strict: false, id: false, versionKey: false },
          ),
          n,
        ),
      cameras = generic("cameras"),
      sites = generic("sites"),
      zones = generic("zones"),
      agents = generic("agents"),
      localCopies = generic("alerts_camera_copies");
    const configModel = conn.model(
      ms.MeasurementConfigProjectionEntity.name,
      ms.MeasurementConfigProjectionSchema,
    );
    for (const x of ms.MEASUREMENT_V2_DURABLE_MODELS)
      conn.model(x.name, x.schema);
    await Promise.all(Object.values(m).map((x) => x.createIndexes()));
    const filter = p(
      "alerts",
      "http-rpc-exception.filter",
    ).HttpRpcExceptionFilter;
    const topologyPort = await r.freePort(),
      topologyApp = await r.tcpOwner(
        [c.TopologyDomainController],
        [
          {
            provide: c.TopologyDomainService,
            useValue: new c.TopologyDomainService(
              undefined,
              new c.CamerasService(cameras),
              new c.SitesService(sites),
            ),
          },
        ],
        topologyPort,
        new filter(),
      );
    cleanup.push(() => topologyApp.close());
    Object.assign(process.env, {
      TOPOLOGY_SERVICE_HOST: "127.0.0.1",
      TOPOLOGY_SERVICE_PORT: String(topologyPort),
    });
    const taxonomy = new c.AlertTypesService(m.types),
      outbox = new c.AlertsOutboxStore(m.workflows);
    alertOwner = new c.AppService(
      m.alerts,
      localCopies,
      zones,
      agents,
      taxonomy,
      new c.StorageService(),
      new c.NotificationService(
        new ConfigService({
          ALERTS_EMAIL_ENABLED: "false",
          ALERTS_TWILIO_ENABLED: "false",
          WHATSAPP_PROVIDER: "disabled",
        }),
      ),
      undefined,
      outbox,
      m.incidents,
      new c.AlertsIncidentJournalService(m.journal, m.journalCursors),
      new c.AlertsIncidentChangesService(m.changes, m.changeCursors, m.alerts),
    );
    cleanup.push(() => closeClients(alertOwner));
    const alertsPort = await r.freePort(),
      alertsApp = await r.tcpOwner(
        [c.AlertsDomainController],
        [
          {
            provide: c.AlertsDomainService,
            useValue: new c.AlertsDomainService(alertOwner, taxonomy),
          },
        ],
        alertsPort,
        new filter(),
      );
    cleanup.push(() => alertsApp.close());
    Object.assign(process.env, {
      ALERTS_SERVICE_HOST: "127.0.0.1",
      ALERTS_SERVICE_PORT: String(alertsPort),
    });
    const projector = new c.MeasurementConfigProjectionService(configModel);
    runtime = new c.MeasurementV2Service(conn);
    sender = new c.MeasurementV2OutboxService(conn);
    const prior = (
        await configModel.findOne({ tenantId: receipt.tenantId }).lean()
      ).projection,
      next = structuredClone(prior);
    if (resumed?.projection) {
      assert.equal(prior.projectionSeq, resumed.projection.seq);
      assert.equal(prior.registryId, resumed.projection.registryId);
    } else {
      next.projectionSeq++;
      next.projectedAt = new Date().toISOString();
      assert.equal(
        (await projector.project(receipt.tenantId, next)).data.status,
        "accepted",
      );
    }
    let config = await projector.read(receipt.tenantId, next.registryId);
    receipt.projection = {
      priorSeq: prior.projectionSeq,
      seq: config.projectionSeq,
      registryId: config.registryId,
      siteId: config.siteId,
      cameraId: config.cameraId,
      rules: config.rules,
      bindings: config.bindings,
    };
    const analyticsPort = await r.freePort(),
      analyticsApp = await r.tcpOwner(
        [c.AnalyticsCoreController],
        [
          {
            provide: c.AnalyticsDomainService,
            useValue: new c.AnalyticsDomainService(
              undefined,
              undefined,
              undefined,
              undefined,
              undefined,
              undefined,
            ),
          },
          {
            provide: c.MeasurementConfigProjectionService,
            useValue: projector,
          },
          { provide: c.MeasurementV2Service, useValue: runtime },
        ],
        analyticsPort,
        new filter(),
      );
    runtime.onModuleDestroy();
    cleanup.push(() => analyticsApp.close());
    Object.assign(process.env, {
      ANALYTICS_SERVICE_HOST: "127.0.0.1",
      ANALYTICS_SERVICE_PORT: String(analyticsPort),
    });
    step("native-IAM-camera-authority");
    Object.assign(process.env, {
      POLICY_AUDIT_DB_HOST: "127.0.0.1",
      POLICY_AUDIT_DB_PORT: "51470",
      POLICY_AUDIT_DB_USER: "workflow_forensics",
      POLICY_AUDIT_DB_NAME: identity.database,
    });
    const auditRuntime = new c.PolicyAuditRuntimeService(),
      auditPort = await r.freePort(),
      auditApp = await r.tcpOwner(
        [c.PolicyAuditController],
        [{ provide: c.PolicyAuditRuntimeService, useValue: auditRuntime }],
        auditPort,
        p("policy-audit", "http-rpc-exception.filter").HttpRpcExceptionFilter
          ? new (p(
              "policy-audit",
              "http-rpc-exception.filter",
            ).HttpRpcExceptionFilter)()
          : undefined,
      );
    cleanup.push(() => auditApp.close());
    Object.assign(process.env, {
      POLICY_AUDIT_SERVICE_HOST: "127.0.0.1",
      POLICY_AUDIT_SERVICE_PORT: String(auditPort),
    });
    const audit = new c.PolicyAuditClient();
    cleanup.push(() => audit.onModuleDestroy());
    const securityOutbox = new c.LiveReaderSecurityOutboxService(
      m.securityOutbox,
    );
    await securityOutbox.verifyTransactionPathOnce();
    iam = new c.IamService(
      m.permission,
      m.role,
      m.rolePermission,
      m.binding,
      m.destroyed,
      audit,
      securityOutbox,
    );
    await iam.onModuleInit();
    const refs = new c.TopologyCameraReferencesClient(),
      revocations = new c.SessionRevocationsService(
        m.revocations,
        securityOutbox,
      ),
      signer = new c.AuthorizationSnapshotSigner(),
      unused = Object.freeze({}),
      args = Reflect.getMetadata("design:paramtypes", c.IamController).map(
        (provide, index) => ({
          provide,
          useValue:
            provide === c.IamService
              ? iam
              : provide === c.SessionRevocationsService
                ? revocations
                : provide === c.TopologyCameraReferencesClient
                  ? refs
                  : provide === c.AuthorizationSnapshotSigner
                    ? signer
                    : unused,
        }),
      );
    const iamPort = await r.freePort(),
      iamApp = await r.tcpOwner(
        [c.IamController],
        args,
        iamPort,
        new (p("iam", "http-rpc-exception.filter").HttpRpcExceptionFilter)(),
      );
    cleanup.push(() => iamApp.close());
    cleanup.push(() => revocations.onModuleDestroy());
    cleanup.push(() => closeClients(refs));
    Object.assign(process.env, {
      IAM_SERVICE_HOST: "127.0.0.1",
      IAM_SERVICE_PORT: String(iamPort),
    });
    resolver = new c.PermissionsResolverService();
    status = new c.MtlsCertificateStatusService();
    step("actual-TLS-Gateway-authentication");
    const server = r.serverPki(),
      edgeProof = token,
      httpPort = await r.freePort();
    Object.assign(process.env, {
      INGEST_API_BASE: "https://127.0.0.1:" + httpPort,
      INGEST_EDGE_PROOF: edgeProof,
    });
    gateway = new c.AiRuleMeasurementsService();
    const oidc = new c.OidcGuard(undefined, resolver, undefined, status),
      actualCanActivate = oidc.canActivate.bind(oidc);
    oidc.canActivate = async (context) => {
      const result = await actualCanActivate(context),
        req = context.switchToHttp().getRequest();
      receipt.authObservations.push({
        sub: req.user.sub,
        tenantId: req.user.tenantId,
        principalType: req.user.principalType,
        authnMethod: req.user.authnMethod,
        permissions: req.user.permissions,
        tlsAuthorized: req.socket.authorized,
        peerFingerprint256: req.socket.getPeerCertificate().fingerprint256,
      });
      save();
      return result;
    };
    class GatewayModule {}
    Module({
      imports: [
        I18nModule.forRoot({
          fallbackLanguage: "en",
          loader: I18nJsonLoader,
          loaderOptions: {
            path: path.join(root, "services/api-gateway/src/i18n"),
            watch: false,
          },
          resolvers: [],
        }),
      ],
      controllers: [c.AiRuleMeasurementsController],
      providers: [
        { provide: c.AiRuleMeasurementsService, useValue: gateway },
        { provide: c.PermissionsResolverService, useValue: resolver },
        c.InternalOrServiceClientMediaIngestGuard,
        { provide: APP_GUARD, useValue: oidc },
      ],
    })(GatewayModule);
    const app = await NestFactory.create(GatewayModule, {
      abortOnError: false,
      logger: false,
      httpsOptions: {
        key: server.key,
        cert: server.cert,
        ca: worker.chain,
        requestCert: true,
        rejectUnauthorized: true,
      },
    });
    cleanup.push(() => app.close());
    app.useGlobalFilters(
      new c.ProblemDetailsFilter(new c.AppI18nService(app.get(I18nService))),
    );
    app.use((req, _res, nextMiddleware) => {
      assert(req.socket.authorized);
      for (const k of Object.keys(req.headers))
        if (
          k.startsWith("x-client-cert-") ||
          k === "x-machine-ingress-kind" ||
          k === "x-veyviz-ingest-edge-proof" ||
          k === "authorization" ||
          k === "x-internal-token"
        )
          delete req.headers[k];
      req.headers["x-client-cert-verified"] = "SUCCESS";
      req.headers["x-client-cert-der-base64"] = req.socket
        .getPeerCertificate()
        .raw.toString("base64");
      req.headers["x-machine-ingress-kind"] = "service-client";
      req.headers["x-veyviz-ingest-edge-proof"] = edgeProof;
      nextMiddleware();
    });
    await app.listen(httpPort, "127.0.0.1");
    pin();
    stable();
    receipt.ports = {
      topology: topologyPort,
      alerts: alertsPort,
      analytics: analyticsPort,
      iam: iamPort,
      audit: auditPort,
      https: httpPort,
    };
    step("native-new-immutable-config-revision");
    const { ClientProxyFactory, Transport } = require("@nestjs/microservices");
    const { firstValueFrom, timeout } = require("rxjs");
    const nativeConfigClient = ClientProxyFactory.create({ transport: Transport.TCP, options: { host: "127.0.0.1", port: analyticsPort } });
    cleanup.push(() => nativeConfigClient.close());
    const nativeConfigCall = (projection) => firstValueFrom(nativeConfigClient.send({cmd:"analytics.measurement-config.project"},{tenantId:receipt.tenantId,internalToken:token,projection}).pipe(timeout(12000)));
    const nativeHashBuilder = Object.create(NativeDrawingHashBuilder.prototype);
    const oldOwner = await configModel.findOne({tenantId:receipt.tenantId}).lean();
    const revisionInput = structuredClone(config);
    revisionInput.projectionSeq++;
    revisionInput.projectedAt = new Date().toISOString();
    revisionInput.rules = revisionInput.rules.map((oldRule) => {
      const {ruleHash:oldHash,...draft} = oldRule;
      draft.ruleRevisionId = "MR01-native-config-" + crypto.randomUUID();
      draft.baseRevisionId = oldRule.ruleRevisionId;
      draft.updatedAt = revisionInput.projectedAt;
      draft.updatedBy = "owned-MR01-input-fixture-operator";
      draft.episodePolicy = {...draft.episodePolicy, clearDurationSeconds:oldRule.ruleId === "queue-rule" ? 15 : 0};
      const ruleHash = nativeHashBuilder.contentHash(draft, revisionInput.geometryRevisionIdByRuleId[draft.ruleId]);
      assert.notEqual(ruleHash,oldHash);
      return {...draft,ruleHash};
    });
    const configAck = await nativeConfigCall(revisionInput);
    assert.equal(configAck.data.status,"accepted");
    const configDuplicate = await nativeConfigCall(revisionInput);
    assert.equal(configDuplicate.data.status,"duplicate");
    config = await projector.read(receipt.tenantId, revisionInput.registryId);
    const newOwner = await configModel.findOne({tenantId:receipt.tenantId}).lean();
    assert.deepEqual(config, revisionInput);
    assert.notEqual(newOwner.payloadHash,oldOwner.payloadHash);
    assert.equal(newOwner.projectionSeq,oldOwner.projectionSeq+1);
    const oldEpisodes = await conn.model("RuleEpisode").find({tenantId:receipt.tenantId,active:false,closeReason:"configuration_changed",ruleRevisionId:{$in:oldOwner.projection.rules.map(x=>x.ruleRevisionId)}}).lean();
    assert(oldEpisodes.length>=2);
    receipt.nativeConfigRevision={protocol:"analytics.measurement-config.project",inputFixture:true,drawingPublicationClaim:false,oldOwner,newOwner,ack:configAck,duplicateAck:configDuplicate,oldEpisodes,ruleHashBuilder:"DrawingRevisionsService.prototype.contentHash",queueClearSeconds:15,expectedBelowThresholdIntervalSeconds:10,marginSeconds:5};
    receipt.projection={priorSeq:oldOwner.projectionSeq,seq:config.projectionSeq,registryId:config.registryId,siteId:config.siteId,cameraId:config.cameraId,rules:config.rules,bindings:config.bindings};
    pin();
    check("native_controller_new_revision_accepted_duplicate_hash_verified_old_episodes_retained",{oldSeq:oldOwner.projectionSeq,newSeq:newOwner.projectionSeq,oldEpisodes:oldEpisodes.length});
    step("warm-native-graph-temporary-authority");
    purposeApplied = true;
    await authority.serviceClientUpdate(
      receipt.tenantId,
      worker.clientId,
      {
        requestedPurposes: [
          ...registryBefore[0].requestedPurposes,
          "ai_rule_measurements_ingest",
        ],
      },
      "owned-MR01-fixture-operator",
    );
    assert(
      (
        await authority.serviceClientGet(receipt.tenantId, worker.clientId)
      ).data.effectiveRuntimePermissions.includes(
        "topology.ai_rule_measurements.ingest",
      ),
    );
    await iam.ensurePermissionCatalogEntries(receipt.tenantId, [
      "topology.ai_rule_measurements.ingest",
    ]);
    role = await iam.upsertRole(
      {
        name: "MR01 native measurement camera role",
        permissionIds: ["topology.ai_rule_measurements.ingest"],
      },
      receipt.tenantId,
      "owned-MR01-fixture-operator",
    );
    binding = await iam.upsertBinding(
      {
        principalType: "client",
        principalId: worker.clientId,
        roleId: role.id,
        scope: "camera",
        scopeId: config.registryId,
      },
      receipt.tenantId,
      "owned-MR01-fixture-operator",
    );
    receipt.binding = {
      roleId: role.id,
      bindingId: binding.id,
      scope: "camera",
      scopeId: config.registryId,
    };
    const allowed = await resolver.resolveAllowedCameraIds(
      receipt.tenantId,
      "client",
      [worker.clientId],
      "topology.ai_rule_measurements.ingest",
    );
    assert(allowed.includes(config.registryId));
    const nativePermissions = await status.assertServiceClientCertificateActive(
      receipt.tenantId,
      worker.clientId,
      worker.fingerprint,
      true,
    );
    assert(nativePermissions.includes("topology.ai_rule_measurements.ingest"));
    receipt.nativeAuthority = {
      allowedCameraIds: allowed,
      permissions: nativePermissions,
    };
    check(
      "native-certificate-runtime-capability-and-native-IAM-owned-camera-scope",
      receipt.nativeAuthority,
    );
    const readings = [
      ["neither", 9, 14, []],
      ["queue-only", 12, 14, ["queue"]],
      ["crowd-only", 9, 18, ["crowd"]],
      ["both", 12, 18, ["queue", "crowd"]],
    ];
    const priorDetectionIds = (
      await m.alerts.find({ tenantId: receipt.tenantId }).lean()
    ).map((x) => x.id);

    const setupFrame = (sequence,queue,crowd) => ({schemaVersion:2,eventId:"MR01-native-rearm-"+crypto.randomUUID(),sourceInstanceId:"MR01-native-issued-worker",sequence,occurredAt:new Date().toISOString(),emittedAt:new Date().toISOString(),registryId:config.registryId,calibrationVersion:config.calibrationVersion,projectionSeq:config.projectionSeq,deliveryMode:"live",ruleTargets:config.rules.map(x=>({ruleId:x.ruleId,ruleRevisionId:x.ruleRevisionId,ruleHash:x.ruleHash})),observations:config.bindings.map(x=>({geometryId:x.geometryId,measurementBindingId:x.measurementBindingId,bindingRevisionId:x.bindingRevisionId,bindingHash:x.bindingHash,objectClass:x.objectClass,measurementKind:x.measurementKind,...(x.measurementKind==="queue_depth"?{queueDepth:queue}:{occupancy:crowd})}))});
    const drainNative = async () => {for(let j=0;j<20;j++){if(!await conn.model("AnalyticsBusinessOutbox").countDocuments({tenantId:receipt.tenantId,status:{$ne:"delivered"}}))break;assert(await sender.drainOnce());}assert.equal(await conn.model("AnalyticsBusinessOutbox").countDocuments({tenantId:receipt.tenantId,status:{$ne:"delivered"}}),0);};
    await drainNative();
    receipt.nativeClearingSetup={frames:[],reason:"Accounted native open and two real 0/0 frames separated by16seconds; proves new revision naturally closes queue after15seconds."};
    const sendSetup = async (frame) => {assert(frameSchema.safeParse(frame).success);const reply=await r.request(httpPort,server.ca,worker,"/api/topology/measurement-frames/v2",frame);receipt.nativeClearingSetup.frames.push({frame,reply});save();assert.equal(reply.status,201);assert.equal(reply.body.data.result,"accepted");await drainNative();return frame.eventId;};
    step("actual-native-open-then-duration-clearing-setup");
    const openEvent=await sendSetup(setupFrame(11,12,18));
    const setupDetections=await m.alerts.find({tenantId:receipt.tenantId,"payload.aiRule.sourceEventId":openEvent}).lean();assert.equal(setupDetections.length,2);
    assert.equal(await conn.model("RuleEpisode").countDocuments({tenantId:receipt.tenantId,active:true}),2);
    await sendSetup(setupFrame(12,0,0));
    const clearingQueue=await conn.model("RuleEpisode").findOne({tenantId:receipt.tenantId,ruleId:"queue-rule",active:true}).lean();assert(clearingQueue);assert.equal(clearingQueue.phase,"clearing");assert.equal(clearingQueue.ruleSnapshot.episodePolicy.clearDurationSeconds,15);
    receipt.nativeClearingSetup.clearingQueue=clearingQueue;save();
    await new Promise(resolve=>setTimeout(resolve,16000));
    await sendSetup(setupFrame(13,0,0));
    const closedQueue=await conn.model("RuleEpisode").findOne({tenantId:receipt.tenantId,episodeId:clearingQueue.episodeId}).lean();assert.equal(closedQueue.active,false);assert.equal(closedQueue.closeReason,"condition_cleared");assert(closedQueue.closedAt-clearingQueue.clearSince>=15000);
    assert.equal(await conn.model("RuleEpisode").countDocuments({tenantId:receipt.tenantId,active:true}),0);
    receipt.nativeClearingSetup.closedQueue=closedQueue;receipt.nativeClearingSetup.nativeElapsedMs=closedQueue.closedAt-clearingQueue.clearSince;receipt.nativeClearingSetup.setupDetectionIds=setupDetections.map(x=>x.id);receipt.nativeClearingSetup.setupIncidentIds=setupDetections.map(x=>x.incidentId);receipt.nativeClearingSetup.activeEpisodesAfter=0;
    receipt.oracle={readings:[[9,14],[12,14],[9,18],[12,18]],expectedNewDetections:4,expectedNewIncidents:2,readingTimeBasis:"actual wallclock; >=10s between canonical frames; queue clear15s",setupNewDetections:2,setupNewIncidents:2};
    check("native_0_0_duration_rearm_actual_clock",{elapsedMs:receipt.nativeClearingSetup.nativeElapsedMs,activeEpisodes:0,setupDetectionIds:receipt.nativeClearingSetup.setupDetectionIds});
    const start = Date.now();
    for (let i = 0; i < readings.length; i++) {
      if (i) await new Promise((resolve) => setTimeout(resolve, 10000));
      const [name, queue, crowd, expected] = readings[i];
      step("machine-" + name);
      const eventId = "MR01-" + crypto.randomUUID(),
        frame = {
          schemaVersion: 2,
          eventId,
          sourceInstanceId: "MR01-native-issued-worker",
          sequence: i + 14,
          occurredAt: new Date().toISOString(),
          emittedAt: new Date().toISOString(),
          registryId: config.registryId,
          calibrationVersion: config.calibrationVersion,
          projectionSeq: config.projectionSeq,
          deliveryMode: "live",
          ruleTargets: config.rules.map((x) => ({
            ruleId: x.ruleId,
            ruleRevisionId: x.ruleRevisionId,
            ruleHash: x.ruleHash,
          })),
          observations: config.bindings.map((x) => ({
            geometryId: x.geometryId,
            measurementBindingId: x.measurementBindingId,
            bindingRevisionId: x.bindingRevisionId,
            bindingHash: x.bindingHash,
            objectClass: x.objectClass,
            measurementKind: x.measurementKind,
            ...(x.measurementKind === "queue_depth"
              ? { queueDepth: queue }
              : { occupancy: crowd }),
          })),
        };
      assert(frameSchema.safeParse(frame).success);
      const reply = await r.request(
        httpPort,
        server.ca,
        worker,
        "/api/topology/measurement-frames/v2",
        frame,
      );
      const item = {
        name,
        eventId,
        queueDepth: queue,
        occupancy: crowd,
        expectedCount: expected.length,
        frame,
        reply,
      };
      receipt.cases.push(item);
      save();
      assert.equal(reply.status, 201);
      assert.equal(reply.body.data.result, "accepted");
      assert(!reply.body.data.reason);
      for (let j = 0; j < 20; j++) {
        const pending = await conn
          .model("AnalyticsBusinessOutbox")
          .countDocuments({
            tenantId: receipt.tenantId,
            status: { $ne: "delivered" },
          });
        if (!pending) break;
        assert(
          await sender.drainOnce(),
          name + ":native_delivery_not_confirmed",
        );
      }
      assert.equal(
        await conn
          .model("AnalyticsBusinessOutbox")
          .countDocuments({
            tenantId: receipt.tenantId,
            status: { $ne: "delivered" },
          }),
        0,
      );
      const detections = await m.alerts
        .find({
          tenantId: receipt.tenantId,
          "payload.aiRule.sourceEventId": eventId,
        })
        .lean();
      item.detections = detections.map((x) => ({
        id: x.id,
        ruleId: x.payload?.aiRule?.ruleId,
        incidentId: x.incidentId,
        cameraId: x.cameraId,
        siteId: x.siteId,
        type: x.type,
        severity: x.severity,
        geometryId: x.payload?.aiRule?.geometryId,
        payload: x.payload,
      }));
      assert.equal(detections.length, expected.length);
      const expectedRuleIds = expected.map((kind) => kind + "-rule").sort();
      assert.deepEqual(
        detections.map((x) => x.payload.aiRule.ruleId).sort(),
        expectedRuleIds,
      );
      for (const detection of detections) {
        const rule = config.rules.find(
            (x) => x.ruleId === detection.payload.aiRule.ruleId,
          ),
          incident = await m.incidents
            .findOne({ tenantId: receipt.tenantId, id: detection.incidentId })
            .lean();
        assert(incident);
        assert.equal(incident.ruleId, rule.ruleId);
        assert.equal(detection.type, rule.alertTypeKey);
        assert.equal(detection.cameraId, config.registryId);
        assert.equal(detection.siteId, config.siteId);
        assert.equal(detection.severity, rule.severityOverride || "medium");
        assert.equal(
          await m.workflows.countDocuments({
            tenantId: receipt.tenantId,
            aggregateId: detection.id,
            eventType: "alerts.alert.created.v1",
          }),
          1,
        );
      }
      const inbox = await conn
        .model("MeasurementInbox")
        .findOne({ tenantId: receipt.tenantId, eventId })
        .lean();
      assert.equal(inbox.publisherId, worker.clientId);
      assert.equal(receipt.authObservations.at(-1).sub, worker.clientId);
      check("actual-machine-" + name + "-rule-detections-and-native-joins", {
        eventId,
        count: detections.length,
        ruleIds: expectedRuleIds,
        publisherId: worker.clientId,
      });
    }
    const canonicalDetectionIds = receipt.cases.flatMap((x) =>
      x.detections.map((d) => d.id),
    );
    const canonicalIncidentIds = receipt.cases.flatMap((x) =>
      x.detections.map((d) => d.incidentId),
    );
    assert.equal(new Set(canonicalDetectionIds).size, 4);
    assert(
      canonicalDetectionIds.every((id) => !priorDetectionIds.includes(id)),
    );
    assert.equal(new Set(canonicalIncidentIds).size, 2);
    receipt.canonicalMembership = {
      detectionIds: canonicalDetectionIds,
      incidentIds: [...new Set(canonicalIncidentIds)],
      priorDetectionIds,
    };
    check(
      "canonical_interval_four_new_distinct_detections_two_new_incidents",
      receipt.canonicalMembership,
    );
    step("native-scope-and-capability-restoration");
    await iam.deleteBinding(
      binding.id,
      receipt.tenantId,
      "owned-MR01-fixture-operator",
    );
    bindingRemoved = true;
    const deniedFrame = {
      ...receipt.cases[3].frame,
      eventId: "MR01-denied-" + crypto.randomUUID(),
      sequence: 99,
    };
    const owners = async () => {
      const rows = {};
      for (const name of [
        "alerts",
        "alert_incidents",
        "alerts_workflow_outbox",
        "measurement_config_projections",
        "measurement_inbox",
        "measurement_history",
        "measurement_current_state",
        "rule_episodes",
        "analytics_business_outbox",
        "measurement_dead_letters",
      ])
        rows[name] = await conn.db
          .collection(name)
          .find({}, { promoteValues: false, promoteLongs: false })
          .sort({ _id: 1 })
          .toArray();
      return sha(raw(rows));
    };
    const scopeOwnersBefore = await owners();
    const deniedScope = await r.request(
      httpPort,
      server.ca,
      worker,
      "/api/topology/measurement-frames/v2",
      deniedFrame,
    );
    assert.equal(deniedScope.status, 403);
    const scopeOwnersAfter = await owners();
    assert.equal(scopeOwnersAfter, scopeOwnersBefore);
    receipt.denials = [
      {
        gate: "camera grant removed",
        reply: deniedScope,
        ownersBeforeSHA: scopeOwnersBefore,
        ownersAfterSHA: scopeOwnersAfter,
      },
    ];
    await iam.deleteRole(
      role.id,
      receipt.tenantId,
      "owned-MR01-fixture-operator",
    );
    roleRemoved = true;
    await authority.serviceClientUpdate(
      receipt.tenantId,
      worker.clientId,
      { requestedPurposes: registryBefore[0].requestedPurposes },
      "owned-MR01-fixture-operator",
    );
    purposeApplied = false;
    const deniedCapabilityFrame = {
      ...deniedFrame,
      eventId: "MR01-denied-" + crypto.randomUUID(),
    };
    const capabilityOwnersBefore = await owners();
    const deniedCapability = await r.request(
      httpPort,
      server.ca,
      worker,
      "/api/topology/measurement-frames/v2",
      deniedCapabilityFrame,
    );
    assert.equal(deniedCapability.status, 403);
    const capabilityOwnersAfter = await owners();
    assert.equal(capabilityOwnersAfter, capabilityOwnersBefore);
    receipt.denials.push({
      gate: "measurement purpose removed",
      reply: deniedCapability,
      ownersBeforeSHA: capabilityOwnersBefore,
      ownersAfterSHA: capabilityOwnersAfter,
    });
    assert.equal(
      await conn
        .model("MeasurementInbox")
        .countDocuments({
          tenantId: receipt.tenantId,
          eventId: {
            $in: [deniedFrame.eventId, deniedCapabilityFrame.eventId],
          },
        }),
      0,
    );
    check("native-restored-camera-grant-and-purpose-deny-before-ingest", {
      statuses: receipt.denials.map((x) => x.reply.status),
    });
    step("final-whole-and-custody");
    assert.equal(raw(await snapshot(source)), raw(before));
    receipt.originalAfterRaw = path.basename(prefix + "-original-after.ejson");
    fs.writeFileSync(
      prefix + "-original-after.ejson",
      raw(await snapshot(source)),
    );
    receipt.originalAfterSHA = sha(
      fs.readFileSync(prefix + "-original-after.ejson"),
    );
    const after = raw(await snapshot(conn));
    receipt.cloneAfterRaw = path.basename(prefix + "-clone-after.ejson");
    receipt.cloneAfterSHA = sha(after);
    fs.writeFileSync(prefix + "-clone-after.ejson", after);
    stable();
    check("original-exact-and-final-native-source-helper-custody", {
      pairs: receipt.pins.length,
      originalSHA: receipt.originalBeforeSHA,
    });
    receipt.completed = true;
    receipt.stage = "complete";
  } catch (e) {
    receipt.error = {
      name: e.name,
      code: e.code,
      message: e.message,
      firstLine: String(e.stack ?? "").split("\n")[0],
    };
    process.exitCode = 1;
  } finally {
    receipt.restoration = {};
    try {
      if (binding && !bindingRemoved) {
        await iam.deleteBinding(
          binding.id,
          receipt.tenantId,
          "owned-MR01-fixture-operator",
        );
        bindingRemoved = true;
      }
      if (role && !roleRemoved) {
        await iam.deleteRole(
          role.id,
          receipt.tenantId,
          "owned-MR01-fixture-operator",
        );
        roleRemoved = true;
      }
      if (purposeApplied) {
        await authority.serviceClientUpdate(
          receipt.tenantId,
          retained.issued.clientId,
          { requestedPurposes: registryBefore[0].requestedPurposes },
          "owned-MR01-fixture-operator",
        );
        purposeApplied = false;
      }
      if (registryBefore) {
        const restored = await store.listServiceClients(receipt.tenantId),
          strip = (x) => x.map(({ updatedAt, updatedBy, ...rest }) => rest);
        assert.deepEqual(strip(restored), strip(registryBefore));
        assert.deepEqual(
          await store.listCertificates(
            receipt.tenantId,
            "service_client",
            retained.issued.clientId,
            true,
          ),
          certificateBefore,
        );
        assert.equal(
          sha(
            fs.readFileSync(
              path.join(root, retained.stateDirectory, "issued-identity.dpapi"),
            ),
          ),
          credentialHash,
        );
        receipt.protectedIdentityAfter = await protectedIdentity(identityDb);
        assert.deepEqual(
          receipt.protectedIdentityAfter,
          receipt.protectedIdentityBefore,
        );
        receipt.runtimeProjectionAfter = (
          await identityDb.query(
            "select tenant_id,event_id,action,status from device_identity_runtime_projection_outbox where tenant_id=$1",
            [receipt.tenantId],
          )
        ).rows;
        receipt.lifecycleAudit = {
          registryUpdatedAt: restored[0].updatedAt,
          registryUpdatedBy: restored[0].updatedBy,
          policyAuditRows: (
            await identityDb.query(
              "select to_regclass('public.policy_audit_entries') as present",
            )
          ).rows[0].present
            ? Number(
                (
                  await identityDb.query(
                    "select count(*) from policy_audit_entries",
                  )
                ).rows[0].count,
              )
            : 0,
          securityEvents: m?.securityOutbox
            ? await m.securityOutbox.find({ tenantId: receipt.tenantId }).lean()
            : [],
        };
        receipt.restoration = {
          protectedIdentityTablesExact: true,
          topologyAssociationVersionExact: true,
          registrySemanticsExact: true,
          certificatesExact: true,
          credentialExact: true,
          bindingRemoved,
          roleRemoved,
          auditRetained: true,
        };
      }
      if (m && role) {
        assert.equal(
          await m.role.countDocuments({
            tenantId: receipt.tenantId,
            id: role.id,
          }),
          0,
        );
        assert.equal(
          await m.binding.countDocuments({
            tenantId: receipt.tenantId,
            roleId: role.id,
          }),
          0,
        );
        assert.equal(
          await m.rolePermission.countDocuments({
            tenantId: receipt.tenantId,
            roleId: role.id,
          }),
          0,
        );
      }
    } catch (e) {
      receipt.restorationError = { name: e.name, message: e.message };
      receipt.completed = false;
      process.exitCode = 1;
    }
    runtime?.onModuleDestroy();
    closeClients(sender);
    closeClients(gateway);
    closeClients(resolver);
    closeClients(status);
    for (const close of cleanup.reverse())
      try {
        await close();
      } catch (e) {
        (receipt.cleanupErrors ??= []).push({
          name: e.name,
          message: e.message,
        });
      }
    if (conn) {
      const closedGraph = raw(await snapshot(conn));
      receipt.cloneAtExitSHA = sha(closedGraph);
      receipt.cloneAtExitRaw = path.basename(prefix + "-clone-at-exit.ejson");
      fs.writeFileSync(prefix + "-clone-at-exit.ejson", closedGraph);
    }
    for (const conn of conns) await conn.close();
    await identityDb?.onModuleDestroy();
    closeClients(authority?.publisherControl);
    receipt.resourcesClosed = true;
    save();
    if (receipt.completed)
      fs.writeFileSync(
        path.join(__dirname, "MR01-native-revision-addon-" + mode + "-pointer.json"),
        JSON.stringify(
          {
            receipt: path.basename(prefix + ".json"),
            sha: sha(fs.readFileSync(prefix + ".json")),
          },
          null,
          2,
        ),
      );
    console.log(
      JSON.stringify({
        receipt: path.basename(prefix + ".json"),
        completed: receipt.completed,
        stage: receipt.stage,
        checks: receipt.checks.length,
        cases: receipt.cases.map((x) => ({
          name: x.name,
          count: x.detections?.length,
          status: x.reply.status,
        })),
        resourcesClosed: true,
        error: receipt.error,
      }),
    );
  }
})();
