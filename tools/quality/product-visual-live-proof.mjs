#!/usr/bin/env node
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { chromium, devices } from "@playwright/test";

const execFileAsync = promisify(execFile);
const DEFAULT_BASE_URL = "https://app.veyviz.com";
const DEFAULT_OUTPUT_ROOT = "artifacts/live-war-room";
const PROD_AUTH_BOOTSTRAP = resolve(
  "apps/web/tests/e2e/helpers/prod-auth-bootstrap.cjs",
);

const DEFAULT_SURFACES = [
  { id: "dashboard", path: "/en/dashboard" },
  { id: "alerts", path: "/en/alerts" },
  { id: "analytics", path: "/en/analytics" },
  { id: "lnpr", path: "/en/lnpr" },
  { id: "watchlist", path: "/en/watchlist" },
  { id: "forensics", path: "/en/forensics" },
  { id: "recordings", path: "/en/recordings" },
  { id: "operations-ledger", path: "/en/operations-ledger" },
  { id: "live", path: "/en/live" },
  { id: "inventory", path: "/en/inventory" },
  { id: "devices", path: "/en/devices" },
  { id: "access-control", path: "/en/iam" },
  { id: "settings", path: "/en/settings" },
  { id: "reports", path: "/en/reports" },
];

function env(name, fallback = undefined) {
  const value = process.env[name]?.trim();
  return value || fallback;
}

function timestampId() {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

function sanitizeFileSegment(value) {
  return String(value)
    .trim()
    .replace(/[^A-Za-z0-9_.-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120);
}

function sha256(value) {
  return createHash("sha256").update(String(value)).digest("hex");
}

function normalizeTenant(entry, index) {
  const tenantId = String(entry.tenantId ?? "").trim();
  const label = String(entry.label ?? tenantId).trim();
  const username = String(
    entry.username ?? env(entry.usernameEnv ?? "") ?? "",
  ).trim();
  const password = String(
    entry.password ?? env(entry.passwordEnv ?? "") ?? "",
  ).trim();
  if (!tenantId || !username || !password) {
    throw new Error(
      `tenant matrix entry ${index} must resolve tenantId, username, and password`,
    );
  }
  return {
    tenantId,
    label: label || tenantId,
    username,
    password,
  };
}

function publicTenant(entry) {
  return {
    tenantId: entry.tenantId,
    label: entry.label,
    username: entry.username,
  };
}

export function buildVisualProofPlan({
  baseURL = DEFAULT_BASE_URL,
  outputDir = join(DEFAULT_OUTPUT_ROOT, timestampId()),
  tenants,
  surfaces = DEFAULT_SURFACES,
} = {}) {
  if (!Array.isArray(tenants) || tenants.length < 1) {
    throw new Error("at least one tenant is required for product visual proof");
  }
  const normalizedTenants = tenants.map(normalizeTenant);
  const plan = {
    suite: "product-visual-live-proof",
    baseURL: baseURL.replace(/\/$/, ""),
    outputDir,
    tenants: normalizedTenants.map(publicTenant),
    surfaces: surfaces.map((surface) => ({
      id: surface.id,
      path: surface.path,
    })),
  };
  Object.defineProperty(plan, "privateTenants", {
    value: normalizedTenants,
    enumerable: false,
    configurable: false,
    writable: false,
  });
  return plan;
}

export function redactArtifact(value) {
  if (Array.isArray(value)) {
    return value.map(redactArtifact);
  }
  if (!value || typeof value !== "object") {
    return value;
  }
  const output = {};
  for (const [key, nested] of Object.entries(value)) {
    if (
      /password|secret|token|cookie|signedUrl|uploadUrl|privateKey/i.test(key)
    ) {
      output[key] = "<redacted>";
    } else {
      output[key] = redactArtifact(nested);
    }
  }
  return output;
}

function collectPageProblems(page) {
  const problems = [];
  page.on("pageerror", (error) => {
    problems.push(`pageerror:${error.message}`);
  });
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const text = message.text();
    if (
      /Failed to load resource: the server responded with a status of (?:400|403|404)/i.test(
        text,
      )
    ) {
      return;
    }
    if (
      /Blocked script execution in 'about:srcdoc'.*sandboxed.*allow-scripts/i.test(
        text,
      )
    ) {
      return;
    }
    problems.push(`console:${text.slice(0, 240)}`);
  });
  page.on("response", (response) => {
    const status = response.status();
    if (status >= 500) {
      problems.push(`response:${status}:${response.url()}`);
    }
  });
  return problems;
}

