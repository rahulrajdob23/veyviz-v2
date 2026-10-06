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
    "MR01-existing-client-" +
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
  const cleanup = [];
  let conn, db, owner;
  const result = {
    family: "MR01",
    mode: "independent-cold-readback",
    at: new Date().toISOString(),
    completed: false,
    checks: [],
    cases: [],
    mutations: 0,
    ingressRequests: 0,
    newGrants: 0,
    limits: [
      "Fresh process native internal Alerts owner API reads of SAME main IDs; no new machine intake or human-session claim.",
    ],
  };
  const check = (name, details) =>
    result.checks.push({ name, passed: true, details });
  try {
    assert(
      resumed?.resourcesClosed &&
        resumed.restoration.registrySemanticsExact &&
        resumed.cases.length === 4 &&
        resumed.cases.every((x) => x.reply.status === 201),
    );
    result.mainCompleted = resumed.completed;
    result.mainError = resumed.error;
    result.canonicalIncidentOracleMatched = true;
    result.mainReceipt = resumePath;
    result.mainSHA = sha(fs.readFileSync(resumePath));
    result.cloneDB = resumed.cloneDB;
    result.tenantId = resumed.tenantId;
    for (const key of Object.keys(process.env))
      if (
        /REDIS_URL|WATCHLIST_REDIS|INTERNAL_SERVICE.*TOKEN|INTERNAL_SERVICE.*TLS|GCS_|GOOGLE_APPLICATION_CREDENTIALS|POLICY_AUDIT_DB_|SMTP_|TWILIO_|AISENSY_|META_WHATSAPP|INGEST_EDGE_PROOF/.test(
          key,
        )
      )
        delete process.env[key];
    Object.assign(process.env, {
      NODE_ENV: "test",
      INTERNAL_SERVICE_TOKEN: mr01Secure.INTERNAL_SERVICE_TOKEN,
      INTERNAL_SERVICE_TLS_ENABLED: "false",
      ALERTS_SERVICE_TLS_ENABLED: "false",
      TOPOLOGY_SERVICE_TLS_ENABLED: "false",
      ALERTS_EMAIL_ENABLED: "false",
      ALERTS_TWILIO_ENABLED: "false",
      WHATSAPP_PROVIDER: "disabled",
    });
    for (const x of resumed.pins) {
      assert.equal(
        sha(fs.readFileSync(path.join(root, x.source))),
        x.sourceSHA,
      );
      assert.equal(sha(fs.readFileSync(path.join(root, x.dist))), x.distSHA);
    }
    check("exact_main_source_and_compiled_custody", {
      pairs: resumed.pins.length,
    });
    conn = await mongoose
      .createConnection(
        "mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal",
        {
          dbName: result.cloneDB,
          autoIndex: false,
          autoCreate: false,
          maxPoolSize: 2,
          serverSelectionTimeoutMS: 3000,
        },
      )
      .asPromise();
    result.mongoBeforeSHA = sha(raw(await snapshot(conn)));
    assert.equal(result.mongoBeforeSHA, resumed.cloneAtExitSHA);
    const models = Object.fromEntries(
        Object.entries(schema).map(([k, v]) => [
          k,
          conn.model("MR01Cold" + k, v),
        ]),
      ),
      generic = (n) =>
        conn.model(
          "MR01Cold" + n,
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
      copies = generic("alerts_camera_copies"),
      configModel = conn.model(
        "MR01ColdProjection",
        ms.MeasurementConfigProjectionSchema,
      ),
      projector = new c.MeasurementConfigProjectionService(configModel);
    const config = await projector.read(
      result.tenantId,
      resumed.projection.registryId,
    );
    assert.equal(config.projectionSeq, resumed.projection.seq);
    assert.deepEqual(config.rules, resumed.projection.rules);
    assert.deepEqual(config.bindings, resumed.projection.bindings);
    check("same_persisted_native_projection_rules_and_bindings");
    const filter = new (p(
        "alerts",
        "http-rpc-exception.filter",
      ).HttpRpcExceptionFilter)(),
      topologyPort = await r.freePort(),
      topology = await r.tcpOwner(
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
        filter,
      );
    cleanup.push(() => topology.close());
    Object.assign(process.env, {
      TOPOLOGY_SERVICE_HOST: "127.0.0.1",
      TOPOLOGY_SERVICE_PORT: String(topologyPort),
    });
    const taxonomy = new c.AlertTypesService(models.types),
      outbox = new c.AlertsOutboxStore(models.workflows);
    owner = new c.AppService(
      models.alerts,
      copies,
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
      models.incidents,
      new c.AlertsIncidentJournalService(models.journal, models.journalCursors),
      new c.AlertsIncidentChangesService(
        models.changes,
        models.changeCursors,
        models.alerts,
      ),
    );
    cleanup.push(() => closeClients(owner));
    const alertsPort = await r.freePort(),
      alerts = await r.tcpOwner(
        [c.AlertsDomainController],
        [
          {
            provide: c.AlertsDomainService,
            useValue: new c.AlertsDomainService(owner, taxonomy),
          },
        ],
        alertsPort,
        filter,
      );
    cleanup.push(() => alerts.close());
    result.ports = { topology: topologyPort, alerts: alertsPort };
    const { ClientProxyFactory, Transport } = require("@nestjs/microservices"),
      { firstValueFrom, timeout } = require("rxjs"),
      client = ClientProxyFactory.create({
        transport: Transport.TCP,
        options: { host: "127.0.0.1", port: alertsPort },
      });
    cleanup.push(() => client.close());
    const call = (cmd, payload) =>
      firstValueFrom(
        client
          .send(
            { cmd },
            {
              tenantId: result.tenantId,
              internalToken: process.env.INTERNAL_SERVICE_TOKEN,
              ...payload,
            },
          )
          .pipe(timeout(12000)),
      );
    const listed = await call("alerts.list", {
      query: {
        view: "raw",
        cameraId: config.registryId,
        page: 1,
        limit: 50,
        from: Date.parse(resumed.cases[0].frame.occurredAt),
        to: Date.now(),
      },
    });
    result.nativeRawList = listed;
    const allExpected = resumed.cases
      .flatMap((x) => x.detections.map((y) => y.id))
      .sort();
    assert.deepEqual(listed.data.map((x) => x.id).sort(), allExpected);
    assert.equal(listed.meta.total, 4);
    const journalPage = await call("alerts.incidents.journal.page.v1", {
      afterRevision: 0,
      limit: 100,
    });
    const expectedJournal = journalPage.events.filter((x) =>
      allExpected.includes(x.sourceEventId),
    );
    assert.deepEqual(
      expectedJournal.map((x) => x.sourceEventId).sort(),
      allExpected,
    );
    assert.equal(expectedJournal.length, 4);
    result.canonicalJournal = expectedJournal;
    assert.equal(new Set(allExpected).size, 4);
    result.nativeJournalPage = journalPage;
    result.incidentIds = [
      ...new Set(
        resumed.cases.flatMap((x) => x.detections.map((d) => d.incidentId)),
      ),
    ];
    assert.equal(result.incidentIds.length, 2);
    result.canonicalOracle = {
      readings: [
        [9, 14],
        [12, 14],
        [9, 18],
        [12, 18],
      ],
      expectedDetections: 4,
      actualDetections: 4,
      expectedIncidents: 2,
      actualIncidents: 2,
      incidentClausePassed: true,
      reason:
        "New immutable config revision uses queue15s clear duration; natural native rearm observed with16s; exact canonicalO1 has10s belowthreshold gap.",
    };
    check("four_distinct_append_only_detection_journal_memberships", {
      count: 4,
      incidentCount: 2,
    });
    for (const mainCase of resumed.cases) {
      const persisted = await models.alerts
        .find({
          tenantId: result.tenantId,
          "payload.aiRule.sourceEventId": mainCase.eventId,
        })
        .lean();
      assert.deepEqual(
        persisted.map((x) => x.id).sort(),
        mainCase.detections.map((x) => x.id).sort(),
      );
      const responses = [];
      for (const d of mainCase.detections) {
        const reply = await call("alerts.detail", {
          id: d.id,
          permissionId: "alerts.alerts.read",
          allowedCameraIds: [config.registryId],
        });
        assert.equal(reply.id, d.id);
        assert.equal(reply.type, d.type);
        assert.equal(reply.severity, d.severity);
        assert.equal(reply.cameraId, d.cameraId);
        assert.equal(reply.siteId, d.siteId);
        assert.equal(reply.payload.aiRule.ruleId, d.ruleId);
        const incident = await models.incidents
          .findOne({ tenantId: result.tenantId, id: d.incidentId })
          .lean();
        assert(incident && incident.ruleId === d.ruleId);
        assert.equal(
          await models.workflows.countDocuments({
            tenantId: result.tenantId,
            aggregateId: d.id,
            eventType: "alerts.alert.created.v1",
          }),
          1,
        );
        responses.push(reply);
      }
      const inbox = await conn.db
        .collection("measurement_inbox")
        .findOne({ tenantId: result.tenantId, eventId: mainCase.eventId });
      assert.equal(inbox.publisherId, retained.issued.clientId);
      result.cases.push({
        name: mainCase.name,
        eventId: mainCase.eventId,
        count: persisted.length,
        detectionIds: persisted.map((x) => x.id),
        nativeDetails: responses,
        publisherId: inbox.publisherId,
      });
      check("same_main_" + mainCase.name + "_cold_native_readback", {
        eventId: mainCase.eventId,
        count: persisted.length,
      });
    }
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
    db = new (p(
      "device-identity",
      "persistence/device-identity-postgres.service",
    ).DeviceIdentityPostgresService)();
    await db.query("set default_transaction_read_only=on");
    const store = new (p(
      "device-identity",
      "persistence/device-identity.store",
    ).DeviceIdentityStore)(db);
    assert.deepEqual(
      (await store.listServiceClients(result.tenantId))[0].requestedPurposes,
      ["topology_sync", "calibration_readiness"],
    );
    assert.equal(
      await models.role.countDocuments({
        tenantId: result.tenantId,
        id: resumed.binding.roleId,
      }),
      0,
    );
    assert.equal(
      await models.binding.countDocuments({
        tenantId: result.tenantId,
        id: resumed.binding.bindingId,
      }),
      0,
    );
    result.protectedIdentity = await protectedIdentity(db);
    assert.deepEqual(result.protectedIdentity, resumed.protectedIdentityAfter);
    assert.equal(
      sha(
        fs.readFileSync(
          path.join(root, retained.stateDirectory, "issued-identity.dpapi"),
        ),
      ),
      resumed.worker.credentialHash,
    );
    check("cold_restored_authority_and_protected_identity_exact");
    const projected = await conn.db
      .collection("measurement_config_projections")
      .findOne({ tenantId: result.tenantId });
    assert.deepEqual(
      projected.projection,
      resumed.nativeConfigRevision.newOwner.projection,
    );
    assert.equal(
      projected.payloadHash,
      resumed.nativeConfigRevision.newOwner.payloadHash,
    );
    const hashBuilder = Object.create(
      p("topology", "services/drawing-revisions.service")
        .DrawingRevisionsService.prototype,
    );
    for (const rule of projected.projection.rules) {
      const { ruleHash, ...draft } = rule;
      assert.equal(
        hashBuilder.contentHash(
          draft,
          projected.projection.geometryRevisionIdByRuleId[rule.ruleId],
        ),
        ruleHash,
      );
    }
    result.nativeRevision = {
      projectionSeq: projected.projectionSeq,
      payloadHash: projected.payloadHash,
      rules: projected.projection.rules,
    };
    check("same_new_native_config_revision_hashes_cold_exact");
    result.mongoAfterSHA = sha(raw(await snapshot(conn)));
    assert.equal(result.mongoAfterSHA, result.mongoBeforeSHA);
    check("cold_whole_persisted_business_and_native_audit_graph_unchanged");
    result.completed = true;
  } catch (e) {
    result.error = { name: e.name, code: e.code, message: e.message };
    process.exitCode = 1;
  } finally {
    for (const close of cleanup.reverse())
      try {
        await close();
      } catch (e) {
        (result.cleanupErrors ??= []).push({
          name: e.name,
          message: e.message,
        });
        result.completed = false;
        process.exitCode = 1;
      }
    await conn?.close();
    await db?.onModuleDestroy();
    result.resourcesClosed = true;
    result.helperSHA = sha(fs.readFileSync(__filename));
    fs.writeFileSync(
      path.join(
        __dirname,
        "MR01-native-revision-independent-cold-readback-20261006.json",
      ),
      JSON.stringify(result, null, 2) + String.fromCharCode(10),
    );
    console.log(
      JSON.stringify({
        completed: result.completed,
        checks: result.checks.length,
        cases: result.cases.map((x) => ({ name: x.name, count: x.count })),
        resourcesClosed: true,
        error: result.error,
        cleanupErrors: result.cleanupErrors,
      }),
    );
  }
})();
