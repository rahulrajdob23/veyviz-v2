"use strict";
// Same real human auth, genuine Gateway guards and native chain controllers; no auth bootstrap.
const assert = require("node:assert/strict"),
  fs = require("node:fs"),
  path = require("node:path"),
  crypto = require("node:crypto"),
  { spawn } = require("node:child_process"),
  c = require("../lpr-watchlist/W06-runtime-common.cjs");
function isOwnedRedisKey(key) {
  const tenants = [
    ...new Set(c.scopeProposal().roles.map((role) => role.tenantId)),
  ];
  assert.equal(tenants.length, 2, "exact_approved_W06_tenants");
  assert(tenants.includes(c.packet().clone.ownedTenant));
  assert(
    tenants.every((id) => typeof id === "string" && /^[a-z0-9-]+$/i.test(id)),
    "valid_approved_tenant_prefixes",
  );
  return (
    typeof key === "string" &&
    (/^auth:session(?:-refresh)?:v1:[A-Za-z0-9_-]{43}$/.test(key) ||
      tenants.some((id) => key.startsWith("tenant:" + id + ":watchlist:")))
  );
}
function isOwnedAuthSession(session, humans, baseUrl) {
  try {
    if (session?.authMode !== "oidc" || typeof session.accessToken !== "string")
      return false;
    const claims = JSON.parse(
      Buffer.from(session.accessToken.split(".")[1], "base64url").toString(),
    );
    return humans.some(
      (human) =>
        session.tenant === human.realm &&
        claims.sub === human.sub &&
        claims.iss === baseUrl.replace(/\/$/, "") + "/realms/" + human.realm,
    );
  } catch {
    return false;
  }
}
async function start({
  freeze,
  auth,
  cleanup,
  receipt,
  webPort,
  owners,
  analyticsGateway = false,
  retainedNextAuthSecret,
}) {
  c.admit(freeze);
  require("reflect-metadata");
  const r = require("../ai-sync/runtime.cjs"),
    { Module } = require("@nestjs/common"),
    { NestFactory, Reflector } = require("@nestjs/core"),
    { I18nModule, I18nJsonLoader } = require("nestjs-i18n"),
    native = (file) => r.product("api-gateway", file + ".js");
  Object.assign(process.env, auth.webEnv);
  assert(
    process.env.WS_TICKET_SECRET || process.env.WS_TICKET_SECRET_FILE,
    "existing_WS_key_required_no_generation",
  );
  receipt.wsSignerPrerequisite = {
    generatedInMemory: false,
    ticketMinted: false,
    externalConfigChanged: false,
  };
  const { PermissionsResolverService } = native(
      "auth/permissions-resolver.service",
    ),
    { RevocationsResolverService } = native(
      "auth/revocations-resolver.service",
    ),
    { JwtAssertionVerifierService } = native(
      "security/jwt-assertion-verifier.service",
    ),
    { OidcGuard } = native("auth/oidc.guard"),
    { RolesGuard } = native("auth/roles.guard"),
    { PermissionsGuard } = native("auth/permissions.guard"),
    { IamController } = native("api/iam/iam.controller"),
    { IamService } = native("api/iam/iam.service"),
    { AppI18nService } = native("i18n/app-i18n.service"),
    { ProblemDetailsFilter } = native("common/problem.filter");
  const resolver = new PermissionsResolverService(),
    revocations = new RevocationsResolverService(),
    iam = new IamService();
  for (const owner of [resolver, revocations, iam])
    cleanup.push(async () => {
      for (const key of ["client", "iamClient", "policyAuditClient"])
        if (owner[key]?.close) await owner[key].close();
    });
  assert(owners?.media, "native_owned_storage_leaf_required");
  const controllers = [IamController],
    providers = [
      AppI18nService,
      { provide: IamService, useValue: iam },
      { provide: PermissionsResolverService, useValue: resolver },
    ];
  const storageClass = native("services/storage.service").StorageService,
    storage = owners.media.attach(new storageClass());
  providers.push({ provide: storageClass, useValue: storage });
  const serviceTypes = [];
  function add(controllerFile, controllerName, serviceFile, serviceName) {
    const service = native(serviceFile)[serviceName],
      controller = native(controllerFile)[controllerName];
    assert.equal(typeof service, "function");
    assert.equal(typeof controller, "function");
    controllers.push(controller);
    if (!serviceTypes.includes(service)) {
      providers.push(service);
      serviceTypes.push(service);
    }
  }
  add(
    "api/legal/legal.controller",
    "LegalController",
    "api/legal/legal.service",
    "LegalService",
  );
  add(
    "api/watchlist/watchlist.controller",
    "WatchlistController",
    "api/watchlist/watchlist.service",
    "WatchlistService",
  );
  add(
    "api/alerts/alerts.controller",
    "AlertsController",
    "api/alerts/alerts.service",
    "AlertsService",
  );
  add(
    "api/recordings/recordings.controller",
    "RecordingsController",
    "api/recordings/recordings.service",
    "RecordingsService",
  );
  add(
    "api/media/media.controller",
    "MediaController",
    "api/media/media.service",
    "MediaService",
  );
  add(
    "api/analytics/analytics.controller",
    "AnalyticsController",
    "api/analytics/analytics.service",
    "AnalyticsService",
  );
  add(
    "api/reports/reports.controller",
    "ReportsController",
    "services/reports.service",
    "ReportsService",
  );
  add(
    "api/sites/sites.controller",
    "SitesController",
    "api/sites/sites.service",
    "SitesService",
  );
  add(
    "api/cameras/cameras.controller",
    "CamerasController",
    "api/cameras/cameras.service",
    "CamerasService",
  );
  add(
    "api/agents/agents.controller",
    "AgentsController",
    "api/agents/agents.service",
    "AgentsService",
  );
  add(
    "api/zones/zones.controller",
    "ZonesController",
    "api/zones/zones.service",
    "ZonesService",
  );
  for (const [file, name] of [
    ["services/alert-types.service", "AlertTypesService"],
    ["services/report-settings.service", "ReportSettingsService"],
    ["api/lpr/lpr-authority-routing.service", "LprAuthorityRoutingService"],
    ["api/cameras/ai-hd-client-access.service", "AiHdClientAccessService"],
    ["api/service-clients/service-clients.service", "ServiceClientsService"],
  ]) {
    const type = native(file)[name];
    assert.equal(typeof type, "function");
    providers.push(type);
    serviceTypes.push(type);
  }
  assert.equal(typeof analyticsGateway, "boolean");
  if (analyticsGateway) {
    for (const owner of ["LPR", "FORENSICS"]) {
      assert.equal(process.env[owner + "_SERVICE_HOST"], "127.0.0.1");
      assert(
        Number.isInteger(Number(process.env[owner + "_SERVICE_PORT"])) &&
          Number(process.env[owner + "_SERVICE_PORT"]) > 0,
        "actual_native_" + owner + "_port_before_Gateway_construction",
      );
    }
    controllers.push(native("api/lpr/lpr.controller").LprController);
    add(
      "api/forensics/forensics.controller",
      "ForensicsController",
      "api/forensics/forensics.service",
      "ForensicsService",
    );
    providers.push(
      native("api/forensics/client-principal.guard")
        .ForensicsClientPrincipalGuard,
    );
  }
  class G {}
  Module({
    imports: [
      I18nModule.forRoot({
        fallbackLanguage: "en",
        loader: I18nJsonLoader,
        loaderOptions: {
          path: path.join(c.root, "services/api-gateway/src/i18n"),
          watch: false,
        },
        resolvers: [],
      }),
    ],
    controllers,
    providers,
  })(G);
  const gateway = await NestFactory.create(G, {
    logger: false,
    abortOnError: false,
  });
  const bodyParser = require("body-parser"),
    bodyLimit = process.env.API_BODY_LIMIT ?? "20mb";
  gateway.use(bodyParser.json({ limit: bodyLimit }));
  gateway.use(bodyParser.urlencoded({ limit: bodyLimit, extended: true }));
  const reflector = new Reflector();
  gateway.useGlobalGuards(
    new OidcGuard(revocations, resolver, new JwtAssertionVerifierService()),
    new RolesGuard(reflector),
    new PermissionsGuard(reflector, resolver),
  );
  gateway.useGlobalFilters(
    new ProblemDetailsFilter(gateway.get(AppI18nService)),
  );
  await gateway.listen(3443, "127.0.0.1");
  cleanup.push(async () => {
    const clients = new Set();
    for (const type of serviceTypes) {
      const value = gateway.get(type);
      if (typeof value.onModuleDestroy === "function") continue;
      for (const item of Object.values(value))
        if (
          item &&
          typeof item.close === "function" &&
          typeof item.send === "function"
        )
          clients.add(item);
    }
    for (const client of clients) await client.close();
    await gateway.close();
  });
  const authRedisUrl = "redis://127.0.0.1:51471/15",
    Redis = require("ioredis"),
    redis = new Redis(authRedisUrl, {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
    });
  try {
    await redis.connect();
    assert.equal(await redis.ping(), "PONG");
    receipt.redisLogicalDb15Before = await redis.dbsize();
    receipt.retainedSessionNamespace = true;
    const keys = await redis.keys("*");
    assert(
      keys.every(isOwnedRedisKey),
      "db15_only_owned_native_session_and_watchlist_keys",
    );
    for (const key of keys.filter((key) => key.startsWith("auth:"))) {
      const sessionKey = key.replace(
        "auth:session-refresh:v1:",
        "auth:session:v1:",
      );
      let session;
      try {
        session = JSON.parse(await redis.get(sessionKey));
      } catch {}
      assert(
        isOwnedAuthSession(session, auth.humans, auth.baseUrl),
        "native_session_exact_approved_human_metadata",
      );
    }
    receipt.redisLogicalDb15KeyCountBefore = keys.length;
    receipt.redisOtherDatabaseSizesBefore = {};
    for (let db = 0; db < 15; db++) {
      await redis.select(db);
      receipt.redisOtherDatabaseSizesBefore[db] = await redis.dbsize();
    }
    await redis.select(15);
  } finally {
    await redis.quit();
  }
  assert(
    typeof retainedNextAuthSecret === "string" &&
      retainedNextAuthSecret.length >= 32,
    "actual_checkpoint_NextAuth_secret_required",
  );
  const webUrl = `http://127.0.0.1:${webPort}/`,
    nextAuthSecret = retainedNextAuthSecret,
    env = {
      ...process.env,
      ...auth.webEnv,
      NODE_ENV: "production",
      NEXTAUTH_URL: webUrl,
      NEXTAUTH_SECRET: nextAuthSecret,
      AUTH_REDIS_URL: authRedisUrl,
      API_BASE_CORE: "http://api-gateway-core:3443",
      API_BASE_ALERTS: "http://api-gateway-alerts:3443",
      API_BASE_REPORTS: "http://api-gateway-core:3443",
      API_BASE_TOPOLOGY: "http://api-gateway-core:3443",
      APP_HOST: "127.0.0.1",
      NEXTAUTH_DEBUG: "false",
    };
  for (const key of [
    "E2E_AUTH_MODE",
    "AUTH_REDIS_URL_FILE",
    "REDIS_AUTH_URL_FILE",
    "NEXTAUTH_SECRET_FILE",
    "OIDC_CLIENT_SECRET_FILE",
    "KEYCLOAK_CLIENT_SECRET_WEB_FILE",
  ])
    delete env[key];
  assert.equal(env.E2E_AUTH_MODE, undefined);
  assert.equal(env.NEXTAUTH_URL, webUrl);
  const logFile = path.join(
      __dirname,
      "W06-setup-web-" + new Date().toISOString().replaceAll(":", "-") + ".log",
    ),
    knownSecrets = [
      auth.webSecret,
      nextAuthSecret,
      ...auth.humans.map((human) => human.password),
    ],
    log = fs.createWriteStream(logFile, { flags: "wx" });
  let pending = "";
  const scrub = (line) => {
    for (const secret of knownSecrets)
      line = line.split(secret).join("[redacted]");
    return line
      .replace(
        /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g,
        "[redacted-token]",
      )
      .replace(/([?&](?:code|session_state|state)=)[^&\s]+/g, "$1[redacted]");
  };
  const web = spawn(
    process.execPath,
    [
      "--max-old-space-size=384",
      "--require",
      path.join(
        c.root,
        "artifacts/workflow-recovery-20261001/execution/notifications-ui/local-upstreams.cjs",
      ),
      require.resolve("next/dist/bin/next", {
        paths: [path.join(c.root, "apps/web")],
      }),
      "start",
      "-p",
      String(webPort),
      "-H",
      "127.0.0.1",
    ],
    {
      cwd: path.join(c.root, "apps/web"),
      env,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  const consume = (bytes) => {
    pending += bytes;
    let newline;
    while ((newline = pending.indexOf("\n")) >= 0) {
      log.write(scrub(pending.slice(0, newline + 1)));
      pending = pending.slice(newline + 1);
    }
  };
  web.stdout.on("data", consume);
  web.stderr.on("data", consume);
  let spawnError;
  web.once("error", (error) => (spawnError = error));
  cleanup.push(async () => {
    if (web.exitCode === null) {
      web.kill();
      await new Promise((yes) => web.once("close", yes));
    }
    if (pending) log.write(scrub(pending));
    await new Promise((yes) => log.end(yes));
  });
  await r.deadline(
    (async () => {
      for (;;) {
        if (spawnError) throw spawnError;
        assert.equal(web.exitCode, null, "owned_web_alive");
        try {
          if (
            (
              await fetch(webUrl + "api/auth/session", {
                signal: AbortSignal.timeout(1500),
              })
            ).status === 200
          )
            return;
        } catch {}
        await new Promise((yes) => setTimeout(yes, 250));
      }
    })(),
    "real_Web_auth_startup",
    45000,
  );
  receipt.http = {
    gatewayPort: 3443,
    webPort,
    webBuildId: freeze.webBuildId,
    authRedisLogicalDatabase: 15,
    oidcGuard: "actual OidcGuard",
    revocations: "actual SessionRevocationsService through real IAM TCP",
    userMiddleware: false,
    sessionCookiesInjected: false,
    webLog: path.relative(c.root, logFile).replaceAll("\\", "/"),
    setupOnly: false,
    nativeChainControllers: true,
  };
  return { webUrl, authRedisUrl, nextAuthSecret, gateway };
}
module.exports = { start, isOwnedRedisKey, isOwnedAuthSession };