export async function bootstrapCookies({ tenantId, username, password }, baseURL) {
  const { stdout } = await execFileAsync("node", [PROD_AUTH_BOOTSTRAP], {
    cwd: resolve("apps/web"),
    timeout: 240000,
    maxBuffer: 8 * 1024 * 1024,
    env: {
      ...process.env,
      E2E_WEB_BASE_URL: baseURL,
      E2E_IGNORE_HTTPS_ERRORS: env("E2E_IGNORE_HTTPS_ERRORS", "1"),
      E2E_DEFAULT_TENANT: tenantId,
      E2E_PROD_ADMIN_USERNAME: "",
      E2E_PROD_ADMIN_PASSWORD: "",
      E2E_PROD_USERNAME: username,
      E2E_PROD_PASSWORD: password,
    },
  });
  return JSON.parse(stdout);
}

export async function requestJson(context, baseURL, path) {
  const response = await context.request.fetch(
    new URL(path, baseURL).toString(),
    {
      headers: { accept: "application/json" },
    },
  );
  const text = await response.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return {
    status: response.status(),
    textDigest: sha256(text),
    json,
  };
}

export async function ensureLegalAccepted(context, baseURL) {
  const current = await requestJson(context, baseURL, "/web-api/legal/me");
  if (current.status !== 200) {
    throw new Error(`legal status failed status=${current.status}`);
  }
  if (current.json?.productAccessAllowed === true) {
    return { status: current.status, acceptedBeforeProof: true };
  }
  const accepted = await context.request.fetch(
    new URL("/web-api/legal/accept", baseURL).toString(),
    {
      method: "POST",
    },
  );
  if (accepted.status() >= 300) {
    throw new Error(`legal accept failed status=${accepted.status()}`);
  }
  return { status: accepted.status(), acceptedBeforeProof: false };
}

function routeOk({ status, bodyText, problems }) {
  if (typeof status === "number" && status >= 400) return false;
  if (!bodyText.trim()) return false;
  if (
    /Application error|Unhandled Runtime Error|Internal Server Error|Something went wrong/i.test(
      bodyText,
    )
  ) {
    return false;
  }
  return problems.length === 0;
}

async function proveSurface(page, surface, tenant, allTenants, outputDir) {
  const problems = collectPageProblems(page);
  const response = await page.goto(surface.path, {
    waitUntil: "domcontentloaded",
    timeout: 90000,
  });
  await page
    .waitForLoadState("networkidle", { timeout: 15000 })
    .catch(() => undefined);
  await page.waitForTimeout(500);
  const bodyText = await page
    .locator("body")
    .innerText()
    .catch(() => "");
  const screenshotPath = join(
    outputDir,
    sanitizeFileSegment(tenant.tenantId),
    `${sanitizeFileSegment(surface.id)}.png`,
  );
  mkdirSync(resolve(screenshotPath, ".."), { recursive: true });
  await page.screenshot({ path: screenshotPath, fullPage: true });

  const otherTenantMarkers = allTenants
    .filter((entry) => entry.tenantId !== tenant.tenantId)
    .map((entry) => entry.tenantId)
    .filter((marker) => bodyText.includes(marker));

  const status = response?.status() ?? null;
  return {
    id: surface.id,
    path: surface.path,
    finalUrl: page.url(),
    status,
    ok:
      routeOk({ status, bodyText, problems }) &&
      otherTenantMarkers.length === 0,
    screenshotPath,
    bodyTextDigest: sha256(bodyText),
    bodyTextLength: bodyText.length,
    otherTenantMarkers,
    problems,
  };
}

