import type { OperationsRulePackId } from '@veyviz/shared';

export type OperationsRuleInput = {
  id: string;
  rulePackId: OperationsRulePackId;
  areaId: string;
  enabled: boolean;
  deployabilityStatus: string;
  financialBasisStatus: string;
  parameters: Record<string, unknown>;
};

export type OperationsContextInput = {
  id: string;
  type: string;
  areaIds: string[];
  startsAt: string;
  endsAt: string;
  label: string;
};

export type OperationsEventInput = {
  tenantId: string;
  siteId: string;
  areaId: string;
  cameraId: string;
  registryId?: string;
  calibrationVersion?: number;
  occurredAt: string;
  lineId?: string;
  polygonId?: string;
  countIn?: number;
  countOut?: number;
  occupancy?: number;
  dwellSeconds?: number;
  identityStatus?: 'recognized' | 'unknown' | 'unmatched' | 'not_applicable';
  identitySubjectId?: string;
  identityDisplayName?: string;
};

type EvaluationInput = {
  event: OperationsEventInput;
  rules: OperationsRuleInput[];
  contexts: OperationsContextInput[];
};

export type OperationsRuleEvaluation = {
  ruleId: string;
  rulePackId: OperationsRulePackId;
  title: string;
  plainLanguageIssue: string;
  limitation: string;
  status: 'open' | 'authorized';
  financialBasisStatus: string;
};

