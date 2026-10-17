import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
const source = name => readFileSync(new URL(name, import.meta.url), 'utf8');
test('incident destinations preserve grouped identity and detection window across pages', () => {
  const screens = source('./IncidentScreens.tsx');
  assert.match(screens, /listIncidents\(services.session, \{ siteId, cameraId, zoneId, severity, category, search: querySearch \|\| undefined,(?: \.\.\.\(searchAliasesKey \? \{ searchTypeAliases: searchAliasesKey\.split\(','\) \} : \{\}\),)? from: params.from, to: params.to, timeBasis: params.timeBasis, status: params.status, page \}/);
  assert.match(screens, /onOpen\(incident.incidentId\)/);
  assert.match(screens, /getIncident\(services.session, incidentId, signal\)/);
  assert.match(screens, /onOpenEvent\(event.id\)/);
});
test('live action opens the actual fullscreen camera flow; evidence loading does not invent processing', () => {
  const screen = source('./AlertDetailScreen.tsx');
  assert.match(screen, /'Live', 'LiveGrid', \{ openCameraId: cameraId, returnTab: 'Alerts' \}/);
  assert.doesNotMatch(screen, /Evidence is being prepared/);
  assert.match(screen, /t\('loadingEvidence'\)/);
});