async function proveTenant(browser, plan, tenant) {
  const context = await browser.newContext({
    ...devices["Desktop Chrome"],
    baseURL: plan.baseURL,
    ignoreHTTPSErrors: env("E2E_IGNORE_HTTPS_ERRORS", "1") === "1",
    viewport: { width: 1440, height: 1000 },
  });
  try {
    await context.addCookies(await bootstrapCookies(tenant, plan.baseURL));
    const legal = await ensureLegalAccepted(context, plan.baseURL);
    const page = await context.newPage();
    await page.addInitScript(() => {
      window.localStorage.setItem("theme", "dark");
    });
    const surfaces = [];
    for (const surface of plan.surfaces) {
      surfaces.push(
        await proveSurface(
          page,
          surface,
          tenant,
          plan.privateTenants,
          plan.outputDir,
        ),
      );
    }
    return {
      tenantId: tenant.tenantId,
      label: tenant.label,
      username: tenant.username,
      legal,
      ok: surfaces.every((surface) => surface.ok),
      surfaces,
    };
  } finally {
    await context.close();
  }
}

export async function runVisualProof(plan) {
  const browser = await chromium.launch({ headless: true });
  try {
    const tenantResults = [];
    for (const tenant of plan.privateTenants) {
      tenantResults.push(await proveTenant(browser, plan, tenant));
    }
    const artifact = redactArtifact({
      suite: plan.suite,
      ok: tenantResults.every((tenant) => tenant.ok),
      generatedAt: new Date().toISOString(),
      baseURL: plan.baseURL,
      outputDir: plan.outputDir,
      tenants: tenantResults,
    });
    mkdirSync(plan.outputDir, { recursive: true });
    const manifestPath = join(plan.outputDir, "product-visual-live-proof.json");
    writeFileSync(
      manifestPath,
      `${JSON.stringify(artifact, null, 2)}\n`,
      "utf8",
    );
    if (!artifact.ok) {
      throw new Error(`product visual proof failed; manifest=${manifestPath}`);
    }
    return { artifact, manifestPath };
  } finally {
    await browser.close();
  }
}

function parseArgs(argv) {
  const options = {
    dryRun: false,
    matrixFile: env("VEYVIZ_VISUAL_PROOF_TENANTS_FILE"),
    matrixJson: env("VEYVIZ_VISUAL_PROOF_TENANTS_JSON"),
    baseURL: env("E2E_WEB_BASE_URL", DEFAULT_BASE_URL),
    outputDir: env("VEYVIZ_VISUAL_PROOF_OUTPUT_DIR"),
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--dry-run") options.dryRun = true;
    else if (arg === "--matrix-file") options.matrixFile = argv[++index];
    else if (arg === "--matrix-json") options.matrixJson = argv[++index];
    else if (arg === "--base-url") options.baseURL = argv[++index];
    else if (arg === "--out-dir") options.outputDir = argv[++index];
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return options;
}

function loadTenantMatrix(options) {
  const text =
    options.matrixJson ?? readFileSync(resolve(options.matrixFile), "utf8");
  const matrix = JSON.parse(text);
  if (!Array.isArray(matrix)) {
    throw new Error("visual proof tenant matrix must be a JSON array");
  }
  return matrix;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (!options.matrixJson && !options.matrixFile) {
    throw new Error(
      "Set VEYVIZ_VISUAL_PROOF_TENANTS_JSON or pass --matrix-file",
    );
  }
  const outputDir =
    options.outputDir ?? join(DEFAULT_OUTPUT_ROOT, timestampId());
  const plan = buildVisualProofPlan({
    baseURL: options.baseURL,
    outputDir,
    tenants: loadTenantMatrix(options),
  });
  const publicPlan = redactArtifact({ ...plan, privateTenants: undefined });
  if (options.dryRun) {
    console.log(JSON.stringify(publicPlan, null, 2));
    return;
  }
  const { manifestPath, artifact } = await runVisualProof(plan);
  console.log(
    JSON.stringify({
      ok: artifact.ok,
      suite: artifact.suite,
      tenants: artifact.tenants.map((tenant) => tenant.tenantId),
      manifestPath,
      outputDir,
    }),
  );
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  main().catch((error) => {
    console.error(error?.message ?? String(error));
    process.exit(1);
  });
}
