const tenantId = String(
  process.env.TENANT_ID ||
    process.env.KEYCLOAK_REALM ||
    process.env.NEXT_PUBLIC_DEFAULT_TENANT ||
    '',
).trim();

if (!tenantId) {
  throw new Error('TENANT_ID, KEYCLOAK_REALM, or NEXT_PUBLIC_DEFAULT_TENANT is required');
}

const defaultRulePacks = [
  'controlled_area_entry_outside_window',
  'controlled_area_entry_during_allowed_window',
  'restricted_area_presence',
  'dwell_beyond_threshold',
  'occupancy_above_limit',
  'occupancy_after_context_end',
  'active_context_restricted_presence',
  'selected_camera_identity_required',
  'petrol_pump_cash_office',
  'studio_room_booking',
  'restricted_area_dwell',
  'studio_active_shoot',
  'staff_coverage_uniform',
];

function listFromEnv(name, fallback = []) {
  const raw = String(process.env[name] || '').trim();
  if (!raw) return fallback;
  return raw
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
}

function boolFromEnv(name, fallback) {
  const raw = String(process.env[name] || '')
    .trim()
    .toLowerCase();
  if (!raw) return fallback;
  return ['1', 'true', 'yes', 'on'].includes(raw);
}

const now = new Date();
const enabledSiteIds = listFromEnv('OPERATIONS_LEDGER_ENABLED_SITE_IDS', []);
const rulePacks = listFromEnv('OPERATIONS_LEDGER_RULE_PACKS', defaultRulePacks);

const result = db.operations_ledger_settings.updateOne(
  { tenantId },
  {
    $setOnInsert: {
      tenantId,
      createdAt: now,
    },
    $set: {
      enabled: boolFromEnv('OPERATIONS_LEDGER_ENABLED', true),
      enabledSiteIds,
      rulePacks,
      identityEnabled: boolFromEnv('OPERATIONS_LEDGER_IDENTITY_ENABLED', false),
      reportsEnabled: boolFromEnv('OPERATIONS_LEDGER_REPORTS_ENABLED', true),
      updatedAt: now,
      updatedBy: String(process.env.OPERATIONS_LEDGER_UPDATED_BY || 'vm-bootstrap').trim(),
    },
  },
  { upsert: true },
);

print(
  JSON.stringify({
    ok: result.acknowledged,
    tenantId,
    matchedCount: result.matchedCount,
    modifiedCount: result.modifiedCount,
    upsertedId: result.upsertedId,
    enabledSiteIds,
    rulePacks,
  }),
);
