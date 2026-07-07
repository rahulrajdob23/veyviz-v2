import 'reflect-metadata';
import { PERMISSIONS_KEY } from '../../auth/permissions.decorator';
import { IntegrationsController } from './integrations.controller';

describe('IntegrationsController access policy', () => {
  it('keeps generic domain integration config behind service-client configuration permission only', () => {
    for (const handler of [
      IntegrationsController.prototype.getWebhookPolicy,
      IntegrationsController.prototype.getConfig,
      IntegrationsController.prototype.updateConfig,
    ]) {
      expect(Reflect.getMetadata(PERMISSIONS_KEY, handler)).toEqual([
        'topology.service_identity.configure',
      ]);
      expect(Reflect.getMetadata(PERMISSIONS_KEY, handler)).not.toContain(
        'watchlist.alerting.configure',
      );
      expect(Reflect.getMetadata(PERMISSIONS_KEY, handler)).not.toContain(
        'topology.sync.read',
      );
    }
  });
});
