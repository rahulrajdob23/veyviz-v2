#!/usr/bin/env node
/**
 * GUARD 2 of pack 13 § 10's three: a deploy gate. "Production values may never render sandbox
 * mode, and a test-series invoice prefix may never appear in a production render. Ships with a
 * mutation test proving the rule goes red — because the public-IP validator already shipped once
 * as a gate that could not fail."
 *
 * The rule is a PURE FUNCTION over parsed values, and the test drives it with fixtures in both
 * directions before it ever looks at the real profiles. That ordering is deliberate: today no
 * profile sets a billing environment at all, so a gate written only against the real files would
 * pass vacuously and would be indistinguishable from a gate that cannot fail. Its failing
 * direction is proven on a fixture, and its subject arrives when the billing service is wired
 * (see `l7-2.md`).
 *
 * WHAT IT DOES NOT CHECK, stated rather than implied: the test invoice SERIES. GST invoicing is
 * deferred by this lane, so there is no series to render and a rule about one would be a rule
 * about nothing. It lands with the invoicing work item.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import yaml from 'js-yaml';

/** The environment name in which an INR 0 settlement may qualify as paid. */
export const SANDBOX_ENVIRONMENT = 'staging';

/** The env key the billing service reads to select its payment adapter. */
export const PAYMENT_PROVIDER_MODE_KEY = 'PAYMENT_PROVIDER_MODE';

export const SANDBOX_MODE_VALUE = 'sandbox';

/**
 * Every place a chart can end up setting an env var, walked structurally rather than by a text
 * search over the file. Two shapes, because Helm values express environment two ways and a gate
 * that knew only one would be walked past by the other:
 *
 *   1. a mapping — `billing: { env: { PAYMENT_PROVIDER_MODE: sandbox } }`
 *   2. a Kubernetes env list — `env: [{ name: PAYMENT_PROVIDER_MODE, value: sandbox }]`
 *
 * The walk is over the WHOLE document, not a billing-shaped subtree, so moving or renaming the
 * billing values block does not silently switch the gate off.
 */
export function findSandboxModeSettings(node, trail = []) {
  const found = [];
  if (Array.isArray(node)) {
    node.forEach((item, index) => {
      if (
        item &&
        typeof item === 'object' &&
        item.name === PAYMENT_PROVIDER_MODE_KEY &&
        String(item.value).trim() === SANDBOX_MODE_VALUE
      ) {
        found.push([...trail, `[${index}]`].join('.'));
      }
      found.push(...findSandboxModeSettings(item, [...trail, `[${index}]`]));
    });
    return found;
  }
  if (node && typeof node === 'object') {
    for (const [key, value] of Object.entries(node)) {
      if (key === PAYMENT_PROVIDER_MODE_KEY && String(value).trim() === SANDBOX_MODE_VALUE) {
        found.push([...trail, key].join('.'));
      }
      found.push(...findSandboxModeSettings(value, [...trail, key]));
    }
  }
  return found;
}

/**
 * The rule. A profile whose `global.environment` is not the sandbox environment may not render
 * sandbox payment mode anywhere.
 *
 * A profile with NO `global.environment` at all is a violation the moment it renders sandbox
 * mode: an absent environment name is exactly the case the service's own boot guard refuses, and
 * a gate that let it through here would leave that refusal to be discovered by a crash-looping
 * pod on a live cell.
 */
export function findSandboxViolations(profiles) {
  const violations = [];
  for (const profile of profiles) {
    const environment = profile.values?.global?.environment;
    if (environment === SANDBOX_ENVIRONMENT) continue;
    for (const at of findSandboxModeSettings(profile.values)) {
      violations.push({
        file: profile.file,
        environment: environment ?? '(unset)',
        at,
      });
    }
  }
  return violations;
}

export function loadProfiles(helmDir, fileNames) {
  return fileNames.map((file) => ({
    file,
    values: yaml.load(readFileSync(path.join(helmDir, file), 'utf8')) ?? {},
  }));
}
