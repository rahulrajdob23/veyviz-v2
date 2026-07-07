import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const DEFAULTS = {
  alertTenantId: 'kgf-studio',
  reportTenantId: 'kgf-studio',
  alertEmailRecipients: ['soc@kgfaiservices.veyviz.com'],
  whatsappRecipients: ['+14155238886', 'not-a-phone-number'],
  reportRecipients: ['reports@kgfaiservices.veyviz.com'],
  smtpSecret: 'mock-smtp-secret-do-not-leak',
  twilioSecret: 'mock-twilio-secret-do-not-leak',
  acceptInvalidWhatsappRecipients: false,
};

function addCheck(checks, ok, name, detail) {
  checks.push({ ok, name, detail });
}

function normalizeEmail(value) {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) return undefined;
  return trimmed;
}

function normalizeWhatsappNumber(value) {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith('whatsapp:')) return trimmed;
  if (/^\+?[1-9]\d{6,14}$/.test(trimmed)) {
    return `whatsapp:${trimmed.startsWith('+') ? trimmed : `+${trimmed}`}`;
  }
  return undefined;
}

function unique(values) {
  return Array.from(new Set(values.filter(Boolean)));
}

function buildAlertEmailEnvelope(config) {
  const recipients = unique((config.alertEmailRecipients ?? []).map(normalizeEmail));
  return {
    tenantId: String(config.alertTenantId ?? '').trim(),
    provider: 'smtp',
    channel: 'email',
    from: 'product.services@veyviz.com',
    to: recipients,
    subject: '[High] perimeter_intrusion at Gate Camera 01',
    bodyPreview: 'Tenant alert delivery canary for kgf-studio.',
  };
}

function buildAlertWhatsappEnvelope(config) {
  const attempted = config.whatsappRecipients ?? [];
  const valid = unique(attempted.map(normalizeWhatsappNumber));
  const accepted = config.acceptInvalidWhatsappRecipients
    ? unique(attempted.map((entry) => normalizeWhatsappNumber(entry) ?? String(entry).trim()))
    : valid;
  return {
    tenantId: String(config.alertTenantId ?? '').trim(),
    provider: 'twilio',
    channel: 'whatsapp',
    from: 'whatsapp:+14155238886',
    to: accepted,
    validRecipients: valid,
    invalidRecipientCount: attempted.length - valid.length,
    bodyPreview: 'Tenant alert delivery canary for kgf-studio.',
  };
}

function buildReportEmailEnvelope(config) {
  const explicitRecipientsProvided = Array.isArray(config.reportRecipients);
  const recipients = explicitRecipientsProvided
    ? unique(config.reportRecipients.map(normalizeEmail))
    : [];
  return {
    tenantId: String(config.reportTenantId ?? '').trim(),
    provider: 'smtp',
    channel: 'report-email',
    explicitRecipientsProvided,
    from: 'product.services@veyviz.com',
    to: recipients,
    subject: 'Veyviz Daily Operations Report',
    attachment: {
      filename: 'kgf-studio-operations-report.pdf',
      contentType: 'application/pdf',
    },
  };
}

function checkSourceContracts(checks) {
  const alertSource = readFileSync('services/alerts/src/notification.service.ts', 'utf8');
  const reportSource = readFileSync('services/reports/src/services/reports.service.ts', 'utf8');

  addCheck(
    checks,
    alertSource.includes('TWILIO_AUTH_TOKEN_FILE') && alertSource.includes('SMTP_PASSWORD_FILE'),
    'alert provider file-backed secrets',
    'Alert provider must support CSI/file-backed Twilio and SMTP secrets.',
  );
  addCheck(
    checks,
    alertSource.includes('Skipping invalid email recipients') &&
      alertSource.includes('Skipping WhatsApp recipient with invalid number'),
    'alert invalid recipients skipped',
    'Alert provider must skip invalid email and WhatsApp recipients.',
  );
  addCheck(
    checks,
    reportSource.includes('SMTP_USER_FILE') && reportSource.includes('SMTP_PASS_FILE'),
    'report provider file-backed secrets',
    'Reports provider must support CSI/file-backed SMTP credentials.',
  );
  addCheck(
    checks,
    reportSource.includes('allowFallback: recipients === undefined') &&
      reportSource.includes('allowFallback === false'),
    'report fallback is explicit',
    'Report fallback delivery must be controllable and not used for explicit empty recipient lists.',
  );
}

export function runProviderMockCanary(options = {}) {
  const config = { ...DEFAULTS, ...options };
  const checks = [];
  const alertEmail = buildAlertEmailEnvelope(config);
  const alertWhatsapp = buildAlertWhatsappEnvelope(config);
  const reportEmail = buildReportEmailEnvelope(config);
  const serialized = JSON.stringify({ alertEmail, alertWhatsapp, reportEmail });

  addCheck(
    checks,
    alertEmail.tenantId === config.alertTenantId && Boolean(alertEmail.tenantId),
    'alert email tenant',
    'Alert email envelope must carry a non-empty tenant id.',
  );
  addCheck(
    checks,
    alertEmail.to.length > 0,
    'alert email recipients',
    'Alert email envelope must have at least one valid explicit recipient.',
  );
  addCheck(
    checks,
    alertWhatsapp.tenantId === config.alertTenantId && Boolean(alertWhatsapp.tenantId),
    'alert whatsapp tenant',
    'Alert WhatsApp envelope must carry a non-empty tenant id.',
  );
  addCheck(
    checks,
    alertWhatsapp.to.every((entry) => entry.startsWith('whatsapp:+')),
    'alert whatsapp recipient normalized',
    'All accepted WhatsApp recipients must use Twilio whatsapp:+E.164 format.',
  );
  addCheck(
    checks,
    alertWhatsapp.to.length === alertWhatsapp.validRecipients.length,
    'alert whatsapp invalid recipients skipped',
    'Invalid WhatsApp recipients must be skipped, not sent to Twilio.',
  );
  addCheck(
    checks,
    reportEmail.tenantId === config.reportTenantId && Boolean(reportEmail.tenantId),
    'report email tenant',
    'Report email envelope must carry a non-empty tenant id.',
  );
  addCheck(
    checks,
    reportEmail.explicitRecipientsProvided === true && reportEmail.to.length > 0,
    'report email explicit recipients',
    'Report email canary must use explicit recipients instead of fallback delivery.',
  );
  addCheck(
    checks,
    reportEmail.attachment.contentType === 'application/pdf',
    'report email pdf attachment',
    'Report email envelope must carry a PDF attachment.',
  );
  addCheck(
    checks,
    !serialized.includes(config.smtpSecret) && !serialized.includes(config.twilioSecret),
    'provider secrets not leaked',
    'Mock provider delivery envelopes must not expose secret material.',
  );
  checkSourceContracts(checks);

  const failed = checks.filter((check) => !check.ok);
  return {
    suite: 'vendor-provider-mock-canary',
    ok: failed.length === 0,
    checks,
    failed,
  };
}

function parseArgs(argv) {
  const options = { json: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--json') options.json = true;
    if (arg === '--alert-tenant-id') options.alertTenantId = argv[++index];
    if (arg === '--report-tenant-id') options.reportTenantId = argv[++index];
  }
  return options;
}

function printResult(result, options) {
  if (options.json) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  for (const check of result.checks) {
    console.log(`${check.ok ? 'PASS' : 'FAIL'} ${check.name} - ${check.detail}`);
  }
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const result = runProviderMockCanary(options);
  printResult(result, options);
  if (!result.ok) process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
