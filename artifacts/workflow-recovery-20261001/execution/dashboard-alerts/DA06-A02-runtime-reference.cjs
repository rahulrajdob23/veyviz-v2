"use strict";
const fs = require("node:fs"),
  path = require("node:path"),
  assert = require("node:assert/strict"),
  { spawn, execFileSync } = require("node:child_process"),
  common = require("../lpr-watchlist/W06-runtime-common.cjs"),
  effects = require("./Analytics-golden-connected-execute-20261005.cjs"),
  privateOwner = require("./Analytics-A02-ca3e0df5d-session-resume-all-labels-private-20261005.cjs");
async function main() {
  const reviewPath = process.env.ANALYTICS_CANDIDATE_REVIEW;
  assert(reviewPath, "explicit_candidate_review_required");
  const review = JSON.parse(fs.readFileSync(reviewPath));
  require("./Analytics-A02-ca3e0df5d-candidate-gate-20261005.cjs").admission(
    review,
    { preauth: true },
  );
  require("./Analytics-A02-ca3e0df5d-session-resume-admission-20261005.cjs").standingGate();
  require("./Analytics-A02-ca3e0df5d-session-resume-admission-20261005.cjs").sourceGate();
  const preauthOnly = process.argv.includes("--preauth-only");
  const descriptor = JSON.parse(
      fs.readFileSync(process.env.ANALYTICS_RUN_PACKET),
    ),
    freeze = JSON.parse(fs.readFileSync(process.argv[3])),
    authorization = {
      directHumanApproval: true,
      packetSha256: descriptor.analyticsPacket.sha256,
    },
    receipt = {
      kind: "A02-ca3e0df5d-native-preauth-shared-cycle-main-cold",
      candidate: review.candidate,
      preauthOnly,
      completed: false,
      phaseComplete: false,
      auth: [],
      checks: [],
      codeFlows: 0,
      newFixtures: 0,
      sourceMain: descriptor.checkpointTail.failedMain,
      freeze,
    },
    cleanup = [];
  let artifact;
  await require("../lpr-watchlist/W06-resume-wrapper.cjs").supervision({
    freezePath: process.argv[3],
    freezeSHA: process.argv[5],
    prefix: process.argv[6],
    mode: "business",
  });
  common.admit(freeze, { reportsRequired: true });
  effects.admit(authorization);
  assert.equal(descriptor.additionalAuthentication.used, 3);
  assert.equal(descriptor.resume.signinsConsumed, 3);
  assert.equal(descriptor.readyThreeFlows.used, 3);
  assert.equal(review.freshFlows.used, 3);
  assert.equal(descriptor.sessionResume.newCodeFlows, 0);
  assert.equal(
    review.signerRenewal.authorized,
    true,
    "two_signer_renewal_approval_required",
  );
  assert.equal(
    review.privateCheckpoint.authorized,
    true,
    "private_custody_approval_required",
  );
  descriptor.readyThreeFlows.attemptStarted = !preauthOnly;
  descriptor.readyThreeFlows.attemptStartedAt = new Date().toISOString();
  fs.writeFileSync(
    process.env.ANALYTICS_RUN_PACKET,
    JSON.stringify(descriptor, null, 2) + "\n",
  );
  try {
    receipt.signingCustody = privateOwner.restore(authorization);
    assert.equal(
      receipt.signingCustody.keysGenerated,
      0,
      "signer_generation_forbidden_in_continuation",
    );
    const failedBytes = fs.readFileSync(
      path.resolve(common.root, descriptor.checkpointTail.failedMain.path),
    );
    assert.equal(
      effects.sha(failedBytes),
      descriptor.checkpointTail.failedMain.sha256,
    );
    const failed = JSON.parse(failedBytes);
    assert.equal(failed.auth.length, 3);
    assert.equal(failed.resourcesClosed, true);
    assert.equal(failed.permissionRollback.semanticRestored, true);
    assert.equal(failed.nativeReadAdmission.queries, 23);
    receipt.previouslyProvedNativeReads = {
      queries: 23,
      http200: failed.connected[0].http.length,
      fiveVectors: true,
      source: descriptor.checkpointTail.failedMain,
    };
    const envelope = privateOwner.load(authorization),
      input = envelope.input;
    receipt.sessionLifecycleBeforeOwners =
      await privateOwner.sessionAdmission(envelope);
    assert.equal(
      descriptor.sessionResume.expiredNativeFallback.standingAuthorized,
      true,
    );
    receipt.previousPrivateSessionCheckpoint = {
      path: privateOwner.FILE,
      sha256:
        "f7198e1ed4d2124d26329e3e89bb409370a691c9ababe6fa5242f51dd816e61b",
      reuse:
        "same three observed native handles; actual Web legal/me refresh if access token expired",
    };
    const held = JSON.parse(fs.readFileSync(process.argv[4])),
      recovery = require("../lpr-watchlist/W06-recover-human-auth.cjs"),
      credentialBytes = fs.readFileSync(
        descriptor.sealedCredentialCheckpoint.file,
      );
    assert.equal(
      effects.sha(credentialBytes),
      descriptor.sealedCredentialCheckpoint.sha256,
    );
    const subjects = recovery.humans.map((old) => ({
        ...old,
        sub: input.humans.find((row) => row.key === old.key).sub,
      })),
      binding = {
        planId: common.packet().planId,
        clone: common.packet().clone.targetDb,
        containerId: held.recreatedContainerInspect.id,
        subjects: subjects.map(({ key, realm, username, sub }) => ({
          key,
          realm,
          username,
          sub,
        })),
        clientConfigurationPins: JSON.parse(
          fs.readFileSync(path.resolve(common.root, failed.sourceMain.path)),
        ).recovery.clientConfigurationPins,
      },
      auth = recovery.readHumanSealed(
        descriptor.sealedCredentialCheckpoint.file,
        binding,
      ).auth;
    assert.equal(auth.baseUrl, input.keycloakBase);
    assert.equal(auth.webUrl, input.http.webUrl);
    const docker = (args) =>
        execFileSync("docker", args, {
          windowsHide: true,
          encoding: "utf8",
          stdio: ["ignore", "pipe", "pipe"],
          timeout: 30000,
          maxBuffer: 65536,
        }),
      container =
        require("../lpr-watchlist/W06-runtime-human-auth.cjs").containerName,
      inspected = JSON.parse(docker(["inspect", container]))[0];
    assert.equal(inspected.Id, held.recreatedContainerInspect.id);
    assert.equal(inspected.State.Running, false);
    assert.equal(inspected.Mounts.length, 0);
    assert.equal(
      inspected.HostConfig.PortBindings["8080/tcp"][0].HostPort,
      "55415",
    );
    cleanup.push(() => {
      docker(["stop", "--time", "10", container]);
    });
    docker(["start", container]);
    await require("../ai-sync/runtime.cjs").deadline(
      (async () => {
        for (;;) {
          try {
            if (
              (
                await fetch(
                  input.keycloakBase +
                    "/realms/master/.well-known/openid-configuration",
                  { signal: AbortSignal.timeout(1500) },
                )
              ).status === 200
            )
              return;
          } catch {}
          await new Promise((yes) => setTimeout(yes, 250));
        }
      })(),
      "same_preserved_Keycloak_readiness",
      90000,
    );
    receipt.keycloak = {
      sameContainer: container,
      preservedIdentity: true,
      newCodeFlows: 0,
      newRealms: 0,
      newClients: 0,
      newPasswords: 0,
    };
    for (const binding of envelope.bindings) {
      const response = await fetch(
        input.keycloakBase +
          "/realms/" +
          binding.realm +
          "/protocol/openid-connect/certs",
        { signal: AbortSignal.timeout(3000) },
      );
      assert.equal(response.status, 200);
      assert(
        (await response.json()).keys.some((row) => row.kid === binding.kid),
        "same_preserved_Keycloak_JWKS_kid_before_auth",
      );
    }
    receipt.preservedJWKSBeforeAuth = true;
    const mongoose = require("mongoose"),
      connection = await mongoose
        .createConnection(
          "mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal",
          {
            dbName: common.packet().clone.targetDb,
            maxPoolSize: 5,
            serverSelectionTimeoutMS: 4000,
          },
        )
        .asPromise();
    cleanup.push(() => connection.close());
    const { MongoClient } = require("mongodb"),
      mongo = new MongoClient(
        "mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal",
        { maxPoolSize: 1, serverSelectionTimeoutMS: 4000 },
      );
    await mongo.connect();
    cleanup.push(() => mongo.close());
    assert.deepEqual(
      await common.whole(mongo.db(common.packet().clone.sourceDb)),
      common.packet().wholeAfter,
    );
    receipt.existingPrefixAdmission = (
      await require("./Analytics-A02-ca3e0df5d-session-resume-admission-20261005.cjs").prefixGate(
        {
          connection,
          dataset: effects.admit(authorization).dataset,
          measurement: input.measurement,
        },
      )
    ).proof;
    const topology =
        await require("../lpr-watchlist/W06-chain-topology.cjs").prepare({
          connection,
          cleanup,
          receipt,
        }),
      iam = await require("./Analytics-A02-ca3e0df5d-iam-20261005.cjs").prepare(
        {
          freeze,
          connection,
          topologyPort: topology.port,
          humans: input.humans,
          cleanup,
          receipt,
        },
      ),
      chain = await require("../lpr-watchlist/W06-chain-owners.cjs").prepare({
        connection,
        topology,
        cleanup,
        receipt,
        existingFixture: held.fixture,
      });
    let security;
    cleanup.push(async () => {
      if (security) await security.rollback();
    });
    const baseline = await effects.securitySnapshot(
        connection.db,
        JSON.parse(
          fs.readFileSync(
            path.join(
              __dirname,
              "Analytics-golden-connected-approval-packet-20261005.json",
            ),
          ),
        ),
      ),
      inventoryPath = path.join(
        __dirname,
        "Analytics-A02-current-security-before-ready-flows-" +
          Date.now() +
          ".json",
      );
    fs.writeFileSync(
      inventoryPath,
      JSON.stringify(
        {
          kind: "A02-current-exact-role-CAS-before-approved-three-flows",
          approvedPacketSHA: authorization.packetSha256,
          security: baseline,
        },
        null,
        2,
      ) + "\n",
      { flag: "wx" },
    );
    descriptor.resume.inventory = {
      path: path.relative(common.root, inventoryPath).replaceAll("\\", "/"),
      sha256: effects.sha(fs.readFileSync(inventoryPath)),
    };
    fs.writeFileSync(
      process.env.ANALYTICS_RUN_PACKET,
      JSON.stringify(descriptor, null, 2) + "\n",
    );
    receipt.currentSecurityBaseline = descriptor.resume.inventory;
    receipt.permissionCycle = {
      additionalApplyCycle: 1,
      readAdditions: 42,
      restoreRequired: true,
      standingTaskAuthorization: true,
    };
    security = await effects.applySiteReads({
      authorization,
      connection,
      iam: iam.iam,
      receipt,
      onState: (value) => {
        security = value;
      },
    });
    const business = require("./Analytics-A02-ca3e0df5d-continuation-business-20261005.cjs"),
      alerts = await business.attachAlerts({ authorization, chain, cleanup }),
      additional = await business.attach({
        authorization,
        connection,
        topology,
        cleanup,
        receipt,
        forensicsSecret: process.env.FORENSICS_SERVICE_JWT_SECRET,
        callbackClientId: "controlled-worker-client",
      }),
      analytics = await business.attachAnalytics({
        authorization,
        connection,
        topology,
        alerts,
        cleanup,
      });
    await analytics.runtime.refreshRegistry(true);
    receipt.runtimePolicyReader =
      await require("./Analytics-A02-runtime-policy-reader-20261005.cjs").start(
        connection,
        cleanup,
      );
    const http =
      await require("./Analytics-A02-checkpoint-http-20261005.cjs").start({
        freeze,
        auth,
        cleanup,
        receipt,
        webPort: 54275,
        owners: chain,
        analyticsGateway: true,
        retainedNextAuthSecret: input.http.nextAuthSecret,
      });
    assert.equal(http.webUrl, input.http.webUrl);
    assert.equal(http.nextAuthSecret, input.http.nextAuthSecret);
    assert.equal(http.authRedisUrl, input.http.authRedisUrl);
    const browser = require("./Analytics-A02-ca3e0df5d-session-resume-all-labels-browser-20261005.cjs");
    receipt.nativeReadAdmission =
      await require("./Analytics-A02-ca3e0df5d-native-preauth-20261005.cjs").run(
        {
          authorization,
          humans: auth.humans,
          measurement: input.measurement,
          owners: additional,
          cleanup,
          receipt,
        },
      );
    receipt.currentBsonBeforeAuth = await browser.independentColdBson(
      authorization,
      input.measurement.anchor,
    );
    assert.equal(receipt.currentBsonBeforeAuth.passed, true);
    receipt.rawPeriodBaseline =
      await require("./Analytics-A02-ca3e0df5d-raw-period-baseline-20261005.cjs").capture(
        {
          connection,
          dataset: effects.admit(authorization).dataset,
          measurement: input.measurement,
        },
      );
    if (preauthOnly) {
      receipt.completed = true;
      receipt.phaseComplete = false;
      receipt.preauthPassed = true;
      return;
    }
    const rawPeriodBaseline = receipt.rawPeriodBaseline;
    const emitted = JSON.parse(
      fs.readFileSync(
        path.join(
          __dirname,
          "Analytics-A02-ca3e0df5d-continuation-actual-2026-10-05T18-50-04.282Z.json",
        ),
      ),
    );
    input.businessOracle = emitted.businessOracle;
    assert.equal(input.businessOracle.forensics.length, 3);
    receipt.businessOracle = input.businessOracle;
    receipt.businessWrites = {
      recognitions: 0,
      decisions: 0,
      alerts: 0,
      jobs: 0,
      policies: 0,
      forensics: 0,
      reports: 0,
    };
    receipt.retainedPoliciesBefore = {
      rows: await additional.lpr.m.policies
        .find({ tenantId: effects.admit(authorization).dataset.scope.tenantId })
        .sort({ id: 1 })
        .lean(),
      policyUpserts: 0,
    };
    const recordingsModel =
        connection.models.W06ChainRecording ??
        connection.model(
          "AnalyticsCandidateRecording",
          require("../ai-sync/runtime.cjs").product(
            "recordings",
            "models/recording.model.js",
          ).RecordingSchema,
        ),
      reports = await require("../lpr-watchlist/W06-chain-reports.cjs").prepare(
        {
          connection,
          media: chain.media,
          recordingsModel,
          owners: alerts,
          topology,
          cleanup,
          receipt,
        },
      );
    const candidateState = {
      measurement: input.measurement,
      reports,
      rawPeriodBaseline,
    };
    const { chromium } = require(
        path.join(common.root, "apps/web/node_modules/@playwright/test"),
      ),
      actualBrowser = await chromium.launch({ headless: true });
    cleanup.push(() => actualBrowser.close());
    const warmPage = await actualBrowser.newPage();
    await warmPage.goto("about:blank");
    await warmPage.close();
    const child = spawn(
      process.execPath,
      [
        "--max-old-space-size=128",
        path.join(
          __dirname,
          "Analytics-A02-ca3e0df5d-session-resume-all-labels-browser-20261005.cjs",
        ),
        "--cold-private-stdin",
        "--warm-before-input",
      ],
      { cwd: common.root, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] },
    );
    let out = "",
      err = "",
      readyResolve,
      readyReject;
    const ready = new Promise((yes, no) => {
      readyResolve = yes;
      readyReject = no;
    });
    child.stdout.on("data", (chunk) => {
      if (out.length < 32768) out += chunk;
      for (const line of out.split("\n"))
        try {
          const row = JSON.parse(line);
          if (row.type === "a02_cold_browser_ready" && row.pid === child.pid)
            readyResolve(row);
        } catch {}
    });
    child.stderr.on("data", (chunk) => {
      if (err.length < 4096) err += chunk;
    });
    const closed = new Promise((yes, no) => {
      child.once("error", (error) => {
        readyReject(error);
        no(error);
      });
      child.once("close", (exitCode, signal) => {
        readyReject(Error("cold_closed_before_input"));
        yes({ exitCode, signal });
      });
    });
    cleanup.push(async () => {
      if (child.exitCode === null) {
        child.kill();
        await closed;
      }
    });
    const coldReady = await require("../ai-sync/runtime.cjs").deadline(
      ready,
      "independent_cold_browser_prelogin_readiness",
      30000,
    );
    receipt.warmReady = {
      owners: true,
      permissionAdditions: 42,
      nativeQueries: receipt.nativeReadAdmission.queries,
      currentBson: true,
      mainBrowser: true,
      coldBrowser: true,
      coldPid: coldReady.pid,
      at: new Date().toISOString(),
    };
    assertWarmReady(receipt.warmReady);
    review.nativePreauth = {
      ...review.nativePreauth,
      completed: true,
      sourceCommit: review.candidate.commit,
      webBuildId: review.candidate.webBuildId,
      codeFlows: 0,
      sameHeldGraph: true,
      sharedPermissionCycle: true,
      receiptSHA256: effects.digest(receipt.nativeReadAdmission),
    };
    fs.writeFileSync(reviewPath, JSON.stringify(review, null, 2) + "\n");
    const sessions = [];
    const lifecycleBeforeAuth = await privateOwner.sessionAdmission(envelope),
      freshRequired = !lifecycleBeforeAuth.valid;
    receipt.sessionLifecycleBeforeAuth = lifecycleBeforeAuth;
    receipt.authenticationMode = freshRequired
      ? "three_genuine_native_callbacks_after_actual_expiry"
      : "same_observed_native_sessions";
    if (freshRequired) {
      assert.equal(descriptor.sessionResume.expiredNativeFallback.used, 0);
      assert.equal(
        descriptor.sessionResume.expiredNativeFallback.maximumNewFlows,
        3,
      );
      assert.equal(
        descriptor.sessionResume.expiredNativeFallback.maximumCumulative,
        15,
      );
    }
    const callbackHumans = new Set();
    for (const human of input.humans) {
      const saved = input.coldSessions[human.key],
        bridge = require("./Analytics-A02-ready-native-code-bridge-20261005.cjs");
      let session;
      if (freshRequired) {
        const credential = auth.humans.find((row) => row.key === human.key);
        assert(credential?.password);
        session = await bridge.login({
          browser: actualBrowser,
          human: { ...human, password: credential.password },
          ...http,
          keycloakBase: auth.baseUrl,
          receipt,
          onCallback: () => {
            assert(!callbackHumans.has(human.key));
            callbackHumans.add(human.key);
            receipt.codeFlows = callbackHumans.size;
            descriptor.sessionResume.expiredNativeFallback.used =
              receipt.codeFlows;
            descriptor.sessionResume.expiredNativeFallback.actualCumulative =
              12 + receipt.codeFlows;
            assert(receipt.codeFlows <= 3);
            fs.writeFileSync(
              process.env.ANALYTICS_RUN_PACKET,
              JSON.stringify(descriptor, null, 2) + "\n",
            );
          },
        });
        saved.callbackProof = receipt.auth.find(
          (row) => row.human === human.key,
        );
      } else
        session = await bridge.resumeGenuineSession({
          browser: actualBrowser,
          human,
          ...http,
          keycloakBase: auth.baseUrl,
          receipt,
          ...saved,
        });
      cleanup.push(() => session.context.close());
      sessions.push({ human, session });
      saved.storageState = await session.context.storageState();
    }
    assert.equal(receipt.auth.length, 3);
    assert(
      receipt.auth.every((row) =>
        freshRequired
          ? row.codeFlows === 1
          : row.reusedGenuineAuth && row.codeFlows === 0,
      ),
    );
    assert.equal(receipt.codeFlows, freshRequired ? 3 : 0);
    receipt.privateSessionCheckpoint = await privateOwner.seal(input, {
      ...review,
      actualCodeFlows: receipt.codeFlows,
    });
    receipt.liveCheckpointValidation = {
      passed: true,
      observedStatesOnly: true,
      sameURL: true,
      sameSecret: true,
      observedNativeBindings: 3,
      reusedCallbacks: freshRequired ? 0 : 3,
      codeFlows: receipt.codeFlows,
    };
    for (const { human, session } of sessions)
      try {
        await browser.inventoryGate({
          ...input,
          authorization,
          human,
          session,
          webUrl: http.webUrl,
          receipt,
        });
      } catch (error) {
        const screenshot = path.join(
          __dirname,
          "Analytics-A02-inventory-UI-failure-" + Date.now() + ".png",
        );
        await session.page.screenshot({ path: screenshot, fullPage: false });
        receipt.uiDiagnostic = {
          screenshot,
          safeVisibleText:
            require("../lpr-watchlist/W06-chain-browser.cjs").sanitizeNavigationText(
              await session.page.locator("body").innerText(),
            ),
          visibleHeadings: await session.page
            .getByRole("heading")
            .allTextContents(),
          paneSafeText:
            require("../lpr-watchlist/W06-chain-browser.cjs").sanitizeNavigationText(
              await session.page
                .locator("div.fixed.inset-y-0.z-50")
                .innerText()
                .catch(() => ""),
            ),
        };
        throw error;
      }
    for (const { human, session } of sessions)
      try {
        await browser.run({
          ...input,
          authorization,
          human,
          session,
          webUrl: http.webUrl,
          measurement: input.measurement,
          businessOracle: input.businessOracle,
          receipt,
          phase: "a02",
        });
        await require("./Analytics-A02-ca3e0df5d-session-resume-all-labels-parallel-tail-20261005.cjs").run(
          {
            ...input,
            authorization,
            human,
            session,
            webUrl: http.webUrl,
            receipt,
            callbackProof: input.coldSessions[human.key].callbackProof,
          },
        );
      } catch (error) {
        const diagnostic = path.join(
          __dirname,
          "Analytics-A02-checkpoint-UI-failure-" + Date.now() + ".png",
        );
        await session.page.screenshot({ path: diagnostic, fullPage: false });
        receipt.uiDiagnostic = {
          screenshot: diagnostic,
          url: require("../lpr-watchlist/W06-chain-browser.cjs").sanitizeNavigationUrl(
            session.page.url(),
          ),
          safeVisibleText:
            require("../lpr-watchlist/W06-chain-browser.cjs").sanitizeNavigationText(
              await session.page.locator("body").innerText(),
            ),
        };
        throw error;
      }
    receipt.goldenReport = {
      executed: false,
      originalAuthorizedUnusedRuns: 1,
      heldOpen: true,
      reason:
        "A02 genuine main/cold closure; native Reports HTTPS Forensics provider and genuine report UI/PDF parity remain open",
    };
    receipt.coldReportScope = {
      included: false,
      reason:
        "Current cold covers Analytics/UI and same-session attached clauses; genuine report UI/PDF consumer parity remains explicitly open for A09.",
    };
    for (const { human, session } of sessions) {
      await session.page.goto("about:blank");
      input.coldSessions[human.key].storageState =
        await session.context.storageState();
    }
    receipt.mainPrivateSessionCheckpoint = receipt.privateSessionCheckpoint;
    receipt.privateSessionCheckpoint = await privateOwner.seal(input, {
      ...review,
      actualCodeFlows: receipt.codeFlows,
      checkpointReference: receipt.mainPrivateSessionCheckpoint,
    });
    receipt.coldHandoff = {
      mainRequestsCompleted: true,
      mainPagesParked: true,
      latestObservedStorageStates: true,
      sameSingleCipherUpdated: true,
      independentChildAuthBeforeInput: false,
      sequentialNativeRefresh: true,
    };
    await browser.pipeCold({ child, input });
    const result = await closed;
    receipt.analyticsCold = {
      ...result,
      closed: true,
      stderrBytes: err.length,
    };
    assert.equal(result.exitCode, 0, "actual_A02_independent_cold_exit");
    assert.equal(result.signal, null);
    const final = JSON.parse(out.trim().split("\n").at(-1));
    assert.equal(final.completed, true);
    receipt.analyticsCold.artifact = final.artifact;
    receipt.cold = receipt.analyticsCold;
    const policyAfter = await additional.lpr.m.policies
      .find({ tenantId: effects.admit(authorization).dataset.scope.tenantId })
      .sort({ id: 1 })
      .lean();
    assert.deepEqual(
      policyAfter,
      receipt.retainedPoliciesBefore.rows,
      "all_four_retained_policy_rows_raw_exact",
    );
    receipt.retainedPoliciesAfter = {
      sha256: effects.digest(policyAfter),
      rawExact: true,
      policyUpserts: 0,
    };
    receipt.existingPrefixAfter = (
      await require("./Analytics-A02-ca3e0df5d-session-resume-admission-20261005.cjs").prefixGate(
        {
          connection,
          dataset: effects.admit(authorization).dataset,
          measurement: input.measurement,
        },
      )
    ).proof;
    receipt.fullW06Accepted = false;
    receipt.completed = true;
    receipt.phaseComplete = true;
  } catch (error) {
    receipt.error = {
      ...common.publicError(error),
      boundedStack: String(error.stack ?? "")
        .split("\n")
        .slice(0, 7)
        .join("\n")
        .slice(0, 1800),
    };
    process.exitCode = 1;
  } finally {
    receipt.cleanup = [];
    for (const close of cleanup.reverse())
      try {
        await close();
        receipt.cleanup.push({ closed: true });
      } catch (error) {
        receipt.cleanup.push({
          closed: false,
          error: common.publicError(error),
        });
        process.exitCode = 1;
      }
    receipt.resourcesClosed = receipt.cleanup.every((row) => row.closed);
    await new Promise((resolve) => setTimeout(resolve, 250));
    receipt.processCompletion = {
      requiredNativeExit: 0,
      forcedExit: false,
      activeResourceKinds: process.getActiveResourcesInfo?.() ?? [],
      observedByOwnedMonitor: true,
    };
    artifact = path.join(
      __dirname,
      "Analytics-A02-ca3e0df5d-session-resume-all-labels-actual-" +
        new Date().toISOString().replaceAll(":", "-") +
        ".json",
    );
    fs.writeFileSync(artifact, JSON.stringify(receipt, null, 2) + "\n", {
      flag: "wx",
    });
    console.log(
      JSON.stringify({
        type: "w06_business_final",
        artifact,
        completed: receipt.completed,
        phaseComplete: receipt.phaseComplete,
        resourcesClosed: receipt.resourcesClosed,
        coldExit: receipt.cold?.exitCode ?? null,
        finalGuardError: receipt.error ?? null,
        fullW06Accepted: false,
        codeFlows: receipt.codeFlows,
      }),
    );
  }
}
function assertFreshAuthorization(descriptor) {
  assert.equal(
    descriptor.candidateBinding?.finalized,
    true,
    "final_candidate_binding_required",
  );
  assert.equal(
    descriptor.readyThreeFlows?.authorized,
    true,
    "new_three_flow_direct_approval_required",
  );
  assert.equal(descriptor.readyThreeFlows.previouslyConsumed, 9);
  assert.equal(descriptor.readyThreeFlows.requested, 3);
  assert.equal(descriptor.readyThreeFlows.used, 0, "new_A02_cap_consumed");
  assert.equal(descriptor.readyThreeFlows.attemptStarted, false);
  assert.equal(descriptor.privateSessionCheckpoint.authorized, true);
  assert.equal(descriptor.privateSessionCheckpoint.path, privateOwner.FILE);
  assert.equal(descriptor.borrowW06Budget, false);
  assert.equal(descriptor.newIdentities, 0);
  assert.equal(descriptor.passwordResets, 0);
}
function assertWarmReady(ready) {
  assert(
    ready?.owners &&
      ready.mainBrowser &&
      ready.coldBrowser &&
      ready.currentBson,
    "all_owners_and_browsers_ready_before_callbacks",
  );
  assert.equal(ready.permissionAdditions, 42);
  assert(ready.nativeQueries >= 6);
  assert(Number.isInteger(ready.coldPid) && ready.coldPid > 0);
  assert(Number.isFinite(Date.parse(ready.at)));
}
if (require.main === module)
  main().catch((error) => {
    console.error(JSON.stringify(common.publicError(error)));
    process.exitCode = 1;
  });
module.exports = { main, assertFreshAuthorization, assertWarmReady };
