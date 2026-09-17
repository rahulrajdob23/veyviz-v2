import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

describe('Topology ownership boundary', () => {
  const source = (relativePath: string) => readFileSync(join(__dirname, relativePath), 'utf8');

  it('exposes only retained topology and narrow reference commands', () => {
    const controller = source('topology.controller.ts');
    const operatorFactController = source('site-operator-fact-configuration.controller.ts');
    expect(controller).toContain("cmd: 'device-identity.references.validate'");
    expect(controller).toContain("cmd: 'topology.iam-camera-references.list'");
    expect(controller).toContain("cmd: 'cameras.live-reference.resolve'");
    expect(operatorFactController).toContain("cmd: 'topology.operator_facts.configuration'");
    expect(controller).not.toContain("cmd: 'topology.operator_facts.configuration'");
    expect(controller).not.toMatch(/cmd: 'device-identity\.(?!references\.validate)/);
    expect(controller).not.toMatch(
      /cmd: '(?:device\.(?!identity)|service-client|legal|iam\.audit|dashboard|live\.)/,
    );
  });

  it('does not register extracted-owner providers or models', () => {
    const moduleSource = source('../../modules/topology.module.ts');
    const modelSource = source('../../modules/shared-domain-imports.ts');
    const serviceSource = source('topology.service.ts');
    const combined = `${moduleSource}\n${modelSource}\n${serviceSource}`;

    for (const forbidden of [
      'DevicesService',
      'ServiceClientsService',
      'IntegrationSubscriptionsService',
      'DashboardService',
      'LiveStateService',
      'OccupancyService',
      'DeviceEntity',
      'ServiceClientRegistryEntity',
      'IntegrationSubscriptionEntity',
      'LiveStateEntity',
      'OccupancyEventEntity',
      'HeartbeatEntity',
    ]) {
      expect(combined).not.toContain(forbidden);
    }
  });

  it('does not retain extracted-owner implementation files', () => {
    for (const relativePath of [
      '../../services/devices.service.ts',
      '../../services/service-clients.service.ts',
      '../../services/integration-subscriptions.service.ts',
      '../../services/dashboard.service.ts',
      '../../services/live-state.service.ts',
      '../../services/occupancy.service.ts',
      '../../models/device.model.ts',
      '../../models/service-client-registry.model.ts',
      '../../models/integration-subscription.model.ts',
      '../../models/livestate.model.ts',
      '../../models/occupancy-event.model.ts',
      '../../models/heartbeat.model.ts',
    ]) {
      expect(existsSync(join(__dirname, relativePath))).toBe(false);
    }
  });
});