function textParam(parameters: Record<string, unknown>, key: string, fallback = '') {
  const value = parameters[key];
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

function numberParam(parameters: Record<string, unknown>, key: string, fallback = 0) {
  const value = parameters[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function booleanParam(parameters: Record<string, unknown>, key: string, fallback = false) {
  const value = parameters[key];
  return typeof value === 'boolean' ? value : fallback;
}

function areaLabel(rule: OperationsRuleInput) {
  return (
    textParam(rule.parameters, 'areaLabel') ||
    textParam(rule.parameters, 'areaName') ||
    textParam(rule.parameters, 'businessAreaLabel') ||
    'Selected area'
  );
}

function matchesLine(rule: OperationsRuleInput, event: OperationsEventInput) {
  const lineId = textParam(rule.parameters, 'lineId');
  return !lineId || event.lineId === lineId;
}

function matchesPolygon(rule: OperationsRuleInput, event: OperationsEventInput) {
  const polygonId = textParam(rule.parameters, 'polygonId');
  return !polygonId || event.polygonId === polygonId;
}

function matchesCamera(rule: OperationsRuleInput, event: OperationsEventInput) {
  const cameraId = textParam(rule.parameters, 'cameraId');
  return !cameraId || event.cameraId === cameraId;
}

function hasEntry(event: OperationsEventInput) {
  return Boolean(event.lineId) && Number(event.countIn ?? 0) > 0;
}

function isLocalTimeOutsideWindow(iso: string, timezone: string, start: string, end: string) {
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const parts = formatter.formatToParts(new Date(iso));
  const hour = parts.find((part) => part.type === 'hour')?.value ?? '00';
  const minute = parts.find((part) => part.type === 'minute')?.value ?? '00';
  const current = `${hour}:${minute}`;
  if (start <= end) return current < start || current > end;
  return current > end && current < start;
}

function isLocalTimeInsideWindow(iso: string, timezone: string, start: string, end: string) {
  return !isLocalTimeOutsideWindow(iso, timezone, start, end);
}

function activeContext(
  event: OperationsEventInput,
  contexts: OperationsContextInput[],
  type: string,
) {
  const at = Date.parse(event.occurredAt);
  return contexts.find(
    (context) =>
      context.type === type &&
      context.areaIds.includes(event.areaId) &&
      Date.parse(context.startsAt) <= at &&
      Date.parse(context.endsAt) >= at,
  );
}

function lastEndedContext(
  event: OperationsEventInput,
  contexts: OperationsContextInput[],
  type: string,
) {
  const at = Date.parse(event.occurredAt);
  return contexts
    .filter(
      (context) =>
        context.type === type &&
        context.areaIds.includes(event.areaId) &&
        Date.parse(context.endsAt) < at,
    )
    .sort((left, right) => Date.parse(right.endsAt) - Date.parse(left.endsAt))[0];
}

export function evaluateOperationsRules(input: EvaluationInput) {
  const results: OperationsRuleEvaluation[] = [];
  for (const rule of input.rules) {
    if (!rule.enabled || rule.deployabilityStatus !== 'ready') continue;
    if (rule.areaId !== input.event.areaId) continue;

    if (rule.rulePackId === 'controlled_area_entry_outside_window') {
      const timezone = textParam(rule.parameters, 'timezone', 'UTC');
      const start = textParam(rule.parameters, 'allowedStartLocal', '00:00');
      const end = textParam(rule.parameters, 'allowedEndLocal', '23:59');
      if (
        hasEntry(input.event) &&
        matchesLine(rule, input.event) &&
        matchesCamera(rule, input.event) &&
        isLocalTimeOutsideWindow(input.event.occurredAt, timezone, start, end)
      ) {
        results.push({
          ruleId: rule.id,
          rulePackId: rule.rulePackId,
          title: `${areaLabel(rule)} entry outside allowed window`,
          plainLanguageIssue: 'Entry happened outside the configured allowed window.',
          limitation: 'AI proves entry happened; it does not identify intent.',
          status: 'open',
          financialBasisStatus: rule.financialBasisStatus,
        });
      }
    }

    if (rule.rulePackId === 'controlled_area_entry_during_allowed_window') {
      const timezone = textParam(rule.parameters, 'timezone', 'UTC');
      const start = textParam(rule.parameters, 'allowedStartLocal', '00:00');
      const end = textParam(rule.parameters, 'allowedEndLocal', '23:59');
      if (
        hasEntry(input.event) &&
        matchesLine(rule, input.event) &&
        matchesCamera(rule, input.event) &&
        isLocalTimeInsideWindow(input.event.occurredAt, timezone, start, end)
      ) {
        results.push({
          ruleId: rule.id,
          rulePackId: rule.rulePackId,
          title: `${areaLabel(rule)} entry during allowed window`,
          plainLanguageIssue: 'Entry matched the configured allowed window and was logged.',
          limitation: 'AI proves entry happened; it does not identify intent.',
          status: 'authorized',
          financialBasisStatus: rule.financialBasisStatus,
        });
      }
    }

    if (rule.rulePackId === 'restricted_area_presence') {
      const timezone = textParam(rule.parameters, 'timezone', 'UTC');
      const activeStart = textParam(rule.parameters, 'activeStartLocal');
      const activeEnd = textParam(rule.parameters, 'activeEndLocal');
      const withinActiveWindow =
        !activeStart ||
        !activeEnd ||
        isLocalTimeInsideWindow(input.event.occurredAt, timezone, activeStart, activeEnd);
      const maintenance = activeContext(input.event, input.contexts, 'maintenance_override');
      if (
        withinActiveWindow &&
        Number(input.event.occupancy ?? 0) > 0 &&
        matchesPolygon(rule, input.event) &&
        matchesCamera(rule, input.event)
      ) {
        results.push({
          ruleId: rule.id,
          rulePackId: rule.rulePackId,
          title: maintenance
            ? `${areaLabel(rule)} activity authorized by maintenance override`
            : `${areaLabel(rule)} occupied while restricted`,
          plainLanguageIssue: maintenance
            ? `Restricted area activity happened during ${maintenance.label}.`
            : 'The area was occupied while configured as restricted.',
          limitation: 'AI proves presence in the area; it does not identify intent.',
          status: maintenance ? 'authorized' : 'open',
          financialBasisStatus: rule.financialBasisStatus,
        });
      }
    }

    if (rule.rulePackId === 'dwell_beyond_threshold') {
      const thresholdSeconds = numberParam(rule.parameters, 'dwellSeconds', 0);
      if (
        Number(input.event.dwellSeconds ?? 0) > thresholdSeconds &&
        matchesPolygon(rule, input.event) &&
        matchesCamera(rule, input.event)
      ) {
        results.push({
          ruleId: rule.id,
          rulePackId: rule.rulePackId,
          title: `${areaLabel(rule)} dwell beyond configured threshold`,
          plainLanguageIssue: `Observed dwell time exceeded the configured threshold of ${thresholdSeconds} seconds.`,
          limitation: 'AI proves dwell duration; it does not identify intent.',
          status: 'open',
          financialBasisStatus: rule.financialBasisStatus,
        });
      }
    }

    if (rule.rulePackId === 'occupancy_above_limit') {
      const maxOccupancy = numberParam(rule.parameters, 'maxOccupancy', 0);
      const observed = Number(input.event.occupancy ?? 0);
      if (
        maxOccupancy > 0 &&
        observed > maxOccupancy &&
        matchesPolygon(rule, input.event) &&
        matchesCamera(rule, input.event)
      ) {
        results.push({
          ruleId: rule.id,
          rulePackId: rule.rulePackId,
          title: `${areaLabel(rule)} occupancy above configured limit`,
          plainLanguageIssue: `Observed occupancy was ${observed} against a configured limit of ${maxOccupancy}.`,
          limitation: 'AI estimates occupancy from camera view; review evidence before acting.',
          status: 'open',
          financialBasisStatus: rule.financialBasisStatus,
        });
      }
    }

    if (rule.rulePackId === 'occupancy_after_context_end') {
      const contextType = textParam(rule.parameters, 'contextType', 'room_booking');
      const context = lastEndedContext(input.event, input.contexts, contextType);
      if (
        context &&
        Number(input.event.occupancy ?? 0) > 0 &&
        matchesPolygon(rule, input.event) &&
        matchesCamera(rule, input.event)
      ) {
        results.push({
          ruleId: rule.id,
          rulePackId: rule.rulePackId,
          title: `${areaLabel(rule)} occupied after booking end`,
          plainLanguageIssue: `The area remained occupied after ${context.label} ended.`,
          limitation:
            'AI proves occupancy after the configured context ended; it does not prove cause.',
          status: 'open',
          financialBasisStatus: rule.financialBasisStatus,
        });
      }
    }

    if (rule.rulePackId === 'active_context_restricted_presence') {
      const contextType = textParam(rule.parameters, 'contextType', 'active_shoot');
      const context = activeContext(input.event, input.contexts, contextType);
      if (
        context &&
        Number(input.event.occupancy ?? 0) > 0 &&
        matchesPolygon(rule, input.event) &&
        matchesCamera(rule, input.event)
      ) {
        results.push({
          ruleId: rule.id,
          rulePackId: rule.rulePackId,
          title: `${areaLabel(rule)} occupied during active context`,
          plainLanguageIssue: `The area was occupied during ${context.label}.`,
          limitation: 'AI proves presence during the active context; it does not identify intent.',
          status: 'open',
          financialBasisStatus: rule.financialBasisStatus,
        });
      }
    }

    if (rule.rulePackId === 'selected_camera_identity_required') {
      const identityReady =
        booleanParam(rule.parameters, 'identityEnabled') &&
        booleanParam(rule.parameters, 'identityApproved') &&
        booleanParam(rule.parameters, 'cameraFaceEligible');
      const missingValidIdentity =
        input.event.identityStatus === 'unknown' || input.event.identityStatus === 'unmatched';
      if (
        identityReady &&
        missingValidIdentity &&
        hasEntry(input.event) &&
        matchesLine(rule, input.event) &&
        matchesCamera(rule, input.event)
      ) {
        results.push({
          ruleId: rule.id,
          rulePackId: rule.rulePackId,
          title: `${areaLabel(rule)} identity required at selected camera`,
          plainLanguageIssue:
            'A person crossed the selected checkpoint without a valid recognized identity.',
          limitation:
            'AI proves a checkpoint crossing and missing valid identity match; it does not identify intent.',
          status: 'open',
          financialBasisStatus: rule.financialBasisStatus,
        });
      }
    }

    if (rule.rulePackId === 'petrol_pump_cash_office') {
      const lineId = String(rule.parameters.lineId ?? '');
      const timezone = String(rule.parameters.timezone ?? 'UTC');
      const start = String(rule.parameters.allowedStartLocal ?? '19:00');
      const end = String(rule.parameters.allowedEndLocal ?? '19:20');
      if (input.event.lineId === lineId && Number(input.event.countIn ?? 0) > 0) {
        if (isLocalTimeOutsideWindow(input.event.occurredAt, timezone, start, end)) {
          results.push({
            ruleId: rule.id,
            rulePackId: rule.rulePackId,
            title: 'Cash office entry outside handover window',
            plainLanguageIssue: 'Entry happened outside the expected cash handover process.',
            limitation: 'AI proves entry happened; it does not prove intent or financial outcome.',
            status: 'open',
            financialBasisStatus: rule.financialBasisStatus,
          });
        }
      }
    }

    if (rule.rulePackId === 'restricted_area_dwell') {
      const polygonId = String(rule.parameters.polygonId ?? '');
      if (input.event.polygonId === polygonId && Number(input.event.occupancy ?? 0) > 0) {
        const maintenance = activeContext(input.event, input.contexts, 'maintenance_override');
        results.push({
          ruleId: rule.id,
          rulePackId: rule.rulePackId,
          title: maintenance
            ? 'Restricted area activity authorized by maintenance override'
            : 'Restricted area occupied after hours',
          plainLanguageIssue: maintenance
            ? 'Restricted area activity happened during an approved maintenance override.'
            : 'Restricted area was occupied when it should be clear.',
          limitation: 'AI proves presence in the area; it does not identify intent.',
          status: maintenance ? 'authorized' : 'open',
          financialBasisStatus: rule.financialBasisStatus,
        });
      }
    }
  }
  return results;
}
